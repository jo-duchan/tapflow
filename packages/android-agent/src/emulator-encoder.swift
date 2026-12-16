// emulator-encoder.swift
// Host-side H.264 encoder for the Android emulator: reads raw RGBA8888 frames (captured by the
// TS gRPC client from the emulator's streamScreenshot) and encodes them with Mac VideoToolbox,
// bypassing the emulator's slow guest software H.264 encoder. Mirrors ios-agent's VT path so
// both platforms share one encode pipeline (baseline, B-frames off, BT.709, force-IDR on demand).
//
// Usage: emulator-encoder <fps> [--mmap <path>]
//
// stdin protocol (length-delimited, big-endian):
//   frame:      [0x00][width:u32][height:u32][len:u32][RGBA8888 bytes (len)]
//   force-IDR:  [0x01]                          — re-encode the last frame as a keyframe
//   mmap frame: [0x02][width:u32][height:u32]   — the frame is in the --mmap file, row-major RGBA8888 from
//                                                 offset 0 (the emulator's MMAP screenshot transport writes it)
// stdout framing (matches screencapture-helper h264): [len:u32][flags:u8][Annex B NALs]
//   len counts the flags byte; flags bit0 = keyframe (IDR, carries SPS+PPS).
//
// The emulator's screenshot stream is frame-driven (no frames while static), so — unlike iOS —
// this encoder needs no seed-based static-skip: it simply encodes whatever arrives.

import Foundation
import CoreVideo
import VideoToolbox
import CoreMedia
import Darwin

let args = CommandLine.arguments
// An encoder that predates --mmap exits here on the extra arguments; the agent reads that as "MMAP failed before the
// first frame" and retries with inline frames, so a stale binary costs the transport, not the stream.
guard args.count == 2 || (args.count == 4 && args[2] == "--mmap"), let fps = Double(args[1]), fps > 0 else {
    fputs("usage: emulator-encoder <fps> [--mmap <path>]\n", stderr)
    exit(1)
}

// H.264 average bitrate (bits/s), soft target. Matches the iOS/scrcpy 8 Mbps cap so scroll
// bursts fit a WiFi LAN without sustained relay backpressure. Tunable via env.
let h264Bitrate: Int = {
    guard let raw = ProcessInfo.processInfo.environment["TAPFLOW_ANDROID_H264_BITRATE"],
          let b = Int(raw), b > 0 else { return 8_000_000 }
    return b
}()
let h264Timescale = Int32(max(1, Int(fps)))

// MARK: - Output (stdout), serialized off the VT callback thread

let stdoutFH = FileHandle.standardOutput
let writeQueue = DispatchQueue(label: "com.tapflow.android.write", qos: .userInitiated)

func writeFrameWithFlags(_ payload: Data, flags: UInt8) {
    writeQueue.async {
        var len = UInt32(payload.count + 1).bigEndian
        withUnsafeBytes(of: &len) { stdoutFH.write(Data($0)) }
        stdoutFH.write(Data([flags]))
        stdoutFH.write(payload)
    }
}

// MARK: - VideoToolbox H.264 (identical config to ios-agent's screencapture-helper)

var h264Session: VTCompressionSession?
var h264Width = 0
var h264Height = 0
var h264FrameIndex: Int64 = 0
var didForceInitialIDR = false

