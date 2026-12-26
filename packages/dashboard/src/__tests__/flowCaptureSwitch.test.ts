import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { CapturedStep, RawStep } from '@tapflowio/flow-runner/browser'
import type { TouchObservation, UIElement } from '@tapflowio/protocol'

// Match replays a tap on a switch as the `turnOn` / `turnOff` it was (`turnSwitch`). The engine is the real one, on a
// device that acts: only the settle read is stubbed, whose waits are real time.
let device: Device
vi.mock('@tapflowio/flow-runner/browser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tapflowio/flow-runner/browser')>()),
  rangeStartOrientation: () => undefined,
  waitForStableScreen: async () => {
    if (device.pushes && device.presses === 1) device.pushed = true
    return (device.unread() ? null : { elements: device.tree() })
  },
  replayStep: async (_c: unknown, _s: string, raw: RawStep) => { device.raw.push(raw.kind); if (raw.kind === 'tap') device.press(raw.point) },
}))
const { matchRange, PauseLease } = await import('@/lib/flowCapture/runner')
const { toFlowSteps } = await import('@tapflowio/flow-runner/browser')
type Tap = ConstructorParameters<typeof PauseLease>[0]
type Channel = Parameters<typeof matchRange>[1]

const el = (over: Partial<UIElement>): UIElement => ({ role: 'switch', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 }, enabled: true, ...over })
const KNOB: [number, number] = [0.86, 0.33]

/** What pressing it does: a switch flips, a list item is chosen and stays so, `stuck` never changes. */
type Kind = 'switch' | 'choice' | 'stuck'
class Device {
  presses = 0
  raw: string[] = []
  shown = true
  /** The tree holds the row, scrolled past (iOS keeps such rows), until the list is swiped. */
  below = false
  /** Two rows with one title: nothing names the switch alone. */
  twin = false
  constructor(public on: boolean, readonly kind: Kind, readonly named = true, readonly dialogOn?: boolean) {}
  dialog = false
  /** The settle read after the switch was put back on fails. */
  settleFails = false
  /** The picture after it was put back on fails. */
  pictureFails = false
  /** What says the switch's state: its own name, beside an id, or its row's title, with no id of its own. */
  says?: 'name' | 'title'
  /** With `title`: once it was seen on, a row comes up in its place, with a switch that is on. */
  pushes = false
  pushed = false
  other = true
  otherTitle = 'Vibrate'
  unread(): boolean { return this.settleFails && this.presses === 1 }
  tree(): UIElement[] {
    if (!this.shown) return [el({ role: 'cell', label: 'Inbox', frame: { x: 0, y: 0.5, width: 1, height: 0.06 } })]
    if (this.says === 'title') {
      const rowLabel = this.on ? 'Sound is on' : 'Sound is off'
      const page = [el({ rowLabel, identifier: 'android:id/switch_widget', checked: this.on }), ...[rowLabel, 'Settings', 'Volume', 'Ringtone'].map((label, i) => el({ role: 'text', label, frame: { x: 0.05, y: 0.31 + i * 0.1, width: 0.3, height: 0.04 } }))]
      if (!this.pushed) return page
      return [el({ rowLabel: this.otherTitle, identifier: 'android:id/switch_widget', checked: this.other }), el({ role: 'text', label: this.otherTitle, frame: { x: 0.05, y: 0.31, width: 0.3, height: 0.04 } }), ...page.map((e) => ({ ...e, frame: { ...e.frame, y: e.frame.y + 0.1 } }))]
    }
    const label = this.says ? { label: this.on ? 'On' : 'Off', identifier: 'wifi' } : this.named ? { label: 'Wi-Fi', identifier: 'wifi' } : { rowLabel: 'Wi-Fi', identifier: 'android:id/switch_widget' }
    const title = el({ role: 'text', label: 'Wi-Fi', frame: { x: 0.05, y: 0.31, width: 0.3, height: 0.04 } })
    if (this.below) return [title, el({ ...label, checked: this.on })].map((e) => ({ ...e, frame: { ...e.frame, y: e.frame.y + 1 } }))
    const twin = this.twin ? [title, el({ ...label, checked: false })].map((e) => ({ ...e, frame: { ...e.frame, y: 0.7 } })) : []
    return [title, el({ ...label, checked: this.on }), ...twin, ...(this.dialog ? [el({ role: 'button', label: 'Turn on Wi-Fi?', frame: { x: 0.1, y: 0.2, width: 0.85, height: 0.3 } })] : [])]
  }
  press(p: unknown): void {
    this.presses++
    if (this.pushed && Math.abs((p as number[])[1]! - KNOB[1]) < 0.02) { this.other = !this.other; return }
    if (this.dialog) return
    if (this.kind === 'switch') this.on = !this.on
    if (this.kind === 'choice') this.on = true
    if (this.dialogOn === this.on) this.dialog = true
  }
}

