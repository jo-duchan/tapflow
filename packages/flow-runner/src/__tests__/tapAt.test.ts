import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import type { UIElement } from '@tapflowio/agent-core'
import type { ReachResult } from '@tapflowio/protocol'
import { runFlow, type FlowDriver } from '../engine.js'
import { TransientQueryError } from '../errors.js'
import { parseFlow } from '../schema.js'
import { flowToYaml } from '../capture/yaml.js'

// `at` (A-3 of #1095's replay plan): where inside an element a touch goes, when its centre is not what takes the touch —
// a SwiftUI Toggle's row is a named switch whose centre does nothing, with the switch that acts unnamed at its end.

const el = (over: Partial<UIElement>): UIElement => ({ role: 'other', label: '', frame: { x: 0, y: 0, width: 0, height: 0 }, enabled: true, ...over })
const flowOf = (yaml: string) => parseFlow(yaml, 'test.yaml')
const OPTS = { pollIntervalMs: 1, defaultTimeoutMs: 20 }

const row = el({ role: 'switch', label: 'Airplane Mode', frame: { x: 0.04, y: 0.3, width: 0.92, height: 0.06 } })
const knob = el({ role: 'switch', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } })

function driverOf(tree: UIElement[], reach?: ReachResult): FlowDriver & { taps: Array<[number, number]>; presses: Array<[number, number, number]> } {
  const taps: Array<[number, number]> = []
  const presses: Array<[number, number, number]> = []
  const d = {
    taps, presses,
    queryUITree: vi.fn(async () => tree),
    tap: vi.fn(async (x: number, y: number) => { taps.push([x, y]) }),
    longPress: vi.fn(async (x: number, y: number, ms: number) => { presses.push([x, y, ms]) }),
    swipe: vi.fn(), inputText: vi.fn(), pressKey: vi.fn(), openUrl: vi.fn(), launchApp: vi.fn(), clearState: vi.fn(),
    screenshot: vi.fn(async () => Buffer.from('PNG')), pressButton: vi.fn(), pinch: vi.fn(), setOrientation: vi.fn(), setPosture: vi.fn(),
  } as unknown as FlowDriver & { taps: Array<[number, number]>; presses: Array<[number, number, number]> }
  if (reach) d.reach = vi.fn(async () => [reach])
  return d
}

