import fs from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { downloadBuild } from '@tapflowio/agent-core'
import type { AppInstallToAgent } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { SessionBoots } from './SessionBoots.js'
import { BootSupersededError, installReclaimingStorage, type ReclaimDevice } from './StorageReclaim.js'

export interface BuildTarget {
  deviceId: string
  boots: Pick<SessionBoots, 'staleAfterRestart'>
}

export interface BuildInstallerDeps {
  adb: Pick<AdbWrapper, 'clearAppData' | 'installApp' | 'packageStates' | 'hasSystemUpdates' | 'uninstallSystemUpdates'>
  /** The relay a ticket is redeemed at, or null when the agent has none. Asked at each install. */
  relayUrl(): string | null
  /** Whether tapflow launched the emulator: only on those is space made for a build. */
  owns(deviceId: string): boolean
}

/** Puts a build on a device: fetches it from the relay when that is offered, and makes room for it. It keeps nothing
 *  between installs. */
export class BuildInstaller {
  constructor(private readonly deps: BuildInstallerDeps) {}

  /** The build a relay named. The data of the app it replaces is cleared once the build is here, when `bundleId` names it. */
  async install(device: BuildTarget, serial: string, build: AppInstallToAgent['payload']): Promise<void> {
    const { filePath, bundleId, buildTicket, buildName, buildBytes } = build
    const relayUrl = this.deps.relayUrl()
    // The relay's own path only opens where the relay's disk is. A ticket means it can hand
    // us the bytes instead; without one, this is a relay that predates downloading and the
    // old behaviour is all there is.
    if (!buildTicket || !relayUrl) {
      if (bundleId) await this.deps.adb.clearAppData(serial, bundleId).catch(() => {})
      await this.place(device, serial, filePath)
      return
    }
    // **This `finally` is new.** Android had no temp directory and so no cleanup; iOS has had
    // one all along. Without it every remote install would leave a copy of the build behind.
    const tmpDir = fs.mkdtempSync(path.join(tmpdir(), 'tapflow-install-'))
    try {
      const dest = path.join(tmpDir, path.basename(buildName ?? filePath))
      await downloadBuild({
        relayUrl,
        ticket: buildTicket,
        destPath: dest,
        expectedBytes: buildBytes ?? 0,
      })
      if (bundleId) await this.deps.adb.clearAppData(serial, bundleId).catch(() => {})
      await this.place(device, serial, dest)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  /**
   * `adb install`, reclaiming space and retrying when the device is full — see `StorageReclaim`.
   * Only on an emulator this agent launched, and each rollback rechecks the boot, so a shutdown or a
   * newer boot arriving mid-way stops it the way it stops Lean mode.
   */
  async place(device: BuildTarget, serial: string, apkPath: string): Promise<void> {
    const { adb } = this.deps
    const isStale = device.boots.staleAfterRestart()
    const room: ReclaimDevice = {
      installedPackages: async () => {
        const { enabled, disabled } = await adb.packageStates(serial)
        return new Set([...enabled, ...disabled])
      },
      hasUpdates: (pkg) => adb.hasSystemUpdates(serial, pkg),
      uninstallUpdates: async (pkg) => {
        if (isStale()) throw new BootSupersededError()
        await adb.uninstallSystemUpdates(serial, pkg)
      },
    }
    await installReclaimingStorage({
      install: () => adb.installApp(serial, apkPath),
      device: room,
      owned: this.deps.owns(device.deviceId),
    })
  }
}