const channel = {
  runReset: async () => ({ done: [], failed: [] }), launchApp: async () => {}, setKeyboard: async () => 'done', chrome: async () => null,
  queryUITreeWithTurn: async () => ({ elements: device.tree() }),
  tap: async (_s: string, x: number, y: number) => { device.press([x, y]) },
  swipe: async () => { device.shown = true; device.below = false },
  screenshot: async () => {
    if (device.pictureFails && device.presses === 1) throw new Error('no picture')
    return new Uint8Array(device.on ? 2 : 1)
  },
  reach: async (_s: string, targets: UIElement[]) => targets.map((t) => device.dialog
    ? { state: 'occluded', by: 'Turn on Wi-Fi?' }
    : { state: 'reachable', atCentre: true, point: [t.frame.x + t.frame.width / 2, t.frame.y + t.frame.height / 2], frame: t.frame }),
} as unknown as Channel
const ctap = { sessionId: 's1', platform: 'ios', buildId: 7, postures: () => ({ postures: [] }), chrome: () => null } as unknown as Tap

const base = { at: 0, endAt: 0, outcome: 'landed', messages: [] }
const launch = { ...base, kind: 'launch', buildId: 7, messages: [{ at: 0, msg: { type: 'app:launch' } }] } as unknown as RawStep
const tapOn = (checked: boolean | undefined, named: boolean, over: Partial<TouchObservation> = {}): RawStep => ({
  ...base, kind: 'tap', point: KNOB,
  touched: { point: { x: KNOB[0], y: KNOB[1] }, moving: false, ...(checked === undefined ? {} : { checked }), ...(named ? { element: { identifier: 'wifi', label: 'Wi-Fi', traits: 0, frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } } } : {}), ...over },
}) as unknown as RawStep

async function match(steps: RawStep[], hooks: object = {}): Promise<{ flow: unknown[]; matched: CapturedStep[]; onStep: ReturnType<typeof vi.fn> }> {
  let now = 0
  const onStep = vi.fn()
  const lease = new PauseLease(ctap)
  const matched = await matchRange(ctap, channel, lease, steps, { start: 0, end: steps.length }, null, {
    onStep, signal: new AbortController().signal, lookAgain: { forMs: 0, everyMs: 0 },
    clock: { now: () => { now += 5; return now }, sleep: async (ms: number) => { now += ms } },
    ...hooks,
  })
  await lease.stop()
  return { flow: toFlowSteps(matched).steps.filter((s) => s.raw.kind !== 'launch').map((s) => s.step), matched, onStep }
}
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ttlMs: 30_000 })))) })
afterEach(() => { vi.unstubAllGlobals() })

const wifi = { label: 'Wi-Fi', exact: true }

