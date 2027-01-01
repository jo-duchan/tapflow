/** One launch's claim to name the app under test: taken when the launch begins, given back when the app is up. */
export interface LaunchAttempt {
  /** The app is up. Ignored when a later launch on the device began since. A launch that failed never says it. */
  launched(): void
}

/**
 * The app under test on each device: the one last installed or launched here, and the only one of which `TouchWatch`
 * reports what a touch hit.
 *
 * **It outlives a relay reconnect and a shutdown**: a person may open the app from its icon, with no launch here to name
 * it again.
 */
export class AppUnderTest {
  private readonly packages = new Map<string, string>()
  /** The latest launch begun per device. Only compared, never reset. */
  private readonly launches = new Map<string, number>()

  /** The app's package, or undefined when none was installed or launched here yet. */
  current(deviceId: string): string | undefined {
    return this.packages.get(deviceId)
  }

  markInstalled(deviceId: string, bundleId: string): void {
    this.packages.set(deviceId, bundleId)
  }

  /** Until the launch says it is up, the app before stays the one under test. */
  startLaunch(deviceId: string, bundleId: string): LaunchAttempt {
    const launch = (this.launches.get(deviceId) ?? 0) + 1
    this.launches.set(deviceId, launch)
    return {
      launched: () => {
        if (this.launches.get(deviceId) === launch) this.packages.set(deviceId, bundleId)
      },
    }
  }
}
