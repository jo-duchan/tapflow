import { createLogger, PlatformError } from '@tapflowio/agent-core'
import type { AdbWrapper } from './AdbWrapper.js'
import type { RotationLockMemory } from './avdConfig.js'
import type { SessionBackend } from './SessionBackend.js'
import type { SessionScreen } from './SessionScreen.js'

const logger = createLogger('android-agent')

type Degrees = 0 | 90 | 180 | 270

// `emu rotate` lands at once (the next gRPC frame came 53 ms later, measured); the console read that confirms it
// is tens of ms. The stop is for an emulator that took the command and did not turn.
const BODY_TURN_POLL_MS = 50
const BODY_TURN_SETTLE_MS = 2_000

/** A viewer's turn: a quarter turn, or an older dashboard's target, or neither for its toggle (#910). */
export interface RotateRequest {
  orientation?: 'portrait' | 'landscape'
  direction?: 'clockwise' | 'counterclockwise'
}

/** The device of a session. */
export interface RotatedDevice {
  deviceId: string
  screen: Pick<SessionScreen, 'body' | 'landscape' | 'refresh'>
  backend: Pick<SessionBackend, 'grpcClient'>
}

export interface DeviceRotationDeps {
  adb: Pick<AdbWrapper, 'freeRotation' | 'getUserRotation' | 'readBodyRotation' | 'rotateBodyClockwise' | 'setRotation'>
  /** Which AVDs tapflow has freed of a rotation lock. */
  lock: RotationLockMemory
}

/**
 * Turning a device: what a viewer asks for, and standing one up for a boot or a run. An emulator's body is turned through
 * its console. A real device, and for a viewer's toggle an emulator streaming without gRPC, is locked to a rotation instead.
 *
 * **One per agent, and every turn of a device goes through its one queue here**, whoever asks. It outlives a relay
 * reconnect with the turns already in it. A lock a fold carries across is `DevicePostures`'s to write, outside the queue, and
 * it says so here (`lockWritten`).
 */
export class DeviceRotation {
  /**
   * One queue of rotation commands per device (#910). Each `setRotation` is its own `adb` process, so
   * two sent back to back can land in either order, and a held ⌘⇧O or a boot reset racing the first
   * press would leave the device on the earlier target. Keyed here rather than on `DeviceState`
   * because a re-register replaces the states while a command already in flight keeps running — the
   * boot reset that follows has to queue behind it, not start fresh beside it.
   */
  private readonly queues = new Map<string, Promise<void>>()

