import { afterEach, describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EmulatorVideo, detectCornerRadius, ensureExecutable, resetMmapSuspects, sweepStaleMmapFiles, type EncoderProcess } from '../emulator/EmulatorVideo'
import { EmulatorGrpcClient, type RawEmulatorController } from '../emulator/EmulatorGrpcClient'
import type { ScrcpyFrame } from '../scrcpy/ScrcpyVideo'

// A controllable fake gRPC client: yields the given frames, then blocks until cancel() (so the
// capture stream stays open like a live emulator) — cancel rejects the wait to end cleanly.
function fakeClient(frames: Array<{ image: Buffer; width: number; height: number }>): EmulatorGrpcClient {
  const raw: RawEmulatorController = {
    streamScreenshot() {
      let onCancel: (e: Error) => void = () => {}
      const call = {
        cancel() { onCancel(new Error('cancelled')) },
        async *[Symbol.asyncIterator]() {
          for (let i = 0; i < frames.length; i++) {
            const f = frames[i]!
            yield { image: f.image, seq: i, format: { rotation: { rotation: 'PORTRAIT' }, width: f.width, height: f.height } }
          }
          await new Promise<void>((_, reject) => { onCancel = reject })
        },
      }
      return call as never
    },
    sendTouch: vi.fn(),
    streamInputEvent: vi.fn(),
    getDisplayConfigurations: vi.fn((_e: unknown, _o: unknown, cb: (e: null, r: unknown) => void) => cb(null, { displays: [] })) as unknown as RawEmulatorController['getDisplayConfigurations'], sendKey: vi.fn(), sendMouse: vi.fn(), sendWheel: vi.fn(), close: vi.fn(),
    // Video tests never reach these, but `RawEmulatorController` declares them and a double short
    // of a member is what #418 shipped behind a cast. Present so the annotation means something.
    streamAudio: vi.fn(), getClipboard: vi.fn(), setClipboard: vi.fn(),
    getStatus: vi.fn((_e: unknown, _o: unknown, cb: (e: null, r: unknown) => void) => cb(null, { version: '36.6.11.0' })) as unknown as RawEmulatorController['getStatus'],
  }
  return new EmulatorGrpcClient('x', raw)
}

// A fake encoder: records stdin writes (frame headers), and lets the test push stdout chunks. It
// deliberately does NOT clear its data listener on removeAllListeners, so a "late" stdout chunk
// after stop() still reaches onEncoderOutput — exercising EmulatorVideo's enqueue-after-close guard.
// `writeReturns:false` simulates a saturated stdin (backpressure); exit()/error()/drain() let a test
// fire the corresponding encoder events.
function fakeEncoder(opts: { writeReturns?: boolean } = {}) {
  let dataCb: ((c: Buffer) => void) | null = null
  let exitCb: ((code: number | null) => void) | null = null
  let errorCb: ((e: Error) => void) | null = null
  let drainCb: (() => void) | null = null
  const stdinWrites: Buffer[] = []
  const enc = {
    stdin: {
      write: (c: Buffer) => { stdinWrites.push(c); return opts.writeReturns ?? true },
      end: () => {}, destroyed: false,
      on: () => {},
      once: (_e: string, cb: () => void) => { drainCb = cb },
    },
    stdout: { on: (_e: string, cb: (c: Buffer) => void) => { dataCb = cb }, removeAllListeners: () => {} },
    stderr: { on: () => {} },
    on: (e: string, cb: (arg: never) => void) => { if (e === 'exit') exitCb = cb as never; else if (e === 'error') errorCb = cb as never; return enc },
    kill: vi.fn(),
  }
  return {
    enc: enc as unknown as EncoderProcess,
    stdinWrites,
    push: (b: Buffer) => dataCb?.(b),
    exit: (code: number | null) => exitCb?.(code),
    error: (e: Error) => errorCb?.(e),
    drain: () => drainCb?.(),
  }
}

