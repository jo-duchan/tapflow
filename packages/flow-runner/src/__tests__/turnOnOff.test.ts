import { afterEach, describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { UIElement } from '@tapflowio/agent-core'
import type { ReachResult } from '@tapflowio/protocol'
import { runFlow, type EngineClock, type EngineOptions, type FlowDriver } from '../engine.js'
import { TransientQueryError } from '../errors.js'
import { TRANSITION_MS, type LastAction } from '../pace.js'
import { parseFlow } from '../schema.js'
import { flowToYaml } from '../capture/yaml.js'

const el = (over: Partial<UIElement>): UIElement => ({ role: 'switch', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 }, enabled: true, ...over })
const ROW = { x: 0.04, y: 0.3, width: 0.92, height: 0.06 }
/** A SwiftUI Toggle: a named row that is a switch, and the unnamed switch that acts at its end. */
const toggle = (on: boolean): UIElement[] => [el({ label: 'Wi-Fi', frame: ROW, checked: on }), el({ checked: on })]
const wifi = (on: boolean | undefined, over: Partial<UIElement> = {}): UIElement[] => [el({ identifier: 'wifi', label: 'Wi-Fi', ...(on === undefined ? {} : { checked: on }), ...over })]

type Screen = UIElement[] | Error
interface Rig { driver: FlowDriver; taps: Array<[number, number]>; clock: EngineClock; at: () => number }

/** A device whose screen is a function of the time and of when it was pressed, on a clock that only the run moves. */
function rig(screen: (now: number, pressedAt: number | undefined) => Screen, reach?: (e: UIElement) => ReachResult): Rig {
  let now = 0
  let pressedAt: number | undefined
  const taps: Array<[number, number]> = []
  const driver = {
    queryUITree: async () => {
      const s = screen(now, pressedAt)
      now += 5
      if (s instanceof Error) throw s
      return s
    },
    tap: async (x: number, y: number) => { taps.push([x, y]); pressedAt = now },
    launchApp: async () => {}, openUrl: async () => {}, screenshot: async () => Buffer.from('PNG'),
    ...(reach ? { reach: async ([e]: UIElement[]) => [reach(e!)] } : {}),
  } as unknown as FlowDriver
  return { driver, taps, clock: { now: () => now, sleep: async (ms) => { now += ms } }, at: () => now }
}

const run = (r: Rig, step: string, options: EngineOptions = {}) =>
  runFlow(parseFlow(`steps:\n${step.split('\n').map((s) => `  - ${s}`).join('\n')}\n`, 't.yaml'), r.driver, { clock: r.clock, defaultTimeoutMs: 2000, ...options })

/** Makes every read take `readMs`, and cuts one off that was given less, as a real driver's signal does. */
function slow(r: Rig, readMs: number): Rig {
  const given = new WeakMap<AbortSignal, number>()
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const { signal } = new AbortController()
    given.set(signal, ms)
    return signal
  })
  const read = r.driver.queryUITree.bind(r.driver)
  r.driver.queryUITree = async (signal) => {
    const ms = (signal && given.get(signal)) ?? Infinity
    await r.clock.sleep(Math.min(ms, readMs))
    if (ms < readMs) throw new TransientQueryError('aborted due to timeout')
    return read(signal)
  }
  return r
}
afterEach(() => { vi.restoreAllMocks() })

describe('turnOn / turnOff — the flow file', () => {
  it('takes any selector, and is written back as it was read', () => {
    const yaml = 'steps:\n  - turnOn: Wi-Fi\n  - turnOff: { id: wifi, timeout: 3 }\n  - turnOn: { role: switch, index: 1 }\n'
    const { steps } = parseFlow(yaml, 't.yaml')
    expect(steps).toEqual([
      { type: 'turnOn', selector: { text: 'Wi-Fi' } },
      { type: 'turnOff', selector: { id: 'wifi', timeoutMs: 3000 } },
      { type: 'turnOn', selector: { role: 'switch', index: 1 } },
    ])
    expect(parseFlow(flowToYaml({ name: 'f', steps }), 't.yaml').steps).toEqual(steps)
  })

  it.each([
    ['a point', 'turnOn: [0.5, 0.5]', /"turnOn" needs an element, not a point/],
    ['at', 'turnOn: { label: Wi-Fi, at: { role: switch } }', /unknown selector keys: at/],
    ['checked', 'turnOff: { id: wifi, checked: false }', /unknown selector keys: checked/],
    ['check', 'check: Wi-Fi', /unknown step "check" \(to turn a switch or checkbox on, use turnOn\)/],
    ['uncheck', 'uncheck: Wi-Fi', /use turnOff/],
    ['a step named like an object member', 'constructor: x', /unknown step "constructor"$/],
  ])('refuses %s', (_, step, message) => {
    expect(() => parseFlow(`steps:\n  - ${step}\n`, 't.yaml')).toThrow(message)
  })

  it('takes expect beside it, and is written back as it was read', () => {
    const { steps } = parseFlow('steps:\n  - turnOn: Wi-Fi\n    expect: { appear: [{ text: Networks }] }\n  - turnOff: { id: wifi }\n    expect: { gone: [{ text: Networks }] }\n', 't.yaml')
    expect(steps).toEqual([
      { type: 'turnOn', selector: { text: 'Wi-Fi' }, expect: { appear: [{ text: 'Networks' }] } },
      { type: 'turnOff', selector: { id: 'wifi' }, expect: { gone: [{ text: 'Networks' }] } },
    ])
    expect(parseFlow(flowToYaml({ name: 'f', steps }), 't.yaml').steps).toEqual(steps)
  })

  it('is in the JSON schema', () => {
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'schema', 'tapflow-flow.schema.json'), 'utf8')) as { definitions: { step: { oneOf: Array<{ properties?: Record<string, { $ref?: string }>; then?: { anyOf: Array<{ required: string[] }> } }> } } }
    const props = schema.definitions.step.oneOf.find((s) => s.properties?.tapOn)!.properties!
    expect([props.turnOn?.$ref, props.turnOff?.$ref]).toEqual(['#/definitions/selector', '#/definitions/selector'])
    const step = schema.definitions.step.oneOf.find((s) => s.properties?.tapOn)!
    expect(step.then!.anyOf.flatMap((x) => x.required).sort()).toEqual(['longPressOn', 'tapOn', 'turnOff', 'turnOn'])
  })
})

