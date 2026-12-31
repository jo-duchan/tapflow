import { describe, it, expect } from 'vitest'
import { CODEC_H264, CODEC_JPEG, writeEnvelopeHeader } from '@tapflowio/agent-core/utils'
import { Mp4Recorder, RecordingNotReadyError, muxH264Mp4 } from '../mp4'

// Video recording through MCP (#1065): the MP4 is muxed from the access units the holder
// receives, with no re-encode. The frames here are synthetic: no device is involved, so these
// pin the container's shape, not that a real encoder's stream plays. That stays unverified
// until a recording is made against a real simulator or emulator.

// A baseline SPS declaring 640x480, built field by field as agent-core's sps tests build theirs.
function spsNal(widthMbs = 40, heightMapUnits = 30): Buffer {
  const bits: number[] = []
  const bit = (b: number) => bits.push(b & 1)
  const bitsN = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bit((val >> i) & 1) }
  const ue = (val: number) => {
    const code = val + 1
    const len = Math.floor(Math.log2(code))
    for (let i = 0; i < len; i++) bit(0)
    bitsN(code, len + 1)
  }
  bitsN(66, 8); bitsN(0, 8); bitsN(40, 8) // profile, constraints, level 4.0
  ue(0) // sps id
  ue(0) // log2_max_frame_num_minus4
  ue(0); ue(0) // poc type 0 and its log2
  ue(1) // max_num_ref_frames
  bit(0) // gaps
  ue(widthMbs - 1); ue(heightMapUnits - 1)
  bit(1); bit(1); bit(0) // frame_mbs_only, direct_8x8, no cropping
  bit(0) // no VUI
  const out = [0x67]
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | (bits[i + j] ?? 0)
    out.push(b)
  }
  return Buffer.from(out)
}

const PPS = Buffer.from([0x68, 0xce, 0x3c, 0x80])
const annexB = (...nals: Buffer[]) => Buffer.concat(nals.flatMap((n) => [Buffer.from([0, 0, 0, 1]), n]))
const IDR = (fill = 7) => annexB(spsNal(), PPS, Buffer.from([0x65, fill, fill, fill]))
const P = (fill = 3) => annexB(Buffer.from([0x41, fill, fill]))
const enveloped = (payload: Buffer, keyframe: boolean, codec = CODEC_H264) =>
  writeEnvelopeHeader(payload, 1_000, { codec, keyframe })

interface Box { type: string; start: number; size: number; body: Buffer }
function boxes(buf: Buffer, from = 0, to = buf.length): Box[] {
  const out: Box[] = []
  for (let at = from; at + 8 <= to;) {
    const size = buf.readUInt32BE(at)
    if (size < 8) break
    out.push({ type: buf.toString('ascii', at + 4, at + 8), start: at, size, body: buf.subarray(at + 8, at + size) })
    at += size
  }
  return out
}
function find(buf: Buffer, path: string[]): Box {
  let level = boxes(buf)
  let found: Box | undefined
  for (const [i, type] of path.entries()) {
    found = level.find((b) => b.type === type)
    if (!found) throw new Error(`no ${type} box`)
    if (i < path.length - 1) level = boxes(buf, found.start + 8, found.start + found.size)
  }
  return found!
}
/** The duration the file itself declares: mvhd's, at its timescale. */
function encodedDurationMs(mp4: Buffer): number {
  const mvhd = find(mp4, ['moov', 'mvhd'])
  expect(mvhd.body.readUInt32BE(12)).toBe(1000) // timescale, so the duration reads as ms
  return mvhd.body.readUInt32BE(16)
}

