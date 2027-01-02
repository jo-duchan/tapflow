import { createLogger, PlatformError, type DevicePosture } from '@tapflowio/agent-core'
import type { DevicePostures as DevicePosturesMessage } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { DeviceRotation } from './DeviceRotation.js'
import { bootPostureId, parseCurrentPosture, parsePostures } from './postures.js'
import type { SessionBackend } from './SessionBackend.js'
import type { SessionScreen } from './SessionScreen.js'
import type { SettledDisplay } from './SettledDisplay.js'

const logger = createLogger('android-agent')

type Degrees = 0 | 90 | 180 | 270

// A posture is committed by the guest a moment after the emulator console takes it. Polled
// because there is no push, and cheaply: `cmd device_state state` measures 20ms, so the wait is
// the guest's own latency rather than a sampling schedule. The stop is long because a device that
// never commits should still end with an honest report rather than a spinner.
const POSTURE_COMMIT_POLL_MS = 50
const POSTURE_COMMIT_TIMEOUT_MS = 3_000
// Folding puts up a keyguard (`dismissFoldKeyguard`). Measured on a Pixel 9 Pro Fold, it is already up at the read that
// sees the commit (~0.3 s after the write), and the read itself is ~55ms. The wait is a second rather than a hair over
// that one measurement: a keyguard that comes up after it is missed, and the flow's next step then fails behind it, on
// a Mac slower than the one measured. Only a fold pays it in full, and only where no keyguard comes at all (a real
// device, Android 14 and older); where one comes, the wait ends when it does.
const KEYGUARD_POLL_MS = 50
const KEYGUARD_APPEAR_MS = 1_000
const KEYGUARD_DISMISS_MS = 1_000

/** A session, for its device's folds. */
export interface FoldedSession {
  deviceId: string
  sessionId: string
  screen: Pick<SessionScreen, 'refresh'>
  backend: Pick<SessionBackend, 'scrcpySession'>
}

export interface DevicePosturesDeps {
  adb: Pick<AdbWrapper, 'deviceState' | 'dismissKeyguard' | 'getDisplayMetrics' | 'getSerial' | 'keyguardState' | 'printDeviceStates' | 'setPosture' | 'setRotation'>
  settled: Pick<SettledDisplay, 'read'>
  rotation: Pick<DeviceRotation, 'lockWritten'>
  /** The session a device that is up is on. */
  liveSession(deviceId: string): FoldedSession | null
  send(message: DevicePosturesMessage): void
}

/**
 * A foldable's postures: which ones it has and which it is in, a viewer's folds, and unfolding for a boot. A fold is the
 * emulator console's; the guest commits it a moment later, and the keyguard it puts up and the rotation the other panel
 * comes back in are put right after it.
 *
 * **One per agent.** What is kept of a device is its list of postures, for the life of the agent.
 */
export class DevicePostures {
  /** Cached per device: which postures exist is a property of the hardware, not of its current
   *  state, and an uncached read put three adb round trips into every fold — enough for the control
   *  to feel like it had not registered the press. */
  private readonly lists = new Map<string, DevicePosture[]>()
  /** Sessions with a fold in flight. The device can only be in one posture, and the carry that
   *  follows reads a rotation from before the change — so a second request overlapping the first
   *  restores an orientation the device has already left. By the session itself: one a reconnect made anew starts free. */
  private readonly folding = new WeakSet<FoldedSession>()