describe('turnOn / turnOff — the press', () => {
  it.each([['turnOn', true], ['turnOff', false]] as const)('%s presses nothing when it is so already, and says so', async (step, on) => {
    const r = rig(() => wifi(on))
    const result = await run(r, `${step}: { id: wifi }`)
    expect(result.status).toBe('passed')
    expect(r.taps).toEqual([])
    expect(result.steps[0]!.name).toMatch(on ? /: already on$/ : /: already off$/)
    expect(result.steps[0]!.reach).toBeUndefined()
  })

  it.each([['turnOn', true], ['turnOff', false]] as const)('%s presses once and waits for the state, however late', async (step, on) => {
    const r = rig((now, at) => wifi(at !== undefined && now - at > 900 ? on : !on))
    const result = await run(r, `${step}: { id: wifi }`)
    expect(result.status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.33]])
    expect(result.steps[0]!.name).not.toContain('already')
  })

  it('fails when the state does not change, having pressed once: a second press would undo a late first', async () => {
    const r = rig(() => wifi(false))
    const result = await run(r, 'turnOn: { id: wifi }')
    expect(result.failureMessage).toContain('was pressed, but did not turn on within 2s')
    expect(result.failureKind).toBe('product')
    expect(r.taps).toHaveLength(1)
  })

  it('presses the switch inside a SwiftUI Toggle, not the row centre, which does nothing', async () => {
    const r = rig((_, at) => toggle(at !== undefined))
    expect((await run(r, 'turnOn: { label: Wi-Fi, role: switch }')).status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.33]])
  })

  it('takes a name the row and the text in it both carry, as a SwiftUI Toggle\'s is: only one of them turns on', async () => {
    const text = el({ role: 'text', label: 'Wi-Fi', frame: { x: 0.05, y: 0.31, width: 0.2, height: 0.03 } })
    const r = rig((_, at) => [...toggle(at !== undefined), text])
    expect((await run(r, 'turnOn: Wi-Fi')).status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.33]])
    // A tap means whichever it says, so it still has to say.
    expect((await run(rig(() => [...toggle(false), text]), 'tapOn: Wi-Fi')).failureMessage).toContain('2 elements match')
  })

  it('still refuses two switches of one name, and suggests only what can be turned on', async () => {
    const r = rig(() => [...wifi(false, { label: 'Enabled', identifier: 'a' }), el({ identifier: 'b', label: 'Enabled', checked: false, frame: { x: 0.8, y: 0.5, width: 0.1, height: 0.04 } }), el({ role: 'text', label: 'Enabled', frame: { x: 0, y: 0.5, width: 0.2, height: 0.04 } })])
    const result = await run(r, 'turnOn: Enabled')
    expect(result.failureMessage).toContain('2 elements match')
    expect(result.steps[0]!.suggestions!.map((s) => s.element.role)).toEqual(['switch', 'switch'])
  })

  it('finds the one inside by its state, not its role: a Compose switch is a plain view', async () => {
    const r = rig((_, at) => [el({ role: 'other', identifier: 'row', frame: ROW }), el({ role: 'other', checked: at !== undefined }), el({ role: 'other', label: 'x', frame: { x: 0.05, y: 0.31, width: 0.1, height: 0.02 } })])
    expect((await run(r, 'turnOn: { id: row }')).status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.33]])
  })

  it('presses the switch of the one SwiftUI Toggle in a cell, which the tree has as two', async () => {
    const cell = el({ role: 'cell', identifier: 'c', frame: { x: 0, y: 0.29, width: 1, height: 0.08 } })
    const r = rig((_, at) => [cell, ...toggle(at !== undefined)])
    expect((await run(r, 'turnOn: { id: c }')).status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.33]])
  })

  it('does not search again for one it has just found: on a slow device what is left of the wait cuts that off', async () => {
    let reads = 0
    const r = rig((_, at) => { if (at === undefined) reads++; return wifi(at !== undefined) })
    expect((await run(r, 'turnOn: { id: wifi }')).status).toBe('passed')
    expect(reads).toBe(1)
  })

  it.each([['one to press', false], ['one that is so already', true]])('gives a slow device time to read %s again after the wait for the page', async (_, on) => {
    const r = slow(rig((_now, at) => wifi(on || at !== undefined)), 2500)
    const result = await run(r, 'turnOn: { id: wifi, timeout: 2.6 }', { lastAction: { at: 2400, screen: [] } })
    expect(result.failureMessage).toBeUndefined()
    expect(r.taps).toHaveLength(on ? 0 : 1)
  })

  it('presses an unnamed switch picked by index, while turning it on brings more below it', async () => {
    const at = (y: number, checked: boolean) => el({ checked, frame: { x: 0.8, y, width: 0.12, height: 0.04 } })
    const r = rig((_, t) => (t === undefined ? [at(0.2, true), at(0.3, false)] : [at(0.2, true), at(0.3, true), at(0.4, false)]))
    expect((await run(r, 'turnOn: { role: switch, index: 1 }')).status).toBe('passed')
    expect(r.taps).toEqual([[0.86, 0.32]])
  })
})