// Named: the tap goes to its element through the engine. Unnamed: at its point, an Android settings row's switch.
describe.each([['the app named', true], ['the app did not name', false]])('a tap on a switch %s', (_what, named) => {
  it.each<[string, boolean, Kind, boolean, { steps: string[]; presses: number; ends: boolean }]>([
    ['off, off now', false, 'switch', false, { steps: ['turnOn'], presses: 1, ends: true }],
    ['off, on by now', false, 'switch', true, { steps: ['turnOn'], presses: 0, ends: true }],
    ['on, on now', true, 'switch', true, { steps: ['turnOff'], presses: 1, ends: false }],
    ['on, off by now: put back on first', true, 'switch', false, { steps: ['turnOff'], presses: 2, ends: false }],
    ['a list item, chosen when it was not', false, 'choice', false, { steps: ['turnOn'], presses: 1, ends: true }],
  ])('recorded %s', async (_case, was, kind, now, want) => {
    device = new Device(now, kind, named)
    const { flow } = await match([launch, tapOn(was, named)])
    expect(flow).toEqual(want.steps.map((type) => ({ type, selector: wifi })))
    expect(device.presses).toBe(want.presses)
    expect(device.on).toBe(want.ends)
    expect(device.raw).not.toContain('tap')
  })

  // A list item already chosen reads as a switch that is on: tapped again it stays, and `turnOff` would pass after a reset.
  it('stays a tap on a list item already chosen, pressed once', async () => {
    device = new Device(true, 'choice', named)
    const { flow } = await match([launch, tapOn(true, named)])
    expect(flow).toEqual([expect.objectContaining({ type: named ? 'tapOn' : expect.stringMatching(/^tap/) })])
    expect(device.presses).toBe(1)
  })

  it('writes the step that chose the list item again before its tap, when the replay had to', async () => {
    device = new Device(false, 'choice', named)
    const { flow, matched, onStep } = await match([launch, tapOn(true, named)])
    expect(flow).toEqual([{ type: 'turnOn', selector: wifi }, expect.objectContaining({ type: expect.stringMatching(/^tap/) })])
    expect(device.on).toBe(true)
    expect(device.presses).toBe(2)
    expect(matched.at(-1)).not.toMatchObject({ fragile: 'switch-state' })
    // Told as one the replay put in, with a recording of its own.
    expect(onStep.mock.calls.at(-2)![2]).toBe(true)
    expect(matched.at(-2)!.raw).not.toBe(matched.at(-1)!.raw)
  })

  it('is not pressed again when the press did not turn it', async () => {
    device = new Device(false, 'stuck', named)
    const { flow } = await match([launch, tapOn(false, named)])
    expect(flow).toEqual([expect.objectContaining({ type: expect.stringMatching(/^tap/) })])
    expect(device.presses).toBe(1)
  })

  it('says so when the switch could not be put back on', async () => {
    device = new Device(false, 'stuck', named)
    const { matched } = await match([launch, tapOn(true, named)])
    expect(matched.at(-1)).toMatchObject({ fragile: 'switch-state' })
    expect(matched.at(-1)).not.toHaveProperty('turn')
    expect(device.presses).toBe(1)
  })

  // Design review: turning it back on raised a question over it. Its tap is not sent at the question.
  it('does not tap through what came up over it when it was put back on', async () => {
    device = new Device(false, 'switch', named, true)
    const { flow, matched } = await match([launch, tapOn(true, named)])
    expect(device.presses).toBe(1)
    expect(flow).toEqual([{ type: 'turnOn', selector: wifi }, expect.objectContaining({ type: expect.stringMatching(/^tap/) })])
    expect(matched.at(-1)).toMatchObject({ fragile: 'switch-state' })
  })

  it('gives each step the screen and picture from before it, when the switch was put back on', async () => {
    device = new Device(false, 'choice', named)
    const pictures: number[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { pictures.push((b as Blob).size); return `blob:${pictures.length}` })
    const { matched, onStep } = await match([launch, tapOn(true, named)])
    const shows = (s: CapturedStep) => s.tree!.find((e) => e.role === 'switch')!.checked
    expect([shows(matched.at(-2)!), shows(matched.at(-1)!)]).toEqual([false, true])
    // One picture each, not one for both.
    const [back, tapped] = onStep.mock.calls.slice(-2).map((c) => c[1] as string)
    expect(back).toMatch(/^blob:/)
    expect(tapped).toMatch(/^blob:/)
    expect(back).not.toBe(tapped)
  })

  // Pressed again, a switch the first press did not visibly turn would be turned back by the second.
  it('is not pressed again when the next screen differs, as another tap would be', async () => {
    device = new Device(false, 'stuck', named)
    const back = { ...base, kind: 'tap', point: [0.2, 0.9] } as unknown as RawStep
    const tapDidNothing = vi.fn(async () => true)
    const onDiverged = vi.fn(async () => {})
    const compare = async (raw: RawStep) => (raw === back ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: { cols: 0, rows: 0, share: 1, cells: [] } } : null)
    await match([launch, tapOn(false, named), back], { compare, onDiverged, tapDidNothing })
    expect(tapDidNothing).not.toHaveBeenCalled()
    // It came to the question, and the only other press is the next step's own.
    expect(onDiverged).toHaveBeenCalled()
    expect(device.presses).toBe(2)
  })

  it.each<[string, RawStep]>([
    ['says no state', tapOn(undefined, named)],
    ['the app did not respond to', tapOn(false, named, { acted: false })],
  ])('is an ordinary tap when the recording %s', async (_why, step) => {
    device = new Device(false, 'switch', named)
    const { matched } = await match([launch, step])
    expect(matched.at(-1)).not.toHaveProperty('turn')
    expect(device.presses).toBe(1)
  })
})