let h264OutputCallback: VTCompressionOutputCallback = { _, _, status, _, sampleBuffer in
    guard status == noErr, let sample = sampleBuffer, CMSampleBufferDataIsReady(sample) else { return }

    var keyframe = true
    if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as? [[CFString: Any]], let first = attachments.first,
       let notSync = first[kCMSampleAttachmentKey_NotSync] as? Bool {
        keyframe = !notSync
    }

    let startCode: [UInt8] = [0x00, 0x00, 0x00, 0x01]
    var out = Data()

    // Prepend SPS/PPS on keyframes so (re)joiners can start decoding.
    if keyframe, let fmt = CMSampleBufferGetFormatDescription(sample) {
        var idx = 0
        var setCount = 0
        repeat {
            var ptr: UnsafePointer<UInt8>?
            var size = 0
            let s = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                fmt, parameterSetIndex: idx,
                parameterSetPointerOut: &ptr, parameterSetSizeOut: &size,
                parameterSetCountOut: &setCount, nalUnitHeaderLengthOut: nil)
            if s != noErr || ptr == nil { break }
            out.append(contentsOf: startCode)
            out.append(ptr!, count: size)
            idx += 1
        } while idx < setCount
    }

    // AVCC (4-byte length-prefixed) NALs → Annex B start codes.
    guard let block = CMSampleBufferGetDataBuffer(sample) else { return }
    var totalLength = 0
    var dataPtr: UnsafeMutablePointer<Int8>?
    guard CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil,
            totalLengthOut: &totalLength, dataPointerOut: &dataPtr) == noErr,
          let base = dataPtr else { return }
    let bytes = UnsafeRawPointer(base).assumingMemoryBound(to: UInt8.self)
    var offset = 0
    while offset + 4 <= totalLength {
        var nalLen: UInt32 = 0
        memcpy(&nalLen, bytes + offset, 4)
        nalLen = CFSwapInt32BigToHost(nalLen)
        offset += 4
        if nalLen == 0 || offset + Int(nalLen) > totalLength { break }
        out.append(contentsOf: startCode)
        out.append(UnsafeBufferPointer(start: bytes + offset, count: Int(nalLen)))
        offset += Int(nalLen)
    }

    writeFrameWithFlags(out, flags: keyframe ? 0x01 : 0x00)
}

func setupH264Session(width: Int, height: Int) -> Bool {
    var session: VTCompressionSession?
    let status = VTCompressionSessionCreate(
        allocator: kCFAllocatorDefault,
        width: Int32(width), height: Int32(height),
        codecType: kCMVideoCodecType_H264,
        encoderSpecification: nil, imageBufferAttributes: nil,
        compressedDataAllocator: nil,
        outputCallback: h264OutputCallback, refcon: nil,
        compressionSessionOut: &session)
    guard status == noErr, let s = session else {
        fputs("error: VTCompressionSessionCreate failed (\(status))\n", stderr)
        return false
    }
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_MaxFrameDelayCount, value: NSNumber(value: 0))
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_ProfileLevel,
                         value: kVTProfileLevel_H264_Baseline_AutoLevel)
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_MaxKeyFrameInterval,
                         value: NSNumber(value: Int(fps) * 2))
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,
                         value: NSNumber(value: 2.0))
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_AverageBitRate,
                         value: NSNumber(value: h264Bitrate))
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_ColorPrimaries,
                         value: kCVImageBufferColorPrimaries_ITU_R_709_2)
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_TransferFunction,
                         value: kCVImageBufferTransferFunction_ITU_R_709_2)
    VTSessionSetProperty(s, key: kVTCompressionPropertyKey_YCbCrMatrix,
                         value: kCVImageBufferYCbCrMatrix_ITU_R_709_2)
    VTCompressionSessionPrepareToEncodeFrames(s)
    h264Session = s
    h264Width = width
    h264Height = height
    return true
}

// The emulator's gRPC streamScreenshot delivers RGBA8888 already top-down (the proto's "bottom
// up" note is pre-orientation-transform; verified visually it arrives upright). We build a BGRA
// CVPixelBuffer — the format VideoToolbox is proven to hw-encode (same as iOS) — swizzling R↔B.
func makePixelBuffer(_ rgba: Data, width: Int, height: Int) -> CVPixelBuffer? {
    return rgba.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        guard let src = raw.bindMemory(to: UInt8.self).baseAddress else { return nil }
        return makePixelBuffer(src, width: width, height: height)
    }
}

func makePixelBuffer(_ src: UnsafePointer<UInt8>, width: Int, height: Int) -> CVPixelBuffer? {
    // H.264 codes in 16px macroblocks; non-multiple-of-16 sizes (e.g. 1080×2424) make the encoder
    // pad and signal frame-cropping. Some software decoders (tinyh264) ignore the crop and show the
    // padding (square right/bottom edge). Crop to a multiple of 16 so the stream needs no cropping —
    // the lost ≤15px is the very screen edge (the baked rounded-corner black area).
    let cw = width & ~15
    let ch = height & ~15
    var pbRaw: CVPixelBuffer?
    let attrs: [CFString: Any] = [
        kCVPixelBufferIOSurfacePropertiesKey: [:],  // IOSurface-backed → enables the hw encode path
    ]
    guard cw > 0, ch > 0, CVPixelBufferCreate(kCFAllocatorDefault, cw, ch,
            kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pbRaw) == kCVReturnSuccess,
          let pb = pbRaw else { return nil }

    CVPixelBufferLockBaseAddress(pb, [])
    defer { CVPixelBufferUnlockBaseAddress(pb, []) }
    guard let dstBase = CVPixelBufferGetBaseAddress(pb) else { return nil }
    let dst = dstBase.assumingMemoryBound(to: UInt8.self)
    let dstStride = CVPixelBufferGetBytesPerRow(pb)
    let srcStride = width * 4  // source rows keep their original width; we copy the cw×ch top-left

    for row in 0..<ch {
        let srcRow = src + row * srcStride
        let dstRow = dst + row * dstStride
        var x = 0
        while x < cw {
            let s = srcRow + x * 4
            let d = dstRow + x * 4
            d[0] = s[2]  // B ← src.B
            d[1] = s[1]  // G
            d[2] = s[0]  // R ← src.R
            d[3] = s[3]  // A
            x += 1
        }
    }
    return pb
}