// Build the encoder's Annex B output framing: [len:u32][flags:u8][payload].
function framed(payload: Buffer, keyframe: boolean): Buffer {
  const head = Buffer.alloc(5)
  head.writeUInt32BE(payload.length + 1, 0)
  head[4] = keyframe ? 1 : 0
  return Buffer.concat([head, payload])
}

function rgba(w: number, h: number): Buffer { return Buffer.alloc(w * h * 4) }

describe('detectCornerRadius', () => {
  // left edge black for the top `r` rows (the baked rounded corner is exact 0,0,0), rest white.
  function withCorner(w: number, h: number, r: number): Buffer {
    const b = Buffer.alloc(w * h * 4, 255)
    for (let y = 0; y < r; y++) { const o = (y * w) * 4; b[o] = 0; b[o + 1] = 0; b[o + 2] = 0 }
    return b
  }

  it('measures the black corner run as a fraction of width', () => {
    expect(detectCornerRadius(withCorner(40, 80, 6), 40, 80)).toBeCloseTo(6 / 40)
  })

  it('returns 0 for square content (no black corner)', () => {
    expect(detectCornerRadius(Buffer.alloc(40 * 80 * 4, 255), 40, 80)).toBe(0)
  })

  it('returns 0 when the whole edge is black (runaway → not a corner)', () => {
    expect(detectCornerRadius(Buffer.alloc(40 * 80 * 4, 0), 40, 80)).toBe(0)
  })
})