describe('tapOn with at — the flow file', () => {
  it('reads { role } and [x, y] beside the selector, leaving the selector as it was', () => {
    const flow = flowOf('steps:\n  - tapOn: { label: Airplane Mode, role: switch, at: { role: switch } }\n  - tapOn: { text: Map, at: [0.3, 0.7] }\n')
    expect(flow.steps).toEqual([
      { type: 'tapOn', selector: { label: 'Airplane Mode', role: 'switch' }, inElement: { role: 'switch' } },
      { type: 'tapOn', selector: { text: 'Map' }, inElement: { fraction: [0.3, 0.7] } },
    ])
  })

  it('reads at beside on in a long press, and refuses it on a bare one or beside a point', () => {
    expect(flowOf('steps:\n  - longPressOn: { on: Row, at: { role: button }, durationMs: 800 }\n').steps[0])
      .toEqual({ type: 'longPressOn', selector: { text: 'Row' }, durationMs: 800, inElement: { role: 'button' } })
    expect(() => flowOf('steps:\n  - longPressOn: { label: Row, at: [0.5, 0.5] }\n')).toThrow(/put the selector under "on"/)
    expect(() => flowOf('steps:\n  - longPressOn: { on: [0.5, 0.5], at: [0.5, 0.5] }\n')).toThrow(/"on" is a point/)
  })

  it.each([
    ['no selector', 'tapOn: { at: [0.5, 0.5] }', /selector needs/],
    ['a fraction out of range', 'tapOn: { label: Row, at: [1.2, 0.5] }', /"at" must be \[x, y\]/],
    ['an empty role', 'tapOn: { label: Row, at: { role: "" } }', /"at.role" must be a non-empty string/],
    ['another key', 'tapOn: { label: Row, at: { role: switch, index: 1 } }', /unknown "at" keys: index/],
    ['a string', 'tapOn: { label: Row, at: switch }', /"at" must be \[x, y\].*or \{ role \}/],
  ])('refuses %s', (_, step, message) => {
    expect(() => flowOf(`steps:\n  - ${step}\n`)).toThrow(message)
  })

  it('is written back as it was read, a bare string selector included', () => {
    const flow = flowOf('steps:\n  - tapOn: { text: Map, at: [0.3, 0.7] }\n  - tapOn: { label: Wi-Fi, at: { role: switch } }\n  - longPressOn: { on: Row, at: { role: button }, durationMs: 800 }\n')
    const yaml = flowToYaml({ name: 'f', steps: flow.steps })
    expect(flowOf(yaml).steps).toEqual(flow.steps)
  })

  it('is in the JSON schema for tapOn and longPressOn, and nowhere a plain selector is read', () => {
    const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'schema', 'tapflow-flow.schema.json'), 'utf8'))
    const steps = schema.definitions.step.oneOf as Array<{ properties?: Record<string, { oneOf?: Array<{ $ref?: string }>; properties?: Record<string, unknown> }> }>
    const tapOn = steps.find((s) => s.properties?.tapOn)!.properties!.tapOn!
    expect(tapOn.oneOf!.map((o) => o.$ref)).toContain('#/definitions/selectorAt')
    const longPress = steps.find((s) => s.properties?.longPressOn)!.properties!.longPressOn!
    expect(JSON.stringify(longPress)).toContain('#/definitions/inElement')
    // The parser refuses `at` beside a point, so the schema's point branch has no `at`.
    const branches = (longPress as { oneOf: Array<{ properties?: { on?: { $ref?: string }; at?: unknown } }> }).oneOf
    expect(branches.find((b) => b.properties?.on?.$ref === '#/definitions/point')!.properties!.at).toBeUndefined()
    expect(branches.find((b) => b.properties?.on?.$ref === '#/definitions/selector')!.properties!.at).toBeDefined()
    expect(JSON.stringify(schema.definitions.selector)).not.toContain('"at"')
  })
})

