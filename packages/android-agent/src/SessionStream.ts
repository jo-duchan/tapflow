import { WebSocket } from 'ws'
import { createLogger, PlatformError } from '@tapflowio/agent-core'
import {
  CODEC_H264, createKeyframeAwareSender, createRateLimitedDropWarn, createThroughputSampler, DEFAULT_BACKPRESSURE_BYTES, pickMaxSize, registerStreamWs,
  rewriteLowLatencySpsInFrame, writeEnvelopeHeader,
} from '@tapflowio/agent-core/utils'
import type { DeviceBootError } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import { AndroidTouchHelper } from './AndroidTouchHelper.js'
import type { DevicePostures } from './DevicePostures.js'
import type { DeviceRotation } from './DeviceRotation.js'
import { grpcPortOf } from './emulator/discovery.js'
import { EmulatorGrpcClient } from './emulator/EmulatorGrpcClient.js'
import { EmulatorVideo } from './emulator/EmulatorVideo.js'
import { parseSpsFromNal } from './h264Sps.js'
import { ScrcpySession } from './scrcpy/ScrcpySession.js'
import type { ScrcpyFrame } from './scrcpy/ScrcpyVideo.js'
import type { SessionAudio } from './SessionAudio.js'
import { pickAndroidBackend, type SessionBackend, type StreamHandles } from './SessionBackend.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SessionScreen } from './SessionScreen.js'

const logger = createLogger('android-agent')

/** Thrown by a stream start whose boot or restart was overtaken. A readable marker only — every
 *  catcher decides on `owns`, because a start that lost can also fail with an ordinary error. */
class StreamSuperseded extends Error {
  constructor() { super('a newer boot took over this device while its stream was starting') }
}

/** adb no longer lists the emulator. Usually it stopped — a Full reset or a shutdown under way — but an
 *  adb server restart or a console timeout reads the same, so the cause is not claimed. */
export const EMULATOR_GONE =
  'adb no longer lists the emulator, so the session could not start. It may have stopped (a Full reset or a shutdown was under way). Boot it again.'
const EMULATOR_GONE_RESTART =
  'adb no longer lists the emulator, so its stream could not be restarted. Boot it again.'

export interface SessionStreamDeps {
  adb: AdbWrapper
  rotation: Pick<DeviceRotation, 'beforeFirstFrame' | 'standUp'>
  postures: Pick<DevicePostures, 'unfoldForBoot'>
  /** A new socket to the relay. */
  connect(): WebSocket
  send(message: DeviceBootError): void
}

/** The session whose screen this is. */
export interface StreamedSession {
  sessionId: string
  deviceId: string
  boots: Pick<SessionBoots, 'staleAfterRestart'>
  backend: SessionBackend
  screen: SessionScreen
  audio: Pick<SessionAudio, 'start' | 'cancel'>
  /** Whether the agent still holds this session's state, and not a newer one. */
  current(): boolean
}

/**
 * A session's video: what captures it, the socket its frames go to the relay over, and starting it again when it dies.
 *
 * **One per session state, made and dropped with it.** It decides what serves the session and says so on `SessionBackend`;
 * whoever ends the session stops those handles there, among the rest it takes down, so there is no one stop here.
 */
export class SessionStream {
  private socket: WebSocket | null = null
  /** Whether a restart is waiting or under way: the stream that died asked for it once. */
  private restarting = false
  /** gRPC port this device's emulator was launched with; null if we didn't launch it. */
  private grpcPort: number | null = null
  // Viewer context from device:boot → downscale tier (native / 1280 / 1000).
  private secureContext = false
  private external = false

  constructor(private readonly session: StreamedSession, private readonly deps: SessionStreamDeps) {}

  /** What the viewer that boots the device is. Without a `tier`, the last one stays. */
  forViewer(tier?: { secureContext: boolean; external: boolean }): void {
    if (tier) { this.secureContext = tier.secureContext; this.external = tier.external }
  }

  /** The gRPC port the emulator was launched with, or null for none and for one that was shut down. */
  launchedOn(grpcPort: number | null): void {
    this.grpcPort = grpcPort
  }

