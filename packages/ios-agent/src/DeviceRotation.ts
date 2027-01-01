import { createLogger, PlatformError } from '@tapflowio/agent-core'
import type { FoldableDevices } from './FoldableDevices.js'
import type { OfferedDevices } from './OfferedDevices.js'
import { ROTATE_SETTLE_MS, turned, type DeviceOrientation, type PhysicalOrientation } from './PhysicalOrientation.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')

// `rotation-helper` takes UIInterfaceOrientation's names, whose landscapes are the device's the other way round:
// what it calls `landscapeRight` devicectl reads back as `landscapeLeft` (measured, Xcode 27 host, iOS 26.5).
const PURPLE_ARGS: Record<DeviceOrientation, 'portrait' | 'landscapeLeft' | 'landscapeRight' | 'portraitUpsideDown'> = {
  portrait: 'portrait', landscapeRight: 'landscapeLeft', portraitUpsideDown: 'portraitUpsideDown', landscapeLeft: 'landscapeRight',
}

/** A viewer's turn: a quarter turn, or an older dashboard's target, or neither for its toggle (#910). */
export interface RotateRequest {
  orientation?: 'portrait' | 'landscape'
  direction?: 'clockwise' | 'counterclockwise'
}

export interface DeviceRotationDeps {
  simctl: Pick<SimctlWrapper, 'rotate'>
  physical: Pick<PhysicalOrientation, 'read' | 'last' | 'note' | 'await'>
  devices: Pick<OfferedDevices, 'isMultiPanel'>
  foldables: Pick<FoldableDevices, 'turnHeld'>
  /** A turn of a multi-panel device is over, taken or not, unless it threw: its viewers are shown it as it is now. */
  onFoldableTurned(deviceId: string): void
  /** The same for a single-panel one. */
  onSingleTurned(deviceId: string): void
}

/**
 * Turning a device: what a viewer asks for, and standing one up for a boot or a run. A multi-panel device turns through
 * its helper (`FoldableDevices.turnHeld`), a single-panel one through Purple.
 *
 * **One per agent, and every turn of a device goes through its one queue here**, whoever asks. It outlives a relay
 * reconnect with the turns already in it.
 */
export class DeviceRotation {
  /**
   * One queue of rotations per device (#910). Each is its own helper process, so two sent back to back
   * can land in either order, and a held ⌘⇧O or the boot reset racing the first press would leave the
   * simulator on the earlier target. Keyed here rather than on `DeviceState` because a re-register
   * replaces the states while a rotation already in flight keeps running — the boot reset that follows
   * has to queue behind it, not start fresh beside it.
   */
  private readonly queues = new Map<string, Promise<void>>()

  constructor(private readonly deps: DeviceRotationDeps) {}

  /** A viewer's turn. Where the device is held is read when the step runs, not when it was queued: one behind another
   *  turns from where that one left it. */
  turn(deviceId: string, request: RotateRequest | undefined): Promise<void> {
    return this.enqueue(deviceId, async () => {
      if (this.deps.devices.isMultiPanel(deviceId)) {
        await this.deps.foldables.turnHeld(deviceId, request?.direction, request?.orientation)
        this.deps.onFoldableTurned(deviceId)
        return
      }
      await this.turnSingle(deviceId, request?.direction, request?.orientation)
      this.deps.onSingleTurned(deviceId)
    })
  }

  /** Before a single-panel device's first frame says where it is held: stood up `forRun`, whatever it reads; otherwise read,
   *  and stood up only when there is no reading and nothing remembered. */
  beforeFirstFrame(deviceId: string, forRun: boolean): Promise<void> {
    return this.enqueue(deviceId, async () => {
      if (forRun || !(await this.heldSingle(deviceId))) await this.sendUpright(deviceId)
    })
  }

  /** Stand a single-panel device up, wherever it is held. */
  standUp(deviceId: string): Promise<void> {
    return this.enqueue(deviceId, async () => { await this.sendUpright(deviceId) })
  }

  /** Stand a multi-panel device up, unless its boot went stale while this waited. Its viewers are the caller's to tell. */
  standUpFoldable(deviceId: string, isStale: () => boolean): Promise<void> {
    return this.enqueue(deviceId, async () => {
      if (!isStale()) await this.deps.foldables.turnHeld(deviceId, undefined, 'portrait', isStale)
    })
  }

