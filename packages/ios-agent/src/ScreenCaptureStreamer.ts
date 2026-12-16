import { spawn, execFileSync } from 'child_process'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'fs'
import { join } from 'path'
import { createLogger, PlatformError } from '@tapflowio/agent-core'

const logger = createLogger('ios-agent:screencapture')

const AGENT_DIR = join(import.meta.dirname, '..')
const SHIPPED_BINARY = join(AGENT_DIR, 'bin', 'screencapture-helper')
const HELPER_SOURCES = ['src/screencapture-helper.swift', 'build-swift-helpers.sh']
const RECORD = join(AGENT_DIR, 'swift-helpers-shipped.json')
const DEV_BUILD_DIR = join(AGENT_DIR, '.build', 'swift-helpers')

/**
 * The hash `swift-helpers-shipped.json` records for the helper's sources: path and bytes of each, in order, as
 * `scripts/lib/artifact-hash.mjs` hashes them. A test holds the two equal against the committed record.
 */
export function helperSourceHash(agentDir: string = AGENT_DIR): string {
  const h = createHash('sha256')
  for (const rel of HELPER_SOURCES) {
    h.update(rel)
    h.update('\0')
    h.update(readFileSync(join(agentDir, rel)))
    h.update('\0')
  }
  return h.digest('hex')
}

function recordedSourceHash(): string | undefined {
  try {
    const records = JSON.parse(readFileSync(RECORD, 'utf8')) as Record<string, { sources?: string } | undefined>
    return records['screencapture-helper']?.sources
  } catch {
    return undefined
  }
}

/**
 * The helper to run. Installed from npm there is no source and the shipped binary is it. In a checkout, the
 * shipped binary while the sources still hash to what it was recorded against; otherwise a build of the edited
 * source into a gitignored directory named by that hash, so running the agent never rewrites the committed
 * `bin/` (which the freshness guard and npm read) and a rebuild happens once per change, not per start.
 *
 * Decided by content, not mtime: a checkout or a rebase sets every file's mtime to the moment it was written,
 * which said "stale" for a fresh binary and "fresh" for a stale one.
 */