describe('turnOn / turnOff — refused without a press', () => {
  const card = (over: Partial<UIElement>) => el({ role: 'cell', identifier: 'card', frame: { x: 0, y: 0.2, width: 1, height: 0.3 }, ...over })
  const second = (over: Partial<UIElement>) => el({ frame: { x: 0.8, y: 0.4, width: 0.12, height: 0.04 }, ...over })
  it.each<[string, string, UIElement[], RegExp]>([
    ['text, which is neither on nor off', 'turnOff: Wi-Fi', [el({ role: 'text', label: 'Wi-Fi' })], /does not say whether it is on or off, so it was not pressed/],
    ['a switch an older agent leaves without a state', 'turnOff: { id: wifi }', wifi(undefined), /update the agent/],
    ['two inside', 'turnOn: { id: card }', [card({}), el({ checked: false }), second({ checked: false })], /has 2 switches or checkboxes inside it/],
    ['two inside, one of unknown state', 'turnOn: { id: card }', [card({}), el({ checked: true }), second({})], /has 2 switches or checkboxes inside it/],
    ['a card whose own state is not that of the button in it', 'turnOn: { id: card }', [card({ role: 'other', checked: false }), el({ checked: true })], /is off while the control inside it is on/],
    ['a disabled one', 'turnOn: { id: wifi }', wifi(false, { enabled: false }), /is disabled, so it cannot be turned on/],
  ])('%s', async (_, step, tree, message) => {
    const r = rig(() => tree)
    const result = await run(r, step)
    expect(result.failureMessage).toMatch(message)
    expect(result.failureKind).toBe('product')
    expect(r.taps).toEqual([])
    // One wait for all of it, not one each.
    expect(r.at()).toBeLessThan(2600)
  })

  it('decides on the screen read last: one that came on while the device could not be asked is not pressed off', async () => {
    let asked = 0
    const r = rig((now, at) => wifi(at === undefined && now > 60), (e) => {
      if (asked++ === 0) throw new TransientQueryError('502')
      return { state: 'reachable', point: [0.86, 0.33], atCentre: true, frame: e.frame } as ReachResult
    })
    expect((await run(r, 'turnOn: { id: wifi }')).status).toBe('passed')
    expect(r.taps).toEqual([])
  })

  it('waits for a disabled one to be enabled', async () => {
    const r = rig((now, at) => wifi(at !== undefined, { enabled: now > 800 }))
    expect((await run(r, 'turnOn: { id: wifi }')).status).toBe('passed')
    expect(r.taps).toHaveLength(1)
  })

  it('a covered one fails naming the cover', async () => {
    const r = rig(() => wifi(false), () => ({ state: 'occluded', by: 'Tab Bar' }) as ReachResult)
    const result = await run(r, 'turnOn: { id: wifi }')
    expect(result.failureMessage).toContain('is covered by Tab Bar')
    expect(r.taps).toEqual([])
  })

  it('a covered switch in a row that is itself reached fails naming the cover, and a blip in asking does not stop it', async () => {
    const reach = (inner: () => ReachResult) => (e: UIElement) =>
      (e.label ? { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: e.frame } as ReachResult : inner())
    const r = rig((_, at) => toggle(at !== undefined), reach(() => ({ state: 'occluded', by: 'Help' }) as ReachResult))
    expect((await run(r, 'turnOn: Wi-Fi')).failureMessage).toContain('is covered by Help')
    expect(r.taps).toEqual([])
    const blip = rig((_, at) => toggle(at !== undefined), reach(() => { throw new TransientQueryError('502') }))
    expect((await run(blip, 'turnOn: Wi-Fi')).status).toBe('passed')
  })

  it('gives the wait for it to be enabled and the wait for a touch to reach it one timeout between them', async () => {
    const r = rig((now) => wifi(false, { enabled: now > 1500 }), () => ({ state: 'occluded', by: 'Tab Bar' }) as ReachResult)
    expect((await run(r, 'turnOn: { id: wifi }')).failureMessage).toContain('is covered by Tab Bar')
    expect(r.at()).toBeLessThan(2600)
  })

  it('does not press one that came to be so while the touch waited', async () => {
    // Off when it is first read, on by the time the slide-in has passed.
    const last: LastAction = { at: 0, screen: [] }
    const r = rig((now) => wifi(now > 300))
    const result = await run(r, 'turnOn: { id: wifi }', { lastAction: last })
    expect(result.steps[0]!.name).toMatch(/already on$/)
    expect(r.taps).toEqual([])
  })

  it('suggests lines under its own name', async () => {
    const r = rig(() => wifi(false, { label: 'Notifications' }))
    const result = await run(r, 'turnOff: Notificatons')
    expect(result.steps[0]!.suggestions?.map((s) => s.yaml)).toEqual(['turnOff: "Notifications"'])
  })
})