  /**
   * A held device turned upright for `device:run-reset`, the way a run's boot leaves it, and the viewer told. Queued with
   * the rotations as the boot's is, and failing the step when the turn fails, which the queue alone would only log.
   */
  async standUpHeld(deviceId: string, isStale: () => boolean): Promise<void> {
    let failure: unknown
    await this.enqueue(deviceId, async () => {
      if (isStale()) return
      try {
        if (this.deps.devices.isMultiPanel(deviceId)) {
          await this.deps.foldables.turnHeld(deviceId, undefined, 'portrait', isStale)
          this.deps.onFoldableTurned(deviceId)
        } else {
          await this.turnSingle(deviceId, undefined, 'portrait')
          this.deps.onSingleTurned(deviceId)
        }
        // Read back: both turns only log a turn that did not take (no helper, a refusal, no settle), and the report
        // would then call a device still on its side upright (pre-PR review of #1139).
        const now = (await this.deps.physical.read(deviceId).catch(() => null)) ?? this.deps.physical.last(deviceId)
        if (now !== 'portrait') throw new PlatformError(`the device did not turn upright (${now ?? 'unread'})`)
      } catch (e) {
        failure = e
      }
    })
    if (failure !== undefined) throw failure
  }

  /**
   * Where a single-panel device is held: read (devicectl on Xcode 27, the guest helper before — see
   * `defaultPhysicalOrientationNative`), else the last known — the last reading, or what tapflow last set on a
   * host where neither source answers. Read every time, never marked unreadable: one failure right after a
   * boot would otherwise have left the device on memory for the life of the agent (review finding).
   */
  private async heldSingle(deviceId: string): Promise<DeviceOrientation | null> {
    return (await this.deps.physical.read(deviceId)) ?? this.deps.physical.last(deviceId)
  }

  /** Turn a device nobody can say the orientation of upright, so there is one to turn from. */
  private async sendUpright(deviceId: string): Promise<DeviceOrientation> {
    await this.deps.simctl.rotate(deviceId, PURPLE_ARGS.portrait)
    this.deps.physical.note(deviceId, 'portrait')
    return 'portrait'
  }

  /**
   * Turn a single-panel device, through Purple: a quarter turn `direction` from where it is held, or an older
   * viewer's `target`. **That viewer draws landscape as 270**, so `landscape` means exactly `landscapeLeft` —
   * the other landscape would show it upside down — and is met only there; `portrait` means upright. A device
   * whose orientation cannot be read or remembered (an agent restarted under it) is stood up first.
   */
  private async turnSingle(deviceId: string, direction?: 'clockwise' | 'counterclockwise', target?: 'portrait' | 'landscape'): Promise<void> {
    const held = (await this.heldSingle(deviceId)) ?? (await this.sendUpright(deviceId))
    const want: DeviceOrientation | null = direction ? turned(held, direction)
      : target === 'portrait' ? (held === 'portrait' ? null : 'portrait')
      : target === 'landscape' ? (held === 'landscapeLeft' ? null : 'landscapeLeft')
      : (held === 'portrait' ? 'landscapeLeft' : 'portrait')
    if (!want) return
    await this.deps.simctl.rotate(deviceId, PURPLE_ARGS[want])
    // Read back once; a host that cannot read at all remembers what it set instead of waiting out the settle.
    const back = await this.deps.physical.read(deviceId)
    if (!back) { this.deps.physical.note(deviceId, want); return }
    if (back !== want && !(await this.deps.physical.await(deviceId, (o) => o === want, ROTATE_SETTLE_MS))) {
      logger.warn(`rotate ${deviceId}: asked for ${want}, still ${this.deps.physical.last(deviceId) ?? 'unread'} after ${ROTATE_SETTLE_MS}ms`)
    }
  }

  /** Run `step` after every rotation already queued for this device. A failing step is logged and does
   *  not stop the ones behind it. */
  private enqueue(deviceId: string, step: () => Promise<void>): Promise<void> {
    const next = (this.queues.get(deviceId) ?? Promise.resolve())
      .then(step)
      .catch((e: unknown) => { logger.error('rotate failed:', e) })
    this.queues.set(deviceId, next)
    void next.then(() => { if (this.queues.get(deviceId) === next) this.queues.delete(deviceId) })
    return next
  }
}
