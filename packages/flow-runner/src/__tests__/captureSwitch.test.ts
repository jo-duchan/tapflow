import { describe, it, expect } from 'vitest'
import type { TouchObservation, UIElement } from '@tapflowio/protocol'
import {
  agentFlow, agentSteps, capturedStepLabel, matchStep, namedAsRecorded, namedByVerify, recordedSelector, reportedTap, retryCandidates, switchAt, tapSelector, switchTurns, toFlowSteps, withoutSecretNames, withTurn,
  type AgentAction, type AgentCapture, type RawStep,
} from '../capture/index.js'
import { controlSelector, controlSelectors } from '../controls.js'
import { runFlow, type FlowDriver } from '../engine.js'

// Flow Capture writes a tap that turned a switch as `turnOn` / `turnOff`: which taps those are, and what the step is named by.
const el = (over: Partial<UIElement>): UIElement => ({ role: 'switch', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 }, enabled: true, ...over })
const at = (y: number) => ({ x: 0.8, y: y + 0.01, width: 0.12, height: 0.04 })
/** A SwiftUI Toggle: a named row that is a switch, its text, and the unnamed switch that acts at its end. */
const toggle = (label: string, on: boolean, y = 0.3): UIElement[] => [
  el({ label, frame: { x: 0.04, y, width: 0.92, height: 0.06 }, checked: on }),
  el({ role: 'text', label, frame: { x: 0.06, y: y + 0.01, width: 0.3, height: 0.04 } }),
  el({ checked: on, frame: at(y) }),
]
/** An Android settings row: its title is text, and its switch has the id every row's has. */
const settingsRow = (title: string, on: boolean, y: number): UIElement[] => [
  el({ role: 'text', label: title, identifier: 'android:id/title', frame: { x: 0.06, y: y + 0.01, width: 0.4, height: 0.04 } }),
  el({ identifier: 'android:id/switch_widget', rowLabel: title, checked: on, frame: at(y) }),
]
/** A settings page whose one row's title says the state of its switch, which has no id of its own. */
const soundPage = (on: boolean): UIElement[] => [
  ...settingsRow(on ? 'Sound is on' : 'Sound is off', on, 0.3),
  ...['Settings', 'Volume', 'Ringtone'].map((label, i) => el({ role: 'text', label, frame: { x: 0.06, y: 0.5 + i * 0.1, width: 0.4, height: 0.04 } })),
]
const KNOB: [number, number] = [0.86, 0.33]
const observed = (checked: boolean | undefined, over: Partial<TouchObservation> = {}): TouchObservation =>
  ({ point: { x: KNOB[0], y: KNOB[1] }, moving: false, ...(checked === undefined ? {} : { checked }), ...over })
const tap = (atMs: number, touched?: TouchObservation, over: object = {}): RawStep =>
  ({ kind: 'tap', at: atMs, endAt: atMs + 50, outcome: 'landed', messages: [], point: KNOB, ...(touched ? { touched } : {}), ...over }) as unknown as RawStep

describe('controlSelector', () => {
  it('names a Toggle\'s inner switch by its row, in whole', () => {
    const tree = toggle('Wi-Fi', true)
    expect(controlSelector(tree, tree[2]!)).toEqual({ label: 'Wi-Fi', exact: true })
  })

  it('names an Android settings switch by its row\'s title, never by the id every row has', () => {
    const tree = [...settingsRow('Bold text', false, 0.3), ...settingsRow('High contrast', true, 0.4)]
    expect(controlSelector(tree, tree[1]!)).toEqual({ label: 'Bold text', exact: true })
    // Alone on the screen the id finds it, and finds any other page's switch as well.
    const { rowLabel: _none, ...untitled } = tree[1]!
    expect(controlSelector([untitled], untitled)).toBeNull()
  })

  it('takes an id of the app\'s own', () => {
    const tree = [el({ identifier: 'com.app:id/notify', checked: true })]
    expect(controlSelector(tree, tree[0]!)).toEqual({ id: 'com.app:id/notify' })
  })

  it('does not name one by its position, nor by a row with two switches', () => {
    const twins = [el({ identifier: 'com.app:id/s', checked: true }), el({ identifier: 'com.app:id/s', checked: true, frame: at(0.5) })]
    expect(controlSelector(twins, twins[0]!)).toBeNull()
    const card = el({ role: 'cell', label: 'Card', frame: { x: 0, y: 0.2, width: 1, height: 0.5 } })
    const two = [card, el({ checked: true }), el({ checked: true, frame: at(0.5) })]
    expect(controlSelector(two, two[1]!)).toBeNull()
  })
})

