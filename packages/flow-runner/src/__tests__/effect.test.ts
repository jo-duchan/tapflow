import { describe, it, expect } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { agreedEffect, anchorMatches, describeAnchor, effectPending, EffectWatch, judgeEffect, keyboardArea, observeEffect, unmetAnchors } from '../effect.js'
import { expectedFor } from '../capture/expected.js'

const el = (over: Partial<UIElement>): UIElement => ({
  role: 'text', label: '', enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 }, ...over,
})
const at = (y: number) => ({ x: 0.1, y, width: 0.3, height: 0.05 })

// #1125: what a touch is seen to do, written into the flow and looked for again on every run.
describe('observeEffect', () => {
  it('names a switch a tap turned on by its state, on both sides', () => {
    const off = el({ role: 'switch', identifier: 'wifi', label: 'Wi-Fi' })
    const on = { ...off, checked: true }
    expect(observeEffect([off], [on], [on])).toEqual({
      appear: [{ id: 'wifi', text: 'Wi-Fi', checked: true }],
      gone: [{ id: 'wifi', text: 'Wi-Fi', checked: false }],
    })
  })

  // Measured on iOS 26.5 (SwiftUI sample, 3 of 3; Ice Cubes too): SwiftUI gives a tab bar button its SF Symbol's name
  // as an id about 2 s after the UI is up, after launchApp has settled. The first tap then saw the tab bar "appear".
  it('does not take an element that only gained or lost an identifier for one that came or went', () => {
    const tab = (id?: string) => el({ role: 'button', label: 'Form', frame: { x: 0.03, y: 0.9, width: 0.2, height: 0.06 }, ...(id ? { identifier: id } : {}) })
    const title = el({ label: 'Saved', frame: at(0.3) })
    expect(observeEffect([tab()], [tab('square.and.pencil'), title], [tab('square.and.pencil'), title]))
      .toEqual({ appear: [{ text: 'Saved', role: 'text' }] })
    expect(observeEffect([tab('square.and.pencil'), title], [tab()], [tab()])).toEqual({ gone: [{ text: 'Saved', role: 'text' }] })
  })

  // Review: the first tap after a launch is often on a tab, which selects it as the ids arrive. Its state is the effect.
  it('keeps the state a first tap on a tab changed, without the identifiers that arrived with it', () => {
    const tab = (label: string, x: number, selected: boolean, id?: string) =>
      el({ role: 'button', label, frame: { x, y: 0.9, width: 0.2, height: 0.06 }, ...(selected ? { selected } : {}), ...(id ? { identifier: id } : {}) })
    const before = [tab('Home', 0.03, true), tab('Form', 0.25, false)]
    const after = [tab('Home', 0.03, false, 'house'), tab('Form', 0.25, true, 'square.and.pencil')]
    const seen = observeEffect(before, after, after)!
    expect(seen.appear).toEqual(expect.arrayContaining([{ text: 'Form', role: 'button', selected: true }, { text: 'Home', role: 'button', selected: false }]))
    expect(seen.gone).toEqual(expect.arrayContaining([{ text: 'Home', role: 'button', selected: true }, { text: 'Form', role: 'button', selected: false }]))
    expect([...seen.appear!, ...seen.gone!].some((a) => a.id !== undefined)).toBe(false)
  })

  it('still sees an identifier that changed, or one gained somewhere else, as the touch\'s doing', () => {
    const heart = (id: string) => el({ role: 'button', label: 'Like', identifier: id, frame: at(0.5) })
    expect(observeEffect([heart('heart')], [heart('heart.fill')], [heart('heart.fill')])?.appear).toEqual([{ id: 'heart.fill', text: 'Like' }])
    const plain = el({ role: 'button', label: 'Form', frame: at(0.5) })
    const moved = el({ role: 'button', label: 'Form', identifier: 'form', frame: at(0.7) })
    expect(observeEffect([plain], [moved], [moved])?.appear).toEqual([{ id: 'form', text: 'Form' }])
  })

  it('names what a navigation brought and took away by what the elements say', () => {
    const list = [el({ label: 'Orders', frame: at(0.05) }), el({ role: 'cell', label: 'Order from Kim', frame: at(0.3) })]
    const detail = [el({ label: 'Order details', frame: at(0.05) }), el({ role: 'button', label: 'Cancel order', frame: at(0.8) })]
    expect(observeEffect(list, detail, detail)).toEqual({
      appear: [{ text: 'Order details', role: 'text' }, { text: 'Cancel order', role: 'button' }],
      gone: [{ text: 'Orders', role: 'text' }, { text: 'Order from Kim', role: 'cell' }],
    })
  })

  it('never anchors on what was typed, what hides it, a keyboard key, a secret, or text that changes by itself', () => {
    const after = [
      el({ role: 'input', label: 'kim@example.com' }),
      el({ role: 'other', label: '••••', secure: true }),
      el({ role: 'button', label: 'q', rawRole: 'Key' }),
      el({ label: 'Welcome back, swordfish' }),
      el({ label: '3분 전' }),
      el({ label: 'Updated 11:42' }),
      el({ label: 'Order 48213 placed' }),
      el({ label: '5 min ago' }),
      el({ label: '2026.11.11' }),
      el({ role: 'button', identifier: '9f8e7d6c5b4a', label: 'Updated 9:05' }),
    ]
    expect(observeEffect([], after, after, { hidden: ['swordfish'] })).toBeNull()
  })

  // Sample app (wdio, iOS): the login screen's tab icons are an icon font's glyphs, and `gone` listed two boxes no one
  // reading the flow could tell apart. Any text that shows nothing, whatever its characters, is not a name.
  it('anchors no text that shows nothing: an icon glyph, a zero-width space, a space', () => {
    const before = [
      el({ label: '\u{F01F0}', frame: at(0.9) }),
      el({ role: 'button', label: '\uE5CD', frame: at(0.05) }),
      el({ label: '\u200B', frame: at(0.15) }),
      el({ label: '\u200D', frame: at(0.25) }),
      el({ label: '  ', frame: at(0.3) }),
      // Letters by their category that draw nothing: apps put them where a label may not be empty.
      el({ label: '\u3164', frame: at(0.35) }),
      el({ label: '\u2800', frame: at(0.4) }),
      el({ label: 'Login', frame: at(0.2) }),
    ]
    expect(observeEffect(before, [], [])).toEqual({ gone: [{ text: 'Login', role: 'text' }] })
  })

  // A symbol a person reads is an effect worth checking: a like that fills its heart.
  it('anchors a symbol a person can read', () => {
    const before = [el({ role: 'button', label: '♡', frame: at(0.2) })]
    const after = [el({ role: 'button', label: '❤️', frame: at(0.2) })]
    expect(observeEffect(before, after, after)).toEqual({ appear: [{ text: '❤️', role: 'button' }], gone: [{ text: '♡', role: 'button' }] })
  })

  it('anchors an icon glyph by its identifier alone, and keeps a label that has a word beside a glyph', () => {
    const icon = el({ role: 'button', identifier: 'tab.login', label: '\u{F01F0}', frame: at(0.9) })
    const tab = el({ role: 'tab', label: '\u{F01F0} Login', frame: at(0.8) })
    expect(observeEffect([icon, tab], [], [])).toEqual({ gone: [{ id: 'tab.login' }, { text: '\u{F01F0} Login', role: 'tab' }] })
  })

  // Sample app E2E: a row tap changed only the status label's text, `tapped:list.row.2`, and an id-only key saw nothing.
  it('anchors on an identifier and its label, so a label that changed on an element that kept its id is seen', () => {
    const before = el({ identifier: 'status', label: 'tapped:none' })
    const after = el({ identifier: 'status', label: 'tapped:list.row.2' })
    expect(observeEffect([before], [after], [after])).toEqual({
      appear: [{ id: 'status', text: 'tapped:list.row.2' }],
      gone: [{ id: 'status', text: 'tapped:none' }],
    })
  })

  it('keeps a small count, and anchors on the identifier alone when the label changes by itself', () => {
    const badge = el({ identifier: 'cart.badge', label: '3 items' })
    expect(observeEffect([], [badge], [badge])).toEqual({ appear: [{ id: 'cart.badge', text: '3 items' }] })
    const clock = el({ identifier: 'saved.at', label: 'Saved 10:42' })
    expect(observeEffect([], [clock], [clock])).toEqual({ appear: [{ id: 'saved.at' }] })
  })

  // Research for #1125: no pattern catches a small number that changes by itself ("3 online"); a second look does.
  it('drops text whose number moved between the settled read and the confirming one', () => {
    const online = (n: number) => el({ identifier: 'presence', label: `${n} online`, frame: at(0.1) })
    const saved = el({ label: 'Saved', frame: at(0.5) })
    expect(observeEffect([], [online(3), saved], [online(4), saved])).toEqual({ appear: [{ id: 'presence' }, { text: 'Saved', role: 'text' }] })
  })

  it('drops count text whose number the touch moved (e2e\'s rule), and keeps any other label that changed in a number', () => {
    const before = [el({ label: '41 items', frame: at(0.1) }), el({ identifier: 'status', label: 'tapped:row.1', frame: at(0.2) })]
    const after = [el({ label: '42 items', frame: at(0.1) }), el({ identifier: 'status', label: 'tapped:row.2', frame: at(0.2) })]
    expect(observeEffect(before, after, after)).toEqual({
      appear: [{ id: 'status', text: 'tapped:row.2' }],
      gone: [{ id: 'status', text: 'tapped:row.1' }],
    })
  })

  it('drops a bare number with no id, a duration, and a generated key (e2e\'s rules)', () => {
    const after = [el({ label: '11' }), el({ label: 'took 250ms' }), el({ label: 'ref a1b2c3d4e5f6' })]
    expect(observeEffect([], after, after)).toBeNull()
    const badge = el({ identifier: 'unread', label: '11' })
    expect(observeEffect([], [badge], [badge])).toEqual({ appear: [{ id: 'unread', text: '11' }] })
    // A minted id names nothing, so it does not save a bare number either (review of #1125).
    const minted = el({ identifier: 'a3f9c2d1e4b5', label: '3' })
    expect(observeEffect([], [minted], [minted])).toBeNull()
  })

  it('leaves out what was gone again by the confirming read, and what came back', () => {
    const spinner = el({ label: 'Loading' })
    const title = el({ label: 'Saved' })
    expect(observeEffect([], [spinner, title], [title])).toEqual({ appear: [{ text: 'Saved', role: 'text' }] })
    const save = el({ role: 'button', label: 'Save' })
    expect(observeEffect([save], [], [save])).toBeNull()
  })

  it('does not take a label that moved to another element as gone', () => {
    const before = [el({ label: 'Total', frame: at(0.2) })]
    const after = [el({ label: 'Total', frame: at(0.7) })]
    expect(observeEffect(before, after, after)).toBeNull()
  })

  it('does not count the leaving of what the touch before brought beside a change of its own', () => {
    const toast = el({ label: 'Copied' })
    const title = el({ label: 'Details' })
    const previous = { appear: [{ text: 'Copied', role: 'text' }] }
    expect(observeEffect([toast], [title], [title], { previous })).toEqual({ appear: [{ text: 'Details', role: 'text' }] })
  })

  // Sample app E2E: Close on the scrim the touch before opened saw nothing while that leaving was never counted.
  it('counts it when the touch was on what went and nothing else changed, as Close on a dialog', () => {
    const scrim = el({ identifier: 'scrim', label: 'Scrim', frame: { x: 0, y: 0.2, width: 1, height: 0.6 } })
    const close = el({ role: 'button', identifier: 'scrim.close', label: 'Close', frame: { x: 0.4, y: 0.5, width: 0.2, height: 0.05 } })
    const previous = { appear: [{ id: 'scrim', text: 'Scrim' }, { id: 'scrim.close', text: 'Close' }] }
    expect(observeEffect([scrim, close], [], [], { previous, touched: close })).toEqual({
      gone: [{ id: 'scrim.close', text: 'Close' }, { id: 'scrim', text: 'Scrim' }],
    })
  })

  // Review of #1125: a toast that went on its own clock while an unrelated touch was watched became that touch's `gone`,
  // which a replay finds already gone, so the exported flow failed every run.
  it('does not count it when the touch was elsewhere, as a toast going on its own', () => {
    const toast = el({ identifier: 'toast', label: 'Saved', frame: at(0.8) })
    const row = el({ role: 'cell', identifier: 'row', label: 'Row', frame: at(0.3) })
    expect(observeEffect([toast, row], [row], [row], { previous: { appear: [{ id: 'toast', text: 'Saved' }] }, touched: row })).toBeNull()
  })

  it('keeps at most four of each, identifiers and the upper screen first', () => {
    const after = [
      el({ label: 'Low one', frame: at(0.9) }), el({ label: 'Low two', frame: at(0.85) }),
      el({ label: 'High one', frame: at(0.1) }), el({ label: 'High two', frame: at(0.2) }),
      el({ label: 'High three', frame: at(0.3) }), el({ identifier: 'footer', label: 'Footer', frame: at(0.95) }),
    ]
    expect(observeEffect([], after, after)?.appear).toEqual([
      { id: 'footer', text: 'Footer' }, { text: 'High one', role: 'text' }, { text: 'High two', role: 'text' }, { text: 'High three', role: 'text' },
    ])
  })
})

