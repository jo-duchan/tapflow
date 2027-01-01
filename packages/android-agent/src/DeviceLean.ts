import { createLogger } from '@tapflowio/agent-core'
import type { AdbWrapper } from './AdbWrapper.js'
import { LEAN_MARKER_PATH, reconcileLean, type LeanDevice } from './LeanPackages.js'

const logger = createLogger('android-agent')

/**
 * Brings each booted device to Lean mode's setting. What that means for its packages is `LeanPackages`.
 *
 * **One per agent.** What a device was before Lean mode is a marker on the device, which outlives sessions and this
 * process, so nothing is remembered here.
 */
export class DeviceLean {
  /** `lean` is Lean mode's setting (`agent.lean`). */
  constructor(
    private readonly lean: boolean,
    private readonly adb: Pick<AdbWrapper, 'getSerial' | 'packageStates' | 'setPackageEnabled' | 'readDeviceFile' | 'writeDeviceFile' | 'removeDeviceFile'>,
  ) {}

  /** After a boot. Never rejects: a device that cannot be reconciled is logged and tried again at the next boot. */
  async reconcile(deviceId: string, isStale: () => boolean, launched: boolean): Promise<void> {
    const serial = this.adb.getSerial(deviceId)
    if (!serial) return
    const adb = this.adb
    // Every write rechecks the boot: a shutdown or a newer boot arriving mid-way stops it here, and
    // the next boot finishes the job from the marker.
    const live = () => { if (isStale()) throw new Error('the boot was superseded') }
    const device: LeanDevice = {
      packages: () => adb.packageStates(serial),
      setEnabled: async (pkg, enabled) => { live(); await adb.setPackageEnabled(serial, pkg, enabled) },
      readMarker: () => adb.readDeviceFile(serial, LEAN_MARKER_PATH),
      writeMarker: async (content) => { live(); await adb.writeDeviceFile(serial, LEAN_MARKER_PATH, content) },
      deleteMarker: async () => { live(); await adb.removeDeviceFile(serial, LEAN_MARKER_PATH) },
    }
    try {
      if (isStale()) return
      logger.info(await reconcileLean(device, { lean: this.lean, launched }))
    } catch (e) {
      logger.warn('Lean mode: not reconciled this boot, will try again at the next:', (e as Error).message)
    }
  }
}