describe('controlSelector, given the screen after the press', () => {
  const own = (label: string, on: boolean, over: Partial<UIElement> = {}) => el({ identifier: 'com.app:id/sound', label, checked: on, ...over })
  const both = (before: UIElement[], after: UIElement[]) => controlSelectors(before, before[0]!, { tree: after, control: after[0]! })

  it('keeps a name the switch still has, and takes the id over one that says its state', () => {
    expect(both([own('Sound', false)], [own('Sound', true)])).toEqual({ selector: { label: 'Sound', exact: true } })
    expect(both([own('Off', false)], [own('On', true)])).toEqual({ selector: { id: 'com.app:id/sound' } })
    // Another switch reads "Off" by then: the name still finds something, and not this one.
    expect(both([own('Off', false)], [own('On', true), own('Off', false, { identifier: 'com.app:id/other', frame: at(0.5) })])).toEqual({ selector: { id: 'com.app:id/sound' } })
  })

  it('says so when only the name that says its state is left', () => {
    expect(both([own('Off', false, { identifier: undefined })], [own('On', true, { identifier: undefined })])).toEqual({ selector: { label: 'Off', exact: true }, byState: true })
    const row = (title: string, on: boolean) => [...settingsRow(title, on, 0.3)].reverse()
    expect(both(row('Sound is off', false), row('Sound is on', true))).toEqual({ selector: { label: 'Sound is off', exact: true }, byState: true })
  })

  it('does not doubt a name because a second one came up with it', () => {
    expect(both([own('Wi-Fi', false)], [own('Wi-Fi', true), own('Wi-Fi', false, { identifier: 'x', frame: at(0.5) })])).toEqual({ selector: { label: 'Wi-Fi', exact: true } })
  })
})

describe('namedAsRecorded', () => {
  const now = [el({ identifier: 'wifi', label: 'On', checked: true })]
  const said = (o: object) => observed(false, { element: { traits: 0, ...o } } as Partial<TouchObservation>)
  it('takes the id once the report had the switch under another name, and keeps one that stayed', () => {
    expect(namedAsRecorded(now, now[0]!, said({ identifier: 'wifi', label: 'Off' }))).toEqual({ selector: { id: 'wifi' } })
    expect(namedAsRecorded(now, now[0]!, said({ identifier: 'wifi', label: 'On' }))).toEqual({ selector: { label: 'On', exact: true } })
  })
  it('doubts nothing on a report of something else, or none', () => {
    const row = [el({ identifier: 'com.app:id/toggle', label: 'On', checked: true })]
    for (const t of [undefined, observed(false), said({ identifier: 'other', label: 'Off' }), said({ label: 'Off' })]) {
      // An id rows share is not taken over a name nothing says is wrong; one that is a control's own is.
      expect(namedAsRecorded(row, row[0]!, t)).toEqual({ selector: { label: 'On', exact: true } })
      expect(namedAsRecorded(now, now[0]!, t)).toEqual({ selector: { id: 'wifi' } })
    }
  })
  it('reads the name of a cell around the switch too, which is no control itself', () => {
    const tree = [el({ role: 'cell', identifier: 'sound', label: 'Sound is on', frame: { x: 0, y: 0.3, width: 1, height: 0.06 } }), el({ checked: true })]
    expect(namedAsRecorded(tree, tree[1]!, said({ identifier: 'sound', label: 'Sound is off' }))).toEqual({ selector: { id: 'sound' } })
  })
  it('keeps the name a report without an id had it under', () => {
    // Neither has an id: the report may be of another element.
    const bare = [el({ label: 'On', checked: true })]
    expect(namedAsRecorded(bare, bare[0]!, said({ label: 'Off' }))).toEqual({ selector: { label: 'On', exact: true } })
    expect(namedAsRecorded(now, now[0]!, said({ label: 'On' }))).toEqual({ selector: { label: 'On', exact: true } })
  })
  it('does not take the resource id of a row around it, and takes the row\'s name where the report had that one', () => {
    const inRow = (row: Partial<UIElement>, label: string) => [el({ role: 'cell', frame: { x: 0, y: 0.3, width: 1, height: 0.06 }, ...row }), el({ label, checked: true })]
    const shared = inRow({ identifier: 'com.app:id/row' }, 'Wi-Fi')
    expect(namedAsRecorded(shared, shared[1]!, observed(false))).toEqual({ selector: { label: 'Wi-Fi', exact: true } })
    const titled = inRow({ label: 'Sound' }, 'On')
    expect(namedAsRecorded(titled, titled[1]!, said({ label: 'Sound' }))).toEqual({ selector: { label: 'Sound', exact: true } })
  })
  it('takes the id of the row around an unnamed switch, and keeps the name where the id finds two', () => {
    const [row, text, knob] = toggle('Wi-Fi is on', true)
    const tree = [{ ...row!, identifier: 'wifi' }, text!, knob!]
    expect(namedAsRecorded(tree, knob!, observed(false))).toEqual({ selector: { id: 'wifi' } })
    const two = [now[0]!, el({ identifier: 'wifi', role: 'switch', label: 'Other', checked: true, frame: at(0.6) })]
    expect(namedAsRecorded(two, two[0]!, observed(false))).toEqual({ selector: { label: 'On', exact: true } })
  })
})

