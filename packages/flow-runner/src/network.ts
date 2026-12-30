import type { NetworkStatePayload, NetworkUnavailableReason } from '@tapflowio/protocol'
import { DeviceLacksError, EnvironmentStepError, NetworkUnsupportedError } from './errors.js'
import type { EngineClock, FlowDriver } from './engine.js'
import type { NetworkPosition } from './schema.js'

/** How often an answer that may still change is asked again. A client has no query to send: the switch is sent again. */
const ASK_AGAIN_MS = 500
/** How long to go on asking. An iOS app has 10 s to say the switch reached it (`LAUNCH_VERDICT_DEADLINE_MS` in
 *  ios-agent), and past that the agent says why it did not. */
const SETTLES_MS = 12_000

/** How long a client waits for the answer to one switch. Not `--timeout`: an iOS filter call alone is allowed 15 s. */
export const NETWORK_ANSWER_MS = 25_000

/** Whether a frame's payload is a network state, from an agent this build may not know. */
export function isNetworkState(payload: unknown): payload is NetworkStatePayload {
  if (typeof payload !== 'object' || payload === null) return false
  const p = payload as { available?: unknown; offline?: unknown; reason?: unknown }
  return p.available === true ? typeof p.offline === 'boolean' : p.available === false && typeof p.reason === 'string'
}

const WHY: Record<NetworkUnavailableReason, string> = {
  'filter-unavailable': 'this Mac cannot take a simulator offline: its network filter is not installed, not approved or not running (see the network control setup)',
  'hooks-not-installed': 'the switch did not reach the app',
  'not-armed': 'this device was not booted through tapflow, so the switch cannot reach its apps — boot it again',
  'awaiting-app': 'no app launched through tapflow took the switch',
  'unsupported-device': 'the device took the request and did not change',
  'state-unconfirmed': 'the device did not confirm the change',
  'enforcement-lost': 'the device came back online by itself',
}

const why = (s: NetworkStatePayload): string => (s.available ? `the device says it is ${s.offline ? 'offline' : 'online'}` : WHY[s.reason] ?? s.reason)

/** An answer that can turn into another by itself: an app still starting, or a read that failed. */
const mayChange = (s: NetworkStatePayload): boolean => !s.available && (s.reason === 'awaiting-app' || s.reason === 'state-unconfirmed')

/**
 * Whether the device is where it was asked to be, whatever it says of its apps. **`state-unconfirmed` is not**: Android
 * answers it, with the position asked for or the one before, when the write or the read after it failed, so the device
 * can be in either. An `offline: false` of that kind taken as online ran the next flow on an offline device.
 */
const isAt = (s: NetworkStatePayload, to: NetworkPosition): boolean =>
  s.offline === (to === 'offline') && (s.available || s.reason !== 'state-unconfirmed')

/** Whether an answer shows the device online, so nothing is left to undo. */
export const isBackOnline = (s: NetworkStatePayload): boolean => isAt(s, 'online')

/** How long an app may take to say the switch reached it before it is taken that none is running: one already up answers
 *  within half a second. */
const NO_APP_MS = 2_000

/**
 * One switch asked for outside a flow (MCP's `set_network`), judged as `FlowNetwork` judges a step's. `why` with `done`
 * is what is still open: nothing launched through tapflow has taken the switch yet, and the next launch will.
 */
export async function switchNetwork(send: (offline: boolean) => Promise<NetworkStatePayload>, clock: EngineClock, to: NetworkPosition): Promise<{ done: boolean; why?: string }> {
  const began = clock.now()
  for (;;) {
    const state = await send(to === 'offline')
    if (isAt(state, to) && (state.available || to === 'online')) return { done: true }
    const noApp = isAt(state, to) && !state.available && state.reason === 'awaiting-app'
    if (!mayChange(state) || clock.now() + ASK_AGAIN_MS >= began + (noApp ? NO_APP_MS : SETTLES_MS)) return { done: noApp, why: why(state) }
    await clock.sleep(ASK_AGAIN_MS)
  }
}

/** Where an answer puts the device, or nothing when it cannot say (`state-unconfirmed`). */
export const positionOf = (s: NetworkStatePayload): NetworkPosition | undefined => (isAt(s, 'offline') ? 'offline' : isAt(s, 'online') ? 'online' : undefined)

/**
 * What one flow did to the device's network, and what it owes the device after (#1552). One per run.
 *
 * **Every judgement is here, not in the clients**: they send the switch and hand back the answer, so `flow run`,
 * `run_flow` and the dashboard cannot disagree on what "offline" means.
 */
export class FlowNetwork {
  /** The position the flow asked for last, sent or not answered; `undefined` while it asked for none. */
  private asked: NetworkPosition | undefined
  /** Whether the device confirmed `asked`. */
  private confirmed = false
  /** Whether the device may be off the network by this flow's doing. Not after answers that all say it stayed online or
   *  say nothing: an Android image with no airplane-mode command gives those, for every flow. */
  private mayBeOff = false
  /** Switches that may have reached the device. */
  private reached = 0
  /** `networkLost()` when the flow last went offline. */
  private lostBefore = 0

