import { createLogger, type createKeyedSerialQueue } from '@tapflowio/agent-core'
import type { DeviceKeyboardSetReply, DeviceKeyboardSetReplyBody } from '@tapflowio/protocol'
import { firstLine, type SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')

/** A session, for the keyboards of its device. */
export interface KeyboardSession {
  deviceId: string
  sessionId: string
}

export interface SimulatorKeyboardsDeps {
  simctl: Pick<SimctlWrapper, 'syncKeyboardsFromLanguages' | 'setKeyboardLanguage' | 'resetKeyboardLanguage'>
  /** The session's device when it is up, asked of simctl when the agent does not know. */
  deviceFor(sessionId: string): Promise<string | undefined>
  /** The queue run resets go through too, one at a time per device. */
  replayPrep: ReturnType<typeof createKeyedSerialQueue>
  send(reply: DeviceKeyboardSetReply): void
}

/**
 * The input languages a simulator's keyboards have: the list a boot writes from the device's languages, the one a replay
 * starts in, and putting the first one back.
 *
 * **One per agent.** What it keeps, a boot's sync and the resets asked for before one, outlives a relay reconnect.
 */
export class SimulatorKeyboards {
  /** Each device's keyboard sync from its last boot, so a reset waits for the keyboards it reads (#1134). */
  private readonly syncs = new Map<string, Promise<void>>()
  /** Sessions whose keyboard reset arrived before their device was up; the boot does it once the sync is done. */
  private readonly resetsOwed = new Set<string>()

  constructor(private readonly deps: SimulatorKeyboardsDeps) {}

  /** A boot is over: write the device's keyboards from its languages, and do the reset asked for meanwhile. Not waited for. */
  afterBoot({ deviceId, sessionId }: KeyboardSession): void {
    const sync = this.deps.simctl.syncKeyboardsFromLanguages(deviceId).catch((e) => {
      logger.error('syncKeyboardsFromLanguages failed:', e)
    })
    this.syncs.set(deviceId, sync)
    if (this.resetsOwed.delete(sessionId)) void this.putBack(deviceId)
  }

  /** The device went down: the next boot syncs anew. */
  forget(deviceId: string): void {
    this.syncs.delete(deviceId)
  }

  /** `device:keyboard-set`: the replay's starting language, or the device's first when none is given. */
  async set({ sessionId, requestId, keyboard }: { sessionId: string; requestId: string; keyboard?: string }): Promise<void> {
    // `deviceFor`, not the `booted` flag: a relay reconnect clears the flag while the simulator runs on, and a
    // replay would then start without the recorded keyboard.
    // Behind a run reset in flight on the device: its own keyboard reset would otherwise land after this and undo it.
    const deviceId = await this.deps.deviceFor(sessionId)
    const body: DeviceKeyboardSetReplyBody = deviceId === undefined
      ? { type: 'device:keyboard-set-error', reason: 'failed', message: 'No booted device' }
      : await this.deps.replayPrep(deviceId, () => this.choose(deviceId, keyboard))
    this.deps.send({ ...body, sessionId, requestId })
  }

  /** `device:keyboard-reset`: at once on a device that is up, else once its boot has synced. */
  reset(sessionId: string, device: { deviceId: string; boots: { booted: boolean } } | undefined): void {
    if (!device?.boots.booted) { this.resetsOwed.add(sessionId); return }
    void this.putBack(device.deviceId)
  }

  /**
   * Put the device's keyboard in a replay's starting language (#1135), after the boot's keyboard sync has written the
   * list it is chosen from. Answered once the daemon has restarted; the app takes it when it is next launched, which a
   * replay does after this (measured: a running app keeps its language).
   */
  private async choose(deviceId: string, keyboard: string | undefined): Promise<DeviceKeyboardSetReplyBody> {
    await this.syncs.get(deviceId)
    try {
      if (await this.deps.simctl.setKeyboardLanguage(deviceId, keyboard)) return { type: 'device:keyboard-set-done' }
      return {
        type: 'device:keyboard-set-error', reason: 'failed',
        message: keyboard === undefined ? 'The device lists no keyboard' : `The device has no keyboard ${keyboard}`,
      }
    } catch (e) {
      // `firstLine`: a failed `simctl spawn` echoes the udid and its whole argv, and this reaches the dashboard.
      return { type: 'device:keyboard-set-error', reason: 'failed', message: firstLine(e) }
    }
  }

  /** Put the device's keyboard back to its first language, after the boot's keyboard sync has written the list it
   *  reads from. A running app keeps its language until it is launched again (measured). */
  private async putBack(deviceId: string): Promise<void> {
    await this.syncs.get(deviceId)
    await this.deps.simctl.resetKeyboardLanguage(deviceId).catch((e) => logger.error('resetKeyboardLanguage failed:', e))
  }
}
