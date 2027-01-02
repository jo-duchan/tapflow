import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEY_NAMES } from '@tapflowio/protocol/keys'
import { KeyPresses } from '../KeyPresses'

// Every key and every chord, as what is sent to the device. What the viewer is told for each outcome is in
// `AndroidAgent.test.ts` ("input — keyboard", "input — key outcomes").

const SERIAL = 'emulator-5554'
const CTRL = 0x01, SHIFT = 0x02, ALT = 0x04, META = 0x08
const CHARACTERS = KEY_NAMES.filter((k) => /^(Key[A-Z]|Digit\d|Numpad\d|NumpadDecimal|Minus|Equal|Bracket.*|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/.test(k))
const LANGUAGE = ['CapsLock', 'Lang1', 'Lang2']
const OTHERS = KEY_NAMES.filter((k) => !CHARACTERS.includes(k) && !LANGUAGE.includes(k))
const CARET = OTHERS.filter((k) => /^(Arrow|Home$|End$|Page)/.test(k))

/** A device that can hold keys together, or not (below Android 13). */
function setup(holds = true) {
  const sent: string[] = []
  const adb = {
    imeAction: vi.fn(async (serial: string): Promise<'ok' | 'unsupported' | 'no-focus' | 'rejected' | 'failed'> => { sent.push(`${serial} ime`); return 'ok' }),
    inputText: vi.fn(async (serial: string, text: string) => { sent.push(`${serial} text ${text}`) }),
    sendKeyEvent: vi.fn(async (serial: string, key: string) => { sent.push(`${serial} key ${key}`) }),
    sendKeyCombination: vi.fn(async (serial: string, keys: string[]) => { sent.push(`${serial} hold ${keys.join('+')}`); return holds }),
  }
  const keys = new KeyPresses(adb as never)
  return { adb, sent, press: async (code: string, modifiers = 0) => { sent.length = 0; const outcome = await keys.press(SERIAL, code, modifiers); return [outcome, ...sent.map((s) => s.replace(`${SERIAL} `, ''))] } }
}

describe('KeyPresses', () => {
  let error: ReturnType<typeof vi.spyOn>
  beforeEach(() => { error = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('types every character key as its character, with Shift and without', async () => {
    const k = setup()
    const each = (codes: string[], plain: string, shifted = plain) => codes.map((code, i) => [code, [plain[i], shifted[i]]] as const)
    const digits = [...'0123456789'], letters = 'abcdefghijklmnopqrstuvwxyz'
    const expected = Object.fromEntries([
      ...each([...letters.toUpperCase()].map((c) => `Key${c}`), letters, letters.toUpperCase()),
      ...each(digits.map((d) => `Digit${d}`), '0123456789', ')!@#$%^&*('),
      ...each([...digits.map((d) => `Numpad${d}`), 'NumpadDecimal'], '0123456789.'),
      ...each(['Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash', 'Backquote'],
        "-=[]\\;',./`", '_+{}|:"<>?~'),
    ])
    const typed: Record<string, string[]> = {}
    for (const code of CHARACTERS) {
      typed[code] = []
      for (const modifiers of [0, SHIFT]) {
        const [outcome, command, ...more] = await k.press(code, modifiers)
        expect([outcome, more]).toEqual(['delivered', []])
        typed[code].push(command!.replace(/^text /, ''))
      }
    }
    expect(typed).toEqual(expected)
  })

  it.each([
    ['KeyA', 0, 'a'], ['KeyZ', SHIFT, 'Z'], ['KeyZ', SHIFT << 4, 'Z'], ['Digit1', SHIFT, '!'], ['Digit0', SHIFT, ')'], ['Digit9', SHIFT, '('],
    ['Minus', SHIFT, '_'], ['Quote', 0, "'"], ['Backquote', SHIFT, '~'], ['Numpad7', SHIFT, '7'], ['NumpadDecimal', 0, '.'],
  ])('types %s with %i as %s', async (code, modifiers, char) => {
    expect(await setup().press(code, modifiers)).toEqual(['delivered', `text ${char}`])
  })

  it('presses every other key bare on its key code', async () => {
    const k = setup()
    const pressed: Record<string, string> = {}
    for (const code of OTHERS) {
      const [outcome, command, ...more] = await k.press(code)
      expect([code, outcome, more]).toEqual([code, 'delivered', []])
      pressed[code] = command!.replace(/^key /, '')
    }
    expect(pressed).toEqual({
      Enter: '66', Escape: '111', Backspace: '67', Tab: '61', Space: '62',
      F1: '131', F2: '132', F3: '133', F4: '134', F5: '135', F6: '136', F7: '137', F8: '138', F9: '139', F10: '140', F11: '141', F12: '142',
      Delete: '112', Home: '122', End: '123', PageUp: '92', PageDown: '93', ArrowRight: '22', ArrowLeft: '21', ArrowDown: '20', ArrowUp: '19',
      NumpadDivide: '154', NumpadMultiply: '155', NumpadSubtract: '156', NumpadAdd: '157', NumpadEnter: '160',
      ControlLeft: '113', ShiftLeft: '59', AltLeft: '57', MetaLeft: '117', ControlRight: '114', ShiftRight: '60', AltRight: '58', MetaRight: '118',
    })
  })

  it('holds every character key with Ctrl on its own key code, a keypad one on the digit\'s or the period\'s', async () => {
    const k = setup()
    const code = (name: string) => /^Key/.test(name) ? 29 + name.charCodeAt(3) - 65 : /^(Digit|Numpad)\d/.test(name) ? 7 + Number(name.at(-1)) : ({
      Minus: 69, Equal: 70, BracketLeft: 71, BracketRight: 72, Backslash: 73, Semicolon: 74, Quote: 75, Backquote: 68, Comma: 55, Period: 56, NumpadDecimal: 56, Slash: 76,
    } as Record<string, number>)[name]
    for (const name of CHARACTERS.filter((c) => !['KeyC', 'KeyV', 'KeyX'].includes(c))) {
      expect([name, ...await k.press(name, CTRL)]).toEqual([name, 'delivered', `hold 113+${code(name)}`])
    }
  })

  it.each([
    [CTRL, '113+54'], [META, '113+54'], [CTRL | META, '113+54'], [ALT, '57+54'], [CTRL | SHIFT, '113+59+54'], [SHIFT | ALT, '59+57+54'],
    [CTRL | SHIFT | ALT | META, '113+59+57+54'], [CTRL << 4, '113+54'], [(META << 4) | SHIFT, '113+59+54'], [ALT << 4, '57+54'],
  ])('holds KeyZ with %i as %s, either side of the keyboard alike', async (modifiers, held) => {
    expect(await setup().press('KeyZ', modifiers)).toEqual(['delivered', `hold ${held}`])
  })

  it.each([['KeyC', 'KEYCODE_COPY'], ['KeyV', 'KEYCODE_PASTE'], ['KeyX', 'KEYCODE_CUT']])('presses %s with Ctrl or Meta on %s, and holds it with anything more', async (code, key) => {
    const k = setup()
    for (const modifiers of [CTRL, META, CTRL | META, CTRL << 4]) expect(await k.press(code, modifiers)).toEqual(['delivered', `key ${key}`])
    for (const modifiers of [ALT, CTRL | SHIFT, CTRL | ALT]) expect((await k.press(code, modifiers))[1]).toMatch(/^hold /)
  })

  it('holds Meta as Ctrl, except on the keys that always dropped it', async () => {
    const k = setup()
    const bare: string[] = []
    for (const code of OTHERS) {
      const [, command] = await k.press(code, META)
      if (command!.startsWith('key ')) bare.push(code)
      else expect(command).toMatch(/^hold 113\+\d+$/)
    }
    expect(bare.sort()).toEqual(['Backspace', 'Delete', 'Enter', 'Escape', 'F1', 'F10', 'F11', 'F12', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'Space', 'Tab'])
    for (const code of CARET) expect(await k.press(code, META | SHIFT)).toEqual(['delivered', expect.stringMatching(/^hold 113\+59\+\d+$/)])
  })

  it('presses Shift+Space bare, which held would switch the language', async () => {
    for (const holds of [true, false]) expect(await setup(holds).press('Space', SHIFT)).toEqual(['delivered', 'key 62'])
    expect(await setup().press('Space', SHIFT | CTRL)).toEqual(['delivered', 'hold 113+59+62'])
  })

  it('where keys cannot be held, presses bare only what Shift does not change', async () => {
    const k = setup(false)
    for (const code of OTHERS.filter((c) => c !== 'Space')) {
      const answer = await k.press(code, SHIFT)
      const [, held, bare] = answer
      expect(held).toMatch(/^hold 59\+/)
      if (['Enter', 'Backspace', 'Delete', 'Escape'].includes(code)) expect([code, answer]).toEqual([code, ['delivered', held, `key ${held!.slice('hold 59+'.length)}`]])
      else expect([code, answer[0], bare]).toEqual([code, 'device-lacks', undefined])
    }
    expect(await k.press('Enter', SHIFT | CTRL)).toEqual(['device-lacks', 'hold 113+59+66'])
    expect(await k.press('KeyA', CTRL)).toEqual(['device-lacks', 'hold 113+29'])
  })

  it.each(['CapsLock', 'Lang1'])('%s alone switches the language, and held with anything is a key Android lacks', async (code) => {
    expect(await setup().press(code)).toEqual(['delivered', 'hold 59+62'])
    expect(await setup(false).press(code)).toEqual(['device-lacks', 'hold 59+62'])
    for (const modifiers of [SHIFT, CTRL << 4]) expect(await setup().press(code, modifiers)).toEqual(['device-lacks'])
  })

  it('sends nothing for a key Android lacks, or a name tapflow does not know', async () => {
    const k = setup()
    expect(await k.press('Lang2')).toEqual(['device-lacks'])
    for (const code of ['KeyQx', 'Digit12', 'F13', 'constructor', '', 'keya']) expect([code, ...await k.press(code)]).toEqual([code, 'unsupported'])
  })

  it('presses the field\'s action, whatever is held', async () => {
    const k = setup()
    expect(await k.press('ImeAction', SHIFT)).toEqual(['delivered', 'ime'])
    for (const [result, outcome] of [['unsupported', 'unsupported'], ['no-focus', 'failed'], ['rejected', 'failed'], ['failed', 'failed']] as const) {
      k.adb.imeAction.mockResolvedValueOnce(result)
      expect((await k.press('ImeAction'))[0]).toBe(outcome)
    }
    k.adb.imeAction.mockRejectedValueOnce(new Error('gone'))
    expect((await k.press('ImeAction'))[0]).toBe('failed')
  })

  it.each([
    ['a character', 'KeyA', 0, 'inputText', 'key dispatch failed: gone'], ['a key', 'Enter', 0, 'sendKeyEvent', 'key dispatch failed: gone'],
    ['a held key', 'Tab', SHIFT, 'sendKeyCombination', 'key dispatch failed: gone'], ['a chord', 'KeyA', CTRL, 'sendKeyCombination', 'input keycombination failed:'],
  ] as const)('is failed, and logged, when %s errors, and nothing else is pressed', async (_what, code, modifiers, command, line) => {
    const k = setup()
    k.adb[command].mockRejectedValueOnce(new Error('gone'))
    expect(await k.press(code, modifiers)).toEqual(['failed'])
    expect(error.mock.calls.flat().map(String).join(' ')).toContain(line)
  })
})
