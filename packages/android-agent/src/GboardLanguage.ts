import type { DeviceKeyboardSetDone, DeviceKeyboardSetError, DeviceKeyboardSetReplyBody } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import { LANGUAGE_SWITCH_KEYS } from './KeyPresses.js'

// A keyboard set up with more languages than this is not turned all the way round; the read comes back to where it
// started well before then on the two- and three-language keyboards QA devices carry.
const KEYBOARD_LANGUAGES_MAX = 8
// Gboard redraws its title after a switch within a frame or two; the read that follows takes ~1 s anyway.
const KEYBOARD_SWITCH_SETTLE_MS = 300

export interface GboardLanguageDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'imeWindow' | 'readFocused' | 'sendKeyCombination'>
  send(reply: DeviceKeyboardSetDone | DeviceKeyboardSetError): void
}

/** The language of an emulator's keyboard (`device:keyboard-set`). It keeps nothing between requests. */
export class GboardLanguage {
  constructor(private readonly deps: GboardLanguageDeps, private readonly sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))) {}

  set(deviceId: string | undefined, { sessionId, requestId, payload }: { sessionId: string; requestId: string; payload?: unknown }): void {
    const respond = (body: DeviceKeyboardSetReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    const serial = deviceId === undefined ? undefined : this.deps.adb.getSerial(deviceId)
    if (!serial) {
      respond({ type: 'device:keyboard-set-error', reason: 'failed', message: 'No booted device' })
      return
    }
    this.turnTo(serial, (payload as { keyboard?: unknown } | undefined)?.keyboard as string | undefined)
      .then(respond)
      .catch((e: unknown) => respond({
        type: 'device:keyboard-set-error', reason: 'failed', message: e instanceof Error ? e.message : String(e),
      }))
  }

  /**
   * Put Gboard in the language `target` names (its window title, as a recording read it) for a replay (#1135). Gboard's
   * language is its own setting, out of reach of `settings` and `ime` (measured), so it is read off the keyboard's
   * window and turned with Shift+Space until it matches — which needs the keyboard up. With no `target` there is
   * nothing to aim for: which language Gboard lists first cannot be read.
   */
  private async turnTo(serial: string, target: string | undefined): Promise<DeviceKeyboardSetReplyBody> {
    if (target === undefined) {
      return { type: 'device:keyboard-set-error', reason: 'unsupported', message: 'Android sets the keyboard language only to a named one' }
    }
    const ime = await this.deps.adb.imeWindow(serial)
    if (!ime?.shown) {
      return { type: 'device:keyboard-set-error', reason: 'keyboard-hidden', message: 'The keyboard is not up, so its language cannot be read' }
    }
    const languageNow = async () => (await this.deps.adb.readFocused(serial).catch(() => null))?.language
    const start = await languageNow()
    let now = start
    for (let turn = 0; now !== undefined && turn < KEYBOARD_LANGUAGES_MAX; turn++) {
      if (now === target) return { type: 'device:keyboard-set-done' }
      const pressed = await this.deps.adb.sendKeyCombination(serial, [...LANGUAGE_SWITCH_KEYS])
      if (!pressed) return { type: 'device:keyboard-set-error', reason: 'unsupported', message: 'Switching the keyboard language needs Android 13 or later' }
      await this.sleep(KEYBOARD_SWITCH_SETTLE_MS)
      now = await languageNow()
      if (now === start) break
    }
    if (now === target) return { type: 'device:keyboard-set-done' }
    return {
      type: 'device:keyboard-set-error',
      reason: 'failed',
      message: now === undefined ? 'The keyboard\'s language could not be read' : `The keyboard does not offer ${target}`,
    }
  }
}