describe('a tap on a switch that has to be scrolled to', () => {
  it.each([['the tree did not hold', 'shown'], ['the tree held off the screen', 'below']] as const)('turns a switch %s once the search has brought it on', async (_what, how) => {
    device = new Device(true, 'switch')
    if (how === 'shown') device.shown = false
    else device.below = true
    const swipe = { ...base, kind: 'swipe', from: [0.5, 0.7], to: [0.5, 0.3], durationMs: 300 } as unknown as RawStep
    // The recorded swipe does not bring it on here: the search has to.
    const { matched } = await match([launch, swipe, tapOn(true, true)])
    expect(matched.at(-1)!.turn).toEqual({ type: 'turnOff', selector: wifi })
    expect(device.presses).toBe(1)
  }, 20_000)
})

describe('a tap on a switch nothing names alone', () => {
  // It goes at its point, as before, and from off it turns on what the person turned off.
  it.each([[true, false, 'switch-state'], [false, true, 'switch-state'], [true, true, undefined], [false, false, undefined]] as const)('recorded %s, now %s', async (was, now, why) => {
    device = new Device(now, 'switch', false)
    device.twin = true
    const { matched } = await match([launch, tapOn(was, false)])
    const last = matched.at(-1)!
    expect(last).not.toHaveProperty('turn')
    expect(device.presses).toBe(1)
    if (why) expect(last.fragile).toBeDefined()
    expect(last.fragile === 'switch-state').toBe(why !== undefined)
  })
})

describe('a tap on a switch right after another touch', () => {
  // A screen can show a switch's default before the value the app stored: "already on" is not believed that soon.
  it('waits for the stored value, and turns it', async () => {
    let now = 0
    let stored = Infinity
    device = new Device(true, 'switch')
    const tree = device.tree.bind(device)
    device.tree = () => { if (now >= stored) { stored = Infinity; device.on = false } return tree() }
    device.press = () => { device.presses++; if (device.presses === 1) stored = now + 300; else device.on = !device.on }
    const elsewhere = { ...base, kind: 'tap', point: [0.2, 0.8] } as unknown as RawStep
    const { matched } = await match([launch, elsewhere, tapOn(false, true)], { clock: { now: () => { now += 5; return now }, sleep: async (ms: number) => { now += ms } } })
    expect(matched.at(-1)!.turn).toEqual({ type: 'turnOn', selector: wifi })
    expect(device.presses).toBe(2)
    expect(device.on).toBe(true)
  })
})

// CodeRabbit, #1571: a step's elements are drawn on its picture, so the two are of one screen or there is no picture.
describe('the picture of a switch that was put back on', () => {
  const states = async (set: (d: Device) => void) => {
    device = new Device(false, 'switch')
    set(device)
    const made: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { made.push(b as Blob); return `blob:${made.length - 1}` })
    const { matched, onStep } = await match([launch, tapOn(true, true)])
    const url = onStep.mock.calls.at(-1)![1] as string | undefined
    const shown = url === undefined ? undefined : made[Number(url.slice(5))]!.size === 2
    return { tree: matched.at(-1)!.tree!.find((e) => e.role === 'switch')!.checked, shown }
  }
  it('is of the screen its elements are', async () => {
    expect(await states(() => {})).toEqual({ tree: true, shown: true })
  })
  it('is the one from before when the screen after could not be read', async () => {
    expect(await states((d) => { d.settleFails = true })).toEqual({ tree: false, shown: false })
  })
  it('is none when only the picture failed', async () => {
    expect(await states((d) => { d.pictureFails = true })).toEqual({ tree: true, shown: undefined })
  })
})

