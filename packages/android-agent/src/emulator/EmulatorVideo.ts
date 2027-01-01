import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { createLogger } from '@tapflowio/agent-core'
import { EmulatorGrpcClient, mmapBox, supportsMmapTransport } from './EmulatorGrpcClient.js'
import type { ScrcpyFrame } from '../scrcpy/ScrcpyVideo.js'
import type { ScreenshotStream, SkinRotation } from './EmulatorGrpcClient.js'

const logger = createLogger('android-agent:emulator-video')

// The Swift VT encoder, two levels up in both src/ (tsx) and dist/ (build).
const ENCODER_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'emulator-encoder')

// Restore the encoder's exec bit before spawning: if it was lost in the install path, spawn would EACCES → silent scrcpy fallback with no gRPC audio/host-mute. Best-effort — a read-only fs falls through to the real spawn error.
export function ensureExecutable(bin: string): void {
  try {
    fs.accessSync(bin, fs.constants.X_OK)
  } catch {
    try {
      fs.chmodSync(bin, 0o755)
      logger.info(`restored exec bit on ${bin} (the install did not keep it)`)
    } catch { /* read-only fs — spawn surfaces EACCES and we fall back to scrcpy as before */ }
  }
}

// --- MMAP transport -------------------------------------------------------------------------------------------
// The emulator writes each frame into a file we own and sends only its metadata over gRPC, so the agent's event loop
// never carries the pixels: one native device at a 60 fps source cost the loop 60% inline and 2% this way (the plan's
// MMAP spike, emulator 37.3.10). The encoder maps the same file and owns reading it, guarding tears, and encoding.

/** Written over the file's first bytes before the stream starts; still there after the first frame means the
 *  emulator accepted the transport but never wrote. 37.3.10 does exactly that, with no gRPC error, for a missing
 *  file, a file too small for the box, and a symlink — measured — so this is the only signal there is. */
const MMAP_SENTINEL = Buffer.alloc(64, 0x5a)
const MMAP_SENTINEL_CHECKS = 4
const MMAP_SENTINEL_WAIT_MS = 50
const MMAP_FILE_PREFIX = 'tapflow-emu-'

/** A stream that dies this soon after an MMAP start marks its emulator, which then stays on inline frames for the
 *  life of this process. The version gate keeps known-bad emulators off MMAP; this is for the one it gets wrong. A
 *  user who simply shuts the emulator down in that window costs only the inline path until the agent restarts. */
const MMAP_CRASH_WINDOW_MS = 10_000
const mmapSuspects = new Set<string>()
/** For tests: forget which emulators were marked. */
export function resetMmapSuspects(): void { mmapSuspects.clear() }

let mmapFileSeq = 0
let staleSwept = false

/** Deletes frame files left by an agent that died without `stop()`. Only files whose pid is no longer alive: another
 *  agent on this machine may be streaming from its own. */