describe('turnOn / turnOff — a pass that is not one', () => {
  it('does not take a page still sliding in, or not yet loaded, for the answer: the state must hold past the window', async () => {
    // The page draws its default, off, and the stored value, on, comes 400 ms after the tap that opened it.
    const r = rig((now, at) => (at === undefined ? [el({ role: 'button', label: 'Settings' })] : wifi(r.taps.length < 2 && now - at > 400)))
    const result = await run(r, 'tapOn: Settings\nturnOff: { id: wifi }')
    expect(result.status).toBe('passed')
    expect(r.taps).toHaveLength(2)
    expect(result.steps[1]!.name).not.toContain('already')
  })

  it('nor the screen before the last action, when that is what it still shows', async () => {
    const before = [el({ checked: false })]
    const r = rig((now) => (now < 300 ? before : [el({ checked: r.taps.length === 0 })]))
    await run(r, 'turnOff: { role: switch }', { lastAction: { at: 0, screen: before } })
    expect(r.taps).toHaveLength(1)
  })

  it('leaves the last action as it was when it pressed nothing, so the next touch still waits the page out', async () => {
    let tappedNext = 0
    const page = [...wifi(true), el({ role: 'button', label: 'Next', frame: { x: 0, y: 0.8, width: 0.5, height: 0.05 } })]
    const r = rig(() => page)
    const tap = r.driver.tap.bind(r.driver)
    r.driver.tap = async (x, y) => { tappedNext = r.at(); return tap(x, y) }
    const result = await run(r, 'turnOn: { id: wifi }', { lastAction: { at: 0, screen: [] } })
    expect(result.lastAction).toMatchObject({ at: 0, screen: [] })
    const actionAt = r.at()
    await run(r, 'tapOn: Next', { lastAction: { at: actionAt, screen: [] } })
    expect(tappedNext).toBeGreaterThanOrEqual(actionAt + TRANSITION_MS)
  })

  it('counts its own press as the last action from the press, with the screen before it', async () => {
    const r = rig((now, at) => wifi(at !== undefined && now - at > 700))
    const result = await run(r, 'turnOn: { id: wifi }')
    expect(result.lastAction!.at).toBeLessThan(r.at() - 600)
    expect(result.lastAction!.screen![0]!.checked).toBe(false)
  })

  it.each<[string, string, UIElement[], UIElement[]]>([
    ['the first switch of the page the press opened', 'turnOff: { role: switch, index: 0 }', [el({ checked: true })], [el({ checked: false, frame: { x: 0.8, y: 0.6, width: 0.12, height: 0.04 } })]],
    ['its only switch, with no index', 'turnOff: { role: switch }', [el({ checked: true })], [el({ checked: false, frame: { x: 0.8, y: 0.6, width: 0.12, height: 0.04 } })]],
    ['the unnamed switch of a row whose label only contains it', 'turnOff: Wi-Fi', toggle(true), [el({ label: 'Wi-Fi calling', frame: ROW, checked: false }), el({ checked: false })]],
    ['the one switch left with an id that rows shared', 'turnOff: { id: sw, index: 0 }', [0.2, 0.3].map((y) => el({ identifier: 'sw', checked: true, frame: { x: 0.8, y, width: 0.12, height: 0.04 } })), [el({ identifier: 'sw', checked: false, frame: { x: 0.8, y: 0.6, width: 0.12, height: 0.04 } })]],
    ['another with the shared id whose label only contains it', 'turnOff: Wi-Fi', [el({ identifier: 'sw', label: 'Wi-Fi', checked: true }), el({ identifier: 'sw', label: 'Sound', checked: true, frame: ROW })], [el({ identifier: 'sw', label: 'Wi-Fi calling', checked: false })]],
    ['a second one with its id, come up above it', 'turnOff: { id: sw }', [el({ identifier: 'sw', checked: true })], [el({ identifier: 'sw', checked: false, frame: { x: 0.8, y: 0.1, width: 0.12, height: 0.04 } }), el({ identifier: 'sw', checked: false, frame: { x: 0.8, y: 0.6, width: 0.12, height: 0.04 } })]],
    ['one of another label in its place, when its id has come to be shared', 'turnOff: { id: sw }', [el({ identifier: 'sw', label: 'Wi-Fi', checked: true })], [el({ identifier: 'sw', label: 'Sound', checked: false }), el({ identifier: 'sw', label: 'Light', checked: false, frame: ROW })]],
    ['a row that took its place as it moved and changed its label', 'turnOff: Wi-Fi', [el({ identifier: 'row', label: 'Wi-Fi', checked: true }), el({ identifier: 'row', label: 'Sound', checked: false, frame: ROW })], [el({ identifier: 'row', label: 'Sound', checked: false }), el({ identifier: 'row', label: 'Wi-Fi, saving', checked: true, frame: ROW })]],
    ['another whose label only contains it', 'turnOff: Wi-Fi', [el({ label: 'Wi-Fi', checked: true })], [el({ label: 'Wi-Fi calling', checked: false })]],
  ])('does not read %s as the one it pressed', async (_, step, before, after) => {
    const r = rig((_, at) => (at === undefined ? before : after))
    const result = await run(r, step)
    expect(result.failureMessage).toContain('could not be found again on the screen after it')
    expect(r.taps).toHaveLength(1)
  })

  it('knows it by its id when its label says its state', async () => {
    const r = rig((_, at) => [el({ identifier: 'wifi', label: at === undefined ? 'Wi-Fi, off' : 'Wi-Fi, on', checked: at !== undefined })])
    expect((await run(r, 'turnOn: "Wi-Fi, off"')).status).toBe('passed')
  })

  const row = (label: string, y: number, checked: boolean) => el({ identifier: 'row', label, checked, frame: { x: 0, y, width: 1, height: 0.05 } })
  /** Android's settings row: named, with a switch that has every row's id and no name. */
  const pref = (label: string, y: number, checked: boolean) => [el({ role: 'cell', label, frame: { x: 0, y, width: 1, height: 0.05 } }), el({ identifier: 'switch_widget', checked, frame: { x: 0.8, y: y + 0.01, width: 0.12, height: 0.03 } })]
  it('reads the switch of the row it pressed, not the one of the row now in its place', async () => {
    const r = rig((_, at) => (at === undefined ? [...pref('Wi-Fi', 0.2, false), ...pref('Sound', 0.3, true)] : [...pref('Sound', 0.2, true), ...pref('Wi-Fi', 0.3, false)]))
    expect((await run(r, 'turnOn: Wi-Fi')).failureMessage).toContain('did not turn on')
    const gone = rig((_, at) => (at === undefined ? [...pref('Wi-Fi', 0.2, true), ...pref('Sound', 0.3, false)] : pref('Sound', 0.2, false)))
    expect((await run(gone, 'turnOff: Wi-Fi')).failureMessage).toContain('could not be found again')
  })

  it('reads the switch it pressed when another came up in the row before it', async () => {
    const extra = (checked: boolean) => el({ checked, frame: { x: 0.5, y: 0.31, width: 0.12, height: 0.04 } })
    const card = el({ role: 'cell', identifier: 'card', frame: ROW })
    const stuck = rig((_, at) => (at === undefined ? [card, el({ checked: false })] : [card, extra(true), el({ checked: false })]))
    expect((await run(stuck, 'turnOn: { id: card }')).failureMessage).toContain('did not turn on')
    const works = rig((_, at) => (at === undefined ? [card, el({ checked: false })] : [card, extra(false), el({ checked: true })]))
    expect((await run(works, 'turnOn: { id: card }')).status).toBe('passed')
  })

  it.each<[string, string, UIElement[], UIElement[]]>([
    ['in a row that moved down the list', 'turnOff: Wi-Fi', [...pref('Wi-Fi', 0.2, true), ...pref('Sound', 0.3, true)], [...pref('Sound', 0.2, true), ...pref('Wi-Fi', 0.3, false)]],
    ['with an id of its own, in a row that says its state', 'turnOn: "Wi-Fi, off"', [el({ role: 'cell', label: 'Wi-Fi, off', frame: ROW }), el({ identifier: 'wifi_switch', checked: false })], [el({ role: 'cell', label: 'Wi-Fi, on', frame: ROW }), el({ identifier: 'wifi_switch', checked: true })]],
    ['whose label says its state, as it pushes the row below down', 'turnOn: Wi-Fi', [row('Wi-Fi, off', 0.2, false), row('Sound, off', 0.3, false)], [row('Wi-Fi, on', 0.2, true), row('Sound, off', 0.4, false)]],
    ['whose label says its state, as another\'s does', 'turnOn: { id: row, index: 0 }', [row('OFF', 0.2, false), row('ON', 0.3, true)], [row('ON', 0.2, true), row('ON', 0.3, true)]],
    ['whose label says its state, among rows of one id', 'turnOn: Wi-Fi', [row('Wi-Fi, off', 0.2, false), row('Sound, off', 0.3, false)], [row('Wi-Fi, on', 0.2, true), row('Sound, off', 0.3, false)]],
    ['that a sorted list moved, by its label', 'turnOn: { id: row, index: 1 }', [row('Sound', 0.2, false), row('Wi-Fi', 0.3, false)], [row('Wi-Fi', 0.2, true), row('Sound', 0.3, false)]],
    ['that stays where it was as others with its id come up', 'turnOn: { id: row }', [row('', 0.2, false)], [row('', 0.2, true), row('', 0.3, false)]],
    ['that stays where it was as another of its name comes up', 'turnOn: Enabled', [el({ label: 'Enabled', checked: false })], [el({ label: 'Enabled', checked: false, frame: ROW }), el({ label: 'Enabled', checked: true })]],
  ])('knows one %s', async (_, step, before, after) => {
    const r = rig((_now, at) => (at === undefined ? before : after))
    const result = await run(r, step)
    expect(result.failureMessage).toBeUndefined()
    expect(r.taps).toHaveLength(1)
  })

  it('takes a state that went missing for unknown, never for off, and names the agent', async () => {
    const r = rig((_, at) => wifi(at === undefined ? true : undefined))
    const result = await run(r, 'turnOff: { id: wifi }')
    expect(result.failureMessage).toMatch(/was pressed, but no longer says whether it is on or off: an older agent does not report off/)
    expect(r.taps).toHaveLength(1)
  })

  it('presses a switch whose first read, longer than the window, caught its page just opened with the default drawn', async () => {
    let now = 0
    let opened: number | undefined
    let turned = false
    const driver = {
      queryUITree: async () => {
        now += opened === undefined ? 5 : 900
        if (opened === undefined) return [el({ role: 'button', label: 'Settings' })]
        // Up 800 ms after the tap, off; on once its stored value is in, 300 ms later.
        return now < opened + 800 ? [el({ role: 'button', label: 'Settings' })] : wifi(now >= opened + 1100 && !turned)
      },
      tap: async () => { if (opened === undefined) opened = now; else turned = true },
      screenshot: async () => Buffer.from('PNG'),
    } as unknown as FlowDriver
    const r = await runFlow(parseFlow('steps:\n  - tapOn: Settings\n  - turnOff: { id: wifi }\n', 't.yaml'), driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, defaultTimeoutMs: 6000 })
    expect(r.status).toBe('passed')
    expect(turned).toBe(true)
  })

  // A progress bar, a carousel: each read finds something moved, so waiting for the screen to go quiet never ends.
  const bar = (now: number) => el({ role: 'image', label: 'bar', frame: { x: 0, y: 0, width: 0.1 + (now % 977) / 1200, height: 0.02 } })
  it('believes one that holds still on a screen that never does, and ends', async () => {
    const r = rig((now) => [...wifi(true), bar(now)])
    const result = await run(r, 'turnOn: { id: wifi }', { lastAction: { at: -300, screen: [] } })
    expect(result.steps[0]!.name).toMatch(/already on$/)
    expect(r.taps).toEqual([])
    expect(r.at()).toBeLessThan(2 * TRANSITION_MS + 200)
  })

  it('counts that from when this one showed, not one read before it elsewhere', async () => {
    // A page arrives at 500 ms drawing its default, off; the stored value, on, is in 900 ms later.
    const r = rig((now) => [el({ checked: now < 500 ? false : now > 1400 && r.taps.length === 0, frame: { x: 0.8, y: now < 500 ? 0.1 : 0.31, width: 0.12, height: 0.04 } }), bar(now)])
    expect((await run(r, 'turnOff: { role: switch }', { lastAction: { at: 0, screen: [] } })).status).toBe('passed')
    expect(r.taps).toHaveLength(1)
  })

  it.each([['named', (l: string, c: boolean) => [el({ label: l, checked: c })]], ['unnamed, in a named row', (l: string, c: boolean) => [el({ label: l, checked: c, frame: ROW }), el({ checked: c })]]])('nor one of another name that came up in its place: %s', async (_, page) => {
    const r = rig((now) => [...(now < 900 ? page('Wi-Fi', false) : page('Bluetooth', now > 1400 && r.taps.length === 0)), bar(now)])
    expect((await run(r, 'turnOff: { role: switch, index: 0 }', { lastAction: { at: 0, screen: [] } })).status).toBe('passed')
    expect(r.taps).toHaveLength(1)
  })

  it('gives up on one that itself never holds still, near its timeout', async () => {
    const r = rig((now) => wifi(true, { frame: { x: 0.1 + (now % 977) / 1200, y: 0.3, width: 0.1, height: 0.04 } }))
    const result = await run(r, 'turnOn: { id: wifi }', { lastAction: { at: 0, screen: [] } })
    expect(result.failureMessage).toContain('is on, but kept changing or moving')
    expect(r.at()).toBeLessThan(2000 + 3 * TRANSITION_MS + 200)
  })

  it('is the environment\'s failure when no screen could be read after the press', async () => {
    const r = rig((_, at) => (at === undefined ? wifi(false) : new TransientQueryError('502')))
    const result = await run(r, 'turnOn: { id: wifi }')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain('was pressed, but the screen could not be read')
  })
})

