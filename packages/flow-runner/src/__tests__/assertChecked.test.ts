import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { UIElement } from '@tapflowio/agent-core'
import { runFlow, type EngineOptions, type FlowDriver } from '../engine.js'
import { TransientQueryError } from '../errors.js'
import { TRANSITION_MS, type LastAction } from '../pace.js'
import { parseFlow } from '../schema.js'
import { flowToYaml } from '../capture/yaml.js'

const el = (over: Partial<UIElement>): UIElement => ({ role: 'switch', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 }, enabled: true, ...over })
const ROW = { x: 0.04, y: 0.3, width: 0.92, height: 0.06 }
const wifi = (on: boolean | undefined): UIElement[] => [el({ identifier: 'wifi', label: 'Wi-Fi', ...(on === undefined ? {} : { checked: on }) })]

/** Runs `step` on a device whose screen is a function of the time, on a clock that only the run moves. */
async function check(step: string, screen: (now: number) => UIElement[] | Error, options: EngineOptions = {}) {
  let now = 0
  const taps: number[] = []
  const driver = {
    queryUITree: async () => {
      const s = screen(now)
      now += 5
      if (s instanceof Error) throw s
      return s
    },
    tap: async () => { taps.push(now) },
    screenshot: async () => Buffer.from('PNG'),
  } as unknown as FlowDriver
  const flow = parseFlow(`steps:\n${step.split('\n').map((s) => `  - ${s}`).join('\n')}\n`, 't.yaml')
  const result = await runFlow(flow, driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, defaultTimeoutMs: 2000, ...options })
  return { status: result.status, message: result.failureMessage ?? '', kind: result.failureKind, name: result.steps.at(-1)!.name, taps, at: now }
}

const OFF = 'assertVisible: { id: wifi, checked: false }'
const ON = 'assertVisible: { id: wifi, checked: true }'

describe('assertVisible with checked — the flow file', () => {
  it('takes any selector, and is written back as it was read', () => {
    const yaml = 'steps:\n  - assertVisible: { text: Wi-Fi, checked: true }\n  - assertVisible: { id: wifi, timeout: 3, checked: false }\n  - assertVisible: { role: switch, index: 1, checked: false }\n'
    const { steps } = parseFlow(yaml, 't.yaml')
    expect(steps).toEqual([
      { type: 'assertVisible', selector: { text: 'Wi-Fi' }, checked: true },
      { type: 'assertVisible', selector: { id: 'wifi', timeoutMs: 3000 }, checked: false },
      { type: 'assertVisible', selector: { role: 'switch', index: 1 }, checked: false },
    ])
    expect(parseFlow(flowToYaml({ name: 'f', steps }), 't.yaml').steps).toEqual(steps)
  })

  it.each([
    ['a state that is not one', 'assertVisible: { id: wifi, checked: "on" }', /"checked" must be true or false/],
    ['a state of nothing', 'assertVisible: { checked: true }', /selector needs/],
    ['assertNotVisible', 'assertNotVisible: { id: wifi, checked: true }', /use assertVisible with checked: false/],
    ['a tap', 'tapOn: { id: wifi, checked: true }', /unknown selector keys: checked/],
    ['a scroll', 'scroll: { until: { id: wifi, checked: true } }', /unknown selector keys: checked/],
  ])('refuses %s', (_, step, message) => {
    expect(() => parseFlow(`steps:\n  - ${step}\n`, 't.yaml')).toThrow(message)
  })

  it('is in the JSON schema for assertVisible alone', () => {
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'schema', 'tapflow-flow.schema.json'), 'utf8')) as {
      definitions: { selectorChecked: { oneOf: Array<{ properties: Record<string, unknown> }> }; step: { oneOf: Array<{ properties?: Record<string, { $ref?: string; oneOf?: Array<{ $ref: string }> }> }> } }
    }
    const props = schema.definitions.step.oneOf.find((s) => s.properties?.tapOn)!.properties!
    expect(props.assertVisible!.oneOf!.map((o) => o.$ref)).toEqual(['#/definitions/selector', '#/definitions/selectorChecked'])
    expect(props.assertNotVisible!.$ref).toBe('#/definitions/selector')
    expect(schema.definitions.selectorChecked.oneOf.every((o) => 'checked' in o.properties)).toBe(true)
  })
})

