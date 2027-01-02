import type { AndroidAgent } from '../AndroidAgent'
import type { SkinRotation } from '../emulator/EmulatorGrpcClient'
import { SessionScreen, type FrameShape, type SessionScreenDeps } from '../SessionScreen'

type Degrees = 0 | 90 | 180 | 270

/** What a test reads and sets on a session's screen, most of it private there. */
export interface TestScreen {
  videoWidth: number
  videoHeight: number
  /** What `session:chrome` carries — the rotated size the viewer shows. */
  displayWidth: number
  displayHeight: number
  /** Quarter turns from natural to what Android draws; null on the scrcpy backend. */
  rotation: Degrees | null
  /** Quarter turns the viewer applies to the video to match the screen. */
  streamRotation: Degrees
  reconciling: boolean
  screenWatch: ReturnType<typeof setInterval> | null
  landscape: boolean
  body: Degrees | null
  /** The skin orientation the last frame reported. */
  skin: SkinRotation | null
  /** The newest frame, recorded as it arrives — ahead of the reconcile that writes `skin`. */
  latestFrame: FrameShape | null
  /** The grid injected touches land in; null falls back to the panel size. */
  touchRange: { width: number; height: number } | null
  /** The panel's corner radius in device pixels. */
  cornerRadiusPx: number
  reconcileScreen(serial: string, frameW: number, frameH: number, skin: SkinRotation | null): Promise<boolean>
  reconcileSerial(serial: string, w: number, h: number, skin: SkinRotation | null): Promise<boolean>
  toDevicePx(x: number, y: number): { px: number; py: number }
  sendChrome(): void
  watch(serial: string, skin: SkinRotation, owns: () => boolean): void
  stopWatching(): void
  forgetGrpc(): void
}

const FIELDS = ['videoWidth', 'videoHeight', 'displayWidth', 'displayHeight', 'rotation', 'streamRotation', 'reconciling', 'screenWatch', 'landscape',
  'body', 'skin', 'latestFrame', 'touchRange', 'cornerRadiusPx']

/** A made-up session state with the fields above, given flat, on a screen of its own. `screenOn` ties it to an agent. */
export function withScreen<T>(flat: Record<string, unknown>): T {
  const state = Object.fromEntries(Object.entries(flat).filter(([name]) => !FIELDS.includes(name)))
  const deps = {
    get sessionId() { return state['sessionId'] },
    get backend() { return state['backend'] ?? { grpcClient: null } },
    booted: () => (state['boots'] as { booted: boolean } | undefined)?.booted ?? false,
  } as unknown as SessionScreenDeps
  state['screen'] = Object.assign(new SessionScreen(deps), Object.fromEntries(Object.entries(flat).filter(([name]) => FIELDS.includes(name))))
  return state as T
}

/** The screen of a made-up state, reading and sending through `agent`. */
export function screenOn(agent: AndroidAgent, state: { screen: TestScreen }): TestScreen {
  const from = agent as unknown as { adb: unknown; settled: unknown; sendMsg(m: unknown): void }
  Object.assign((state.screen as unknown as { deps: object }).deps, { adb: from.adb, settled: from.settled, send: (m: unknown) => from.sendMsg(m) })
  return state.screen
}

/** The same state, tied to `agent`, for handing to one of the agent's own methods. */
export function tiedTo<T extends { screen: TestScreen }>(agent: AndroidAgent, state: T): T {
  screenOn(agent, state)
  return state
}