describe('switchAt', () => {
  it('finds the switch where the touch lay in the element the app reported, after a list moved', () => {
    const tree = [...toggle('Other', false, 0.3), ...toggle('Wi-Fi', true, 0.5)]
    const touched = observed(true, { element: { label: 'Wi-Fi', traits: 0, frame: { x: 0.04, y: 0.3, width: 0.92, height: 0.06 } } } as Partial<TouchObservation>)
    expect(switchAt(tree, KNOB, touched)).toMatchObject({ control: { frame: at(0.5) }, selector: { label: 'Wi-Fi' } })
  })

  // Code review: after a fling the nearest switch with the shared id is another row's, and would be written by that row's title.
  it('does not take another settings row for the one touched once the list rests elsewhere', () => {
    const touched = observed(false, { element: { identifier: 'android:id/switch_widget', traits: 0, frame: at(0.3) } } as Partial<TouchObservation>)
    const rows = (dy: number) => [...settingsRow('Bold text', false, 0.3 - dy), ...settingsRow('High contrast', false, 0.4 - dy)]
    expect(switchAt(rows(0), KNOB, touched)).toMatchObject({ selector: { label: 'Bold text' } })
    expect(switchAt(rows(0.07), KNOB, touched)).toBeNull()
    expect(switchAt(settingsRow('High contrast', false, 0.33), KNOB, touched)).toBeNull()
  })

  it('says which control it is when nothing names it alone', () => {
    const twins = [...settingsRow('Same', false, 0.3), ...settingsRow('Same', false, 0.5)]
    expect(switchAt(twins, KNOB)).toEqual({ control: twins[1], selector: null })
  })

  it('finds none on a caption, without a state, or where two that do not nest overlap', () => {
    const row = settingsRow('Bold text', false, 0.3)
    expect(switchAt(row, [0.1, 0.33])).toBeNull()
    expect(switchAt([el({ label: 'Wi-Fi' })], KNOB)).toBeNull()
    const over = [el({ label: 'A', checked: true }), el({ label: 'B', checked: true, frame: { x: 0.85, y: 0.32, width: 0.12, height: 0.04 } })]
    expect(switchAt(over, [0.88, 0.33])).toBeNull()
  })
})

describe('switchTurns', () => {
  const of = (...steps: RawStep[]) => [...switchTurns(steps)]

  it('is the opposite of the state the touch found it in', () => {
    expect(of(tap(0, observed(false)), tap(5000, observed(true)))).toEqual([[0, true], [1, false]])
  })

  it.each([
    ['says no state', tap(0, observed(undefined))],
    ['has no report', tap(0)],
    ['the app did not respond to', tap(0, observed(false, { acted: false }))],
    ['stopped a moving list', tap(0, observed(false, { moving: true }))],
    ['the device refused', tap(0, observed(false), { outcome: 'refused' })],
    ['was left out', tap(0, observed(false), { dropped: 'retried' })],
    ['was held', { ...tap(0, observed(false)), kind: 'longPress', durationMs: 900 } as unknown as RawStep],
  ])('leaves out a touch that %s', (_what, step) => { expect(of(step)).toEqual([]) })

  it('leaves out two quick taps on one switch that found it the same, and only those', () => {
    expect(of(tap(0, observed(false)), tap(400, observed(false)))).toEqual([])
    expect(of(tap(0, observed(false)), tap(1200, observed(false, { tapCount: 2 })))).toEqual([])
    // A second apart, the first was not taken or the app asked for the same state twice: on, both times.
    expect(of(tap(0, observed(false)), tap(1200, observed(false)))).toEqual([[0, true], [1, true]])
    // Quick, but the first is seen to have turned it.
    expect(of(tap(0, observed(false)), tap(400, observed(true)))).toEqual([[0, true], [1, false]])
    // Another switch.
    expect(of(tap(0, observed(false)), tap(400, observed(false), { point: [0.86, 0.6] }))).toEqual([[0, true], [1, true]])
    // The first is known to have done nothing.
    expect(of(tap(0, observed(false, { acted: false })), tap(400, observed(false)))).toEqual([[1, true]])
  })
})

