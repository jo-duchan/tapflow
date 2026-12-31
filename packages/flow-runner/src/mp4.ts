import {
  CODEC_AUDIO, CODEC_H264, HEADER_SIZE, hasEnvelope, parseSpsDimensions, readEnvelopeFlags, splitNalUnits,
} from '@tapflowio/agent-core/utils'
import { carriesParameterSets } from './video.js'

/**
 * An MP4 cut from the H.264 access units a holder already receives (#1065), for a recording a
 * person opens outside tapflow. A flow's video (`video.ts`) keeps the frames in their envelopes
 * for the dashboard's own player; this is the other shape, one file any player opens.
 *
 * **Nothing is re-encoded or decoded.** Each access unit becomes one MP4 sample with its NAL
 * units length-prefixed, the SPS and PPS move into the `avcC` box, and sample durations come
 * from receive times, so a still screen holds its last frame for as long as it was still.
 * Audio is not recorded: the stream's audio frames are dropped here, as a flow's video drops
 * them. A JPEG stream cannot be muxed without re-encoding, so it is reported, never converted.
 */

/** One H.264 access unit in Annex B form, on the recording's clock. */
export interface Mp4SampleInput {
  data: Uint8Array
  atMs: number
  keyframe: boolean
}

const TIMESCALE = 1000

function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length + 8, 0)
  head.write(type, 4, 'ascii')
  return Buffer.concat([head, body])
}

function fullBox(type: string, version: number, flags: number, ...parts: Buffer[]): Buffer {
  const head = Buffer.alloc(4)
  head[0] = version
  head.writeUIntBE(flags, 1, 3)
  return box(type, head, ...parts)
}

function u32(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => out.writeUInt32BE(v >>> 0, i * 4))
  return out
}

function u16(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 2)
  values.forEach((v, i) => out.writeUInt16BE(v & 0xffff, i * 2))
  return out
}

/** The identity matrix every visual track header carries, in 16.16 fixed point. */
const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000)

interface Sample {
  data: Buffer
  atMs: number
  keyframe: boolean
}

/**
 * Mux Annex B access units into one MP4. The first sample must carry the SPS and PPS, as a
 * decodable keyframe does; later parameter sets are dropped, so a stream that changes its SPS
 * mid-recording (a rotation to another size) is the caller's to stop at, not this function's to
 * paper over. `durationMs` places the end of the last sample on the samples' clock.
 */
export function muxH264Mp4(samples: Mp4SampleInput[], opts: { durationMs?: number } = {}): Buffer {
  return muxH264Mp4WithDuration(samples, opts).mp4
}

/**
 * The mux and the duration it encoded. The two can differ from the end the caller asked for:
 * a burst of samples at one instant still takes a millisecond each in the table, and the last
 * sample keeps a floor under its hold, so a recording cut at its last frame (the `freeze()`
 * fallback) plays a little past that frame. Whoever reports a duration reports this one, or
 * the report and the file disagree.
 */
