import type { AndroidTouchHelper } from './AndroidTouchHelper.js'
import type { EmulatorGrpcClient } from './emulator/EmulatorGrpcClient.js'
import type { EmulatorVideo } from './emulator/EmulatorVideo.js'
import type { ScrcpySession } from './scrcpy/ScrcpySession.js'

// Low-latency pointer injection, satisfied structurally by both ScrcpyControl (scrcpy backend)
// and EmulatorGrpcClient (gRPC backend) — identical method shapes, so the input handlers stay
// backend-agnostic. Methods may be sync (scrcpy) or async (gRPC); callers fire-and-forget.
export interface PointerControl {
  /** Whether a write now reaches the device. Each backend answers from what it actually has — a
   *  socket's local writability for scrcpy, a closed flag for gRPC — because the two have nothing
   *  in common: `socket.write()` never throws, and a gRPC call rejects. See the implementations. */
  isReady(): boolean
  touchDown(pointerId: number, x: number, y: number): void | Promise<void>
  touchMove(pointerId: number, x: number, y: number): void | Promise<void>
  touchUp(pointerId: number, x?: number, y?: number): void | Promise<void>
  /** Lift the touch as cancelled, so the app does not take it for a tap — or with an up where the backend cannot. */
  touchCancel(pointerId: number, x?: number, y?: number): void | Promise<void>
  /** Holds what is sent next until `gate` settles (gRPC only: scrcpy writes at once and has no queue). */
  holdUntil?(gate: Promise<unknown>): void
  pinchStart(x1: number, y1: number, x2: number, y2: number): void | Promise<void>
  pinchMove(x1: number, y1: number, x2: number, y2: number): void | Promise<void>
  pinchEnd(): void | Promise<void>
}

// Video backend per device: emulators (serial `emulator-*`) default to the gRPC host-encode path
// (bypasses the guest SW H.264 encoder); real devices use scrcpy, which ScrcpySession pins to the device's
// software encoder (OMX.google.h264.encoder), not its hardware one.
// `TAPFLOW_ANDROID_BACKEND=scrcpy|grpc` overrides either way.
export function pickAndroidBackend(serial: string, env: NodeJS.ProcessEnv = process.env): 'grpc' | 'scrcpy' {
  if (scrcpyForced(env)) return 'scrcpy'
  if (env.TAPFLOW_ANDROID_BACKEND === 'grpc') return 'grpc'
  return serial.startsWith('emulator-') ? 'grpc' : 'scrcpy'
}

/** Whether every device is on scrcpy, whatever it is. An emulator is then launched without a gRPC port. */
export function scrcpyForced(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TAPFLOW_ANDROID_BACKEND === 'scrcpy'
}

/** What one stream start created. See `SessionBackend.release`. */
export interface StreamHandles {
  touchHelper?: AndroidTouchHelper
  scrcpySession?: ScrcpySession
  emulatorVideo?: EmulatorVideo
  grpcClient?: EmulatorGrpcClient
}

/**
 * What serves a session's video and input now: the emulator's gRPC client and the video it captures, or scrcpy, and the adb
 * helper beside either.
 *
 * **One per session state, and it decides nothing**: whoever starts or ends a stream says what serves it. Work that waits
 * takes a handle once and keeps it, so a stream that restarts meanwhile leaves it with one that is closed; comparing that
 * handle with the one here is how it finds out.
 *
 * Each handle is stopped by a call of its own, because what ends a stream does other work in between, and the fallback from
 * gRPC to scrcpy has no scrcpy session to stop.
 */
export class SessionBackend {
  private readonly now: { [K in keyof StreamHandles]-?: NonNullable<StreamHandles[K]> | null } =
    { touchHelper: null, scrcpySession: null, emulatorVideo: null, grpcClient: null }

  get touchHelper(): AndroidTouchHelper | null { return this.now.touchHelper }
  get scrcpySession(): ScrcpySession | null { return this.now.scrcpySession }
  get emulatorVideo(): EmulatorVideo | null { return this.now.emulatorVideo }
  get grpcClient(): EmulatorGrpcClient | null { return this.now.grpcClient }

  /** The active low-latency pointer backend (gRPC preferred), or null when only the adb helper is available. The
   *  two take different pixels: scrcpy the frame's own, gRPC those of the emulator's display (`SessionScreen.toDevicePx`). */
  get pointer(): PointerControl | null {
    return this.now.grpcClient ?? this.now.scrcpySession?.control ?? null
  }

  /** Whether a video source is up. */
  get hasVideo(): boolean {
    return this.now.scrcpySession !== null || this.now.emulatorVideo !== null
  }

  useHelper(helper: AndroidTouchHelper): void { this.now.touchHelper = helper }

  /** Once the session has started: until then nothing can be sent on its control channel. */
  useScrcpy(session: ScrcpySession): void { this.now.scrcpySession = session }

  /** Before the video starts: its first frame asks whether it is the one serving, and a start that fails is torn down
   *  from here. */
  useGrpc(client: EmulatorGrpcClient, video: EmulatorVideo): void {
    this.now.grpcClient = client
    this.now.emulatorVideo = video
  }

  /** Without a serial the session is only forgotten: the agent no longer knows the device on adb, so there is nowhere to send a stop. */
  stopScrcpy(serial: string | undefined): void {
    if (serial) this.now.scrcpySession?.stop(serial)
    this.now.scrcpySession = null
  }

  stopVideo(): void {
    this.now.emulatorVideo?.stop()
    this.now.emulatorVideo = null
  }

  closeGrpc(): void {
    this.now.grpcClient?.close()
    this.now.grpcClient = null
  }

  stopHelper(): void {
    this.now.touchHelper?.stop()
    this.now.touchHelper = null
  }

  /** Asks the encoder for a picture that needs no other, so a viewer that joins or lost frames catches up at once. */
  requestKeyframe(): void {
    this.now.scrcpySession?.control.resetVideo()
    this.now.emulatorVideo?.requestIdr()
  }

  /** Stop what one stream start created, and clear each handle only while it is still that start's — a newer boot may have
   *  written its own there already. Everything here is idempotent, because the newer boot's cleanup may have stopped some
   *  of it first. */
  release(created: StreamHandles, serial: string): void {
    const { touchHelper, scrcpySession, emulatorVideo, grpcClient } = created
    if (touchHelper) {
      touchHelper.stop()
      if (this.now.touchHelper === touchHelper) this.now.touchHelper = null
    }
    if (scrcpySession) {
      scrcpySession.stop(serial)
      if (this.now.scrcpySession === scrcpySession) this.now.scrcpySession = null
    }
    if (emulatorVideo) {
      emulatorVideo.stop()
      if (this.now.emulatorVideo === emulatorVideo) this.now.emulatorVideo = null
    }
    if (grpcClient) {
      grpcClient.close()
      if (this.now.grpcClient === grpcClient) this.now.grpcClient = null
    }
  }
}