describe('agreedEffect', () => {
  // Research for #1125: a number that changes by itself slower than one look's confirming read reads differently in two
  // looks minutes apart; what both saw is what a run can be held to.
  it('keeps what both looks saw, and nothing when they share nothing', () => {
    const match = { appear: [{ id: 'status', text: 'tapped:row.2' }, { id: 'presence', text: '3 online' }], gone: [{ id: 'status', text: 'tapped:none' }] }
    const verify = { appear: [{ id: 'status', text: 'tapped:row.2' }, { id: 'presence', text: '5 online' }], gone: [{ id: 'status', text: 'tapped:none' }] }
    expect(agreedEffect(match, verify)).toEqual({ appear: [{ id: 'status', text: 'tapped:row.2' }], gone: [{ id: 'status', text: 'tapped:none' }] })
    expect(agreedEffect({ appear: [{ id: 'a' }] }, { appear: [{ id: 'b' }] })).toBeNull()
    expect(agreedEffect(null, verify)).toBeNull()
  })
})

// #1148 B1: a check whose number differs from run to run — a count kept on a server, a toast holding one.
describe('an appear anchor that ignores numbers', () => {
  const cart = { text: 'Cart 3', role: 'text', ignoreNumbers: true } as const
  const label = (l: string, y = 0.1) => el({ label: l, frame: at(y) })

  it('is met by text of its shape the screen before did not show (A: it came up; B: its number moved)', () => {
    expect(judgeEffect({ appear: [{ text: '3 new', role: 'text', ignoreNumbers: true }] }, [label('5 new')], [])).toEqual({ met: true })
    expect(judgeEffect({ appear: [cart] }, [label('Cart 5')], [label('Cart 4')])).toEqual({ met: true })
  })

  it('takes a number with its group or decimal separators as one, so a count passing 999 keeps its shape', () => {
    expect(judgeEffect({ appear: [cart] }, [label('Cart 1,000')], [label('Cart 999')]).met).toBe(true)
    expect(judgeEffect({ appear: [cart] }, [label('Cart 1\u202f000')], [label('Cart 999')]).met).toBe(true)
    expect(judgeEffect({ appear: [{ text: '5 stars', ignoreNumbers: true }] }, [label('4.5 stars')], []).met).toBe(true)
    // A plain space is not a separator: these are two numbers, not one.
    expect(judgeEffect({ appear: [{ text: 'Step 2 of 5', ignoreNumbers: true }] }, [label('Step 25')], []).met).toBe(false)
  })

  it('is not met when the touch left the number as it was, so a regression still fails', () => {
    expect(judgeEffect({ appear: [cart] }, [label('Cart 4')], [label('Cart 4')])).toEqual({ met: false, missing: cart, kind: 'appear' })
    expect(unmetAnchors({ appear: [cart] }, [label('Cart 4')], [label('Cart 4')])).toEqual({ appear: [cart] })
  })

  it('counts labels rather than collecting them: one more element showing "Qty 2" beside another is new', () => {
    const qty = { text: 'Qty 2', role: 'text', ignoreNumbers: true } as const
    expect(judgeEffect({ appear: [qty] }, [label('Qty 2', 0.1), label('Qty 2', 0.2)], [label('Qty 1', 0.1), label('Qty 2', 0.2)])).toEqual({ met: true })
  })

  it('holds the other keys exactly, and the text\'s shape', () => {
    const badge = { id: 'cart.badge', text: 'Cart 3', ignoreNumbers: true } as const
    expect(judgeEffect({ appear: [badge] }, [el({ identifier: 'other', label: 'Cart 5' })], []).met).toBe(false)
    expect(judgeEffect({ appear: [badge] }, [el({ identifier: 'cart.badge', label: 'Cart 5' })], []).met).toBe(true)
    expect(judgeEffect({ appear: [cart] }, [label('Carts 5')], []).met).toBe(false)
    expect(judgeEffect({ appear: [cart] }, [el({ role: 'button', label: 'Cart 5' })], []).met).toBe(false)
    // A literal # is not a number (CodeRabbit on #1462).
    expect(judgeEffect({ appear: [cart] }, [label('Cart #')], []).met).toBe(false)
  })

  it('is never met without the screen before the touch', () => {
    expect(judgeEffect({ appear: [cart] }, [label('Cart 5')]).met).toBe(false)
  })

  it('leaves the touch always something to do, so it is never "already"', () => {
    expect(effectPending({ appear: [cart] }, [label('Cart 3')])).toBe(true)
  })

  it('does not loosen anchorMatches, which capture and the "already" check compare exactly with', () => {
    expect(anchorMatches(label('Cart 5'), cart)).toBe(false)
    expect(anchorMatches(label('Cart 3'), cart)).toBe(true)
  })

  it('says so when it is named', () => {
    expect(describeAnchor(cart)).toBe('"Cart 3" (any number)')
  })

  it('agrees with another look of the same shape, keeping the anchor that carries the key', () => {
    const verify = { appear: [{ text: 'Cart 6', role: 'text' }, { text: 'Added', role: 'text' }] }
    const match = { appear: [{ text: 'Cart 5', role: 'text', ignoreNumbers: true as const }, { text: 'Added', role: 'text' }] }
    expect(agreedEffect(verify, match)).toEqual({ appear: [{ text: 'Cart 5', role: 'text', ignoreNumbers: true }, { text: 'Added', role: 'text' }] })
    expect(agreedEffect(verify, { appear: [{ text: 'Cart 5', role: 'text' }] })).toBeNull()
    expect(agreedEffect({ appear: [{ text: 'Carts 6', role: 'text' }] }, match)).toBeNull()
  })
})