describe('muxH264Mp4', () => {
  it('writes ftyp, moov, mdat, with the parameter sets in avcC and samples length-prefixed', () => {
    const mp4 = muxH264Mp4([
      { data: IDR(), atMs: 0, keyframe: true },
      { data: P(), atMs: 100, keyframe: false },
      { data: IDR(9), atMs: 250, keyframe: true },
    ], { durationMs: 400 })

    expect(boxes(mp4).map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat'])
    expect(mp4.toString('ascii', 8, 12)).toBe('isom')

    // avcC sits after avc1's fixed fields, so it is found by its type rather than by walking.
    const avcCAt = mp4.indexOf('avcC')
    const avcC = { body: mp4.subarray(avcCAt + 4, avcCAt - 4 + mp4.readUInt32BE(avcCAt - 4)) }
    expect(avcC.body[0]).toBe(1)
    expect(avcC.body.subarray(1, 4)).toEqual(spsNal().subarray(1, 4)) // profile, constraints, level
    const spsLen = avcC.body.readUInt16BE(6)
    expect(avcC.body.subarray(8, 8 + spsLen)).toEqual(spsNal())
    expect(avcC.body[8 + spsLen]).toBe(1) // one PPS
    const ppsLen = avcC.body.readUInt16BE(9 + spsLen)
    expect(avcC.body.subarray(11 + spsLen, 11 + spsLen + ppsLen)).toEqual(PPS)

    // The chunk offset lands on the first sample, and samples carry slices only.
    const stco = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco'])
    const offset = stco.body.readUInt32BE(8)
    const mdat = boxes(mp4).find((b) => b.type === 'mdat')!
    expect(offset).toBe(mdat.start + 8)
    expect(mp4.readUInt32BE(offset)).toBe(4) // IDR slice length
    expect(mp4[offset + 4]! & 0x1f).toBe(5)

    const stsz = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz'])
    expect(stsz.body.readUInt32BE(8)).toBe(3) // sample count
    const stss = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss'])
    expect([stss.body.readUInt32BE(8), stss.body.readUInt32BE(12)]).toEqual([1, 3])
    const tkhd = find(mp4, ['moov', 'trak', 'tkhd'])
    expect(tkhd.body.readUInt32BE(tkhd.body.length - 8)).toBe(640 * 0x10000)
    expect(tkhd.body.readUInt32BE(tkhd.body.length - 4)).toBe(480 * 0x10000)
  })

  it('times samples from their receive times, and the last from the recording end', () => {
    const mp4 = muxH264Mp4([
      { data: IDR(), atMs: 0, keyframe: true },
      { data: P(), atMs: 100, keyframe: false },
      { data: P(4), atMs: 100, keyframe: false },
    ], { durationMs: 2_100 })
    const stts = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stts'])
    const entries = []
    for (let at = 8; at < stts.body.length; at += 8) {
      entries.push([stts.body.readUInt32BE(at), stts.body.readUInt32BE(at + 4)])
    }
    // 100 ms to the second sample, a 1 ms floor for the burst, then the still screen held.
    expect(entries).toEqual([[1, 100], [1, 1], [1, 2_000]])
  })

  it('muxes 130k samples, past the argument count a spread into the sample tables survives', () => {
    // Alternating deltas keep stts at one entry per sample and every second sample a keyframe,
    // so all three tables grow with the sample count.
    const count = 130_000
    const samples = Array.from({ length: count }, (_, i) => ({
      data: i === 0 ? IDR() : P(),
      atMs: i * 33 + (i % 2),
      keyframe: i % 2 === 0,
    }))
    const mp4 = muxH264Mp4(samples, { durationMs: count * 33 })
    const stsz = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz'])
    expect(stsz.body.readUInt32BE(8)).toBe(count)
    expect(stsz.body.length).toBe(12 + count * 4)
    const stss = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss'])
    expect(stss.body.readUInt32BE(4)).toBe(count / 2)
    expect(stss.body.readUInt32BE(stss.body.length - 4)).toBe(count - 1)
    const stts = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stts'])
    expect(stts.body.readUInt32BE(4)).toBeGreaterThan(count - 2)
  })

  it('refuses samples with no parameter sets, and an SPS with no picture size', () => {
    expect(() => muxH264Mp4([{ data: P(), atMs: 0, keyframe: false }])).toThrow(/no SPS\/PPS/)
    expect(() => muxH264Mp4([])).toThrow(/no SPS\/PPS/)
    const badSps = annexB(Buffer.from([0x67, 66, 0, 40]), PPS, Buffer.from([0x65, 1]))
    expect(() => muxH264Mp4([{ data: badSps, atMs: 0, keyframe: true }])).toThrow(/no picture size/)
  })
})

describe('Mp4Recorder', () => {
  function clock(start = 10_000) {
    let t = start
    return { now: () => t, advance: (ms: number) => { t += ms } }
  }

  it('keeps frames from the first decodable keyframe and muxes them on finish', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now })
    recorder.frame(enveloped(P(), false)) // before a keyframe: dropped
    c.advance(50)
    recorder.frame(enveloped(IDR(), true))
    c.advance(100)
    recorder.frame(enveloped(P(), false))
    expect(recorder.status).toMatchObject({ started: true, codec: 'h264', frames: 2 })
    c.advance(200)
    const done = recorder.finish()
    expect(done.frames).toBe(2)
    expect(done.durationMs).toBe(300)
    expect(done.durationMs).toBe(encodedDurationMs(done.mp4))
    expect(boxes(done.mp4).map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat'])
  })

  it('reports a JPEG stream instead of keeping it', () => {
    const recorder = new Mp4Recorder({ now: clock().now })
    recorder.frame(enveloped(Buffer.from([0xff, 0xd8, 1, 2]), false, CODEC_JPEG))
    expect(recorder.status).toMatchObject({ started: false, codec: 'jpeg', frames: 0 })
    try {
      recorder.finish()
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(RecordingNotReadyError)
      expect((e as RecordingNotReadyError).reason).toBe('jpeg')
    }
  })

  it('reports no keyframe when only P-frames and bare IDRs arrive', () => {
    const recorder = new Mp4Recorder({ now: clock().now })
    recorder.frame(enveloped(P(), false))
    recorder.frame(enveloped(annexB(Buffer.from([0x65, 1, 2])), true)) // IDR without SPS/PPS
    expect(recorder.status).toMatchObject({ started: false, codec: 'h264', frames: 0 })
    expect(() => recorder.finish()).toThrow(/no decodable H.264 keyframe/)
  })

  it('stops keeping frames at the size cap and still muxes what it kept', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now, maxBytes: IDR().length + P().length })
    recorder.frame(enveloped(IDR(), true))
    c.advance(100)
    recorder.frame(enveloped(P(), false))
    c.advance(100)
    recorder.frame(enveloped(P(4), false)) // past the cap: the cutoff
    expect(recorder.status).toMatchObject({ frames: 2, truncated: 'size-limit' })
    // Finished long after the cutoff, the duration still ends at the cutoff frame, so the
    // last kept frame does not hold for the time nobody was recording.
    c.advance(60_000)
    expect(recorder.finish()).toMatchObject({ frames: 2, truncated: 'size-limit', durationMs: 200 })
  })

  it('holds a still screen last frame until a normal finish', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now })
    recorder.frame(enveloped(IDR(), true))
    c.advance(2_000)
    expect(recorder.finish()).toMatchObject({ frames: 1, durationMs: 2_000 })
  })

  it('freezes at the loss time, so the last frame holds until then and no longer', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now })
    recorder.frame(enveloped(IDR(), true))
    c.advance(100)
    recorder.frame(enveloped(P(), false))
    c.advance(1_900)
    recorder.freeze(c.now())
    recorder.frame(enveloped(P(4), false)) // after the freeze: not kept
    c.advance(60_000)
    expect(recorder.finish()).toMatchObject({ frames: 2, durationMs: 2_000 })
  })

  it('freezes at the last retained frame when no loss time is known', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now })
    recorder.frame(enveloped(IDR(), true))
    c.advance(100)
    recorder.frame(enveloped(P(), false))
    c.advance(60_000)
    recorder.freeze()
    // The cutoff is the last frame, and its sample keeps the 33 ms floor past it, so the
    // reported duration is the encoded 133, not the 100 ms span to that frame.
    const done = recorder.finish()
    expect(done).toMatchObject({ frames: 2, durationMs: 133 })
    expect(done.durationMs).toBe(encodedDurationMs(done.mp4))
  })

  it('reports the encoded duration where the sample floors push past the recording end', () => {
    // Finished the instant its only frame arrived: the span is 0, the sample floor is 33.
    const instant = new Mp4Recorder({ now: clock().now })
    instant.frame(enveloped(IDR(), true))
    const instantDone = instant.finish()
    expect(instantDone.durationMs).toBe(33)
    expect(instantDone.durationMs).toBe(encodedDurationMs(instantDone.mp4))

    // A burst at one instant, frozen with no loss time: 1 ms for the first sample's floor,
    // then the last sample's 33, where the span to the last frame is 0.
    const burst = new Mp4Recorder({ now: clock().now })
    burst.frame(enveloped(IDR(), true))
    burst.frame(enveloped(P(), false))
    burst.freeze()
    const burstDone = burst.finish()
    expect(burstDone.durationMs).toBe(34)
    expect(burstDone.durationMs).toBe(encodedDurationMs(burstDone.mp4))

    // Frozen 10 ms after the last frame: that hold is under the floor, so the file plays
    // 133 ms where the span to the loss is 110.
    const c = clock()
    const cutShort = new Mp4Recorder({ now: c.now })
    cutShort.frame(enveloped(IDR(), true))
    c.advance(100)
    cutShort.frame(enveloped(P(), false))
    c.advance(10)
    cutShort.freeze(c.now())
    const cutShortDone = cutShort.finish()
    expect(cutShortDone.durationMs).toBe(133)
    expect(cutShortDone.durationMs).toBe(encodedDurationMs(cutShortDone.mp4))
  })

  it('cuts the recording where the SPS changes, rather than muxing against the first one', () => {
    const c = clock()
    const recorder = new Mp4Recorder({ now: c.now })
    recorder.frame(enveloped(IDR(), true))
    c.advance(250)
    const rotated = annexB(spsNal(30, 40), PPS, Buffer.from([0x65, 5, 5]))
    recorder.frame(enveloped(rotated, true)) // the cutoff
    recorder.frame(enveloped(P(), false))
    expect(recorder.status).toMatchObject({ frames: 1, truncated: 'sps-changed' })
    c.advance(60_000)
    expect(recorder.finish()).toMatchObject({ frames: 1, durationMs: 250 })
  })
})
