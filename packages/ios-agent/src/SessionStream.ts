import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import {
  CODEC_H264, CODEC_JPEG, createKeyframeAwareSender, createRateLimitedDropWarn, createThroughputSampler, DEFAULT_BACKPRESSURE_BYTES, pickMaxSize,
  registerStreamWs, rewriteLowLatencySpsInFrame, writeEnvelopeHeader,
} from '@tapflowio/agent-core/utils'
import type { FoldableDevices } from './FoldableDevices.js'
import { MjpegStreamer } from './MjpegStreamer.js'
import type { OfferedDevices } from './OfferedDevices.js'
import { ScreenCaptureStreamer, type StreamFrame } from './ScreenCaptureStreamer.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')

/**
 * When to restart a screen stream that just ended. Only a run that delivered a frame resets the count — not
 * how long it lasted: the helper retries `device.io` and its ports for up to ~10s before it gives up, so a
 * duration rule would call every first-boot failure healthy. A helper started on a device that is down exits at
 * once, which without this was a restart loop at full speed. One running when its device shuts down exits within a
 * second (it asks CoreSimulator; before #1410 it never did and sent the last picture for good), and `pump` asks simctl
 * after the frame-less restart that follows and ends the stream of a device listed as shut down.
 */
export function streamRestartPlan(previousFailures: number, deliveredFrame: boolean): { failures: number; delayMs: number } {
  if (deliveredFrame) return { failures: 0, delayMs: 0 }
  const failures = previousFailures + 1
  return { failures, delayMs: failures <= 1 ? 0 : Math.min(250 * 2 ** (failures - 2), 5000) }
}

export interface SessionStreamDeps {
  simctl: Pick<SimctlWrapper, 'screenshot'>
  devices: Pick<OfferedDevices, 'isMultiPanel'>
  foldables: Pick<FoldableDevices, 'changing' | 'litPanel'>
  fps: number
  /** Screenshots at this interval, in place of the capture helper. */
  intervalMs?: number
  /** A new socket to the relay. */
  connect(): WebSocket
  /** Whether the agent is leaving the relay for good. */
  stopping(): boolean
  /** What simctl lists the device as, or undefined when it did not say. */
  listedStatus(deviceId: string): Promise<string | undefined>
}

export interface StreamedSession {
  deviceId: string
  sessionId: string
  /** The device was shut down outside tapflow; its stream over this socket has ended for good. */
  quit(streamWs: WebSocket): void
}

/**
 * A session's screen: the capture of its device, and the socket its frames go to the relay over.
 *
 * **One per session**, for as long as its device state. A boot, a shutdown and the end of a session each end the capture and
 * the socket at their own points among the rest they take down, so there is no one stop here.
 */
export class SessionStream {
  private socket: WebSocket | null = null
  private reader: ReadableStreamDefaultReader<StreamFrame> | null = null
  // Current capture streamer (ScreenCaptureStreamer path only) — lets the relay
  // request an on-demand IDR for drop-to-keyframe recovery. null on the MjpegStreamer path.
  private capture: ScreenCaptureStreamer | null = null
  // Browser-reported H.264 decode capability from device:boot. false (default) =
  // stream JPEG. Persisted so a stream reconnect re-picks the same codec.
  private acceptH264 = false
  // Viewer context from device:boot → downscale tier (native / 1280 / 1000).
  private secureContext = false
  private external = false

  constructor(private readonly session: StreamedSession, private readonly deps: SessionStreamDeps) {}

  private get deviceId(): string { return this.session.deviceId }

  /** Whether a capture is held, which one between restarts is too. */
  get running(): boolean { return this.reader !== null }

  /** What the viewer that boots the device can show. Without a `tier`, the last one stays. */
  forViewer(acceptH264: boolean, tier?: { secureContext: boolean; external: boolean }): void {
    this.acceptH264 = acceptH264
    if (tier) { this.secureContext = tier.secureContext; this.external = tier.external }
  }

  async open(): Promise<WebSocket> {
    const streamWs = this.deps.connect()
    this.socket = streamWs
    await registerStreamWs(streamWs, this.session.sessionId)
    return streamWs
  }