describe('assertVisible with checked — the state', () => {
  it.each([[OFF, false], [ON, true]])('%s passes on it, fails on the other, and presses nothing', async (step, on) => {
    const met = await check(step, () => wifi(on))
    expect(met).toMatchObject({ status: 'passed', taps: [], name: `assertVisible(id="wifi", ${on ? 'on' : 'off'})` })
    const not = await check(step, () => wifi(!on))
    expect(not).toMatchObject({ status: 'failed', kind: 'product', taps: [] })
    expect(not.message).toContain(on ? 'is off, and did not turn on within 2s' : 'is on, and did not turn off within 2s')
  })

  it('waits for a state that comes late', async () => {
    expect((await check(ON, (now) => wifi(now > 1200))).status).toBe('passed')
  })

  it.each([
    ['text', el({ role: 'text', identifier: 'wifi', label: 'Wi-Fi' })],
    ['a switch of an agent that does not report off', wifi(undefined)[0]!],
  ])('never takes no state for off: %s', async (_, e) => {
    const r = await check(OFF, () => [e])
    expect(r.status).toBe('failed')
    expect(r.message).toContain('does not say whether it is on or off, so it cannot be checked')
  })

  it('reads the switch in a SwiftUI Toggle\'s row, whose name the row and its text both carry', async () => {
    const screen = [el({ label: 'Wi-Fi', frame: ROW, checked: false }), el({ checked: false }), el({ role: 'text', label: 'Wi-Fi', frame: { x: 0.05, y: 0.31, width: 0.2, height: 0.03 } })]
    expect((await check('assertVisible: { text: Wi-Fi, checked: false }', () => screen)).status).toBe('passed')
  })

  it('reads an Android switch by its row\'s title', async () => {
    const screen = [el({ role: 'text', label: 'Bold text', frame: ROW }), el({ rowLabel: 'Bold text', checked: true })]
    expect((await check('assertVisible: { text: Bold text, checked: true }', () => screen)).status).toBe('passed')
  })

  it('leaves an assertVisible with no checked as it was: any match passes, at once', async () => {
    const r = await check('assertVisible: Wi-Fi', () => [...wifi(undefined), el({ role: 'text', label: 'Wi-Fi' })], { lastAction: { at: 0, screen: [] } })
    expect(r).toMatchObject({ status: 'passed', at: 5 })
  })
})