describe('turnOn / turnOff — with expect', () => {
  const text = (label: string): UIElement => el({ role: 'text', label, frame: { x: 0.05, y: 0.5, width: 0.4, height: 0.03 } })
  const NETWORKS = 'turnOn: { id: wifi }\n    expect: { appear: [{ text: Networks }] }'
  const steps = (r: Rig, yaml: string, options: EngineOptions = {}) =>
    runFlow(parseFlow(`steps:\n  - ${yaml}\n`, 't.yaml'), r.driver, { clock: r.clock, defaultTimeoutMs: 2000, ...options })
  /** The switch turns `flips` ms after the press, and `also` is on the screen as `when` says, from the press. */
  const reveals = (flips: number, also: string, when: (since: number) => boolean) =>
    rig((now, at) => [...wifi(at !== undefined && now - at >= flips), ...(at !== undefined && when(now - at) ? [text(also)] : [])])

  it('passes once the switch turned and the rest came, the later of the two', async () => {
    for (const [flips, comes] of [[0, 900], [900, 0]] as const) {
      const r = reveals(flips, 'Networks', (t) => t >= comes)
      const result = await steps(r, NETWORKS)
      expect(result.steps[0]).toMatchObject({ status: 'passed', effect: 'confirmed' })
      expect(r.taps).toHaveLength(1)
      expect(r.at()).toBeGreaterThanOrEqual(900)
    }
  })

  it('counts a toast that came and went before the switch turned', async () => {
    const r = reveals(1200, 'Networks', (t) => t < 500)
    expect((await steps(r, NETWORKS)).steps[0]).toMatchObject({ status: 'passed', effect: 'confirmed' })
  })

  it('fails naming what did not come, when the switch did turn', async () => {
    const result = await steps(reveals(0, 'Networks', () => false), NETWORKS)
    expect(result.failureMessage).toMatch(/the touch was sent, but .*Networks.* did not appear within 2s/)
    expect(result.failureKind).toBe('product')
    expect(result.steps[0]).toMatchObject({ effect: 'failed', anchorFailure: { reason: 'not-shown', missing: { appear: [{ text: 'Networks' }] } } })
  })

  it.each([['came', true], ['did not either', false]])('says the switch did not turn first, when the rest %s', async (_, comes) => {
    const result = await steps(reveals(Infinity, 'Networks', () => comes), NETWORKS)
    expect(result.failureMessage).toContain('was pressed, but did not turn on within 2s')
    expect(result.steps[0]!.effect).toBeUndefined()
    expect(result.steps[0]!.anchorFailure).toBeUndefined()
  })

  it('judges what goes, and the switch\'s own state', async () => {
    const r = rig((_, at) => [...wifi(at === undefined), ...(at === undefined ? [text('Networks')] : [])])
    expect((await steps(r, 'turnOff: { id: wifi }\n    expect: { appear: [{ id: wifi, checked: false }], gone: [{ text: Networks }] }')).steps[0]).toMatchObject({ status: 'passed', effect: 'confirmed' })
  })

  it('fails when the screen looked so before the press, as a tap does', async () => {
    const r = rig((_, at) => [...wifi(at !== undefined), text('Networks')])
    const result = await steps(r, NETWORKS)
    expect(result.failureMessage).toContain('the screen already looked as this touch leaves it')
    expect(result.steps[0]!.anchorFailure?.reason).toBe('already')
  })

  it('says the switch did not turn first, when the screen looked so before the press too', async () => {
    const result = await steps(rig(() => [...wifi(false), text('Networks')]), NETWORKS)
    expect(result.failureMessage).toContain('was pressed, but did not turn on within 2s')
    expect(result.steps[0]!.anchorFailure).toBeUndefined()
  })

  it('keeps the switch turned once it was, when the rest comes on a page without it', async () => {
    const r = rig((now, at) => (at === undefined ? wifi(false) : now - at < 500 ? wifi(true) : [text('Networks')]))
    expect((await steps(r, NETWORKS)).steps[0]).toMatchObject({ status: 'passed', effect: 'confirmed' })
  })

  it('says off for a turnOff that pressed nothing', async () => {
    const result = await steps(rig(() => wifi(false)), 'turnOff: { id: wifi }\n    expect: { gone: [{ text: Networks }] }')
    expect(result.steps[0]!.name).toBe('turnOff(id="wifi"): already off, expect not checked')
  })

  it('waits for the rest as long as the selector was given, when that is longer than the run\'s wait', async () => {
    const yaml = (timeout: string) => `turnOn: { id: wifi${timeout} }\n    expect: { appear: [{ text: Networks }] }`
    expect((await steps(reveals(0, 'Networks', (t) => t >= 3000), yaml(', timeout: 4'))).status).toBe('passed')
    expect((await steps(reveals(0, 'Networks', (t) => t >= 1500), yaml(', timeout: 1'))).status).toBe('passed')
    expect((await steps(reveals(0, 'Networks', (t) => t >= 3000), yaml(''))).status).toBe('failed')
  })

  it.each([['not on the screen', []], ['on it already', [text('Networks')]]])('does not judge the rest when it pressed nothing, and says so: %s', async (_, also) => {
    const r = rig(() => [...wifi(true), ...also])
    const result = await steps(r, NETWORKS, { observeEffects: true })
    expect(result.steps[0]).toMatchObject({ status: 'passed', name: 'turnOn(id="wifi"): already on, expect not checked' })
    expect(result.steps[0]).not.toHaveProperty('effect')
    expect(result.steps[0]).not.toHaveProperty('observed')
    expect(r.taps).toEqual([])
  })

  it('nor when it came to be so while the touch waited, though the screen before a press had been read', async () => {
    const r = rig((now) => wifi(now > 300))
    const result = await steps(r, NETWORKS, { lastAction: { at: 0, screen: [] }, observeEffects: true })
    expect(result.steps[0]!.name).toMatch(/already on, expect not checked$/)
    expect(result.steps[0]).not.toHaveProperty('observed')
    expect(r.taps).toEqual([])
  })

  it('is watched as a tap is, so what it brought is not taken for a later touch\'s', async () => {
    const r = reveals(0, 'Networks', () => true)
    const result = await steps(r, 'turnOn: { id: wifi }', { observeEffects: true })
    expect(result.steps[0]!.observed?.appear).toContainEqual({ text: 'Networks', role: 'text' })
  })
})