describe('a turn on its way to the file', () => {
  const tree = toggle('Wi-Fi', false)
  const turn = { type: 'turnOn' as const, selector: { label: 'Wi-Fi', exact: true as const } }
  const matched = () => withTurn(matchStep(tap(0, observed(false)), { tree }), turn)

  it('takes the tap\'s place, without its `at`, and keeps the tap\'s point to fall back to', () => {
    const { steps } = toFlowSteps([matched()])
    expect(steps[0]!.step).toEqual(turn)
    expect(steps[0]).not.toHaveProperty('turn')
    expect(steps[0]!.unnamed).toEqual({ type: 'tapPoint', at: KNOB })
    expect(capturedStepLabel(matched())).toMatch(/^turnOn/)
  })

  it('falls back to the point when its name holds a secret', () => {
    const { steps } = toFlowSteps([matched()])
    expect(withoutSecretNames(steps[0]!, ['Wi-Fi'])).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'secret-name' })
  })

  it('falls back to the point of a tap that was only a point, when the row\'s title is a secret', () => {
    const titled = withTurn({ raw: tap(0), step: { type: 'tapPoint' as const, at: KNOB } }, { type: 'turnOn', selector: { label: 'HomeNet', exact: true } })
    expect(withoutSecretNames(toFlowSteps([titled]).steps[0]!, ['HomeNet'])).toMatchObject({ step: { type: 'tapPoint', at: KNOB } })
  })

  it('drops a reason about the tap\'s name, and keeps any other', () => {
    const point = { raw: tap(0), step: { type: 'tapPoint' as const, at: KNOB } }
    expect(withTurn({ ...point, fragile: 'no-selector' }, turn)).not.toHaveProperty('fragile')
    expect(withTurn({ ...point, fragile: 'turned' }, turn).fragile).toBe('turned')
  })

  it('makes the swipe before it a scroll to the switch, for a tap that was only a point too', () => {
    const list = (dy: number): UIElement[] => [0, 1, 2, 3, 4, 5].map((i) => el({ role: 'cell', label: `Row ${i}`, frame: { x: 0, y: 0.1 + i * 0.12 - dy, width: 1, height: 0.1 } }))
    const swipe = { kind: 'swipe', at: 0, endAt: 300, outcome: 'landed', messages: [], from: [0.5, 0.7], to: [0.5, 0.4], durationMs: 300 } as unknown as RawStep
    const point = { raw: tap(1000), step: { type: 'tapPoint' as const, at: KNOB }, tree: [...list(0.3), ...settingsRow('Bold text', false, 0.3)] }
    const { steps } = toFlowSteps([matchStep(swipe, { tree: list(0) }), withTurn(point, { type: 'turnOn', selector: { label: 'Bold text', exact: true } })])
    expect(steps.map((s) => s.step)).toEqual([
      { type: 'scroll', direction: 'down', until: { label: 'Bold text', exact: true } },
      { type: 'turnOn', selector: { label: 'Bold text', exact: true } },
    ])
  })
})

describe('a scroll before a turn', () => {
  // `{ label, exact, role }` finds an unnamed switch by its row's title in a turn, and nothing in a scroll.
  it('is not made to search by a name that only a turn resolves', () => {
    const list = (dy: number): UIElement[] => [0, 1, 2, 3, 4, 5].map((i) => el({ role: 'cell', label: `Row ${i}`, frame: { x: 0, y: 0.1 + i * 0.12 - dy, width: 1, height: 0.1 } }))
    const swipe = { kind: 'swipe', at: 0, endAt: 300, outcome: 'landed', messages: [], from: [0.5, 0.7], to: [0.5, 0.4], durationMs: 300 } as unknown as RawStep
    const selector = { label: 'Bold text', exact: true as const, role: 'switch' as const }
    const point = { raw: tap(1000), step: { type: 'tapPoint' as const, at: KNOB }, tree: [...list(0.3), ...settingsRow('Bold text', false, 0.3)] }
    const { steps } = toFlowSteps([matchStep(swipe, { tree: list(0) }), withTurn(point, { type: 'turnOn', selector })])
    expect(steps.map((s) => s.step?.type)).toEqual(['swipe', 'turnOn'])
  })
})

describe('a turn named by its state', () => {
  it('is marked for the secret, not the state, once a secret in the name puts it back to its point', () => {
    const point = { raw: tap(1000), step: { type: 'tapPoint' as const, at: KNOB }, unnamed: { type: 'tapPoint' as const, at: KNOB } }
    const { steps } = toFlowSteps([withTurn(point, { type: 'turnOn', selector: { label: 'HomeNet is off', exact: true } }, true)])
    expect(steps[0]).toMatchObject({ step: { type: 'turnOn' }, fragile: 'state-name' })
    expect(withoutSecretNames(steps[0]!, ['HomeNet'])).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'secret-name' })
  })
})

