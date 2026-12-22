import { describe, it, expect, vi } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import type { ReachResult } from '@tapflowio/protocol'
import { runFlow, type FlowDriver } from '../engine.js'
import { Pace } from '../pace.js'
import { parseFlow } from '../schema.js'
import { TransientQueryError } from '../errors.js'
import type { FieldRead } from '../uiTreeRead.js'

// #1505 E: a condition is checked again after twice the last read that succeeded, between 100 ms and `pollIntervalMs`;
// a wait whose evidence is the time between two reads keeps the whole interval.

const flowOf = (yaml: string) => parseFlow(yaml, 'test.yaml')
const el = (over: Partial<UIElement>): UIElement => ({
  role: 'button', label: '', frame: { x: 0.25, y: 0.5, width: 0.5, height: 0.1 }, enabled: true, ...over,
})
const save = el({ label: 'Save' })

/** A clock that moves only when the engine sleeps or a read takes time, and records each sleep. */
function clockOf() {
  let now = 0
  const sleeps: number[] = []
  return { sleeps, clock: { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }, advance: (ms: number) => { now += ms } }
}

/** A device whose reads each take `readMs` on that clock; the `n`th read answers `reads[n]`, the last one repeating. */
function deviceOf(c: ReturnType<typeof clockOf>, readMs: number, reads: Array<UIElement[] | Error>): FlowDriver {
  let i = 0
  const nop = vi.fn(async () => {})
  return {
    queryUITree: vi.fn(async () => {
      c.advance(readMs)
      const r = reads[Math.min(i++, reads.length - 1)]!
      if (r instanceof Error) throw r
      return r
    }),
    tap: nop, swipe: nop, inputText: nop, pressKey: nop, openUrl: nop, launchApp: vi.fn(async () => undefined), clearState: nop,
    screenshot: vi.fn(async () => new Uint8Array()), pressButton: nop, longPress: nop, pinch: nop, setOrientation: nop, setPosture: nop,
  }
}

describe('Pace', () => {
  const at = (readMs: number | 'failed' | undefined, cap = 500) => {
    const c = clockOf()
    const pace = new Pace(cap, c.clock)
    if (readMs === undefined) return pace.gap
    const driver = pace.watch(deviceOf(c, readMs === 'failed' ? 5 : readMs, [readMs === 'failed' ? new TransientQueryError('502') : []]))
    return driver.queryUITree().then(() => pace.gap, () => pace.gap)
  }

  it('waits the whole interval before any read has been timed', () => {
    expect(at(undefined)).toBe(500)
  })

  it('waits twice the last read, never under 100 ms and never over the interval', async () => {
    expect(await at(60)).toBe(120)
    expect(await at(20)).toBe(100)
    expect(await at(300)).toBe(500)
  })

  // The 26 tests that pass `pollIntervalMs: 1` keep it: the interval is the most a check waits, not the least.
  it('never waits longer than an interval the caller set under the floor', async () => {
    expect(await at(60, 20)).toBe(20)
  })

  // A transient error can come back in milliseconds (a relay's 502 while the agent reconnects): timed by it, a check would
  // ask ten times a second.
  it('goes back to the interval after a read that failed', async () => {
    expect(await at('failed')).toBe(500)
  })

  it('passes every other member through to the device', async () => {
    const c = clockOf()
    const driver = deviceOf(c, 0, [[]])
    await new Pace(500, c.clock).watch(driver).tap(0.5, 0.5)
    expect(driver.tap).toHaveBeenCalledWith(0.5, 0.5)
  })
})

