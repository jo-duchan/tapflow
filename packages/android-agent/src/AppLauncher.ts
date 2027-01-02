import { createLogger } from '@tapflowio/agent-core'
import type { AppLaunchReply, AppLaunchReplyBody, AppLaunchToAgent, OpenUrlDone, OpenUrlError, OpenUrlReplyBody } from '@tapflowio/protocol'
import { appliedKeys, compactLaunchOptions, launchOptionsProblem } from '@tapflowio/protocol/launch'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AppDataClear } from './AppDataClear.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { SessionAppLogs } from './SessionAppLogs.js'

const logger = createLogger('android-agent')

/** A launch slower than this is logged with where it waited (Flow Capture waits 30 s for one). */
export const LAUNCH_SLOW_MS = 10_000

export interface LaunchTarget {
  deviceId: string
  appLogs: Pick<SessionAppLogs, 'stopLaunchStream' | 'streamLaunch'>
}

export interface AppLauncherDeps {
  adb: Pick<AdbWrapper, 'launchApp' | 'openUrl'>
  dataClear: Pick<AppDataClear, 'lateClears'>
  app: Pick<AppUnderTest, 'startLaunch'>
  /** Whether the relay takes app logs, asked once the app is up. */
  relayTakesLogs(): boolean
  send(reply: AppLaunchReply | OpenUrlDone | OpenUrlError): void
  now?: () => number
}

/** Launching an app on a device (`app:launch`), and who has to know once it is up. And opening a link (`open-url`), which
 *  can start one. It keeps nothing between launches. */
export class AppLauncher {
  private readonly now: () => number

  constructor(private readonly deps: AppLauncherDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  /** `serial` is undefined while adb does not know the device. */
  launch(device: LaunchTarget | undefined, serial: string | undefined, request: AppLaunchToAgent): void {
    const { sessionId, requestId } = request
    const { bundleId, arguments: args, env, restart, defaultsOnly } = request.payload
    // `...body` first: see `openUrl`.
    const respond = (body: AppLaunchReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device || !serial) {
      respond({ type: 'app:launch-error', message: 'No booted device' })
      return
    }
    // The relay checks with the same function; this is the last door before an `adb shell` line, and a relay of
    // another version may check less. See the iOS agent's `AppLauncher`.
    const problem = launchOptionsProblem({ arguments: args, env })
    if (problem) {
      respond({ type: 'app:launch-error', message: problem })
      return
    }
    const options = compactLaunchOptions({ arguments: args, env, restart })
    const launch = this.deps.app.startLaunch(device.deviceId, bundleId)
    // Flow Capture's Match saw a launch go unanswered for its 30 s in 4 of 28 replays on an emulator (2026-11-17),
    // with the app on screen and nothing in this log. Where it waits is logged once it is slow, so the next one says.
    const started = this.now()
    let phase = 'waiting for a late pm clear'
    const slow = setTimeout(() => logger.warn(`app:launch on ${serial} still running after ${LAUNCH_SLOW_MS / 1000}s: ${phase}`), LAUNCH_SLOW_MS)
    slow.unref?.()
    const appLogGeneration = device.appLogs.stopLaunchStream()
    // Same reason as an install: a launched app writes data a late `pm clear` would take.
    this.deps.dataClear.lateClears(device.deviceId)
      .then(async () => {
        phase = `launching (clears took ${this.now() - started}ms)`
        let logStartTime: string | undefined
        const applied = await this.deps.adb.launchApp(serial, bundleId, options, defaultsOnly === true, (deviceTime) => { logStartTime = deviceTime })
        return { applied, logStartTime }
      })
      // What was delivered, which for the relay's defaults can be less than what was sent, down to nothing.
      .then(({ applied, logStartTime }) => {
        // The app under test once it launched: a launch that failed leaves the one before, and one overtaken by a
        // later launch does not take it back (CodeRabbit on #1187).
        launch.launched()
        if (this.deps.relayTakesLogs()) {
          device.appLogs.streamLaunch(appLogGeneration, { serial, bundleId, launchId: requestId, startTime: logStartTime })
        }
        respond(options ? { type: 'app:launch-done', applied: appliedKeys(applied ?? {}) } : { type: 'app:launch-done' })
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        // The toast gets the reason alone; the full adb output (the cause) stays in this log.
        console.warn('[tapflow] app:launch failed:', e instanceof Error && e.cause !== undefined ? e.cause : e)
        respond({ type: 'app:launch-error', message })
      })
      .finally(() => {
        clearTimeout(slow)
        const took = this.now() - started
        if (took >= LAUNCH_SLOW_MS) logger.warn(`app:launch on ${serial} answered after ${took}ms (${phase})`)
      })
  }

  openUrl(device: Pick<LaunchTarget, 'deviceId'> | undefined, serial: string | undefined, { url, sessionId, requestId }: { url: string; sessionId: string; requestId: string }): void {
    // See the iOS agent's `AppLauncher.openUrl` for what this does and does not enforce. `...body` first is load-bearing:
    // with the ids last a body variable carrying a `requestId` overrides the real one, and excess
    // property checking does not fire on variables.
    const respond = (body: OpenUrlReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device || !serial) {
      respond({ type: 'open-url:error', message: 'No booted device' })
      return
    }
    // Same reason as an install: the URL can start the app.
    this.deps.dataClear.lateClears(device.deviceId)
      .then(() => this.deps.adb.openUrl(serial, url))
      .then(() => respond({ type: 'open-url:done' }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        respond({ type: 'open-url:error', message })
      })
  }
}
