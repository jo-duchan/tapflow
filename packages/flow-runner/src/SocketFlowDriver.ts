import type { ChromePayload, LaunchApplied, LaunchOptions, NetworkStatePayload, ReachResult, ReachTarget } from '@tapflowio/protocol'
import { fromFramePoint, toFramePoint, type InterfaceTurn } from '@tapflowio/protocol/screen'
import type { UIElement } from '@tapflowio/agent-core'
import type { FlowDriver, PinchFingers } from './engine.js'
import type { KeyModifier } from './schema.js'
import type { SessionChannel } from './sessionChannel.js'
import type { FieldRead } from './uiTreeRead.js'
import {
  ENVIRONMENTAL_INPUT_REASONS,
  InputRefusedError,
  InputUnconfirmedError,
  RelayClosedError,
  RelayHttpError,
  RelayUnavailableError,
  RequestTimeoutError,
  SessionEndedError,
  SessionLeftError,
  SessionUnavailableError,
} from './sessionErrors.js'

const TURN_SETTLE_MS = 2_000

/** What the agent needs to find a tree element again: who it is and where the tree read it. */
export function reachTargetOf(e: UIElement): ReachTarget {
  return {
    role: e.role, label: e.label, frame: e.frame,
    ...(e.identifier !== undefined ? { identifier: e.identifier } : {}), ...(e.rawRole !== undefined ? { rawRole: e.rawRole } : {}),
  }
}
const TURN_SETTLE_POLL_MS = 200

/**
 * What a flow drives a session through: a `SessionChannel`'s inputs, and the two reads a channel has no socket
 * message for. `RelayClient` is one, reading over the relay's REST API; a browser host is another.
 */
export type SessionDevice = Pick<SessionChannel,
  'tap' | 'swipe' | 'typeText' | 'pressKey' | 'openUrl' | 'pressButton' | 'longPress' | 'pinch' | 'setOrientation'
  | 'setPosture' | 'chrome' | 'launchApp' | 'clearState'
> & {
  queryUITreeWithTurn(sessionId: string, signal?: AbortSignal): Promise<{ elements: UIElement[]; interfaceTurn?: InterfaceTurn }>
  screenshot(sessionId: string, signal?: AbortSignal): Promise<Uint8Array>
  /** Where touches meant for `targets` land (#1125). Optional, so a device written before it still runs a flow: every
   *  touch is then unchecked, as on an agent that cannot judge. */
  reach?(sessionId: string, targets: ReachTarget[], signal?: AbortSignal): Promise<ReachResult[]>
  /** The focused field (#1486). Optional, so a device written before it still runs a flow without `assertField`. */
  readField?(sessionId: string, signal?: AbortSignal): Promise<FieldRead>
  /** The network switch (#1552). Optional, so a device written before it still runs a flow without `setNetwork`. */
  setNetwork?(sessionId: string, offline: boolean): Promise<NetworkStatePayload>
  networkLost?(sessionId: string): number
}
import { DeviceLacksError, EnvironmentStepError, markEnvironmentFailure } from './errors.js'

// Relay, agent or session level, as opposed to a product failure the flow is
// testing for. SessionLeftError joins the set: a client that walked away from
// its session mid-run has no session to continue on, whatever the reason was.
// TransientQueryError is deliberately absent: it never escapes the engine's
// poll loop, and anything that did would be a bug rather than a category.
function isEnvironmentFailure(e: unknown): boolean {
  if (e instanceof InputRefusedError) return ENVIRONMENTAL_INPUT_REASONS.has(e.reason)
  // No trailing `instanceof PlatformError`: RelayClient.failed() returns a plain
  // PlatformError for failures on a healthy session (e.g. a broken build that
  // cannot launch), which must stay a product failure (exit 1). Session-scoped
  // failures on an actually unavailable session already arrive as
  // SessionUnavailableError, so the distinction is preserved without it.
  if (
    e instanceof SessionEndedError ||
    e instanceof SessionLeftError ||
    e instanceof RelayClosedError ||
    e instanceof RelayHttpError ||
    e instanceof RelayUnavailableError ||
    e instanceof RequestTimeoutError ||
    e instanceof InputUnconfirmedError ||
    e instanceof SessionUnavailableError
  ) {
    return true
  }
  return false
}