describe('a run checks conditions at the pace of its reads', () => {
  it('asks again for an element after twice a fast read, on the injected clock', async () => {
    const c = clockOf()
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "Save"\n'), deviceOf(c, 60, [[], [], [save]]), { clock: c.clock })
    expect(result.status).toBe('passed')
    // The first gap is the first read's: 2 × 60 ms.
    expect(c.sleeps).toEqual([120, 120])
  })

  it('waits the interval for a slow device, as before', async () => {
    const c = clockOf()
    const result = await runFlow(flowOf('steps:\n  - assertNotVisible: "Save"\n'), deviceOf(c, 400, [[save], [save], []]), { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([500, 500])
  })

  it('waits the interval after a read that failed, and the read\'s pace again after one that answered', async () => {
    const c = clockOf()
    const reads = [[], new TransientQueryError('502'), [], [save]]
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "Save"\n'), deviceOf(c, 60, reads), { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([120, 500, 120])
  })

  it('asks a touch\'s effect again at the pace of its reads', async () => {
    const c = clockOf()
    const saved = el({ role: 'text', label: 'Saved', frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 } })
    const flow = flowOf('steps:\n  - tapOn: "Save"\n    expect:\n      appear: [{ text: "Saved" }]\n')
    const result = await runFlow(flow, deviceOf(c, 60, [[save], [save], [save, saved]]), { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([120])
  })

  // The second reach is held against the first, and two points that agree prove the element held still only over the
  // time between them: 120 ms would read the end of a fling as still.
  it('keeps the whole interval between two reaches that must agree, and asks a covered element again at the read\'s pace', async () => {
    const c = clockOf()
    const answers: ReachResult[] = [
      { state: 'occluded', by: 'Banner' },
      { state: 'reachable', point: [0.6, 0.55], atCentre: false, frame: save.frame },
      { state: 'reachable', point: [0.6, 0.55], atCentre: false, frame: save.frame },
    ]
    let i = 0
    const driver: FlowDriver = { ...deviceOf(c, 60, [[save]]), reach: vi.fn(async () => [answers[Math.min(i++, answers.length - 1)]!]) }
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Save"\n'), driver, { clock: c.clock })
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'verified' })
    expect(c.sleeps).toEqual([120, 500])
  })

  // A field read can fail in milliseconds (a relay's 502): polling at the tree's pace after one would hammer the device.
  it('waits the whole interval after a field read that failed or answered that it failed, and the tree\'s pace after one that read', async () => {
    const c = clockOf()
    const reads: Array<FieldRead | Error> = [
      new TransientQueryError('502'), { field: null, reason: 'failed' },
      { field: { identifier: 'email', placeholder: 'Email', secure: false, value: 'a' } },
      { field: { identifier: 'email', placeholder: 'Email', secure: false, value: 'ab' } },
    ]
    let i = 0
    const driver: FlowDriver = {
      ...deviceOf(c, 60, [[save]]),
      readField: vi.fn(async () => { const r = reads[Math.min(i++, reads.length - 1)]!; if (r instanceof Error) throw r; return r }),
    }
    const result = await runFlow(flowOf('steps:\n  - assertVisible: "Save"\n  - assertField: "ab"\n'), driver, { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([500, 500, 120])
  })
})

// #1505: iOS drops a touch while a pushed screen slides in, and its tree already shows the final frames, so a touch on a
// screen that changed waits out `TRANSITION_MS` from the change.
describe('a touch waits out a screen that may still be sliding in', () => {
  const at = (label: string, y: number, role: UIElement['role'] = 'button') =>
    el({ role, label, frame: { x: 0.1, y, width: 0.8, height: 0.05 } })

  /** Reads take no time; each tap is stamped with the clock. Read `n` answers `reads[n]`, the last repeating. */
  function device(c: ReturnType<typeof clockOf>, reads: Array<UIElement[] | ((signal?: AbortSignal) => Promise<UIElement[]>)>) {
    const taps: Array<[number, number, number]> = []
    let i = 0
    const driver: FlowDriver = {
      ...deviceOf(c, 0, [[]]),
      queryUITree: vi.fn(async (signal?: AbortSignal) => {
        const r = reads[Math.min(i++, reads.length - 1)]!
        return typeof r === 'function' ? r(signal) : r
      }),
      tap: vi.fn(async (x: number, y: number) => { taps.push([c.clock.now(), x, y]) }),
    }
    return { driver, taps }
  }

  it('waits after a touch that brought a new screen, and touches the element as it is found again', async () => {
    const c = clockOf()
    const before = [at('Display Settings', 0.2)]
    const after = [at('Match System', 0.3, 'switch')]
    const { driver, taps } = device(c, [before, after, [at('Match System', 0.4, 'switch')]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: "Match System"\n'), driver, { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([600])
    // Found again after the wait: where the screen shows it now.
    expect(taps[1]).toEqual([600, 0.5, 0.425])
  })

  // An emulator read is as long as the sleep: the element is found again during the window, not after it.
  describe('finds the element again as the window ends, not after it', () => {
    const timedRead = (c: ReturnType<typeof clockOf>, ms: number, tree: UIElement[]) => async () => { c.advance(ms); return tree }
    const reached = (e: UIElement): ReachResult => ({ state: 'reachable', point: [e.frame.x + e.frame.width / 2, e.frame.y + e.frame.height / 2], atCentre: true, frame: e.frame })
    /** `device`, able to say where a touch lands: the `n`th reach answers `answers[n]` (a function of the element), the last repeating. */
    function reaching(c: ReturnType<typeof clockOf>, reads: Parameters<typeof device>[1], answers: Array<(e: UIElement) => ReachResult> = [reached]) {
      const d = device(c, reads)
      let i = 0
      const reach = vi.fn(async (els: UIElement[]) => els.map((e) => answers[Math.min(i++, answers.length - 1)]!(e)))
      return { ...d, driver: { ...d.driver, reach } as FlowDriver }
    }
    const flow = flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: "Match System"\n')
    const after = [at('Match System', 0.3, 'switch')]

    it('starts the read again a read\'s length before the window ends', async () => {
      const c = clockOf()
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after)])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.status).toBe('passed')
      // Tapped at 200; found at 400, window to 800: asleep 200, then the 200 ms read ends as the window does.
      expect(c.sleeps).toEqual([200])
      expect(taps[1]![0]).toBe(800)
    })

    it('sleeps out what is left when the read again is quicker than the last', async () => {
      const c = clockOf()
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 50, after)])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.status).toBe('passed')
      // The read again ends at 650: the touch still waits for 800, since iOS drops one inside the window.
      expect(c.sleeps).toEqual([200, 150])
      expect(taps[1]![0]).toBe(800)
    })

    // The selector's 0.4 s run from 400 to 800; the window adds the 200 and the 150 asleep, so the cover is asked about
    // again at 900 and the tap lands at 950, inside the wait the window gave back.
    it('gives the selector back what was slept after the read too', async () => {
      const c = clockOf()
      const covered = (): ReachResult => ({ state: 'occluded', by: 'Banner' })
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 50, after)], [reached, covered, reached])
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: { text: "Match System", timeout: 0.4 }\n'), driver, { clock: c.clock })
      expect(result.status).toBe('passed')
      expect(taps[1]![0]).toBe(950)
    })

    // The selector's 0.5 s run from 200 to 700, and the window gives 400 back first: a read inside it that misses still has
    // the poll after it (at 900, found at 1100), as it had when the read came after the window (CodeRabbit on #1532).
    it('keeps the polls a read inside the window that misses had after it', async () => {
      const c = clockOf()
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, []), timedRead(c, 200, after)])
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: { text: "Match System", timeout: 0.5 }\n'), driver, { clock: c.clock, pollIntervalMs: 100 })
      expect(result.status).toBe('passed')
      expect(taps[1]![0]).toBe(1100)
    })

    // A reach that ran the selector's wait out leaves the read after the window the floor `refresh` has, not 1 ms: the
    // read is cut off at its budget, and a 1 ms one never answers (CodeRabbit on #1532).
    it('gives the read after the window a floor when the reach spent the selector\'s wait', async () => {
      const c = clockOf()
      const sliding = [at('Match System', 0.35, 'switch')]
      const settled = async (signal?: AbortSignal) => {
        await new Promise((r) => setTimeout(r, 20))
        if (signal?.aborted) throw new TransientQueryError('cut off')
        return [at('Match System', 0.4, 'switch')]
      }
      const slowUnknown = (): ReachResult => { c.advance(5_000); return { state: 'unknown', reason: 'no answer in time' } }
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, sliding), settled], [reached, slowUnknown])
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: { text: "Match System", timeout: 0.5 }\n'), driver, { clock: c.clock })
      expect(result.steps[1]).toMatchObject({ status: 'passed', reach: 'unchecked' })
      expect(taps[1]!.slice(1)).toEqual([0.5, 0.425])
    })

    // Nothing asks where the touch lands, so the frame it goes to must be one read after the window (Android reports
    // frames in flight).
    it('reads after the window on a device that cannot say where a touch lands', async () => {
      const c = clockOf()
      const { driver, taps } = device(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, [at('Match System', 0.4, 'switch')])])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.status).toBe('passed')
      expect(c.sleeps).toEqual([400])
      expect(taps[1]).toEqual([1000, 0.5, 0.425])
    })

    it('reads after the window when the device cannot say where this touch lands', async () => {
      const c = clockOf()
      const unknown = (): ReachResult => ({ state: 'unknown', reason: 'covered by a view that takes no touches in the tree' })
      const sliding = [at('Match System', 0.35, 'switch')]
      const moved = [at('Match System', 0.4, 'switch')]
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, sliding), timedRead(c, 200, moved)], [reached, unknown])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.steps[1]).toMatchObject({ status: 'passed', reach: 'unchecked' })
      // The read in the window found it elsewhere than the first (0.3, then 0.35): read again after it, where it came to rest.
      expect(taps[1]).toEqual([1000, 0.5, 0.425])
    })

    it('reads after the window when the device never answered where this touch lands', async () => {
      const c = clockOf()
      const sliding = [at('Match System', 0.35, 'switch')]
      const moved = [at('Match System', 0.4, 'switch')]
      const d = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, sliding), timedRead(c, 200, moved)])
      let asked = 0
      const driver: FlowDriver = { ...d.driver, reach: vi.fn(async (els: UIElement[]) => { if (asked++ === 0) return els.map(reached); throw new TransientQueryError('502') }) }
      const result = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n  - tapOn: { text: "Match System", timeout: 1 }\n'), driver, { clock: c.clock })
      expect(result.steps[1]).toMatchObject({ status: 'passed', reach: 'unchecked' })
      expect(d.taps[1]!.slice(1)).toEqual([0.5, 0.425])
    })

    it('does not read after the window for an unchecked touch on an element in the same place at both reads', async () => {
      const c = clockOf()
      const unknown = (): ReachResult => ({ state: 'unknown', reason: 'covered by a view that takes no touches in the tree' })
      const { driver, taps } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after)], [reached, unknown])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.steps[1]).toMatchObject({ status: 'passed', reach: 'unchecked' })
      expect(driver.queryUITree).toHaveBeenCalledTimes(3)
      expect(taps[1]).toEqual([800, 0.5, 0.325])
    })

    it('does not read once more for an unchecked touch when a reach round already had it read after the window', async () => {
      const c = clockOf()
      const elsewhere = (e: UIElement): ReachResult => ({ state: 'reachable', point: [0.5, 0.45], atCentre: true, frame: { ...e.frame, y: 0.425 } })
      const unknown = (): ReachResult => ({ state: 'unknown', reason: 'covered by a view that takes no touches in the tree' })
      const { driver } = reaching(c, [timedRead(c, 200, [at('Display Settings', 0.2)]), timedRead(c, 200, after), timedRead(c, 200, [at('Match System', 0.35, 'switch')])], [reached, elsewhere, unknown])
      const result = await runFlow(flow, driver, { clock: c.clock })
      expect(result.steps[1]).toMatchObject({ status: 'passed', reach: 'unchecked' })
      // Display Settings, Match System, found again in the window, and after the reach that saw it elsewhere: four, not five.
      expect(driver.queryUITree).toHaveBeenCalledTimes(4)
    })
  })

  it('does not wait when the screen is the one the last action left', async () => {
    const c = clockOf()
    const screen = [at('Bold', 0.2), at('Italic', 0.3)]
    const { driver } = device(c, [screen])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Bold"\n  - tapOn: "Italic"\n'), driver, { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([])
  })

  // A wizard's "Next" stays where it was while the page behind it is pushed: judged by the element alone, it would be
  // touched at once and dropped. The screen as a whole changed, labels included.
  it('waits when only what the screen says changed, and an assert in between does not count as the action', async () => {
    const c = clockOf()
    const page = (title: string) => [at(title, 0.1, 'text'), at('Next', 0.9)]
    const { driver } = device(c, [page('One'), page('Two')])
    const flow = flowOf('steps:\n  - tapOn: "Next"\n  - assertVisible: "Two"\n  - tapOn: "Next"\n')
    const result = await runFlow(flow, driver, { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([600])
  })

  // A push that starts after the action (a sign-in's answer): the window runs from when a read first saw things move.
  it('waits out a change seen after the action, not only the action', async () => {
    const c = clockOf()
    const still = [at('Log in', 0.2), at('Profile', 0.5)]
    const moved = [at('Log in', 0.2), at('Profile', 0.6), at('Welcome', 0.1, 'text')]
    const { driver } = device(c, [still, still, still, moved])
    const flow = flowOf('steps:\n  - tapOn: "Log in"\n  - assertVisible: "Welcome"\n  - tapOn: "Profile"\n')
    const result = await runFlow(flow, driver, { pollIntervalMs: 100, clock: c.clock })
    expect(result.status).toBe('passed')
    // Two re-checks 100 ms apart, then the window from the read before the one that saw the change (at 100 ms).
    expect(c.sleeps).toEqual([100, 100, 500])
  })

  // #1524: an MCP `tap` is a run of its own on every call. Split over two runs, the touch waits as it does in one.
  describe('across runs, from the last action an earlier run left', () => {
    it('waits after a touch an earlier run made that brought a new screen', async () => {
      const c = clockOf()
      const { driver } = device(c, [[at('Display Settings', 0.2)], [at('Match System', 0.3, 'switch')]])
      const first = await runFlow(flowOf('steps:\n  - tapOn: "Display Settings"\n'), driver, { clock: c.clock })
      expect(first.lastAction).toMatchObject({ at: 0, screen: [{ label: 'Display Settings' }] })
      const second = await runFlow(flowOf('steps:\n  - tapOn: "Match System"\n'), driver, { clock: c.clock, lastAction: first.lastAction! })
      expect(second.status).toBe('passed')
      expect(c.sleeps).toEqual([600])
    })

    it('does not wait when the screen is the one the earlier run\'s action left', async () => {
      const c = clockOf()
      const { driver } = device(c, [[at('Bold', 0.2), at('Italic', 0.3)]])
      const first = await runFlow(flowOf('steps:\n  - tapOn: "Bold"\n'), driver, { clock: c.clock })
      await runFlow(flowOf('steps:\n  - tapOn: "Italic"\n'), driver, { clock: c.clock, lastAction: first.lastAction! })
      expect(c.sleeps).toEqual([])
    })

    it('waits out what is left of the window after an input whose screen before it is unknown', async () => {
      const c = clockOf()
      const { driver } = device(c, [[at('Italic', 0.3)]])
      c.advance(200)
      await runFlow(flowOf('steps:\n  - tapOn: "Italic"\n'), driver, { clock: c.clock, lastAction: { at: 0 } })
      expect(c.sleeps).toEqual([400])
    })

    it('does not wait for an action long past', async () => {
      const c = clockOf()
      const { driver } = device(c, [[at('Italic', 0.3)]])
      c.advance(5_000)
      await runFlow(flowOf('steps:\n  - tapOn: "Italic"\n'), driver, { clock: c.clock, lastAction: { at: 0 } })
      expect(c.sleeps).toEqual([])
    })

    // A sign-in's answer pushes the next screen after the run that waited for it ended: the move it saw is carried too.
    it('waits out a change an earlier run saw after its action', async () => {
      const c = clockOf()
      const still = [at('Log in', 0.2), at('Profile', 0.5)]
      const moved = [at('Log in', 0.2), at('Profile', 0.6), at('Welcome', 0.1, 'text')]
      const { driver } = device(c, [still, still, still, moved])
      const first = await runFlow(flowOf('steps:\n  - tapOn: "Log in"\n  - assertVisible: "Welcome"\n'), driver, { pollIntervalMs: 100, clock: c.clock })
      expect(first.lastAction).toMatchObject({ at: 0, movedAt: 100 })
      await runFlow(flowOf('steps:\n  - tapOn: "Profile"\n'), driver, { pollIntervalMs: 100, clock: c.clock, lastAction: first.lastAction! })
      expect(c.sleeps).toEqual([100, 100, 500])
    })
  })

  // A back press reads nothing, so the last tree is the list read before the push it undoes: held against that, the
  // list sliding back in would look unchanged and be touched mid-pop.
  it('waits after a step that read nothing, whose screen before it is unknown', async () => {
    const c = clockOf()
    const list = [at('Item', 0.2), at('Other', 0.3)]
    const { driver } = device(c, [list])
    const flow = flowOf('steps:\n  - tapOn: "Item"\n  - pressButton: back\n  - tapOn: "Other"\n')
    const result = await runFlow(flow, driver, { clock: c.clock, platform: 'android' })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([600])
  })

  // `at` keeps its own deadline across rounds: the window comes off it as off the selector's, or a cover on the first
  // round would end the step before a second.
  it('moves `at`\'s wait back by the window', async () => {
    const c = clockOf()
    const row = el({ role: 'cell', label: 'Row', frame: { x: 0.1, y: 0.5, width: 0.8, height: 0.05 } })
    const toggle = el({ role: 'switch', frame: { x: 0.8, y: 0.505, width: 0.08, height: 0.04 } })
    const banner = el({ role: 'button', label: 'Banner', frame: { x: 0.7, y: 0.52, width: 0.3, height: 0.02 } })
    const { driver } = device(c, [[at('Next', 0.9)], [row, toggle, banner], [row, toggle, banner], [row, toggle]])
    const flow = flowOf('steps:\n  - tapOn: "Next"\n  - tapOn: { text: "Row", at: { role: switch }, timeout: 0.5 }\n')
    const result = await runFlow(flow, driver, { clock: c.clock })
    expect(result.status).toBe('passed')
  })

  it('does not wait in a run with no action before the touch', async () => {
    const c = clockOf()
    const { driver } = device(c, [[save]])
    const result = await runFlow(flowOf('steps:\n  - tapOn: "Save"\n'), driver, { clock: c.clock })
    expect(result.status).toBe('passed')
    expect(c.sleeps).toEqual([])
  })

  // The window is not the selector's to spend: a short timeout would leave the read after it a millisecond.
  it('moves the selector\'s wait back by the window', async () => {
    const c = clockOf()
    // A read that takes 5 ms of real time and fails as transient once its signal has run out, as a cut read does.
    const slow = (tree: UIElement[]) => async (signal?: AbortSignal) => {
      await new Promise((r) => setTimeout(r, 5))
      if (signal?.aborted) throw new TransientQueryError('cut at the deadline')
      return tree
    }
    const { driver } = device(c, [[at('Next', 0.9)], slow([at('OK', 0.5)])])
    const flow = flowOf('steps:\n  - tapOn: "Next"\n  - tapOn: { text: "OK", timeout: 0.3 }\n')
    const result = await runFlow(flow, driver, { clock: c.clock })
    expect(result.status).toBe('passed')
  })
})