export function sweepStaleMmapFiles(dir: string, isAlive: (pid: number) => boolean = pidAlive): number {
  let removed = 0
  let names: string[]
  try { names = fs.readdirSync(dir) } catch { return 0 }
  for (const name of names) {
    const m = new RegExp(`^${MMAP_FILE_PREFIX}(\\d+)-.*\\.raw$`).exec(name)
    if (!m || isAlive(Number(m[1]))) continue
    try { fs.unlinkSync(path.join(dir, name)); removed++ } catch { /* raced another sweeper, or not ours to remove */ }
  }
  return removed
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

class MmapNotWritten extends Error {
  constructor() { super('the emulator accepted the MMAP transport but did not write the first frame') }
}

export interface EmulatorVideoInfo {
  width: number
  height: number
  /** The display's rotation on the first frame. Input has to be mapped through it — see
   *  `toNaturalPoint` in `SessionScreen.ts`. */
  rotation: SkinRotation
  /** Rounded-corner radius as a fraction of width (0 = square). The emulator bakes the device's
   *  rounded corners into the framebuffer as opaque black; the viewer clips them with border-radius. */
  cornerRadius: number
}

/** Detect the baked-in corner radius from an RGBA frame: the rounded corner is exact (0,0,0), so the
 *  run of black down the left edge from the top = the radius. Returns a fraction of width (0 = none). */
export function detectCornerRadius(image: Buffer, w: number, h: number): number {
  const isBlack = (x: number, y: number) => {
    const o = (y * w + x) * 4
    return image[o] === 0 && image[o + 1] === 0 && image[o + 2] === 0
  }
  if (w <= 0 || h <= 0 || !isBlack(0, 0)) return 0 // square content (e.g. scrcpy) → no rounding
  const cap = Math.floor(w * 0.25) // a radius beyond 25% of width isn't a corner — bail to 0
  let r = 0
  while (r < cap && isBlack(0, r)) r++
  return r >= cap ? 0 : r / w
}

// The bits of the encoder child process this class touches — narrowed so tests can inject a fake
// without a real subprocess. ChildProcessWithoutNullStreams satisfies it structurally.
export interface EncoderProcess {
  readonly stdin: { write(chunk: Buffer): boolean; end(): void; destroyed: boolean; on(event: 'error', cb: (e: Error) => void): void; once(event: 'drain', cb: () => void): void }
  readonly stdout: { on(event: 'data', cb: (chunk: Buffer) => void): void; removeAllListeners(event: 'data'): void }
  readonly stderr: { on(event: 'data', cb: (chunk: Buffer) => void): void }
  on(event: 'exit', cb: (code: number | null) => void): this
  on(event: 'error', cb: (e: Error) => void): this
  kill(): void
}

export interface EmulatorVideoOptions {
  fps?: number
  /** Server-side resize box (px). The emulator scales to fit, keeping aspect — doubles as the
   *  W3 downscale and trims pipe bytes. Both dims are required for the emulator to resize. */
  maxWidth?: number
  maxHeight?: number
  /** Injectable for tests; defaults to spawning the real Swift VT encoder binary. `args` follow the fps. */
  spawnEncoder?: (fps: number, args: string[]) => EncoderProcess
  /** Ask the emulator to write frames into a shared file (the MMAP transport) when it is new enough
   *  (`supportsMmapTransport`). Off unless the caller turns it on. Any failure before the first frame falls back to
   *  the inline transport once, and only then does `start()` reject. */
  mmap?: boolean
  /** Names the emulator (the agent passes the AVD) for the guard that keeps it inline after an MMAP attempt fails
   *  before its first frame or dies within `MMAP_CRASH_WINDOW_MS`. Without it the guard is off. */
  mmapKey?: string
  /** Where the frame file is created. Defaults to `os.tmpdir()`, which every MMAP-capable emulator accepts: from 37.3.6
   *  the handle must be inside a temp directory such as this one (the emulator's TMPDIR is the agent's when the same
   *  user runs both, one `/var/folders` path), and before it any path was taken. */
  mmapDir?: string
  /** Called whenever the captured frame's size **or rotation** changes, including the first frame.
   *
   *  **The agent de-normalises touches with this size**, and on this backend it used to come from
   *  `adb wm size` once at boot. `wm size` reports the display's *natural* dimensions: measured on a
   *  Pixel 9 Pro Fold, 2076x2152 while the live display was 2152x2076 (`mRotation=3`), so taps landed
   *  rotated 90° counter-clockwise — before any folding. Folding then swaps which physical display is
   *  on, changing the size again mid-stream. The stream is the only thing that knows the truth at
   *  both moments, which is why the size travels from here rather than from a boot-time query.
   *
   *  The scrcpy backend has the same rule, reading the size off the SPS (`AndroidAgent`'s `onFrame`). */
  onSizeChange?: (width: number, height: number, rotation: SkinRotation, cornerRadius: number) => void
}

/**
 * The emulator video backend: captures raw RGBA via the emulator's gRPC `streamScreenshot`
 * (bypassing the guest SW encoder), pipes it to the host-side Swift VideoToolbox encoder, and
 * emits the same `{payload, keyframe}` H.264 frames as `ScrcpyVideo` so the agent pump is
 * backend-agnostic. Input is handled separately via `EmulatorGrpcClient`.
 */
export class EmulatorVideo {
  private encoder: EncoderProcess | null = null
  private capture: ScreenshotStream | null = null
  private controller: ReadableStreamDefaultController<ScrcpyFrame> | null = null
  private readonly buffered: ScrcpyFrame[] = []
  private stdoutBuf = Buffer.alloc(0)
  private width = 0
  private height = 0
  private rotation: SkinRotation | null = null
  private stopped = false
  private outputClosed = false
  private encoderBusy = false // encoder stdin is saturated → drop frames until 'drain' (no unbounded buffering)
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  // Which start attempt is live. An MMAP attempt that failed is torn down while its pump and encoder may still report;
  // they check this so a stale attempt can neither settle the output stream nor log as if the session had died.
  private attempt = 0
  private mmapPath: string | null = null
  private mmapFd: number | null = null
  private mmapStartedAt = 0

  constructor(private readonly client: EmulatorGrpcClient, private readonly options: EmulatorVideoOptions = {}) {}

  /** Spawns the encoder and starts capture; resolves once the first frame fixes the dimensions. */
  async start(): Promise<EmulatorVideoInfo> {
    const key = this.options.mmapKey
    const tryMmap = this.options.mmap === true
      && !(key !== undefined && mmapSuspects.has(key))
      && supportsMmapTransport(await this.client.getVersion())
    // The version is the one await before anything is spawned: a stop() inside it found nothing to stop, so nothing
    // may be started after it either — an encoder spawned now would block on stdin with no one left to end it.
    if (this.stopped) throw new Error('emulator video stopped before it started')
    if (tryMmap) {
      try {
        return await this.startAttempt(true)
      } catch (e) {
        if (this.stopped) throw e
        // Not known to be MMAP's fault — an old encoder binary that refuses `--mmap`, a handle the emulator would not
        // write — but the inline transport is what every release before this one used, so it gets one try before the
        // caller drops to scrcpy and loses gRPC audio and host-mute with it.
        logger.warn(`MMAP transport failed before the first frame (${(e as Error).message}) — retrying with inline frames`)
        if (key !== undefined) mmapSuspects.add(key)
        this.teardownAttempt()
      }
    }
    return this.startAttempt(false)
  }

  private startAttempt(mmap: boolean): Promise<EmulatorVideoInfo> {
    const attempt = ++this.attempt
    const live = () => attempt === this.attempt && !this.stopped
    const fps = this.options.fps ?? 30
    const args: string[] = []
    let box = { width: this.options.maxWidth ?? 0, height: this.options.maxHeight ?? 0 }
    if (mmap) {
      box = mmapBox(this.options.maxWidth, this.options.maxHeight)
      args.push('--mmap', this.createMmapFile(box.width * box.height * 4))
      this.mmapStartedAt = performance.now()
    }
    const spawnEncoder = this.options.spawnEncoder
      ?? ((f: number, a: string[]) => { ensureExecutable(ENCODER_BIN); return spawn(ENCODER_BIN, [String(f), ...a]) })
    const encoder = spawnEncoder(fps, args)
    this.encoder = encoder
    encoder.stderr.on('data', (d: Buffer) => logger.info(`encoder: ${d.toString().trim()}`))
    encoder.stdout.on('data', (chunk: Buffer) => { if (attempt === this.attempt) this.onEncoderOutput(chunk) })
    // Writes racing teardown (the encoder is killed while the pump still has a frame) surface as
    // EPIPE on stdin; without a handler that's an uncaught error that crashes the agent.
    encoder.stdin.on('error', (e) => { if (live()) logger.warn(`encoder stdin: ${e.message}`) })

    try {
      this.capture = this.client.streamScreenshot({ ...box, ...(mmap ? { mmapPath: this.mmapPath! } : {}) })
    } catch (e) {
      // A closed gRPC channel throws here, synchronously, after the encoder exists.
      encoder.stdin.end()
      encoder.kill()
      throw e
    }

    // Pump raw frames into the encoder; the first one fixes the reported size. start() rejects if the
    // capture errors (e.g. auth failure) OR the encoder dies before any frame — either way the caller
    // falls back to scrcpy instead of being left with a silently dead stream.
    return new Promise<EmulatorVideoInfo>((resolve, reject) => {
      let settled = false
      const ok = (info: EmulatorVideoInfo) => { if (!settled) { settled = true; resolve(info) } }
      const fail = (e: Error) => { if (!settled) { settled = true; reject(e) } }
      const onDead = (msg: string) => {
        if (!live()) return
        logger.warn(msg)
        if (!settled || !mmap) { fail(new Error(msg)); return }
        // An MMAP encoder dead after the first frame: an old binary refusing --mmap can lose the race to the first
        // reply. End the output so the agent restarts the stream, and keep the emulator inline for that restart when
        // it died this early. Only MMAP: the agent's restart has no limit, and an inline encoder that dies after every
        // first frame would loop where it now freezes (as every release before this one did).
        const key = this.options.mmapKey
        if (key !== undefined && performance.now() - this.mmapStartedAt < MMAP_CRASH_WINDOW_MS) mmapSuspects.add(key)
        this.capture?.cancel()
        this.closeOutput()
      }
      encoder.on('exit', (code) => onDead(`encoder exited (${code})`))
      encoder.on('error', (e) => onDead(`encoder process: ${e.message}`))
      void this.pump(attempt, mmap, ok, fail)
    })
  }

  // The file the emulator writes frames into: created exclusively (never over an existing file or a symlink), owner
  // only, sparse at `bytes` so only the pages a frame touches take space, with the sentinel at its head.
  private createMmapFile(bytes: number): string {
    const dir = this.options.mmapDir ?? os.tmpdir()
    if (!staleSwept) { staleSwept = true; sweepStaleMmapFiles(dir) }
    const file = path.join(dir, `${MMAP_FILE_PREFIX}${process.pid}-${++mmapFileSeq}-${randomBytes(4).toString('hex')}.raw`)
    const fd = fs.openSync(file, 'wx+', 0o600)
    this.mmapPath = file
    this.mmapFd = fd
    fs.ftruncateSync(fd, bytes)
    fs.writeSync(fd, MMAP_SENTINEL, 0, MMAP_SENTINEL.length, 0)
    return file
  }

  private releaseMmapFile(): void {
    if (this.mmapFd !== null) { try { fs.closeSync(this.mmapFd) } catch { /* already closed */ } this.mmapFd = null }
    // The emulator may still hold its mapping; unlinking only drops the name, and the pages go with the last map.
    if (this.mmapPath !== null) { try { fs.unlinkSync(this.mmapPath) } catch { /* already gone */ } this.mmapPath = null }
  }

  // The first `bytes` of the current frame in the file.
  private readMmapHead(bytes: number): Buffer {
    const buf = Buffer.alloc(bytes)
    if (this.mmapFd !== null) fs.readSync(this.mmapFd, buf, 0, bytes, 0)
    return buf
  }

  // `detectCornerRadius` reads column 0 down to a quarter of the width, so that many rows are all it needs.
  private cornerRadiusOf(f: { image: Buffer; width: number; height: number }, mmap: boolean): number {
    if (!mmap) return detectCornerRadius(f.image, f.width, f.height)
    const rows = Math.min(f.height, Math.floor(f.width * 0.25) + 1)
    return detectCornerRadius(this.readMmapHead(rows * f.width * 4), f.width, f.height)
  }

  private async sentinelOverwritten(): Promise<boolean> {
    for (let i = 0; i < MMAP_SENTINEL_CHECKS; i++) {
      if (!this.readMmapHead(MMAP_SENTINEL.length).equals(MMAP_SENTINEL)) return true
      await new Promise((r) => setTimeout(r, MMAP_SENTINEL_WAIT_MS))
    }
    return false
  }

  // Undoes a failed attempt so the next one starts clean: its capture, encoder, file and the per-stream state.
  private teardownAttempt(): void {
    this.attempt++
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null }
    this.capture?.cancel()
    this.capture = null
    if (this.encoder) {
      this.encoder.stdout.removeAllListeners('data')
      this.encoder.stdin.end()
      this.encoder.kill()
      this.encoder = null
    }
    this.releaseMmapFile()
    this.stdoutBuf = Buffer.alloc(0)
    this.encoderBusy = false
    this.width = 0
    this.height = 0
    this.rotation = null
  }

  private async pump(
    attempt: number,
    mmap: boolean,
    onFirst: (info: EmulatorVideoInfo) => void,
    onError: (e: Error) => void,
  ): Promise<void> {
    const live = () => attempt === this.attempt && !this.stopped
    // Cap to target fps: the source streams up to 60fps under motion, but LAN-HTTP (WASM decode)
    // wants iOS-parity 30fps to halve decode/transport/bandwidth. The first frame (IDR) always
    // goes through; -2ms tolerates source jitter so 60→30 doesn't accidentally drop to 20.
    const minIntervalMs = 1000 / (this.options.fps ?? 30) - 2
    let lastFwdMs = 0
    let pendingFrame: { image: Buffer; width: number; height: number; seq: number } | null = null
    let first = true
    let cornerRadius = 0 // of the current size; in MMAP mode reading it costs a synchronous read of the file
    let captureError: Error | undefined
    try {
      for await (const f of this.capture!.frames) {
        if (!live()) break
        if (first && mmap && !(await this.sentinelOverwritten())) throw new MmapNotWritten()
        if (!live()) break
        if (f.width !== this.width || f.height !== this.height || f.rotation !== this.rotation) {
          this.width = f.width
          this.height = f.height
          this.rotation = f.rotation
          logger.info(`video format → ${f.width}×${f.height} ${f.rotation}`)
          // Re-measured, not carried over: folding swaps to a different physical panel, and its
          // rounded corners are a different fraction of the width — 85px on the 2076-wide inner
          // display against 115px on the 1080-wide cover, so 4.1% becomes 10.6%.
          cornerRadius = this.cornerRadiusOf(f, mmap)
          this.options.onSizeChange?.(f.width, f.height, f.rotation, cornerRadius)
        }
        const now = performance.now()
        if (!first && now - lastFwdMs < minIntervalMs) {
          // Throttled: hold the latest frame and flush it at the interval boundary if nothing newer
          // arrives. The source is frame-driven (no frames while static), so a plain drop would lose
          // the final update of a small change → the viewer freezes on the pre-change frame.
          pendingFrame = f
          if (!this.flushTimer) {
            this.flushTimer = setTimeout(() => {
              this.flushTimer = null
              if (pendingFrame && live()) {
                lastFwdMs = performance.now()
                this.writeToEncoder(mmap, pendingFrame.image, pendingFrame.width, pendingFrame.height)
                pendingFrame = null
              }
            }, minIntervalMs - (now - lastFwdMs))
            this.flushTimer.unref?.()
          }
          continue
        }
        if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null }
        pendingFrame = null
        lastFwdMs = now
        if (first) { first = false; onFirst({ width: f.width, height: f.height, rotation: f.rotation, cornerRadius }) }
        this.writeToEncoder(mmap, f.image, f.width, f.height)
      }
    } catch (e) {
      captureError = e as Error
      const key = this.options.mmapKey
      if (mmap && !first && live() && key !== undefined && performance.now() - this.mmapStartedAt < MMAP_CRASH_WINDOW_MS) {
        mmapSuspects.add(key)
        logger.warn(`the MMAP stream ended ${Math.round(performance.now() - this.mmapStartedAt)} ms after it started — this emulator stays on inline frames until the agent restarts`)
      }
      if (live()) {
        logger.warn(`capture ended: ${captureError.message}`)
        // The emulator's default gRPC port requires a token; only an agent-launched `-grpc <port>`
        // endpoint is unsecured. A reused, externally-booted emulator (or one missing -grpc) hits this.
        if (captureError.message.includes('UNAUTHENTICATED')) {
          logger.error('emulator gRPC requires auth — relaunch it via the agent so it gets `-grpc <port>` (unsecured localhost), or shut down the externally-booted emulator first.')
        }
      }
    }
    // A failed MMAP attempt is replaced by an inline one, which owns the timer and the output from here.
    if (attempt !== this.attempt) { if (first && captureError) onError(captureError); return }
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null }
    // Settle start()'s promise: reject on a pre-first-frame error (→ inline retry, then scrcpy fallback), else
    // resolve (a clean early end, e.g. stopped during boot, reports the last-known dims).
    if (first) {
      if (captureError) {
        onError(captureError)
        // start() retries inline on this same object, so an MMAP failure must leave the output open for it: closed
        // here, emit() would drop every frame the inline encoder produced and the viewer would get nothing.
        if (mmap) return
      } else onFirst({ width: this.width, height: this.height, rotation: this.rotation ?? 'PORTRAIT', cornerRadius: 0 })
    }
    // Source ended (cancelled / emulator gone) — settle the output stream.
    this.closeOutput()
  }

  // Settle the output stream once. Set the flag *before* closing so a late encoder stdout chunk
  // (the encoder process flushes asynchronously) is dropped by emit() instead of enqueuing onto a
  // closed controller (which throws ERR_INVALID_STATE and would crash the agent).
  private closeOutput(): void {
    if (this.outputClosed) return
    this.outputClosed = true
    try { this.controller?.close() } catch { /* already closed */ }
  }

  private writeToEncoder(mmap: boolean, rgba: Buffer, w: number, h: number): void {
    if (this.stopped) return
    const stdin = this.encoder?.stdin
    if (!stdin || stdin.destroyed) return
    if (mmap) {
      // "The frame in the file is w×h." Nine bytes, never dropped for backpressure: the encoder reads the file at its
      // own pace and keeps only the newest of the messages waiting, so dropping one here could only lose the last
      // change — and on a still screen no later message comes to correct it.
      const msg = Buffer.allocUnsafe(9)
      msg[0] = 0x02
      msg.writeUInt32BE(w, 1); msg.writeUInt32BE(h, 5)
      stdin.write(msg)
      return
    }
    // Backpressure: the encoder is behind. Drop this frame rather than queue another ~12MB RGBA
    // buffer in Node's stdin (which would balloon memory at 30fps). Resume once it drains.
    if (this.encoderBusy) return
    const hdr = Buffer.allocUnsafe(13)
    hdr[0] = 0x00
    hdr.writeUInt32BE(w, 1); hdr.writeUInt32BE(h, 5); hdr.writeUInt32BE(rgba.length, 9)
    stdin.write(hdr)
    if (!stdin.write(rgba)) {
      this.encoderBusy = true
      stdin.once('drain', () => { this.encoderBusy = false })
    }
  }

  // Length-delimited Annex B from the encoder: [len:u32][flags:u8][payload]; flags bit0 = keyframe.
  private onEncoderOutput(chunk: Buffer): void {
    this.stdoutBuf = Buffer.concat([this.stdoutBuf, chunk])
    while (this.stdoutBuf.length >= 4) {
      const len = this.stdoutBuf.readUInt32BE(0)
      if (this.stdoutBuf.length < 4 + len) break
      const flags = this.stdoutBuf[4]!
      const payload = Buffer.from(this.stdoutBuf.subarray(5, 4 + len))
      this.stdoutBuf = this.stdoutBuf.subarray(4 + len)
      this.emit({ payload, keyframe: (flags & 1) === 1 })
    }
  }

  private emit(frame: ScrcpyFrame): void {
    if (this.outputClosed) return
    if (this.controller) {
      try { this.controller.enqueue(frame) } catch { this.outputClosed = true }
    } else {
      this.buffered.push(frame)
    }
  }

  /** H.264 access units, contract-compatible with `ScrcpyVideo.start()`. */
  frames(): ReadableStream<ScrcpyFrame> {
    return new ReadableStream<ScrcpyFrame>({
      start: (controller) => {
        this.controller = controller
        for (const f of this.buffered) controller.enqueue(f)
        this.buffered.length = 0
        // The stream may have ended before anyone read it (the encoder died between start() and this call); a reader
        // that attaches now must still see the end, or the agent's restart never runs.
        if (this.outputClosed) { try { controller.close() } catch { /* already closed */ } }
      },
      cancel: () => this.stop(),
    })
  }

  /** Relay drop-to-keyframe / join recovery: force the encoder to re-emit an IDR. */
  requestIdr(): void {
    if (this.stopped) return
    const stdin = this.encoder?.stdin
    if (stdin && !stdin.destroyed) stdin.write(Buffer.from([0x01]))
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null }
    this.closeOutput()
    this.capture?.cancel()
    if (this.encoder) {
      // Drop late stdout so it can't enqueue after teardown.
      this.encoder.stdout.removeAllListeners('data')
      this.encoder.stdin.end()
      this.encoder.kill()
      this.encoder = null
    }
    this.releaseMmapFile()
  }
}