// Binds the engine's device surface to one relay session, over whatever transport the device runs on. launchApp targets
// the build under test (CLI --build / run_flow buildId) so flow files never
// hardcode a buildId and stay portable across CI runs.
//
// Every method marks an environmental failure so the engine can carry the kind
// to the CLI's exit code without replacing the original error object. Anything
// else (selector misses, assertion timeouts, and transient query blips) is
// rethrown untouched, messages verbatim either way.
/**
 * A touch as it was sent, in the frame it was sent in — after the driver turned the flow's points for the device. The
 * same space a watcher's `watch:action` is in, so whatever draws a session's touches places this one the same way: a
 * run's video records it (design review of #1205's follow-up: the flow's own, unturned points drew a landscape tap a
 * quarter off). `holdMs` on a tap is a long press.
 *
 * **Sent, not landed**: told before the device answers, so it is stamped when it left. A touch the device then refuses
 * (Android's adb fallback refusing a pinch) is drawn too, and its step's failure says why (review). A swipe's
 * `holdMs` (the still finger `scroll { until }` keeps before lifting) is not carried: the drawn lift is ~150 ms early.
 */
export type SentTouch =
  | { kind: 'tap'; point: [number, number]; holdMs?: number }
  | { kind: 'swipe'; from: [number, number]; to: [number, number]; durationMs: number }
  | { kind: 'pinch'; from: PinchFingers; to: PinchFingers; durationMs: number }

export class SocketFlowDriver implements FlowDriver {
  /**
   * The app's interface turn from the latest tree this driver read (`UiTreeResponse.interfaceTurn`). A flow's points
   * — a selector's center, or a coordinate it wrote — are in the app's upright interface, and a touch is in the
   * portrait framebuffer, so each is turned by this before it is sent. Held per driver, which is one run on one
   * session: a value from an earlier run, or from someone else's read, is never applied. Undefined turns nothing —
   * Android, an older agent, a multi-panel device.
   */
  private turn: InterfaceTurn | undefined

  constructor(
    private readonly client: SessionDevice,
    private readonly sessionId: string,
    private readonly buildId?: number,
    /** Told each touch as it is sent, before the device has it (a run's video records it). */
    private readonly onInput?: (touch: SentTouch) => void,
  ) {}

  /** Tells `onInput`, which may never fail the touch it is about: a host's callback is not the device's answer. */
  private sent(t: SentTouch): void {
    try { this.onInput?.(t) } catch { /* a recording that failed is not a failed touch */ }
  }

  private point(x: number, y: number): [number, number] {
    return toFramePoint(this.turn, [x, y])
  }

