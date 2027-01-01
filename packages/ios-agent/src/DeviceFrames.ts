import type { Device } from '@tapflowio/agent-core'
import type { SessionChrome } from '@tapflowio/protocol'
import type { ChromeData, ChromePanel, DeviceChromeLoader } from './DeviceChromeLoader.js'
import type { FoldableDevices } from './FoldableDevices.js'
import type { OfferedDevices } from './OfferedDevices.js'
import type { Rotation } from './PanelState.js'
import { ORIENTATION_DEGREES, type PhysicalOrientation } from './PhysicalOrientation.js'
import type { SessionBoots } from './SessionBoots.js'
import { panelFrame, type TypePanels } from './TypePanels.js'

/** The frame a session's viewer has. A session begins with none (`noFrameYet`). */
export interface SessionFrame {
  chrome: ChromeData | null
  /** The boot's first load has finished, whatever it returned — `resend`'s gate. Not `chrome`: a model frame that failed
   *  to load left it null, and the lit panel's frame was then never sent. */
  settled: boolean
  /** The `streamRotation` the last `session:chrome` carried — a turn within one panel re-sends the same frame. */
  rotation: ChromeData['streamRotation']
  /** The `scaleBasis` the last `session:chrome` carried. */
  basis: number | undefined
}

export const noFrameYet = (): SessionFrame => ({ chrome: null, settled: false, rotation: undefined, basis: undefined })

/** A session, for the frame its viewer is given. */
export interface FrameSession {
  deviceId: string
  sessionId: string
  boots: Pick<SessionBoots, 'booting'>
  frame: SessionFrame
}

export interface DeviceFramesDeps {
  chromeLoader: Pick<DeviceChromeLoader, 'load'>
  typePanels: Pick<TypePanels, 'nativeOrientation' | 'scaleBasis'>
  devices: Pick<OfferedDevices, 'isMultiPanel' | 'typeOf'>
  foldables: Pick<FoldableDevices, 'litPanel'>
  physical: Pick<PhysicalOrientation, 'last'>
  sessions(): Iterable<FrameSession>
  /** Whether `send` reaches the relay now: what a viewer was not sent is not noted as sent. */
  connected(): boolean
  send(message: SessionChrome): void
}

/**
 * The device frame each viewer draws around the screen (`session:chrome`): loading it, how far it is turned, and sending
 * it again when either changes.
 *
 * **One per agent.** What each session was last sent is the session's own `SessionFrame`.
 */
export class DeviceFrames {
  constructor(private readonly deps: DeviceFramesDeps) {}

  /**
   * A boot's first frame. `false` when the boot went stale during the load, in which case nothing was stored. A relay
   * connection lost meanwhile answers `true`: the loss that follows makes the boot stale.
   */
  async sendFirst(session: FrameSession, device: Pick<Device, 'id' | 'name' | 'typeId'>, isStale: () => boolean): Promise<boolean> {
    // Awaited where it used to block: a cold load is seconds of swift renders. A newer boot or a shutdown can
    // land meanwhile, so the result is stored only if the boot is still current — otherwise a slow stale load
    // would overwrite the chrome a faster newer boot already set, and the button path reads it.
    // A multi-panel device shows its lit panel's frame; until the panels are known it gets the model's, and
    // `IOSAgent.applyLitPanel` replaces it once they are.
    // A multi-panel device's scale comes with its first frame, from its type, so a viewer sizes it once.
    const multiPanel = this.deps.devices.isMultiPanel(device.id) && device.typeId
    const [chrome, basis] = await Promise.all([
      this.deps.chromeLoader.load(device.typeId ?? device.name, this.panelOf(device.id)),
      multiPanel ? this.deps.typePanels.scaleBasis(multiPanel) : undefined,
    ])
    if (isStale()) return false
    if (!this.deps.connected()) return true
    session.frame.chrome = chrome
    session.frame.settled = true
    if (!chrome) {
      // The model's frame did not load; the lit panel's has its own and may.
      if (this.deps.devices.isMultiPanel(device.id)) void this.resend(device.id)
      return true
    }
    session.frame.rotation = this.rotationOf(device.id)
    session.frame.basis = basis
    this.deps.send({
      type: 'session:chrome',
      sessionId: session.sessionId,
      payload: this.forViewer(chrome, session.frame.rotation, session.frame.basis),
    })
    // A multi-panel device's panels can become known while the load above was running — the helper reads them
    // in parallel with the boot — and the frame just sent may be the model's. Settled here, from whichever
    // side finishes last: `resend` replaces it only if the lit panel's frame differs.
    if (this.deps.devices.isMultiPanel(device.id)) void this.resend(device.id)
    return true
  }

