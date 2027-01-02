import { describe, it, expect, vi, afterEach } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import { runFlow, waitForStableScreen, type FlowDriver } from '../engine.js'
import { parseFlow } from '../schema.js'
import { agreedEffect, EffectWatch } from '../effect.js'
import { InputRefusedError, InputUnconfirmedError, SessionEndedError } from '../sessionErrors.js'
import { PlatformError } from '@tapflowio/agent-core/errors'
import { DeviceLacksError, EnvironmentStepError, markEnvironmentFailure, TransientQueryError } from '../errors.js'
import type { PinchFingers } from '../engine.js'
import type { ChromeButton, ChromeData, ReachResult } from '@tapflowio/protocol'

const el = (over: Partial<UIElement>): UIElement => ({
  role: 'button',
  label: '',
  frame: { x: 0.25, y: 0.5, width: 0.5, height: 0.1 },
  enabled: true,
  ...over,
})

// trees: sequence of queryUITree results; the last one repeats.
function fakeDriver(trees: UIElement[][]): FlowDriver & { calls: Array<[string, ...unknown[]]> } {
  let i = 0
  const calls: Array<[string, ...unknown[]]> = []
  return {
    calls,
    queryUITree: vi.fn(async () => trees[Math.min(i++, trees.length - 1)]),
    tap: vi.fn(async (x: number, y: number) => { calls.push(['tap', x, y]) }),
    swipe: vi.fn(async (from: [number, number], to: [number, number], durationMs: number, holdMs?: number) => {
      calls.push(['swipe', from, to, durationMs, ...(holdMs !== undefined ? [holdMs] : [])])
    }),
    inputText: vi.fn(async (text: string) => { calls.push(['inputText', text]) }),
    pressKey: vi.fn(async (code: string) => { calls.push(['pressKey', code]) }),
    openUrl: vi.fn(async (url: string) => { calls.push(['openUrl', url]) }),
    launchApp: vi.fn(async (options?: unknown) => { calls.push(options === undefined ? ['launchApp'] : ['launchApp', options]) }),
    clearState: vi.fn(async (appId: string) => { calls.push(['clearState', appId]) }),
    screenshot: vi.fn(async () => Buffer.from('PNG')),
    pressButton: vi.fn(async (name: string) => { calls.push(['pressButton', name]) }),
    longPress: vi.fn(async (x: number, y: number, durationMs: number) => { calls.push(['longPress', x, y, durationMs]) }),
    pinch: vi.fn(async (start: PinchFingers, end: PinchFingers, durationMs: number) => { calls.push(['pinch', start, end, durationMs]) }),
    setOrientation: vi.fn(async (orientation: string, timeoutMs: number) => { calls.push(['setOrientation', orientation, timeoutMs]) }),
    setPosture: vi.fn(async (posture: string, timeoutMs: number) => { calls.push(['setPosture', posture, timeoutMs]) }),
  }
}

/**
 * A device whose screen changes only when it is swiped, as a real one does: the `n`th screen after `n` swipes, the last
 * one after that. A tree read with no gesture before it (`scroll { until }`'s confirming read) sees the same screen.
 */
function listDriver(screens: UIElement[][]): ReturnType<typeof fakeDriver> {
  const driver = fakeDriver([[]])
  vi.mocked(driver.queryUITree).mockImplementation(async () => {
    const swiped = driver.calls.filter((c) => c[0] === 'swipe').length
    return screens[Math.min(swiped, screens.length - 1)]!
  })
  return driver
}

const chromeButton = (name: string, usage: number): ChromeButton => ({
  name, accessibilityTitle: name, anchor: 'left', onTop: false,
  normalOffset: { x: 0, y: 0 }, rolloverOffset: { x: 0, y: 0 }, buttonW: 1, buttonH: 1, usagePage: 12, usage,
})

const iosChrome = (...buttons: ChromeButton[]): ChromeData => ({
  framePng: '', bezelWidth: 1, bezelHeight: 1, compositeWidth: 1, compositeHeight: 1,
  padding: { left: 0, right: 0, top: 0, bottom: 0 }, screenRect: { x: 0, y: 0, width: 1, height: 1 },
  screenCornerRadius: 0, logicalWidth: 1, logicalHeight: 1, buttons,
})

let neverStopped = false
// A run turns the throw below into a failed step, which a test that expects a failure would take for the one it meant.
afterEach(() => {
  const hung = neverStopped
  neverStopped = false
  if (hung) throw new Error('the engine never stopped waiting')
})
/** A clock that only moves when slept on: for a run whose touch waits out a screen change (#1505) not to wait in real time. */
const virtualClock = () => {
  let now = 0, sleeps = 0
  return {
    now: () => now,
    // These sleeps never yield, so vitest's timeout cannot end a loop that lost its deadline: it would take the worker down
    // with no test named.
    sleep: async (ms: number) => {
      if (++sleeps > 100_000) {
        sleeps = 0 // the tests after it share this clock
        neverStopped = true
        throw new Error('the engine never stopped waiting')
      }
      now += ms
    },
  }
}
/** A selector's wait passes only in the engine's own sleeps, so its 20 ms are 20 polls however busy the machine is. On the
 *  real clock a busy CI runner spent them inside the first read, and a step gave up before the read the test was about.
 *  What does not take the injected clock still runs in real time: `scroll { until }`, and the limit on a single query. */
const OPTS = { pollIntervalMs: 1, defaultTimeoutMs: 20, clock: virtualClock() }
/** For a device that is itself slow: its time passes outside the engine's sleeps. */
const REAL_TIME = { pollIntervalMs: 1, defaultTimeoutMs: 20 }

const flowOf = (yaml: string) => parseFlow(yaml, 'test.yaml')