  constructor(
    private readonly driver: FlowDriver,
    private readonly clock: EngineClock,
    private readonly after: NetworkPosition,
  ) {}

  /**
   * `setNetwork`. `appStartsNext`: a `launchApp` comes before anything touches or reads the app, so an offline device is
   * enough here and whether the app itself took it is asked after that launch (`launched`). An iOS device whose app has
   * not started cannot say more than that.
   */
  async set(to: NetworkPosition, appStartsNext: boolean): Promise<void> {
    // Before `asked`: a host that cannot switch has nothing to put back.
    if (!this.driver.setNetwork) throw new EnvironmentStepError(CANNOT)
    if (to === 'online') this.assertHeld()
    const before = { asked: this.asked, confirmed: this.confirmed, mayBeOff: this.mayBeOff, lostBefore: this.lostBefore, reached: this.reached }
    if (to === 'offline') this.lostBefore = this.lost()
    this.asked = to
    if (to === 'online') this.mayBeOff = true
    this.confirmed = false
    const state = await this.settle(to, appStartsNext).catch((e: unknown) => {
      // Refused before it reached the device: what is owed is what was owed before it.
      if (e instanceof NetworkUnsupportedError && this.reached === before.reached) Object.assign(this, before)
      throw e
    })
    if (isAt(state, to) && (to === 'online' || state.available || appStartsNext && state.reason !== 'filter-unavailable')) {
      this.confirmed = true
      return
    }
    const message = `the device could not be taken ${to}: ${why(state)}`
    // The Mac's setup, not a fault of this device: it is good for every other flow.
    throw !state.available && state.reason === 'filter-unavailable' ? new DeviceLacksError(message) : new EnvironmentStepError(message)
  }

  /** The host brought the device online itself, before the run: `restore` then puts it back to `after` though no step
   *  switches anything. */
  foundOnline(): void {
    this.asked = 'online'
    this.confirmed = true
  }

  /** After a `launchApp`: an app started while offline has to take the switch too, or it is told it is online. */
  async launched(): Promise<void> {
    if (this.asked !== 'offline') return
    // Before the switch is sent again, which would clear it.
    this.assertHeld()
    const state = await this.settle('offline', false)
    if (state.offline === true && state.available) return
    throw new EnvironmentStepError(`the app was started offline, and ${why(state)}`)
  }

  /** Whether the device came back online while the flow had it offline: what the flow saw since then proves nothing. */
  brokeOffline(): boolean {
    return this.asked === 'offline' && this.lost() > this.lostBefore
  }

  /** Throws when `brokeOffline`. */
  assertHeld(): void {
    if (this.brokeOffline()) throw new EnvironmentStepError(LOST)
  }

  /**
   * Put the network back where the run found it, whatever became of the flow. A switch that was never answered may have
   * landed, so it is put back too. Nothing is sent by a flow that switched nothing, or that ended where it began.
   */
  async restore(): Promise<{ restored?: NetworkPosition; notRestored?: string }> {
    if (this.asked === undefined || (this.asked === this.after && this.confirmed && !this.brokeOffline())) return {}
    try {
      // Asked once all the same where nothing says it went off: a write can land and its adb drop.
      const state = this.mayBeOff || this.after === 'offline' ? await this.settle(this.after, true) : await this.send(this.after)
      if (!this.mayBeOff && this.after === 'online' && !isAt(state, 'online') && state.offline !== true) return {}
      return isAt(state, this.after) ? { restored: this.after } : { notRestored: why(state) }
    } catch (e) {
      return { notRestored: e instanceof Error ? e.message : String(e) }
    }
  }

  private async settle(to: NetworkPosition, positionIsEnough: boolean): Promise<NetworkStatePayload> {
    const until = this.clock.now() + SETTLES_MS
    for (;;) {
      const state = await this.send(to)
      if (isAt(state, to) && (state.available || to === 'online' || positionIsEnough)) return state
      if (!mayChange(state) || this.clock.now() + ASK_AGAIN_MS >= until) return state
      await this.clock.sleep(ASK_AGAIN_MS)
    }
  }

  private async send(to: NetworkPosition): Promise<NetworkStatePayload> {
    if (!this.driver.setNetwork) throw new EnvironmentStepError(CANNOT)
    const before = this.mayBeOff
    if (to === 'offline') this.mayBeOff = true // until answered: a switch that never is may have landed
    try {
      const state = await this.driver.setNetwork(to === 'offline')
      this.reached++
      if (to === 'offline') this.mayBeOff = before || state.offline === true
      return state
    } catch (e) {
      if (e instanceof NetworkUnsupportedError) this.mayBeOff = before
      else this.reached++
      throw e
    }
  }

  private lost(): number {
    return this.driver.networkLost?.() ?? 0
  }
}

const CANNOT = 'this host cannot switch the device\'s network'

/** Why a flow that was offline fails when the device came back online under it. */
export const LOST = 'the device came back online by itself while the flow had it offline, so what the app did may not be what it does offline'