describe('EffectWatch', () => {
  it('remembers what a touch brought across one that changed nothing', () => {
    const watch = new EffectWatch()
    const toast = el({ identifier: 'toast', label: 'Saved', frame: at(0.8) })
    const title = el({ label: 'Done', frame: at(0.1) })
    expect(watch.observe([], [toast], [toast])).toEqual({ appear: [{ id: 'toast', text: 'Saved' }] })
    expect(watch.observe([toast], [toast], [toast])).toBeNull()
    expect(watch.observe([toast], [title], [title])).toEqual({ appear: [{ text: 'Done', role: 'text' }] })
  })
})

// Review of #1125: a toast an `imeAction` showed went while the next tap was watched, and became that tap's `gone`.
describe('EffectWatch, between touches', () => {
  it('remembers what appeared between two watched touches, so its leaving is not the second one\'s', () => {
    const watch = new EffectWatch()
    const form = el({ role: 'button', label: 'Submit', frame: at(0.5) })
    const back = el({ role: 'button', label: 'Back', frame: at(0.05) })
    const toast = el({ identifier: 'toast', label: 'Saved', frame: at(0.8) })
    const home = el({ label: 'Home', frame: at(0.2) })
    watch.observe([form], [form, back], [form, back])
    expect(watch.observe([form, back, toast], [back, home], [back, home], { touched: back })).toEqual({
      appear: [{ text: 'Home', role: 'text' }],
      gone: [{ text: 'Submit', role: 'button' }],
    })
  })
})