function muxH264Mp4WithDuration(
  samples: Mp4SampleInput[], opts: { durationMs?: number } = {},
): { mp4: Buffer; durationMs: number } {
  let sps: Uint8Array | undefined
  let pps: Uint8Array | undefined
  const kept: Sample[] = []
  for (const sample of samples) {
    const nals = splitNalUnits(sample.data).filter((nal) => nal.length > 0)
    for (const nal of nals) {
      const type = nal[0]! & 0x1f
      if (type === 7 && !sps) sps = nal
      else if (type === 8 && !pps) pps = nal
    }
    // Slices and SEI are the sample. Parameter sets live in avcC, and an access unit delimiter
    // or end marker means nothing to a player reading sample boundaries from the table.
    const body = nals.filter((nal) => [1, 5, 6].includes(nal[0]! & 0x1f))
    if (body.length === 0) continue
    const data = Buffer.concat(body.flatMap((nal) => [u32(nal.length), Buffer.from(nal)]))
    kept.push({
      data,
      atMs: Math.max(0, Math.round(sample.atMs)),
      keyframe: sample.keyframe || body.some((nal) => (nal[0]! & 0x1f) === 5),
    })
  }
  if (!sps || !pps) throw new Error('cannot mux MP4: the recording has no SPS/PPS pair to configure a decoder with')
  if (kept.length === 0) throw new Error('cannot mux MP4: the recording has no video samples')
  const dimensions = parseSpsDimensions(sps)
  if (!dimensions) throw new Error('cannot mux MP4: the stream SPS declares no picture size')
  const { width, height } = dimensions

  const durations = kept.map((sample, i) => {
    const next = kept[i + 1]
    if (next) return Math.max(1, next.atMs - sample.atMs)
    const tail = opts.durationMs === undefined ? undefined : Math.round(opts.durationMs) - sample.atMs
    const previous = i > 0 ? Math.max(1, sample.atMs - kept[i - 1]!.atMs) : 1000
    return Math.max(33, tail ?? previous)
  })
  const totalMs = durations.reduce((sum, d) => sum + d, 0)

  const avcC = box('avcC', Buffer.from([
    1, sps[1]!, sps[2]!, sps[3]!, 0xff, 0xe1,
  ]), u16(sps.length), Buffer.from(sps), Buffer.from([1]), u16(pps.length), Buffer.from(pps))
  const avc1 = box('avc1',
    Buffer.alloc(6), u16(1), // reserved, data reference index
    u16(0, 0), u32(0, 0, 0), // version, revision, vendor, temporal and spatial quality
    u16(width, height),
    u32(0x00480000, 0x00480000), // 72 dpi, the value players expect when no density is known
    u32(0), u16(1), // reserved, frames per sample
    Buffer.alloc(32), // compressor name, empty
    u16(0x0018), Buffer.from([0xff, 0xff]), // depth, pre-defined -1
    avcC)
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1)

  const sttsEntries: { count: number; delta: number }[] = []
  for (const delta of durations) {
    const last = sttsEntries.at(-1)
    if (last && last.delta === delta) last.count++
    else sttsEntries.push({ count: 1, delta })
  }
  // The sample tables are written into preallocated buffers, never spread into call arguments:
  // a long recording holds well past the argument count a spread survives (about 130k samples
  // threw RangeError), and the tables are the one place that grows with every frame.
  const sttsBody = Buffer.alloc(sttsEntries.length * 8)
  sttsEntries.forEach((e, i) => {
    sttsBody.writeUInt32BE(e.count >>> 0, i * 8)
    sttsBody.writeUInt32BE(e.delta >>> 0, i * 8 + 4)
  })
  const stts = fullBox('stts', 0, 0, u32(sttsEntries.length), sttsBody)
  const keyframes = kept.flatMap((sample, i) => (sample.keyframe ? [i + 1] : []))
  const stssBody = Buffer.alloc(keyframes.length * 4)
  keyframes.forEach((sampleNumber, i) => stssBody.writeUInt32BE(sampleNumber >>> 0, i * 4))
  const stss = keyframes.length > 0 && keyframes.length < kept.length
    ? fullBox('stss', 0, 0, u32(keyframes.length), stssBody)
    : Buffer.alloc(0)
  const stszBody = Buffer.alloc(kept.length * 4)
  kept.forEach((s, i) => stszBody.writeUInt32BE(s.data.length >>> 0, i * 4))
  const stsz = fullBox('stsz', 0, 0, u32(0, kept.length), stszBody)
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1, kept.length, 1))

  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'), u32(512),
    Buffer.from('isomiso2avc1mp41', 'ascii'))
  const mdatBody = Buffer.concat(kept.map((s) => s.data))

  // The chunk offset names where mdat's body lands, which depends on moov's size, which the
  // offset itself is part of. Its width is fixed, so building moov once with a placeholder
  // measures it, and the second build writes the real offset at the same size.
  const moov = (chunkOffset: number): Buffer => box('moov',
    fullBox('mvhd', 0, 0,
      u32(0, 0, TIMESCALE, totalMs), // creation, modification, timescale, duration
      u32(0x00010000), u16(0x0100, 0), u32(0, 0), MATRIX, Buffer.alloc(24), u32(2)),
    box('trak',
      fullBox('tkhd', 0, 3, // enabled, in movie
        u32(0, 0, 1, 0, totalMs), u32(0, 0), u16(0, 0, 0, 0), MATRIX,
        u32(width * 0x10000, height * 0x10000)),
      box('mdia',
        fullBox('mdhd', 0, 0, u32(0, 0, TIMESCALE, totalMs), u16(0x55c4, 0)), // language und
        fullBox('hdlr', 0, 0, u32(0), Buffer.from('vide', 'ascii'), u32(0, 0, 0),
          Buffer.from('VideoHandler\0', 'ascii')),
        box('minf',
          fullBox('vmhd', 0, 1, u16(0, 0, 0, 0)),
          box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
          box('stbl', stsd, stts, stss, stsz, stsc,
            fullBox('stco', 0, 0, u32(1), u32(chunkOffset)))))))
  const moovSize = moov(0).length
  return {
    mp4: Buffer.concat([ftyp, moov(ftyp.length + moovSize + 8), box('mdat', mdatBody)]),
    durationMs: totalMs,
  }
}