  protected async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      // A key this device cannot press (#1126), as a posture on one that does not fold: the device is not at fault.
      if (e instanceof InputRefusedError && e.reason === 'device-lacks') throw new DeviceLacksError(e.message, { cause: e })
      if (isEnvironmentFailure(e)) throw markEnvironmentFailure(e as Error)
      throw e
    }
  }

  async queryUITree(signal?: AbortSignal) {
    const { elements, interfaceTurn } = await this.guard(() => this.client.queryUITreeWithTurn(this.sessionId, signal))
    this.turn = interfaceTurn
    return elements
  }

  /**
   * Where touches meant for `targets` land (#1125). The agent answers in the framebuffer a touch is sent in; the point
   * comes back here in the app's interface, as a selector's centre is, so `tap` turns it the way it turns any point.
   */
  async reach(targets: UIElement[], signal?: AbortSignal): Promise<ReachResult[]> {
    const ask = this.client.reach?.bind(this.client)
    if (!ask) return targets.map((): ReachResult => ({ state: 'unknown', reason: 'this channel cannot ask where a touch lands' }))
    const results = await this.guard(() => ask(this.sessionId, targets.map(reachTargetOf), signal))
    return results.map((r) => (r.state === 'reachable' ? { ...r, point: fromFramePoint(this.turn, r.point) } : r))
  }

  /** The focused field (#1486); `undefined` from a device that cannot ask, which the engine reports as such. */
  async readField(signal?: AbortSignal): Promise<FieldRead | undefined> {
    const ask = this.client.readField?.bind(this.client)
    if (!ask) return undefined
    return this.guard(() => ask(this.sessionId, signal))
  }

  tap(x: number, y: number): Promise<void> {
    const [fx, fy] = this.point(x, y)
    this.sent({ kind: 'tap', point: [fx, fy] })
    return this.guard(() => this.client.tap(this.sessionId, fx, fy))
  }

  swipe(from: [number, number], to: [number, number], durationMs: number, holdMs?: number) {
    const f = this.point(...from)
    const t = this.point(...to)
    this.sent({ kind: 'swipe', from: f, to: t, durationMs })
    return this.guard(() => this.client.swipe(this.sessionId, f, t, durationMs, holdMs))
  }

  inputText(text: string, replace?: boolean): Promise<void> {
    return this.guard(() => this.client.typeText(this.sessionId, text, replace))
  }

  pressKey(code: string, modifiers?: KeyModifier[]): Promise<void> {
    return this.guard(() => this.client.pressKey(this.sessionId, code, modifiers))
  }

  openUrl(url: string) { return this.guard(() => this.client.openUrl(this.sessionId, url)) }

  pressButton(name: string): Promise<void> {
    return this.guard(() => this.client.pressButton(this.sessionId, name))
  }

  longPress(x: number, y: number, durationMs: number): Promise<void> {
    const [fx, fy] = this.point(x, y)
    this.sent({ kind: 'tap', point: [fx, fy], holdMs: durationMs })
    return this.guard(() => this.client.longPress(this.sessionId, fx, fy, durationMs))
  }

  /**
   * `unsupported` is a product reason everywhere else — it names the test's own request, a misspelt key — but a pinch
   * refused as unsupported is Android's adb fallback, the backend a device lands on without a pointer channel. That is
   * the device, not the app, so it is the environment's here and only here.
   */
  async pinch(start: PinchFingers, end: PinchFingers, durationMs: number): Promise<void> {
    try {
      const turned = (f: PinchFingers): PinchFingers => [this.point(...f[0]), this.point(...f[1])]
      const from = turned(start)
      const to = turned(end)
      this.sent({ kind: 'pinch', from, to, durationMs })
      await this.guard(() => this.client.pinch(this.sessionId, from, to, durationMs))
    } catch (e) {
      if (e instanceof InputRefusedError && e.reason === 'unsupported') throw markEnvironmentFailure(e)
      throw e
    }
  }

  /**
   * Turn the device, then read which way the app now stands. The device's chrome answers before the app has
   * finished turning, so a single read could keep the old turn for a coordinate step that follows: read until two in
   * a row agree, for at most `TURN_SETTLE_MS`. The turn from before the call is dropped first: the device has turned,
   * so it is wrong, and a loop that never settles must leave none rather than that one. Best effort: a read that fails
   * leaves the last value read in this call, and the step still passes.
   *
   * **A read with no turn means one of two things**, and which is decided before the loop. Where no turn is expected —
   * Android, whose tree and touch share a space, so nothing this run read said otherwise — it ends the loop on the
   * first read, which on Android costs a second of uiautomator. Where one is (an iOS chrome, or a turn already read this
   * run) it is a turn caught mid-way: the runner answers 0 when its two reads of the app disagree, and taking that as
   * the answer left the next coordinate step untransformed in exactly the window this loop exists for. Those reads are
   * passed over. An iOS agent too old to report a turn reads none for the whole budget and ends with none, as before.
   */
  async setOrientation(orientation: 'portrait' | 'landscape', timeoutMs: number): Promise<void> {
    await this.guard(() => this.client.setOrientation(this.sessionId, orientation, timeoutMs))
    const chrome = await this.client.chrome(this.sessionId, 1).catch(() => null)
    const expected = this.turn !== undefined || (chrome !== null && 'framePng' in chrome)
    this.turn = undefined
    const until = Date.now() + TURN_SETTLE_MS
    let previous: InterfaceTurn | null = null
    while (Date.now() < until) {
      let read: InterfaceTurn | undefined
      try {
        read = (await this.client.queryUITreeWithTurn(this.sessionId, AbortSignal.timeout(Math.max(1, until - Date.now())))).interfaceTurn
      } catch {
        return
      }
      if (read === undefined) {
        if (!expected) {
          this.turn = undefined
          return
        }
      } else {
        this.turn = read
        if (read === previous) return
        previous = read
      }
      await new Promise((r) => setTimeout(r, TURN_SETTLE_POLL_MS))
    }
  }

  setPosture(posture: 'folded' | 'unfolded', timeoutMs: number): Promise<void> {
    return this.guard(() => this.client.setPosture(this.sessionId, posture, timeoutMs))
  }

  setNetwork(offline: boolean): Promise<NetworkStatePayload> {
    const ask = this.client.setNetwork?.bind(this.client)
    if (!ask) return Promise.reject(new EnvironmentStepError('this channel cannot switch the device\'s network'))
    return this.guard(() => ask(this.sessionId, offline))
  }

  networkLost(): number {
    return this.client.networkLost?.(this.sessionId) ?? 0
  }

  chrome(timeoutMs: number): Promise<ChromePayload | null> {
    return this.guard(() => this.client.chrome(this.sessionId, timeoutMs))
  }

  async launchApp(options?: LaunchOptions): Promise<LaunchApplied | undefined> {
    const buildId = this.buildId
    if (buildId === undefined) {
      throw new EnvironmentStepError('launchApp needs a build under test — pass --build <id> (CLI) or buildId (run_flow)')
    }
    return this.guard(() => this.client.launchApp(this.sessionId, buildId, options))
  }

  clearState(appId: string) { return this.guard(() => this.client.clearState(this.sessionId, appId)) }

  screenshot(signal?: AbortSignal) { return this.guard(() => this.client.screenshot(this.sessionId, signal)) }
}