describe('turnOn / turnOff — a row whose title is another element (Android settings, a Compose toggleable)', () => {
  const ID = 'android:id/switch_widget'
  const text = (label: string, y: number, over: Partial<UIElement> = {}): UIElement => el({ role: 'text', label, frame: { x: 0.05, y, width: 0.4, height: 0.03 }, ...over })
  const row = (title: string, y: number, on: boolean, over: Partial<UIElement> = {}): UIElement[] =>
    [text(title, y), el({ identifier: ID, rowLabel: title, checked: on, frame: { x: 0.8, y, width: 0.12, height: 0.04 }, ...over })]
  const HEAD = text('Settings', 0.05)
  const at = (r: Rig) => r.taps.map(([, y]) => Math.round(y * 100) / 100)

  it.each([['its title', 'turnOn: "Bold text"'], ['a part of it', 'turnOn: "Bold"'], ['its title and role', 'turnOn: { label: "Bold text", role: switch }'], ['its exact title', 'turnOn: { label: "Bold text", exact: true }']])(
    'finds the switch by %s, and presses that one', async (_, step) => {
      const r = rig((_n, p) => [HEAD, ...row('Contrast', 0.3, false), ...row('Bold text', 0.5, p !== undefined)])
      expect((await run(r, step)).status).toBe('passed')
      expect(at(r)).toEqual([0.52])
    })

  it('does not press one that is already on', async () => {
    const r = rig(() => [HEAD, ...row('Bold text', 0.5, true)])
    expect((await run(r, 'turnOn: "Bold text"')).status).toBe('passed')
    expect(r.taps).toEqual([])
  })

  it.each([
    ['part of several different texts', 'turnOn: "time"', [text('Date & time', 0.1), ...row('Set time automatically', 0.3, false), text('Used to set time zone', 0.5)]],
    ['part of several different texts, the row\'s title first', 'turnOn: "time"', [...row('Set time automatically', 0.3, false), text('Used to set time zone', 0.5)]],
    ['an id the titles share', 'turnOn: { id: "android:id/title" }', [text('Wi-Fi', 0.3, { identifier: 'android:id/title' }), row('Wi-Fi', 0.3, false)[1]!]],
    ['a bare text that is that id', 'turnOn: "android:id/title"', [text('Wi-Fi', 0.3, { identifier: 'android:id/title' }), row('Wi-Fi', 0.3, false)[1]!]],
    ['the title of two rows', 'turnOn: "Sound"', [...row('Sound', 0.3, false), ...row('Sound', 0.5, false)]],
    ['a title that a row the agent could not title has too', 'turnOn: "Sound"', [text('Sound', 0.3), el({ checked: false, frame: { x: 0.8, y: 0.3, width: 0.12, height: 0.04 } }), ...row('Sound', 0.5, false)]],
    ['a summary', 'turnOn: "1:00 PM"', [...row('24-hour', 0.3, false), text('1:00 PM', 0.34)]],
    ['a title and an index, which counts as tapOn does', 'turnOn: { label: "Bold text", index: 0 }', row('Bold text', 0.3, false)],
    ['the title as text, by role', 'turnOn: { label: "Bold text", role: text }', row('Bold text', 0.3, false)],
  ])('presses nothing for %s', async (_, step, tree) => {
    const r = rig(() => tree)
    expect((await run(r, step)).status).toBe('failed')
    expect(r.taps).toEqual([])
  })

  it('takes the control that has the name itself over a row titled so', async () => {
    const r = rig((_n, p) => [...row('Wi-Fi', 0.3, false), el({ label: 'Wi-Fi', checked: p !== undefined, frame: { x: 0.8, y: 0.7, width: 0.1, height: 0.04 } })])
    expect((await run(r, 'turnOn: "Wi-Fi"')).status).toBe('passed')
    expect(at(r)).toEqual([0.72])
  })

  it('leaves tapOn on the title', async () => {
    const r = rig(() => row('Bold text', 0.3, false))
    expect((await run(r, 'tapOn: "Bold text"')).status).toBe('passed')
    expect(r.taps[0]![0]).toBeCloseTo(0.25)
  })

  it('reads the row it pressed when the list moved, and not the one that took its place', async () => {
    const moved = (on: boolean) => rig((_n, p) => p === undefined
      ? [HEAD, ...row('A', 0.3, true), ...row('B', 0.4, false)]
      : [HEAD, ...row('New', 0.3, true), ...row('A', 0.4, true), ...row('B', 0.5, on)])
    expect((await run(moved(true), 'turnOn: "B"')).status).toBe('passed')
    expect((await run(moved(false), 'turnOn: "B"')).status).toBe('failed')
    const gone = rig((_n, p) => p === undefined ? [HEAD, ...row('B', 0.3, false), ...row('A', 0.4, true)] : [HEAD, ...row('A', 0.3, true)])
    expect((await run(gone, 'turnOn: "B"')).status).toBe('failed')
    // The same with a page above it that did not move.
    const above = [HEAD, text('One', 0.1), text('Two', 0.15), text('Three', 0.2)]
    const under = rig((_n, p) => p === undefined ? [...above, ...row('B', 0.3, false), ...row('A', 0.4, true)] : [...above, ...row('A', 0.3, true)])
    expect((await run(under, 'turnOn: "B"')).status).toBe('failed')
  })

  it.each([['says the state', 'Sound is on'], ['is no longer sent', undefined]])('passes when the title %s after the press', async (_, title) => {
    const r = rig((_n, p) => p === undefined
      ? [HEAD, text('Volume', 0.7), ...row('Sound is off', 0.3, false, { identifier: undefined })]
      : [HEAD, text('Volume', 0.7), text(title ?? 'Sound is off', 0.3), row('', 0.3, true, { identifier: undefined, rowLabel: title })[1]!])
    expect((await run(r, 'turnOn: "Sound is off"')).status).toBe('passed')
  })

  it('does not take the switch of a page the press opened, in the same place, for the one pressed', async () => {
    const r = rig((_n, p) => p === undefined
      ? [HEAD, text('Volume', 0.7), ...row('Wi-Fi', 0.3, false)]
      : [text('Networks', 0.05), text('Saved', 0.8), ...row('Notify me', 0.3, true)])
    expect((await run(r, 'turnOn: "Wi-Fi"')).status).toBe('failed')
  })

  it.each([ID, undefined])('nor on a page that kept only the back button (id %s)', async (identifier) => {
    const page = (head: string, title: string, on: boolean) => [text('Navigate up', 0.02), text(head, 0.05), ...row(title, 0.3, on, { identifier })]
    expect((await run(rig((_n, p) => p === undefined ? page('Network', 'Wi-Fi', false) : page('Saved', 'Notify me', true)), 'turnOn: "Wi-Fi"')).status).toBe('failed')
  })

  it.each([
    ['moved', [text('A banner', 0.1), ...row('Sound is on', 0.4, true, { identifier: 'app:id/sound' })]],
    ['now reads as another row did', [HEAD, ...row('Sound is on', 0.3, true, { identifier: 'app:id/sound' }), ...row('On', 0.5, true, { identifier: 'app:id/x' })]],
  ])('believes an id of the app\'s own when the title changed and %s', async (_, after) => {
    const r = rig((_n, p) => p === undefined ? [HEAD, ...row('Sound is off', 0.3, false, { identifier: 'app:id/sound' }), ...row('Sound is on', 0.5, true, { identifier: 'app:id/x' })] : after)
    expect((await run(r, 'turnOn: { id: "app:id/sound" }')).status).toBe('passed')
  })

  it('suggests the row by its title, for a turn and not for a tap', async () => {
    const tree = [HEAD, ...row('Contrast', 0.3, false), ...row('Bold text', 0.5, false)]
    const lines = async (step: string) => (await run(rig(() => tree), step)).steps[0]!.suggestions?.map((s) => [s.yaml, s.element.role, s.element.label])
    expect(await lines('turnOn: "Bold txet"')).toEqual([['turnOn: "Bold text"', 'switch', 'Bold text']])
    expect(await lines('tapOn: "Bold txet"')).toEqual([['tapOn: "Bold text"', 'text', 'Bold text']])
  })
})