/** The most one recording keeps in memory. The flow video cap, for the same reason: a recording
 *  nobody stops must not grow until the process dies. Past it the frames kept still mux. */
export const MAX_MP4_RECORDING_BYTES = 100 * 1024 * 1024

export type RecordingNotReadyReason = 'jpeg' | 'no-keyframe'

/** `finish` on a recording nothing decodable arrived for. The reason is what the caller acts on:
 *  a JPEG stream needs a boot that asks for H.264, a missing keyframe needs more time. */
export class RecordingNotReadyError extends Error {
  constructor(readonly reason: RecordingNotReadyReason, message: string) {
    super(message)
  }
}

export interface RecordingStatus {
  /** A decodable keyframe arrived and frames are being kept. */
  started: boolean
  /** What the stream is sending, once a frame has said. */
  codec: 'h264' | 'jpeg' | null
  frames: number
  bytes: number
  /** Wall time since the recorder was made, whether or not a keyframe has started the video. */
  durationMs: number
  /** Why frames stopped being kept, when they did: the size cap, or a new SPS mid-recording. */
  truncated?: 'size-limit' | 'sps-changed'
}

export interface FinishedRecording {
  mp4: Buffer
  frames: number
  /** The duration encoded in the MP4, sample floors included, not the wall-clock span. */
  durationMs: number
  truncated?: 'size-limit' | 'sps-changed'
}

/**
 * Collects one session's stream frames into an MP4. Frames arrive in their envelopes, as the
 * relay forwards them; the first decodable keyframe starts the video, so P-frames that precede
 * it (and a JPEG stream, which is reported rather than kept) cost nothing. Not verified against
 * a real device in the change that added it: the frames here are synthetic in its tests, and a
 * device whose encoder puts SPS/PPS on its first IDR only (scrcpy) may never offer a decodable
 * keyframe to a recording that starts mid-stream. That reads as `started: false`, not as a file.
 */
export class Mp4Recorder {
  private readonly now: () => number
  private readonly maxBytes: number
  private readonly madeAt: number
  private clockBase: number | null = null
  private codec: 'h264' | 'jpeg' | null = null
  private samples: Mp4SampleInput[] = []
  private bytes = 0
  private sps: Buffer | null = null
  private truncated: RecordingStatus['truncated']
  /** When retaining stopped, on the same clock as `clockBase`: a truncated or frozen recording
   *  ends there, not whenever `finish` is called, or its last frame would hold for the whole
   *  time between. */
  private cutoffAt: number | null = null
  private frozen = false

  constructor(opts: { now?: () => number; maxBytes?: number } = {}) {
    this.now = opts.now ?? Date.now
    this.maxBytes = opts.maxBytes ?? MAX_MP4_RECORDING_BYTES
    this.madeAt = this.now()
  }