function helperBinary(): string {
  if (!HELPER_SOURCES.every((rel) => existsSync(join(AGENT_DIR, rel)))) {
    if (existsSync(SHIPPED_BINARY)) return SHIPPED_BINARY
    throw new PlatformError('screencapture-helper binary missing and Swift source not found — reinstall @tapflowio/ios-agent')
  }
  const hash = helperSourceHash()
  if (hash === recordedSourceHash() && existsSync(SHIPPED_BINARY)) return SHIPPED_BINARY

  const dir = join(DEV_BUILD_DIR, hash.slice(0, 16))
  const binary = join(dir, 'screencapture-helper')
  if (existsSync(binary)) return binary
  logger.info(`helper source differs from the shipped binary, building ${binary}...`)
  // Built aside and renamed into place, so the path above holds a finished build or nothing: a compile that fails
  // or is killed part-way cannot leave a file that every later start would take for one. The script holds the
  // flags (-O among them), so this build is the one `build-swift-helpers.sh` would ship.
  mkdirSync(DEV_BUILD_DIR, { recursive: true })
  const staging = mkdtempSync(join(DEV_BUILD_DIR, 'staging-'))
  try {
    execFileSync(join(AGENT_DIR, 'build-swift-helpers.sh'), ['--out-dir', staging, 'screencapture-helper'], {
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    mkdirSync(dir, { recursive: true })
    renameSync(join(staging, 'screencapture-helper'), binary)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  logger.info('built OK')
  return binary
}

export interface PanelSize {
  width: number
  height: number
}

export interface StreamFrame {
  payload: Buffer
  /** H.264 IDR (keyframe). Always false for JPEG. */
  keyframe: boolean
}

// Parses length-prefixed frames (jpeg: [len][payload]; h264: [len][flags][payload], see AGENTS.md) → frames + remainder.
export function parseStreamFrames(
  buf: Buffer,
  h264: boolean,
): { frames: StreamFrame[]; rest: Buffer } {
  const frames: StreamFrame[] = []
  while (buf.length >= 4) {
    const frameLen = buf.readUInt32BE(0)
    if (buf.length < 4 + frameLen) break
    if (h264) {
      const flags = buf[4]
      frames.push({ payload: buf.subarray(5, 4 + frameLen), keyframe: (flags & 0x01) !== 0 })
    } else {
      frames.push({ payload: buf.subarray(4, 4 + frameLen), keyframe: false })
    }
    buf = buf.subarray(4 + frameLen)
  }
  return { frames, rest: buf }
}

export class ScreenCaptureStreamer {
  private proc: ChildProcessWithoutNullStreams | null = null

  // udid first, and the defaulted parameters after it. It used to carry `= 'booted'` and sit second;
  // dropping that default left `fps = 30` unreachable, since every caller has to pass fps to get to
  // a required udid. Device-first also matches SimctlWrapper.
  constructor(
    private readonly udid: string,
    private readonly fps: number = 30,
    private readonly codec: 'jpeg' | 'h264' = 'jpeg',
    // Downscale cap (longest side, px) the helper encodes at; 0 = native. Passed to the Swift helper
    // as TAPFLOW_IOS_MAX_SIZE so the per-session tier wins over any inherited env value.
    private readonly maxSize: number = 0,
    // A multi-panel device's panel, by framebuffer size; null captures the largest surface, which is the
    // only panel of every other device. See `selectPanel`.
    private panel: PanelSize | null = null,
  ) {}

  /**
   * Switch a multi-panel device's capture to another panel (a fold), as a text line on the helper's stdin.
   * The helper restarts the H.264 session at the new size with a keyframe first. Remembered, so it is
   * never sent twice in a row; a restarted streamer is built with the panel instead (`--panel`).
   */
  selectPanel(panel: PanelSize): void {
    if (this.panel?.width === panel.width && this.panel?.height === panel.height) return
    this.panel = panel
    const stdin = this.proc?.stdin
    if (stdin?.writable) stdin.write(`panel ${panel.width}x${panel.height}\n`)
  }

  /**
   * Forces an IDR on the next H.264 frame (1-byte stdin command to the helper).
   * Used by the relay's drop-to-keyframe recovery to resync fast. No-op for JPEG.
   */
  requestKeyframe(): void {
    if (this.codec !== 'h264') return
    const stdin = this.proc?.stdin
    if (stdin?.writable) stdin.write(Buffer.from([0x01]))
  }

  start(): ReadableStream<StreamFrame> {
    const binary = helperBinary()

    const panelArgs = this.panel ? ['--panel', `${this.panel.width}x${this.panel.height}`] : []
    const proc = spawn(binary, [String(this.fps), this.udid, this.codec, ...panelArgs], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, TAPFLOW_IOS_MAX_SIZE: String(this.maxSize) },
    })
    this.proc = proc
    proc.stdin.on('error', () => {}) // swallow EPIPE if a requestKeyframe() write races the helper exit

    proc.stderr.on('data', (d: Buffer) => process.stderr.write(d))

    // done is hoisted so both start() and cancel() share the same flag
    let done = false
    const h264 = this.codec === 'h264'

    return new ReadableStream<StreamFrame>({
      start(controller) {
        let buf: Buffer = Buffer.alloc(0)

        const close = () => {
          if (done) return
          done = true
          controller.close()
        }
        const error = (e: Error) => {
          if (done) return
          done = true
          controller.error(e)
        }

        proc.stdout.on('data', (chunk: Buffer) => {
          if (done) return
          // Most chunks start a frame with nothing left over; `concat` would copy each one anyway. The frames point
          // into `chunk` then, which the stream never reuses.
          buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
          const { frames, rest } = parseStreamFrames(buf, h264)
          for (const f of frames) controller.enqueue(f)
          buf = rest
        })

        proc.stdout.on('end', close)
        proc.on('error', error)
        proc.on('exit', (code) => {
          if (code !== null && code !== 0) {
            error(new PlatformError(`[ScreenCaptureStreamer] exited with code ${code}`))
          } else {
            close()
          }
        })
      },
      cancel() {
        done = true
        proc.kill('SIGTERM')
        const killTimer = setTimeout(() => proc.kill('SIGKILL'), 1000)
        proc.once('exit', () => clearTimeout(killTimer))
      },
    })
  }
}