describe('a tap on a switch whose name says its state', () => {
  const said = (was: boolean) => tapOn(was, false)
  it.each([[false, false, 'turnOn', 1], [true, true, 'turnOff', 1], [true, false, 'turnOff', 2]] as const)('recorded %s, now %s: is named by its id', async (was, now, type, presses) => {
    device = new Device(now, 'switch')
    device.says = 'name'
    const { flow, matched } = await match([launch, said(was)])
    expect(flow).toEqual([{ type, selector: { id: 'wifi' } }])
    expect(matched.at(-1)!.fragile).toBeUndefined()
    expect(device.presses).toBe(presses)
  })
  it('recorded off, on by now: is named by its id when the report had it under another name', async () => {
    device = new Device(true, 'switch')
    device.says = 'name'
    const element = { identifier: 'wifi', label: 'Off', traits: 0, frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } }
    const { flow } = await match([launch, tapOn(false, false, { element } as Partial<TouchObservation>)])
    expect(flow).toEqual([{ type: 'turnOn', selector: { id: 'wifi' } }])
    expect(device.presses).toBe(0)
  })
  it('is put back on and left so, marked, when its title went with the state', async () => {
    device = new Device(false, 'switch')
    device.says = 'title'
    const { flow, matched } = await match([launch, said(true)])
    expect(flow[0]).toEqual({ type: 'turnOn', selector: { label: 'Sound is off', exact: true } })
    expect(matched.at(-1)).toMatchObject({ fragile: 'switch-state' })
    expect([device.presses, device.on]).toEqual([1, true])
  })
  // CodeRabbit, #1571: every settings row's switch has one id, so its place and id do not say it is the same one.
  it.each(['Vibrate', 'Sound is off'])('leaves alone the switch titled %s that came up in its place once it was put back on', async (title) => {
    device = new Device(false, 'switch')
    device.says = 'title'
    device.pushes = true
    device.otherTitle = title
    const { flow, matched } = await match([launch, said(true)])
    expect(device.other).toBe(true)
    expect(device.presses).toBe(1)
    expect(flow[0]).toEqual({ type: 'turnOn', selector: { label: 'Sound is off', exact: true } })
    expect(matched.at(-1)).toMatchObject({ fragile: 'switch-state' })
    expect(matched.at(-1)).not.toHaveProperty('turn')
  })
  it('recorded off, on by now, with no name reported: is named by its id', async () => {
    device = new Device(true, 'switch')
    device.says = 'name'
    const { flow } = await match([launch, said(false)])
    expect(flow).toEqual([{ type: 'turnOn', selector: { id: 'wifi' } }])
  })
  it('marks the step that put it back too, when that one stays', async () => {
    device = new Device(false, 'choice')
    device.says = 'title'
    const { matched } = await match([launch, said(true)])
    expect(matched.at(-2)).toMatchObject({ step: { type: 'turnOn', selector: { label: 'Sound is off' } }, fragile: 'state-name' })
    expect(device.on).toBe(true)
  })
  it('is marked when its row\'s title is all that names it', async () => {
    device = new Device(false, 'switch')
    device.says = 'title'
    const { flow, matched } = await match([launch, said(false)])
    expect(flow).toEqual([{ type: 'turnOn', selector: { label: 'Sound is off', exact: true } }])
    expect(matched.at(-1)!.fragile).toBe('state-name')
  })
})