  /** `failures` counts the frameless runs before this one; only the restart in `pump` passes it, so a new
   *  boot starts from zero without any state to reset. */
  start(streamWs: WebSocket, failures = 0): void {
    const { intervalMs } = this.deps
    // H.264 is the default; opt out per-agent with TAPFLOW_IOS_CODEC=jpeg. It also needs
    // a browser that reported it can decode it (device:boot acceptH264) — otherwise JPEG.
    // Only on the ScreenCaptureStreamer path — the MjpegStreamer fallback is always JPEG, and now
    // genuinely produces it rather than only being stamped that way.
    const envAllowsH264 = process.env.TAPFLOW_IOS_CODEC !== 'jpeg'
    const useH264 = intervalMs === undefined && envAllowsH264 && this.acceptH264
    const codec = useH264 ? CODEC_H264 : CODEC_JPEG
    let stream: ReadableStream<StreamFrame>
    if (intervalMs !== undefined) {
      this.capture = null
      const display = this.deps.devices.isMultiPanel(this.deviceId)
        ? () => (this.deps.foldables.changing(this.deviceId) ? undefined : this.deps.foldables.litPanel(this.deviceId)?.screenId)
        : undefined
      stream = new MjpegStreamer(this.deps.simctl, this.deviceId, intervalMs, display).start()
    } else {
      const maxSize = pickMaxSize({
        secureContext: this.secureContext,
        external: this.external,
        override: process.env.TAPFLOW_IOS_MAX_SIZE ?? process.env.TAPFLOW_MAX_SIZE,
      })
      // A multi-panel device is captured at its lit panel; a restart re-applies it here, since a stdin switch
      // lives only as long as the helper it was written to.
      const panel = this.deps.devices.isMultiPanel(this.deviceId) ? this.deps.foldables.litPanel(this.deviceId) : null
      const capture = new ScreenCaptureStreamer(this.deviceId, this.deps.fps, useH264 ? 'h264' : 'jpeg', maxSize,
        panel ? { width: panel.width, height: panel.height } : null)
      this.capture = capture
      stream = capture.start()
    }

    const reader = stream.getReader()
    this.reader = reader

    const threshold = Number(process.env.TAPFLOW_WS_BACKPRESSURE_BYTES) || DEFAULT_BACKPRESSURE_BYTES
    const warnDrop = createRateLimitedDropWarn(logger, this.deviceId)

    // Opt-in JPEG baseline measurement (TAPFLOW_STREAM_METRICS=1): logs throughput
    // every 5s so the iOS JPEG bandwidth/drop baseline can be compared against H.264.
    const metrics = process.env.TAPFLOW_STREAM_METRICS === '1' ? createThroughputSampler() : null
    // periodic: stream-metrics
    const metricsTimer = metrics
      ? setInterval(() => {
          const s = metrics.sample()
          logger.info(
            `stream metrics [${this.deviceId}] ${s.fpsSent}fps ${s.kbPerSec}KB/s avg=${s.avgFrameKB}KB drop=${(s.dropRate * 100).toFixed(1)}% (${s.droppedFrames}/${s.producedFrames})`,
          )
        }, 5000)
      : undefined
    metricsTimer?.unref()

    const onDrop = metrics ? () => { metrics.recordDropped(); warnDrop() } : warnDrop
    // Keyframe-aware backpressure: drop whole GOPs to the next keyframe (never an orphan P-frame,
    // which decodes to a sheared frame on WASM) and force an IDR on a drop (throttled). JPEG frames
    // are self-contained, so each counts as a keyframe.
    const dropper = createKeyframeAwareSender()
    let lastIdrReq = 0
    const onWantKeyframe = () => { const now = Date.now(); if (now - lastIdrReq >= 500) { lastIdrReq = now; this.capture?.requestKeyframe() } }

    const pump = async () => {
      let delivered = false
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          delivered = true
          // Declare reorder=0 on the keyframe SPS so every decoder (WebCodecs, MSE,
          // WASM) emits frames immediately instead of buffering the level's max DPB
          // (~8 frames ≈ 250ms). Keyframe-only (SPS lives there); no-op otherwise.
          const payload = codec === CODEC_H264 && value.keyframe
            ? rewriteLowLatencySpsInFrame(value.payload)
            : value.payload
          const frame = writeEnvelopeHeader(payload as Buffer, Date.now(), { codec, keyframe: value.keyframe })
          const sent = dropper.send(streamWs, frame, threshold, codec === CODEC_JPEG || value.keyframe, onDrop, onWantKeyframe)
          if (sent) metrics?.recordSent(value.payload.length)
        }
      } catch {
        // stream cancelled or ws closed — expected on disconnect
      }
      if (metricsTimer) clearInterval(metricsTimer)
      if (this.reader === reader && streamWs.readyState === WebSocket.OPEN) {
        const next = streamRestartPlan(failures, delivered)
        if (next.failures === 2) {
          logger.warn(`screen stream for ${this.deviceId} keeps ending before its first frame — backing off restarts`)
        }
        // Re-checked after the delay: a new boot, a shutdown, a relay loss or disconnect() all swap or clear
        // the reader, or close the socket, in the meantime.
        const restart = (): void => {
          if (this.deps.stopping() || this.reader !== reader || streamWs.readyState !== WebSocket.OPEN) return
          try {
            this.start(streamWs, next.failures)
          } catch (e) {
            logger.error(`screen stream for ${this.deviceId} could not restart: ${e instanceof Error ? e.message : String(e)}`)
          }
        }
        const schedule = (): void => {
          if (next.delayMs === 0) restart()
          // periodic: ios-stream-restart
          else setTimeout(restart, next.delayMs).unref()
        }
        // A run that ended before its first frame may be a simulator quit outside tapflow, which no restart brings
        // back. Ending the stream closes its socket, and the relay takes that as the stream gone (`clearStreamSocket`),
        // which is what lets its device list's `shutdown` through (#1410). Only on simctl's own word: a read that
        // fails, or a status still changing, keeps restarting.
        if (delivered) schedule()
        else {
          void this.deps.listedStatus(this.deviceId).then((status) => {
            if (this.deps.stopping() || this.reader !== reader || streamWs.readyState !== WebSocket.OPEN) return
            if (status === 'shutdown') this.session.quit(streamWs)
            else schedule()
          })
        }
      }
    }

    void pump()
  }

  stopCapture(): void {
    this.reader?.cancel().catch(() => { /* an errored stream rejects cancel(); unhandled, it ends the CLI */ })
    this.reader = null
    this.capture = null // reader.cancel() kills the helper proc; drop the ref so a stale requestKeyframe() no-ops
  }

  /** For a capture that already ended. */
  forgetCapture(): void {
    this.reader = null
    this.capture = null
  }

  closeSocket(): void {
    this.socket?.close()
    this.socket = null
  }

  /** Closes the socket a capture ended on, and holds on to a newer one. */
  endSocket(streamWs: WebSocket): void {
    streamWs.close()
    if (this.socket === streamWs) this.socket = null
  }

  requestKeyframe(): void {
    this.capture?.requestKeyframe()
  }

  selectPanel(size: { width: number; height: number }): void {
    this.capture?.selectPanel(size)
  }
}