  /**
   * Stop retaining frames and end the recording at `atMs`, on the recorder's clock. The caller
   * that knows when the session was lost passes that time, so a still screen holds its last
   * frame until the loss and no longer. With no time, the cutoff is the last retained frame:
   * a loss discovered after the fact must not invent a hold past the last frame actually kept.
   * The first cutoff wins, so a later freeze cannot stretch a truncated recording.
   */
  freeze(atMs?: number): void {
    if (this.frozen) return
    this.frozen = true
    if (this.cutoffAt !== null) return
    const last = this.samples.at(-1)
    const lastAt = this.clockBase !== null && last ? this.clockBase + last.atMs : null
    const cutoff = atMs ?? lastAt ?? this.now()
    this.cutoffAt = lastAt === null ? cutoff : Math.max(cutoff, lastAt)
  }

  /** A binary message from the relay: a frame of the session being recorded. */
  frame(data: Buffer): void {
    if (this.frozen) return
    if (!hasEnvelope(data)) return
    const { codec, keyframe } = readEnvelopeFlags(data)
    if (codec === CODEC_AUDIO) return
    const payload = data.subarray(HEADER_SIZE)
    if (codec !== CODEC_H264) {
      if (this.clockBase === null) this.codec = 'jpeg'
      return
    }
    this.codec = 'h264'
    if (this.truncated) return
    if (this.clockBase === null) {
      if (!keyframe || !carriesParameterSets(payload)) return
      this.clockBase = this.now()
      this.sps = this.spsOf(payload)
    } else {
      const sps = this.spsOf(payload)
      if (sps && this.sps && !sps.equals(this.sps)) {
        // A new picture size or profile: samples after it would not decode against the avcC the
        // first SPS wrote. Keep what muxes cleanly and say the recording was cut.
        this.truncated = 'sps-changed'
        this.cutoffAt = this.now()
        return
      }
    }
    if (this.bytes + payload.length > this.maxBytes) {
      this.truncated = 'size-limit'
      this.cutoffAt = this.now()
      return
    }
    this.bytes += payload.length
    this.samples.push({
      data: Buffer.from(payload),
      atMs: this.now() - this.clockBase,
      keyframe,
    })
  }

  get status(): RecordingStatus {
    return {
      started: this.clockBase !== null,
      codec: this.codec,
      frames: this.samples.length,
      bytes: this.bytes,
      durationMs: Math.max(0, (this.cutoffAt ?? this.now()) - this.madeAt),
      ...(this.truncated ? { truncated: this.truncated } : {}),
    }
  }

  /** The MP4, or why there is none. Callable once; the samples are the recording either way. */
  finish(): FinishedRecording {
    if (this.clockBase === null || this.samples.length === 0) {
      throw this.codec === 'jpeg'
        ? new RecordingNotReadyError('jpeg',
          'the device is streaming JPEG, which cannot be recorded as MP4 without re-encoding')
        : new RecordingNotReadyError('no-keyframe',
          'no decodable H.264 keyframe arrived while recording, so there is nothing to mux')
    }
    // Truncated or frozen, the end is the cutoff; otherwise the clock now, so a still
    // screen's last frame holds until the recording is stopped. The duration reported is
    // the one the mux encoded, which the sample floors can push past that end.
    const endMs = Math.max(0, (this.cutoffAt ?? this.now()) - this.clockBase)
    const { mp4, durationMs } = muxH264Mp4WithDuration(this.samples, { durationMs: endMs })
    return {
      mp4,
      frames: this.samples.length,
      durationMs,
      ...(this.truncated ? { truncated: this.truncated } : {}),
    }
  }

  private spsOf(payload: Buffer): Buffer | null {
    for (const nal of splitNalUnits(payload)) {
      if (nal.length > 0 && (nal[0]! & 0x1f) === 7) return Buffer.from(nal)
    }
    return null
  }
}
