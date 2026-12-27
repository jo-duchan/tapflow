import { describe, it, expect, vi } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import { runFlow, type FlowDriver } from '../engine.js'
import { parseFlow } from '../schema.js'
import { TransientQueryError } from '../errors.js'
import { Pace } from '../pace.js'
import { describeLoad, hostCpuOf } from '../stepLoad.js'

const shown: UIElement = { role: 'button', label: 'Save', frame: { x: 0, y: 0, width: 1, height: 0.1 }, enabled: true, rawRole: 'Button' }
const flow = (yaml: string) => parseFlow(yaml, 'f.yaml')

/** A device whose reads each take `readMs` on a clock that only sleeping and reading move. */
function device(readMs: number[], over: Partial<FlowDriver> = {}) {
  let now = 0
  let reads = 0
  const clock = { now: () => now, sleep: async (ms: number) => { now += ms } }
  const driver = {
    queryUITree: async () => { now += readMs[Math.min(reads++, readMs.length - 1)]!; return [shown] },
    tap: async () => {},
    screenshot: async () => new Uint8Array([1]),
    ...over,
  } as unknown as FlowDriver
  return { driver, clock, reads: () => reads }
}

describe('what a failed step says of the machine it ran on', () => {
  it('counts the failed step\'s reads alone, and tells the slowest', async () => {
    const d = device([50, 9_000, 4_000, 10], { hostCpu: async () => 96.4 })
    const r = await runFlow(flow('name: n\nsteps:\n  - assertVisible: Save\n  - assertVisible: { text: Gone, timeout: 12 }\n'), d.driver, { clock: d.clock })
    expect(r.steps[0]).not.toHaveProperty('load')
    expect(r.steps[1]!.load).toMatchObject({ slowestReadMs: 9_000, hostCpuPercent: 96.4 })
    expect(r.steps[1]!.load!.screenReads).toBe(d.reads() - 1)
  })

  it('counts a read that failed', async () => {
    const d = device([1], {})
    d.driver.queryUITree = async () => { await d.clock.sleep(6_000); throw new TransientQueryError('502') }
    const r = await runFlow(flow('name: n\nsteps:\n  - assertVisible: Save\n'), d.driver, { clock: d.clock })
    expect(r.steps[0]!.load).toMatchObject({ slowestReadMs: 6_000 })
    expect(r.steps[0]!.load).not.toHaveProperty('hostCpuPercent')
  })

  it('keeps the failure when the CPU cannot be had', async () => {
    const d = device([1], { hostCpu: async () => { throw new Error('not connected') } })
    const r = await runFlow(flow('name: n\nsteps:\n  - assertVisible: { text: Gone, timeout: 1 }\n'), d.driver, { clock: d.clock })
    expect(r).toMatchObject({ status: 'failed', failureKind: 'product' })
    expect(r.failureScreenshot).toBeDefined()
    expect(r.steps[0]!.load).not.toHaveProperty('hostCpuPercent')
  })

  it('asks once, while the screenshot is taken', async () => {
    // Each answers only once the other was asked, so one waited for before the other is asked never comes.
    let cpuAsked = () => {}
    let shotAsked = () => {}
    const cpu = new Promise<void>((r) => { cpuAsked = r })
    const shot = new Promise<void>((r) => { shotAsked = r })
    const hostCpu = vi.fn(async () => { cpuAsked(); await shot; return 40 })
    const d = device([1], { hostCpu, screenshot: async () => { shotAsked(); await cpu; return new Uint8Array([1]) } })
    const r = await runFlow(flow('name: n\nsteps:\n  - assertVisible: { text: Gone, timeout: 1 }\n'), d.driver, { clock: d.clock })
    expect(r.failureScreenshot).toBeDefined()
    expect(r.steps[0]!.load).toMatchObject({ hostCpuPercent: 40 })
    expect(hostCpu).toHaveBeenCalledTimes(1)
  })

  it('ends the flow when the CPU is never answered', async () => {
    vi.useFakeTimers()
    try {
      const d = device([1], { hostCpu: () => new Promise(() => {}) })
      const run = runFlow(flow('name: n\nsteps:\n  - assertVisible: { text: Gone, timeout: 1 }\n'), d.driver, { clock: d.clock })
      await vi.advanceTimersByTimeAsync(1_000)
      expect((await run).steps[0]!.load).not.toHaveProperty('hostCpuPercent')
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells the CPU alone for a step that read nothing', async () => {
    const d = device([1], { hostCpu: async () => 88, openUrl: async () => { throw new Error('refused') } })
    const r = await runFlow(flow('name: n\nsteps:\n  - openUrl: https://example.com\n'), d.driver, { clock: d.clock })
    expect(r.steps[0]!.load).toEqual({ screenReads: 0, hostCpuPercent: 88 })
  })

  it('says nothing on a flow that passed, and does not ask', async () => {
    let asked = 0
    const d = device([1], { hostCpu: async () => { asked++; return 50 } })
    const r = await runFlow(flow('name: n\nsteps:\n  - assertVisible: Save\n'), d.driver, { clock: d.clock })
    expect(r.steps[0]).not.toHaveProperty('load')
    expect(asked).toBe(0)
  })

  it('still times a read under way once a later one has ended', async () => {
    let now = 0
    const finish: ((t: UIElement[]) => void)[] = []
    const pace = new Pace(500, { now: () => now, sleep: async () => {} })
    const watched = pace.watch({ queryUITree: () => new Promise<UIElement[]>((r) => { finish.push(r) }) } as unknown as FlowDriver)
    pace.stepStarted()
    void watched.queryUITree()
    now = 3_000
    const second = watched.queryUITree()
    now = 3_010
    finish[1]!([])
    await second
    expect(pace.load).toEqual({ screenReads: 2, slowestReadMs: 3_010 })
  })

  it('tells of a read still under way, and leaves it out of the next step', async () => {
    let now = 0
    let finish = (_: UIElement[]) => {}
    const pace = new Pace(500, { now: () => now, sleep: async () => {} })
    const watched = pace.watch({ queryUITree: () => new Promise<UIElement[]>((r) => { finish = r }) } as unknown as FlowDriver)
    pace.stepStarted()
    const read = watched.queryUITree()
    now = 7_000
    expect(pace.load).toEqual({ screenReads: 1, slowestReadMs: 7_000 })
    pace.stepStarted()
    finish([])
    await read
    expect(pace.load).toEqual({ screenReads: 0 })
  })
})

describe('describeLoad', () => {
  it.each([
    [{ screenReads: 4, slowestReadMs: 3_420, hostCpuPercent: 95.6 }, 'host CPU 96% · screen read 4 times, slowest 3.4 s'],
    [{ screenReads: 1, slowestReadMs: 120 }, 'screen read once, in 120 ms'],
    [{ screenReads: 0, hostCpuPercent: 12 }, 'host CPU 12%'],
    [{ screenReads: 0 }, null],
  ])('%j', (load, line) => expect(describeLoad(load)).toBe(line))
})

describe('hostCpuOf', () => {
  const mac = (cpuPercent: number | undefined, ...ids: string[]) => ({
    ...(cpuPercent === undefined ? {} : { resources: { cpuPercent } }), devices: ids.map((sessionId) => ({ sessionId })),
  })
  it('takes the machine that has the session', () => expect(hostCpuOf([mac(10, 'a'), mac(90, 'b', 'c')], 'c')).toBe(90))
  it('takes an agent\'s first report, always 0, as none', () => expect(hostCpuOf([mac(0, 'a')], 'a')).toBeUndefined())
  it('knows nothing of a machine that never reported, or a session nobody lists', () => {
    expect(hostCpuOf([mac(undefined, 'a')], 'a')).toBeUndefined()
    expect(hostCpuOf([mac(50, 'a')], 'z')).toBeUndefined()
  })
})
