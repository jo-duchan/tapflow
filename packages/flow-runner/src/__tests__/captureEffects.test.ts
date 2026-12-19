import { describe, it, expect } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import { agentFlow, agentSteps, agreeEffects, effectsByVerify, withoutSecretAnchors, type AgentAction, type AgentCapture } from '../capture/index.js'
import { parseFlow, type Step } from '../schema.js'
import type { StepExpect } from '../effect.js'

// The rule both Flow Captures write a touch's `expect` by: what two looks from a reset agree it did (#1125), paired by
// position, with no anchor holding a typed secret.
const tapSave: Step = { type: 'tapOn', selector: { text: 'Save' } }
const tapPoint: Step = { type: 'tapPoint', at: [0.5, 0.5] }
const launch: Step = { type: 'launchApp' }
const saved = { text: 'Saved', role: 'text' }
const online = (n: number) => ({ id: 'presence', text: `${n} online` })
const alert = { id: 'alert', text: 'Signed in' }

describe('agreeEffects', () => {
  it('writes what both looks saw, beside the touch at the same position', () => {
    const flow = { steps: [launch, tapSave, tapPoint] }
    const out = agreeEffects(flow,
      [undefined, { appear: [saved, online(3)], gone: [alert] }, { appear: [saved] }],
      [undefined, { appear: [saved, online(5)], gone: [alert] }, { gone: [alert] }])
    // A number that changed by itself between the looks is not written; a touch whose looks share nothing gets nothing.
    expect(out.steps).toEqual([launch, { ...tapSave, expect: { appear: [saved], gone: [alert] } }, tapPoint])
  })

  it('keeps the first look where the second did not watch, and writes nothing where the second saw nothing', () => {
    const flow = { steps: [tapSave, tapPoint] }
    const out = agreeEffects(flow, [{ appear: [saved] }, { appear: [saved] }], [undefined, null])
    expect(out.steps).toEqual([{ ...tapSave, expect: { appear: [saved] } }, tapPoint])
    // Untouched steps stay the same objects.
    expect(out.steps[1]).toBe(tapPoint)
  })

  it('gives no expect to a step a replay does not judge one on', () => {
    const typed: Step = { type: 'inputText', text: 'hi' }
    const out = agreeEffects({ steps: [typed] }, [{ appear: [saved] }], [{ appear: [saved] }])
    expect(out.steps[0]).toBe(typed)
  })
})

describe('withoutSecretAnchors', () => {
  it('drops each anchor naming a secret or a piece of one, and an expect left empty', () => {
    const flow = { steps: [
      { ...tapSave, expect: { appear: [saved, { text: 'Hi tok-123' }] } },
      { ...tapPoint, expect: { gone: [{ id: 'tok-123' }] } },
    ] as Step[] }
    expect(withoutSecretAnchors(flow, ['tok-123']).steps).toEqual([{ ...tapSave, expect: { appear: [saved] } }, tapPoint])
  })

  it('is the same flow with nothing to hide', () => {
    const flow = { steps: [{ ...tapSave, expect: { appear: [saved] } }] as Step[] }
    expect(withoutSecretAnchors(flow, [])).toBe(flow)
  })
})