  constructor(
    private readonly deps: DevicePosturesDeps,
    private readonly time = { now: () => Date.now(), sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) },
  ) {}

  async listPostures(deviceId: string): Promise<DevicePosture[]> {
    const cached = this.lists.get(deviceId)
    if (cached) return cached
    const serial = this.deps.adb.getSerial(deviceId)
    if (!serial) return []
    // A device with no postures still answers, with a list that parses to nothing — which is the
    // empty list the capability contract asks for, so there is nothing to special-case.
    const postures = await this.deps.adb.printDeviceStates(serial).then(parsePostures).catch(() => [])
    this.lists.set(deviceId, postures)
    return postures
  }

  async getPosture(deviceId: string): Promise<DevicePosture | null> {
    const serial = this.deps.adb.getSerial(deviceId)
    if (!serial) return null
    const [postures, current] = await Promise.all([
      this.listPostures(deviceId),
      this.deps.adb.deviceState(serial).then(parseCurrentPosture).catch(() => null),
    ])
    return postures.find((p) => p.id === current) ?? null
  }

  /**
   * A viewer's fold; null when one is already in flight.
   *
   * No ack by declaration (same as `input:rotate`), so a failure is reported by the posture
   * list that follows saying the device did not move, rather than by an error nobody awaits.
   * **Reported the moment the guest commits, not when the whole change finishes.** The
   * viewer's control is held until `device:postures` says the device arrived; the rotation
   * carry that follows needs a settling read the viewer never consumes, and waiting for it
   * added ~380ms to every fold. Nothing on this side records the posture — `report`
   * reads the device, which is also what makes a fold performed outside tapflow show up.
   * **One at a time.** The report now goes out before the carry finishes, which is what
   * puts the control back within reach while the first change is still settling — so the
   * second press would read its `before` from a panel mid-swap and the two carries would
   * land in arbitrary order. Dropped rather than queued: a second request during a fold is
   * a double-press, and the posture it asks for is the one already arriving.
   */
  fold(session: FoldedSession, postureId: string): Promise<void> | null {
    if (this.folding.has(session)) {
      logger.info(`posture ${postureId}: a change is already in flight, ignoring`)
      return null
    }
    this.folding.add(session)
    return (async () => {
      let carry: { serial: string; before: Degrees | null } | null = null
      try {
        carry = await this.beginPosture(session.deviceId, postureId)
      } catch (e: unknown) {
        logger.warn(`setPosture(${postureId}): ${(e as Error).message}`)
      }
      // Sent on the failure path too, so a change that could not happen reports what the
      // device really is rather than leaving the control with nothing to go on.
      await this.report(session)
      if (carry) await this.carryRotation(session, carry.serial, carry.before)
    })()
      .catch((e: unknown) => logger.warn(`posture ${postureId}: ${(e as Error).message}`))
      .finally(() => { this.folding.delete(session) })
  }

  /**
   * Put the device into a posture, keeping the orientation it was already in.
   *
   * **Each panel remembers its own rotation, and a person does not think of it that way.** Folding a
   * device held sideways and unfolding it gives you the inner panel's last rotation, not the one you
   * were just looking at — so a landscape session came back landscape only by coincidence, and a
   * portrait one came back landscape. Carrying the rotation across makes the posture control change
   * one thing at a time, which is what a physical hinge does.
   *
   * The rotation is re-applied rather than pre-set: the panels swap during the change, and a lock
   * written before it is overwritten by whatever the incoming panel had.
   */
  async setPosture(deviceId: string, postureId: string): Promise<void> {
    // Not behind `folding`, which only a viewer's `fold` takes: every caller in production arrives as `input:posture`,
    // and a caller of this entry point orders its own changes. The keyguard step made a change ~1.5 s longer.
    const { serial, before } = await this.beginPosture(deviceId, postureId)
    // This entry point takes a device and not a session, so the one on it is looked up: `carryRotation` needs it to tell a
    // body-drawn (gRPC) emulator, which must never get a lock, from one on scrcpy. The capability's callers hold no
    // viewer, so nothing is re-described to them here.
    await this.carryRotation(this.deps.liveSession(deviceId), serial, before)
  }

  /** Tell the viewer which postures exist and which one the device is in. Sent at boot and after a
   *  change, so a viewer that joined late is not left without the control. */
  async report(session: FoldedSession): Promise<void> {
    const [postures, current] = await Promise.all([
      this.listPostures(session.deviceId),
      this.getPosture(session.deviceId),
    ])
    this.deps.send({
      type: 'device:postures',
      sessionId: session.sessionId,
      payload: { postures, currentId: current?.id ?? null },
    })
  }

  /**
   * Start every session from the same place: unfolded. Standing it up is `DeviceRotation`'s.
   *
   * **A device remembers.** The posture and the rotation lock survive the session that set them, so
   * a viewer opening a device inherits whatever the last one left — and two people describing "the
   * same" screen can be describing different states. That is not only confusing to use; it made the
   * orientation arithmetic impossible to pin down, because no reading could be attributed to a
   * state either party could name.
   *
   * Best effort: a device with no postures is left as it is, and a failure to unfold one is
   * logged rather than failing the boot. The session is usable in the state it is in.
   */
  async unfoldForBoot(deviceId: string, serial: string, owns: () => boolean): Promise<void> {
    // Not run for a restart, and the caller decides that rather than a flag on the session: a restart is
    // not a boot — the tester is mid-test — but a shared flag also read as a restart for a *new* boot
    // arriving while an old restart waited, which then inherited the last session's posture.
    //
    // `owns` between steps: these are writes to the device, and a boot that was overtaken must not unfold
    // the device the newer one is setting up.
    const postures = await this.listPostures(deviceId)
    if (!owns()) return
    const open = bootPostureId(postures)
    const folded = open !== null && open !== (await this.getPosture(deviceId))?.id
    if (!owns()) return
    if (folded) {
      await this.deps.adb.setPosture(serial, open)
        .catch((e: unknown) => logger.warn(`could not unfold on boot: ${(e as Error).message}`))
      // `setPosture` records why: a lock written while the panels are swapping is overwritten by
      // whatever the incoming panel had. Paid only on the rare boot that inherits a folded device
      // — the settling read is what kept the stream waiting when it ran on every boot.
      await this.deps.settled.read(serial)
    }
    // **No rotation lock any more.** This used to lock a foldable to 0, because a posture change was unreadable
    // from an unknown starting state while the viewer drew Android's display. A gRPC viewer now draws the body,
    // which folding does not move (measured), and Android rotates the display itself; the body was stood up
    // before the stream started (`DeviceRotation`), and the lock is what kept apps from following it.
  }

  /**
   * Write the posture and wait for the **guest** to commit it — nothing more.
   *
   * Split from the rotation carry because the viewer holds the picture until `device:postures`
   * says the device arrived, and that report used to wait for the carry's settling read as well.
   * Measured on a Pixel 9 Pro Fold: the screen's own description was already on the wire at
   * ~740ms while the posture report landed at ~1100ms, so the last ~380ms of every fold was the
   * viewer waiting on a read whose answer it does not consume.
   *
   * The wait is a direct read of the thing that changed — `cmd device_state state` at 20ms a
   * call — rather than an inference from the display settling. A commit that never arrives falls
   * out after `POSTURE_COMMIT_TIMEOUT_MS`, and the report then says what the device really is.
   */
  private async beginPosture(deviceId: string, postureId: string): Promise<{ serial: string; before: Degrees | null }> {
    const serial = this.deps.adb.getSerial(deviceId)
    if (!serial) throw new PlatformError(`No device for ${deviceId}`)
    // Checked against the list rather than passed through. The list is what the *guest* says it
    // supports, filtered to what the emulator console can actually reach — so an id outside it is
    // either unknown or a posture tapflow cannot move the device into, and both would read as a
    // change that silently did nothing.
    const postures = await this.listPostures(deviceId)
    if (!postures.some((p) => p.id === postureId)) {
      throw new PlatformError(`Unknown posture "${postureId}" for ${deviceId}`)
    }
    const before = (await this.deps.adb.getDisplayMetrics(serial).catch(() => null))?.rotation ?? null
    const lockedBefore = (await this.deps.adb.keyguardState(serial).catch(() => null))?.showing
    await this.deps.adb.setPosture(serial, postureId)
    const started = this.time.now()
    // Measured against the clock, not by adding up the sleeps: each pass also costs a read, so
    // counting only the gaps overran the constant this promises by a third.
    while (this.time.now() - started < POSTURE_COMMIT_TIMEOUT_MS) {
      const current = await this.deps.adb.deviceState(serial).then(parseCurrentPosture).catch(() => null)
      if (current === postureId) {
        logger.info(`posture ${postureId}: guest committed in ${this.time.now() - started}ms`)
        // Before the report goes out, because the report is what a flow's `setPosture` waits for: its next step must
        // find the app, not the keyguard.
        await this.dismissFoldKeyguard(serial, postures[0]!.id === postureId, lockedBefore)
        return { serial, before }
      }
      await this.time.sleep(POSTURE_COMMIT_POLL_MS)
    }
    logger.warn(`posture ${postureId}: guest did not commit within ${POSTURE_COMMIT_TIMEOUT_MS}ms`)
    return { serial, before }
  }

  /**
   * Take down the keyguard a fold put up, and only that one.
   *
   * Folding asks the device to sleep, and Android 15 and later answer with a keyguard that a swipe dismisses
   * ("Swipe up to continue") instead of sleeping: `FoldGracePeriodProvider` in `PowerManagerService`. The setting
   * that would turn it off, `fold_lock_behavior_setting`, is read only where `config_fold_lock_behavior` is on, and
   * the emulator images leave it off — measured, setting it changed nothing, and neither did
   * `locksettings set-disabled` (a secure lock's switch) or `svc power stayon`. So every fold left a flow's next
   * step facing the keyguard instead of the app, and a tester swiping it away by hand.
   *
   * `wm dismiss-keyguard` is what Appium's `dismissKeyguard` sends. It passes only the keyguard that needs no
   * credential, so a **secure** one is left as it is: dismissing it would raise the PIN entry, which is not ours to
   * open. A keyguard that was **already up** before the change is left too — a person locked that device, and a
   * fold is not a reason to unlock it. Read back, because a write that did nothing reads the same as one that worked.
   */
  private async dismissFoldKeyguard(serial: string, closing: boolean, lockedBefore: boolean | undefined): Promise<void> {
    if (lockedBefore !== false) return
    const read = () => this.deps.adb.keyguardState(serial).catch(() => null)
    const sleep = () => this.time.sleep(KEYGUARD_POLL_MS)
    const appearBy = this.time.now() + (closing ? KEYGUARD_APPEAR_MS : 0)
    let keyguard = await read()
    while (!keyguard?.showing && this.time.now() < appearBy) {
      await sleep()
      keyguard = await read()
    }
    if (!keyguard?.showing) return
    if (keyguard.secure) {
      logger.info('posture: the change put up a secure keyguard, which is left for the credential')
      return
    }
    await this.deps.adb.dismissKeyguard(serial).catch((e: unknown) => logger.warn(`could not dismiss the keyguard: ${(e as Error).message}`))
    const goneBy = this.time.now() + KEYGUARD_DISMISS_MS
    while (this.time.now() < goneBy) {
      if ((await read())?.showing === false) {
        logger.info('posture: dismissed the keyguard the change put up')
        return
      }
      await sleep()
    }
    logger.warn(`posture: the keyguard the change put up was still showing ${KEYGUARD_DISMISS_MS}ms after dismissing it`)
  }

  /**
   * Put the panel back into the orientation the tester was already in.
   *
   * **Each panel remembers its own rotation, and a person does not think of it that way.** Folding
   * a device held sideways and unfolding it gives you the inner panel's last rotation, not the one
   * you were just looking at — so a landscape session came back landscape only by coincidence, and
   * a portrait one came back landscape. Carrying the rotation across makes the posture control
   * change one thing at a time, which is what a physical hinge does.
   *
   * The rotation is re-applied rather than pre-set: the panels swap during the change, and a lock
   * written before it is overwritten by whatever the incoming panel had.
   *
   * **Off the critical path, and it still settles.** It needs the rotation the *incoming* panel
   * settled on, which a single reading taken mid-fold gets wrong. That duplicates the settling the
   * frame-driven reconcile is doing at the same moment; sharing one would mean waiting on that
   * reconcile's completion, and the duplicate is now background work that delays nothing a viewer
   * sees. Left deliberately rather than by omission.
   */
  private async carryRotation(session: FoldedSession | null, serial: string, before: Degrees | null): Promise<void> {
    // Not on gRPC: its viewer draws the body, which a fold does not move, and Android picks the new panel's
    // rotation from the sensor; carrying a lock across is what made apps stop following the body.
    // **On an emulator, only a scrcpy session carries a lock** — the one backend whose viewer toggles. Asked as "is it
    // scrcpy", not "is it gRPC": a gRPC stream that is restarting has no client for a moment, and an emulator with
    // no session streams over gRPC when it next streams; both draw the body, and a lock there is what made apps stop
    // following it. A real device has no body and keeps the carry.
    if (before === null) return
    if (serial.startsWith('emulator-') && !session?.backend.scrcpySession) return
    const after = await this.deps.settled.read(serial)
    if (!after || after.rotation === before) return
    // Asked again after the settling read: a boot can replace scrcpy with gRPC in that second, after its
    // `DeviceRotation` has freed the lock this would write back.
    if (serial.startsWith('emulator-') && !session?.backend.scrcpySession) return
    const quarter = (before / 90) as 0 | 1 | 2 | 3
    logger.info(`posture: carrying rotation ${before} across`)
    await this.deps.adb.setRotation(serial, quarter)
      .then(() => { if (session) this.deps.rotation.lockWritten(session.deviceId, serial) })
      .catch((e: unknown) => logger.warn(`could not carry the rotation across: ${(e as Error).message}`))
    // **And say so, for the same reason `input:rotate` does.** A rotation changes the correction
    // the viewer applies but not the frame's dimensions — the capture is the skin, which does not
    // move — so nothing in the stream reveals it, and an idle screen sends no frame either. It
    // also leaves the screen's `rotation` stale, which is what `toDevicePx` maps every tap through. The
    // report had already gone out by now, so without this the picture is shown a quarter turn out
    // until the watcher's next tick, and taps land there too.
    await session?.screen.refresh(serial)
  }
}