describe('agentSteps — a tap that turned a switch', () => {
  const act = (atMs: number, over: Partial<Extract<AgentAction, { kind: 'tap' }>> = {}): AgentAction => ({ kind: 'tap', at: atMs, point: KNOB, ...over })
  const read = (atMs: number, elements: UIElement[]) => ({ at: atMs, elements })
  const only = (c: AgentCapture) => agentSteps(c)[0]!
  const off = toggle('Wi-Fi', false), on = toggle('Wi-Fi', true)

  it('is the way it was seen to turn, both ways', () => {
    expect(only({ actions: [act(10)], trees: [read(5, off), read(20, on)] }).turn).toEqual({ type: 'turnOn', selector: { label: 'Wi-Fi', exact: true } })
    expect(only({ actions: [act(10)], trees: [read(5, on), read(20, off)] }).turn).toEqual({ type: 'turnOff', selector: { label: 'Wi-Fi', exact: true } })
  })

  it.each<[string, AgentCapture]>([
    ['the state stayed', { actions: [act(10)], trees: [read(5, on), read(20, on)] }],
    ['nothing was read after', { actions: [act(10)], trees: [read(5, off)] }],
    ['the next read is after the next action', { actions: [act(10), { kind: 'button', name: 'home', at: 15 }], trees: [read(5, off), read(20, on)] }],
    ['the app said another state at the touch', { actions: [act(10, { observed: observed(true) })], trees: [read(5, off), read(20, on)] }],
    ['the app did not respond', { actions: [act(10, { observed: observed(false, { acted: false }) })], trees: [read(5, off), read(20, on)] }],
    ['another page came up', { actions: [act(10)], trees: [read(5, off), read(20, toggle('Bluetooth', true, 0.6))] }],
    ['it was held', { actions: [act(10, { holdMs: 900 })], trees: [read(5, off), read(20, on)] }],
  ])('is a tap when %s', (_why, c) => { expect(only(c)).not.toHaveProperty('turn') })

  // Design review: a list item already chosen, tapped again, then a Verify that failed. What the agent reads after it is
  // the reset app, where the item is not chosen, and `turnOff` passes there without pressing.
  it('does not read a screen from after a Verify\'s reset as what the last tap did', () => {
    const trees = [read(5, on), read(20, on), read(40, off)]
    expect(only({ actions: [act(10)], trees, resets: [30] })).not.toHaveProperty('turn')
    expect(only({ actions: [act(10)], trees }).turn?.type).toBe('turnOff')
    // Nor one from before it as the screen a later tap was made on.
    const later = agentSteps({ actions: [act(35)], trees: [read(5, on), read(40, off)], resets: [30] })
    expect(later[0]).not.toHaveProperty('turn')
  })

  it('drops the turn, not the tap, when its name holds a typed secret', () => {
    const row = (state: boolean) => settingsRow('HomeNet', state, 0.3)
    const c: AgentCapture = { actions: [{ kind: 'type', text: 'HomeNet', at: 1, field: null }, act(10)], trees: [read(5, row(false)), read(20, row(true))] }
    const s = agentSteps(c)[1]!
    expect(s).not.toHaveProperty('turn')
    expect(s.step).not.toBeNull()
  })

  // CodeRabbit, #1571: the agent's selector is the step's, whatever the touch was seen to hit.
  it('leaves the agent\'s own element alone when the touch turned a switch over it', () => {
    const login = el({ role: 'button', label: 'Login', identifier: 'login', frame: { x: 0.1, y: 0.7, width: 0.3, height: 0.05 } })
    const own = (state: boolean) => [login, el({ identifier: 'wifi', label: 'Wi-Fi', checked: state })]
    const by = (selector: { id: string } | { label: string }, over: object = {}) => only({ actions: [act(10, { selector, ...over })], trees: [read(5, own(false)), read(20, own(true))] })
    const hit = { observed: observed(false, { element: { identifier: 'wifi', label: 'Wi-Fi', traits: 0 } } as Partial<TouchObservation>) }
    expect(by({ id: 'login' }, hit)).toMatchObject({ step: { type: 'tapOn', selector: { id: 'login' } }, mismatch: {} })
    expect(by({ id: 'login' }, hit)).not.toHaveProperty('turn')
    // Nor when no report says so.
    expect(by({ id: 'login' })).not.toHaveProperty('turn')
    expect(by({ id: 'wifi' }, hit).turn?.type).toBe('turnOn')
  })

  it('is the turn of a switch in the row the agent named, and of a row around the text it named', () => {
    const row = (state: boolean) => [el({ role: 'cell', label: 'Wi-Fi row', frame: { x: 0, y: 0.3, width: 1, height: 0.06 } }), el({ checked: state, identifier: 'wifi' })]
    expect(only({ actions: [act(10, { selector: { label: 'Wi-Fi row' } })], trees: [read(5, row(false)), read(20, row(true))] }).turn?.type).toBe('turnOn')
    const compose = (state: boolean) => [el({ identifier: 'form.notify', frame: { x: 0, y: 0.3, width: 1, height: 0.06 }, checked: state }), el({ role: 'text', label: 'Notify', frame: { x: 0.8, y: 0.31, width: 0.1, height: 0.04 } })]
    expect(only({ actions: [act(10, { selector: { label: 'Notify' } })], trees: [read(5, compose(false)), read(20, compose(true))] }).turn?.type).toBe('turnOn')
  })

  it('leaves the agent\'s tap on a button that came up over a row that is a switch', () => {
    const page = (state: boolean) => [
      el({ identifier: 'form.notify', label: 'Notifications', frame: { x: 0, y: 0.3, width: 1, height: 0.1 }, checked: state }),
      el({ role: 'button', label: 'Allow', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } }),
    ]
    const s = only({ actions: [act(10, { selector: { label: 'Allow' } })], trees: [read(5, page(false)), read(20, page(true))] })
    expect(s).toMatchObject({ step: { type: 'tapOn', selector: { label: 'Allow' } } })
    expect(s).not.toHaveProperty('turn')
  })

  it('is named by its id when its name says its state, and marked when it has none', () => {
    const own = (state: boolean, identifier?: string) => [el({ ...(identifier ? { identifier } : {}), label: state ? 'On' : 'Off', checked: state })]
    expect(only({ actions: [act(10)], trees: [read(5, own(false, 'wifi')), read(20, own(true, 'wifi'))] })).toMatchObject({ turn: { type: 'turnOn', selector: { id: 'wifi' } } })
    expect(only({ actions: [act(10)], trees: [read(5, soundPage(false)), read(20, soundPage(true))] })).toMatchObject({ turn: { selector: { label: 'Sound is off' } }, fragile: 'state-name' })
    // With nothing else to know it by, the switch after is not known to be the one pressed.
    expect(only({ actions: [act(10)], trees: [read(5, own(false)), read(20, own(true))] })).not.toHaveProperty('turn')
  })

  it('reaches the flow, and is named again by Verify when it pressed', () => {
    const own = (state: boolean) => [el({ identifier: 'wifi', label: state ? 'On' : 'Off', checked: state })]
    const c: AgentCapture = { actions: [{ kind: 'launch', at: 0 }, act(10)], trees: [read(5, own(false)), read(20, own(true))] }
    const made = agentFlow(agentSteps(c), { name: 'f' })
    if (!made.ok) throw new Error('refused')
    expect(made.flow.yaml).toContain('turnOn')
    const k = made.flow.steps.findIndex((s) => s.type === 'turnOn')
    const named = namedByVerify(c, made.flow, [{ index: k, status: 'passed', named: { id: 'wifi' } }], { name: 'f' })
    expect(named.flow.steps[k]).toEqual({ type: 'turnOn', selector: { id: 'wifi' } })
  })
})