  /**
   * Load the lit panel's frame and send it as `session:chrome` to every session on this device whose frame
   * it is not already. `session:chrome` is re-sendable by contract (protocol `InputPosture`), and the relay
   * caches the last one for a re-joining viewer.
   */
  async resend(deviceId: string): Promise<void> {
    const typeId = this.deps.devices.typeOf(deviceId)
    const panel = this.panelOf(deviceId)
    if (!typeId || !panel) return
    const [chrome, basis] = await Promise.all([this.deps.chromeLoader.load(typeId, panel), this.deps.typePanels.scaleBasis(typeId)])
    if (!chrome || !this.deps.connected()) return
    for (const session of this.deps.sessions()) {
      // Only a session whose boot has finished loading its first frame: one still loading gets the lit panel's
      // frame from the tail of `sendFirst`, and sending it here first would be overwritten by the model's.
      const rotation = this.rotationOf(deviceId)
      if (session.deviceId !== deviceId || !session.frame.settled) continue
      if (session.frame.chrome === chrome && session.frame.rotation === rotation && session.frame.basis === basis) continue
      session.frame.chrome = chrome
      session.frame.rotation = rotation
      session.frame.basis = basis
      this.deps.send({ type: 'session:chrome', sessionId: session.sessionId, payload: this.forViewer(chrome, rotation, basis) })
    }
  }

  /** Re-send the frame each session on this device already has, with the turn it is held at now. */
  resendTurn(deviceId: string): void {
    if (!this.deps.connected()) return
    const rotation = this.rotationOf(deviceId)
    for (const session of this.deps.sessions()) {
      // Not to a session whose boot is still running: its frame is the last boot's, and that boot sends its own.
      if (session.deviceId !== deviceId || !session.frame.chrome || session.boots.booting || session.frame.rotation === rotation) continue
      session.frame.rotation = rotation
      this.deps.send({ type: 'session:chrome', sessionId: session.sessionId, payload: this.forViewer(session.frame.chrome, rotation, session.frame.basis) })
    }
  }

  /**
   * How far the viewer turns a device (`ChromeData.streamRotation`): the way it is held, less the lit panel's own native
   * turn on a multi-panel one — the Duo's unfolded panel is drawn turned 270, so a device held upright shows it turned 90
   * (measured: portrait → rot90 … landscapeLeft → rot0). Undefined until the orientation, and there the lit panel, have
   * been read.
   */
  private rotationOf(deviceId: string): ChromeData['streamRotation'] {
    if (!this.deps.devices.isMultiPanel(deviceId)) {
      const single = this.deps.physical.last(deviceId)
      return single ? ORIENTATION_DEGREES[single] : undefined
    }
    const held = this.deps.physical.last(deviceId)
    const panel = this.deps.foldables.litPanel(deviceId)
    if (!held || !panel) return undefined
    const typeId = this.deps.devices.typeOf(deviceId)
    const native = typeId ? this.deps.typePanels.nativeOrientation(typeId, panel.deviceName) : 0
    return ((ORIENTATION_DEGREES[held] + 360 - native) % 360) as Rotation
  }

  /** The cached frame with this send's turn and scale — never written into the loader's shared object. */
  private forViewer(chrome: ChromeData, streamRotation: ChromeData['streamRotation'], scaleBasis?: number): ChromeData {
    if (streamRotation === undefined && scaleBasis === undefined) return chrome
    return {
      ...chrome,
      ...(streamRotation === undefined ? {} : { streamRotation }),
      ...(scaleBasis === undefined ? {} : { scaleBasis }),
    }
  }

  /** The lit panel's frame for `DeviceChromeLoader`, or undefined for a single-panel device or an unknown panel. */
  private panelOf(deviceId: string): ChromePanel | undefined {
    if (!this.deps.devices.isMultiPanel(deviceId)) return undefined
    const panel = this.deps.foldables.litPanel(deviceId)
    return panel ? panelFrame(panel) : undefined
  }
}