describe('tapOn with at — the run', () => {
  it('taps the centre of the one element of that role inside the element', async () => {
    const driver = driverOf([row, knob], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, role: switch, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.86, 0.33]])
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'verified', name: 'tapOn(label="Airplane Mode", role=switch, at its switch)' })
  })

  // CodeRabbit on #1517: a refresh read that fails leaves the element as an older read had it. The point is placed by
  // the element where a read that succeeded shows it, never by the old frame in a newer read.
  it('finds the element again when the read that would place the point failed, and touches where it is now', async () => {
    const cell = (x: number) => el({ role: 'cell', label: 'Map', frame: { x, y: 0.4, width: 0.3, height: 0.1 } })
    const cart = el({ role: 'text', label: 'Cart 2', frame: { x: 0, y: 0.05, width: 0.3, height: 0.05 } })
    const driver = driverOf([cell(0.04), cart])
    let reads = 0
    driver.queryUITree = vi.fn(async () => {
      reads++
      if (reads === 1) return [cell(0.04), cart]
      if (reads === 2) throw new TransientQueryError('busy')
      return [cell(0.6), cart]
    })
    let asks = 0
    driver.reach = vi.fn(async (els: UIElement[]) => {
      if (asks++ === 0) throw new TransientQueryError('reach query failed: 502')
      const f = els[0]!.frame
      return [{ state: 'reachable', point: [f.x + f.width / 2, 0.45], atCentre: true, frame: f } satisfies ReachResult]
    })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Map, at: [0.9, 0.5] }\n    expect:\n      appear: [{ text: Cart 3, role: text, ignoreNumbers: true }]\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 300 })
    expect(driver.taps).toEqual([[0.87, 0.45]])
  })

  // CodeRabbit on #1517: capture and replay must agree on what a duplicate of the element is, or capture writes the
  // role form for a tree replay then finds two in.
  it('leaves out a copy of the element that is the same box to a thousandth, as capture does', async () => {
    const copy = el({ role: 'switch', frame: { x: 0.0392, y: 0.3, width: 0.9216, height: 0.06 } })
    const driver = driverOf([row, copy, knob], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(result.steps[0]).toMatchObject({ status: 'passed' })
    expect(driver.taps).toEqual([[0.86, 0.33]])
  })

  // Measured on iOS 26.5 (SwiftUI sample, 402 × 874 pt): the switch runs 2 pt past its row's right edge.
  it('finds the switch of a real Toggle, which overhangs its row', async () => {
    const r = el({ role: 'switch', label: 'Notifications', identifier: 'form.notify', frame: { x: 20 / 402, y: 208 / 874, width: 362 / 402, height: 28 / 874 } })
    const caption = el({ role: 'text', label: 'Notifications', frame: { x: 20 / 402, y: 211.8 / 874, width: 96 / 402, height: 20.3 / 874 } })
    const k = el({ role: 'switch', frame: { x: 321 / 402, y: 208 / 874, width: 63 / 402, height: 28 / 874 } })
    const driver = driverOf([r, caption, k], { state: 'reachable', point: [0.5, 0.254], atCentre: true, frame: r.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Notifications, role: switch, at: { role: switch } }\n'), driver, OPTS)
    expect(result.steps[0]).toMatchObject({ status: 'passed' })
    expect(driver.taps).toEqual([[0.8769, 0.254]])
    // Named, it is still the target, not something over the row.
    const named = { ...k, label: 'Notifications switch' }
    const again = driverOf([r, caption, named], { state: 'reachable', point: [0.5, 0.254], atCentre: true, frame: r.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Notifications, role: switch, exact: true, at: { role: switch } }\n'), again, OPTS)
    expect(again.taps).toEqual([[0.8769, 0.254]])
  })

  // Right to left: the switch is at the row's start, and the step follows it without knowing the direction.
  it('follows the inner element wherever the layout put it', async () => {
    const rtl = el({ role: 'switch', frame: { x: 0.08, y: 0.31, width: 0.12, height: 0.04 } })
    const driver = driverOf([row, rtl], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.14, 0.33]])
  })

  it('takes a fraction of the element\'s frame', async () => {
    const driver = driverOf([row], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: [0.25, 0.5] }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.27, 0.33]])
  })

  // An inner switch can carry a label of its own (iOS gives some one): it is the target, not something covering it.
  it('taps an inner element that has a name of its own', async () => {
    const named = { ...knob, label: 'Airplane Mode switch' }
    const driver = driverOf([row, named], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, role: switch, exact: true, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.86, 0.33]])
  })

  // A wrapper and the node it wraps can share one frame (a Compose toggle row): that copy is the element, not inside it.
  it('does not count a copy of the element in its own frame as inside it', async () => {
    const twin = el({ role: 'switch', frame: { ...row.frame } })
    const driver = driverOf([row, twin, knob], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.86, 0.33]])
  })

  it('long-presses there too', async () => {
    const driver = driverOf([row, knob], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - longPressOn: { on: { label: Airplane Mode }, at: { role: switch }, durationMs: 700 }\n'), driver, OPTS)
    expect(driver.presses).toEqual([[0.86, 0.33, 700]])
  })

  it('places the point from the tree when the device cannot judge, and says it was not checked', async () => {
    const driver = driverOf([row, knob])
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.86, 0.33]])
    expect(result.steps[0]).toMatchObject({ status: 'passed', reach: 'unchecked' })
  })

  it.each([
    ['none', [row], /has no switch inside it/],
    ['two', [row, knob, el({ role: 'switch', frame: { x: 0.1, y: 0.31, width: 0.1, height: 0.04 } })], /has 2 switch elements inside it/],
  ])('fails loudly when it finds %s of the role inside, never picking one', async (_, tree, message) => {
    const driver = driverOf(tree as UIElement[], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([])
    expect(result.steps[0]).toMatchObject({ status: 'failed' })
    expect(result.steps[0]!.message).toMatch(message)
  })

  // B2: a suggested line is pasted as it is, so it keeps `at`, and reads back as the step it suggests.
  it('suggests lines that keep at', async () => {
    const renamed = { ...row, label: 'Flight Mode' }
    const driver = driverOf([renamed, knob])
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Flight Mod, exact: true, at: { role: switch } }\n'), driver, OPTS)
    const lines = result.steps[0]!.suggestions!.map((x) => x.yaml)
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(flowOf(`steps:\n  - ${line}\n`).steps[0]).toMatchObject({ type: 'tapOn', inElement: { role: 'switch' } })
    }
    const bare = await runFlow(flowOf('steps:\n  - tapOn: { text: Airplane, at: [0.9, 0.5] }\n'), driverOf([el({ role: 'button', label: 'Airplane Mode', frame: row.frame }), el({ role: 'button', label: 'Airplane Mode', frame: { ...row.frame, y: 0.5 } })]), OPTS)
    expect(bare.steps[0]!.suggestions!.length).toBeGreaterThan(0)
    for (const x of bare.steps[0]!.suggestions!) {
      expect(flowOf(`steps:\n  - ${x.yaml}\n`).steps[0]).toMatchObject({ inElement: { fraction: [0.9, 0.5] } })
    }
  })

  // Review: a row's trailing control can be laid out a read after the row; the step waits for it as for a cover.
  it('waits for the element of the role to show up inside, rather than failing at the first read', async () => {
    const driver = driverOf([row], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    let reads = 0
    driver.queryUITree = vi.fn(async () => (reads++ < 2 ? [row] : [row, knob]))
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, { pollIntervalMs: 1, defaultTimeoutMs: 500 })
    expect(driver.taps).toEqual([[0.86, 0.33]])
  })

  it('does not touch past the screen\'s edge, and says so', async () => {
    const card = el({ role: 'cell', label: 'Card', frame: { x: 0.1, y: 0.8, width: 0.8, height: 0.4 } })
    const driver = driverOf([card], { state: 'reachable', point: [0.5, 0.9], atCentre: true, frame: card.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Card, at: [0.5, 0.9] }\n'), driver, OPTS)
    expect(driver.taps).toEqual([])
    expect(result.steps[0]!.message).toMatch(/is off the screen/)
  })

  // The reach answers for the row, whose centre is clear; the end of the row is under a floating button the tree names.
  it('fails naming what covers the point, when the device reaches the element but not there', async () => {
    const fab = el({ role: 'button', label: 'Compose', frame: { x: 0.78, y: 0.28, width: 0.16, height: 0.1 } })
    const driver = driverOf([row, knob, fab], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    const result = await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([])
    expect(result.steps[0]!.message).toMatch(/is covered by Compose/)
  })

  it('is not stopped by an unnamed element or a scroll bar across the point, or a container around the element', async () => {
    const glow = el({ role: 'button', frame: { x: 0.7, y: 0.25, width: 0.3, height: 0.2 } })
    const bar = el({ role: 'other', label: 'Vertical scroll bar, 1 page', frame: { x: 0.84, y: 0.1, width: 0.05, height: 0.8 } })
    const section = el({ role: 'cell', label: 'Connectivity', frame: { x: 0, y: 0.2, width: 1, height: 0.3 } })
    const driver = driverOf([section, row, knob, glow, bar], { state: 'reachable', point: [0.5, 0.33], atCentre: true, frame: row.frame })
    await runFlow(flowOf('steps:\n  - tapOn: { label: Airplane Mode, at: { role: switch } }\n'), driver, OPTS)
    expect(driver.taps).toEqual([[0.86, 0.33]])
  })
})
