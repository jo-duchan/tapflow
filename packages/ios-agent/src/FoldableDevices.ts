import { createLogger, PlatformError, type DevicePosture } from '@tapflowio/agent-core'
import { GuestHelper, type GuestHelperNative, type GuestOrientation } from './GuestHelper.js'
import { FOLD_SETTLE_MS, type PanelReading, type PanelState } from './PanelState.js'
import { ROTATE_SETTLE_MS, turned, type DeviceOrientation, type PhysicalOrientation } from './PhysicalOrientation.js'
import type { TypePanels } from './TypePanels.js'
import type { IntegratedScreen } from './panels.js'

// The agent's own scope, not one of this module's: these lines are what a self-hoster already greps for.
const logger = createLogger('ios-agent')

// The postures of a multi-panel device (iPhone Duo), most closed first as the protocol requires. Two, not
// DeviceHub's three: its `flat` (180°) lights the same panel as `open`, and a step between them would read
// as a press that did nothing — the reason Android's list leaves out HALF_OPENED's twin. Labels match Android's.
const FOLDABLE_POSTURES: DevicePosture[] = [{ id: 'closed', label: 'Folded' }, { id: 'open', label: 'Unfolded' }]
// The angles DeviceHub's pose picker sweeps to (closed reads ≈3° after it). Unfolded is its flat pose, 180°, not
// its half-open 130°: both light the same panel, and unfolded means opened all the way — 130 left DeviceHub
// showing the device half open after tapflow unfolded it.
const POSTURE_DEGREES: Record<string, number> = { closed: 0, open: 180 }
// devicectl costs ~0.23 s a read, so this is a fold made outside tapflow showing up within a few seconds,
// not a frame-rate watch. And only while something is moving: each read also costs ~0.2 s of CPU, so a 2 s
// poll held ~18% of a core for as long as a session was open (measured, 8 GB Mac mini). Once nothing has
// changed for PANEL_QUIET_MS it reads every PANEL_IDLE_POLL_MS — a fold in DeviceHub on a device left alone
// shows within 6 s rather than 2 — and the first change it sees, or a fold or turn sent from tapflow, brings
// it back.
const PANEL_POLL_MS = 2_000
const PANEL_IDLE_POLL_MS = 6_000
const PANEL_QUIET_MS = 30_000
// The helper's labels are the physical orientations' own names, on both of the Duo's panels (measured).
const ORIENT_LABELS: Record<DeviceOrientation, GuestOrientation> = {
  portrait: 'portrait', landscapeRight: 'landscape-right', portraitUpsideDown: 'pud', landscapeLeft: 'landscape-left',
}

/** What a multi-panel device's helper, panels and folds need of the agent. The first three are asked each time: every
 *  connect builds the lists they read anew. */
export interface FoldableDevicesDeps {
  isMultiPanel(udid: string): boolean
  /** The device's type, or undefined when simctl gave none. */
  typeOf(udid: string): string | undefined
  /** Whether a session has the device up: nobody is shown a panel followed without one. */
  isWatched(udid: string): boolean
  /** Point its streams and frames at `litPanel` again: it may have changed, be the same, or still be unknown. */
  onPanel(udid: string): void
  /** Its posture, or whether it can fold at all, may have changed: its viewers are told. */
  onPosturesChanged(udid: string): void
  screens(udid: string): Promise<IntegratedScreen[]>
  typePanels: Pick<TypePanels, 'load'>
  panelState: PanelState
  /** The agent's, which reads single-panel devices with it too: not forgotten here. */
  physical: Pick<PhysicalOrientation, 'read' | 'last' | 'await'>
  native: GuestHelperNative
}

export interface FoldableDevicesTiming {
  foldSettleMs?: number
  pollMs?: number
  idlePollMs?: number
  quietMs?: number
  now?: () => number
}

/**
 * Each multi-panel device (iPhone Duo) that is up: its in-simulator helper, its panels and which one is lit, the poll that
 * follows a fold made outside tapflow, and the folds and turns sent from tapflow.
 *
 * **It outlives a relay reconnect, and ends when the agent is done with the device** (`forget`): it went down or is about
 * to, the relay removed it, its helper was refused, or the agent is leaving. The agent rebuilds its per-session state on every
 * reconnect; stopping the helper there would hide the fold control (no helper, no postures) until something respawned it.
 * Sessions are the agent's: this says what changed on a device, and the agent tells whoever is watching it.
 */