  async open(): Promise<WebSocket> {
    const streamWs = this.deps.connect()
    this.socket = streamWs
    await registerStreamWs(streamWs, this.session.sessionId)
    return streamWs
  }

  close(): void {
    this.socket?.close()
    this.socket = null
    // A restart still waiting to start belongs to the stream torn down with this socket; it will see it was
    // overtaken and return. Left set, the next stream's own death would not restart it until then.
    this.restarting = false
  }

  /**
   * Start this device's stream, writing to the shared state **only while `owns()` holds** (#587).
   *
   * `owns` is the caller's staleness check — a boot's or a restart's. This runs across awaits, and a newer
   * boot's `DeviceTeardown.endSession` stops only what the state points at when it runs. A handle this start
   * published after that, or never published, was stopped by nobody: a scrcpy server, or a gRPC
   * capture with its interval and host-mute tap, for the life of the agent. Worse, a late write could
   * land over the newer boot's own handle and orphan *that*. So a start that finds it no longer owns
   * the state stops what it created itself, clears a shared field only while it still points at its
   * own handle, and throws `StreamSuperseded`. Every catcher decides on `owns`, not on the error.
   */
  async start(
    streamWs: WebSocket, owns: () => boolean, opts: { restart: boolean; upright?: boolean },
  ): Promise<void> {
    const serial = this.deps.adb.getSerial(this.session.deviceId)
    // Was a silent return, and the boot went on to answer `device:ready` for a stream that never
    // started (#611). The boot checks this before describing the device or declaring it ready; this is the backstop.
    if (!serial) throw new PlatformError(EMULATOR_GONE)
    // Ahead of the backend split, so it covers an emulator that ends up on scrcpy too. Queued with the
    // rotations, so an undo from the viewer this boot replaced lands first. An emulator's body is stood up
    // only for a boot that brought it up or a run.
    if (!opts.restart) await this.deps.rotation.beforeFirstFrame(this.session, serial, opts.upright === true)

    // Emulator: capture via gRPC streamScreenshot + Mac VideoToolbox (bypasses the guest SW H.264
    // encoder). On any failure (e.g. an externally-booted emulator without `-grpc`), fall back to
    // scrcpy so streaming still works.
    if (pickAndroidBackend(serial) === 'grpc') {
      try {
        await this.startGrpc(streamWs, serial, owns, opts)
        return
      } catch (e) {
        // **On `owns`, not on the error.** A newer boot's cleanup stops this capture mid-start, and
        // it rejects as an ordinary error — taken as a gRPC failure, the fallback below tore down
        // what was by then the newer boot's touch channel and started a scrcpy session for a boot
        // that had already lost. `startGrpc` has released its own handles by now.
        if (!owns()) throw e instanceof StreamSuperseded ? e : new StreamSuperseded()
        logger.warn(`gRPC backend failed (${(e as Error).message}) — falling back to scrcpy`)
        this.session.backend.stopVideo()
        this.session.screen.forgetGrpc()
        this.session.backend.closeGrpc()
        this.session.backend.stopHelper()
      }
    }

    const created: StreamHandles = {}
    try {
      const touchHelper = new AndroidTouchHelper(this.deps.adb, serial)
      touchHelper.start()
      created.touchHelper = touchHelper
      this.session.backend.useHelper(touchHelper)

      // **An emulator on scrcpy is not in body mode**: its frames are the natural panel and its viewer toggles,
      // starting upright — so its body is stood up, or a Fold that boots turned a quarter would show sideways.
      if (serial.startsWith('emulator-')) await this.deps.rotation.standUp(this.session, serial)
      if (!owns()) throw new StreamSuperseded()
      const session = new ScrcpySession()
      created.scrcpySession = session
      const info = await session.start(serial)
      if (!owns()) throw new StreamSuperseded()
      this.session.backend.useScrcpy(session)
      // A restart is not a boot: the viewer stays mounted and keeps the orientation it shows.
      if (!opts.restart) this.session.screen.landscape = false

      this.session.screen.showsNatural(info.width, info.height)

      const reader = session.video.start().getReader()

      // Detect video size changes via H.264 SPS so ScrcpyControl.screenSize always matches what
      // scrcpy is encoding (landscape-aware vs portrait-locked). The SPS leads the keyframe AU.
      const onFrame = (value: ScrcpyFrame) => {
        if (this.session.backend.scrcpySession !== session) return
        const parsed = parseSpsFromNal(value.payload)
        if (parsed && this.session.screen.resized(parsed.width, parsed.height)) {
          this.session.backend.scrcpySession?.control.updateScreenSize(parsed.width, parsed.height)
          logger.info(`video size → ${parsed.width}×${parsed.height}`)
        }
      }

      void this.pump(streamWs, reader, onFrame, () => session.control.resetVideo()).then(() => {
        if (this.session.backend.scrcpySession === session && !this.restarting) {
          this.restarting = true
          void this.restart()
        }
      })
    } catch (e) {
      if (!owns()) {
        this.session.backend.release(created, serial)
        throw e instanceof StreamSuperseded ? e : new StreamSuperseded()
      }
      throw e
    }
  }