// #1125: a touch whose flow says what it brings is checked for it — a tap that landed on an overlay the tree does not show
// sends fine and changes nothing, and passed.
describe('runFlow — what a touch is expected to bring', () => {
  const save = { role: 'button' as const, label: 'Save', enabled: true, frame: { x: 0.1, y: 0.5, width: 0.3, height: 0.05 } }
  const saved = { role: 'text' as const, label: 'Saved', enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } }
  const withExpect = 'steps:\n  - tapOn: "Save"\n    expect:\n      appear: [{ text: "Saved" }]\n      gone: [{ text: "Save", role: button }]\n'

  it('passes once the screen shows it, and says it was confirmed', async () => {
    const driver = fakeDriver([[save], [save], [saved]])
    const result = await runFlow(flowOf(withExpect), driver, { pollIntervalMs: 1, defaultTimeoutMs: 200 })
    expect(result.status).toBe('passed')
    expect(result.steps[0]).toMatchObject({ effect: 'confirmed' })
  })

  it('fails as the product\'s when the screen never shows it, naming what is missing', async () => {
    const driver = fakeDriver([[save]])
    const result = await runFlow(flowOf(withExpect), driver, OPTS)
    expect(result).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(result.steps[0]).toMatchObject({ status: 'failed', effect: 'failed' })
    expect(result.steps[0]!.message).toMatch(/"Saved" did not appear/)
    expect(driver.calls.filter(([c]) => c === 'tap')).toHaveLength(1)
  })

  it('fails when the screen before the touch already looked like its effect', async () => {
    const driver = fakeDriver([[save, saved]])
    const flow = flowOf('steps:\n  - tapOn: "Save"\n    expect:\n      appear: [{ text: "Saved" }]\n')
    const result = await runFlow(flow, driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.steps[0]!.message).toMatch(/already looked as this touch leaves it \("Saved" was showing\)/)
  })

  // #1148: which anchors failed and why, as data, for Run detail to name them and say what to remove.
  describe('anchorFailure', () => {
    const online = { role: 'text' as const, label: 'Online', enabled: true, frame: { x: 0.1, y: 0.2, width: 0.3, height: 0.05 } }
    const twoAppear = 'steps:\n  - tapOn: "Save"\n    expect:\n      appear: [{ text: "Saved" }, { text: "Online" }]\n      gone: [{ text: "Save", role: button }]\n'

    it('names every anchor the last screen read did not show, not only the first, keeping the message', async () => {
      const result = await runFlow(flowOf(twoAppear), fakeDriver([[save]]), OPTS)
      expect(result.steps[0]!.anchorFailure).toEqual({
        reason: 'not-shown',
        missing: { appear: [{ text: 'Saved' }, { text: 'Online' }], gone: [{ text: 'Save', role: 'button' }] },
        expect: { appear: [{ text: 'Saved' }, { text: 'Online' }], gone: [{ text: 'Save', role: 'button' }] },
      })
      expect(result.steps[0]!.message).toMatch(/^the touch was sent, but "Saved" did not appear within/)
    })

    it('leaves out a side whose anchors all held', async () => {
      const result = await runFlow(flowOf(twoAppear), fakeDriver([[save], [saved]]), OPTS)
      expect(result.steps[0]!.anchorFailure).toEqual({
        reason: 'not-shown', missing: { appear: [{ text: 'Online' }] },
        expect: { appear: [{ text: 'Saved' }, { text: 'Online' }], gone: [{ text: 'Save', role: 'button' }] },
      })
    })

    it('names what did not go away', async () => {
      const flow = flowOf('steps:\n  - tapOn: "Save"\n    expect:\n      gone: [{ text: "Save", role: button }]\n')
      const result = await runFlow(flow, fakeDriver([[save, online]]), OPTS)
      expect(result.steps[0]!.anchorFailure).toEqual({
        reason: 'not-shown', missing: { gone: [{ text: 'Save', role: 'button' }] }, expect: { gone: [{ text: 'Save', role: 'button' }] },
      })
      expect(result.steps[0]!.message).toMatch(/"Save" did not go away/)
    })

    it('says the screen already looked that way, with the whole expect and nothing missing', async () => {
      const flow = flowOf('steps:\n  - tapOn: "Save"\n    expect:\n      appear: [{ text: "Saved" }]\n')
      const result = await runFlow(flow, fakeDriver([[save, saved]]), OPTS)
      expect(result.steps[0]!.anchorFailure).toEqual({ reason: 'already', expect: { appear: [{ text: 'Saved' }] } })
    })

    // #1148 B1.
    it('passes a check that ignores numbers when the touch moves the number, and fails one it leaves as it was', async () => {
      const plus = { role: 'button' as const, label: '+', enabled: true, frame: { x: 0.1, y: 0.5, width: 0.3, height: 0.05 } }
      const cart = (n: number) => ({ role: 'text' as const, label: `Cart ${n}`, enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } })
      const flow = flowOf('steps:\n  - tapOn: "+"\n    expect:\n      appear: [{ text: Cart 3, role: text, ignoreNumbers: true }]\n')
      const moved = await runFlow(flow, fakeDriver([[plus, cart(4)], [plus, cart(5)]]), OPTS)
      expect(moved.steps[0]).toMatchObject({ status: 'passed', effect: 'confirmed' })
      const stuck = await runFlow(flow, fakeDriver([[plus, cart(4)]]), OPTS)
      expect(stuck.steps[0]!.anchorFailure).toEqual({
        reason: 'not-shown',
        missing: { appear: [{ text: 'Cart 3', role: 'text', ignoreNumbers: true }] },
        expect: { appear: [{ text: 'Cart 3', role: 'text', ignoreNumbers: true }] },
      })
      expect(stuck.steps[0]!.message).toMatch(/"Cart 3" \(any number\) did not appear/)
    })

    it('fails a check that ignores numbers as the environment\'s when the screen before a point touch could not be read', async () => {
      const flow = flowOf('steps:\n  - tapOn: [0.2, 0.5]\n    expect:\n      appear: [{ text: Cart 3, ignoreNumbers: true }]\n')
      const cart5 = { role: 'text' as const, label: 'Cart 5', enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } }
      const driver = fakeDriver([[cart5]])
      // Every read before the touch fails; the ones after it succeed and show text of the check's shape.
      driver.queryUITree = vi.fn(async () => {
        if (!driver.calls.some(([c]) => c === 'tap')) throw new TransientQueryError('tree unavailable')
        return [cart5]
      })
      const result = await runFlow(flow, driver, OPTS)
      expect(driver.calls.some(([c]) => c === 'tap')).toBe(false)
      expect(result.steps[0]).toMatchObject({ status: 'failed' })
      expect(result.steps[0]!.message).toMatch(/the screen before this touch could not be read within .*: it was not sent/)
      expect(result.steps[0]).not.toHaveProperty('anchorFailure')
    })

    // #1500: a point touch whose read before only timed out passed a check the screen already met, which says nothing
    // about the touch. It is refused before it is sent.
    it.each([
      ['tapOn', {}],
      ['longPressOn', {}],
      ['tapOn', { observeEffects: true }],
      ['longPressOn', { observeEffects: true }],
    ])('fails a point %s\'s expect as the environment\'s when the screen before it could not be read (%o)', async (key, opts) => {
      const flow = flowOf(`steps:\n  - ${key}: [0.2, 0.5]\n    expect:\n      appear: [{ text: Saved }]\n`)
      const driver = fakeDriver([[saved]])
      driver.queryUITree = vi.fn(async () => {
        if (!driver.calls.some(([c]) => c === 'tap' || c === 'longPress')) throw new TransientQueryError('tree unavailable')
        return [saved]
      })
      const result = await runFlow(flow, driver, { ...OPTS, ...opts })
      expect(driver.calls.some(([c]) => c === 'tap' || c === 'longPress')).toBe(false)
      expect(result.steps[0]).toMatchObject({ status: 'failed' })
      expect(result.failureKind).toBe('environment')
      expect(result.steps[0]!.message).toMatch(/the screen before this touch could not be read within .*: it was not sent/)
      expect(result.steps[0]).not.toHaveProperty('anchorFailure')
      expect(result.steps[0]).not.toHaveProperty('effect')
    })

    it('is absent on a step that passed, and on a failure that is not an anchor\'s', async () => {
      const passed = await runFlow(flowOf(withExpect), fakeDriver([[save], [save], [saved]]), { pollIntervalMs: 1, defaultTimeoutMs: 200 })
      expect(passed.steps[0]).not.toHaveProperty('anchorFailure')
      const notFound = await runFlow(flowOf(withExpect), fakeDriver([[online]]), OPTS)
      expect(notFound.steps[0]!.status).toBe('failed')
      expect(notFound.steps[0]).not.toHaveProperty('anchorFailure')
    })

    // Review of #1148 (F5): a check that never read the screen judged nothing. It failed an appear as the product's, and
    // passed a gone-only one with `effect: 'failed'`.
    it.each([
      ['appear', 'appear: [{ text: "Saved" }]'],
      ['gone', 'gone: [{ text: "Save", role: button }]'],
    ])('fails as the environment\'s when no screen could be read after the touch (%s)', async (_, side) => {
      const driver = fakeDriver([[save]])
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        if (driver.calls.some(([c]) => c === 'tap')) throw new TransientQueryError('app not in foreground')
        return [save]
      })
      const result = await runFlow(flowOf(`steps:\n  - tapOn: "Save"\n    expect:\n      ${side}\n`), driver, OPTS)
      expect(result).toMatchObject({ status: 'failed', failureKind: 'environment' })
      expect(result.steps[0]!.message).toMatch(/could not be read.*app not in foreground/)
      expect(result.steps[0]).not.toHaveProperty('anchorFailure')
      expect(result.steps[0]).not.toHaveProperty('effect')
    })

    it('judges by the last screen it read when a later read failed', async () => {
      const driver = fakeDriver([[save]])
      let after = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        if (!driver.calls.some(([c]) => c === 'tap')) return [save]
        after += 1
        if (after === 1) return [saved]
        throw new TransientQueryError('busy')
      })
      const result = await runFlow(flowOf(twoAppear), driver, OPTS)
      expect(result).toMatchObject({ status: 'failed', failureKind: 'product' })
      expect(result.steps[0]!.anchorFailure).toMatchObject({ reason: 'not-shown', missing: { appear: [{ text: 'Online' }] } })
    })
  })

  it('checks nothing more on a touch whose flow says nothing about it', async () => {
    const driver = fakeDriver([[save]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Save"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(result.steps[0]).not.toHaveProperty('effect')
  })

  it('reads the screen before a point, which is touched without one', async () => {
    // The screen changes when the point is tapped, as a device's does: the still screen before it is the baseline.
    const driver = fakeDriver([[]])
    vi.mocked(driver.queryUITree).mockImplementation(async () => (driver.calls.some((c) => c[0] === 'tap') ? [saved] : [save]))
    const flow = flowOf('steps:\n  - tapOn: [0.2, 0.52]\n    expect:\n      appear: [{ text: "Saved" }]\n')
    const result = await runFlow(flow, driver, { pollIntervalMs: 1, defaultTimeoutMs: 200 })
    expect(result.status).toBe('passed')
    expect(result.steps[0]).toMatchObject({ reach: 'delivered', effect: 'confirmed' })
  })

  it('judges a point against the screen before it too', async () => {
    const driver = fakeDriver([[save, saved]])
    const flow = flowOf('steps:\n  - tapOn: [0.2, 0.52]\n    expect:\n      appear: [{ text: "Saved" }]\n')
    const result = await runFlow(flow, driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.steps[0]!.message).toMatch(/already looked as this touch leaves it/)
  })

  // Review of #1125: the step between a toast's touch and its leaving changed nothing, and the toast was forgotten.
  it('remembers what earlier touches brought across a touch that changed nothing', async () => {
    const a = el({ label: 'A', frame: { x: 0, y: 0.3, width: 0.3, height: 0.05 } })
    const b = el({ label: 'B', frame: { x: 0, y: 0.4, width: 0.3, height: 0.05 } })
    const c = el({ label: 'C', frame: { x: 0, y: 0.5, width: 0.3, height: 0.05 } })
    const toast = el({ role: 'text', identifier: 'toast', label: 'Saved', frame: { x: 0, y: 0.8, width: 1, height: 0.05 } })
    const title = el({ role: 'text', label: 'Done', frame: { x: 0, y: 0.05, width: 1, height: 0.05 } })
    // The screen by how many taps have landed: A brings the toast, B changes nothing, and by C the toast has gone on
    // its own while C brings a title.
    const driver = fakeDriver([[]])
    const taps = () => driver.calls.filter(([c]) => c === 'tap').length
    driver.queryUITree = vi.fn(async () => (taps() === 0 ? [a, b, c] : taps() < 3 ? [a, b, c, toast] : [a, b, c, title]))
    const flow = flowOf('steps:\n  - tapOn: "A"\n  - tapOn: "B"\n  - tapOn: "C"\n')
    const result = await runFlow(flow, driver, { pollIntervalMs: 1, defaultTimeoutMs: 20, observeEffects: true })
    expect(result.steps.map((s) => s.observed)).toEqual([
      { appear: [{ id: 'toast', text: 'Saved' }] },
      null,
      { appear: [{ text: 'Done', role: 'text' }] },
    ])
  })

  // Sample app E2E: Close on what the touch before opened is that touch's effect, told apart by what it touched.
  it('counts what an earlier touch brought as gone when this touch was on it', async () => {
    const open = el({ label: 'Open', frame: { x: 0, y: 0.3, width: 0.3, height: 0.05 } })
    const close = el({ role: 'button', identifier: 'dialog.close', label: 'Close', frame: { x: 0.4, y: 0.5, width: 0.2, height: 0.05 } })
    const driver = fakeDriver([[]])
    const taps = () => driver.calls.filter(([c]) => c === 'tap').length
    driver.queryUITree = vi.fn(async () => (taps() === 1 ? [open, close] : [open]))
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Open"\n  - tapOn: "Close"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 20, observeEffects: true })
    expect(result.steps.map((s) => s.observed)).toEqual([
      { appear: [{ id: 'dialog.close', text: 'Close' }] },
      { gone: [{ id: 'dialog.close', text: 'Close' }] },
    ])
  })

  // A point touch reads the screen itself before it; a read that fails leaves it unwatched when only observed, never failed (review).
  it('passes a point touch unwatched when the screen before it cannot be read', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async () => { throw new Error('tree dump crashed') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n'), driver, { ...OPTS, observeEffects: true })
    expect(result.status).toBe('passed')
    expect(result.steps[0]!.observed).toBeUndefined()
  })

  // CodeRabbit on #1497: the unwatched pass is for observing only. A flow's own expect, with no screen before, would pass
  // a "Saved" that was already showing; it fails as it did before Verify observed.
  it('fails a point touch with its own expect when the screen before it cannot be read', async () => {
    const driver = fakeDriver([[]])
    const taps = () => driver.calls.filter(([c]) => c === 'tap').length
    driver.queryUITree = vi.fn(async () => { if (taps() === 0) throw new Error('tree dump crashed'); return [saved] })
    for (const observeEffects of [false, true]) {
      const result = await runFlow(flowOf('steps:\n  - tapOn: [0.2, 0.52]\n    expect:\n      appear: [{ text: "Saved" }]\n'), driver, { ...OPTS, observeEffects })
      expect(result.status).toBe('failed')
      expect(result.steps[0]!.message).toContain('tree dump crashed')
      expect(result.failureKind).toBe('product')
    }
  })

  // The settling waits read the clock they are given, so a host's tests never wait for them in real time.
  it('settles and confirms by an injected clock, with nothing waited in real time and the same result', async () => {
    let now = 0
    const sleeps: number[] = []
    const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }
    const read = vi.fn(async () => ({ elements: [saved] }))
    expect(await waitForStableScreen(read, { timeoutMs: 10_000, clock })).toEqual({ elements: [saved] })
    // Held still for the settle's second on the injected clock: three reads 500 ms apart.
    expect(read).toHaveBeenCalledTimes(3)
    expect(now).toBe(1000)
    const driver = fakeDriver([[save], [saved]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Save"\n'), driver, { pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock })
    expect(result.steps[0]!.observed).toEqual({ appear: [{ text: 'Saved', role: 'text' }], gone: [{ text: 'Save', role: 'button' }] })
    expect(sleeps).toContain(1500)
  })

  // #1498: a sign-in's alert came up after the screen settled and before the confirming read. It was no touch's effect,
  // and the next touch, its OK, took it as gone in one look and not in the other, so the two agreed on neither touch.
  describe('an effect that comes up after the screen settled', () => {
    const login = el({ role: 'button', label: 'LOGIN', frame: { x: 0.1, y: 0.6, width: 0.3, height: 0.05 } })
    const alert = el({ role: 'text', label: 'Success', frame: { x: 0.1, y: 0.3, width: 0.8, height: 0.05 } })
    const ok = el({ role: 'button', label: 'OK', frame: { x: 0.4, y: 0.4, width: 0.2, height: 0.05 } })
    const spinner = el({ role: 'text', label: 'Signing in', frame: { x: 0.1, y: 0.2, width: 0.3, height: 0.05 } })
    // The screen the n-th read after the tap shows: the settle wait's three reads see the screen as it was.
    const run = async (shown: (n: number) => UIElement[]) => {
      let now = 0
      const sleeps: number[] = []
      const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }
      const driver = fakeDriver([[]])
      let reads = 0
      driver.queryUITree = vi.fn(async () => (driver.calls.some(([c]) => c === 'tap') ? shown(++reads) : [login]))
      const result = await runFlow(flowOf('steps:\n  - tapOn: "LOGIN"\n'), driver, { pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock })
      return { observed: result.steps[0]!.observed, confirms: sleeps.filter((ms) => ms === 1500).length }
    }

    it('is the touch\'s when it is still there a moment later, and agrees with Match\'s look', async () => {
      const { observed, confirms } = await run((n) => (n <= 3 ? [login] : [login, alert, ok]))
      expect(observed).toEqual({ appear: [{ text: 'OK', role: 'button' }, { text: 'Success', role: 'text' }] })
      expect(confirms).toBe(2)
      // Match reads the screen before the next step, where the alert already is.
      const match = new EffectWatch().observe([login], [login, alert, ok], [login, alert, ok])
      expect(agreedEffect(match, observed ?? null)).toEqual(observed)
    })

    it('is not when it is gone a moment later, as a spinner on its way to the alert', async () => {
      const { observed, confirms } = await run((n) => (n <= 3 ? [login] : n === 4 ? [login, spinner] : [login, alert, ok]))
      expect(observed).toBeNull()
      expect(confirms).toBe(2)
    })

    // Second review of #1498: a number that moved between the settled read and the confirming one is no anchor, and
    // no reason to read again.
    it('does not take a number that moved between the settled read and the confirming one for a late effect', async () => {
      const score = (n: number) => el({ role: 'text', label: `Score ${n}`, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } })
      const { observed, confirms } = await run((n) => (n <= 3 ? [login, score(12)] : [login, score(13)]))
      expect(observed).toBeNull()
      expect(confirms).toBe(1)
    })

    // The OK that closes the alert: both looks see it go, so the flow checks the alert and its closing (#1498).
    it('leaves the alert\'s closing to the next touch in both looks', async () => {
      let now = 0
      const clock = { now: () => now, sleep: async (ms: number) => { now += ms } }
      const driver = fakeDriver([[]])
      const taps = () => driver.calls.filter(([c]) => c === 'tap').length
      let reads = 0
      driver.queryUITree = vi.fn(async () => {
        if (taps() === 0) return [login]
        if (taps() === 1) return ++reads <= 3 ? [login] : [login, alert, ok]
        return [login]
      })
      const flow = flowOf('steps:\n  - tapOn: "LOGIN"\n  - tapOn: "OK"\n')
      const verify = (await runFlow(flow, driver, { pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock })).steps.map((s) => s.observed ?? null)
      // Match sees each touch from the read before it to the read before the next step.
      const watch = new EffectWatch()
      const match = [watch.observe([login], [login, alert, ok], [login, alert, ok]), watch.observe([login, alert, ok], [login], [login], { touched: ok })]
      expect(verify.map((v, i) => agreedEffect(v, match[i]!))).toEqual([
        { appear: [{ text: 'OK', role: 'button' }, { text: 'Success', role: 'text' }] },
        { gone: [{ text: 'OK', role: 'button' }, { text: 'Success', role: 'text' }] },
      ])
    })

    // CodeRabbit on #1503: the read after a late effect failing threw away the effect the first two reads agreed on.
    it.each([
      ['fails', () => { throw new Error('tree dump crashed') }],
      ['answers nothing', () => undefined],
    ])('keeps what the first two reads agreed on when the read after a late effect %s', async (_, last) => {
      const toast = el({ role: 'text', label: 'Saved', frame: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } })
      const online = el({ role: 'text', label: 'Online', frame: { x: 0.6, y: 0.1, width: 0.3, height: 0.05 } })
      const { observed, confirms } = await run((n) => {
        if (n <= 3) return [login, toast]
        if (n === 4) return [login, toast, online]
        return last() as unknown as UIElement[]
      })
      expect(observed).toEqual(new EffectWatch().observe([login], [login, toast], [login, toast, online]))
      expect(observed).toEqual({ appear: [{ text: 'Saved', role: 'text' }] })
      expect(confirms).toBe(2)
    })

    it('costs no read more when the effect came up before the screen settled', async () => {
      const { observed, confirms } = await run(() => [login, alert, ok])
      expect(observed).toEqual({ appear: [{ text: 'OK', role: 'button' }, { text: 'Success', role: 'text' }] })
      expect(confirms).toBe(1)
    })
  })

  // CodeRabbit on #1497: the wait for a still screen before a point touch read the real clock under an injected one.
  it('waits for a still screen before a point touch on the injected clock', async () => {
    let now = 0
    const sleeps: number[] = []
    const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n'), fakeDriver([[save]]), { pollIntervalMs: 500, defaultTimeoutMs: 10_000, clock })
    expect(result.status).toBe('passed')
    // The same screen held for the 250 ms span, read 100 ms apart, all on the injected clock.
    expect(sleeps).toEqual([100, 100, 100])
    expect(now).toBe(300)
  })

  it('gives up waiting for a still screen at the cap, on the injected clock', async () => {
    let now = 0
    const sleeps: number[] = []
    const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }
    const driver = fakeDriver([[]])
    let reads = 0
    // A screen that never stops changing: the wait ends at its 3 s cap and the touch goes on.
    driver.queryUITree = vi.fn(async () => [el({ label: 'Loading', frame: { x: 0, y: (reads++ % 100) / 100, width: 0.5, height: 0.01 } })])
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n'), driver, { pollIntervalMs: 500, defaultTimeoutMs: 10_000, clock })
    expect(result.status).toBe('passed')
    expect(sleeps).toEqual(Array(30).fill(100))
    expect(now).toBe(3000)
  })

  it('watches what each touch does when asked to, for Verify to write down', async () => {
    const driver = fakeDriver([[save], [saved]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Save"\n'), driver, { ...OPTS, observeEffects: true })
    expect(result.steps[0]!.observed).toEqual({ appear: [{ text: 'Saved', role: 'text' }], gone: [{ text: 'Save', role: 'button' }] })
  })
})

// #1125: a point is a fraction of the screen, and on a screen of another size the layout under it differs.
// MCP Flow Capture's Verify names an agent's taps as Manual's capture names a person's, on the reset device's screen.
describe('runFlow — naming what a touch went to', () => {
  const tab = el({ label: 'List', identifier: 'list.bullet', frame: { x: 0.1, y: 0.9, width: 0.2, height: 0.06 } })
  const icon = el({ role: 'image', label: 'List', identifier: 'list.bullet', frame: { x: 0.17, y: 0.91, width: 0.06, height: 0.03 } })

  it('names a tap and a long press by the form Flow Capture would write, on the screen the step found it in', async () => {
    const login = el({ label: 'Log in', identifier: 'login' })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { id: login }\n  - longPressOn: { on: { id: login }, durationMs: 800 }\n'),
      fakeDriver([[login]]), { ...OPTS, nameTouches: true })
    expect(result.steps.map((st) => st.named)).toEqual([{ text: 'Log in' }, { text: 'Log in' }])
  })

  // iOS 27 SwiftUI: a tab button carries its SF Symbol's name as an id on some launches only; its icon always does.
  it('names a tab button by its label and role where its icon shares its label and id', async () => {
    const result = await runFlow(flowOf('steps:\n  - tapOn: { id: list.bullet, role: button }\n'), fakeDriver([[tab, icon]]), { ...OPTS, nameTouches: true })
    expect(result.steps[0]!.named).toEqual({ label: 'List', role: 'button' })
    // And what a scroll to it searches by, exact on the same screen.
    expect(result.steps[0]!.namedUntil).toEqual({ label: 'List', role: 'button', exact: true })
  })

  it('names nothing unless asked, and nothing for a point', async () => {
    const off = await runFlow(flowOf('steps:\n  - tapOn: { id: list.bullet, role: button }\n'), fakeDriver([[tab, icon]]), OPTS)
    expect(off.steps[0]!.named).toBeUndefined()
    const point = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n'), fakeDriver([[tab]]), { ...OPTS, nameTouches: true })
    expect(point.steps[0]!.named).toBeUndefined()
    // Only a tap and a long press are named: Flow Capture names no other step by its element.
    const pinch = await runFlow(flowOf('steps:\n  - pinch: { on: { id: list.bullet, role: button }, scale: 2 }\n'), fakeDriver([[tab, icon]]), { ...OPTS, nameTouches: true })
    expect(pinch.steps[0]!.status).toBe('passed')
    expect(pinch.steps[0]!.named).toBeUndefined()
  })
})

