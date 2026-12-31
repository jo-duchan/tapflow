import type { Device } from '@tapflowio/agent-core'
import { createLogger } from '@tapflowio/agent-core'
import type { DeviceReport, FormFactor } from '@tapflowio/protocol'
import type { DeviceTiers } from './DeviceTiers.js'
import type { GuestHelperNative } from './GuestHelper.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')

export interface OfferedDevicesDeps {
  /** The `--device` filter: a name or an id. */
  filter?: string
  simctl: Pick<SimctlWrapper, 'formFactorsByType' | 'integratedPanelCounts'>
  /** What drives a multi-panel device, and why it cannot on this Mac. */
  guest: Pick<GuestHelperNative, 'unavailableReason'>
  tiers: Pick<DeviceTiers, 'reported'>
}

/**
 * The devices this agent offers the relay, and what it learned of each while building that list: its type, and whether
 * it has more than one panel.
 *
 * **One per agent, kept across a relay reconnect.** A lookup that fails on a reconnect leaves the last answer standing.
 */
export class OfferedDevices {
  // **A multi-panel device (iPhone Duo) is known per device id, from the connect, not from a boot.** A
  // reconnect re-seeds sessions with no `device:boot`, and `SessionInput.ensure` then builds the channel with
  // nothing else to go on — so the answer must already be here, or an agent restart would hand the Duo an
  // Indigo channel that answers success and lands nowhere.
  private multiPanel = new Set<string>()
  // Each device's type, from the connect: re-sending a panel's frame after a fold has no boot to read it from.
  private typeIds = new Map<string, string>()
  /** The last device-type lookup that answered. A udid's type never changes, so on a reconnect whose
   *  lookup fails this is still right — and the relay overwrites device fields on every register, so
   *  falling back to nothing would blank a form factor it already had until the next reconnect. */
  private formFactors = new Map<string, FormFactor>()
  /** Device types the form-factor lookup has answered for, whether or not it gave them one. A watchOS or tvOS
   *  simulator's type never gets a form factor, so asking by "has no answer" asked `simctl list devicetypes` again on
   *  every re-read, every 30 s, for as long as one was on the Mac. */
  private formFactorsAsked = new Set<string>()
  /** Device type → integrated panels, from every lookup that answered. See `offer` for why it only grows. */
  private readonly panelCounts = new Map<string, number>()
  /** Multi-panel devices already reported as not offered, so a re-read does not say it again every 30 s. */
  private readonly unofferedSaid = new Set<string>()

  constructor(private readonly deps: OfferedDevicesDeps) {}

  /** Whether the device has more than one integrated panel. `false` too for one not listed since the last connect, or
   *  whose panels no lookup has read. */
  isMultiPanel(deviceId: string): boolean {
    return this.multiPanel.has(deviceId)
  }

  typeOf(deviceId: string): string | undefined {
    return this.typeIds.get(deviceId)
  }

  /**
   * What this agent offers the relay out of `allDevices`: the `--device` filter, each device's form factor, and
   * multi-panel devices left out where this Mac cannot drive them. Shared by the register and the periodic re-read
   * (#1085), so the two cannot offer different lists.
   *
   * `refresh` re-reads every device type and panel count, which a connect does. A re-read asks only about types it has
   * not seen, and only ever adds to what it knows: a type's panels do not change, and `integratedPanelCounts` reads a
   * plist it cannot open as one panel, so asking again could drop a Duo that is in use onto the Indigo path, where
   * input answers success and lands nowhere.
   */
  async offer(allDevices: Device[], refresh: boolean): Promise<DeviceReport[]> {
    const devices = this.deps.filter
      ? allDevices.filter((d) => d.name === this.deps.filter || d.id === this.deps.filter)
      : allDevices
    // An answer the lookup cannot give costs the field, not the register: a viewer draws a device with
    // no form factor as a phone, which is what it did before there was one. A reconnect falls back to
    // the last answer rather than to none (see `formFactors`).
    if (refresh || allDevices.some((d) => d.typeId && !this.formFactorsAsked.has(d.typeId))) {
      await this.deps.simctl.formFactorsByType().then(
        (map) => {
          this.formFactors = map
          this.formFactorsAsked = new Set([...map.keys(), ...allDevices.flatMap((d) => (d.typeId ? [d.typeId] : []))])
        },
        (e: unknown) => {
          logger.warn(`device types unavailable, registering with the last known form factors: ${e instanceof Error ? e.message : String(e)}`)
        },
      )
    }
    // Whether each device has more than one integrated panel. A failed lookup keeps the last answer, like the
    // form factors above; with no answer at all every device stays on the Indigo path, which is how a
    // multi-panel device behaved before this existed. Wrapped so a simctl without the method cannot throw here.
    const types = [...new Set(allDevices.flatMap((d) => (d.typeId ? [d.typeId] : [])))]
    const ask = refresh ? types : types.filter((t) => !this.panelCounts.has(t))
    if (ask.length > 0) {
      await Promise.resolve()
        .then(() => this.deps.simctl.integratedPanelCounts(ask))
        .then(
          (counts) => { for (const [type, n] of counts) this.panelCounts.set(type, n) },
          (e: unknown) => logger.warn(`could not read the devices' panels, keeping the last answer: ${e instanceof Error ? e.message : String(e)}`),
        )
    }
    const multiPanel = allDevices.filter((d) => d.typeId && (this.panelCounts.get(d.typeId) ?? 1) > 1).map((d) => d.id)
    const typeIds = allDevices.flatMap((d) => (d.typeId ? [[d.id, d.typeId] as const] : []))
    if (refresh) {
      this.multiPanel = new Set(multiPanel)
      this.typeIds = new Map(typeIds)
    } else {
      for (const id of multiPanel) this.multiPanel.add(id)
      for (const [id, type] of typeIds) this.typeIds.set(id, type)
    }
    // **A multi-panel device this Mac cannot drive is not offered.** Its input has no other path, so listing it
    // would let a tester — or an MCP agent's `list_devices` — pick a device that boots and then refuses.
    let offered = devices
    if (devices.some((d) => this.multiPanel.has(d.id))) {
      const reason = await this.deps.guest.unavailableReason().catch((e: unknown) => String(e))
      if (reason) {
        const left = devices.filter((d) => this.multiPanel.has(d.id))
        // Said once per device, not on every re-read.
        const unsaid = left.filter((d) => !this.unofferedSaid.has(d.id))
        if (unsaid.length > 0) logger.warn(`not offering ${unsaid.map((d) => d.name).join(', ')}: ${reason}`)
        for (const d of left) this.unofferedSaid.add(d.id)
        offered = devices.filter((d) => !this.multiPanel.has(d.id))
      }
    }
    return offered.map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      status: d.status,
      osVersion: d.osVersion,
      // A device with more than one panel folds, whatever its product family says (the Duo is an iPhone).
      formFactor: this.multiPanel.has(d.id) ? 'foldable' : d.typeId ? this.formFactors.get(d.typeId) : undefined,
      serviceTier: this.deps.tiers.reported(d),
    }))
  }
}