// PR 5: Android settings rows, whose switches share an id. The list rests elsewhere than when it was recorded.
describe('a switch in a list that rests elsewhere', () => {
  const at = (y: number) => ({ x: 0.8, y: y + 0.01, width: 0.12, height: 0.04 })
  class List extends Device {
    /** Which rows are on. */
    readonly set: Set<string>
    constructor(readonly rows: string[], on: string[], readonly id = 'android:id/switch_widget', readonly titled = true, readonly top = 0.3) { super(false, 'switch'); this.set = new Set(on) }
    override tree(): UIElement[] {
      return this.rows.flatMap((title, i) => [
        el({ role: 'text', label: title, identifier: 'android:id/title', frame: { x: 0.05, y: this.top + 0.01 + i * 0.1, width: 0.3, height: 0.04 } }),
        el({ identifier: this.id, checked: this.set.has(title), frame: at(this.top + i * 0.1), ...(this.titled ? { rowLabel: title } : {}) }),
      ])
    }
    override press(p: unknown): void {
      this.presses++
      const row = this.rows[Math.floor(((p as number[])[1]! - this.top) / 0.1)]!
      if (!this.set.delete(row)) this.set.add(row)
    }
  }
  const reported = (id: string, checked: boolean, rowLabel?: string) =>
    tapOn(checked, false, { element: { identifier: id, traits: 0, frame: at(0.3) }, ...(rowLabel ? { rowLabel } : {}) })
  const watched = () => ({ compare: vi.fn(async () => null), onDiverged: vi.fn() })

  it('turns the row that was touched, not the one now under the point', async () => {
    const list = new List(['Vibrate', 'Wi-Fi'], ['Vibrate'])
    device = list
    const { flow, matched } = await match([launch, reported('android:id/switch_widget', false, 'Wi-Fi')])
    expect(flow).toEqual([{ type: 'turnOn', selector: wifi }])
    expect(matched.at(-1)!.fragile).toBeUndefined()
    expect([...list.set]).toEqual(['Vibrate', 'Wi-Fi'])
  })
  it.each([
    ['its title is on no row now', ['Vibrate', 'Sound'], 'Wi-Fi'],
    ['its title is on two', ['Wi-Fi', 'Wi-Fi'], 'Wi-Fi'],
    ['the report has no title', ['Vibrate', 'Wi-Fi'], undefined],
  ])('names none, compares the screen and marks the point when %s', async (_why, rows, title) => {
    device = new List(rows, [])
    const hooks = watched()
    const touched = reported('android:id/switch_widget', false, title)
    if (!title) (touched as { touched: { element: { frame: object } } }).touched.element.frame = at(0.35)
    const { flow, matched } = await match([launch, touched], hooks)
    expect(flow).toEqual([{ type: 'tapPoint', at: KNOB }])
    expect(matched.at(-1)!.fragile).toBe('no-selector')
    expect(hooks.compare).toHaveBeenCalled()
  })
  it.each([['is found further on', true], ['is nowhere', false]])('searched for past a heading that reads as its title, never taps the heading: the row %s', async (_why, there) => {
    const list = new List(['Wi-Fi'], [])
    const rows = list.tree.bind(list)
    const heading = el({ role: 'text', label: 'Wi-Fi', frame: { x: 0.05, y: 0.1, width: 0.3, height: 0.04 } })
    const pressed: number[] = []
    // The row comes on once the search has looked at the page twice; the heading goes with the page it is on.
    let reads = 0
    list.tree = () => (there && ++reads > 6 ? rows() : [heading])
    list.press = (p) => { pressed.push((p as number[])[1]!); if (there) list.set.add('Wi-Fi') }
    device = list
    const swipe = { ...base, kind: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3], durationMs: 300 } as unknown as RawStep
    const { matched } = await match([launch, swipe, reported('android:id/switch_widget', false, 'Wi-Fi')], watched())
    expect(pressed.some((y) => y < 0.2)).toBe(false)
    const last = matched.at(-1)!
    if (there) expect(last.turn).toEqual({ type: 'turnOn', selector: wifi })
    else expect(last).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'no-element' })
  })
  it('compares the screen when an id of the app\'s own has moved, and not when it is where it was', async () => {
    for (const [top, times] of [[0.3, 0], [0.5, 1]] as const) {
      device = new List(['Wi-Fi'], [], 'com.app:id/toggle', false, top)
      const hooks = watched()
      const { flow } = await match([launch, reported('com.app:id/toggle', false)], hooks)
      expect(flow).toEqual([{ type: 'turnOn', selector: { id: 'com.app:id/toggle' } }])
      expect(hooks.compare).toHaveBeenCalledTimes(times)
    }
  })
  it('compares it once when the tap by that id then fails', async () => {
    const list = new List(['Wi-Fi'], [], 'com.app:id/toggle', false, 0.5)
    device = list
    const hooks = watched()
    vi.spyOn(channel, 'reach').mockImplementation(async (_s, targets) => targets.map(() => ({ state: 'occluded', by: 'a bar' })) as never)
    const { matched } = await match([launch, reported('com.app:id/toggle', true)], hooks)
    vi.restoreAllMocks()
    expect(matched.at(-1)!.step).toMatchObject({ type: 'tapPoint' })
    expect(hooks.compare).toHaveBeenCalledTimes(1)
  }, 20_000)
})