export class FoldableDevices {
  private readonly helpers = new Map<string, GuestHelper>()
  // Each device's panels by screen id, as its helper's launch last read them.
  private readonly panels = new Map<string, Map<number, IntegratedScreen>>()
  private readonly polls = new Map<string, ReturnType<typeof setTimeout>>()
  // When each device's panel or orientation last moved, or tapflow last moved it: the poll is fast after that.
  private readonly activity = new Map<string, number>()
  private readonly rechecks = new Map<string, ReturnType<typeof setTimeout>>()
  // The posture last reported per device, so the poll reports only a change.
  private readonly reportedPosture = new Map<string, string | null>()
  // A posture change in flight per device: a second press during a fold is a double-press, dropped like Android's. Not
  // cleared by `forget`: it ends with the fold.
  private readonly posturing = new Set<string>()
  private readonly settleMs: number
  private readonly pollMs: number
  private readonly idlePollMs: number
  private readonly quietMs: number
  private readonly now: () => number

  constructor(private readonly deps: FoldableDevicesDeps, timing: FoldableDevicesTiming = {}) {
    this.settleMs = timing.foldSettleMs ?? FOLD_SETTLE_MS
    this.pollMs = timing.pollMs ?? PANEL_POLL_MS
    this.idlePollMs = timing.idlePollMs ?? PANEL_IDLE_POLL_MS
    this.quietMs = timing.quietMs ?? PANEL_QUIET_MS
    this.now = timing.now ?? Date.now
  }

  /** The device's helper, once `start` made one. */
  helper(udid: string): GuestHelper | undefined {
    return this.helpers.get(udid)
  }

  /** The devices that have one. */
  withHelper(): string[] {
    return [...this.helpers.keys()]
  }

  /** Whether another panel was read lit and has not held long enough to be followed (`PanelState.changing`). */
  changing(udid: string): boolean {
    return this.deps.panelState.changing(udid)
  }

  /** Bring the device's helper up and start following its panel. Does nothing when it has one. */
  start(udid: string): void {
    if (this.helpers.has(udid)) return
    const guest = new GuestHelper(
      udid,
      async () => {
        const screens = await this.deps.screens(udid)
        this.panels.set(udid, new Map(screens.map((s) => [s.screenId, s])))
        const typeId = this.deps.typeOf(udid)
        if (typeId) await this.deps.typePanels.load(typeId)
        return screens.map((s) => s.uuid)
      },
      this.deps.native,
      {
        onUnavailable: (reason) => {
          logger.error(`input for ${udid} is unavailable: ${reason}`)
          // Hide the fold control everywhere, and in the relay's replay cache: a control left up would do nothing.
          this.deps.onPosturesChanged(udid)
        },
        // Back after an outage (the respawn window cleared): show it again, from the device's real posture.
        onAvailable: () => {
          this.deps.onPosturesChanged(udid)
        },
      },
    )
    this.helpers.set(udid, guest)
    void guest.start()
    this.startPanelPoll(udid)
    // Which panel is lit decides where every touch goes and which panel is captured; until a reading arrives
    // the channel says `starting`. The panels are known once the helper has read them (`whenReady`), and a
    // stream that started before that captured the largest panel — dark while folded — so it is corrected here.
    // The way it is held is read alongside, so the first frame a viewer gets after the helper is up is
    // already turned rather than corrected a poll later.
    void this.deps.panelState.read(udid)
    void this.deps.physical.read(udid)
    void guest.whenReady()
      .then((ready) => (ready ? Promise.all([this.deps.panelState.read(udid), this.deps.physical.read(udid)]) : null))
      .then(() => this.deps.onPanel(udid))
  }

  /** The lit panel of a multi-panel device, from the last devicectl reading and this boot's panels. */
  litPanel(udid: string): IntegratedScreen | null {
    const lit = this.deps.panelState.last(udid)?.lit
    return lit ? this.panels.get(udid)?.get(lit.displayId) ?? null : null
  }

  /**
   * Follow a fold made outside tapflow (DeviceHub's picker) while a session is on the device: read the lit
   * panel, re-point the capture and the frame, and report the posture if it moved. Skipped while tapflow's own
   * fold is in flight, which reports for itself.
   */
  private startPanelPoll(udid: string): void {
    if (this.polls.has(udid)) return
    this.activity.set(udid, this.now())
    this.schedulePanelPoll(udid)
  }