describe('judgeEffect / effectPending', () => {
  const effect = { appear: [{ text: 'Saved' }], gone: [{ text: 'Save', role: 'button' }] }
  const save = el({ role: 'button', label: 'Save' })
  const saved = el({ label: 'Saved' })

  it('holds when every anchor appeared and every one went', () => {
    expect(judgeEffect(effect, [saved])).toEqual({ met: true })
  })

  it('names the first anchor that did not appear, or did not go', () => {
    expect(judgeEffect(effect, [save])).toEqual({ met: false, missing: { text: 'Saved' }, kind: 'appear' })
    expect(judgeEffect(effect, [save, saved])).toEqual({ met: false, missing: { text: 'Save', role: 'button' }, kind: 'gone' })
  })

  it('says a screen that already looks like the effect leaves the touch nothing to show', () => {
    expect(effectPending(effect, [save])).toBe(true)
    expect(effectPending(effect, [saved])).toBe(false)
  })
})

// #1095's 2nd and 3rd trials: on iOS 26.5 only the letter keys say `Key`, and a tap that opened the keyboard wrote
// shift, Dictate and the return key as what it brought. The trees are the trial's own, read before and after the tap.
describe('the iOS keyboard is never an anchor', () => {
  const trial = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'effect-ios-keyboard.json'), 'utf8')) as { before: UIElement[]; after: UIElement[] }
  const KEYBOARD_IDS = ['shift', 'dictation', 'Search', 'inputView', 'SystemInputAssistantView', 'CenterPageView', 'UIKeyboardLayoutStar Preview']

  it('finds every element on or under the keyboard, and nothing above it', () => {
    const area = keyboardArea(trial.after)
    const ids = new Set([...area].map((e) => e.identifier))
    for (const id of KEYBOARD_IDS) expect(ids.has(id), id).toBe(true)
    expect([...area].some((e) => e.label === 'Emoji')).toBe(true)
    expect([...area].some((e) => e.label === 'Typing Predictions')).toBe(true)
    // What the screen still shows above the prediction bar is not the keyboard's.
    expect([...area].every((e) => e.frame.y >= 0.6)).toBe(true)
    expect([...area].some((e) => e.label === 'Picture of the day')).toBe(false)
    expect(keyboardArea(trial.before).size).toBe(0)
  })

  it('leaves the keyboard out of what the tap brought, and keeps what it did bring in the app', () => {
    const effect = observeEffect(trial.before, trial.after, trial.after)
    const anchors = [...(effect?.appear ?? []), ...(effect?.gone ?? [])]
    expect(anchors.length).toBeGreaterThan(0)
    for (const a of anchors) {
      expect(KEYBOARD_IDS.includes(a.id ?? ''), JSON.stringify(a)).toBe(false)
      expect(['Emoji', 'Dictate', 'shift', 'search', 'Typing Predictions']).not.toContain(a.text)
    }
  })

  it('does not write the keyboard as what went when a touch closed it', () => {
    const effect = observeEffect(trial.after, trial.before, trial.before)
    for (const a of effect?.gone ?? []) {
      expect(KEYBOARD_IDS.includes(a.id ?? ''), JSON.stringify(a)).toBe(false)
      expect(['Emoji', 'Dictate', 'shift', 'search', 'Typing Predictions']).not.toContain(a.text)
    }
  })

  it('takes a floating keyboard\'s neighbourhood only, not the rest of the screen', () => {
    const key = (x: number, y: number) => el({ role: 'button', rawRole: 'Key', label: 'k', frame: { x, y, width: 0.05, height: 0.04 } })
    const keys = [key(0.4, 0.5), key(0.45, 0.5), key(0.4, 0.54)]
    const globe = el({ role: 'button', rawRole: 'Button', identifier: 'globe', label: 'Next keyboard', frame: { x: 0.36, y: 0.58, width: 0.05, height: 0.04 } })
    const farAway = el({ role: 'button', label: 'Save', frame: { x: 0.05, y: 0.9, width: 0.2, height: 0.05 } })
    const area = keyboardArea([...keys, globe, farAway])
    expect(area.has(globe)).toBe(true)
    expect(area.has(farAway)).toBe(false)
  })

  it('refuses a keyboard element as an expected element an agent picks', () => {
    const area = keyboardArea(trial.after)
    const dictation = trial.after.find((e) => e.identifier === 'dictation')!
    expect(expectedFor(dictation, { secrets: [], keyboard: area })).toEqual({ refused: 'typing' })
    const above = trial.after.find((e) => e.label === 'Picture of the day')!
    expect('selector' in expectedFor(above, { secrets: [], keyboard: area })).toBe(true)
  })
})
