import type { AppInstallReply, AppInstallReplyBody, AppInstallToAgent } from '@tapflowio/protocol'
import type { AppDataClear } from './AppDataClear.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { BuildInstaller, BuildTarget } from './BuildInstaller.js'
import type { SessionAppLogs } from './SessionAppLogs.js'

export interface InstallTarget extends BuildTarget {
  appLogs: Pick<SessionAppLogs, 'stop' | 'resumeWatch'>
}

export interface AppInstallerDeps {
  builds: Pick<BuildInstaller, 'install'>
  dataClear: Pick<AppDataClear, 'lateClears'>
  app: Pick<AppUnderTest, 'markInstalled'>
  send(reply: AppInstallReply): void
}

/** Installing a build on a device (`app:install`), and what the rest of the agent has to know once the app is there. It
 *  keeps nothing between installs. */
export class AppInstaller {
  constructor(private readonly deps: AppInstallerDeps) {}

  /** `serial` is undefined while adb does not know the device. */
  install(device: InstallTarget | undefined, serial: string | undefined, request: AppInstallToAgent): void {
    const { sessionId, requestId, payload } = request
    const { filePath, bundleId, buildName } = payload
    // `...body` first: with the ids last, a body *variable* carrying one would override the real
    // correlator, because excess-property checking does not fire on variables. See `open-url`.
    const respond = (body: AppInstallReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device || !serial) {
      respond({ type: 'app:install-error', message: 'No booted device' })
      return
    }
    // **Judged on the name the relay reports, not on a path we may be about to invent.** A
    // downloaded build lands under a temp directory, so checking the local path would stop this
    // guard firing and send an iOS archive to `adb install`, which fails in the parser instead
    // of saying the one useful sentence.
    const declaredName = buildName ?? filePath
    if (declaredName.endsWith('.app.zip') || declaredName.endsWith('.app')) {
      respond({
        type: 'app:install-error',
        message: '.app.zip is an iOS simulator build — upload a .apk file for Android.',
      })
      return
    }
    // Reinstalled, the package can get another uid: the watch's stream is raised again after the install.
    device.appLogs.stop()
    // Not past a run reset's `pm clear` still running: it would land on the app installed here. A client that
    // joined without booting (MCP's `connect_device`) reaches this without the boot's own wait.
    this.deps.dataClear.lateClears(device.deviceId)
      .then(() => this.deps.builds.install(device, serial, payload))
      .then(() => {
        if (bundleId) this.deps.app.markInstalled(device.deviceId, bundleId)
        respond({ type: 'app:install-done' })
        device.appLogs.resumeWatch()
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        respond({ type: 'app:install-error', message })
        // Stopped for the install: an install that failed leaves the app it found, and the relay sends no new watch.
        device.appLogs.resumeWatch()
      })
  }
}
