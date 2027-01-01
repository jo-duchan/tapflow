import { createLogger } from '@tapflowio/agent-core'
import { resetApps, runResetSteps, RUN_RESET_BUDGET_MS, type RunResetStep } from '@tapflowio/agent-core/utils'
import type { DeviceRunResetReplyBody, RunResetReport, RunResetRequest } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AppDataClear } from './AppDataClear.js'
import type { DeviceClipboard } from './DeviceClipboard.js'
import type { DeviceRotation, RotatedDevice } from './DeviceRotation.js'
import type { NetworkRequests } from './NetworkRequests.js'
import type { SessionBoots } from './SessionBoots.js'

const logger = createLogger('android-agent')

/** One `pm clear` or clipboard write of a run reset. */
export const RUN_RESET_CMD_TIMEOUT_MS = 10_000

export interface ResetTarget extends RotatedDevice {
  boots: Pick<SessionBoots, 'staleAfterRestart'>
}

export interface RunResetDeps {
  adb: Pick<AdbWrapper, 'getSerial'>
  dataClear: Pick<AppDataClear, 'clearForRun' | 'lateClears'>
  clipboard: Pick<DeviceClipboard, 'clearForRun'>
  network: Pick<NetworkRequests, 'resetForRun'>
  rotation: Pick<DeviceRotation, 'standUpHeld'>
  /** The session's state object, compared to tell whether it was replaced. */
  session(sessionId: string): ResetTarget | undefined
  /** Each command's bound: `RUN_RESET_CMD_TIMEOUT_MS`, or a test's own. */
  cmdTimeoutMs: number
}

/** Putting a device back to where a run starts from, at a run's boot and on a device a session holds. It keeps nothing
 *  between resets. */
export class RunReset {
  constructor(private readonly deps: RunResetDeps) {}

  /**
   * What `flow run` asks reset before a run. `pm clear` takes the app's files, its runtime permissions and its process
   * together, and an install after it keeps the now-empty data — so both lists get it. The keychain, privacy and
   * location items have no Android counterpart here and are never reported.
   *
   * `held`: the same reset on a device a session already holds (`device:run-reset`, #1139). It also takes the device off
   * airplane mode and turns an emulator's body upright, which every boot and a run's boot do outside this.
   */
  async reset(
    state: ResetTarget, request: RunResetRequest, isStale: () => boolean, held?: { sessionId: string },
  ): Promise<RunResetReport> {
    const deadline = Date.now() + RUN_RESET_BUDGET_MS
    const stop = () => isStale() || Date.now() >= deadline
    const serial = this.deps.adb.getSerial(state.deviceId)
    const apps = [...new Set([...request.uninstall, ...request.clear])]
    const steps: RunResetStep[] = []
    const ms = this.deps.cmdTimeoutMs
    if (apps.length > 0 && serial) {
      const clear = (bundleId: string) => this.deps.dataClear.clearForRun({ deviceId: state.deviceId, serial, bundleId })
      steps.push({ item: 'app-data', run: () => resetApps(apps, clear, stop) })
    }
    const client = state.backend.grpcClient
    if (client) steps.push({ item: 'pasteboard', run: () => this.deps.clipboard.clearForRun(state.deviceId, client, ms, stop) })
    if (held && serial) {
      steps.push({ item: 'network', run: () => this.deps.network.resetForRun(state.deviceId, held.sessionId) })
      // An emulator's body, as a run's boot stands it up (`DeviceRotation`); a device with no body to turn has no item.
      if (client) steps.push({ item: 'orientation', run: () => this.deps.rotation.standUpHeld(state, serial, stop) })
    }
    return runResetSteps(steps, isStale, (item, e) => logger.warn(`run reset: ${item} failed: ${(e as Error).message}`), deadline)
  }

  /**
   * `device:run-reset` (#1139): `reset` on the device the session holds, its apps `pm clear`ed as a run's are. Stale
   * is the boot's own test, and a stale reset is an error rather than a `-done` with what ran before it. A `pm clear`
   * that outran its step is waited for before the answer, as a boot waits before its ready: the replay launches the app
   * next, and a clear landing after the launch would wipe what the replay does.
   */
  async resetHeld(sessionId: string, apps: string[]): Promise<DeviceRunResetReplyBody> {
    const state = this.deps.session(sessionId)
    if (!state || !this.deps.adb.getSerial(state.deviceId)) return { type: 'device:run-reset-error', message: 'No booted device' }
    const restarted = state.boots.staleAfterRestart()
    const isStale = () => restarted() || this.deps.session(sessionId) !== state
    try {
      const report = await this.reset(state, { uninstall: [], clear: apps }, isStale, { sessionId })
      await this.deps.dataClear.lateClears(state.deviceId)
      if (isStale()) return { type: 'device:run-reset-error', message: 'The device was shut down or restarted during the reset' }
      return { type: 'device:run-reset-done', report }
    } catch (e) {
      return { type: 'device:run-reset-error', message: (e as Error).message }
    }
  }
}