describe('runFlow — the screen a flow\'s points were made on', () => {
  const iphone = (logicalWidth: number, logicalHeight: number) => ({ ...iosChrome(), logicalWidth, logicalHeight })
  const pointed = 'viewport: { width: 402, height: 874 }\nsteps:\n  - launchApp\n  - tapOn: [0.5, 0.5]\n'

  it('refuses a flow made on another size before it touches anything, as the environment\'s', async () => {
    const driver = { ...fakeDriver([[]]), chrome: vi.fn(async () => iphone(440, 956)) }
    const result = await runFlow(flowOf(pointed), driver, OPTS)
    expect(result).toMatchObject({ status: 'failed', failureKind: 'environment', failedBeforeRun: true })
    expect(result.steps[1]!.message).toMatch(/made on a 402×874 screen, and this device's is 440×956/)
    expect(driver.calls).toEqual([])
  })

  it('runs it on the same size, held either way', async () => {
    const driver = { ...fakeDriver([[]]), chrome: vi.fn(async () => iphone(874, 402)) }
    expect((await runFlow(flowOf(pointed), driver, OPTS)).status).toBe('passed')
  })

  it('reads the size only for a flow that touches a point', async () => {
    const driver = { ...fakeDriver([[]]), chrome: vi.fn(async () => iphone(440, 956)) }
    expect((await runFlow(flowOf('viewport: { width: 402, height: 874 }\nsteps: [launchApp]\n'), driver, OPTS)).status).toBe('passed')
    expect(driver.chrome).not.toHaveBeenCalled()
  })

  it('says the size it ran on when watching, for Flow Capture to pin the points to', async () => {
    const android = { buttons: [], streamType: 'h264' as const, screenWidth: 2424, screenHeight: 1080 }
    const driver = { ...fakeDriver([[]]), chrome: vi.fn(async () => android) }
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n'), driver, { ...OPTS, observeEffects: true })
    expect(result.viewport).toEqual({ width: 1080, height: 2424 })
  })
})

// #1125: a tap goes where the device says it reaches the element, not to the frame's centre, which a tab bar covered —
// the row's centre was the next tab's button, and the step passed.
describe('runFlow — where a touch on an element lands', () => {
  const row = el({ label: 'Row 13', frame: { x: 0, y: 0.879, width: 1, height: 0.06 } })
  const reachable = (point: [number, number], atCentre = false): ReachResult => ({ state: 'reachable', point, atCentre, frame: row.frame })
  const withReach = (...answers: ReachResult[]) => {
    const driver = fakeDriver([[row]])
    let i = 0
    driver.reach = vi.fn(async () => [answers[Math.min(i++, answers.length - 1)]!])
    return driver
  }

  it('taps the point the device says reaches it, once two reads agree, and says it was checked', async () => {
    const driver = withReach(reachable([0.1, 0.885]), reachable([0.1, 0.885]))
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, OPTS)
    expect(driver.calls).toEqual([['tap', 0.1, 0.885]])
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'verified' })
  })

  // A list still settling from a swipe moves the point between reads: the one tapped is the one that held.
  it('waits for the point to hold before tapping it', async () => {
    const driver = withReach(reachable([0.5, 0.95]), reachable([0.5, 0.9]), reachable([0.5, 0.88]), reachable([0.5, 0.88]))
    await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...OPTS, defaultTimeoutMs: 1000 })
    expect(driver.calls).toEqual([['tap', 0.5, 0.88]])
  })

  // iOS E2E: a row under a scrim failed as "no element matched … within 0.149s" — the read again ran out of the time
  // the waiting left it, and the step named the wrong cause.
  it('says the element is covered when the last read again runs out of time', async () => {
    const driver = withReach({ state: 'occluded', by: 'Other list.scrim' })
    let reads = 0
    driver.queryUITree = vi.fn(async () => {
      if (reads++ === 0) return [row]
      await new Promise((r) => setTimeout(r, 15))
      throw new TransientQueryError('ui-tree query failed: The operation was aborted due to timeout')
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 40 })
    expect(result.steps[0]!.message).toBe('"Row 13" is covered by Other list.scrim: a touch on it would land on that instead')
    expect(result.failureKind).toBe('product')
    expect(driver.calls).toEqual([])
  })

  // Review of #1125: a 502 while the agent reconnects failed the step outright, where a tree read polls past it.
  it('asks again past a blip on the way to the agent, and taps the centre unchecked if it lasts', async () => {
    const blip = new TransientQueryError('reach query failed: 502')
    const driver = withReach(reachable([0.1, 0.885]))
    let calls = 0
    driver.reach = vi.fn(async () => {
      if (calls++ < 2) throw blip
      return [reachable([0.1, 0.885])]
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...OPTS, defaultTimeoutMs: 1000 })
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'verified' })
    const lasting = withReach(reachable([0.1, 0.885]))
    lasting.reach = vi.fn(async () => { throw blip })
    const late = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), lasting, OPTS)
    expect(late.steps[0]).toMatchObject({ status: 'passed', reach: 'unchecked', reachNote: 'the device did not say where a touch lands: reach query failed: 502' })
  })

  // Review of #1148 B1: a check that ignores numbers is judged against the screen before the touch. Retries that ask the
  // device again without reading the screen leave that screen old, and a count the step before moved meanwhile would
  // pass for this touch's doing.
  describe('the screen before a touch whose check ignores numbers', () => {
    const cart = (n: number) => el({ role: 'text', label: `Cart ${n}`, frame: { x: 0, y: 0.1, width: 0.3, height: 0.05 } })
    const loose = 'steps:\n  - tapOn: "Row 13"\n    expect:\n      appear: [{ text: Cart 3, role: text, ignoreNumbers: true }]\n'

    it('is read again after retries that left it unread, so a count that moved before the touch does not pass it', async () => {
      const driver = withReach(reachable([0.1, 0.885]))
      let reads = 0
      // The first read finds "Cart 4"; by the next, the step before's late answer has made it "Cart 5". The tap changes nothing.
      driver.queryUITree = vi.fn(async () => (reads++ === 0 ? [row, cart(4)] : [row, cart(5)]))
      let asks = 0
      driver.reach = vi.fn(async () => {
        if (asks++ < 2) throw new TransientQueryError('reach query failed: 502')
        return [reachable([0.1, 0.885], true)]
      })
      const result = await runFlow(flowOf(loose), driver, { pollIntervalMs: 1, defaultTimeoutMs: 200 })
      expect(result.steps[0]).toMatchObject({ status: 'failed', reach: 'verified' })
      expect(result.steps[0]!.anchorFailure).toMatchObject({ reason: 'not-shown' })
    })

    // CodeRabbit on #1462: one ask that hangs to the deadline leaves the screen as old as it, too.
    it('is read again when the one ask the device got ran out the deadline', async () => {
      const driver = withReach(reachable([0.1, 0.885]))
      let reads = 0
      driver.queryUITree = vi.fn(async () => (reads++ === 0 ? [row, cart(4)] : [row, cart(5)]))
      driver.reach = vi.fn(async (_e: UIElement[], signal?: AbortSignal) => new Promise<ReachResult[]>((_, reject) => {
        signal?.addEventListener('abort', () => reject(new TransientQueryError('reach query failed: aborted')))
      }))
      const result = await runFlow(flowOf(loose), driver, { pollIntervalMs: 1, defaultTimeoutMs: 30 })
      expect(driver.reach).toHaveBeenCalledTimes(1)
      expect(result.steps[0]).toMatchObject({ status: 'failed', reach: 'unchecked' })
      expect(result.steps[0]!.anchorFailure).toMatchObject({ reason: 'not-shown' })
    })

    // CodeRabbit on #1462: the read again comes after the point was confirmed, and the row can move in between.
    it('asks again where the element is when the read again shows it moved, and touches it there', async () => {
      const moved = el({ label: 'Row 13', frame: { x: 0, y: 0.5, width: 1, height: 0.06 } })
      const driver = withReach(reachable([0.1, 0.885]))
      let reads = 0
      driver.queryUITree = vi.fn(async () => (reads++ === 0 ? [row, cart(4)] : [moved, cart(4)]))
      let asks = 0
      driver.reach = vi.fn(async (els: UIElement[]) => {
        if (asks++ < 1) throw new TransientQueryError('reach query failed: 502')
        const f = els[0]!.frame
        return [{ state: 'reachable', point: [0.5, f.y + 0.03], atCentre: true, frame: f } satisfies ReachResult]
      })
      await runFlow(flowOf(loose), driver, { pollIntervalMs: 1, defaultTimeoutMs: 200 })
      expect(driver.reach).toHaveBeenCalledTimes(3)
      expect(driver.calls).toEqual([['tap', 0.5, 0.53]])
    })

    // CodeRabbit on #1462, round 3: the device can still reach the old element at its old frame when the screen read
    // again no longer shows it exactly once, and the step tapped it as verified.
    it.each([
      ['gone', [] as UIElement[], /no element matched/],
      ['matched twice', [el({ label: 'Row 13', frame: { x: 0, y: 0.2, width: 1, height: 0.06 } })], /2 elements match/],
    ])('finds it again when the read again shows it %s, and does not touch the old one', async (_case, extra, message) => {
      const driver = withReach(reachable([0.1, 0.885]))
      let reads = 0
      driver.queryUITree = vi.fn(async () => (reads++ === 0 ? [row, cart(4)] : extra.length ? [row, ...extra, cart(4)] : [cart(4)]))
      let asks = 0
      driver.reach = vi.fn(async () => {
        if (asks++ < 1) throw new TransientQueryError('reach query failed: 502')
        return [reachable([0.5, 0.909], true)]
      })
      const result = await runFlow(flowOf(loose), driver, { pollIntervalMs: 1, defaultTimeoutMs: 50 })
      expect(driver.calls).toEqual([])
      expect(result.steps[0]).toMatchObject({ status: 'failed' })
      expect(result.steps[0]!.message).toMatch(message)
    })

    it('gives the read again a bound of its own, and fails as the environment\'s when it runs out', async () => {
      const driver = withReach(reachable([0.1, 0.885]))
      let reads = 0
      driver.queryUITree = vi.fn(async (signal?: AbortSignal) => {
        if (reads++ === 0) return [row, cart(4)]
        return new Promise<UIElement[]>((_, reject) => {
          signal?.addEventListener('abort', () => reject(new TransientQueryError('ui-tree query failed: aborted')))
        })
      })
      let asks = 0
      driver.reach = vi.fn(async () => {
        if (asks++ < 1) throw new TransientQueryError('reach query failed: 502')
        return [reachable([0.1, 0.885], true)]
      })
      const result = await runFlow(flowOf(loose), driver, { pollIntervalMs: 1, defaultTimeoutMs: 30 })
      expect(result.steps[0]!.message).toMatch(/the screen before it could not be read, so what it did cannot be told from what was there/)
    }, 10_000)

    it('costs no read when the touch went through first time, with or without the key', async () => {
      const readsBeforeTap = async (yaml: string) => {
        const driver = withReach(reachable([0.1, 0.885], true))
        let before = 0
        driver.queryUITree = vi.fn(async () => {
          const tapped = driver.calls.some(([c]) => c === 'tap')
          if (!tapped) before++
          return tapped ? [row, cart(5)] : [row, cart(4)]
        })
        const result = await runFlow(flowOf(yaml), driver, { pollIntervalMs: 1, defaultTimeoutMs: 200 })
        expect(result.steps[0]).toMatchObject({ status: 'passed' })
        return before
      }
      expect(await readsBeforeTap(loose)).toBe(await readsBeforeTap(loose.replace('Cart 3, role: text, ignoreNumbers: true', 'Cart 5, role: text')))
    })
  })

  // Review of #1147: an agent that never answers held the step for the relay's whole reach deadline (15 s and more).
  it('gives up on a reach the device never answers at the selector\'s deadline, and taps the centre unchecked', async () => {
    const driver = withReach(reachable([0.1, 0.885]))
    driver.reach = vi.fn((_targets: UIElement[], signal?: AbortSignal) => new Promise<ReachResult[]>((_, reject) => {
      signal?.addEventListener('abort', () => reject(new TransientQueryError('reach query failed: aborted')))
    }))
    const started = Date.now()
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...REAL_TIME, defaultTimeoutMs: 500 })
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'unchecked' })
    expect(driver.calls).toEqual([['tap', 0.5, 0.909]])
    // Not under the floor that leaves a late element time to be asked, and nowhere near the relay's own deadline.
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_900)
    expect(Date.now() - started).toBeLessThan(5_000)
  }, 10_000)

  // Review of #1152: a device that said the row was covered and then went quiet had the covered centre tapped.
  it('does not tap a centre the device said was covered when it then cannot answer', async () => {
    for (const quiet of [
      async () => { throw new TransientQueryError('reach query failed: aborted') },
      async () => [{ state: 'unknown', reason: 'no answer' } as ReachResult],
    ]) {
      const driver = withReach(reachable([0.1, 0.885]))
      let calls = 0
      driver.reach = vi.fn(async () => (calls++ === 0 ? [{ state: 'occluded', by: 'Button Hard' } as ReachResult] : quiet()))
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...OPTS, defaultTimeoutMs: 500 })
      expect(result.steps[0]).toMatchObject({ status: 'failed' })
      expect(result.steps[0]!.message).toContain('covered by Button Hard')
      expect(result.failureKind).toBe('product')
      expect(driver.calls).toEqual([])
    }
  })

  // Review of #1152: one point reached away from the centre does not make the centre safe to tap when the device then
  // goes quiet; one reached at the centre does.
  it('does not tap the centre after a point reached only away from it, and does after one at it', async () => {
    const offCentre = withReach(reachable([0.1, 0.885]))
    let n = 0
    offCentre.reach = vi.fn(async () => [n++ === 0 ? { state: 'occluded', by: 'Button Hard' } as ReachResult : n === 2 ? reachable([0.1, 0.885]) : { state: 'unknown', reason: 'no answer' } as ReachResult])
    const failed = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), offCentre, { ...OPTS, defaultTimeoutMs: 500 })
    expect(failed.steps[0]).toMatchObject({ status: 'failed' })
    expect(failed.steps[0]!.message).toContain('reached only away from its centre')
    expect(offCentre.calls).toEqual([])
    const atCentre = withReach(reachable([0.5, 0.909]))
    let m = 0
    // Moved since the read (another frame), so one answer does not confirm it and the second round is asked.
    const moved: ReachResult = { state: 'reachable', point: [0.5, 0.909], atCentre: true, frame: { ...row.frame, y: 0.875 } }
    atCentre.reach = vi.fn(async () => [m++ === 0 ? moved : { state: 'unknown', reason: 'no answer' } as ReachResult])
    const passed = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), atCentre, { ...OPTS, defaultTimeoutMs: 500 })
    expect(passed.steps[0]).toMatchObject({ status: 'passed', reach: 'unchecked' })
    expect(atCentre.calls).toEqual([['tap', 0.5, 0.909]])
  })

  // Food Truck through the relay: a reach took 1.7–2.1 s and a tree read 0.8–3.4 s, and the second round (read, reach)
  // ran the step past its 10 s. An element reached at its centre, in the frame the read just before found it in, has
  // held still across two independent reads already.
  it('takes one answer reached at the centre, in the frame the read found it in, without a second round', async () => {
    const driver = withReach(reachable([0.5, 0.909], true))
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, OPTS)
    expect(driver.calls).toEqual([['tap', 0.5, 0.909]])
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'verified' })
    expect(driver.reach).toHaveBeenCalledTimes(1)
    expect(driver.queryUITree).toHaveBeenCalledTimes(1)
  })

  // A cover sliding in over a still row (a sheet, a toast) leaves the row's frame as it was while the point a touch
  // reaches moves: only the centre, where nothing covers it, is taken on one answer (design review).
  it('asks a second round for an answer reached away from the centre, or in a frame the read did not see', async () => {
    const elsewhere = (edge: Partial<UIElement['frame']>): ReachResult => ({ state: 'reachable', point: [0.5, 0.909], atCentre: true, frame: { ...row.frame, ...edge } })
    for (const first of [
      reachable([0.1, 0.885]),
      elsewhere({ x: 0.01 }), elsewhere({ y: 0.875 }), elsewhere({ width: 0.98 }), elsewhere({ height: 0.05 }),
    ]) {
      const driver = withReach(first, reachable([0.2, 0.9]), reachable([0.2, 0.9]))
      await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...OPTS, defaultTimeoutMs: 1000 })
      expect(driver.calls).toEqual([['tap', 0.2, 0.9]])
    }
  })

  // "kept moving" on a screen where nothing moved: Food Truck's points agreed every time, and the step ran out of time
  // between a slow read and a slow reach. Said only when two points did disagree.
  it('says the element kept moving only when two points it was reached at disagreed', async () => {
    const moving = withReach(reachable([0.1, 0.8]))
    let y = 0.8
    moving.reach = vi.fn(async () => [reachable([0.1, (y += 0.01)])])
    const failed = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), moving, { ...OPTS, defaultTimeoutMs: 300 })
    expect(failed.steps[0]!.message).toBe('"Row 13" kept moving, so no touch could be placed on it')
  })

  it('says the device was too slow to confirm, not that it moved, when the time ran out on agreeing answers', async () => {
    const slow = withReach(reachable([0.1, 0.885]))
    // The first answer lands past the step's deadline (a reach is given at least REACH_FLOOR_MS, 2 s).
    slow.reach = vi.fn(async () => { await new Promise((r) => setTimeout(r, 200)); return [reachable([0.1, 0.885])] })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), slow, { ...REAL_TIME, defaultTimeoutMs: 150 })
    expect(result).toMatchObject({ status: 'failed', failureKind: 'product' })
    const m = /^"Row 13" was reached, but the device answered too slowly to confirm the point before the timeout \(a reach took (\d+\.\d) s, a read of the screen (\d+\.\d) s\)$/.exec(result.steps[0]!.message ?? '')
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBeGreaterThanOrEqual(0.2)
    expect(slow.calls).toEqual([])
  })

  // Design review: the likeliest Food Truck path — the read after the wait ran out of time — said "kept moving" too.
  it('says the device was too slow when the read again runs out, after one answer', async () => {
    const driver = withReach(reachable([0.1, 0.885]))
    let reads = 0
    driver.queryUITree = vi.fn(async () => {
      if (reads++ === 0) return [row]
      await new Promise((r) => setTimeout(r, 150))
      throw new TransientQueryError('ui-tree query failed: The operation was aborted due to timeout')
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 40 })
    // The read is what ran out here, not the reach, and the message says so (pre-PR review).
    const m = /a reach took (\d+\.\d) s, a read of the screen (\d+\.\d) s\)$/.exec(result.steps[0]!.message ?? '')
    expect(m).not.toBeNull()
    expect(Number(m![2])).toBeGreaterThanOrEqual(0.1)
    expect(result.steps[0]!.message).not.toContain('kept moving')
    expect(driver.calls).toEqual([])
  })

  // CodeRabbit on #1163: the read reported was the whole selector wait, so an element that appeared late after quick
  // reads read as one slow read. Only the last tree query counts.
  it('reports the last tree query, not the wait for the element to appear', async () => {
    const driver = withReach(reachable([0.1, 0.885]))
    let reads = 0
    driver.queryUITree = vi.fn(async () => (reads++ < 30 ? [] : [row]))
    // The element appears after ~0.3 s of quick reads; the first answer lands past the 0.7 s deadline.
    driver.reach = vi.fn(async () => { await new Promise((r) => setTimeout(r, 600)); return [reachable([0.1, 0.885])] })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { pollIntervalMs: 10, defaultTimeoutMs: 700 })
    const m = /a reach took (\d+\.\d) s, a read of the screen (\d+\.\d) s\)$/.exec(result.steps[0]!.message ?? '')
    expect(m).not.toBeNull()
    expect(Number(m![2])).toBe(0)
  })

  it('reads again while it is covered, and taps once it is not', async () => {
    const driver = withReach({ state: 'occluded', by: 'Button Hard' }, reachable([0.5, 0.86]), reachable([0.5, 0.86]))
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, { ...OPTS, defaultTimeoutMs: 1000 })
    expect(driver.calls).toEqual([['tap', 0.5, 0.86]])
    expect(result.status).toBe('passed')
  })

  it.each([
    [{ state: 'occluded', by: 'Button Hard' } as ReachResult, '"Row 13" is covered by Button Hard: a touch on it would land on that instead'],
    [{ state: 'offscreen' } as ReachResult, '"Row 13" is not on the screen'],
    [{ state: 'missing', candidates: 2 } as ReachResult, '"Row 13" was not where the screen was read (2 near it)'],
  ])('fails, touching nothing, when it stays %j', async (answer, message) => {
    const driver = withReach(answer)
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, OPTS)
    expect(driver.calls).toEqual([])
    expect(result).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(result.steps[0]!.message).toBe(message)
  })

  it('taps the centre when the device cannot judge, and says the tap was not checked', async () => {
    const driver = withReach({ state: 'unknown', reason: 'this relay predates reach' })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, OPTS)
    expect(driver.calls).toEqual([['tap', 0.5, 0.909]])
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'unchecked', reachNote: 'this relay predates reach' })
  })

  it('taps the centre with a driver that cannot ask, saying so', async () => {
    const driver = fakeDriver([[row]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Row 13"\n'), driver, OPTS)
    expect(driver.calls).toEqual([['tap', 0.5, 0.909]])
    expect(result.steps[0]).toMatchObject({ reach: 'unchecked' })
  })

  it('holds and pinches where it reaches too, and calls a written point delivered', async () => {
    const driver = withReach(reachable([0.4, 0.5]), reachable([0.4, 0.5]))
    const result = await runFlow(flowOf('steps:\n  - longPressOn: { on: "Row 13", durationMs: 800 }\n  - tapOn: [0.2, 0.3]\n  - inputText: hi\n'), driver, OPTS)
    expect(driver.calls[0]).toEqual(['longPress', 0.4, 0.5, 800])
    expect(result.steps.map((st) => st.reach)).toEqual(['verified', 'delivered', undefined])
  })
})