  constructor(
    private readonly deps: DeviceRotationDeps,
    private readonly time = { now: () => Date.now(), sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) },
  ) {}

  /**
   * A viewer's turn. The viewer owns rotation intent locally (CSS); here we only ask the device to
   * rotate so rotation-capable apps re-layout. user_rotation=3 = canonical landscape
   * (home-left/punch-right). Portrait-locked apps ignore it — the viewer's CSS handles
   * their cosmetic rotation.
   *
   * **A target when the viewer sends one, a toggle when it does not** (#910) — an older
   * dashboard's. `landscape` is read when the step runs, not when it was queued, and written
   * only once the device took it: a step queued behind another toggles from what that one
   * applied, and a failed one leaves the memory where the device still is. The session, too, is the one there when the step
   * runs (`current`).
   */
  turn(deviceId: string, serial: string, request: RotateRequest | undefined, current: () => RotatedDevice): Promise<void> {
    const target = request?.orientation
    return this.enqueue(deviceId, async () => {
      const live = current()
      // **Body mode (gRPC): turn the emulator's body**, a quarter at a time from where it is read to be held —
      // a `direction`, or an older viewer's target, met by either landscape since that viewer stands the picture
      // up by `streamRotation` whichever it is. No lock: the app follows the body if it supports the turn.
      //
      // **A `direction` is a body turn even with no gRPC client** — the gap while a stream restarts, or a step
      // that ran after its session was cleaned up. Only a viewer drawing the body sends one, and the toggle below
      // would answer it with `wm user-rotation lock`, the state this model exists to remove. The console needs
      // no gRPC. A device with no body has nothing to turn.
      const bodyTurn = !!live.backend.grpcClient || (request?.direction !== undefined && serial.startsWith('emulator-'))
      if (!bodyTurn && request?.direction !== undefined) {
        logger.warn(`rotate ${serial}: a ${request.direction} turn for a device with no body to turn, ignoring`)
        return
      }
      if (bodyTurn) {
        const held = await this.deps.adb.readBodyRotation(serial).catch(() => null) ?? live.screen.body
        if (held === null) { logger.warn(`rotate ${serial}: could not read where the body is, not turning`); return }
        const landscape = held === 90 || held === 270
        const want = request?.direction === 'clockwise' ? (held + 90) % 360
          : request?.direction === 'counterclockwise' ? (held + 270) % 360
          : target === 'portrait' ? (held === 0 ? null : 0)
          : target === 'landscape' ? (landscape ? null : 90)
          : (landscape ? 0 : 90)
        if (want !== null) await this.turnBodyTo(live, serial, want as Degrees)
      } else {
        const next = target ? target === 'landscape' : !live.screen.landscape
        await this.deps.adb.setRotation(serial, next ? 3 : 0)
        live.screen.landscape = next
        this.lockWritten(live.deviceId, serial)
      }
      // **Report it, rather than leaving it to the watcher's next tick.** The viewer releases its turn
      // when a chrome says the body got there (`bodyRotation`), and the display's rotation follows the
      // body a few hundred milliseconds later; this pass reports both without waiting for the watcher.
      // **Outside the queue.** Settling samples the display until it holds still — 0.6s at best,
      // 3.6s at worst — and the next rotation, or a boot waiting to stand the device up, must not
      // wait on that. The screen coalesces its passes, so a later pass still runs.
      void live.screen.refresh(serial)
        .catch((e: unknown) => { logger.warn(`rotate: could not re-read the screen: ${(e as Error).message}`) })
    })
  }

  /**
   * Before a stream's first frame. An emulator turns its **body** (console only — no gRPC needed): its rotation lock is
   * freed once per AVD, and the body is stood up only when `upright` — the orientation is otherwise the device's. A real
   * device keeps #910's stand-up of a locked rotation.
   */
  beforeFirstFrame(device: RotatedDevice, serial: string, upright: boolean): Promise<void> {
    return this.enqueue(device.deviceId, () => (serial.startsWith('emulator-')
      ? this.prepareBody(device, serial, upright)
      : this.uprightOnBoot(serial)))
  }

  /** Stand an emulator's body up, wherever it is held. */
  standUp(device: RotatedDevice, serial: string): Promise<void> {
    return this.enqueue(device.deviceId, async () => { await this.turnBodyTo(device, serial, 0) })
  }

  /**
   * An emulator's body turned upright for `device:run-reset`, as a run's boot leaves it, and the viewer told as a turn
   * from `input:rotate` is. Queued with the rotations, and failing the step when the turn fails or the body cannot be
   * read, which the queue alone would only log.
   */
  async standUpHeld(device: RotatedDevice, serial: string, isStale: () => boolean): Promise<void> {
    let failure: unknown
    await this.enqueue(device.deviceId, async () => {
      if (isStale()) return
      try {
        if ((await this.turnBodyTo(device, serial, 0)) !== 0) throw new PlatformError('the body could not be read or did not turn upright')
      } catch (e) {
        failure = e
        return
      }
      void device.screen.refresh(serial)
        .catch((e: unknown) => { logger.warn(`run reset: could not re-read the screen: ${(e as Error).message}`) })
    })
    if (failure !== undefined) throw failure
  }

  /** tapflow just wrote a rotation lock. On an emulator that makes the lock tapflow's again, so the AVD is
   *  forgotten and the next gRPC session frees it (`RotationLockMemory`). A real device has no AVD to remember. */
  lockWritten(deviceId: string, serial: string): void {
    if (!serial.startsWith('emulator-')) return
    try { this.deps.lock.forget(deviceId.replace(/^avd:/, '')) } catch (e) {
      logger.warn(`could not forget freeing ${deviceId}'s rotation lock: ${(e as Error).message}`)
    }
  }

  /**
   * An emulator's boot: free the rotation lock the first time tapflow sees the AVD (earlier versions wrote one;
   * a person's later lock is theirs — `RotationLockMemory`), stand the body up when `upright`, and read where it
   * is held so the first chrome can say so. Best-effort: a failed step leaves the device as it was.
   */
  private async prepareBody(device: RotatedDevice, serial: string, upright: boolean): Promise<void> {
    const avd = device.deviceId.replace(/^avd:/, '')
    if (!this.deps.lock.freed(avd)) {
      const freed = await this.deps.adb.freeRotation(serial).then(() => true, (e: unknown) => {
        logger.warn(`could not free the rotation lock on ${avd}: ${(e as Error).message}`)
        return false
      })
      // Apart from the free: a marker that cannot be written is not a lock that stayed, and saying so would send
      // someone after the wrong problem. The cost is freeing it again next time, a person's later lock with it.
      if (freed) {
        logger.info(`rotation: freed the rotation lock on ${avd} (once per AVD)`)
        try { this.deps.lock.markFreed(avd) } catch (e) {
          logger.warn(`freed the rotation lock on ${avd}, but could not remember it beside the AVD: ${(e as Error).message}`)
        }
      }
    }
    if (upright) await this.turnBodyTo(device, serial, 0)
    else device.screen.body = await this.deps.adb.readBodyRotation(serial).catch(() => null)
  }

  /**
   * Turn an emulator's body to `want`, a quarter clockwise at a time (`emu rotate` is relative), **from a fresh
   * reading** and confirming each step — a remembered start is what #910 was, and a lost step is put right by
   * the next turn's read. Returns where the body ended up, also kept in the session's screen (`body`).
   */
  private async turnBodyTo(device: RotatedDevice, serial: string, want: Degrees): Promise<Degrees | null> {
    let held = await this.deps.adb.readBodyRotation(serial).catch(() => null)
    if (held === null) { logger.warn(`rotate ${serial}: could not read where the body is, not turning`); return null }
    for (let steps = ((want - held + 360) % 360) / 90; steps > 0; steps--) {
      const next = ((held + 90) % 360) as Degrees
      await this.deps.adb.rotateBodyClockwise(serial)
      const deadline = this.time.now() + BODY_TURN_SETTLE_MS
      let read: Degrees | null = held
      while (read !== next && this.time.now() < deadline) {
        await this.time.sleep(BODY_TURN_POLL_MS)
        read = await this.deps.adb.readBodyRotation(serial).catch(() => null)
      }
      if (read !== next) { logger.warn(`rotate ${serial}: asked for ${next}, body reads ${read ?? 'unreadable'}`); held = read ?? held; break }
      held = next
    }
    device.screen.body = held
    return held
  }

  /**
   * Stand a device up for a new session (#910): a fresh viewer always starts portrait, so a device
   * left turned by an earlier session — or by one whose undo never arrived, as on a reload — would
   * otherwise stream sideways under an upright frame. Only a device that is already **locked** to a
   * turn is touched: `wm user-rotation lock` is persistent device state, and writing one onto an
   * auto-rotating AVD would take auto-rotate away from it outside tapflow too (see `DevicePostures.unfoldForBoot`).
   * Replacing one lock with another takes nothing away. An unreadable lock is left alone.
   */
  private async uprightOnBoot(serial: string): Promise<void> {
    const lock = await this.deps.adb.getUserRotation(serial)
    if (lock.mode !== 'lock' || lock.rotation === 0) return
    logger.info(`rotation: standing the device up from lock ${lock.rotation}`)
    await this.deps.adb.setRotation(serial, 0)
  }

  /** Run `step` after every rotation already queued for this device. A failing step is logged and does
   *  not stop the ones behind it.
   *
   *  **No timeout, unlike iOS.** A hung `adb` would hold this device's queue and the boot waiting on it.
   *  The boot already awaits other `adb` calls with none (`DevicePostures.unfoldForBoot`), and bounding them means a
   *  timeout on `AdbRunner.exec` for every caller — a change to make once a hang has been seen. */
  private enqueue(deviceId: string, step: () => Promise<void>): Promise<void> {
    const next = (this.queues.get(deviceId) ?? Promise.resolve())
      .then(step)
      .catch((e: unknown) => { logger.warn(`rotate failed: ${(e as Error).message}`) })
    this.queues.set(deviceId, next)
    void next.then(() => { if (this.queues.get(deviceId) === next) this.queues.delete(deviceId) })
    return next
  }
}
