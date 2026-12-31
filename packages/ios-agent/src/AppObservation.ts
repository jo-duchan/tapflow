import { createLogger, type Device } from '@tapflowio/agent-core'
import type { AppAccessibility } from './AppAccessibility.js'
import type { AppObserver } from './AppObserver.js'
import type { CaptureRunners } from './CaptureRunners.js'
import type { SimctlWrapper } from './SimctlWrapper.js'
import type { TouchRecorder } from './TouchRecorder.js'

const logger = createLogger('ios-agent')

export interface AppObservationDeps {
  simctl: Pick<SimctlWrapper, 'setSimulatorEnv'>
  appAccessibility: Pick<AppAccessibility, 'boot' | 'forget' | 'markedDevices' | 'restore' | 'want'>
  appObserver: Pick<AppObserver, 'stopTouches'>
  touches: Pick<TouchRecorder, 'watch'>
  captures: Pick<CaptureRunners, 'change'>
}

/** What a boot observes the device for. */
export interface BootObservation {
  /** A person Flow Capture records, or an MCP client that armed the device. */
  observed: boolean
  /** The relay keeps the app's touch reports. */
  touchObservations: boolean
  /** An automation client, whose in-app UI tree needs app accessibility (#1505). */
  automation: boolean
}

/**
 * Turning record-time observation on and off for a device, and naming the app that is observed.
 *
 * **One per agent, and it keeps nothing.** What is on now is held by what it turns on: `AppAccessibility`,
 * `TouchRecorder` and `CaptureRunners`.
 */
export class AppObservation {
  constructor(private readonly deps: AppObservationDeps) {}

  /** A boot decides afresh, before any app launches. `false` when `isStale` turned true midway. */
  boot(deviceId: string, observation: BootObservation, isStale: () => boolean): Promise<boolean> {
    return this.apply(deviceId, observation, isStale, false)
  }

  /**
   * On or off with no boot (`capture:observe`, MCP Flow Capture, L6a), on a device that may be running already: the app
   * reports touches from the moment its flag is written, and only the names of its elements wait for a new process (app
   * accessibility is read at launch).
   */
  arm(deviceId: string, on: boolean, isStale: () => boolean): void {
    this.deps.captures.change(deviceId, on, isStale, () =>
      this.apply(deviceId, { observed: on, touchObservations: true, automation: false }, isStale, true))
  }

  /**
   * Name the app the observer answers for (`TAPFLOW_OBSERVE_BUNDLE`), before it can start: dyld reads the environment
   * at process start. Its own variable, not the network target's, which also opens that control's verdict window
   * (`SimulatorNetwork.target`) and would unsettle the network state of an app already running. Best-effort: an app
   * not named is not observed, and its reads come back unknown.
   */
  async nameApp(deviceId: string, bundleId: string): Promise<void> {
    await this.deps.simctl.setSimulatorEnv(deviceId, 'TAPFLOW_OBSERVE_BUNDLE', bundleId).catch((e: unknown) => {
      logger.warn('could not name the app to observe:', (e as Error).message)
    })
  }

  /**
   * Touch reports and app accessibility a recorded boot left on, for a device running now: the agent that turned them on
   * died before its shutdown or the next boot. A shut-down device keeps its marker until it next boots.
   */
  restoreLeftovers(devices: Device[]): void {
    const running = new Set(devices.filter((d) => d.status === 'booted').map((d) => d.id))
    // Touch reports an agent that died left on: the app would keep writing them with nobody to sweep them.
    for (const udid of running) void this.deps.appObserver.stopTouches(udid).catch(() => {})
    for (const udid of this.deps.appAccessibility.markedDevices()) {
      if (!running.has(udid)) continue
      // What a boot before the reconnect wanted goes with it; the next boot or arm decides again.
      this.deps.appAccessibility.forget(udid)
      void this.deps.appAccessibility.restore(udid).catch((e: unknown) => {
        logger.warn(`could not restore app accessibility left on ${udid}:`, (e as Error).message)
      })
    }
  }

  /**
   * Record-time observation on or off for a device: app accessibility, the touch watch and its landings, and the app
   * observer's touch reports. `false` when `isStale` turned true midway (a newer boot, a shutdown); touch reports turned
   * on by then are off again unless a newer watch has the device, and app accessibility stays as written, for the
   * shutdown, the next boot or the next connect to put back. `keepWatch` is an arm's.
   */
  private async apply(
    deviceId: string, { observed, touchObservations, automation }: BootObservation, isStale: () => boolean, keepWatch: boolean,
  ): Promise<boolean> {
    // A request queued behind a newer boot sets nothing: that boot has set the device, and a late `on` would leave app
    // accessibility on with no restore to come, a late `off` turn off what the boot turned on (CodeRabbit, #1243).
    if (isStale()) return false
    // Best-effort: without it a touch is recorded as before, unnamed.
    // A boot decides for itself (on for a person recorded and for an automation client, whose in-app UI tree needs it,
    // #1505); an MCP arm adds or drops only its own reason, so disarming leaves what the boot turned on.
    const accessible = keepWatch ? observed : observed || automation
    await (keepWatch ? this.deps.appAccessibility.want(deviceId, 'observe', observed) : this.deps.appAccessibility.boot(deviceId, accessible)).catch((e: unknown) => {
      logger.warn(`could not ${accessible ? 'turn on' : 'restore'} app accessibility:`, (e as Error).message)
    })
    // The write above can take seconds (`defaults`, up to 5 s): a shutdown or disconnect in it already stopped the
    // reports, and this must not turn them back on with nobody left to read them (CodeRabbit, #1166).
    if (isStale()) return false
    // What each touch hits, reported by the app while observed — only to a relay that keeps it.
    return this.deps.touches.watch(deviceId, observed && touchObservations, isStale, keepWatch)
  }
}