describe('runFlow', () => {
  // #1047. The step's name is what a run record and a failure message show: argument values yes, env values never.
  it('launches with the step\'s options and names them without env values', async () => {
    const driver = fakeDriver([[el({ label: 'Home' })]])
    const result = await runFlow(flowOf('steps:\n  - launchApp: { arguments: { flag: true, host: s.example.com }, env: { TOKEN: hunter2 } }\n'), driver, OPTS)
    expect(driver.calls[0]).toEqual(['launchApp', { arguments: { flag: true, host: 's.example.com' }, env: { TOKEN: 'hunter2' } }])
    const name = result.steps[0]!.name
    expect(name).toBe('launchApp(flag=true, host="s.example.com", env TOKEN=***)')
    expect(JSON.stringify(result)).not.toContain('hunter2')
  })

  // #1047, PR 2. The relay's per-app defaults are applied outside the YAML, so the run record names them — keys only,
  // since the relay sends no values back — or the same flow's result would depend on a config nobody can see.
  it.each([
    ['a restart', 'steps:\n  - launchApp: { restart: true }\n', 'launchApp(restart; config: a, b, env LOG_LEVEL)'],
    ['a plain launch', 'steps:\n  - launchApp\n', 'launchApp(config: a, b, env LOG_LEVEL)'],
    ['a launch whose own keys overlap the defaults', 'steps:\n  - launchApp: { arguments: { b: 3 } }\n', 'launchApp(b=3; config: a, env LOG_LEVEL)'],
  ])('names the defaults the relay added to %s', async (_, yaml, expected) => {
    const driver = fakeDriver([[el({ label: 'Home' })]])
    vi.mocked(driver.launchApp).mockResolvedValue({ arguments: ['a', 'b'], env: ['LOG_LEVEL'] })
    const result = await runFlow(flowOf(yaml), driver, OPTS)
    expect(result.steps[0]!.name).toBe(expected)
  })

  it('keeps the plain name when nothing was applied, and when a driver answers nothing', async () => {
    const driver = fakeDriver([[el({ label: 'Home' })]])
    vi.mocked(driver.launchApp).mockResolvedValue({ arguments: [], env: [] })
    expect((await runFlow(flowOf('steps:\n  - launchApp\n'), driver, OPTS)).steps[0]!.name).toBe('launchApp')
    expect((await runFlow(flowOf('steps:\n  - launchApp\n'), fakeDriver([[el({ label: 'Home' })]]), OPTS)).steps[0]!.name).toBe('launchApp')
  })

  it('taps the center of the matched element frame', async () => {
    const driver = fakeDriver([[el({ label: '로그인', frame: { x: 0.2, y: 0.8, width: 0.6, height: 0.1 } })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "로그인"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.5, 0.85]])
  })

  it('resolves a bare-string selector as identifier before label', async () => {
    const driver = fakeDriver([[
      el({ label: 'login', identifier: 'other' }),
      el({ label: 'x', identifier: 'login', frame: { x: 0, y: 0, width: 0.2, height: 0.2 } }),
    ]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "login"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.1, 0.1]])
  })

  it('prefers exact label matches over partial ones', async () => {
    const driver = fakeDriver([[
      el({ label: '로그인하기', frame: { x: 0, y: 0, width: 0.2, height: 0.2 } }),
      el({ label: '로그인', frame: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 } }),
    ]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "로그인"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.6, 0.6]])
  })

  it('falls back to partial label matches when no exact match exists', async () => {
    const driver = fakeDriver([[el({ label: '로그인하기', frame: { x: 0, y: 0, width: 0.2, height: 0.2 } })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "로그인"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
  })

  it('fails immediately on multiple matches instead of picking one implicitly', async () => {
    const driver = fakeDriver([[el({ label: '삭제' }), el({ label: '삭제' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "삭제"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toMatch(/2 elements match/)
    expect(result.failureMessage).toMatch(/add an index or a more specific role\/label/)
    expect(driver.tap).not.toHaveBeenCalled()
  })

  // B2: a tapOn that misses carries lines to try, from the screen it missed on.
  it('attaches suggestions to a tapOn that matched nothing, from the last screen it saw', async () => {
    const driver = fakeDriver([[el({ label: 'Sign in' }), el({ label: 'Help', role: 'text' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign inn"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.steps[0]!.suggestions).toEqual([{ yaml: 'tapOn: "Sign in"', element: { role: 'button', label: 'Sign in' } }])
  })

  it('attaches the matches, told apart, to a tapOn that matched several', async () => {
    const driver = fakeDriver([[el({ label: '삭제' }), el({ label: '삭제', role: 'cell' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "삭제"\n'), driver, OPTS)
    expect(result.steps[0]!.suggestions?.map((x) => x.yaml)).toEqual([
      'tapOn: { label: "삭제", role: "button" }', 'tapOn: { label: "삭제", role: "cell" }',
    ])
  })

  it('suggests nothing for an assertVisible that misses: the app may be what is wrong', async () => {
    const driver = fakeDriver([[el({ label: 'Pay now' })]])
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "Pay nw"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.steps[0]).not.toHaveProperty('suggestions')
  })

  it('suggests nothing when the screen was read and then the query itself failed', async () => {
    // The selector is not what failed: the last tree seen is no evidence about it.
    let calls = 0
    const driver = fakeDriver([])
    driver.queryUITree = vi.fn(async () => {
      if (calls++ === 0) return [el({ label: 'Sign in' })]
      throw new Error('session ended')
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign inn"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.steps[0]).not.toHaveProperty('suggestions')
  })

  it('suggests nothing when no screen was ever read', async () => {
    const driver = fakeDriver([])
    driver.queryUITree = vi.fn(async () => { throw new TransientQueryError('agent busy') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign in"\n'), driver, OPTS)
    expect(result.failureKind).toBe('environment')
    expect(result.steps[0]).not.toHaveProperty('suggestions')
  })

  // Verify on Android 16: a piece dropped in the wrong slot springs back, and the next swipe on it grabbed empty space
  // while it was still travelling home. A point names no element to wait for, so it waits for the screen to stop.
  describe('a point waits for the screen to stop moving', () => {
    const SLOW = { pollIntervalMs: 500, defaultTimeoutMs: 10_000 }
    const piece = (y: number) => [el({ label: 'Piece', frame: { x: 0.7, y, width: 0.1, height: 0.05 } })]
    async function swipeAfter(read: (n: number) => UIElement[] | Promise<UIElement[]>) {
      vi.useFakeTimers()
      try {
        const t0 = Date.now()
        const queries: number[] = []
        let swipeAt = -1
        const driver = fakeDriver([])
        driver.queryUITree = vi.fn(async () => { queries.push(Date.now() - t0); return read(queries.length - 1) })
        driver.swipe = vi.fn(async () => { swipeAt = Date.now() - t0 })
        const run = runFlow(flowOf('steps:\n  - swipe: { from: [0.75, 0.8], to: [0.5, 0.3] }\n'), driver, SLOW)
        await vi.advanceTimersByTimeAsync(10_000)
        return { result: await run, queries, swipeAt }
      } finally {
        vi.useRealTimers()
      }
    }

    it('swipes once two reads a quarter of a second apart find everything where it was', async () => {
      // Travelling home for three reads, then still.
      const { result, queries, swipeAt } = await swipeAfter((n) => piece(n < 3 ? 0.5 + n * 0.1 : 0.8))
      expect(result.status).toBe('passed')
      expect(queries).toEqual([0, 100, 200, 300, 400, 500, 600])
      expect(swipeAt).toBe(600)
    })

    // A spring stops for a moment at its turning point: two reads close together there are not a still screen.
    it('does not take two close reads at a spring\'s turning point for still', async () => {
      const ys = [0.5, 0.5, 0.6, 0.8]
      const { swipeAt } = await swipeAfter((n) => piece(ys[Math.min(n, ys.length - 1)]!))
      expect(swipeAt).toBeGreaterThan(300)
    })

    // A spring's slow tail moves less than a hundredth of the screen between reads; it is still moving.
    it('sees movement smaller than a hundredth of the screen', async () => {
      const ys = [0.5, 0.504, 0.508, 0.512, 0.516, 0.52]
      const { swipeAt } = await swipeAfter((n) => piece(ys[Math.min(n, ys.length - 1)]!))
      expect(swipeAt).toBeGreaterThanOrEqual(800)
    })

    it('waits before a plain scroll as before a swipe', async () => {
      vi.useFakeTimers()
      try {
        const t0 = Date.now()
        let n = 0
        let swipeAt = -1
        const driver = fakeDriver([])
        driver.queryUITree = vi.fn(async () => piece(n++ < 3 ? 0.5 + n * 0.1 : 0.8))
        driver.swipe = vi.fn(async () => { swipeAt = Date.now() - t0 })
        const run = runFlow(flowOf('steps:\n  - scroll: down\n'), driver, SLOW)
        await vi.advanceTimersByTimeAsync(10_000)
        await run
        expect(swipeAt).toBeGreaterThanOrEqual(500)
      } finally {
        vi.useRealTimers()
      }
    })

    // CodeRabbit on #1193: a slow first read does not count towards the span; the observations must be apart.
    it('measures the span from the first read\'s answer, not its asking', async () => {
      const { swipeAt, queries } = await swipeAfter(async (n) => {
        if (n === 0) await new Promise((r) => setTimeout(r, 200))
        return piece(0.8)
      })
      // Answered at 200; the next read asked at 300 is only 100 ms after it, so it takes reads until 450 or later.
      expect(queries[1]).toBe(300)
      expect(swipeAt).toBeGreaterThanOrEqual(450)
    })

    it('goes on after 3 s on a screen that never stops, and on a read that never answers', async () => {
      const moving = await swipeAfter((n) => piece(0.1 + (n % 50) * 0.01))
      expect(moving.result.status).toBe('passed')
      expect(moving.swipeAt).toBeGreaterThanOrEqual(3000)
      expect(moving.swipeAt).toBeLessThan(3200)
      const hanging = await swipeAfter(() => new Promise<UIElement[]>(() => {}))
      expect(hanging.result.status).toBe('passed')
      expect(hanging.swipeAt).toBe(3000)
    })

    // Review: "not up yet" is a screen mid-transition, when waiting matters most; anything else is no reason to wait.
    it('reads again after a read that says try again, and goes on at once after one that cannot be made', async () => {
      const busy = await swipeAfter((n) => { if (n < 3) throw new TransientQueryError('agent busy'); return piece(0.8) })
      expect(busy.result.status).toBe('passed')
      expect(busy.queries.length).toBeGreaterThan(4)
      expect(busy.swipeAt).toBeGreaterThan(300)
      const gone = await swipeAfter(() => { throw new Error('session not found') })
      expect(gone.result.status).toBe('passed')
      expect(gone.swipeAt).toBe(0)
    })

    // Review: a clock or a progress label changes without moving; it is no reason to wait out the cap.
    it('takes a screen whose only change is a label for still', async () => {
      const { swipeAt } = await swipeAfter((n) => [el({ label: `${n}s`, frame: { x: 0.1, y: 0.1, width: 0.2, height: 0.05 } })])
      expect(swipeAt).toBeLessThan(1000)
    })

    it('waits before a point tap too', async () => {
      const driver = fakeDriver([[el({ label: 'Save' })]])
      await runFlow(flowOf('steps:\n  - tapOn: [0.2, 0.5]\n'), driver, OPTS)
      expect(vi.mocked(driver.queryUITree).mock.calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('launchApp waits for the app\'s screen to hold still', () => {
    const SLOW = { pollIntervalMs: 500, defaultTimeoutMs: 10_000 }
    // Runs a flow under fake timers. `reads` answers each tree query in turn (the last repeats); a function is
    // called instead, so a test can throw or spend time. Returns when each query started and when the swipe went.
    async function launchThenScroll(reads: Array<UIElement[] | (() => UIElement[])>) {
      vi.useFakeTimers()
      try {
        const t0 = Date.now()
        const queries: number[] = []
        let swipeAt = -1
        const driver = fakeDriver([])
        let i = 0
        driver.queryUITree = vi.fn(async () => {
          queries.push(Date.now() - t0)
          const r = reads[Math.min(i++, reads.length - 1)]!
          return typeof r === 'function' ? r() : r
        })
        // A key press reads nothing itself (a scroll now waits for a still screen of its own), so the reads are launchApp's.
        driver.pressKey = vi.fn(async () => { swipeAt = Date.now() - t0 })
        const run = runFlow(flowOf('steps:\n  - launchApp\n  - pressKey: Enter\n'), driver, SLOW)
        await vi.advanceTimersByTimeAsync(20_000)
        const result = await run
        return { result, queries, swipeAt }
      } finally {
        vi.useRealTimers()
      }
    }
    const screen = [el({ label: 'Home' }), el({ label: 'Settings', identifier: 'settings' })]

    // Seen on iOS: a scroll sent right after launch was acknowledged and dropped by the app, 5 of 5.
    it('sends the next step once the same screen has read for a second, counted from when it was first read', async () => {
      const { result, queries, swipeAt } = await launchThenScroll([screen])
      expect(result.status).toBe('passed')
      // Reads 500 ms apart: the second is only 500 ms after the first, so it is the third that confirms.
      expect(queries).toEqual([0, 500, 1000])
      expect(swipeAt).toBe(1000)
    })

    // Measured on a Flutter iOS app: the first tree that reads is its splash, one element.
    it('does not take a splash for the screen when the screen follows it', async () => {
      const { queries, swipeAt } = await launchThenScroll([[el({ label: 'splash' })], screen])
      expect(queries).toEqual([0, 500, 1000, 1500])
      expect(swipeAt).toBe(1500)
    })

    it('compares role, label and identifier, not where things are drawn', async () => {
      let x = 0
      const moving = () => [el({ label: 'donut', frame: { x: (x = (x + 0.1) % 0.5), y: 0, width: 0.1, height: 0.1 } })]
      const { swipeAt } = await launchThenScroll([moving])
      expect(swipeAt).toBe(1000)
    })

    it('treats a label that changes as a different screen', async () => {
      const relabelled = [el({ label: 'Home' }), el({ label: 'Settings', identifier: 'other' })]
      const { swipeAt } = await launchThenScroll([screen, relabelled, relabelled, relabelled])
      expect(swipeAt).toBe(1500)
    })

    // A game, canvas or WebView-only screen has nothing in the tree and is up all the same.
    it('takes an empty tree that holds still as a screen, instead of waiting out the timeout', async () => {
      const { result, swipeAt } = await launchThenScroll([[]])
      expect(result.status).toBe('passed')
      expect(swipeAt).toBe(1000)
    })

    it('lets a failed read neither confirm nor reset the screen', async () => {
      const notUp = () => { throw new TransientQueryError('not up yet') }
      const { swipeAt } = await launchThenScroll([screen, notUp, screen])
      expect(swipeAt).toBe(1000)
    })

    it('stops waiting 3 s after the first read on a screen that never holds still', async () => {
      let n = 0
      const ticking = () => [el({ label: `00:0${n++}` })]
      const { result, swipeAt } = await launchThenScroll([ticking])
      expect(result.status).toBe('passed')
      expect(swipeAt).toBe(3000)
    })

    // An Android dump takes ~2.5 s by itself.
    it('does not add the poll interval after a read that already took longer', async () => {
      const slowDump = () => { vi.advanceTimersByTime(2500); return screen }
      const { queries, swipeAt } = await launchThenScroll([slowDump])
      expect(queries).toEqual([0, 2500])
      expect(swipeAt).toBe(5000)
    })

    // A slow emulator: the confirming dump takes longer than the cap's margin. It must be allowed to finish and count,
    // rather than be cut off at the cap. Real timers: `AbortSignal.timeout` does not follow vitest's fake clock.
    it('lets a read that ends past the cap confirm the screen', async () => {
      let aborted = false
      let reads = 0
      const driver = fakeDriver([])
      driver.queryUITree = vi.fn((signal?: AbortSignal) => {
        if (reads++ === 0) return Promise.resolve(screen)
        return new Promise<UIElement[]>((resolve, reject) => {
          const t = setTimeout(() => resolve(screen), 3500)
          signal?.addEventListener('abort', () => {
            aborted = true
            clearTimeout(t)
            reject(new TransientQueryError('aborted'))
          })
        })
      })
      const result = await runFlow(flowOf('steps:\n  - launchApp\n'), driver, SLOW)
      expect(result.status).toBe('passed')
      expect(aborted).toBe(false)
      expect(reads).toBe(2)
    }, 10_000)

    it('goes on after the timeout when no read ever succeeds, without failing', async () => {
      const { result, swipeAt } = await launchThenScroll([() => { throw new TransientQueryError('not up yet') }])
      expect(result.status).toBe('passed')
      expect(swipeAt).toBe(10_000)
    })

    it('leaves a failing tree query to the next step to report', async () => {
      const driver = fakeDriver([])
      driver.queryUITree = vi.fn(async () => { throw new Error('Session not found') })
      const result = await runFlow(flowOf('steps:\n  - launchApp\n'), driver, OPTS)
      expect(result.status).toBe('passed')
    })
  })

  describe('a query cut off at the deadline', () => {
    // The runner aborts its own in-flight query when the step's time is up. That names nothing that failed.
    const hangingAfter = (tree: UIElement[]) => {
      let calls = 0
      return vi.fn(async (signal?: AbortSignal) => {
        if (calls++ === 0) return tree
        return new Promise<UIElement[]>((_, reject) => signal?.addEventListener('abort', () =>
          reject(new TransientQueryError('ui-tree query failed: The operation was aborted due to timeout'))))
      })
    }

    it('is left out of a selector miss on a screen that was read', async () => {
      const driver = fakeDriver([])
      driver.queryUITree = hangingAfter([el({ label: 'Other' })])
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign in"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 50 })
      expect(result.failureKind).toBe('product')
      expect(result.failureMessage).not.toMatch(/last query error/)
    })

    it('stays when no screen was ever read — then it is the finding', async () => {
      const driver = fakeDriver([])
      driver.queryUITree = vi.fn((signal?: AbortSignal) => new Promise<UIElement[]>((_, reject) => signal?.addEventListener('abort', () =>
        reject(new TransientQueryError('ui-tree query failed: The operation was aborted due to timeout')))))
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign in"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 50 })
      expect(result.failureKind).toBe('environment')
      expect(result.failureMessage).toMatch(/aborted due to timeout/)
    })

    it('does not hide a real error seen before it', async () => {
      let calls = 0
      const driver = fakeDriver([])
      driver.queryUITree = vi.fn(async (signal?: AbortSignal) => {
        const n = calls++
        if (n === 0) return [el({ label: 'Other' })]
        if (n === 1) throw new TransientQueryError('agent busy')
        return new Promise<UIElement[]>((_, reject) => signal?.addEventListener('abort', () =>
          reject(new TransientQueryError('ui-tree query failed: The operation was aborted due to timeout'))))
      })
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Sign in"\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 50 })
      expect(result.failureMessage).not.toMatch(/aborted/)
      expect(result.failureMessage).toMatch(/last query error: agent busy/)
    })
  })

  // A2: the name watchers see drops what a step types, the URL it opens and a key that types a character.
  it('names each step for watchers without what it types', async () => {
    const marks: Record<string, unknown>[] = []
    const driver = fakeDriver([[el({ label: 'ok' })]])
    await runFlow(flowOf('steps:\n  - inputText: "hunter2"\n  - openUrl: "myapp://reset?token=s3cret"\n  - pressKey: KeyA\n  - pressKey: NumpadComma\n  - pressKey: NumpadStar\n  - pressKey: Enter\n  - pressKey: { code: KeyQ, modifiers: [shift] }\n  - pressKey: { code: ArrowLeft, modifiers: [alt] }\n  - tapOn: "ok"\n'), driver, { ...OPTS, clock: virtualClock(), onStep: (m) => marks.push(m) })
    expect(marks.filter((m) => m['phase'] === 'start').map((m) => m['label'])).toEqual([
      'inputText (7 chars)', 'openUrl', 'pressKey(character)', 'pressKey(character)', 'pressKey(character)', 'pressKey(Enter)',
      'pressKey(shift+character)', 'pressKey(alt+ArrowLeft)', 'tapOn("ok")',
    ])
    expect(JSON.stringify(marks.map((m) => m['label']))).not.toMatch(/hunter2|s3cret/)
  })

  it('disambiguates a shared label by role', async () => {
    const driver = fakeDriver([[
      el({ role: 'button', label: 'New Orders', frame: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } }),
      el({ role: 'text', label: 'New Orders', frame: { x: 0.5, y: 0.5, width: 0.2, height: 0.1 } }),
    ]])
    const result = await runFlow(flowOf('steps:\n  - tapOn:\n      label: "New Orders"\n      role: button\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.2, 0.25]]) // the button, not its inner text
  })

  it('picks the Nth match by index (label-less rows)', async () => {
    const driver = fakeDriver([[
      el({ role: 'cell', label: '', frame: { x: 0, y: 0, width: 0.2, height: 0.1 } }),
      el({ role: 'cell', label: '', frame: { x: 0, y: 0.3, width: 0.2, height: 0.1 } }),
      el({ role: 'cell', label: '', frame: { x: 0, y: 0.6, width: 0.2, height: 0.1 } }),
    ]])
    const result = await runFlow(flowOf('steps:\n  - tapOn:\n      role: cell\n      index: 2\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.1, 0.65]]) // cell at index 2
  })

  it('index: 0 picks the first match', async () => {
    const driver = fakeDriver([[
      el({ role: 'cell', label: '', frame: { x: 0, y: 0.1, width: 0.2, height: 0.1 } }),
      el({ role: 'cell', label: '', frame: { x: 0, y: 0.5, width: 0.2, height: 0.1 } }),
    ]])
    const result = await runFlow(flowOf('steps:\n  - tapOn:\n      role: cell\n      index: 0\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.1, 0.15]]) // first cell
  })

  it('index out of range → no match, fails at the deadline', async () => {
    const driver = fakeDriver([[el({ role: 'cell', label: '' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn:\n      role: cell\n      index: 5\n'), driver, OPTS)
    expect(result.status).toBe('failed')
  })

  it('polls the tree until the element appears', async () => {
    const driver = fakeDriver([[], [], [el({ label: 'OK' })]])
    let now = 0
    const clock = { now: () => now, sleep: async (ms: number) => { now += ms } }
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, { ...OPTS, defaultTimeoutMs: 500, clock })
    expect(result.status).toBe('passed')
    // The read it appeared in, then once more after the transition window (#1505): it arrived just now.
    expect(driver.queryUITree).toHaveBeenCalledTimes(4)
  })

  it('retries a transient query error (foreground race), then resolves', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) throw new TransientQueryError('is the app running in the foreground?')
      return [el({ label: 'OK' })]
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, { ...OPTS, defaultTimeoutMs: 500 })
    expect(result.status).toBe('passed')
    expect(driver.queryUITree).toHaveBeenCalledTimes(2)
  })

  it('fails at the deadline surfacing the last transient query error', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async () => { throw new TransientQueryError('is the app running in the foreground?') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain('last query error: is the app running in the foreground?')
  })

  it('fails immediately on a non-transient query error (no retry)', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async () => { throw new Error('Session not found') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toContain('Session not found')
    expect(driver.queryUITree).toHaveBeenCalledTimes(1)
  })

  it('does not hang when a query stalls — the deadline aborts it and the step fails', async () => {
    const driver = fakeDriver([[]])
    // The query never resolves on its own; only the engine's deadline AbortSignal ends it.
    driver.queryUITree = vi.fn((signal?: AbortSignal) => new Promise<UIElement[]>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new TransientQueryError('query aborted at deadline')))
    }))
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, REAL_TIME)
    expect(result.status).toBe('failed')
    expect(vi.mocked(driver.queryUITree).mock.calls[0]![0]).toBeInstanceOf(AbortSignal) // engine passed a bounding signal
  })

  it('caps the final polling delay at the selector deadline', async () => {
    vi.useFakeTimers()
    try {
      const driver = fakeDriver([[]])
      const pending = runFlow(flowOf('steps:\n  - assertVisible:\n      label: OK\n'), driver, { pollIntervalMs: 500, defaultTimeoutMs: 100 })
      await vi.advanceTimersByTimeAsync(100)
      const result = await pending
      expect(result.status).toBe('failed')
      expect(driver.queryUITree).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not hang when failure screenshot capture stalls', async () => {
    vi.useFakeTimers()
    try {
      const driver = fakeDriver([[]])
      driver.openUrl = vi.fn(async () => { throw new Error('product failure') })
      driver.screenshot = vi.fn(() => new Promise<Buffer>(() => {}))
      const pending = runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), driver, OPTS)
      await vi.advanceTimersByTimeAsync(10_000)
      const result = await pending
      expect(result.status).toBe('failed')
      expect(result.failureScreenshot).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('captures the screen a passed flow ends on only when asked, and keeps it out of the duration', async () => {
    const asked = fakeDriver([[]])
    const passed = await runFlow(flowOf('steps:\n  - pressKey: Enter\n'), asked, { ...OPTS, captureLastScreen: true })
    expect(passed.status).toBe('passed')
    expect(passed.lastScreenshot).toEqual(Buffer.from('PNG'))
    expect(passed.failureScreenshot).toBeUndefined()

    const notAsked = fakeDriver([[]])
    const plain = await runFlow(flowOf('steps:\n  - pressKey: Enter\n'), notAsked, OPTS)
    expect(plain.lastScreenshot).toBeUndefined()
    expect(notAsked.screenshot).not.toHaveBeenCalled()

    // A failed flow already has its last screen as the failure screenshot; it is not taken twice.
    const failing = fakeDriver([[]])
    failing.openUrl = vi.fn(async () => { throw new Error('product failure') })
    const failed = await runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), failing, { ...OPTS, captureLastScreen: true })
    expect(failed.lastScreenshot).toBeUndefined()
    expect(failing.screenshot).toHaveBeenCalledTimes(1)
  })

  // The record says "the device did not return one" only of a flow that asked: a capture that failed, at the failure or
  // at the end, and never a flow that took none (not asked, or refused before its first step). Mutations: set it
  // whenever there is no screenshot, or never.
  it('says a screenshot was tried and none came, and only then', async () => {
    const failingShot = (d: ReturnType<typeof fakeDriver>) => { d.screenshot = vi.fn(async () => { throw new Error('screenshot failed: 500') }); return d }
    const passed = await runFlow(flowOf('steps:\n  - pressKey: Enter\n'), failingShot(fakeDriver([[]])), { ...OPTS, captureLastScreen: true })
    expect(passed.screenshotMissed).toBe(true)
    const broke = failingShot(fakeDriver([[]]))
    broke.openUrl = vi.fn(async () => { throw new Error('product failure') })
    expect((await runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), broke, OPTS)).screenshotMissed).toBe(true)
    expect((await runFlow(flowOf('steps:\n  - pressKey: Enter\n'), failingShot(fakeDriver([[]])), OPTS)).screenshotMissed).toBeUndefined()
    expect((await runFlow(flowOf('steps:\n  - pressKey: Enter\n'), fakeDriver([[]]), { ...OPTS, captureLastScreen: true })).screenshotMissed).toBeUndefined()
  })

  it('gives up on a last screen that stalls, and still passes the flow', async () => {
    vi.useFakeTimers()
    try {
      const driver = fakeDriver([[]])
      driver.screenshot = vi.fn(() => new Promise<Buffer>(() => {}))
      const pending = runFlow(flowOf('steps:\n  - pressKey: Enter\n'), driver, { ...OPTS, captureLastScreen: true })
      await vi.advanceTimersByTimeAsync(5_000)
      const result = await pending
      expect(result.status).toBe('passed')
      expect(result.lastScreenshot).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails with a timeout, captures a screenshot, and skips remaining steps', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "없는버튼"\n  - pressKey: Enter\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toMatch(/없는버튼/)
    expect(result.steps.map((s) => s.status)).toEqual(['failed', 'skipped'])
    expect(result.failureScreenshot).toEqual(Buffer.from('PNG'))
    expect(driver.pressKey).not.toHaveBeenCalled()
  })

  it('assertNotVisible passes once the element disappears', async () => {
    const driver = fakeDriver([[el({ label: '스피너' })], []])
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "스피너"\n'), driver, { ...OPTS, defaultTimeoutMs: 500 })
    expect(result.status).toBe('passed')
  })

  it('assertNotVisible fails when the element is still present at timeout', async () => {
    const driver = fakeDriver([[el({ label: '오류' })]])
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "오류"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
  })

  it('assertVisible accepts multiple matches (presence only)', async () => {
    const driver = fakeDriver([[el({ label: '항목' }), el({ label: '항목' })]])
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "항목"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
  })

  it('assertVisible retries a transient query error, then passes', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) throw new TransientQueryError('foreground?')
      return [el({ label: '항목' })]
    })
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "항목"\n'), driver, { ...OPTS, defaultTimeoutMs: 500 })
    expect(result.status).toBe('passed')
    expect(driver.queryUITree).toHaveBeenCalledTimes(2)
  })

  it('assertNotVisible does not treat a transient error as "gone" (element still present)', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) throw new TransientQueryError('foreground?')
      return [el({ label: '오류' })] // still present after the transient blip
    })
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "오류"\n'), driver, OPTS)
    expect(result.status).toBe('failed') // must not pass on the transient poll
  })

  it('maps scroll directions to swipes (direction = where to reveal content)', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - scroll\n  - scroll: up\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([
      ['swipe', [0.5, 0.7], [0.5, 0.3], 300],
      ['swipe', [0.5, 0.3], [0.5, 0.7], 300],
    ])
  })

  describe('scroll until an element is on screen', () => {
    const row = (label: string, y: number) => el({ label, role: 'cell', frame: { x: 0, y, width: 1, height: 0.05 } })
    const swipes = (driver: ReturnType<typeof fakeDriver>) => driver.calls.filter((c) => c[0] === 'swipe')

    // #1218's E2E: a label matched in part stopped the search on Row 20 and the tap after it matched Row 20 and Row 21.
    it('stops an exact label search only where that label is, past one that contains it', async () => {
      const screens = [[row('Row 1', 0.3)], [row('Row 20', 0.3), row('Row 21', 0.4)], [row('Row 2', 0.3)]]
      const exact = listDriver(screens)
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Row 2", exact: true } }\n'), exact, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(exact)).toHaveLength(2)
      // The bare text it replaces stopped one screen early: what Flow Capture wrote before.
      const bare = listDriver(screens)
      await runFlow(flowOf('steps:\n  - scroll: { until: "Row 2" }\n'), bare, OPTS)
      expect(swipes(bare)).toHaveLength(1)
    })

    it('sends no swipe when the element is already on screen', async () => {
      const driver = fakeDriver([[row('Row 16', 0.5)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toEqual([])
      expect(result.steps[0]!.name).toBe('scroll(down until "Row 16")')
    })

    it('swipes the scroll gesture until it appears, in the given direction', async () => {
      const driver = listDriver([[row('Row 1', 0.3)], [row('Row 8', 0.3)], [row('Row 16', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { direction: up, until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      // Drags held still before the lift: a fling's glide carried an iOS list past the element (measured).
      expect(swipes(driver)).toEqual([['swipe', [0.5, 0.3], [0.5, 0.7], 300, 150], ['swipe', [0.5, 0.3], [0.5, 0.7], 300, 150]])
    })

    // A pager whose page is taller than the drag snaps a held drag back: the step after one that moved nothing flings.
    it('flings the step after two that left the screen as it was', async () => {
      const driver = fakeDriver([[row('Row 1', 0.3)], [row('Row 1', 0.3)], [row('Row 1', 0.3)], [row('Row 16', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    // Pre-PR review: a drag the device dropped mid-list reads as "moved nothing" once; a fling after it could glide past.
    it('drags again after a single step that moved nothing', async () => {
      const driver = listDriver([[row('Row 1', 0.3)], [row('Row 1', 0.3)], [row('Row 8', 0.3)], [row('Row 16', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150])
    })

    // #1125: a row under a tab bar is inside the screen, and its centre is the tab. It is not in view until the device
    // reaches it at its centre, so the scroll goes on.
    it('keeps scrolling while the element is reached only off its centre', async () => {
      const driver = fakeDriver([[row('Row 13', 0.9)], [row('Row 13', 0.5)]])
      let reads = 0
      driver.reach = vi.fn(async (targets: UIElement[]) => targets.map((t): ReachResult => (reads++ === 0
        ? { state: 'reachable', point: [0.1, 0.91], atCentre: false, frame: t.frame }
        : { state: 'reachable', point: [0.5, 0.525], atCentre: true, frame: t.frame })))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 13" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(1)
    })

    it('stops as before when the device cannot be asked this time', async () => {
      const driver = fakeDriver([[row('Row 13', 0.9)]])
      driver.reach = vi.fn(async () => { throw new TransientQueryError('reach query failed: 504') })
      expect((await runFlow(flowOf('steps:\n  - scroll: { until: "Row 13" }\n'), driver, OPTS)).status).toBe('passed')
      expect(swipes(driver)).toEqual([])
    })

    it('stops as before when the device cannot judge', async () => {
      const driver = fakeDriver([[row('Row 13', 0.9)]])
      driver.reach = vi.fn(async (targets: UIElement[]) => targets.map((): ReachResult => ({ state: 'unknown', reason: 'old agent' })))
      expect((await runFlow(flowOf('steps:\n  - scroll: { until: "Row 13" }\n'), driver, OPTS)).status).toBe('passed')
      expect(swipes(driver)).toEqual([])
    })

    // The relay refuses more than 64 targets in one reach, and the one in view may be the last of them.
    it('asks about many matches in batches the relay takes, down to the last', async () => {
      const many = Array.from({ length: 70 }, (_, i) => row('Add', 0.1 + i * 0.01))
      const driver = fakeDriver([many])
      const sizes: number[] = []
      driver.reach = vi.fn(async (targets: UIElement[]) => {
        sizes.push(targets.length)
        return targets.map((t): ReachResult => t === many[69]
          ? { state: 'reachable', point: [0.5, 0.815], atCentre: true, frame: t.frame }
          : { state: 'occluded' })
      })
      expect((await runFlow(flowOf('steps:\n  - scroll: { until: "Add" }\n'), driver, OPTS)).status).toBe('passed')
      expect(sizes).toEqual([64, 6])
      expect(swipes(driver)).toEqual([])
    })

    // iOS E2E: the fling was still carrying the list when Row 17 came into view; the tap after landed on Row 18, and on
    // iOS a tap on a moving list only stops it, so the step passed with nothing tapped.
    it('waits for what it found to stop moving before the next step, once it has swiped', async () => {
      const driver = fakeDriver([[row('Row 1', 0.3)], [row('Row 16', 0.6)], [row('Row 16', 0.5)], [row('Row 16', 0.4)], [row('Row 16', 0.4)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n  - tapOn: "Row 16"\n'), driver, { ...OPTS, clock: virtualClock() })
      expect(result.status).toBe('passed')
      expect(driver.calls.find((c) => c[0] === 'tap')).toEqual(['tap', 0.5, 0.425])
    })

    // The agents clip frames to the screen, so a row cut by the edge content enters from ends exactly on it — and a
    // tap on its center can land on a bar drawn over that edge.
    it('keeps scrolling past a match cut by the edge the list scrolls in from', async () => {
      const cut = el({ label: 'Row 16', role: 'cell', frame: { x: 0, y: 0.97, width: 1, height: 0.03 } })
      const driver = fakeDriver([[row('Row 1', 0.3), cut], [row('Row 16', 0.5)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(1)
    })

    it('judges the cut by the direction: scrolling up, the top edge', async () => {
      const top = el({ label: 'Header', frame: { x: 0, y: 0, width: 1, height: 0.04 } })
      const bottom = el({ label: 'Header', frame: { x: 0, y: 0.96, width: 1, height: 0.04 } })
      const up = fakeDriver([[top], [row('Header', 0.3)]])
      expect((await runFlow(flowOf('steps:\n  - scroll: { direction: up, until: "Header" }\n'), up, OPTS)).status).toBe('passed')
      expect(swipes(up)).toHaveLength(1)
      const down = fakeDriver([[bottom]])
      expect((await runFlow(flowOf('steps:\n  - scroll: { direction: up, until: "Header" }\n'), down, OPTS)).status).toBe('passed')
      expect(swipes(down)).toHaveLength(0)
    })

    it('judges the cut by the direction: left and right, the side edges', async () => {
      const at = (x: number) => el({ label: 'Tab', frame: { x, y: 0.1, width: 0.04, height: 0.05 } })
      const right = fakeDriver([[at(0.96)], [at(0.5)]])
      expect((await runFlow(flowOf('steps:\n  - scroll: { direction: right, until: "Tab" }\n'), right, OPTS)).status).toBe('passed')
      expect(swipes(right)).toEqual([['swipe', [0.8, 0.5], [0.2, 0.5], 300, 150]])
      const left = fakeDriver([[at(0)], [at(0.5)]])
      expect((await runFlow(flowOf('steps:\n  - scroll: { direction: left, until: "Tab" }\n'), left, OPTS)).status).toBe('passed')
      expect(swipes(left)).toEqual([['swipe', [0.2, 0.5], [0.8, 0.5], 300, 150]])
      const notCut = fakeDriver([[at(0)]])
      expect((await runFlow(flowOf('steps:\n  - scroll: { direction: right, until: "Tab" }\n'), notCut, OPTS)).status).toBe('passed')
      expect(swipes(notCut)).toEqual([])
    })

    it('takes a match pinned to the entering edge while something else keeps changing', async () => {
      const cta = el({ label: 'Continue', frame: { x: 0, y: 0.92, width: 1, height: 0.08 } })
      const driver = fakeDriver([[]])
      let n = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => [row(`Synced ${n++}s ago`, 0.1), cta])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Continue", timeout: 5 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      // Nothing moved either: a fling is tried before the pinned match is taken (a pager may have snapped drags back).
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    it('does not take a match larger than the screen for one that stays put: clipped, it reads the same anywhere', async () => {
      const big = el({ label: 'Target', frame: { x: 0, y: 0, width: 1, height: 1 } })
      // A row that moves up with each swipe keeps it from reading as the end, so only the spanning match could stop it.
      const driver = listDriver([...[0, 1, 2, 3, 4].map((k) => [row('Synced', 0.6 - k * 0.05), big]), [row('Target', 0.4)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 5 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(5)
    })

    it('counts a match as still only while it stays put: one that moves again is being scrolled in', async () => {
      const cut = (y: number) => el({ label: 'Row 16', role: 'cell', frame: { x: 0, y, width: 1, height: 1 - y } })
      const driver = fakeDriver([[cut(0.97)], [cut(0.97)], [cut(0.96)], [cut(0.96)], [row('Row 16', 0.5)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(4)
    })

    it('takes a cut match at the end of the list, where scrolling cannot bring more of it', async () => {
      const cut = el({ label: 'Footer', frame: { x: 0, y: 0.98, width: 1, height: 0.02 } })
      const driver = fakeDriver([[row('Row 1', 0.3), cut]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Footer" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    // CodeRabbit on #1190: a countdown on a pager that snaps held drags back changes the screen every read, and the
    // search must still see that nothing moved and fling to the next page.
    it('flings on a pager whose page snaps back though a countdown on it keeps changing', async () => {
      const driver = fakeDriver([[]])
      let n = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        const page = [row('Page 1', 0.3), row(`Ends in ${10 - n}s`, 0.5)]
        n++
        return driver.calls.some((c) => c[0] === 'swipe' && c[4] === 0) ? [row('Page 2', 0.3), row('Target', 0.5)] : page
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    // Design review: a countdown that does not tick between every two reads is still learned, and the pager flings.
    it('flings on a pager whose countdown ticks on a clock, not on every read', async () => {
      const driver = fakeDriver([[]])
      // A clock: it ticks every 2 ms, faster than the confirming read's wait (three 1 ms polls) and slower than a read.
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        const tick = Math.floor(Date.now() / 2) % 30
        return driver.calls.some((c) => c[0] === 'swipe' && c[4] === 0)
          ? [row('Page 2', 0.3), row('Target', 0.5)] : [row('Page 1', 0.3), row(`Ends in ${30 - tick}s`, 0.5)]
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).at(-1)![4]).toBe(0)
    })

    // Design review: the read with no gesture before it still looks for the element (a lazy load landed in it), so
    // the next drag does not carry it away.
    it('takes the element from the read that confirms, with no drag after it', async () => {
      const driver = fakeDriver([[]])
      let afterSwipe = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        if (!driver.calls.some((c) => c[0] === 'swipe')) return [row('Row 1', 0.3)]
        return afterSwipe++ === 0 ? [row('Loading', 0.3)] : [row('Target', 0.2)]
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(1)
    })

    // CodeRabbit on #1190: a paged list reusing its row ids and places is moving; the search drags on to page 5.
    it('keeps dragging a paged list that reuses its row ids and places', async () => {
      const page = (n: number) => [0, 1, 2].map((i) => el({ role: 'cell', label: `Row ${n * 3 + i}`, identifier: `row.${i}`, frame: { x: 0, y: 0.2 + i * 0.2, width: 1, height: 0.05 } }))
      const driver = listDriver([page(0), page(1), page(2), page(3), [...page(4).slice(0, 2), row('Target', 0.6)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 150])
    })

    // CodeRabbit on #1190: fixed chrome that outnumbers the rows replaced under it does not hide that the list moved.
    it('keeps dragging when fixed chrome outnumbers the rows replaced under it', async () => {
      const chrome = [row('Title', 0.02), row('Search', 0.08)]
      const driver = listDriver([[...chrome, row('Row 1', 0.4)], [...chrome, row('Row 2', 0.4)], [...chrome, row('Row 3', 0.4)], [...chrome, row('Target', 0.4)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150])
    })

    // The confirming read waits three polls, so a clock ticking once a poll interval or two is seen changing in it.
    it('waits three polls before the read that confirms', async () => {
      const page = (n: number) => [0, 1, 2].map((i) => row(`Row ${n * 3 + i}`, 0.2 + i * 0.2))
      const driver = listDriver([page(0), page(1), [row('Target', 0.4)]])
      const at: number[] = []
      const read = vi.mocked(driver.queryUITree).getMockImplementation()!
      vi.mocked(driver.queryUITree).mockImplementation(async () => { at.push(Date.now()); return read() })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, { ...OPTS, pollIntervalMs: 20 })
      expect(result.status).toBe('passed')
      // Read 1 is ambiguous (rows replaced in place); read 2 confirms it.
      expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(55)
    })

    // A cut match held still is an arrival only where the device reaches it at its centre, like any other.
    it('does not take a cut match held still that the device says is covered', async () => {
      const cut = el({ label: 'Target', frame: { x: 0, y: 0.95, width: 1, height: 0.05 } })
      const page = (shift: number) => [0.2, 0.4, 0.6].map((y) => row('Item', y - shift))
      const driver = listDriver([[...page(0), cut], [...page(0.1), cut], [...page(0.2), cut]])
      driver.reach = vi.fn(async (els: UIElement[]) => els.map(() => ({ state: 'occluded' as const })))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.failureMessage).toMatch(/does not reach it at its centre/)
    })

    // Pre-push review: a page shown as "Loading…" and then filled in changes by itself once; that is the page arriving,
    // not a clock, and the search must not learn the rows as a region that explains the next page.
    it('keeps dragging a paged list whose pages arrive as placeholders and fill in', async () => {
      const page = (n: number) => [0, 1, 2].map((i) => row(`Row ${n * 3 + i}`, 0.2 + i * 0.2))
      const loading = [0, 1, 2].map((i) => row('Loading', 0.2 + i * 0.2))
      const driver = fakeDriver([[]])
      let shown = 0
      let readsSinceSwipe = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        const swiped = driver.calls.filter((c) => c[0] === 'swipe').length
        if (swiped !== shown) { shown = swiped; readsSinceSwipe = 0 }
        if (swiped >= 5) return [row('Target', 0.4)]
        return swiped > 0 && readsSinceSwipe++ === 0 ? loading : page(swiped)
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 150, 150])
    })

    // Only what changed in both windows is learned: a clock does, a page that finishes arriving in the second does not.
    it('learns the clock and not the rows that arrived beside it', async () => {
      const page = (n: number) => [0, 1, 2].map((i) => row(`Row ${n * 3 + i}`, 0.2 + i * 0.2))
      const loading = [0, 1, 2].map((i) => row('Loading', 0.2 + i * 0.2))
      const driver = fakeDriver([[]])
      let reads = 0
      let shown = 0
      let sinceSwipe = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        const clock = row(`${reads++}s`, 0.9)
        const swiped = driver.calls.filter((c) => c[0] === 'swipe').length
        if (swiped !== shown) { shown = swiped; sinceSwipe = 0 }
        if (swiped >= 5) return [row('Target', 0.4), clock]
        return [...(swiped > 0 && sinceSwipe++ < 2 ? loading : page(swiped)), clock]
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 150, 150])
    })

    // Pre-push review: a failed read while a read is being confirmed sends no gesture; the next read confirms instead.
    it('sends no gesture after a failed read while confirming', async () => {
      const page = (n: number) => [0, 1, 2].map((i) => row(`Row ${n * 3 + i}`, 0.2 + i * 0.2))
      const driver = fakeDriver([[]])
      const swipedAtRead: number[] = []
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        const swiped = driver.calls.filter((c) => c[0] === 'swipe').length
        swipedAtRead.push(swiped)
        if (swipedAtRead.length === 3) throw new TransientQueryError('agent busy')
        return swiped >= 2 ? [row('Target', 0.4)] : page(swiped)
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      // Read 2 is ambiguous (rows replaced in place), read 3 fails, read 4 confirms it: no drag before either.
      expect(swipedAtRead.slice(1, 4)).toEqual([1, 1, 1])
    })

    // CodeRabbit on #1190: at the end, a match is taken only where the device reaches it at its centre.
    it('fails at the end of the list with a match the device says is covered, naming it', async () => {
      const big = el({ label: 'Target', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const driver = listDriver([[row('Row 29', 0.3), big]])
      driver.reach = vi.fn(async (els: UIElement[]) => els.map(() => ({ state: 'occluded' as const })))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.failureMessage).toMatch(/on screen but the device does not reach it at its centre/)
    })

    // The other side of the rule below: rows moved under a fixed button, so no fling is needed before taking it.
    it('takes a cut match fixed to the bottom without a fling while the rows above it move', async () => {
      const cut = el({ label: 'Target', frame: { x: 0, y: 0.95, width: 1, height: 0.05 } })
      const page = (shift: number) => [0.2, 0.4, 0.6].map((y) => row('Item', y - shift))
      const driver = fakeDriver([[...page(0), cut], [...page(0.1), cut], [...page(0.2), cut]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150])
    })

    // CodeRabbit on #1190 (second round): every position of a shared label is compared, so two still `Item` cells
    // read as still and the pager gets its fling.
    it('flings on a still pager whose cells share a label', async () => {
      // A device need not list the cells in the same order each read.
      let n = 0
      const page1 = () => (n++ % 2 === 0 ? [row('Item', 0.2), row('Item', 0.6)] : [row('Item', 0.6), row('Item', 0.2)])
      const driver = fakeDriver([[]])
      vi.mocked(driver.queryUITree).mockImplementation(async () => (driver.calls.some((c) => c[0] === 'swipe' && c[4] === 0)
        ? [row('Item', 0.2), row('Target', 0.6)] : page1()))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    // Every position counts, not one per label: rows sharing a label moved while the last of them (a footer) did not.
    it('keeps dragging while rows that share a label move, though one of them stays', async () => {
      const page = (shift: number) => [row('Item', 0.2 - shift), row('Item', 0.4 - shift), row('Item', 0.9)]
      const driver = listDriver([page(0), page(0.05), page(0.1), page(0.15), [...page(0.15), row('Target', 0.6)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 150])
    })

    // CodeRabbit on #1190 (second round): a virtualized list that moved by whole rows under a fixed header is moving;
    // mostly new elements are new content, not text that changed in place.
    it('keeps dragging a list whose rows are all replaced under a fixed header', async () => {
      const page = (n: number) => [row('Header', 0.05), ...[0.3, 0.5, 0.7].map((y, i) => row(`Row ${n * 3 + i}`, y))]
      const driver = listDriver([page(0), page(1), page(2), page(3), [...page(3), row('Target', 0.9)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 150])
    })

    // CodeRabbit on #1190 (second round): the end of a list is judged by positions too, so a clock on it does not
    // keep the search flinging until the timeout. A minority of elements whose text changed in place is no progress.
    it('fails at the end of a list that carries a clock, before the timeout', async () => {
      const driver = fakeDriver([[]])
      let n = 0
      vi.mocked(driver.queryUITree).mockImplementation(async () => [row('Row 28', 0.3), row('Row 29', 0.5), row(`${n++}s ago`, 0.9)])
      const started = Date.now()
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 99" }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.failureMessage).toMatch(/scrolled down to the end without "Row 99" coming on screen/)
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
      expect(Date.now() - started).toBeLessThan(5_000)
    })

    // CodeRabbit on #1190: on a pager that snaps held drags back, a cut target stays where it is; that is no arrival
    // until a fling was tried.
    it('tries a fling before taking a cut match that only a snapped-back pager kept still', async () => {
      const cut = el({ label: 'Target', frame: { x: 0, y: 0.95, width: 1, height: 0.05 } })
      const driver = fakeDriver([[]])
      vi.mocked(driver.queryUITree).mockImplementation(async () => (driver.calls.some((c) => c[0] === 'swipe' && c[4] === 0)
        ? [row('Page 2', 0.3), row('Target', 0.5)] : [row('Page 1', 0.3), cut]))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Target", timeout: 10 } }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 0])
    })

    // Rows that share a label scroll by moving, not by changing what the screen holds.
    it('does not take a screen whose elements only moved for the end of the list', async () => {
      const page = (shift: number) => [0.2, 0.4, 0.6, 0.8].map((y) => row('Item', y - shift))
      const driver = fakeDriver([page(0), page(0.1), page(0.15), [...page(0.15), row('Done', 0.9)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Done" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
    })

    // assertVisible's rule (suggest.ts): a tapOn line offered for a check that something is there turns a regression green.
    it('offers no selector suggestions when it fails', async () => {
      const driver = fakeDriver([[row('Checkout later', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Checkout now" }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.steps[0]!.suggestions).toBeUndefined()
    })

    // Two unchanged reads, not one: a single one can follow a swipe the app dropped.
    it('fails as the product\'s at the end of the list, before the timeout', async () => {
      const driver = fakeDriver([[row('Row 1', 0.3)], [row('Row 30', 0.3)], [row('Row 30', 0.3)], [row('Row 30', 0.3)]])
      const started = Date.now()
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 99" }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.failureKind).toBe('product')
      expect(result.failureMessage).toMatch(/scrolled down to the end without "Row 99" coming on screen/)
      // Three unchanged reads end it: two drags, then the fling a pager would need, then the end.
      expect(swipes(driver).map((c) => c[4])).toEqual([150, 150, 150, 0])
      expect(Date.now() - started).toBeLessThan(5_000)
    })

    it('two unchanged reads that are not in a row are not the end', async () => {
      const driver = fakeDriver([[row('Row 1', 0.3)], [row('Row 1', 0.3)], [row('Row 8', 0.3)], [row('Row 8', 0.3)], [row('Row 16', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
    })

    it('one unchanged read after a swipe is not the end', async () => {
      const driver = fakeDriver([[row('Row 1', 0.3)], [row('Row 1', 0.3)], [row('Row 16', 0.3)]])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 16" }\n'), driver, OPTS)
      expect(result.status).toBe('passed')
    })

    // A dump takes ~2.5 s on an emulator: the default step wait would allow about three swipes.
    it('waits past the default step timeout when until names none', async () => {
      const driver = fakeDriver([[]])
      vi.mocked(driver.queryUITree).mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 3))
        return [row(`Row ${driver.calls.filter((c) => c[0] === 'swipe').length}`, 0.3)]
      })
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: "Row 15" }\n'), driver, OPTS) // OPTS waits 20 ms
      expect(result.status).toBe('passed')
      expect(swipes(driver)).toHaveLength(15)
    })

    it('fails at the selector\'s timeout while the screen keeps changing', async () => {
      const driver = fakeDriver([[]])
      vi.mocked(driver.queryUITree).mockImplementation(async () => [row(`Row ${driver.calls.filter((c) => c[0] === 'swipe').length}`, 0.3)])
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Row 99999", timeout: 0.05 } }\n'), driver, OPTS)
      expect(result.status).toBe('failed')
      expect(result.failureKind).toBe('product')
      expect(result.failureMessage).toMatch(/on screen after scrolling down for 0.05s/)
    })

    // A failed read says nothing about where the list is; swiping blind could carry the element past.
    it('does not swipe after a read that failed, and fails as the environment\'s with no screen seen', async () => {
      const driver = fakeDriver([[]])
      vi.mocked(driver.queryUITree).mockRejectedValue(new TransientQueryError('agent busy'))
      const result = await runFlow(flowOf('steps:\n  - scroll: { until: { label: "Row 16", timeout: 0.05 } }\n'), driver, OPTS)
      expect(result.failureKind).toBe('environment')
      expect(swipes(driver)).toEqual([])
    })
  })

  it('passes a pressKey step\'s modifiers, and a plain press with no second argument', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - pressKey: { code: KeyA, modifiers: [shift, meta] }\n  - pressKey: Enter\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(vi.mocked(driver.pressKey).mock.calls).toEqual([['KeyA', ['shift', 'meta']], ['Enter']])
    expect(result.steps.map((s) => s.name)).toEqual(['pressKey(shift+meta+KeyA)', 'pressKey(Enter)'])
  })

  it('clearState uses the flow appId, inline bundle id wins', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf(`
appId: com.example.app
steps:
  - clearState
  - clearState: com.other.app
`), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['clearState', 'com.example.app'], ['clearState', 'com.other.app']])
  })

  it('clearState with no app id anywhere fails the step instead of sending an empty payload', async () => {
    // Not reachable through `parseFlow`, which rejects the bare form without a flow-level appId — but `runFlow`
    // is exported and does not parse, so an embedder can hand it this. `flow.appId!` used to launder it into
    // `app:clear-state` with `payload: {}` and let the device answer 'bundleId missing' a network hop later.
    const driver = fakeDriver([[]])
    const result = await runFlow({ name: 'hand-built', steps: [{ type: 'clearState' }] }, driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toContain('clearState has no app id')
    expect(driver.calls).toEqual([])
  })

  it('per-selector timeout overrides the default', async () => {
    const driver = fakeDriver([[]])
    const start = Date.now()
    const result = await runFlow(
      flowOf('steps:\n  - assertVisible:\n      label: x\n      timeout: 0.01\n'),
      driver,
      { pollIntervalMs: 1, defaultTimeoutMs: 5_000 },
    )
    expect(result.status).toBe('failed')
    expect(Date.now() - start).toBeLessThan(1_000)
  })

  it('normalizes fractional default timeouts before using timer APIs', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), driver, { defaultTimeoutMs: 1_234.5 })
    expect(result.status).toBe('passed')
  })

  it('reports step names and durations in results', async () => {
    const driver = fakeDriver([[el({ label: 'OK' })]])
    const result = await runFlow(flowOf('steps:\n  - launchApp\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.steps[0]).toMatchObject({ name: 'launchApp', status: 'passed' })
    expect(result.steps[1].name).toBe('tapOn("OK")')
    expect(result.steps.every((s) => typeof s.durationMs === 'number')).toBe(true)
  })

  it('a driver error on a step fails the flow with that error', async () => {
    const driver = fakeDriver([[]])
    driver.openUrl = vi.fn(async () => { throw new Error('agent offline') })
    const result = await runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toContain('agent offline')
  })

  // Failure-kind routing (#543): the engine is what classifies, so consumers never branch on prose.
  it('marks an environment step failure as environment', async () => {
    const driver = fakeDriver([[el({ label: 'x' })]])
    driver.tap = vi.fn(async () => { throw new EnvironmentStepError('relay connection closed') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "x"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain('relay connection closed')
  })

  it('marks selector and assertion failures as product', async () => {
    const missing = fakeDriver([[]])
    const missingResult = await runFlow(flowOf('steps:\n  - tapOn: "없는버튼"\n'), missing, OPTS)
    expect(missingResult.status).toBe('failed')
    expect(missingResult.failureKind).toBe('product')

    const ambiguous = fakeDriver([[el({ label: 'x' }), el({ label: 'x' })]])
    const ambiguousResult = await runFlow(flowOf('steps:\n  - tapOn: "x"\n'), ambiguous, OPTS)
    expect(ambiguousResult.status).toBe('failed')
    expect(ambiguousResult.failureKind).toBe('product')
  })

  it('omits the failure kind on success', async () => {
    const driver = fakeDriver([[el({ label: 'x' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "x"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(result.failureKind).toBeUndefined()
  })

  it('aborts a stalled failure screenshot instead of hanging the flow', async () => {
    vi.useFakeTimers()
    try {
      const driver = fakeDriver([[]])
      driver.openUrl = vi.fn(async () => { throw new Error('product failure') })
      let seenSignal: AbortSignal | undefined
      driver.screenshot = vi.fn((signal?: AbortSignal) => new Promise<Buffer>((_resolve, _reject) => {
        seenSignal = signal
      }))
      const pending = runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), driver, OPTS)
      await vi.advanceTimersByTimeAsync(10_000)
      const result = await pending
      expect(result.status).toBe('failed')
      expect(result.failureScreenshot).toBeUndefined()
      expect(seenSignal).toBeInstanceOf(AbortSignal)
      expect(seenSignal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a product miss when a trailing transient blip hits the deadline', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      // Successful empty trees first (the element genuinely never matches),
      // then a transient blip exactly at the deadline.
      if (n++ < 3) return []
      throw new TransientQueryError('agent blip at deadline')
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "없는버튼"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
  })

  it('rejects timeouts that round to 0ms', async () => {
    const driver = fakeDriver([[]])
    await expect(runFlow(flowOf('steps:\n  - openUrl: "app://x"\n'), driver, { defaultTimeoutMs: 0.4 })).rejects.toThrow(/at least 1ms/)
  })
})

// Deadline classification (#825): queryDeadlineFailure returns environment
// when no tree was ever seen, product once one was — across every poll loop
// that keeps its own sawTree state (resolveOne, waitVisible, waitNotVisible).
// Small timeouts on the injected clock keep these deterministic: the loop can only end at the
// deadline with lastError set, so no timing decides the kind.
describe('query deadline classification', () => {
  const ABORT = 'query aborted at deadline'
  const QUERY_TIMEOUT = 'ui-tree query timed out'

  it('tapOn whose query aborts on every poll, with no earlier tree, is environmental', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async (): Promise<never> => { throw new TransientQueryError(ABORT) })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain(`last query error: ${ABORT}`)
  })

  it('assertVisible whose query aborts on every poll, with no earlier tree, is environmental', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async (): Promise<never> => { throw new TransientQueryError(ABORT) })
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain(`last query error: ${ABORT}`)
  })

  it('assertNotVisible whose query aborts on every poll, with no earlier tree, is environmental', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async (): Promise<never> => { throw new TransientQueryError(ABORT) })
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain(`last query error: ${ABORT}`)
  })

  it('tapOn whose query times out on every poll, with no earlier tree, is environmental', async () => {
    const driver = fakeDriver([[]])
    driver.queryUITree = vi.fn(async (): Promise<never> => { throw new TransientQueryError(QUERY_TIMEOUT) })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain(`last query error: ${QUERY_TIMEOUT}`)
  })

  it('tapOn that aborts after an earlier non-matching tree stays product', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) return [] // a tree was seen; the element genuinely never matched
      throw new TransientQueryError(ABORT)
    })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('no element matched')
  })

  it('assertVisible that times out after an earlier non-matching tree stays product', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) return []
      throw new TransientQueryError(QUERY_TIMEOUT)
    })
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('no element matched')
  })

  it('assertNotVisible that aborts after an earlier tree showing the element stays product', async () => {
    const driver = fakeDriver([[]])
    let n = 0
    const tree = [el({ label: 'OK' })]
    driver.queryUITree = vi.fn(async () => {
      if (n++ === 0) return tree // the element is still visible; the abort cannot confirm it gone
      throw new TransientQueryError(ABORT)
    })
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('still visible')
  })
})

// Evidence collection (#825): captureFailureScreenshot swallows its own
// failure, and failureKind is set before capture runs — so a rejecting
// screenshot cannot reclassify the step. Pins both kinds.
describe('rejected failure screenshot preserves classification', () => {
  it('leaves an environmental failureKind, message and failed step unchanged', async () => {
    const driver = fakeDriver([[el({ label: 'x' })]])
    driver.tap = vi.fn(async (): Promise<void> => { throw new EnvironmentStepError('relay connection closed') })
    driver.screenshot = vi.fn(async (): Promise<Buffer> => { throw new Error('screenshot backend down') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "x"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toContain('relay connection closed')
    expect(result.failureMessage).not.toContain('screenshot backend down')
    expect(result.steps[0]).toMatchObject({ status: 'failed' })
    expect(result.steps[0]?.message).toContain('relay connection closed')
    expect(result.failureScreenshot).toBeUndefined()
  })

  it('leaves a product failureKind, message and failed step unchanged', async () => {
    const driver = fakeDriver([[]])
    driver.screenshot = vi.fn(async (): Promise<Buffer> => { throw new Error('screenshot backend down') })
    const result = await runFlow(flowOf('steps:\n  - tapOn: "OK"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('no element matched')
    expect(result.failureMessage).not.toContain('screenshot backend down')
    expect(result.steps[0]).toMatchObject({ status: 'failed' })
    expect(result.steps[0]?.message).toContain('no element matched')
    expect(result.failureScreenshot).toBeUndefined()
  })
})

describe('runFlow onStep (the run video\'s timeline)', () => {
  it('marks each step\'s start and end, the failure, and nothing for skipped steps', async () => {
    const marks: unknown[] = []
    const driver = fakeDriver([[]])
    driver.openUrl = vi.fn(async () => { throw new Error('no such app') })
    await runFlow(parseFlow('steps:\n  - pressKey: Enter\n  - openUrl: "app://x"\n  - pressKey: Enter\n', 't.yaml'), driver, {
      pollIntervalMs: 1, defaultTimeoutMs: 20, onStep: (m) => marks.push(m),
    })
    expect(marks).toEqual([
      { index: 0, name: expect.any(String), phase: 'start', label: 'pressKey(Enter)' },
      { index: 0, name: expect.any(String), phase: 'end', status: 'passed' },
      { index: 1, name: expect.any(String), phase: 'start', label: 'openUrl' },
      { index: 1, name: expect.any(String), phase: 'end', status: 'failed' },
    ])
  })
})

describe('runFlow — hardware buttons, long press and pinch', () => {
  it('presses a button by name', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - pressButton: home\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['pressButton', 'home']])
  })

  it('waits for the element, then holds its center for the step\'s time', async () => {
    const driver = fakeDriver([[], [el({ label: 'Save' })]])
    const result = await runFlow(flowOf('steps:\n  - longPressOn: { on: "Save", durationMs: 1500 }\n'), driver, { ...OPTS, defaultTimeoutMs: 1000, clock: virtualClock() })
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['longPress', 0.5, 0.55, 1500]])
    expect(result.steps[0]!.name).toBe('longPressOn("Save", 1500ms)')
  })

  // The scale is what the person meant, so it is kept exactly; the spacing is what adapts to the screen.
  it('pinches about the element\'s center by exactly the scale, fingers mirrored and on the screen', async () => {
    for (const [yaml, scale] of [['scale: 2', 2], ['scale: 0.5', 0.5], ['scale: 10', 10]] as const) {
      const driver = fakeDriver([[el({ label: 'Map', frame: { x: 0.2, y: 0.3, width: 0.6, height: 0.4 } })]])
      const result = await runFlow(flowOf(`steps:\n  - pinch: { on: Map, ${yaml} }\n`), driver, OPTS)
      expect(result.status).toBe('passed')
      const [, start, end, ms] = driver.calls[0] as [string, PinchFingers, PinchFingers, number]
      expect(ms).toBe(500)
      const gap = (f: PinchFingers) => Math.hypot(f[1][0] - f[0][0], f[1][1] - f[0][1])
      expect(gap(end) / gap(start)).toBeCloseTo(scale, 6)
      for (const f of [start, end]) {
        expect((f[0][0] + f[1][0]) / 2).toBeCloseTo(0.5, 6)
        expect((f[0][1] + f[1][1]) / 2).toBeCloseTo(0.5, 6)
        for (const [x, y] of f) for (const v of [x, y]) expect(v >= 0 && v <= 1).toBe(true)
      }
    }
  })

  it('fits the fingers to a point near an edge by spreading them along the other axis', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - pinch: { on: [0.95, 0.5], scale: 3 }\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    const [, start, end] = driver.calls[0] as [string, PinchFingers, PinchFingers]
    for (const f of [start, end]) for (const [x, y] of f) {
      expect(x).toBeCloseTo(0.95, 6)
      expect(y >= 0 && y <= 1).toBe(true)
    }
  })

  it('fails a pinch it cannot fit on the screen, and says why, without touching the device', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - pinch: { on: [0.99, 0.01], scale: 2 }\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureMessage).toMatch(/too close to the edge of the screen/)
    expect(driver.calls).toEqual([])
  })

  it('names the steps for watchers', async () => {
    const marks: Record<string, unknown>[] = []
    const driver = fakeDriver([[el({ label: 'Map' })]])
    await runFlow(flowOf('steps:\n  - pressButton: volume_up\n  - longPressOn: Map\n  - pinch: { on: Map, scale: 2 }\n  - pinch: { on: [0.5, 0.5], scale: 0.5 }\n'), driver, { ...OPTS, clock: virtualClock(), onStep: (m) => marks.push(m) })
    expect(marks.filter((m) => m['phase'] === 'start').map((m) => m['label'])).toEqual([
      'pressButton(volume_up)', 'longPressOn("Map", 1000ms)', 'pinch("Map", ×2)', 'pinch([0.5,0.5], ×0.5)',
    ])
  })
})

// D1: a flow pressing a button the device lacks is refused before its first step, rather than answered with a press
// that did nothing and failed one step later under the wrong name.
describe('runFlow — a button the device lacks', () => {
  const backFlow = 'steps:\n  - tapOn: ok\n  - pressButton: back\n  - assertVisible: Home\n'

  describe('inputText { replace } (#1135)', () => {
    const replaceFlow = 'steps:\n  - inputText: { text: "안녕", replace: true }\n'

    it('selects what the field holds, then types over it', async () => {
      const driver = fakeDriver([[]])
      expect((await runFlow(flowOf(replaceFlow), driver, { ...OPTS, platform: 'ios' })).status).toBe('passed')
      expect(driver.calls).toEqual([['pressKey', 'KeyA'], ['inputText', '안녕']])
      expect(driver.pressKey).toHaveBeenCalledWith('KeyA', ['meta'])
    })

    it('selects before a secret that replaces, so a field read whole is not typed after what it holds', async () => {
      const driver = fakeDriver([[]])
      const flow = flowOf('steps:\n  - inputText: { secret: PASSWORD, replace: true }\n')
      expect((await runFlow(flow, driver, { ...OPTS, platform: 'ios', secrets: { PASSWORD: 'pw' } })).status).toBe('passed')
      expect(driver.calls).toEqual([['pressKey', 'KeyA'], ['inputText', 'pw']])
    })

    // Android selects with Ctrl+A from Android 13 (#1135): run, and stopped only by a device that refuses the press.
    it('selects on Android too', async () => {
      const driver = fakeDriver([[]])
      expect((await runFlow(flowOf(replaceFlow), driver, { ...OPTS, platform: 'android' })).status).toBe('passed')
      expect(driver.calls).toEqual([['pressKey', 'KeyA'], ['inputText', '안녕']])
    })

    // An agent before #1126 refuses as `unsupported`, one after as `device-lacks` (as the refusal, or as the
    // `DeviceLacksError` a driver made of it): either way the device cannot, and a run keeps it for the next flow.
    it.each([
      ['unsupported', () => new InputRefusedError('unsupported', new PlatformError('not supported'))],
      ['device-lacks', () => new InputRefusedError('device-lacks', new PlatformError('cannot'))],
      ['a driver\'s DeviceLacksError', () => new DeviceLacksError('cannot', { cause: new InputRefusedError('device-lacks', new PlatformError('cannot')) })],
    ] as const)('fails the step as the environment\'s, typing nothing, when the device cannot select (%s)', async (_name, refusal) => {
      for (const flow of [replaceFlow, 'steps:\n  - inputText: { secret: PASSWORD, replace: true }\n']) {
        const driver = fakeDriver([[]])
        vi.mocked(driver.pressKey).mockRejectedValue(refusal())
        const result = await runFlow(flowOf(flow), driver, { ...OPTS, platform: 'android', secrets: { PASSWORD: 'pw' } })
        expect(result).toMatchObject({ status: 'failed', failureKind: 'environment', deviceLacks: true })
        expect(result.failureMessage).toMatch(/cannot select what a field holds/)
        expect(result).not.toHaveProperty('failedBeforeRun')
        expect(driver.inputText).not.toHaveBeenCalled()
      }
    })

    it('presses the field\'s action for imeAction, under tapflow\'s key name', async () => {
      const driver = fakeDriver([[]])
      expect((await runFlow(flowOf('steps:\n  - imeAction\n'), driver, OPTS)).status).toBe('passed')
      expect(driver.calls).toEqual([['pressKey', 'ImeAction']])
    })
  })

  it('refuses a platform\'s missing button before anything reaches the device', async () => {
    const driver = fakeDriver([[el({ label: 'ok' })]])
    const result = await runFlow(flowOf(backFlow), driver, { ...OPTS, platform: 'ios' })
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('environment')
    expect(result.failedBeforeRun).toBe(true)
    expect(result.failureMessage).toMatch(/^pressButton\(back\): iOS has no "back" button/)
    expect(result.steps.map((s) => s.status)).toEqual(['skipped', 'failed', 'skipped'])
    expect(driver.calls).toEqual([])
    expect(driver.screenshot).not.toHaveBeenCalled()
  })

  it('runs the same flow where the button exists', async () => {
    const driver = fakeDriver([[el({ label: 'ok' }), el({ label: 'Home' })]])
    const result = await runFlow(flowOf(backFlow), driver, { ...OPTS, platform: 'android' })
    expect(result.status).toBe('passed')
    expect(result.failedBeforeRun).toBeUndefined()
  })

  it('asks an iOS device\'s chrome about a button that depends on it', async () => {
    const has = fakeDriver([[]])
    has.chrome = vi.fn(async () => iosChrome(chromeButton('power', 48)))
    expect((await runFlow(flowOf('steps:\n  - pressButton: lock\n'), has, { ...OPTS, platform: 'ios' })).status).toBe('passed')

    const lacks = fakeDriver([[]])
    lacks.chrome = vi.fn(async () => iosChrome(chromeButton('power', 0)))
    const refused = await runFlow(flowOf('steps:\n  - pressButton: lock\n'), lacks, { ...OPTS, platform: 'ios' })
    expect(refused.failureMessage).toMatch(/this device has no "lock" button/)
    expect(refused.failedBeforeRun).toBe(true)
    expect(lacks.calls).toEqual([])
  })

  it('fails as the environment when the device never says which buttons it has', async () => {
    const driver = fakeDriver([[]])
    driver.chrome = vi.fn(async () => null)
    const result = await runFlow(flowOf('steps:\n  - pressButton: volume_up\n'), driver, { ...OPTS, platform: 'ios' })
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toMatch(/did not report its buttons/)
    // Not the flow's fault, so not marked as one: a device that will not describe itself may be a device to leave.
    expect(result.failedBeforeRun).toBeUndefined()
    expect(driver.calls).toEqual([])
  })

  it('marks the press it could not check, not an earlier one that needed no checking', async () => {
    const driver = fakeDriver([[]])
    driver.chrome = vi.fn(async () => null)
    const result = await runFlow(flowOf('steps:\n  - pressButton: home\n  - pressButton: volume_up\n'), driver, { ...OPTS, platform: 'ios' })
    expect(result.steps.map((s) => s.status)).toEqual(['skipped', 'failed'])
  })

  // A session that ends while its chrome is awaited is a result for this flow, so the run can record it and go on.
  it('reports a session lost while asking for the chrome as the flow\'s environment failure, not a rejection', async () => {
    const driver = fakeDriver([[]])
    driver.chrome = vi.fn(async () => { throw new Error('device chrome failed: the relay ended this session') })
    const result = await runFlow(flowOf('steps:\n  - pressButton: lock\n'), driver, { ...OPTS, platform: 'ios' })
    expect(result).toMatchObject({ status: 'failed', failureKind: 'environment' })
    expect(result.failureMessage).toMatch(/could not be checked: device chrome failed: the relay ended this session/)
    expect(result.failedBeforeRun).toBeUndefined()
  })

  it('does not ask the chrome for a flow that presses nothing, nor check a platform it has no table for', async () => {
    const driver = fakeDriver([[el({ label: 'ok' })]])
    driver.chrome = vi.fn(async () => null)
    expect((await runFlow(flowOf('steps:\n  - tapOn: ok\n'), driver, { ...OPTS, platform: 'ios' })).status).toBe('passed')
    expect((await runFlow(flowOf('steps:\n  - pressButton: back\n'), driver, { ...OPTS, platform: 'tvos' })).status).toBe('passed')
    expect((await runFlow(flowOf('steps:\n  - pressButton: back\n'), driver, OPTS)).status).toBe('passed')
    expect(driver.chrome).not.toHaveBeenCalled()
  })
})

describe('runFlow — orientation and posture', () => {
  it('asks the driver to turn and fold, with the step timeout, and names the steps', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - setOrientation: landscape\n  - setPosture: unfolded\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['setOrientation', 'landscape', 20], ['setPosture', 'unfolded', 20]])
    expect(result.steps.map((s) => s.name)).toEqual(['setOrientation(landscape)', 'setPosture(unfolded)'])
  })

  // A device that cannot fold is not a broken device: the flow fails as the environment's, and the device is kept.
  it('marks a step the device cannot do as deviceLacks, and an ordinary environment failure not', async () => {
    const lacks = fakeDriver([[]])
    lacks.setPosture = vi.fn(async () => { throw new DeviceLacksError('setPosture: no postures') })
    const a = await runFlow(flowOf('steps:\n  - setPosture: folded\n'), lacks, OPTS)
    expect(a).toMatchObject({ status: 'failed', failureKind: 'environment', deviceLacks: true })

    const broken = fakeDriver([[]])
    broken.setOrientation = vi.fn(async () => { throw new EnvironmentStepError('did not turn') })
    const b = await runFlow(flowOf('steps:\n  - setOrientation: landscape\n'), broken, OPTS)
    expect(b.failureKind).toBe('environment')
    expect(b.deviceLacks).toBeUndefined()
  })
})

describe('points and secrets', () => {
  it('taps and holds a point as written, without reading the tree for it', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.4, 0.6]\n  - longPressOn: { on: [0.1, 0.2], durationMs: 700 }\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['tap', 0.4, 0.6], ['longPress', 0.1, 0.2, 700]])
    expect(result.steps.map((s) => s.name)).toEqual(['tapOn([0.4,0.6])', 'longPressOn([0.1,0.2], 700ms)'])
  })

  it('types a secret it was given, and names it nowhere by value', async () => {
    const driver = fakeDriver([[]])
    const marks: Array<{ name: string; label?: string }> = []
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: PASSWORD }\n'), driver,
      { ...OPTS, secrets: { PASSWORD: 'hunter2' }, onStep: (m) => marks.push(m) })
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['inputText', 'hunter2']])
    expect(result.steps[0]!.name).toBe('inputText(secret PASSWORD)')
    expect(marks[0]!.label).toBe('inputText (secret)')
    expect(JSON.stringify({ result, marks })).not.toContain('hunter2')
  })

  it('refuses a flow naming a secret it was not given, before anything reaches the device', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.4, 0.6]\n  - inputText: { secret: PASSWORD }\n'), driver,
      { ...OPTS, secrets: { OTHER: 'x' } })
    expect(driver.calls).toEqual([])
    expect(result.failureKind).toBe('environment')
    expect(result.failedBeforeRun).toBe(true)
    expect(result.steps.map((s) => s.status)).toEqual(['skipped', 'failed'])
    expect(result.failureMessage).toMatch(/secret PASSWORD was not given to this run.*--secret PASSWORD/)
  })

  it('keeps the value out of a failure whose driver quoted it, and keeps the failure\'s kind', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(markEnvironmentFailure(new Error('Command failed: adb shell input text hunter2')))
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: PASSWORD }\n'), driver, { ...OPTS, secrets: { PASSWORD: 'hunter2' } })
    expect(result.failureKind).toBe('environment')
    expect(result.failureMessage).toBe('inputText(secret PASSWORD): typing the secret PASSWORD failed')
    expect(JSON.stringify(result)).not.toContain('hunter2')
  })

  it('names no input\'s or secure element\'s label among the candidates of an ambiguous match', async () => {
    const driver = fakeDriver([[el({ role: 'input', label: 'hunter2', identifier: 'pw' }), el({ role: 'other', label: '••••', secure: true, identifier: 'pw' })]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: { id: pw }\n'), driver, OPTS)
    expect(result.failureMessage).toMatch(/candidates/)
    expect(result.failureMessage).not.toMatch(/hunter2|••••/)
  })

  it('reads only the secrets it was given, not what every object inherits', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: constructor }\n'), driver, { ...OPTS, secrets: { PASSWORD: 'x' } })
    expect(driver.calls).toEqual([])
    expect(result.failedBeforeRun).toBe(true)
  })

  it.each([['undefined', undefined], ['empty', '']])('refuses a secret given as %s before the first step', async (_, value) => {
    // A JS caller passing `process.env.PASSWORD` with the variable unset.
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: [0.5, 0.5]\n  - inputText: { secret: PASSWORD }\n'), driver,
      { ...OPTS, secrets: { PASSWORD: value as unknown as string } })
    expect(driver.calls).toEqual([])
    expect(result.failedBeforeRun).toBe(true)
  })

  it('keeps what the relay said about the session when typing a secret failed', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(new SessionEndedError('session s1 ended: the device was shut down', 'unknown'))
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: PASSWORD }\n'), driver, { ...OPTS, secrets: { PASSWORD: 'hunter2' } })
    expect(result.failureMessage).toBe('inputText(secret PASSWORD): typing the secret PASSWORD failed: session s1 ended: the device was shut down')
  })

  // #1398: the agent's prose stays out (an older agent's could quote the text), the uncertainty does not.
  it('says a secret it could not confirm may have landed, without the agent\'s words', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(new InputUnconfirmedError('type text was not confirmed: hunter2 — it may have reached the device'))
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: PASSWORD }\n'), driver, { ...OPTS, secrets: { PASSWORD: 'hunter2' } })
    expect(result.failureMessage).toBe('inputText(secret PASSWORD): typing the secret PASSWORD failed (not confirmed; it may still have landed)')
  })

  it('refuses it with no secrets at all, as run_flow runs', async () => {
    const driver = fakeDriver([[]])
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: TAPFLOW_TOKEN }\n'), driver, OPTS)
    expect(driver.calls).toEqual([])
    expect(result.failedBeforeRun).toBe(true)
  })
})

// #1404: the step's `replace` reaches the driver, so an agent that types from inside the app can select there too.
describe('inputText replace', () => {
  it('passes replace to the driver with the text', async () => {
    const driver = fakeDriver([[]])
    await runFlow(flowOf('steps:\n  - inputText: { text: "12", replace: true }\n  - inputText: "3"\n'), driver, OPTS)
    expect(vi.mocked(driver.inputText).mock.calls).toEqual([['12', true], ['3', false]])
  })
})

// F8: iOS types by pasting, and a field that refuses paste (an OTP field) gets nothing; the agent says so before sending
// the chord (`field-refused`), so typing the digits as keys cannot type them twice.
describe('a field that refuses pasted text', () => {
  const refused = () => new InputRefusedError('field-refused', new PlatformError('type text was refused by the device (field-refused): the focused field refuses pasted text'))

  it('types digits one key at a time, and passes', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(refused())
    const result = await runFlow(flowOf('steps:\n  - inputText: "0429"\n'), driver, OPTS)
    expect(result.status).toBe('passed')
    expect(driver.calls).toEqual([['pressKey', 'Digit0'], ['pressKey', 'Digit4'], ['pressKey', 'Digit2'], ['pressKey', 'Digit9']])
  })

  // Pre-PR E2E (iOS 26.5): keys after ⌘A appended, `991234` and `91234`, with the step passed.
  it('fails a replace at once, as the product\'s, without typing keys', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(refused())
    const result = await runFlow(flowOf('steps:\n  - inputText: { text: "12", replace: true }\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('cannot be replaced one key at a time')
    expect(driver.calls.filter(([op]) => op === 'pressKey').map(([, code]) => code)).toEqual(['KeyA'])
  })

  // A letter comes out as the device's input method makes it (#1134), so it is not typed as a key.
  it('fails at once, as the product\'s, when the text is not only digits', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(refused())
    const result = await runFlow(flowOf('steps:\n  - inputText: "ab12"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(result.failureKind).toBe('product')
    expect(result.failureMessage).toContain('only digits are typed one key at a time')
    expect(driver.calls.filter(([op]) => op === 'pressKey')).toEqual([])
  })

  it('leaves other refusals as they were: no keys', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(new InputRefusedError('unsupported', new PlatformError('not supported')))
    const result = await runFlow(flowOf('steps:\n  - inputText: "1234"\n'), driver, OPTS)
    expect(result.status).toBe('failed')
    expect(driver.calls.filter(([op]) => op === 'pressKey')).toEqual([])
  })

  it('types a secret\'s digits, and says why it failed without them', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(refused())
    const passed = await runFlow(flowOf('steps:\n  - inputText: { secret: PIN }\n'), driver, { ...OPTS, secrets: { PIN: '7391' } })
    expect(passed.status).toBe('passed')
    expect(driver.calls.map(([, code]) => code)).toEqual(['Digit7', 'Digit3', 'Digit9', 'Digit1'])

    const words = fakeDriver([[]])
    vi.mocked(words.inputText).mockRejectedValueOnce(refused())
    const failed = await runFlow(flowOf('steps:\n  - inputText: { secret: PIN }\n'), words, { ...OPTS, secrets: { PIN: 'hunter2' } })
    expect(failed.failureMessage).toBe('inputText(secret PIN): typing the secret PIN failed: the focused field refuses pasted text, and only digits are typed one key at a time')
  })

  // A session failure names its request, and the request is the key: one digit of the secret.
  it('keeps the key out of a secret\'s failure part way, and its class', async () => {
    const driver = fakeDriver([[]])
    vi.mocked(driver.inputText).mockRejectedValueOnce(refused())
    vi.mocked(driver.pressKey)
      .mockImplementationOnce(async () => {})
      .mockRejectedValueOnce(markEnvironmentFailure(new SessionEndedError('pressKey Digit3 failed: the relay ended session s1', 'unknown')))
    const result = await runFlow(flowOf('steps:\n  - inputText: { secret: PIN }\n'), driver, { ...OPTS, secrets: { PIN: '7391' } })
    // The session note stays (CodeRabbit on #1445); the key it named does not.
    expect(result.failureMessage).toBe('inputText(secret PIN): typing the secret PIN failed: the focused field refuses pasted text, and typing it one key at a time failed: a key press failed: the relay ended session s1')
    expect(result.failureMessage).not.toMatch(/Digit|7391|3/)
    expect(result.failureKind).toBe('environment')
  })
})