describe('assertVisible with checked — what it waits out', () => {
  it('a default drawn before the stored value: the page opens off and is on 400 ms later', async () => {
    let opened = 0
    const screen = (now: number) => {
      if (!opened) { opened = now; return [el({ role: 'button', label: 'Settings' })] }
      return wifi(now - opened > 400)
    }
    const r = await check(`tapOn: Settings\n${OFF}`, screen)
    expect(r.status).toBe('failed')
    expect(r.message).toContain('is on, and did not turn off')
  })

  it('a default in the first read of the page, when that read alone outlasts the window', async () => {
    let tappedAt: number | undefined
    let now = 0
    // Sampled as the read ends: the page came up 100 ms before that, and its stored value is in 300 ms after it did.
    const driver = {
      queryUITree: async () => {
        now += tappedAt === undefined ? 5 : 900
        if (tappedAt === undefined || now < tappedAt + 800) return [el({ role: 'button', label: 'Settings' })]
        return wifi(now >= tappedAt + 1100)
      },
      tap: async () => { tappedAt = now },
      screenshot: async () => Buffer.from('PNG'),
    } as unknown as FlowDriver
    const r = await runFlow(parseFlow(`steps:\n  - tapOn: Settings\n  - ${OFF}\n`, 't.yaml'), driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, defaultTimeoutMs: 2000 })
    expect(r.status).toBe('failed')
    expect(r.failureMessage).toContain('is on, and did not turn off')
  })

  // `opens` ms after the tap the page is up with the switch drawn off; it is on 400 ms after that.
  const opening = async (steps: string, opens: number, readMs: number, options: EngineOptions = {}, tapped?: number) => {
    let now = 0
    let tappedAt = tapped
    const driver = {
      queryUITree: async () => {
        now += readMs
        if (tappedAt === undefined || now < tappedAt + opens) return [el({ role: 'button', label: 'Settings' })]
        return [...wifi(now >= tappedAt + opens + 400), el({ role: 'text', label: 'Page', frame: ROW })]
      },
      tap: async () => { tappedAt = now },
      screenshot: async () => Buffer.from('PNG'),
    } as unknown as FlowDriver
    return runFlow(parseFlow(`steps:\n${steps}`, 't.yaml'), driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, defaultTimeoutMs: 4000, ...options })
  }

  it('a default when the step before was the one that saw the page come up', async () => {
    const passed: string[] = []
    for (const readMs of [50, 150, 340, 700]) for (let opens = 0; opens <= 2000; opens += 50) {
      const r = await opening(`  - tapOn: Settings\n  - assertVisible: Page\n  - ${OFF}\n`, opens, readMs)
      if (r.status === 'passed') passed.push(`${readMs} ms reads, up after ${opens} ms`)
    }
    expect(passed).toEqual([])
  })

  it.each([['whose screen is known', { at: 0, screen: [el({ role: 'button', label: 'Settings' })] }], ['whose screen is not', { at: 0 }]])('a default in a slow first read after an earlier run\'s action, %s', async (_, lastAction) => {
    expect((await opening(`  - ${OFF}\n`, 800, 900, { lastAction }, 0)).status).toBe('failed')
  })

  // A run on its own clock, `start` ms after the tap an earlier run made; the screen is sampled as each read ends.
  const later = async (start: number, readMs: number, opens: number, loads: number, lastAction: LastAction, failFirst = false) => {
    let now = start
    let reads = 0
    const driver = {
      queryUITree: async () => {
        now += readMs
        if (failFirst && reads++ === 0) throw new TransientQueryError('agent away')
        return now < opens ? [el({ role: 'button', label: 'Settings' })] : wifi(now >= loads)
      },
      screenshot: async () => Buffer.from('PNG'),
    } as unknown as FlowDriver
    const r = await runFlow(parseFlow(`steps:\n  - ${OFF}\n`, 't.yaml'), driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, defaultTimeoutMs: 4000, lastAction })
    return { status: r.status, took: now - start }
  }
  const TAPPED: LastAction = { at: 0, screen: [el({ role: 'button', label: 'Settings' })] }

  it('a default in a slow first read begun after the window of an earlier run\'s action', async () => {
    expect((await later(650, 900, 1450, 1750, TAPPED)).status).toBe('failed')
  })

  it('a default on a page an earlier run saw come up just before it ended', async () => {
    expect((await later(910, 5, 900, 1200, { ...TAPPED, movedAt: 100 })).status).toBe('failed')
  })

  it('a default in the first read that came back, after one that failed slowly', async () => {
    expect((await later(10, 700, 1850, 2300, TAPPED, true)).status).toBe('failed')
  })

  it('waits one window on a page long open that no read of this run saw before, and none on the screen the action left', async () => {
    const r = await later(60_000, 150, 500, Infinity, TAPPED)
    expect(r.status).toBe('passed')
    expect(r.took).toBeGreaterThanOrEqual(TRANSITION_MS)
    expect(r.took).toBeLessThanOrEqual(TRANSITION_MS + 2 * 150)
    expect(await later(60_000, 150, 500, Infinity, { at: 0, screen: wifi(false) })).toEqual({ status: 'passed', took: 150 })
  })

  it('believes one that was so all along once the window after the last action is over', async () => {
    const r = await check(OFF, () => wifi(false), { lastAction: { at: 0, screen: [] } })
    expect(r.status).toBe('passed')
    expect(r.at).toBeGreaterThanOrEqual(TRANSITION_MS)
    expect(r.at).toBeLessThan(TRANSITION_MS + 100)
  })

  it('believes one that holds still on a screen that never does', async () => {
    const r = await check(OFF, (now) => [...wifi(false), el({ role: 'image', label: 'carousel', frame: { x: (now % 900) / 1000, y: 0.6, width: 0.1, height: 0.1 } })], { lastAction: { at: 0, screen: [] } })
    expect(r.status).toBe('passed')
  })

  it('two of the name while one page slides over the other, and fails on two that stay', async () => {
    const two = [...wifi(true), el({ identifier: 'wifi', label: 'Wi-Fi', checked: true, frame: { x: 0.8, y: 0.6, width: 0.12, height: 0.04 } })]
    expect((await check(ON, (now) => (now < 300 ? two : wifi(true)))).status).toBe('passed')
    const r = await check(ON, () => two)
    expect(r).toMatchObject({ status: 'failed', kind: 'product' })
    expect(r.message).toContain('2 elements match id="wifi"')
    expect(r.message).toContain('(candidates: switch "Wi-Fi" id=wifi | switch "Wi-Fi" id=wifi)')
  })

  it('names several switches that have only their rows\' titles by those', async () => {
    const row = (y: number): UIElement => el({ rowLabel: 'Wi-Fi', checked: true, frame: { x: 0.8, y, width: 0.12, height: 0.04 } })
    expect((await check('assertVisible: { role: switch, checked: true }', () => [row(0.3), row(0.6)])).message).toContain('(candidates: switch "Wi-Fi" | switch "Wi-Fi")')
  })

  it('names the last thing in the way, not the first', async () => {
    const r = await check(OFF, (now) => (now < 300 ? [] : wifi(true)))
    expect(r.message).toContain('is on, and did not turn off')
    expect((await check(OFF, () => [])).message).toContain('no element matched id="wifi" within 2s')
  })

  it('is the environment\'s failure when no screen could be read', async () => {
    expect(await check(OFF, () => new TransientQueryError('agent away'))).toMatchObject({ status: 'failed', kind: 'environment' })
  })

  it('reads again when the read that would confirm a late state fails, and blames the environment when none comes back', async () => {
    const late = (down: (now: number) => boolean) => (now: number) => (down(now) ? new TransientQueryError('502') : now > 1900 ? wifi(true) : [])
    let blips = 0
    const once = await check(ON, late((now) => now > 2000 && blips++ === 0))
    expect(blips).toBeGreaterThan(0)
    expect(once.status).toBe('passed')
    const gone = await check(ON, late((now) => now > 2000))
    expect(gone).toMatchObject({ status: 'failed', kind: 'environment' })
    expect(gone.message).toContain('was on, but the screen could not be read again')
    expect(gone.at).toBeLessThan(6000)
  })

  it('does not count the time another row\'s switch held in the same place', async () => {
    const row = (rowLabel: string, on: boolean) => el({ identifier: 'android:id/switch_widget', rowLabel, checked: on })
    // Bluetooth's page, then Wi-Fi's: drawn on, and off once its stored value is in.
    const screen = (now: number) => [
      now < 1100 ? row('Bluetooth', true) : row('Wi-Fi', now < 1500),
      el({ role: 'image', label: 'carousel', frame: { x: (now % 900) / 1000, y: 0.6, width: 0.1, height: 0.1 } }),
    ]
    expect((await check('assertVisible: { role: switch, index: 0, checked: true }', screen, { lastAction: { at: 0, screen: [] } })).status).toBe('failed')
  })

  it('leaves the last action as it was, as any check does', async () => {
    const flow = parseFlow(`steps:\n  - ${OFF}\n`, 't.yaml')
    let now = 0
    const driver = { queryUITree: async () => wifi(false), screenshot: async () => Buffer.from('') } as unknown as FlowDriver
    const result = await runFlow(flow, driver, { clock: { now: () => now, sleep: async (ms) => { now += ms } }, lastAction: { at: 0, screen: [] } })
    expect(result.lastAction).toMatchObject({ at: 0, screen: [] })
  })
})
