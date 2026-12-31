import type { AppLaunchReply, AppLaunchReplyBody, AppLaunchToAgent } from '@tapflowio/protocol'
import { appliedKeys, compactLaunchOptions, launchOptionsProblem } from '@tapflowio/protocol/launch'
import { createLogger } from '@tapflowio/agent-core'
import type { AppUnderTest } from './AppUnderTest.js'
import type { InAppReader } from './InAppReader.js'
import type { SessionAppLogs } from './SessionAppLogs.js'
import { launchFailureReason, type SimctlWrapper } from './SimctlWrapper.js'
import type { SimulatorNetwork } from './SimulatorNetwork.js'

const logger = createLogger('ios-agent')

export interface LaunchTarget {
  deviceId: string
  appLogs: Pick<SessionAppLogs, 'stopLaunchStream' | 'streamLaunch'>
}

export interface AppLauncherDeps {
  simctl: Pick<SimctlWrapper, 'launchApp'>
  network: Pick<SimulatorNetwork, 'target' | 'markLaunched'>
  app: Pick<AppUnderTest, 'markLaunched'>
  inApp: Pick<InAppReader, 'markLaunched'>
  send(reply: AppLaunchReply): void
  /** Names the app the observer answers for, before it can start. Best-effort: never rejects. */
  observeApp(deviceId: string, bundleId: string): Promise<void>
  /** Tries to put app accessibility as tapflow wants it, which a process keeps from its start. Bounded, and never
   *  rejects: past the wait, or when it fails, the app launches as things are. */
  accessibilityBeforeLaunch(deviceId: string): Promise<void>
  /** Whether the relay takes app logs, asked once the app is up. */
  relayTakesLogs(): boolean
}

/** Launching an app on a simulator (`app:launch`): what has to be in place before its process starts, and who has to know
 *  once it has. It keeps nothing between launches. */
export class AppLauncher {
  constructor(private readonly deps: AppLauncherDeps) {}

  launch(device: LaunchTarget | undefined, request: AppLaunchToAgent): void {
    const { sessionId, requestId } = request
    const { bundleId, arguments: args, env, restart } = request.payload
    // `...body` first: with the ids last, a body *variable* carrying one would override the real
    // correlator, because excess-property checking does not fire on variables. See `open-url`.
    const respond = (body: AppLaunchReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device) {
      respond({ type: 'app:launch-error', message: 'No booted device' })
      return
    }
    // Checked again here rather than trusted: the relay checks with the same function, but an agent is the last
    // door before a command line, and a relay of another version may check less.
    const problem = launchOptionsProblem({ arguments: args, env })
    if (problem) {
      respond({ type: 'app:launch-error', message: problem })
      return
    }
    const options = compactLaunchOptions({ arguments: args, env, restart })
    const { deviceId } = device
    const appLogGeneration = device.appLogs.stopLaunchStream()
    // The target is named BEFORE the launch, and the order is the whole point: dyld reads the
    // environment when the process starts, so naming it afterwards arms the next launch and leaves
    // this one unhooked while `available` would still say true.
    this.deps.network.target(deviceId, bundleId)
      .catch((e: unknown) => logger.warn('could not name the network target:', (e as Error).message))
      .then(() => this.deps.observeApp(deviceId, bundleId))
      .then(() => this.deps.accessibilityBeforeLaunch(deviceId))
      .then(() => this.deps.simctl.launchApp(deviceId, bundleId, options))
      .then((pid) => {
        // **After the launch, with the pid it returned.** The network control measures how long a
        // started process has gone without reporting its hooks; opening that window before
        // `simctl launch` had run put the launch itself inside the budget, and left it open when
        // the launch failed. An unchanged pid means no new process and a null one does not say, so neither
        // opens it.
        this.deps.network.markLaunched(deviceId, pid)
        // Track the foreground app so ui:tree:request can query it via XCUITest.
        this.deps.app.markLaunched(deviceId, bundleId)
        this.deps.inApp.markLaunched(deviceId, bundleId, pid)
        if (this.deps.relayTakesLogs()) device.appLogs.streamLaunch(appLogGeneration, bundleId, pid, requestId)
        // Audio: the whole-sim tap's poll picks up the launched app process within one interval;
        // no per-launch helper needed.
        respond(options ? { type: 'app:launch-done', applied: appliedKeys(options) } : { type: 'app:launch-done' })
      })
      .catch((e: unknown) => {
        // The toast gets the reason alone; the full simctl output stays in this log.
        console.warn('[tapflow] app:launch failed:', e)
        respond({ type: 'app:launch-error', message: launchFailureReason(e) })
      })
  }
}
