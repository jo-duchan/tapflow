import { createLogger, PlatformError, type createKeyedSerialQueue } from '@tapflowio/agent-core'
import { resetApps, runResetSteps, RUN_RESET_BUDGET_MS, type RunResetStep } from '@tapflowio/agent-core/utils'
import type { DeviceRunResetReplyBody, NetworkState, RunResetReport, RunResetRequest } from '@tapflowio/protocol'
import type { CaptureRunners } from './CaptureRunners.js'
import type { DeviceClipboard } from './DeviceClipboard.js'
import type { DeviceRotation } from './DeviceRotation.js'
import type { KeyboardDevice } from './InputChannel.js'
import type { SessionBoots } from './SessionBoots.js'
import { firstLine, type SimctlWrapper } from './SimctlWrapper.js'
import type { SimulatorNetwork } from './SimulatorNetwork.js'

const logger = createLogger('ios-agent')

/** The run reset's pasteboard step, the wait for the clipboard queue included; one step's bound like the others. */
const RUN_RESET_PASTEBOARD_TIMEOUT_MS = 10_000

export interface RunResetDeps {
  simctl: Pick<SimctlWrapper, 'waitForBootStatus' | 'uninstallAppForReset' | 'clearAppDataIfInstalled' | 'reinstallAppInPlace' | 'resetKeychain'
    | 'resetPrivacy' | 'clearLocation' | 'setPasteboard' | 'resetKeyboardLanguage'>
  network: Pick<SimulatorNetwork, 'state' | 'setOffline'>
  clipboard: Pick<DeviceClipboard<KeyboardDevice>, 'exclusive'>
  captures: Pick<CaptureRunners, 'freshRunner'>
  rotation: Pick<DeviceRotation, 'standUpHeld'>
  /** The session's state object, compared to tell whether it was replaced. */
  session(sessionId: string): { boots: Pick<SessionBoots, 'booting' | 'staleAfterRestart'> } | undefined
  /** The session's device when it is up, asked of simctl when the agent does not know. */
  deviceFor(sessionId: string): Promise<string | undefined>
  /** The queue a replay's keyboard goes through too, one at a time per device. */
  replayPrep: ReturnType<typeof createKeyedSerialQueue>
  /** How long a tree runner left from a capture is waited for. */
  runnerWaitMs: number
  send(message: NetworkState): void
}

/** Putting a device back to where a run starts from, at a run's boot and on a device a session holds. It keeps nothing
 *  between resets. */
export class RunReset {
  constructor(private readonly deps: RunResetDeps) {}

  /**
   * `device:run-reset` (#1139): `reset` on the device the session holds. Stale is the boot's own test — a shutdown or
   * a newer boot since it began, or the session's device state was replaced — and a stale reset is an error, never a
   * `-done` with what happened to run before it: the dialog would take a partial report for a reset device.
   */
  async resetHeld(sessionId: string, apps: string[]): Promise<DeviceRunResetReplyBody> {
    const state = this.deps.session(sessionId)
    const deviceId = state ? await this.deps.deviceFor(sessionId) : undefined
    if (!state || deviceId === undefined) return { type: 'device:run-reset-error', message: 'No booted device' }
    // A boot of its own runs its own reset and install; one held reset racing them could remove the app it installs.
    if (state.boots.booting) return { type: 'device:run-reset-error', message: 'The device is still booting' }
    const restarted = state.boots.staleAfterRestart()
    const isStale = () => restarted() || this.deps.session(sessionId) !== state
    // Inside the replay queue, not before it: a keyboard set for a later replay must not get ahead of this reset.
    return this.deps.replayPrep(deviceId, async (): Promise<DeviceRunResetReplyBody> => {
      if (!(await this.deps.captures.freshRunner(deviceId, isStale, this.deps.runnerWaitMs))) {
        return { type: 'device:run-reset-error', message: 'The device was shut down or restarted during the reset' }
      }
      try {
        const report = await this.reset(deviceId, { uninstall: [], clear: [] }, isStale, { sessionId, reinstall: apps })
        if (isStale()) return { type: 'device:run-reset-error', message: 'The device was shut down or restarted during the reset' }
        return { type: 'device:run-reset-done', report }
      } catch (e) {
        return { type: 'device:run-reset-error', message: firstLine(e) }
      }
    })
  }

