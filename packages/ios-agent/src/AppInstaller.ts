import type { AppInstallReply, AppInstallReplyBody, AppInstallToAgent } from '@tapflowio/protocol'
import type { AppUnderTest } from './AppUnderTest.js'
import type { CaptureRunners } from './CaptureRunners.js'
import type { InAppReader } from './InAppReader.js'
import type { SessionAppLogs } from './SessionAppLogs.js'

export interface InstallTarget {
  deviceId: string
  appLogs: Pick<SessionAppLogs, 'stopLaunchStream' | 'refreshWatch'>
}

export interface AppInstallerDeps<D extends InstallTarget> {
  captures: Pick<CaptureRunners, 'reinstallWaits' | 'freshRunner'>
  app: Pick<AppUnderTest, 'markInstalled'>
  inApp: Pick<InAppReader, 'markInstalled'>
  /** The most an install waits for a tree runner to be replaced. */
  runnerWaitMs: number
  send(reply: AppInstallReply): void
  /** Puts the build on the device, uninstalling the app it replaces first when `bundleId` names it. */
  installBuild(deviceId: string, build: AppInstallToAgent['payload']): Promise<void>
  /** Names the app the observer answers for, before it can start. */
  observeApp(deviceId: string, bundleId: string): Promise<void>
  /** A check to ask later: whether `device` was shut down, quit or booted again, or lost its relay, since this call. */
  staleFor(device: D): () => boolean
}

/**
 * Installing a build on a simulator (`app:install`), and what the rest of the agent has to know once the app is there.
 *
 * **It holds the installs in flight, by device, and keeps them across a relay reconnect:** an install already placing its
 * build goes on without the session that asked for it, and that app still cannot be in front. One still waiting for a tree
 * runner is refused instead, since losing the relay ends its session.
 */
export class AppInstaller<D extends InstallTarget> {
  // Apps being installed, by device, with how many installs of each are in flight: such an app cannot be in front,
  // which a read with no app named yet then says.
  private readonly installing = new Map<string, Map<string, number>>()

  constructor(private readonly deps: AppInstallerDeps<D>) {}

  /** Whether an install that names its app is in flight on the device. */
  isInstalling(deviceId: string): boolean {
    return this.installing.has(deviceId)
  }

  install(device: D | undefined, request: AppInstallToAgent): void {
    const { sessionId, requestId, payload } = request
    const { bundleId } = payload
    // `...body` first: with the ids last, a body *variable* carrying one would override the real
    // correlator, because excess-property checking does not fire on variables. See `open-url`.
    const respond = (body: AppInstallReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device) {
      respond({ type: 'app:install-error', message: 'No booted device' })
      return
    }
    const { deviceId } = device
    device.appLogs.stopLaunchStream()
    const done = bundleId ? this.begin(deviceId, bundleId) : () => {}
    const install = () => this.deps.installBuild(deviceId, payload)
    ;(this.deps.captures.reinstallWaits(deviceId)
      ? this.deps.captures.freshRunner(deviceId, this.deps.staleFor(device), this.deps.runnerWaitMs).then((fresh) => {
        if (!fresh) throw new Error('The device was shut down or booted again while the install waited')
        return install()
      })
      : install())
      .finally(done)
      .then(async () => {
        // A person may open the app from its home-screen icon rather than with Launch (measured, flow-runner
        // AGENTS.md): without this, every tree and field read on it would answer that no app was launched.
        if (bundleId) {
          this.deps.app.markInstalled(deviceId, bundleId)
          this.deps.inApp.markInstalled(deviceId)
          // Named for the observer now, not at Launch, for the same reason: an app opened from its icon is observed
          // only if it was named before it started.
          await this.deps.observeApp(deviceId, bundleId)
        }
        respond({ type: 'app:install-done' })
        device.appLogs.refreshWatch()
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        respond({ type: 'app:install-error', message })
      })
  }

  /** Counts one more install of the app in flight, and returns what ends it. */
  private begin(deviceId: string, bundleId: string): () => void {
    const here = this.installing.get(deviceId) ?? new Map<string, number>()
    here.set(bundleId, (here.get(bundleId) ?? 0) + 1)
    this.installing.set(deviceId, here)
    return () => {
      const left = (here.get(bundleId) ?? 1) - 1
      if (left > 0) here.set(bundleId, left)
      else here.delete(bundleId)
      if (here.size === 0 && this.installing.get(deviceId) === here) this.installing.delete(deviceId)
    }
  }
}
