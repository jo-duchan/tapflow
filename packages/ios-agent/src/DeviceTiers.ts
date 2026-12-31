import type { Device } from '@tapflowio/agent-core'
import { createLogger } from '@tapflowio/agent-core'
import { sameServiceTier } from '@tapflowio/agent-core/utils'
import type { ServiceTier } from '@tapflowio/protocol'
import type { LeanStore } from './LeanStore.js'
import { labelsFor } from './serviceTiers.js'

const logger = createLogger('ios-agent')

/** Lean mode needs an iOS runtime of 18.5 or later, where launchd honours the host-side overrides
 *  across reboots. tvOS, watchOS and visionOS devices come through the same list and are left alone. */
export function leanSupported(osVersion: string | undefined): boolean {
  const m = osVersion?.match(/^iOS (\d+)\.(\d+)/)
  if (!m) return false
  const [major, minor] = [Number(m[1]), Number(m[2])]
  return major > 18 || (major === 18 && minor >= 5)
}

/**
 * Which background services each simulator boots without: Lean mode's setting, or the tier a run asked for.
 *
 * **One per agent.** What a device is on is `LeanStore`'s marker on the host, which outlives sessions and this
 * process, so nothing is remembered here. The order against the device's boot and shutdown is the caller's: the
 * store is written only while the device is off.
 */
export class DeviceTiers {
  /** `lean` is Lean mode's setting (`agent.lean`). */
  constructor(
    private readonly lean: boolean,
    private readonly store: Pick<LeanStore, 'applied' | 'currentTier' | 'revert' | 'setTier'>,
  ) {}

  /** What the device boots with now, for the relay: the marker's tier, or `unsupported` on a runtime that cannot take one. */
  reported(device: Device): ServiceTier | 'unsupported' {
    return leanSupported(device.osVersion) ? this.store.currentTier(device.id) : 'unsupported'
  }

  /** Whether a running device is on another tier than the run asked for, which only a restart changes. */
  needsRestart(device: Device, requested: ServiceTier | undefined): boolean {
    return device.status === 'booted' && requested !== undefined && this.differs(device, requested)
  }

  /**
   * Called only when the device is known to be shut down: `launchd_sim` reads the store when it
   * starts, and a write while it runs is not known to survive. So a device that was already up when
   * asked for is booted as it is, and takes the default tier from its next boot through tapflow —
   * unless a run asked for a tier, which restarts it (`needsRestart`).
   *
   * **Every boot sets an exact tier**, the asked-for one or the default. Adding to whatever the last boot left
   * is how a device a run left slim reached a person still slim (L2 review R4-S1).
   *
   * **A failure here never stops the boot.** A tier is an optimisation and booting is the job.
   */
  prepare(device: Device, requested: ServiceTier | undefined): void {
    const tier = requested ?? this.defaultTier()
    try {
      if (!leanSupported(device.osVersion)) {
        if (tier.name !== 'stock') logger.info(`Service tier: ${tier.name} not applied to ${device.name} (${device.osVersion ?? 'unknown runtime'}) — iOS 18.5 or later only`)
        return
      }
      this.store.setTier(device.id, tier, labelsFor(tier))
    } catch (e) {
      logger.warn(`Service tier: could not set ${device.name} to ${tier.name}, booting it as it is:`, (e as Error).message)
    }
  }

  /** Says so when a device booted as it is, already running, is not on the default tier. */
  noteLeftRunning(device: Device): void {
    const tier = this.defaultTier()
    if (this.differs(device, tier)) logger.info(`Service tier: ${device.name} is already running, so ${tier.name} applies from its next boot`)
  }

  /** Put back what a tier disabled on a device that is now shut down. A no-op for devices none was applied to. */
  revert(deviceId: string): void {
    try {
      this.store.revert(deviceId)
    } catch (e) {
      logger.warn(`Lean mode: could not restore ${deviceId}:`, (e as Error).message)
    }
  }

  /**
   * A device left lean by a run that ended without shutting it down — a crash, a lost relay, a
   * tester quitting the simulator — is put back here if it is off, whatever `lean` says now: if Lean
   * mode is on, the next boot through tapflow applies it again. One still running is left alone,
   * and a udid that no longer exists (the host directory outlives `simctl delete`) is not ours to count.
   */
  revertLeftover(devices: Device[]): void {
    let marked: string[]
    try { marked = this.store.applied() } catch { return }
    if (marked.length === 0) return
    const off = new Set(devices.filter((d) => d.status === 'shutdown').map((d) => d.id))
    for (const udid of marked) if (off.has(udid)) this.revert(udid)
  }

  /** The tier a boot gets when it does not ask for one: Lean mode's setting. A person's boot is always this. */
  private defaultTier(): ServiceTier {
    return { name: this.lean ? 'lean' : 'stock', keep: [] }
  }

  private differs(device: Device, tier: ServiceTier): boolean {
    return leanSupported(device.osVersion) && !sameServiceTier(this.store.currentTier(device.id), tier)
  }
}