describe('runFlow — how a turn names a switch whose name says its state', () => {
  const own = (on: boolean) => [el({ identifier: 'wifi', label: on ? 'On' : 'Off', checked: on })]
  it.each([
    ['its id', own, 'Off', { named: { id: 'wifi' } }],
    ['the name, marked, with no id of its own', soundPage, 'Sound is off', { named: { label: 'Sound is off', exact: true }, namedByState: true }],
  ] as const)('by %s', async (_what, page, label, want) => {
    let on = false, now = 0
    const driver = { queryUITree: async () => { now += 5; return page(on) }, tap: async () => { on = !on }, screenshot: async () => Buffer.from('') } as unknown as FlowDriver
    const r = await runFlow({ name: 'f', steps: [{ type: 'turnOn', selector: { label } }] }, driver, { clock: { now: () => now, sleep: async (ms: number) => { now += ms } }, defaultTimeoutMs: 2000, nameTouches: true })
    expect(r.steps[0]).toMatchObject({ status: 'passed', pressed: true, ...want })
    expect('namedByState' in r.steps[0]!).toBe('namedByState' in want)
  })
})

describe('runFlow — what a turn says of its press', () => {
  const device = (press: (state: boolean) => boolean, start: boolean) => {
    let state = start, now = 0, taps = 0
    const driver = { queryUITree: async () => { now += 5; return toggle('Wi-Fi', state) }, tap: async () => { taps++; state = press(state) }, screenshot: async () => Buffer.from('') } as unknown as FlowDriver
    return { driver, taps: () => taps, clock: { now: () => now, sleep: async (ms: number) => { now += ms } } }
  }
  const run = async (d: ReturnType<typeof device>) => (await runFlow({ name: 'f', steps: [{ type: 'turnOff', selector: { text: 'Wi-Fi' } }] }, d.driver, { clock: d.clock, defaultTimeoutMs: 2000, nameTouches: true })).steps[0]!

  it('says it pressed when it passed and when it did not turn, and nothing when it was so already', async () => {
    expect(await run(device((s) => !s, true))).toMatchObject({ status: 'passed', pressed: true, named: { label: 'Wi-Fi', exact: true } })
    const stays = device((s) => s, true)
    expect(await run(stays)).toMatchObject({ status: 'failed', pressed: true })
    expect(stays.taps()).toBe(1)
    const already = await run(device((s) => !s, false))
    expect(already.status).toBe('passed')
    expect(already).not.toHaveProperty('pressed')
    expect(already).not.toHaveProperty('named')
  })
})