  /**
   * What `flow run` asks reset before a run, carried out on a booted device. Only the agent's report says it happened.
   * It waits for the system services first: `Booted` shows before tccd and securityd serve, and not only on a boot this
   * agent started — a device someone else just booted reads `booted` too. On a settled device the wait returns at once.
   * The wait does not watch `isStale`; a shutdown meanwhile holds this boot's abandonment until its deadline.
   *
   * `held`: the same reset on a device a session already holds (`device:run-reset`, #1139), where the boot's own steps
   * have not just run. Its apps are reinstalled in place, since no build install follows to drop what clearing leaves,
   * and it puts the network back online and the device upright, which every boot and a run's boot do outside this.
   */
  async reset(
    deviceId: string, request: RunResetRequest, isStale: () => boolean, held?: { sessionId: string; reinstall: string[] },
  ): Promise<RunResetReport> {
    // One budget for the wait and the steps: a device whose services never come up spends it waiting, and the steps
    // that would have failed against it are reported failed instead of each running out its own timeout.
    const deadline = Date.now() + RUN_RESET_BUDGET_MS
    const stop = () => isStale() || Date.now() >= deadline
    await this.deps.simctl.waitForBootStatus(deviceId).catch((e: unknown) => logger.warn(`run reset: boot status unknown: ${firstLine(e)}`))
    const steps: RunResetStep[] = []
    if (request.uninstall.length > 0) {
      steps.push({ item: 'app-uninstall', run: () => resetApps(request.uninstall, (id) => this.deps.simctl.uninstallAppForReset(deviceId, id), stop) })
    }
    if (request.clear.length > 0) {
      steps.push({ item: 'app-files', run: () => resetApps(request.clear, (id) => this.deps.simctl.clearAppDataIfInstalled(deviceId, id), stop) })
    }
    if (held && held.reinstall.length > 0) {
      steps.push({ item: 'app-reinstall', run: () => resetApps(held.reinstall, (id) => this.deps.simctl.reinstallAppInPlace(deviceId, id), stop) })
    }
    steps.push(
      { item: 'keychain', run: () => this.deps.simctl.resetKeychain(deviceId) },
      { item: 'privacy-services', run: () => this.deps.simctl.resetPrivacy(deviceId) },
      // Through the clipboard queue: a clipboard read in flight parks a sentinel on this pasteboard.
      { item: 'pasteboard', run: () => this.clearPasteboard(deviceId, stop) },
      { item: 'location', run: () => this.deps.simctl.clearLocation(deviceId) },
    )
    if (held) {
      steps.push(
        {
          item: 'network',
          run: async () => {
            // Only a device taken offline is touched: going online runs the filter's host, which a Mac without it
            // answers `filter-unavailable`, and an online device has nothing to undo. Told to the session unasked,
            // as a boot's re-arm is: the viewer's toggle shows offline until it hears.
            if (!this.deps.network.state(deviceId).offline) return
            const payload = await this.deps.network.setOffline(deviceId, false)
            this.deps.send({ type: 'network:state', sessionId: held.sessionId, payload })
            if (payload.offline) throw new PlatformError(`the device stayed offline${'reason' in payload ? `: ${payload.reason}` : ''}`)
          },
        },
        { item: 'orientation', run: () => this.deps.rotation.standUpHeld(deviceId, isStale) },
      )
    }
    const report = await runResetSteps(steps, isStale, (item, e) => logger.warn(`run reset: ${item} failed: ${firstLine(e)}`), deadline)
    // The keyboard in its first language, so a run types where Flow Capture's replay does (#1135). Before the ready, since
    // an app launched first keeps the language it started with (measured). Not a reported item: the request does not
    // name it, and a run's text goes in by paste, which no language changes.
    // Bounded by what is left of the reset's budget, as the steps above are: a hung `defaults` would hold the ready.
    if (!stop()) {
      await this.deps.simctl.resetKeyboardLanguage(deviceId, Math.max(1, deadline - Date.now()))
        .catch((e: unknown) => logger.warn(`run reset: keyboard failed: ${firstLine(e)}`))
    }
    return report
  }

  /**
   * The pasteboard step of a run reset. The queue can be held by a clipboard operation already running, so the wait for
   * it is bounded too; a clear that reaches the front after the step gave up does nothing, because by then the run may
   * have put something of its own there.
   */
  private clearPasteboard(deviceId: string, stop: () => boolean): Promise<void> {
    let abandoned = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const queued = this.deps.clipboard.exclusive(deviceId, async () => {
      if (abandoned || stop()) throw new PlatformError('the clipboard was busy for the whole reset')
      // Its tries while the pasteboard service starts stop too, once the step has given up.
      await this.deps.simctl.setPasteboard(deviceId, '', () => !abandoned && !stop())
    })
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { abandoned = true; reject(new PlatformError('pasteboard clear timed out')) }, RUN_RESET_PASTEBOARD_TIMEOUT_MS)
    })
    queued.catch(() => {})
    return Promise.race([queued, late]).finally(() => clearTimeout(timer))
  }
}
