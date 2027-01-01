import type { Device } from '@tapflowio/agent-core'
import type { DeviceReport, FormFactor } from '@tapflowio/protocol'

export interface OfferedDevicesDeps {
  /** The `--device` filter: a name or an id. */
  filter?: string
  /** What an AVD's config says, by its name (`avdConfig`). */
  formFactorOf: (avdName: string) => FormFactor | undefined
  osVersionOf: (avdName: string) => string | undefined
}

/**
 * The devices this agent offers the relay, and what each AVD's config says of it.
 *
 * **One per agent.** What it read of a config is kept until the next connect.
 */
export class OfferedDevices {
  /** By AVD name. The re-read runs every 30 s and the config does not change under a running agent; a connect reads it
   *  again, which covers an AVD recreated in between. */
  private readonly avds = new Map<string, { formFactor?: FormFactor; osVersion?: string }>()

  constructor(private readonly deps: OfferedDevicesDeps) {}

  /**
   * What this agent offers the relay out of `allDevices`: the `--device` filter, and what each AVD's config says — its
   * form factor, and its version when the emulator is not running to say it (#1085). Shared by the register and the
   * periodic re-read, so the two cannot offer different lists.
   *
   * `refresh` reads every config again, which a connect does. A re-read reads only those of AVDs it has not seen.
   */
  offer(allDevices: Device[], refresh: boolean): DeviceReport[] {
    if (refresh) this.avds.clear()
    const { filter } = this.deps
    const devices = filter ? allDevices.filter((d) => d.name === filter || d.id === filter) : allDevices
    return devices.map((d) => {
      const avd = this.avdOf(d.name)
      return {
        id: d.id,
        name: d.name,
        platform: d.platform,
        status: d.status,
        // A running emulator's own answer wins over what its image was built as.
        osVersion: d.osVersion ?? avd.osVersion,
        formFactor: avd.formFactor,
      }
    })
  }

  private avdOf(name: string): { formFactor?: FormFactor; osVersion?: string } {
    let avd = this.avds.get(name)
    if (!avd) {
      avd = { formFactor: this.deps.formFactorOf(name), osVersion: this.deps.osVersionOf(name) }
      this.avds.set(name, avd)
    }
    return avd
  }
}