// PR 5: an Android settings row's switch has the id every row's has; the title of its row is what tells them apart.
describe('a switch reported with its row\'s title', () => {
  const SWITCH = { identifier: 'android:id/switch_widget', traits: 0 }
  const titled = (rowLabel: string, checked = false): TouchObservation => observed(checked, { element: { ...SWITCH, frame: at(0.3) }, rowLabel })
  const page = (...rows: Array<[string, boolean]>): UIElement[] => rows.flatMap(([t, on], i) => settingsRow(t, on, 0.3 + i * 0.1))
  const matchTap = (tree: UIElement[], touched: TouchObservation) => matchStep(tap(0, touched), { tree, postures: [], platform: 'android' })

  it('is that row\'s wherever the list rests, not the one now under the point', () => {
    const tree = page(['Vibrate', false], ['Wi-Fi', false])
    expect(switchAt(tree, KNOB, titled('Wi-Fi'))).toEqual({ control: tree[3], selector: { label: 'Wi-Fi', exact: true } })
    expect(reportedTap(tree, KNOB, titled('Wi-Fi'))).toEqual({ element: tree[3] })
  })
  it('is none of them when two rows have the title, or none has', () => {
    for (const tree of [page(['Wi-Fi', false], ['Wi-Fi', false]), page(['Vibrate', false], ['Sound', false])]) {
      expect(switchAt(tree, KNOB, titled('Wi-Fi'))).toBeNull()
      expect(matchTap(tree, titled('Wi-Fi'))).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'no-selector' })
    }
    // Two: not to be searched for either. None: it may be further down.
    expect(reportedTap(page(['Wi-Fi', false], ['Wi-Fi', false]), KNOB, titled('Wi-Fi'))).toBe('point')
    expect(reportedTap(page(['Vibrate', false]), KNOB, titled('Wi-Fi'))).toBeNull()
  })
  it('is not whatever else lies under the point now', () => {
    const edit = el({ role: 'button', label: 'Edit' })
    for (const tree of [[edit], [edit, ...settingsRow('Wi-Fi', false, 0.6)]]) {
      expect(matchTap(tree, titled('Wi-Fi'))).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'no-selector' })
    }
    // A Compose row is the control, and its text is in it.
    const row = [el({ rowLabel: 'Wi-Fi', checked: false, frame: { x: 0, y: 0.3, width: 1, height: 0.06 } }), el({ role: 'text', label: 'Wi-Fi', frame: { x: 0.7, y: 0.31, width: 0.3, height: 0.04 } })]
    expect(matchTap(row, titled('Wi-Fi'))).toMatchObject({ step: { type: 'tapOn', selector: { text: 'Wi-Fi' } } })
  })
  it('is searched for, and told from another\'s retry, by the title', () => {
    expect(recordedSelector(titled('Wi-Fi'))).toEqual({ label: 'Wi-Fi', exact: true })
    expect(retryCandidates([tap(0, titled('Wi-Fi')), tap(2_000, titled('Vibrate'))])).toEqual([])
    expect(retryCandidates([tap(0, titled('Wi-Fi')), tap(2_000, titled('Wi-Fi'))])).toEqual([[0, 1]])
    // Found the other way by the second: the first turned it, whatever the pictures show (iOS 26.4, three taps, two lost).
    expect(retryCandidates([tap(0, titled('Wi-Fi', false)), tap(2_000, titled('Wi-Fi', true))])).toEqual([])
  })
  it('is tapped by the title where it is no turn, never by its place among the switches', () => {
    const tree = page(['Wi-Fi', false], ['Vibrate', false])
    expect(tapSelector(tree, tree[1]!)).toEqual({ text: 'Wi-Fi' })
    // Alone on the screen too, where the id would find it.
    expect(tapSelector(tree.slice(0, 2), tree[1]!)).toEqual({ text: 'Wi-Fi' })
    expect(matchTap(tree, titled('Wi-Fi'))).toMatchObject({ step: { type: 'tapOn', selector: { text: 'Wi-Fi' } } })
    const heading = [el({ role: 'text', label: 'Wi-Fi', frame: { x: 0, y: 0.1, width: 1, height: 0.05 } }), ...tree]
    expect(tapSelector(heading, tree[1]!)).toBeNull()
    // Nor by a heading's own id, which is not the row's.
    expect(tapSelector([{ ...heading[0]!, identifier: 'heading' }, ...tree], tree[1]!)).toBeNull()
    expect(matchTap(heading, titled('Wi-Fi'))).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'no-selector' })
  })
  it('keeps an id of the app\'s own', () => {
    const tree = [el({ role: 'text', label: 'Wi-Fi', frame: { x: 0, y: 0.31, width: 0.3, height: 0.04 } }), el({ identifier: 'com.app:id/wifi', rowLabel: 'Wi-Fi', checked: false })]
    expect(tapSelector(tree, tree[1]!)).toEqual({ id: 'com.app:id/wifi' })
  })
  it('whose title says its state is known only where it is on already, and its name is marked', () => {
    const on = soundPage(true)
    const found = switchAt(on, KNOB, titled('Sound is off', false))
    expect(found?.control).toBe(on[1])
    expect(namedAsRecorded(on, on[1]!, titled('Sound is off', false))).toEqual({ selector: { label: 'Sound is on', exact: true }, byState: true })
    // Off where the tap turned it off: it would have to be pressed to know, and may be another row's.
    expect(switchAt(soundPage(false), KNOB, titled('Sound is on', true))).toBeNull()
    expect(namedAsRecorded(on, on[1]!, titled('Sound is on', false))).toEqual({ selector: { label: 'Sound is on', exact: true } })
  })
  it('is marked too where only an id its rows can share would be left', () => {
    const tree = [el({ identifier: 'com.app:id/toggle', rowLabel: 'Sound is on', checked: true }), el({ role: 'text', label: 'Sound is on', frame: { x: 0, y: 0.31, width: 0.3, height: 0.04 } })]
    expect(namedAsRecorded(tree, tree[0]!, titled('Sound is off'))).toEqual({ selector: { label: 'Sound is on', exact: true }, byState: true })
  })
  it('is no mismatch with the switch an agent asked for by its place', () => {
    const tree = page(['Wi-Fi', false], ['Vibrate', false])
    const capture: AgentCapture = { actions: [{ kind: 'tap', at: 10, point: KNOB, selector: { id: 'android:id/switch_widget', index: 0 }, observed: titled('Wi-Fi') } as unknown as AgentAction], trees: [{ at: 5, elements: tree }] } as unknown as AgentCapture
    expect(agentSteps(capture)[0]).not.toHaveProperty('mismatch')
    // Nor with what is around it.
    const around = el({ role: 'other', identifier: 'wifi_row', frame: { x: 0, y: 0.29, width: 1, height: 0.07 } })
    expect(agentSteps({ ...capture, actions: [{ ...capture.actions[0]!, selector: { id: 'wifi_row' } } as AgentAction], trees: [{ at: 5, elements: [around, ...tree] }] })[0]).not.toHaveProperty('mismatch')
    ;(capture.actions[0] as { observed: TouchObservation }).observed = titled('Vibrate')
    expect(agentSteps(capture)[0]).toHaveProperty('mismatch')
  })
})