describe('EmulatorVideo', () => {
  it('resolves start() with the first frame dimensions and pipes RGBA to the encoder', async () => {
    const fe = fakeEncoder()
    const video = new EmulatorVideo(fakeClient([{ image: rgba(8, 16), width: 8, height: 16 }]), {
      spawnEncoder: () => fe.enc,
    })
    const info = await video.start()
    expect(info).toEqual({ width: 8, height: 16, rotation: 'PORTRAIT', cornerRadius: 0 })
    // The first frame is written: [0x00][w][h][len] header + RGBA payload.
    expect(fe.stdinWrites.length).toBeGreaterThanOrEqual(2)
    expect(fe.stdinWrites[0][0]).toBe(0x00)
    expect(fe.stdinWrites[0].readUInt32BE(1)).toBe(8)  // width
    expect(fe.stdinWrites[0].readUInt32BE(5)).toBe(16) // height
    video.stop()
  })

  it('parses the encoder Annex B framing across split chunks into {payload, keyframe}', async () => {
    const fe = fakeEncoder()
    const video = new EmulatorVideo(fakeClient([{ image: rgba(8, 16), width: 8, height: 16 }]), {
      spawnEncoder: () => fe.enc,
    })
    await video.start()
    const reader = video.frames().getReader()

    const idr = framed(Buffer.from([7, 8, 5]), true)
    const pframe = framed(Buffer.from([1, 1, 1, 1]), false)
    // Split the IDR mid-frame and merge the P-frame into the tail, to test buffering.
    fe.push(idr.subarray(0, 3))
    fe.push(Buffer.concat([idr.subarray(3), pframe]))

    const a = await reader.read()
    const b = await reader.read()
    expect(a.value).toMatchObject({ keyframe: true })
    expect([...(a.value as ScrcpyFrame).payload]).toEqual([7, 8, 5])
    expect(b.value).toMatchObject({ keyframe: false })
    expect([...(b.value as ScrcpyFrame).payload]).toEqual([1, 1, 1, 1])
    video.stop()
  })

  it('drops late encoder output after teardown without crashing (enqueue-after-close guard)', async () => {
    const fe = fakeEncoder()
    const video = new EmulatorVideo(fakeClient([{ image: rgba(8, 16), width: 8, height: 16 }]), {
      spawnEncoder: () => fe.enc,
    })
    await video.start()
    video.frames() // open + close the controller via stop()
    video.stop()
    // A late stdout chunk (the encoder flushes asynchronously) must be dropped, not enqueued.
    expect(() => fe.push(framed(Buffer.from([9, 9]), true))).not.toThrow()
  })

  it('flushes the trailing frame when the source goes static (no freeze on small changes)', async () => {
    vi.useFakeTimers()
    try {
      const fe = fakeEncoder()
      // 3 frames arrive ~together then the source hangs (static). Frames 2 & 3 fall inside the 30fps
      // interval — a plain drop would lose the final update; the trailing flush must still deliver it.
      const client = fakeClient([
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
      ])
      const video = new EmulatorVideo(client, { fps: 30, spawnEncoder: () => fe.enc })
      await video.start()
      await vi.advanceTimersByTimeAsync(40) // let the pump consume 2 & 3, then fire the flush timer
      const framesWritten = fe.stdinWrites.filter((b) => b.length === 13 && b[0] === 0x00).length
      expect(framesWritten).toBe(2) // leading frame 1 + trailing-flushed frame 3 (frame 2 superseded)
      video.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  // A foldable swaps which physical display is on, so the frame size changes mid-stream — and the
  // agent de-normalises touches with the screen's `videoWidth/Height`, which on the gRPC path came from
  // `adb wm size` once at boot. Measured on a Pixel 9 Pro Fold: `wm size` reports the natural
  // 2076x2152 while the live display is 2152x2076, so touches landed rotated 90° counter-clockwise
  // before anyone folded anything. This callback is how the size reaches the agent.
  it('reports a mid-stream size change to its caller', async () => {
    vi.useFakeTimers()
    try {
      const fe = fakeEncoder()
      const seen: Array<[number, number]> = []
      const client = fakeClient([
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(16, 8), width: 16, height: 8 },  // the aspect flips, as folding does
      ])
      const video = new EmulatorVideo(client, {
        fps: 30, spawnEncoder: () => fe.enc, onSizeChange: (w, h) => seen.push([w, h]),
      })
      await video.start()
      await vi.advanceTimersByTimeAsync(40)
      expect(seen).toContainEqual([16, 8])
      video.stop()
    } finally { vi.useRealTimers() }
  })

  // The pair for the absence below: without it, "not called again" also describes a callback that
  // was never wired up at all.
  it('does not report a size that did not change', async () => {
    vi.useFakeTimers()
    try {
      const fe = fakeEncoder()
      const seen: Array<[number, number]> = []
      const client = fakeClient([
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
      ])
      const video = new EmulatorVideo(client, {
        fps: 30, spawnEncoder: () => fe.enc, onSizeChange: (w, h) => seen.push([w, h]),
      })
      await video.start()
      await vi.advanceTimersByTimeAsync(40)
      // Exactly one report — the first frame, which fixes the size. The two that follow are the
      // same size and must be silent.
      expect(seen).toEqual([[8, 16]])
      video.stop()
    } finally { vi.useRealTimers() }
  })

  it('rejects start() when the capture errors before the first frame (→ scrcpy fallback)', async () => {
    const raw: RawEmulatorController = {
      streamScreenshot() {
        return { cancel() {}, async *[Symbol.asyncIterator]() { throw new Error('16 UNAUTHENTICATED') } } as never
      },
      sendTouch: vi.fn(), streamInputEvent: vi.fn(), sendKey: vi.fn(), sendMouse: vi.fn(), sendWheel: vi.fn(), close: vi.fn(),
      streamAudio: vi.fn(), getClipboard: vi.fn(), setClipboard: vi.fn(), getDisplayConfigurations: vi.fn(), getStatus: vi.fn(),
    }
    const fe = fakeEncoder()
    const video = new EmulatorVideo(new EmulatorGrpcClient('x', raw), { spawnEncoder: () => fe.enc })
    await expect(video.start()).rejects.toThrow('UNAUTHENTICATED')
  })

  it('rejects start() when the encoder dies before the first frame (→ scrcpy fallback)', async () => {
    const fe = fakeEncoder()
    // Capture yields nothing then blocks (live emulator), so only the encoder-exit path can settle.
    const video = new EmulatorVideo(fakeClient([]), { spawnEncoder: () => fe.enc })
    const started = video.start()
    fe.exit(1)
    await expect(started).rejects.toThrow('encoder exited (1)')
    video.stop()
  })

  it('drops frames while the encoder stdin is saturated (backpressure, no unbounded buffering)', async () => {
    vi.useFakeTimers()
    try {
      const fe = fakeEncoder({ writeReturns: false }) // stdin never drains on its own
      const video = new EmulatorVideo(fakeClient([
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
        { image: rgba(8, 16), width: 8, height: 16 },
      ]), { fps: 30, spawnEncoder: () => fe.enc })
      await video.start()                    // frame 1 writes; write()=false → busy
      await vi.advanceTimersByTimeAsync(40)   // trailing flush fires but the encoder is busy → dropped
      const framesWritten = fe.stdinWrites.filter((b) => b.length === 13 && b[0] === 0x00).length
      expect(framesWritten).toBe(1)           // only frame 1; the rest dropped instead of buffered
      video.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

// followups M3: a lost encoder exec bit makes spawn EACCES → silent scrcpy fallback (no audio/host-mute); ensureExecutable self-heals it.
describe('ensureExecutable', () => {
  it('restores the exec bit on a non-executable binary', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-encoder-'))
    const bin = path.join(dir, 'emulator-encoder')
    try {
      fs.writeFileSync(bin, '#!/bin/sh\n')
      fs.chmodSync(bin, 0o644) // no exec bit — as an install that lost the mode leaves it
      expect(() => fs.accessSync(bin, fs.constants.X_OK)).toThrow()

      ensureExecutable(bin)

      expect(() => fs.accessSync(bin, fs.constants.X_OK)).not.toThrow()
      expect(fs.statSync(bin).mode & 0o111).not.toBe(0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is a no-op (no throw) when the binary is already executable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-encoder-'))
    const bin = path.join(dir, 'emulator-encoder')
    try {
      fs.writeFileSync(bin, '#!/bin/sh\n')
      fs.chmodSync(bin, 0o755)
      expect(() => ensureExecutable(bin)).not.toThrow()
      expect(() => fs.accessSync(bin, fs.constants.X_OK)).not.toThrow()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not throw when the binary is missing (spawn will surface the real error)', () => {
    expect(() => ensureExecutable('/no/such/emulator-encoder')).not.toThrow()
  })
})

// --- MMAP transport ------------------------------------------------------------------------------------------

// An emulator that speaks the MMAP transport. `write` stands in for the emulator writing a frame into the file before
// the reply arrives; leave it out to model one that accepted the transport and never wrote (37.3.10's answer to a bad
// handle). `failFirst` makes the first stream (the MMAP one) error before any frame. Records every request.
function mmapClient(opts: {
  version?: string | null
  frames?: Array<{ width: number; height: number; write?: (file: string) => void }>
  inlineFrames?: Array<{ image: Buffer; width: number; height: number }>
  failFirst?: Error
  endAfterFrames?: Error
}) {
  const requests: Array<Record<string, unknown>> = []
  const raw: RawEmulatorController = {
    streamScreenshot(format: never) {
      const req = format as Record<string, unknown>
      requests.push(req)
      const transport = req.transport as { handle: string } | undefined
      const first = requests.length === 1
      let onCancel: (e: Error) => void = () => {}
      return {
        cancel() { onCancel(new Error('cancelled')) },
        async *[Symbol.asyncIterator]() {
          if (first && opts.failFirst) throw opts.failFirst
          if (transport) {
            const file = transport.handle.replace(/^file:\/\//, '')
            for (const [i, f] of (opts.frames ?? []).entries()) {
              f.write?.(file)
              yield { image: Buffer.alloc(0), seq: i, format: { rotation: { rotation: 'PORTRAIT' }, width: f.width, height: f.height } }
            }
            if (opts.endAfterFrames) throw opts.endAfterFrames
          } else {
            for (const [i, f] of (opts.inlineFrames ?? []).entries()) {
              yield { image: f.image, seq: i, format: { rotation: { rotation: 'PORTRAIT' }, width: f.width, height: f.height } }
            }
          }
          await new Promise<void>((_, reject) => { onCancel = reject })
        },
      } as never
    },
    sendTouch: vi.fn(), streamInputEvent: vi.fn(), sendKey: vi.fn(), sendMouse: vi.fn(), sendWheel: vi.fn(), close: vi.fn(),
    streamAudio: vi.fn(), getClipboard: vi.fn(), setClipboard: vi.fn(), getDisplayConfigurations: vi.fn(),
    getStatus: vi.fn((_e: unknown, _o: unknown, cb: (e: Error | null, r?: { version: string }) => void) =>
      opts.version === null ? cb(new Error('14 UNAVAILABLE')) : cb(null, { version: opts.version ?? '37.3.10.0 (37.3.10-16970787)' })) as unknown as RawEmulatorController['getStatus'],
  }
  return { client: new EmulatorGrpcClient('x', raw), requests }
}

// Writes a w×h frame at the head of the file, with a black left edge `r` rows tall (the baked corner).
function writeFrame(w: number, h: number, r = 0) {
  return (file: string) => {
    const b = Buffer.alloc(w * h * 4, 255)
    for (let y = 0; y < r; y++) { const o = y * w * 4; b[o] = 0; b[o + 1] = 0; b[o + 2] = 0 }
    const fd = fs.openSync(file, 'r+')
    fs.writeSync(fd, b, 0, b.length, 0)
    fs.closeSync(fd)
  }
}

// Directories a test made, removed after it whatever its outcome (the video's stop() removes only the frame file).
const tmpDirs: string[] = []
function tmpDir(prefix = 'tapflow-mmap-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('EmulatorVideo — MMAP transport', () => {
  const tmp = () => tmpDir()
  const spawned = () => {
    const calls: string[][] = []
    const encoders: ReturnType<typeof fakeEncoder>[] = []
    return {
      calls, encoders,
      spawn: (_fps: number, args: string[]) => { calls.push(args); const fe = fakeEncoder(); encoders.push(fe); return fe.enc },
    }
  }

  it('asks a new-enough emulator for MMAP at the session box, hands the encoder the file, and sends only sizes', async () => {
    resetMmapSuspects()
    const dir = tmp()
    // The corner radius is read back out of the file: 6 black rows on a 40-wide frame.
    const { client, requests } = mmapClient({ frames: [{ width: 40, height: 80, write: writeFrame(40, 80, 6) }] })
    const sp = spawned()
    const sizes: number[][] = []
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: dir, spawnEncoder: sp.spawn, onSizeChange: (w, h) => sizes.push([w, h]) })
    const info = await video.start()
    expect(info).toEqual({ width: 40, height: 80, rotation: 'PORTRAIT', cornerRadius: 6 / 40 })
    expect(sizes).toEqual([[40, 80]])
    // Native asks the 4096 box, never 0×0.
    expect(requests[0]).toMatchObject({ width: 4096, height: 4096, transport: { channel: 'MMAP' } })
    const file = (requests[0]!.transport as { handle: string }).handle.replace('file://', '')
    expect(sp.calls[0]).toEqual(['--mmap', file])
    expect(path.dirname(file)).toBe(dir)
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.statSync(file).size).toBe(4096 * 4096 * 4)
    // The encoder gets [0x02][w][h] and no pixels.
    const writes = sp.encoders[0]!.stdinWrites
    expect(writes).toHaveLength(1)
    expect([...writes[0]!]).toEqual([0x02, 0, 0, 0, 40, 0, 0, 0, 80])
    video.stop()
    expect(fs.existsSync(file)).toBe(false)
  })

  it('keeps a downscale box as the request size', async () => {
    resetMmapSuspects()
    const { client, requests } = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }] })
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: tmp(), maxWidth: 1280, maxHeight: 1280, spawnEncoder: spawned().spawn })
    await video.start()
    expect(requests[0]).toMatchObject({ width: 1280, height: 1280 })
    video.stop()
  })

  it('stays inline on an emulator older than 37.2.12, or one that does not say', async () => {
    for (const version of ['37.2.11.0', null]) {
      resetMmapSuspects()
      const { client, requests } = mmapClient({ version, inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
      const sp = spawned()
      const video = new EmulatorVideo(client, { mmap: true, mmapDir: tmp(), spawnEncoder: sp.spawn })
      await video.start()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.transport).toBeUndefined()
      expect(sp.calls[0]).toEqual([])
      expect(sp.encoders[0]!.stdinWrites[0]![0]).toBe(0x00)
      video.stop()
    }
  })

  it('stays inline when mmap is not asked for', async () => {
    const { client, requests } = mmapClient({ inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const video = new EmulatorVideo(client, { spawnEncoder: spawned().spawn })
    await video.start()
    expect(requests[0]!.transport).toBeUndefined()
    video.stop()
  })

  it('falls back to inline once when the emulator never writes the file, and removes the file', async () => {
    resetMmapSuspects()
    const dir = tmp()
    const { client, requests } = mmapClient({ frames: [{ width: 8, height: 16 }], inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const sp = spawned()
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: dir, mmapKey: 'emulator-5554', spawnEncoder: sp.spawn })
    const info = await video.start()
    expect(info).toMatchObject({ width: 8, height: 16 })
    expect(requests).toHaveLength(2)
    expect(requests[1]!.transport).toBeUndefined()
    expect(sp.calls).toEqual([['--mmap', expect.any(String)], []])
    expect(sp.encoders[0]!.enc.kill).toHaveBeenCalled()
    expect(fs.readdirSync(dir)).toEqual([])
    // The inline retry runs on the same object: what its encoder produces must reach the viewer.
    const out = video.frames().getReader()
    sp.encoders[1]!.push(framed(Buffer.from([0, 0, 0, 1, 0x65]), true))
    await expect(out.read()).resolves.toMatchObject({ done: false, value: { keyframe: true } })
    video.stop()
  })

  it('falls back to inline when the MMAP stream errors before the first frame, and remembers the emulator', async () => {
    resetMmapSuspects()
    const first = mmapClient({ failFirst: new Error('13 INTERNAL'), inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const v1 = new EmulatorVideo(first.client, { mmap: true, mmapDir: tmp(), mmapKey: 'emulator-5554', spawnEncoder: spawned().spawn })
    await v1.start()
    expect(first.requests.map((r) => r.transport === undefined)).toEqual([false, true])
    v1.stop()
    // The same emulator is not asked for MMAP again in this process.
    const again = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }], inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const v2 = new EmulatorVideo(again.client, { mmap: true, mmapDir: tmp(), mmapKey: 'emulator-5554', spawnEncoder: spawned().spawn })
    await v2.start()
    expect(again.requests).toHaveLength(1)
    expect(again.requests[0]!.transport).toBeUndefined()
    v2.stop()
  })

  it('rejects when the inline retry fails too, so the caller falls back to scrcpy', async () => {
    resetMmapSuspects()
    const raw = mmapClient({ failFirst: new Error('13 INTERNAL') })
    // Second stream (inline) also dies before a frame: make the encoder exit.
    const sp = spawned()
    const video = new EmulatorVideo(raw.client, { mmap: true, mmapDir: tmp(), spawnEncoder: sp.spawn })
    const started = video.start()
    await vi.waitFor(() => expect(sp.encoders).toHaveLength(2))
    sp.encoders[1]!.exit(1)
    await expect(started).rejects.toThrow('encoder exited')
    video.stop()
  })

  it('marks an emulator whose MMAP stream dies right after starting', async () => {
    resetMmapSuspects()
    const crashy = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }], endAfterFrames: new Error('14 UNAVAILABLE') })
    const v1 = new EmulatorVideo(crashy.client, { mmap: true, mmapDir: tmp(), mmapKey: 'emulator-5556', spawnEncoder: spawned().spawn })
    const out = v1.frames().getReader()
    await v1.start()
    // The output closes once the stream's error has been handled, so the mark is in place by then.
    await expect(out.read()).resolves.toMatchObject({ done: true })
    const next = mmapClient({ inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const v2 = new EmulatorVideo(next.client, { mmap: true, mmapDir: tmp(), mmapKey: 'emulator-5556', spawnEncoder: spawned().spawn })
    await v2.start()
    expect(next.requests[0]!.transport).toBeUndefined()
    v2.stop()
    v1.stop()
  })

  it('sends a size message for every forwarded frame even while the encoder is saturated', async () => {
    resetMmapSuspects()
    // stdin reports full on every write. The second frame (throttled, then flushed) must still be announced: a
    // dropped message on a still screen is never followed by one that corrects it.
    const { client } = mmapClient({ frames: [
      { width: 8, height: 16, write: writeFrame(8, 16) },
      { width: 16, height: 8, write: writeFrame(16, 8) },
    ] })
    const fe = fakeEncoder({ writeReturns: false })
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: tmp(), spawnEncoder: () => fe.enc })
    await video.start()
    await vi.waitFor(() => expect(fe.stdinWrites).toHaveLength(2))
    expect(fe.stdinWrites.map((w) => [w[0], w.readUInt32BE(1), w.readUInt32BE(5)])).toEqual([[0x02, 8, 16], [0x02, 16, 8]])
    video.stop()
  })

  it('creates the file exclusively, so an attacker-placed name is never written through', async () => {
    resetMmapSuspects()
    const dir = tmp()
    const { client, requests } = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }] })
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: dir, spawnEncoder: spawned().spawn })
    await video.start()
    const file = (requests[0]!.transport as { handle: string }).handle.replace('file://', '')
    expect(path.basename(file)).toMatch(new RegExp(`^tapflow-emu-${process.pid}-\\d+-[0-9a-f]{8}\\.raw$`))
    expect(fs.lstatSync(file).isFile()).toBe(true)
    video.stop()
  })

  it('never opens over a file already at its name, and streams inline instead', async () => {
    resetMmapSuspects()
    const dir = tmp()
    const planted = path.join(dir, 'planted.raw')
    fs.writeFileSync(planted, 'keep me')
    // The name is random, so the collision is forced: the open is pointed at the planted file.
    const realOpen = fs.openSync
    const open = vi.spyOn(fs, 'openSync').mockImplementationOnce(((_p: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => realOpen(planted, flags, mode)) as typeof fs.openSync)
    try {
      const { client, requests } = mmapClient({ inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
      const video = new EmulatorVideo(client, { mmap: true, mmapDir: dir, spawnEncoder: spawned().spawn })
      await video.start()
      expect(fs.readFileSync(planted, 'utf8')).toBe('keep me')
      expect(requests).toHaveLength(1)
      expect(requests[0]!.transport).toBeUndefined()
      video.stop()
    } finally {
      open.mockRestore()
    }
  })
})

describe('EmulatorVideo — stopping and dying around the start', () => {
  it('spawns no encoder when stop() lands while the version is being asked', async () => {
    resetMmapSuspects()
    let answer: (v: string) => void = () => {}
    const { client } = mmapClient({ inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    vi.spyOn(client, 'getVersion').mockImplementation(() => new Promise((r) => { answer = r }))
    const spawn = vi.fn(() => fakeEncoder().enc)
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: tmpDir(), spawnEncoder: spawn })
    const started = video.start()
    video.stop()
    answer('37.3.10.0')
    await expect(started).rejects.toThrow(/stopped/)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('kills the encoder it just spawned when the capture cannot even be opened', async () => {
    // A closed gRPC channel throws synchronously from streamScreenshot ("Channel has been shut down").
    const { client } = mmapClient({ version: '36.6.11.0' })
    vi.spyOn(client, 'streamScreenshot').mockImplementation(() => { throw new Error('Channel has been shut down') })
    const fe = fakeEncoder()
    const video = new EmulatorVideo(client, { mmap: true, spawnEncoder: () => fe.enc })
    await expect(video.start()).rejects.toThrow('Channel has been shut down')
    expect(fe.enc.kill).toHaveBeenCalled()
  })

  it('ends the output when the encoder dies after the first frame, and keeps the emulator inline next time', async () => {
    resetMmapSuspects()
    const { client } = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }] })
    const fe = fakeEncoder()
    const video = new EmulatorVideo(client, { mmap: true, mmapKey: 'avd:dies', mmapDir: tmpDir(), spawnEncoder: () => fe.enc })
    const out = video.frames().getReader()
    await video.start()
    fe.exit(1)
    // Without this the agent's pump waits forever and no restart happens: the viewer sits on its last frame.
    await expect(out.read()).resolves.toMatchObject({ done: true })
    const next = mmapClient({ inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const v2 = new EmulatorVideo(next.client, { mmap: true, mmapKey: 'avd:dies', spawnEncoder: () => fakeEncoder().enc })
    await v2.start()
    expect(next.requests[0]!.transport).toBeUndefined()
    v2.stop()
    video.stop()
  })

  it('ends a reader that attaches only after the encoder died', async () => {
    resetMmapSuspects()
    const { client } = mmapClient({ frames: [{ width: 8, height: 16, write: writeFrame(8, 16) }] })
    const fe = fakeEncoder()
    const video = new EmulatorVideo(client, { mmap: true, mmapDir: tmpDir(), spawnEncoder: () => fe.enc })
    await video.start()
    fe.push(framed(Buffer.from([0, 0, 0, 1, 0x65]), true))
    fe.exit(1)
    // The agent subscribes after start() resolves and its display check, so the death can come first.
    const out = video.frames().getReader()
    await expect(out.read()).resolves.toMatchObject({ done: false, value: { keyframe: true } })
    await expect(out.read()).resolves.toMatchObject({ done: true })
    video.stop()
  })

  it('leaves an inline stream open when its encoder dies after the first frame', async () => {
    // The pair of the test above: the same death ends an MMAP stream, and must not end an inline one, whose restart
    // would loop with no limit on an encoder that dies after every first frame.
    const { client } = mmapClient({ version: '36.6.11.0', inlineFrames: [{ image: rgba(8, 16), width: 8, height: 16 }] })
    const fe = fakeEncoder()
    const video = new EmulatorVideo(client, { mmap: true, spawnEncoder: () => fe.enc })
    const out = video.frames().getReader()
    await video.start()
    fe.exit(1)
    const winner = await Promise.race([out.read().then(() => 'closed'), new Promise((r) => setTimeout(() => r('open'), 50))])
    expect(winner).toBe('open')
    video.stop()
  })
})

describe('sweepStaleMmapFiles', () => {
  it('removes only the frame files of dead pids', () => {
    const dir = tmpDir('tapflow-sweep-test-')
    for (const n of ['tapflow-emu-111-1-aa.raw', 'tapflow-emu-222-1-bb.raw', 'other-111.raw', 'tapflow-emu-111-1-aa.txt']) fs.writeFileSync(path.join(dir, n), '')
    const removed = sweepStaleMmapFiles(dir, (pid) => pid === 222)
    expect(removed).toBe(1)
    expect(fs.readdirSync(dir).sort()).toEqual(['other-111.raw', 'tapflow-emu-111-1-aa.txt', 'tapflow-emu-222-1-bb.raw'])
  })

  it('answers 0 for a directory it cannot read', () => {
    expect(sweepStaleMmapFiles('/nonexistent/tapflow-sweep')).toBe(0)
  })
})
