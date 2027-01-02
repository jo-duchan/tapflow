import { createLogger } from '@tapflowio/agent-core'
import { isKeyName, type KeyName } from '@tapflowio/protocol/keys'
import type { AdbWrapper } from './AdbWrapper.js'
import type { InputOutcome } from './inputOutcome.js'

const logger = createLogger('android-agent')

// Android key codes held together by `input keycombination`.
const KEY_SHIFT_LEFT = '59'
const KEY_SPACE = '62'
const KEY_CTRL_LEFT = '113'
const KEY_ALT_LEFT = '57'
/** What Gboard takes for its next language, on Android 13 and later. */
export const LANGUAGE_SWITCH_KEYS: readonly string[] = [KEY_SHIFT_LEFT, KEY_SPACE]

/** Every key on protocol's `KEY_NAMES` that an Android key code presses (`KeyEvent.KEYCODE_*`). Caps Lock and Lang1
 *  switch the keyboard's language instead, and Lang2 (Hanja) has none: those answer otherwise. */
const ANDROID_KEYCODES: Readonly<Partial<Record<KeyName, string>>> = {
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`Key${String.fromCharCode(65 + i)}`, String(29 + i)])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Digit${i}`, String(7 + i)])),
  Enter: '66', Escape: '111', Backspace: '67', Tab: '61', Space: '62',
  Minus: '69', Equal: '70', BracketLeft: '71', BracketRight: '72', Backslash: '73', Semicolon: '74', Quote: '75',
  Backquote: '68', Comma: '55', Period: '56', Slash: '76',
  F1: '131', F2: '132', F3: '133', F4: '134', F5: '135', F6: '136',
  F7: '137', F8: '138', F9: '139', F10: '140', F11: '141', F12: '142',
  Delete: '112', Home: '122', End: '123', PageUp: '92', PageDown: '93',
  ArrowRight: '22', ArrowLeft: '21', ArrowDown: '20', ArrowUp: '19',
  NumpadDivide: '154', NumpadMultiply: '155', NumpadSubtract: '156', NumpadAdd: '157', NumpadEnter: '160',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Numpad${i}`, String(144 + i)])),
  NumpadDecimal: '158',
  ControlLeft: '113', ShiftLeft: '59', AltLeft: '57', MetaLeft: '117',
  ControlRight: '114', ShiftRight: '60', AltRight: '58', MetaRight: '118',
}
/** The punctuation keys, as typed and with Shift. */
const PUNCTUATION: Readonly<Record<string, [string, string]>> = {
  Minus: ['-', '_'], Equal: ['=', '+'], BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
  Semicolon: [';', ':'], Quote: ["'", '"'], Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'], Backquote: ['`', '~'],
}
/** A key that types a character: typed as one, and held with a chord as its key code. The keypad's digits and point
 *  are among them: Android's Num Lock is off, so their key codes move the caret (Numpad7 is Home, measured on API 34)
 *  where a Mac and iOS type the digit. */
const isCharacterKey = (code: string): boolean =>
  /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|NumpadDecimal)$/.test(code) || Object.hasOwn(PUNCTUATION, code)
/** The keys that pressed with Meta dropped before #1126 (Cmd+Enter is the bare Enter that submits a field), and still
 *  do. A key mapped since holds Meta as Ctrl, so a combination is pressed as asked or refused, never sent short. */
const META_DROPPED: ReadonlySet<string> = new Set([
  'Backspace', 'Enter', 'Tab', 'Space', 'Escape', 'Delete',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
])
/** Keys Shift does not change, pressed bare where the device cannot hold Shift (below Android 13). */
const SHIFT_KEEPS_MEANING: ReadonlySet<string> = new Set(['Space', 'Enter', 'Backspace', 'Delete', 'Escape'])

/** Presses one key on an emulator, with what is held with it. It keeps nothing between keys. */
export class KeyPresses {
  constructor(private readonly adb: Pick<AdbWrapper, 'imeAction' | 'inputText' | 'sendKeyCombination' | 'sendKeyEvent'>) {}

  /**
   * `code` is one of protocol's `KEY_NAMES`, or `ImeAction`; `modifiers` the bits held with it. The answer is judged by what
   * was sent, not by whether anything threw: some keys resolve with nothing sent. Never rejects.
   */
  async press(serial: string, code: string, modifiers: number): Promise<InputOutcome> {
    // The field's own action (Done, Next, Search), which an Enter key event does not reach in an app that checks the
    // action it was given (#1135).
    if (code === 'ImeAction') {
      const result = await this.adb.imeAction(serial).catch(() => 'failed' as const)
      return result === 'ok' ? 'delivered' : result === 'unsupported' ? 'unsupported' : 'failed'
    }
    // A name tapflow does not know is the request's to fix, the same answer iOS gives (#1126). Before anything else:
    // `KeyQx` used to type "qx" and `Digit12` "12", both answered delivered.
    if (!isKeyName(code)) return 'unsupported'
    // The right-hand modifiers held as the left-hand ones: Android tells them apart, but no app means the side.
    const mods = (modifiers & 0x0f) | ((modifiers >> 4) & 0x0f)
    // Caps Lock switches the keyboard's language, as it does on a Mac and on iOS: Gboard takes Shift+Space for that,
    // and ignores the language-switch key code and Ctrl/Meta+Space (measured, API 34). Android 13+ (`keycombination`).
    // Lang1 (한/영) is the same key on a Korean keyboard, and on iOS.
    if ((code === 'CapsLock' || code === 'Lang1') && mods === 0) {
      return this.pressTogether(serial, [...LANGUAGE_SWITCH_KEYS])
    }
    const keycode = ANDROID_KEYCODES[code]
    // Hanja (Lang2), or Caps Lock held with something: no Android key does it.
    if (keycode === undefined) return 'device-lacks'
    const character = isCharacterKey(code)
    // Only on a caret key does a modifier change what the key means (#416): Shift+Arrow selects, where the bare arrow
    // moves. On a caret key Meta is held as Ctrl, as for the letter chords below: Android gives Meta+Arrow no editing
    // meaning (measured, API 36), and on a Mac viewer Cmd is the only way to reach word-wise movement — macOS takes
    // Ctrl+Arrow for Spaces, and the viewer keeps Option for pinch. On the keys that always dropped Meta it is dropped
    // still (`META_DROPPED`), so Cmd+Enter stays the bare Enter that submits a field; every other key holds it as Ctrl.
    const moves = /^(Arrow|Home$|End$|Page)/.test(code)
    const metaAsCtrl = moves || character || !META_DROPPED.has(code)
    const HELD: Array<[number, string]> = [[metaAsCtrl ? 0x01 | 0x08 : 0x01, KEY_CTRL_LEFT], [0x02, KEY_SHIFT_LEFT], [0x04, KEY_ALT_LEFT]]
    const held = HELD.filter(([bits]) => mods & bits).map(([, key]) => key)
    if (character) {
      const chord = (mods & (0x01 | 0x04 | 0x08)) !== 0
      // A character with Shift alone, or nothing, is typed: `input text` goes through the field as typing does.
      if (!chord) return this.typeCharacter(serial, code, (mods & 0x02) !== 0)
      // Copy, paste and cut have keys of their own, which every Android version presses.
      const CLIP: Record<string, string> = { KeyC: 'KEYCODE_COPY', KeyV: 'KEYCODE_PASTE', KeyX: 'KEYCODE_CUT' }
      if ((mods & 0x06) === 0 && Object.hasOwn(CLIP, code)) return this.dispatchKey(() => this.adb.sendKeyEvent(serial, CLIP[code]))
      // Any other chord is held as asked, Alt included (#1126): it used to be refused, or Alt dropped and the bare
      // character typed. Never the raw character: Ctrl+S typing "s" is the lie this answer exists to avoid. A keypad
      // digit or point is held as the digit or period: with Num Lock off its own key code is a caret key, and
      // Ctrl+NUMPAD_DOT would delete the next word.
      const chordKey = code === 'NumpadDecimal' ? '56' : code.startsWith('Numpad') ? String(7 + Number(code.slice(6))) : keycode
      return this.pressTogether(serial, [...held, chordKey])
    }
    // Shift+Space is a space, pressed bare on every version: Gboard takes the held combination as its language switch
    // (the Caps Lock path above relies on exactly that), so a capital typed with Shift still down would change language.
    if (held.length === 0 || (mods === 0x02 && code === 'Space')) return this.dispatchKey(() => this.adb.sendKeyEvent(serial, keycode))
    let pressed = false
    const outcome = await this.dispatchKey(async () => {
      pressed = await this.adb.sendKeyCombination(serial, [...held, keycode])
    })
    if (outcome !== 'delivered' || pressed) return outcome
    // The device cannot hold a modifier (Android below 13). Shift alone on a key it does not change — Shift+Space is a
    // space, Shift+Enter a newline — is pressed bare, as it always was. Anything else would press a different key from
    // the one asked for (Shift+Tab a Tab, Shift+Arrow a caret move), so nothing is pressed (#1126).
    if (mods === 0x02 && SHIFT_KEEPS_MEANING.has(code)) return this.dispatchKey(() => this.adb.sendKeyEvent(serial, keycode))
    return 'device-lacks'
  }

  /** Keys held together, `device-lacks` where the device cannot (below Android 13). */
  private async pressTogether(serial: string, keys: string[]): Promise<InputOutcome> {
    const pressed = await this.keyCombination(serial, keys)
    return pressed === null ? 'failed' : pressed ? 'delivered' : 'device-lacks'
  }

  /** A letter, digit or punctuation key typed as the character it makes, Shift applied. */
  private typeCharacter(serial: string, code: string, shift: boolean): Promise<InputOutcome> {
    let char: string
    if (code.startsWith('Key')) {
      const letter = code.slice(3)
      char = shift ? letter.toUpperCase() : letter.toLowerCase()
    } else if (code.startsWith('Numpad')) {
      // A keypad key types the same with Shift or without it.
      char = code === 'NumpadDecimal' ? '.' : code.slice(6)
    } else if (code.startsWith('Digit')) {
      const digit = code.slice(5)
      const shiftDigits: Record<string, string> = {
        '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
        '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
      }
      char = shift ? (shiftDigits[digit] ?? digit) : digit
    } else {
      const [plain, shifted] = PUNCTUATION[code]!
      char = shift ? shifted : plain
    }
    return this.dispatchKey(() => this.adb.inputText(serial, char))
  }

  /** `true` pressed, `false` the device cannot hold keys together (below Android 13), `null` the press errored. */
  private async keyCombination(serial: string, keys: string[]): Promise<boolean | null> {
    try {
      return await this.adb.sendKeyCombination(serial, keys)
    } catch (e) {
      logger.error('input keycombination failed:', e)
      return null
    }
  }

  private async dispatchKey(send: () => Promise<void>): Promise<InputOutcome> {
    try {
      await send()
      return 'delivered'
    } catch (e) {
      logger.error(`key dispatch failed: ${e instanceof Error ? e.message : String(e)}`)
      return 'failed'
    }
  }
}