describe('a report that fits several elements and does not say which', () => {
  const icon = (y: number, id = 'com.app:id/more') => el({ role: 'button', identifier: id, frame: at(y) })
  const said = (id: string, y: number): TouchObservation => observed(undefined, { element: { identifier: id, traits: 0, frame: at(y) } })
  it('is the one still in its place, and otherwise keeps the point', () => {
    const still = [icon(0.3), icon(0.5)]
    expect(reportedTap(still, KNOB, said('com.app:id/more', 0.3))).toEqual({ element: still[0] })
    const moved = [icon(0.295), icon(0.47)]
    expect(reportedTap(moved, KNOB, said('com.app:id/more', 0.3))).toBe('point')
    expect(matchStep(tap(0, said('com.app:id/more', 0.3)), { tree: moved, postures: [], platform: 'android' })).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'no-selector' })
  })
  it('is the only one with an id of the app\'s own, said to have moved', () => {
    const one = [icon(0.5)]
    expect(reportedTap(one, KNOB, said('com.app:id/more', 0.3))).toEqual({ element: one[0], moved: true })
    expect(reportedTap(one, KNOB, said('com.app:id/more', 0.5))).toEqual({ element: one[0] })
    // Not a resource id: nothing shares it.
    const ios = [icon(0.5, 'more')]
    expect(reportedTap(ios, KNOB, said('more', 0.3))).toEqual({ element: ios[0] })
  })
  it('is a field by its id wherever it is, which its label never tells', () => {
    const field = [el({ role: 'input', identifier: 'android:id/edit', frame: at(0.5) })]
    const typed = observed(undefined, { element: { identifier: 'android:id/edit', traits: 0, input: true, frame: at(0.3) } })
    expect(reportedTap(field, KNOB, typed)).toEqual({ element: field[0] })
    expect(recordedSelector(typed)).toEqual({ id: 'android:id/edit' })
  })
  it('has no name to search by when it is the id of every row\'s switch', () => {
    expect(recordedSelector(said('android:id/switch_widget', 0.3))).toBeNull()
    expect(recordedSelector(said('com.app:id/more', 0.3))).toEqual({ id: 'com.app:id/more' })
  })
  it('turns no switch where the name it had is gone from the screen, unless it stands where it did', () => {
    const tree = [el({ label: 'On', checked: true })]
    const named = (y: number) => observed(false, { element: { label: 'Off', traits: 0, frame: { ...at(y), y } } })
    expect(switchAt(tree, KNOB, named(0.31))?.control).toBe(tree[0])
    expect(switchAt(tree, KNOB, named(0.5))).toBeNull()
  })
})