  private schedulePanelPoll(udid: string): void {
    const quiet = this.now() - (this.activity.get(udid) ?? 0) >= this.quietMs
    // periodic: ios-panel-poll
    const timer = setTimeout(() => {
      this.followPanel(udid)
      // Stopped while it ran (`forget`) is stopped for good.
      if (this.polls.get(udid) === timer) this.schedulePanelPoll(udid)
    }, quiet ? this.idlePollMs : this.pollMs)
    timer.unref?.()
    this.polls.set(udid, timer)
  }

  /** The device's panel or orientation is moving, or about to: the poll goes back to its fast rate now, not
   *  after the slow wait already scheduled. */
  private panelMoved(udid: string): void {
    if (!this.polls.has(udid)) return
    this.activity.set(udid, this.now())
    clearTimeout(this.polls.get(udid))
    this.schedulePanelPoll(udid)
  }

  private followPanel(udid: string): void {
    if (this.posturing.has(udid) || this.helpers.get(udid)?.inputState() !== 'ready') return
    if (!this.deps.isWatched(udid)) return
    const pose = () => `${this.deps.panelState.last(udid)?.lit?.displayId}:${this.deps.physical.last(udid)}`
    const before = pose()
    void Promise.all([this.deps.panelState.read(udid), this.deps.physical.read(udid)]).then(() => {
      if (pose() !== before) this.panelMoved(udid)
      // The panel it has settled on, not the one just read: one lit only for a moment is not followed.
      const settled = this.deps.panelState.last(udid)
      if (!settled?.lit || this.posturing.has(udid)) return
      // A new panel is read again once it has had time to hold, rather than at the next poll or two.
      if (this.deps.panelState.changing(udid) && !this.rechecks.has(udid)) {
        const recheck = setTimeout(() => { this.rechecks.delete(udid); this.followPanel(udid) }, this.deps.panelState.holdMs)
        recheck.unref?.()
        this.rechecks.set(udid, recheck)
      }
      this.deps.onPanel(udid)
      const posture = this.postureOf(udid, settled)
      if (posture !== this.reportedPosture.get(udid)) {
        this.deps.onPosturesChanged(udid)
      }
    })
  }

  /** The device's teardown (the class comment says when). A fold in flight ends by itself. */
  forget(udid: string): void {
    clearTimeout(this.polls.get(udid))
    this.polls.delete(udid)
    this.activity.delete(udid)
    clearTimeout(this.rechecks.get(udid))
    this.rechecks.delete(udid)
    this.reportedPosture.delete(udid)
    this.helpers.get(udid)?.stop()
    this.helpers.delete(udid)
    this.panels.delete(udid)
    this.deps.panelState.forget(udid)
  }

  async listPostures(udid: string): Promise<DevicePosture[]> {
    // The list's length is the capability's real gate: a device that cannot fold, or whose helper is not up
    // to fold it, answers none, and the viewer shows no control.
    return this.deps.isMultiPanel(udid) && this.helpers.get(udid)?.inputState() === 'ready' ? FOLDABLE_POSTURES : []
  }

  async getPosture(udid: string): Promise<DevicePosture | null> {
    if ((await this.listPostures(udid)).length === 0) return null
    const reading = (await this.deps.panelState.read(udid)) ?? this.deps.panelState.last(udid)
    const id = reading ? this.postureOf(udid, reading) : null
    return FOLDABLE_POSTURES.find((p) => p.id === id) ?? null
  }

  /** The postures and the one the device is in, as its viewers are told: the poll then reports only a change from it. */
  async postureReport(udid: string): Promise<{ postures: DevicePosture[]; currentId: string | null }> {
    const [postures, current] = await Promise.all([this.listPostures(udid), this.getPosture(udid)])
    this.reportedPosture.set(udid, current?.id ?? null)
    return { postures, currentId: current?.id ?? null }
  }