  // Shared frame pump for both video backends: reads H.264 access units, wraps each in the TFFE
  // envelope (codec + per-AU keyframe flag, so the relay's keyframe-aware backpressure preserves the
  // reference chain), and sends with backpressure + optional throughput metrics. `onFrame` lets a
  // backend inspect each frame (scrcpy parses SPS for size). Resolves when the source stream ends.
  private async pump(
    streamWs: WebSocket,
    reader: ReadableStreamDefaultReader<ScrcpyFrame>,
    onFrame?: (frame: ScrcpyFrame) => void,
    requestIdr?: () => void,
  ): Promise<void> {
    const threshold = Number(process.env.TAPFLOW_WS_BACKPRESSURE_BYTES) || DEFAULT_BACKPRESSURE_BYTES
    const warnDrop = createRateLimitedDropWarn(logger, this.session.deviceId)
    // Keyframe-aware backpressure: when the agent→relay socket fills, drop whole GOPs to the next
    // keyframe (never forward an orphan P-frame whose reference was dropped — that decodes to a
    // sheared/ghosted frame until the next IDR). On a drop with no keyframe, ask the encoder for an
    // IDR (throttled) so the stream resyncs fast instead of waiting for the periodic one.
    const dropper = createKeyframeAwareSender()
    let lastIdrReq = 0
    const onWantKeyframe = requestIdr
      ? () => { const now = Date.now(); if (now - lastIdrReq >= 500) { lastIdrReq = now; requestIdr() } }
      : undefined
    // Opt-in throughput baseline (TAPFLOW_STREAM_METRICS=1): logs fps/KB·s/drop every 5s, so the
    // Android source rate can be compared against the relay→browser drop logs and the iOS agent.
    const metrics = process.env.TAPFLOW_STREAM_METRICS === '1' ? createThroughputSampler() : null
    // periodic: stream-metrics
    const metricsTimer = metrics
      ? setInterval(() => {
          const s = metrics.sample()
          logger.info(
            `stream metrics [${this.session.deviceId}] ${s.fpsSent}fps ${s.kbPerSec}KB/s avg=${s.avgFrameKB}KB drop=${(s.dropRate * 100).toFixed(1)}% (${s.droppedFrames}/${s.producedFrames})`,
          )
        }, 5000)
      : undefined
    metricsTimer?.unref()
    const onDrop = metrics ? () => { metrics.recordDropped(); warnDrop() } : warnDrop

    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        onFrame?.(value)
        // Declare reorder=0 on the keyframe SPS so the decoder (WASM/WebCodecs) emits frames
        // immediately instead of buffering the level's max DPB (~hundreds of ms of latency on every
        // frame). The gRPC/VideoToolbox SPS omits bitstream_restriction; scrcpy's is a no-op.
        const payload = value.keyframe ? (rewriteLowLatencySpsInFrame(value.payload) as Buffer) : value.payload
        const frame = writeEnvelopeHeader(payload, Date.now(), { codec: CODEC_H264, keyframe: value.keyframe })
        const sent = dropper.send(streamWs, frame, threshold, value.keyframe, onDrop, onWantKeyframe)
        if (sent) metrics?.recordSent(value.payload.length)
      }
    } catch {
      // stream cancelled or ws closed — expected on disconnect
    }
    if (metricsTimer) clearInterval(metricsTimer)
  }

  // gRPC emulator backend: capture via EmulatorVideo (gRPC streamScreenshot + Mac VT encode) through
  // the shared pump. Input reaches the gRPC client through `SessionInput`.
  private async startGrpc(
    streamWs: WebSocket, serial: string,
    owns: () => boolean, opts: { restart: boolean },
  ): Promise<void> {
    const created: StreamHandles = {}
    try {
      await this.startGrpcOwned(streamWs, serial, owns, opts, created)
    } catch (e) {
      // See `start`. Released here rather than there so the fallback, which runs only for
      // a start that still owns the state, never has to tell its own handles from a newer boot's.
      if (!owns()) {
        this.session.backend.release(created, serial)
        throw e instanceof StreamSuperseded ? e : new StreamSuperseded()
      }
      throw e
    }
  }

  private async startGrpcOwned(
    streamWs: WebSocket, serial: string,
    owns: () => boolean, opts: { restart: boolean }, created: StreamHandles,
  ): Promise<void> {
    // **Before the stream exists, not after.** Unfolding changes the panel's dimensions, so doing
    // it to a running stream makes the session's first act a resolution change — and this capture
    // is frame-driven, with no frames while the screen is static. A device that finishes unfolding
    // onto a still screen then sends nothing, the decoder never reports a size, and the viewer sits
    // on "Waiting for stream…" until something moves. Measured: it cleared only after a few manual
    // rotations, which is exactly "until a frame arrives".
    // **A restart is not a boot** — see `DevicePostures.unfoldForBoot`.
    if (!opts.restart) await this.deps.postures.unfoldForBoot(this.session.deviceId, serial, owns)
    if (!owns()) throw new StreamSuperseded()
    // None is a failure, and the caller goes on with scrcpy: another emulator's port shows, and touches, that one.
    const port = grpcPortOf(serial, this.grpcPort)
    if (port === null) throw new Error(`no gRPC port is known for ${serial}`)
    // Downscale box (longest side), server-side resize. Per-session tier from the viewer context
    // (secure→native / LAN-HTTP→1280 / external→1000); TAPFLOW_ANDROID_MAX_SIZE | TAPFLOW_MAX_SIZE
    // is a hard override.
    const maxSize = pickMaxSize({
      secureContext: this.secureContext,
      external: this.external,
      override: process.env.TAPFLOW_ANDROID_MAX_SIZE ?? process.env.TAPFLOW_MAX_SIZE,
    })
    // Default 30fps (iOS parity) — caps source 60fps to halve decode/transport for LAN-HTTP.
    const fps = Number(process.env.TAPFLOW_ANDROID_FPS) || 30

    const touchHelper = new AndroidTouchHelper(this.deps.adb, serial)
    touchHelper.start()
    created.touchHelper = touchHelper
    this.session.backend.useHelper(touchHelper)

    const client = new EmulatorGrpcClient(`127.0.0.1:${port}`)
    created.grpcClient = client
    const video = new EmulatorVideo(client, {
      fps,
      ...(maxSize ? { maxWidth: maxSize, maxHeight: maxSize } : {}),
      // Frames reach the encoder through a shared file instead of this event loop, on an emulator new enough to do
      // that safely (`supportsMmapTransport`). The mark of an emulator that failed it is kept per AVD, not per serial:
      // a serial is a port, and the next AVD booted on it has done nothing wrong.
      mmap: process.env.TAPFLOW_ANDROID_MMAP !== '0',
      mmapKey: this.session.deviceId,
      // The screen can change under a live session — a foldable swaps which physical display is
      // on. A change arriving while one is still resolving waits for a fresh pass rather than
      // being dropped: `EmulatorVideo` reports each one once and records it, so a skin-only
      // change dropped here would never be reported again by anything.
      onSizeChange: (w, h, skin) => {
        // Asked again inside the reconcile, before it writes: it settles for most of a second, and
        // the stream can be replaced in that time.
        const mine = () => this.session.backend.emulatorVideo === video
        if (!mine()) return
        void this.session.screen.frameChanged(serial, { w, h, skin }, mine)
          .catch((e: unknown) => logger.warn(`screen reconcile failed: ${(e as Error).message}`))
      },
    })
    created.emulatorVideo = video
    // Before the first frame, so no tap can arrive while the divisor is still unknown. Cheap: one
    // unary RPC, and the answer does not change for the life of the emulator.
    const touchRange = await client.getDisplaySize()
    if (!owns()) throw new StreamSuperseded()
    this.session.screen.touchesIn(touchRange)
    // Assign before start() so the caller's fallback cleanup can tear these down on failure.
    this.session.backend.useGrpc(client, video)
    const info = await video.start()
    if (!owns()) throw new StreamSuperseded()
    // A restart is not a boot: the viewer stays mounted and keeps the orientation it shows.
    if (!opts.restart) this.session.screen.landscape = false
    // Orientation from the frame, magnitude from `wm size` — see `SessionScreen` for why neither
    // alone is right. The first frame has already fired `onSizeChange`, but that ran before
    // `this.session.boots.booted`, so nothing was sent; this settles the values the boot `session:chrome` carries.
    await this.session.screen.readOnce(serial, { w: info.width, h: info.height, skin: info.rotation }, owns)
    // The last await: everything below starts synchronously, so nothing it starts can outlive a
    // check that passed.
    if (!owns()) throw new StreamSuperseded()
    this.session.screen.cornerMeasured(info.cornerRadius, info.rotation)
    this.session.screen.watch(serial, info.rotation, () => this.session.backend.emulatorVideo === video)

    const reader = video.frames().getReader()
    // If the gRPC video ends unexpectedly (emulator crash / disconnect), restart the stream so the
    // session recovers instead of going dead — mirrors the scrcpy pump's auto-restart.
    void this.pump(streamWs, reader, undefined, () => video.requestIdr()).then(() => {
      if (this.session.backend.emulatorVideo === video && !this.restarting) {
        this.restarting = true
        void this.restart()
      }
    })

    this.session.audio.start(client, streamWs)
  }

  private async restart(): Promise<void> {
    // **A restart is not a boot, and makes nothing stale.** What does (a boot, a shutdown, losing the relay) means this
    // restart's stream is no longer wanted.
    const replaced = this.session.boots.staleAfterRestart()
    const owns = () => !replaced() && this.session.current()
    const serial = this.deps.adb.getSerial(this.session.deviceId)
    if (!serial) {
      this.restarting = false
      // Was a silent return: a stream that died because its emulator did, reported by nothing.
      if (owns()) this.deps.send({ type: 'device:boot-error', sessionId: this.session.sessionId, message: EMULATOR_GONE_RESTART })
      return
    }

    this.session.backend.stopScrcpy(serial)
    this.session.backend.stopVideo()
    // The sound's stream alone: the Mac stays silent for the stream that follows.
    this.session.audio.cancel()
    this.session.screen.forgetGrpc()
    this.session.backend.closeGrpc()
    this.session.backend.stopHelper()

    const streamWs = this.socket
    if (!streamWs || streamWs.readyState !== WebSocket.OPEN) {
      this.restarting = false
      return
    }

    // kill any lingering scrcpy server process on the device before restarting
    await this.deps.adb.pkill(serial, 'scrcpy-server').catch(() => {})
    await new Promise<void>((r) => setTimeout(r, 1500))

    if (!owns()) {
      // Only ours to clear while nothing newer has run: a newer boot's cleanup already cleared it, and
      // that boot's own stream may since have died and set it for a restart of its own.
      return
    }

    try {
      await this.start(streamWs, owns, { restart: true })
    } catch (err) {
      // Superseded while starting: the newer boot answers for the device, and a dead-stream report
      // from here would put an error on a session that is booting normally.
      if (!owns()) return
      logger.error(`scrcpy restart failed: ${err}`)
      // **No `requestId`, and that is the contract rather than an omission.** This is the unsolicited
      // producer of `device:boot-error`: a stream that died mid-session and failed to come back, with
      // no `device:boot` behind it. It is why the correlator on this message is optional, and why a
      // consumer that gates on the correlator drops the only report a dead stream gets.
      this.deps.send({
        type: 'device:boot-error',
        sessionId: this.session.sessionId,
        message: 'scrcpy failed to restart',
      })
    } finally {
      if (owns()) this.restarting = false
    }
  }
}