// CodeRabbit on #1572: a tap named on the page the tap before it left up, when that tap did nothing or was late.
describe('a named tap whose screen came only after the tap before it was looked at again', () => {
  it.each([['pressed again', true], ['late by itself', false]])('is named on the screen that came: %s', async (_why, again) => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    const button = (label: string, identifier: string, y: number) => el({ role: 'button', label, identifier, frame: { x: 0.1, y, width: 0.8, height: 0.04 } })
    let came = false
    let opened = 0
    const pressed: number[] = []
    const page = new Device(false, 'stuck')
    page.tree = () => came ? [button('Old', 'com.app:id/other', 0.2), button('New', 'com.app:id/go', 0.5)] : [button('Old', 'com.app:id/go', 0.5)]
    page.press = (p) => { const y = (p as number[])[1]!; if (y > 0.8) came = again && ++opened === 2; else pressed.push(y) }
    device = page
    const open = { ...base, kind: 'tap', point: [0.5, 0.9] } as unknown as RawStep
    const first = { ...base, kind: 'tap', point: [0.5, 0.7] } as unknown as RawStep
    const go = tapOn(undefined, false, { element: { identifier: 'com.app:id/go', traits: 0, frame: { x: 0.1, y: 0.3, width: 0.8, height: 0.04 } } })
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => {
      if (raw !== go) return null
      if (asked++ === 0) return { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: { cols: 1, rows: 1, differs: [] } }
      if (!again) came = true
      return null
    })
    const { flow } = await match([launch, first, open, go], { compare, onDiverged: vi.fn(), tapDidNothing: vi.fn(async () => again) })
    expect(asked).toBe(2)
    expect(pressed.at(-1)).toBeCloseTo(0.52)
    expect(flow.at(-1)).toMatchObject({ type: 'tapOn', selector: expect.objectContaining({ text: 'New' }) })
  })

  /** `go` is on the page and cannot be reached, so it falls back to its point; `open` works at its second press. */
  const covered = async (frameY: number, stillDiffers: boolean) => {
    const drawn: number[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { drawn.push(b.size); return 'blob:x' }, revokeObjectURL: () => {} }))
    let opened = 0
    const at = (y: number) => ({ x: 0.1, y, width: 0.8, height: 0.04 })
    const page = new Device(false, 'stuck')
    // Once open, the button is in the place it was recorded in.
    page.tree = () => [el({ role: 'button', identifier: 'com.app:id/go', frame: at(opened > 1 ? 0.31 : frameY) })]
    page.press = (p) => { if ((p as number[])[1]! > 0.8) opened++ }
    device = page
    vi.spyOn(channel, 'screenshot').mockImplementation(async () => new Uint8Array(opened > 1 ? 2 : 1) as never)
    vi.spyOn(channel, 'reach').mockImplementation(async (_s, targets) => targets.map(() => ({ state: 'occluded', by: 'a sheet' })) as never)
    const step = (y: number) => ({ ...base, kind: 'tap', point: [0.5, y] }) as unknown as RawStep
    const go = tapOn(undefined, false, { element: { identifier: 'com.app:id/go', traits: 0, frame: at(0.31) } })
    let asked = 0
    const compare = vi.fn(async (raw: RawStep) => raw === go && (asked++ === 0 || stillDiffers)
      ? { diff: 0.2, nowUrl: 'blob:now', masks: [], areas: [], mostly: false, cells: { cols: 1, rows: 1, differs: [] } } : null)
    const onDiverged = vi.fn()
    const { matched } = await match([launch, step(0.7), step(0.9), go], { compare, onDiverged, tapDidNothing: vi.fn(async () => true) })
    vi.restoreAllMocks()
    expect(opened).toBe(2)
    expect(matched.at(-1)!.step?.type).toBe('tapPoint')
    return { asked, onDiverged, drawn }
  }
  it('asks the person once, though the tap then named in its place fails', async () => {
    const { asked, onDiverged } = await covered(0.5, true)
    expect(onDiverged).toHaveBeenCalledTimes(1)
    expect(asked).toBe(2)
  }, 20_000)
  it('pictures the step on the screen the second press brought, when only its own failure had it compared', async () => {
    const { asked, drawn } = await covered(0.31, false)
    expect(asked).toBe(2)
    expect(drawn.at(-1)).toBe(2)
  }, 20_000)
})