  /** A viewer's fold, then `report`, whether or not it landed. One at a time per device: another meanwhile is dropped. */
  fold(udid: string, postureId: string, report: () => Promise<void>): void {
    if (this.posturing.has(udid)) {
      logger.info(`posture ${postureId}: a change is already in flight, ignoring`)
      return
    }
    this.posturing.add(udid)
    void this.setPosture(udid, postureId)
      .catch((e: unknown) => logger.warn(`setPosture(${postureId}): ${(e as Error).message}`))
      .then(report)
      .finally(() => this.posturing.delete(udid))
  }

  async setPosture(udid: string, postureId: string): Promise<void> {
    if (!(await this.listPostures(udid)).some((p) => p.id === postureId)) {
      throw new PlatformError(`Unknown posture "${postureId}" for ${udid}`)
    }
    const guest = this.helpers.get(udid)!
    this.panelMoved(udid)
    const target = [...(this.panels.get(udid)?.values() ?? [])]
      .find((s) => s.deviceName === (postureId === 'closed' ? 'primary' : 'primary-1'))
    if (!target) throw new PlatformError(`${udid} has no ${postureId === 'closed' ? 'cover' : 'unfolded'} panel`)
    const from = POSTURE_DEGREES[(await this.getPosture(udid))?.id ?? (postureId === 'closed' ? 'open' : 'closed')]
    // **The panel is the answer, not the helper's.** The sweep ending is not the panel changing — measured, the
    // new panel lights 4–6 s after the command — and on a loaded Mac the helper's answer came after the panel
    // had lit. So both are watched at once, and a lit panel is success however late the answer.
    const swept = guest.hinge(from, POSTURE_DEGREES[postureId], 800)
    const settled = await this.deps.panelState.awaitLit(udid, (r) => r.lit?.displayId === target.screenId, this.settleMs)
    if (!settled) {
      if (!(await swept)) throw new PlatformError('the hinge did not move')
      throw new PlatformError(`the ${postureId === 'closed' ? 'cover' : 'unfolded panel'} did not light within ${this.settleMs}ms`)
    }
    // Nothing is turned: a fold does not change the way the device is held (measured), so only the frame and
    // the lit panel's native turn change — which is what DeviceHub shows.
    this.deps.onPanel(udid)
  }

  /**
   * Turn a multi-panel device the way it is held, through the helper (Purple and `devicectl orientation set`
   * do nothing on the Duo — measured). From the orientation read back now, never one remembered: a quarter
   * turn `direction`, or an older viewer's `target` — where either landscape meets landscape, so asking for
   * it never flips one into the other, and portrait means upright. Then waits for devicectl to say so, which
   * is what the re-sent chrome reports; a turn that does not land is logged and the chrome says where the
   * device really is.
   */
  async turnHeld(udid: string, direction?: 'clockwise' | 'counterclockwise', target?: 'portrait' | 'landscape', isStale?: () => boolean): Promise<void> {
    const guest = this.helpers.get(udid)
    this.panelMoved(udid)
    const held = (await this.deps.physical.read(udid)) ?? this.deps.physical.last(udid)
    // The read takes a moment, and a caller whose boot was superseded in it must not turn the shared device.
    if (isStale?.()) return
    if (!guest || !held) { logger.warn(`rotate ${udid}: ${guest ? 'its orientation could not be read' : 'no helper'}, not turning`); return }
    const landscape = held === 'landscapeLeft' || held === 'landscapeRight'
    const want: DeviceOrientation | null = direction ? turned(held, direction)
      : target === 'portrait' ? (held === 'portrait' ? null : 'portrait')
      : target === 'landscape' ? (landscape ? null : 'landscapeRight')
      : (landscape ? 'portrait' : 'landscapeRight')
    if (!want) return
    if (!(await guest.orient(ORIENT_LABELS[want]))) { logger.warn(`rotate ${udid}: the helper did not take ${want}`); return }
    if (!(await this.deps.physical.await(udid, (o) => o === want, ROTATE_SETTLE_MS))) {
      logger.warn(`rotate ${udid}: asked for ${want}, still ${this.deps.physical.last(udid) ?? 'unread'} after ${ROTATE_SETTLE_MS}ms`)
    }
  }

  /** `closed` while the cover is lit, `open` while the unfolded panel is. */
  private postureOf(udid: string, reading: PanelReading): string | null {
    const lit = reading.lit && this.panels.get(udid)?.get(reading.lit.displayId)
    if (!lit) return null
    return lit.deviceName === 'primary' ? 'closed' : 'open'
  }
}