// Retain the last buffer so a force-IDR on a static screen (viewer (re)join via relay
// request-idr) can re-emit a decodable keyframe even when no new frame is arriving.
var lastBuffer: CVPixelBuffer?

func encode(_ pb: CVPixelBuffer, width: Int, height: Int, forceIDR: Bool) {
    if h264Session == nil || width != h264Width || height != h264Height {
        if let old = h264Session { VTCompressionSessionInvalidate(old); h264Session = nil }
        didForceInitialIDR = false
        guard setupH264Session(width: width, height: height) else { return }
    }
    guard let session = h264Session else { return }

    let pts = CMTime(value: h264FrameIndex, timescale: h264Timescale)
    h264FrameIndex += 1
    var frameProps: CFDictionary?
    if !didForceInitialIDR || forceIDR {
        frameProps = [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary
        didForceInitialIDR = true
    }
    VTCompressionSessionEncodeFrame(
        session, imageBuffer: pb, presentationTimeStamp: pts,
        duration: CMTime(value: 1, timescale: h264Timescale),
        frameProperties: frameProps, sourceFrameRefcon: nil, infoFlagsOut: nil)
}

// MARK: - stdin frame reader

func readExactly(_ n: Int) -> Data? {
    var buf = [UInt8](repeating: 0, count: n)
    var got = 0
    while got < n {
        let r = buf.withUnsafeMutableBytes { read(0, $0.baseAddress!.advanced(by: got), n - got) }
        if r <= 0 { return nil }  // EOF or error
        got += r
    }
    return Data(buf)
}

func beU32(_ d: Data, _ offset: Int) -> Int {
    return (Int(d[d.startIndex + offset]) << 24) | (Int(d[d.startIndex + offset + 1]) << 16)
         | (Int(d[d.startIndex + offset + 2]) << 8) | Int(d[d.startIndex + offset + 3])
}

// MARK: - MMAP frames

// The emulator rewrites the file whenever the guest draws, with no lock we can take. A frame read while it is being
// rewritten mixes two frames — measured on 37.3.10 when the read is late: 1 to 6 torn reads in 600. So a frame is
// copied out and compared against the file afterwards; equal means nothing moved underneath the copy. A screen that
// changes faster than a copy settles is given a few tries and then encoded as last read: one frame with a seam beats
// none, and the next message brings a clean one.
let mmapRetryBudget = 4

struct MmapSource {
    let base: UnsafeRawPointer
    let length: Int
}

let mmapSource: MmapSource? = {
    guard args.count == 4 else { return nil }
    // O_NOFOLLOW: the agent created this path exclusively, so a symlink in its place is not ours to read through.
    let fd = open(args[3], O_RDONLY | O_NOFOLLOW)
    guard fd >= 0 else { fputs("error: cannot open mmap file (errno \(errno))\n", stderr); exit(1) }
    var st = stat()
    guard fstat(fd, &st) == 0, st.st_size > 0 else { fputs("error: cannot stat mmap file\n", stderr); exit(1) }
    let length = Int(st.st_size)
    let p = mmap(nil, length, PROT_READ, MAP_SHARED, fd, 0)
    close(fd)
    guard let base = p, base != MAP_FAILED else { fputs("error: cannot map mmap file (errno \(errno))\n", stderr); exit(1) }
    return MmapSource(base: UnsafeRawPointer(base), length: length)
}()

var mmapScratch = [UInt8]()
var mmapFrames = 0
var mmapRetries = 0
var mmapExhausted = 0

func encodeMmapFrame(width w: Int, height h: Int, forceIDR: Bool) {
    guard let src = mmapSource else { fputs("error: mmap frame without --mmap\n", stderr); exit(1) }
    let len = w * h * 4
    guard w > 0, h > 0, len <= src.length else {
        fputs("error: mmap frame \(w)x\(h) does not fit the \(src.length)-byte file\n", stderr)
        return
    }
    if mmapScratch.count < len { mmapScratch = [UInt8](repeating: 0, count: len) }
    let pb: CVPixelBuffer? = mmapScratch.withUnsafeMutableBytes { scratch in
        let dst = scratch.baseAddress!
        var attempt = 0
        while true {
            memcpy(dst, src.base, len)
            if memcmp(dst, src.base, len) == 0 { break }
            attempt += 1
            mmapRetries += 1
            if attempt >= mmapRetryBudget {
                mmapExhausted += 1
                if mmapExhausted == 1 || mmapExhausted % 100 == 0 {
                    fputs("info: mmap frame still changing after \(mmapRetryBudget) reads (\(mmapExhausted) so far) — encoded as last read\n", stderr)
                }
                break
            }
        }
        return makePixelBuffer(UnsafePointer(dst.assumingMemoryBound(to: UInt8.self)), width: w, height: h)
    }
    mmapFrames += 1
    guard let pb = pb else { return }
    lastBuffer = pb
    encode(pb, width: CVPixelBufferGetWidth(pb), height: CVPixelBufferGetHeight(pb), forceIDR: forceIDR)
}

// Whether stdin can be read without blocking. FIONREAD would give the count, but Swift cannot import that macro.
func stdinReady() -> Bool {
    var p = pollfd(fd: 0, events: Int16(POLLIN), revents: 0)
    return poll(&p, 1, 0) > 0
}

fputs("info: emulator-encoder started (\(Int(fps))fps\(mmapSource != nil ? ", mmap" : ""))\n", stderr)

while let typeData = readExactly(1) {
    let type = typeData[typeData.startIndex]
    if type == 0x02 {
        guard let size = readExactly(8) else { break }
        var w = beU32(size, 0), h = beU32(size, 4)
        var idr = false
        // Only the newest frame in the file can be read, so the sizes queued behind this one say which size to read
        // it at; encoding each would encode the same pixels again. A pending byte starts a message whose rest may still
        // be on its way; the read below waits for it, briefly, and never past a message the agent has begun.
        drain: while stdinReady() {
            guard let next = readExactly(1) else { break drain }
            switch next[next.startIndex] {
            case 0x02:
                guard let more = readExactly(8) else { break drain }
                w = beU32(more, 0); h = beU32(more, 4)
            case 0x01:
                idr = true
            default:
                fputs("error: bad message 0x\(String(next[next.startIndex], radix: 16)) in mmap mode\n", stderr)
                exit(1)
            }
        }
        encodeMmapFrame(width: w, height: h, forceIDR: idr)
        continue
    }
    if type == 0x01 {
        // force-IDR: re-encode the last frame as a keyframe (covers static-screen joins).
        if let lb = lastBuffer {
            encode(lb, width: h264Width, height: h264Height, forceIDR: true)
        }
        continue
    }
    if type != 0x00 {
        fputs("error: bad frame type 0x\(String(type, radix: 16))\n", stderr)
        break
    }
    guard let header = readExactly(12) else { break }
    let w = beU32(header, 0), h = beU32(header, 4), len = beU32(header, 8)
    guard len == w * h * 4, let rgba = readExactly(len) else {
        fputs("error: bad frame header w=\(w) h=\(h) len=\(len)\n", stderr)
        break
    }
    guard let pb = makePixelBuffer(rgba, width: w, height: h) else { continue }
    lastBuffer = pb
    // The buffer is cropped to a 16-aligned size — encode at its actual dimensions.
    encode(pb, width: CVPixelBufferGetWidth(pb), height: CVPixelBufferGetHeight(pb), forceIDR: false)
}

if mmapSource != nil {
    fputs("info: mmap frames=\(mmapFrames) retries=\(mmapRetries) exhausted=\(mmapExhausted)\n", stderr)
}

// Drain any in-flight encodes before exiting so the last frames reach stdout.
if let s = h264Session { VTCompressionSessionCompleteFrames(s, untilPresentationTimeStamp: .invalid) }
writeQueue.sync {}