// MCP's Verify: the flow `agentFlow` made, with its two replays' looks.
describe('effectsByVerify', () => {
  const el = (label: string, over: Partial<UIElement> = {}): UIElement => ({
    role: 'button', label, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 }, enabled: true, ...over,
  })
  const login = el('Login', { identifier: 'login', frame: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } })
  const forms = el('Forms', { identifier: 'forms', frame: { x: 0.5, y: 0.8, width: 0.3, height: 0.05 } })
  const capture = (actions: AgentAction[]): AgentCapture => ({ actions, trees: [{ at: 5, elements: [login, forms] }] })
  const made = (c: AgentCapture, judged: Parameters<typeof agentFlow>[1] = { name: 'l' }) => {
    const r = agentFlow(agentSteps(c), judged, { appId: 'com.app' })
    if (!r.ok) throw new Error(JSON.stringify(r.refusals))
    return r.flow
  }
  const looks = (steps: readonly Step[], at: Record<number, StepExpect | null>) => steps.map((_, i) => (i in at ? { observed: at[i] } : {}))
  const doc = { name: 'l', appId: 'com.app' }

  it('writes what both replays agree each touch did, and stops warning that nothing is expected', () => {
    const c = capture([{ kind: 'launch', at: 1 }, { kind: 'tap', at: 10, point: [0.25, 0.82], selector: { id: 'login' } }])
    const flow = made(c)
    const tap = flow.steps.findIndex((s) => s.type === 'tapOn')
    expect(flow.notes).toContain('Warning: no expectation — the flow checks only that each step could be done')
    const out = effectsByVerify(c, flow,
      looks(flow.steps, { [tap]: { appear: [saved, online(3)], gone: [alert] } }),
      looks(flow.steps, { [tap]: { appear: [saved, online(5)], gone: [alert] } }), doc)
    expect(out.steps[tap]).toEqual({ type: 'tapOn', selector: { id: 'login' }, expect: { appear: [saved], gone: [alert] } })
    expect(parseFlow(out.yaml, 'x.yaml').steps).toEqual(out.steps)
    expect(out.notes).not.toContain('Warning: no expectation — the flow checks only that each step could be done')
    expect(out.yaml).not.toContain('Warning: no expectation')
    expect(out.yaml.split('\n')[0]).toBe(flow.yaml.split('\n')[0])
    expect(out.origins).toEqual(flow.origins)
  })

  // The consistency the user asked for: the same two looks give Manual's rule and MCP's the same `expect`.
  it('writes what the rule Manual exports by writes, for the same two looks', () => {
    const c = capture([{ kind: 'launch', at: 1 }, { kind: 'tap', at: 10, point: [0.25, 0.82], selector: { id: 'login' } }])
    const flow = made(c)
    const tap = flow.steps.findIndex((s) => s.type === 'tapOn')
    const first = { [tap]: { appear: [saved, online(3)], gone: [alert] } }
    const second = { [tap]: { appear: [online(5), saved] } }
    const manual = agreeEffects({ steps: flow.steps }, looks(flow.steps, first).map((l) => l.observed), looks(flow.steps, second).map((l) => l.observed))
    expect(effectsByVerify(c, flow, looks(flow.steps, first), looks(flow.steps, second), doc).steps).toEqual(manual.steps)
  })

  it('keeps an expect a step already has, gives a run_flow step none, and writes no typed secret', () => {
    const c = capture([
      { kind: 'flow', at: 1, block: 1, passed: 2, source: { hash: 'h' }, steps: [{ type: 'launchApp' }, { type: 'tapOn', selector: { id: 'forms' } }] },
      { kind: 'type', at: 2, text: 'tok-123', field: { secure: true } },
      { kind: 'tap', at: 10, point: [0.25, 0.82], selector: { id: 'login' } },
    ])
    const flow = made(c, { name: 'l', secrets: [{ step: 3, name: 'TOKEN' }] })
    const at = (id: string) => flow.steps.findIndex((s) => s.type === 'tapOn' && s.selector.id === id)
    const own = { appear: [{ text: 'Mine' }] }
    // The captured tap given an expect of its own, as an agent-written step would carry one.
    const steps = flow.steps.map((s, i) => (i === at('login') ? { ...s, expect: own } as Step : s))
    const seen = { appear: [saved, { text: 'Hi tok-123' }] }
    const both = { [at('forms')]: seen, [at('login')]: seen }
    const out = effectsByVerify(c, { ...flow, steps }, looks(steps, both), looks(steps, both), doc)
    expect(out.steps[at('forms')]).toEqual({ type: 'tapOn', selector: { id: 'forms' } })
    expect(out.steps[at('login')]).toEqual({ type: 'tapOn', selector: { id: 'login' }, expect: own })
    // The secret filter on its own: the captured tap without an expect of its own.
    const bare = effectsByVerify(c, flow, looks(flow.steps, both), looks(flow.steps, both), doc)
    expect(bare.steps[at('login')]).toEqual({ type: 'tapOn', selector: { id: 'login' }, expect: { appear: [saved] } })
    expect(bare.yaml).not.toContain('tok-123')
  })

  it('leaves the warning while no touch has a check', () => {
    const c = capture([{ kind: 'launch', at: 1 }, { kind: 'tap', at: 10, point: [0.25, 0.82], selector: { id: 'login' } }])
    const flow = made(c)
    const out = effectsByVerify(c, flow, looks(flow.steps, {}), looks(flow.steps, {}), doc)
    expect(out.steps).toEqual(flow.steps)
    expect(out.notes).toEqual(flow.notes)
    expect(out.yaml).toBe(flow.yaml)
  })
})
