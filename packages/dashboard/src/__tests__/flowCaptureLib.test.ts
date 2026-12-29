import { describe, it, expect } from 'vitest'
import { parseFlow, type CapturedFlow, type CapturedStep, type FlowResult, type RawStep } from '@tapflowio/flow-runner/browser'
import { askedReady, canGoTo, initialState, reachedStep, reduce, stepIndex, withAsked, type CaptureState } from '@/lib/flowCapture/machine'
import { editChecks, editedCapture, exportedFlow, fileNameOf, flowOf, moveEdge, numberOffers, withEffects, yamlOf } from '@/lib/flowCapture/flow'
import { markOf, mirrorMark, touchOfMark } from '@/lib/flowCapture/marks'
import type { ChromePayload } from '@tapflowio/protocol'

// Flow Capture's dialog (#1125), the parts with no screen: the order of its states, and what Edit makes of the flow.
const raw = {} as CapturedStep['raw']
const step = (s: CapturedStep['step'], extra: Partial<CapturedStep> = {}): CapturedStep => ({ raw, step: s, ...extra })
const captured: CapturedFlow = {
  launchAdded: true,
  secrets: { PASSWORD: 'hunter2', SECRET: 'other' },
  steps: [
    step({ type: 'tapOn', selector: { text: 'Sign in' } }),
    step({ type: 'inputSecret', name: 'PASSWORD' }),
    step({ type: 'inputSecret', name: 'SECRET' }),
    step(null, { skipped: 'network' }),
  ],
}

describe('the dialog\'s states', () => {
  it('goes Range → Match → Edit → Verify, keeps it all on the way back, and drops it on a new replay', () => {
    let s = reduce(initialState, { type: 'loaded', steps: [], range: { start: 0, end: 3 }, name: '' })
    expect(s.phase).toBe('range')
    s = reduce(s, { type: 'match-started', total: 3 })
    s = reduce(s, { type: 'step-matched', step: captured.steps[0]!, screenshot: 'blob:1' })
    expect(s).toMatchObject({ phase: 'matching', progress: { done: 1, total: 3 }, screenshots: ['blob:1'] })
    s = reduce(s, { type: 'match-finished', captured })
    s = reduce(s, { type: 'remove-step', index: 0 })
    expect(s.phase).toBe('edit')
    s = reduce(s, { type: 'verify-started' })
    expect(stepIndex(s.phase)).toBe(3)
    s = reduce(s, { type: 'verify-finished', result: { status: 'failed', steps: [] } as unknown as FlowResult })
    s = reduce(s, { type: 'go-to', step: 2 })
    expect(s).toMatchObject({ phase: 'edit', removed: [0], verify: { status: 'failed' } })
    s = reduce(s, { type: 'go-to', step: 0 })
    expect(s).toMatchObject({ phase: 'range', matched: [captured.steps[0]], captured, removed: [0] })
    s = reduce(s, { type: 'match-started', total: 3 })
    expect(s).toMatchObject({ phase: 'matching', matched: [], captured: null, removed: [], verify: null })
  })

  it('keeps what matched when the replay stops, so it can still be taken into Edit', () => {
    let s = reduce(initialState, { type: 'match-started', total: 2 })
    s = reduce(s, { type: 'step-matched', step: captured.steps[0]! })
    s = reduce(s, { type: 'match-failed', error: 'stopped' })
    expect(s).toMatchObject({ phase: 'matching', error: 'stopped', matched: [captured.steps[0]] })
  })
})

// #1140: a password typed on the soft keyboard, its value given by the person before Match.
// #1170: a step left out before Match by a heuristic (a tap that only stopped a list, the first of a retried pair) can be
// put back, and left out again with the reason it had.
describe('a step put back in the replay', () => {
  const base = { at: 0, endAt: 0, outcome: 'landed', messages: [] }
  const steps = [
    { ...base, kind: 'launch', buildId: 1 },
    { ...base, kind: 'tap', point: [0.5, 0.5], dropped: 'retried' },
    { ...base, kind: 'tap', point: [0.5, 0.5] },
  ] as unknown as RawStep[]
  const loaded = reduce(initialState, { type: 'loaded', steps, range: { start: 0, end: 3 }, name: 'x' })

  it('replays it, and remembers why it was left out', () => {
    const back = reduce(loaded, { type: 'replay-dropped', index: 1 })
    expect(back.steps[1]!.dropped).toBeUndefined()
    expect(back.putBack).toEqual({ 1: 'retried' })
    expect(back.steps[2]).toBe(loaded.steps[2])
  })

  it('leaves it out again with that reason', () => {
    const out = reduce(reduce(loaded, { type: 'replay-dropped', index: 1 }), { type: 'drop-again', index: 1 })
    expect(out.steps[1]!.dropped).toBe('retried')
    expect(out.putBack).toEqual({})
  })

  it('changes nothing for a step that was not left out, or one never put back', () => {
    expect(reduce(loaded, { type: 'replay-dropped', index: 2 })).toBe(loaded)
    expect(reduce(loaded, { type: 'drop-again', index: 1 })).toBe(loaded)
  })

  // CodeRabbit on #1228: the last Match is of another flow once what it replays changes, with the range where it was.
  it('takes Edit, Verify and Export away until the next Match, either way', () => {
    const matched = { ...loaded, matchedRange: loaded.range, reached: 4 }
    expect(reachedStep(matched)).toBe(4)
    const back = reduce(matched, { type: 'replay-dropped', index: 1 })
    expect(reachedStep(back)).toBe(0)
    const out = reduce({ ...back, matchedRange: back.range, reached: 4 }, { type: 'drop-again', index: 1 })
    expect(reachedStep(out)).toBe(0)
  })

  it('forgets what was put back when a capture loads', () => {
    const back = reduce(loaded, { type: 'replay-dropped', index: 1 })
    expect(reduce(back, { type: 'loaded', steps, range: { start: 0, end: 3 }, name: 'x' }).putBack).toEqual({})
  })
})

describe('the passwords the person gives', () => {
  const base = { at: 0, endAt: 0, outcome: 'landed', messages: [] }
  const steps = [
    { ...base, kind: 'tap', point: [0.5, 0.5] },
    { ...base, kind: 'text', text: '', replace: true, fieldRead: 'secure', askValue: true },
    { ...base, kind: 'text', text: 'ab', replace: true, fieldRead: 'secure', askValue: true },
  ] as unknown as RawStep[]
  const loaded = reduce(initialState, { type: 'loaded', steps, range: { start: 0, end: 3 }, name: '' })

  it('holds Match until each one in the range has a value, starting from what the computer\'s keyboard typed', () => {
    expect(askedReady(loaded)).toBe(false)
    expect(askedReady({ ...loaded, range: { start: 2, end: 3 } })).toBe(true)
    const given = reduce(loaded, { type: 'set-asked', index: 1, value: 's3cret' })
    expect(askedReady(given)).toBe(true)
    expect(askedReady(reduce(given, { type: 'set-asked', index: 2, value: '' }))).toBe(false)
  })

  it('replays the value given, and forgets them all when another recording loads', () => {
    const given = reduce(loaded, { type: 'set-asked', index: 1, value: 's3cret' })
    expect(withAsked(given).map((s) => (s.kind === 'text' ? s.text : s.kind))).toEqual(['tap', 's3cret', 'ab'])
    expect(reduce(given, { type: 'loaded', steps, range: { start: 0, end: 3 }, name: '' }).asked).toEqual({})
  })
})

describe('Match\'s count', () => {
  // Review: a tap the replay added on the field typed into is not one of the range's steps.
  it('does not count a step the replay added', () => {
    let s = reduce(initialState, { type: 'match-started', total: 2 })
    s = reduce(s, { type: 'step-matched', step: captured.steps[0]!, inserted: true })
    s = reduce(s, { type: 'step-matched', step: captured.steps[0]! })
    expect(s.progress.done).toBe(1)
    expect(s.matched).toHaveLength(2)
  })
})

describe('a verification as it runs', () => {
  it('records each step as it starts and ends, timed, and counts the ended ones', () => {
    let s = reduce(initialState, { type: 'verify-started' })
    s = reduce(s, { type: 'verify-step', mark: { index: 0, name: 'launchApp', phase: 'start' }, at: 1000 })
    expect(s.verify?.live).toEqual([{ index: 0, name: 'launchApp', status: 'running', startedAt: 1000 }])
    s = reduce(s, { type: 'verify-step', mark: { index: 0, name: 'launchApp (cold)', phase: 'end', status: 'failed' }, at: 2500 })
    expect(s.verify?.live).toEqual([{ index: 0, name: 'launchApp (cold)', status: 'failed', startedAt: 1000, durationMs: 1500 }])
    expect(s.verify?.done).toBe(1)
  })
})

describe('the steps the stepper goes to', () => {
  const loaded = reduce(initialState, { type: 'loaded', steps: [], range: { start: 0, end: 3 }, name: '' })
  const offered = (s: CaptureState) => [0, 1, 2, 3, 4].filter((i) => canGoTo(s, i))
  const passed = { status: 'passed', steps: [] } as unknown as FlowResult
  const edit = reduce(reduce(loaded, { type: 'match-started', total: 3 }), { type: 'match-finished', captured })
  const exported = reduce(reduce(reduce(edit, { type: 'verify-started' }), { type: 'verify-finished', result: passed }), { type: 'to-export' })

  it('offers none while the device is replaying or verifying, and Range once either stops', () => {
    const matching = reduce(loaded, { type: 'match-started', total: 3 })
    expect(offered(matching)).toEqual([])
    expect(offered(reduce(matching, { type: 'match-failed', error: 'stopped' }))).toEqual([0])
    const verifying = reduce(edit, { type: 'verify-started' })
    expect(offered(verifying)).toEqual([])
    // A verification that threw stays `running`, with the reason beside it.
    expect(offered(reduce(verifying, { type: 'match-failed', error: 'lost' }))).toEqual([0, 2])
  })

  it('keeps everything on a step back, and offers the way forward again — never Match', () => {
    expect(offered(exported)).toEqual([0, 2, 3])
    const back = reduce(reduce(exported, { type: 'rename-secret', from: 'SECRET', to: 'SECRET' }), { type: 'go-to', step: 0 })
    expect(back).toMatchObject({ phase: 'range', verify: { status: 'passed' }, captured })
    expect(offered(back)).toEqual([2, 3, 4])
    expect(reduce(back, { type: 'go-to', step: 3 })).toMatchObject({ phase: 'verifying', verify: { status: 'passed' } })
    expect(reduce(back, { type: 'go-to', step: 1 }).phase).toBe('range')
  })

  it('offers nothing forward once the range moves off the one replayed, and again once it is put back', () => {
    const back = reduce(exported, { type: 'go-to', step: 0 })
    const moved = reduce(back, { type: 'set-range', range: { start: 0, end: 2 } })
    expect(offered(moved)).toEqual([])
    expect(reduce(moved, { type: 'go-to', step: 2 }).phase).toBe('range')
    expect(offered(reduce(moved, { type: 'set-range', range: { start: 0, end: 3 } }))).toEqual([2, 3, 4])
  })

  it('drops a verification once the flow is edited, and keeps renames through a new replay', () => {
    const renamed = reduce(reduce(exported, { type: 'go-to', step: 2 }), { type: 'rename-secret', from: 'PASSWORD', to: 'PASS' })
    expect(renamed.verify).toBeNull()
    expect(offered(renamed)).toEqual([0])
    const removed = reduce(reduce(exported, { type: 'go-to', step: 2 }), { type: 'remove-step', index: 0 })
    expect(offered(removed)).toEqual([0])
    const again = reduce(reduce(removed, { type: 'go-to', step: 0 }), { type: 'match-started', total: 3 })
    expect(again).toMatchObject({ removed: [], captured: null, verify: null })
    expect(reduce(renamed, { type: 'match-started', total: 3 }).renamed).toEqual({ PASSWORD: 'PASS' })
  })
})

describe('what Edit makes of the flow', () => {
  const state = { captured, removed: [2], renamed: { PASSWORD: 'LOGIN_PASSWORD' }, made: {}, expected: {}, name: 'Sign in', tags: 'smoke, login' }

  it('drops removed steps, renames secrets, and keeps only the values of secrets still used', () => {
    const edited = editedCapture(state)!
    expect(edited.steps.map((s) => s.step)).toEqual([
      { type: 'tapOn', selector: { text: 'Sign in' } }, { type: 'inputSecret', name: 'LOGIN_PASSWORD' }, null,
    ])
    expect(edited.secrets).toEqual({ LOGIN_PASSWORD: 'hunter2' })
  })

  it('writes a file that starts from a cleared app and reads back with its appId', () => {
    const flow = flowOf(state, 'com.example.app')!
    expect(flow).toMatchObject({ name: 'Sign in', appId: 'com.example.app', tags: ['smoke', 'login'] })
    expect(flow.steps.map((s) => s.type)).toEqual(['clearState', 'launchApp', 'tapOn', 'inputSecret'])
    const yaml = yamlOf(flow)
    expect(parseFlow(yaml, 'x.yaml').steps).toEqual(flow.steps)
    expect(yaml).not.toContain('hunter2')
  })

  it('without a bundle id, clears nothing and names no app', () => {
    const flow = flowOf(state, null)!
    expect(flow.appId).toBeUndefined()
    expect(flow.steps[0]!.type).toBe('launchApp')
  })

  it.each([['Sign in and open an order', 'flows/sign-in-and-open-an-order.yaml'], ['  ', 'flows/captured-flow.yaml'], ['로그인', 'flows/captured-flow.yaml']])(
    'names %j %s', (name, file) => expect(fileNameOf(name)).toBe(file),
  )

  it('moves one handle, and stops it a step short of the other and at the ends', () => {
    const range = { start: 2, end: 8 }
    expect(moveEdge(range, 'start', 0, 10)).toEqual({ start: 0, end: 8 })
    expect(moveEdge(range, 'start', 5, 10)).toEqual({ start: 5, end: 8 })
    expect(moveEdge(range, 'start', 9, 10)).toEqual({ start: 7, end: 8 })
    expect(moveEdge(range, 'start', -3, 10)).toEqual({ start: 0, end: 8 })
    expect(moveEdge(range, 'end', 10, 10)).toEqual({ start: 2, end: 10 })
    expect(moveEdge(range, 'end', 14, 10)).toEqual({ start: 2, end: 10 })
    expect(moveEdge(range, 'end', 1, 10)).toEqual({ start: 2, end: 3 })
  })
})

// What the dialog draws over a step's picture and the device, as the MCP watch view draws an agent's touches.
// #1125: what Verify saw each touch do goes into the file beside it, so a run fails when the touch stops doing it.
describe('what Verify saw, in the exported flow', () => {
  const flow = { name: 'f', steps: [{ type: 'launchApp' }, { type: 'tapOn', selector: { text: 'Save' } }, { type: 'tapOn', selector: { text: 'Back' } }] } as const
  const seen = { appear: [{ text: 'Saved', role: 'text' }] }
  const verified = (observed: unknown[]) => ({
    name: 'f', status: 'passed', durationMs: 1,
    steps: observed.map((o, index) => ({ index, name: `s${index}`, status: 'passed', durationMs: 1, ...(o === undefined ? {} : { observed: o }) })),
  }) as unknown as FlowResult

  it('writes a touch\'s effect beside it, and nothing beside one that changed nothing', () => {
    const out = withEffects(flow as never, verified([undefined, seen, null]))
    expect(out.steps).toEqual([flow.steps[0], { ...flow.steps[1], expect: seen }, flow.steps[2]])
    expect(parseFlow(yamlOf(out), 'f.yaml').steps[1]).toEqual({ ...flow.steps[1], expect: seen })
  })

  it('pins the flow to the screen Verify ran on, when it said one', () => {
    const result = { ...verified([undefined, seen, null]), viewport: { width: 402, height: 874 } } as FlowResult
    expect(withEffects(flow as never, result).viewport).toEqual({ width: 402, height: 874 })
    expect(withEffects(flow as never, verified([undefined, seen, null]))).not.toHaveProperty('viewport')
  })

  // Research for #1125: two looks minutes apart tell a number that changes by itself from the touch's effect.
  it('writes only what Match saw too, where Match watched the touch', () => {
    const saved = { appear: [{ text: 'Saved', role: 'text' }] }
    const both = { appear: [{ text: 'Saved', role: 'text' }, { id: 'presence', text: '3 online' }] }
    const matched = [
      { raw: {}, step: flow.steps[1], observed: { appear: [{ text: 'Saved', role: 'text' }, { id: 'presence', text: '5 online' }] } },
      { raw: {}, step: flow.steps[2], observed: null },
    ] as unknown as CapturedStep[]
    const out = withEffects(flow as never, verified([undefined, both, saved]), matched)
    expect(out.steps).toEqual([flow.steps[0], { ...flow.steps[1], expect: saved }, flow.steps[2]])
  })

  it('is what Export gets: the edited flow, with what Verify and Match both saw', () => {
    const tapSave = { type: 'tapOn', selector: { text: 'Save' } } as const
    const captured = { steps: [{ raw: {}, step: tapSave, observed: { appear: [{ text: 'Saved', role: 'text' }] } }], launchAdded: false, secrets: {} }
    const result = { name: 'f', status: 'passed', durationMs: 1, steps: [{ index: 0, name: 's', status: 'passed', durationMs: 1, observed: { appear: [{ text: 'Saved', role: 'text' }, { text: 'Extra', role: 'text' }] } }] }
    const state = { ...initialState, captured, name: 'f', verify: { status: 'passed', done: 1, live: [], result } } as unknown as CaptureState
    expect(exportedFlow(state, null)?.steps).toEqual([{ ...tapSave, expect: { appear: [{ text: 'Saved', role: 'text' }] } }])
  })

  // Review of #1248's follow-up: a step said by its point instead of a name holding a secret keeps Match's look, and
  // nothing Verify saw writes a secret the engine did not hide (a removed step's made value).
  it('keeps Match\'s look for a tap said by its point, and no secret Verify saw', () => {
    const copyTap = { type: 'tapOn', selector: { label: 'Copy alice' } } as const
    const point = { type: 'tapPoint', at: [0.5, 0.5] } as const
    const captured = {
      launchAdded: false, secrets: {},
      steps: [
        { raw: {}, step: { type: 'inputText', text: 'alice' } },
        { raw: {}, step: copyTap, unnamed: point, observed: { appear: [{ text: 'Copied', role: 'text' }, { id: 'presence', text: '5 online' }] } },
      ],
    }
    const observed = { appear: [{ text: 'Copied', role: 'text' }, { id: 'presence', text: '3 online' }, { text: 'Hi alice', role: 'text' }] }
    const result = { name: 'f', status: 'passed', durationMs: 1, steps: [{ index: 0, name: 's', status: 'passed', durationMs: 1, observed }] }
    const state = { ...initialState, captured, name: 'f', made: { 0: 'SECRET' }, removed: [0], verify: { status: 'passed', done: 1, live: [], result } } as unknown as CaptureState
    expect(exportedFlow(state, null)?.steps).toEqual([{ ...point, expect: { appear: [{ text: 'Copied', role: 'text' }] } }])
    // Where Match did not watch the touch, what Verify saw is written alone: still without the secret.
    const unwatched = { ...captured, steps: [captured.steps[0]!, { ...captured.steps[1]!, observed: undefined }] }
    expect(exportedFlow({ ...state, captured: unwatched } as CaptureState, null)?.steps)
      .toEqual([{ ...point, expect: { appear: [{ text: 'Copied', role: 'text' }, { id: 'presence', text: '3 online' }] } }])
  })

  // CodeRabbit on #1253: the launch a secret in its arguments left out is replaced by a plain one, not lost.
  it('still starts the app when the launch it began with is left out for a secret', () => {
    const captured = {
      launchAdded: false, secrets: { SECRET: 'tok-9' },
      steps: [
        { raw: {}, step: { type: 'launchApp', options: { env: { direction: 'tok-9' } } } },
        { raw: {}, step: { type: 'tapOn', selector: { id: 'ok' } } },
      ],
    }
    const state = { ...initialState, captured, name: 'f' } as unknown as CaptureState
    expect(flowOf(state, 'com.app')?.steps).toEqual([{ type: 'clearState' }, { type: 'launchApp' }, { type: 'tapOn', selector: { id: 'ok' } }])
  })

  it('writes nothing from a Verify of other steps, or with no Verify', () => {
    expect(withEffects(flow as never, verified([undefined, seen]))).toBe(flow)
    expect(withEffects(flow as never, undefined)).toBe(flow)
  })
})

describe('the touches drawn', () => {
  const base = { at: 0, endAt: 0, outcome: 'landed', messages: [] }

  it('marks a tap, a key, a long press and a swipe, and nothing else', () => {
    expect(markOf({ ...base, kind: 'tap', point: [0.2, 0.3] } as unknown as RawStep)).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 } })
    expect(markOf({ ...base, kind: 'keyboardKey', point: [0.5, 0.9] } as unknown as RawStep)).toEqual({ kind: 'tap', point: { x: 0.5, y: 0.9 } })
    expect(markOf({ ...base, kind: 'swipe', from: [0.1, 0.8], to: [0.1, 0.2], durationMs: 200 } as unknown as RawStep))
      .toEqual({ kind: 'swipe', from: { x: 0.1, y: 0.8 }, to: { x: 0.1, y: 0.2 }, durationMs: 200 })
    expect(markOf({ ...base, kind: 'text', text: 'a' } as unknown as RawStep)).toBeNull()
  })

  // A captured pinch has its fingers' start and end; drawn as both. Mutations: drop the pinch case, swap start and end.
  it('marks a pinch with both fingers', () => {
    const pinch = { ...base, kind: 'pinch', start: [[0.4, 0.45], [0.6, 0.55]], end: [[0.2, 0.35], [0.8, 0.65]], durationMs: 300 }
    expect(markOf(pinch as unknown as RawStep)).toEqual({
      kind: 'pinch', from: [{ x: 0.4, y: 0.45 }, { x: 0.6, y: 0.55 }], to: [{ x: 0.2, y: 0.35 }, { x: 0.8, y: 0.65 }], durationMs: 300,
    })
  })

  // An Android body-mode holder's step is in the video frame's own points (`space: 'frame'`), and none was drawn: every
  // Android replay showed no touch. Over the replay's mirror, which is that frame, it is drawn as it is, however the
  // body is turned; on a screenshot, turned into the screen by the recorded frame-to-screen map, and not without one.
  // Mutations: draw the mirror's turned, skip the turn on a screenshot, or drop the no-map case.
  describe('a step in the frame\'s own points', () => {
    const chrome = (streamRotation: number | undefined, bodyRotation = 0) => ({ bodyRotation, ...(streamRotation === undefined ? {} : { streamRotation }) })
    const tap = (c: object) => ({ ...base, kind: 'tap', point: [0.2, 0.3], space: 'frame', chrome: c }) as unknown as RawStep
    const swipe = (c: object) => ({ ...base, kind: 'swipe', from: [0.1, 0.8], to: [0.1, 0.2], durationMs: 200, space: 'frame', chrome: c }) as unknown as RawStep
    const pinch = (c: object) => ({ ...base, kind: 'pinch', start: [[0.4, 0.45], [0.6, 0.55]], end: [[0.2, 0.35], [0.8, 0.65]], durationMs: 300, space: 'frame', chrome: c }) as unknown as RawStep

    it('draws it as it is over the mirror, marked as the frame\'s, even with the body turned', () => {
      expect(markOf(tap(chrome(0)), 'frame')).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 }, inFrame: true })
      expect(markOf(tap(chrome(90, 90)), 'frame')).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 }, inFrame: true })
      expect(markOf(swipe(chrome(0)), 'frame')).toEqual({ kind: 'swipe', from: { x: 0.1, y: 0.8 }, to: { x: 0.1, y: 0.2 }, durationMs: 200, inFrame: true })
      expect(markOf(pinch(chrome(0)), 'frame')).toEqual({
        kind: 'pinch', from: [{ x: 0.4, y: 0.45 }, { x: 0.6, y: 0.55 }], to: [{ x: 0.2, y: 0.35 }, { x: 0.8, y: 0.65 }], durationMs: 300, inFrame: true,
      })
    })

    // The mirror copies the frame: a frame's mark goes over it however the body is turned; a screen's is carried into
    // the frame by the inverse of Android's frame-to-screen map, and with none, drawn only upright.
    // Mutations: skip the conversion, turn it the wrong way, or drop the upright check.
    it('is drawn over the mirror whatever the turn, and a screen\'s mark carried into the frame', () => {
      const turned = { bodyRotation: 90, streamRotation: 90 } as unknown as ChromePayload
      const frameMark = markOf(tap(turned), 'frame')!
      expect(mirrorMark(frameMark, turned)).toBe(frameMark)
      const screenTap = { kind: 'tap', point: { x: 0.2, y: 0.3 } } as const
      expect(mirrorMark(screenTap, { bodyRotation: 0 } as unknown as ChromePayload)).toBe(screenTap)
      expect(mirrorMark(screenTap, null)).toBe(screenTap)
      // Upright, but the frame a quarter off the screen (an unfolded foldable): the screen's (0.2, 0.3) is the frame's
      // (0.3, 0.8), which the screenshot path turns back (`toScreen`, frame turn 90: (1 - y, x)).
      const foldable = { bodyRotation: 0, streamRotation: 90 } as unknown as ChromePayload
      expect(mirrorMark(screenTap, foldable)).toEqual({ kind: 'tap', point: { x: 0.3, y: 0.8 }, inFrame: true })
      expect(markOf({ ...tap(foldable), point: [0.3, 0.8] } as unknown as RawStep)).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 } })
      expect(mirrorMark({ kind: 'swipe', from: { x: 0.2, y: 0.3 }, to: { x: 0.5, y: 0.5 }, durationMs: 100 }, foldable))
        .toEqual({ kind: 'swipe', from: { x: 0.3, y: 0.8 }, to: { x: 0.5, y: 0.5 }, durationMs: 100, inFrame: true })
      expect(mirrorMark({ kind: 'pinch', from: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.5 }], to: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.5 }], durationMs: 100 }, foldable))
        .toEqual({ kind: 'pinch', from: [{ x: 0.3, y: 0.8 }, { x: 0.5, y: 0.5 }], to: [{ x: 0.3, y: 0.8 }, { x: 0.5, y: 0.5 }], durationMs: 100, inFrame: true })
      // Turned, with the app turning too: a map of 0, the frame is the screen, and the mark is drawn as it is.
      expect(mirrorMark(screenTap, { bodyRotation: 90, streamRotation: 0 } as unknown as ChromePayload))
        .toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 }, inFrame: true })
      // A recorded screen-space step: over the mirror, `mirrorMark` decides by the map, not `markOf` by the turn; on a
      // screenshot the upright check stays.
      const turnedStep = { ...base, kind: 'tap', point: [0.2, 0.3], chrome: { bodyRotation: 90, streamRotation: 0 } } as unknown as RawStep
      const recorded = markOf(turnedStep, 'frame')
      expect(recorded).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 } })
      expect(mirrorMark(recorded!, { bodyRotation: 90, streamRotation: 0 } as unknown as ChromePayload)).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 }, inFrame: true })
      expect(markOf(turnedStep)).toBeNull()
      // Turned with no map from the frame (an older agent): the screen may not be the frame, and nothing is drawn.
      expect(mirrorMark(screenTap, { bodyRotation: 90 } as unknown as ChromePayload)).toBeNull()
    })

    it('turns it into the screen on a screenshot, and draws none with no map', () => {
      expect(markOf(tap(chrome(0)))).toEqual({ kind: 'tap', point: { x: 0.2, y: 0.3 } })
      // A folded foldable: upright body, frame a quarter off the screen.
      expect(markOf(tap(chrome(90)))).toEqual({ kind: 'tap', point: { x: 0.7, y: 0.2 } })
      expect(markOf(swipe(chrome(270)))).toEqual({ kind: 'swipe', from: { x: 0.8, y: 0.9 }, to: { x: 0.2, y: 0.9 }, durationMs: 200 })
      expect(markOf(tap(chrome(undefined)))).toBeNull()
      expect(markOf({ ...base, kind: 'tap', point: [0.2, 0.3], space: 'frame' } as unknown as RawStep)).toBeNull()
      // The replay turns the device to the range's start before its screenshots, so a turned body's step is turned too.
      expect(markOf(tap(chrome(90, 90)))).toEqual({ kind: 'tap', point: { x: 0.7, y: 0.2 } })
      // A screen's step on a turned body is still not drawn: its points are not the picture's.
      expect(markOf({ ...base, kind: 'tap', point: [0.2, 0.3], chrome: chrome(0, 90) } as unknown as RawStep)).toBeNull()
    })
  })

  it('marks nothing on a turned device, whose points are in another frame than its picture', () => {
    const turned = { ...base, kind: 'tap', point: [0.2, 0.3], chrome: { bodyRotation: 90, streamRotation: 0 } }
    expect(markOf(turned as unknown as RawStep)).toBeNull()
  })

  // A swipe's own length is what the replay draws it over, so a quick fling is not drawn as a slow drag.
  it('plays a replayed step\'s touch from when it was sent, with the swipe\'s own length', () => {
    const swipe = { kind: 'swipe' as const, from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, durationMs: 250 }
    expect(touchOfMark(7, swipe, 1000)).toEqual({ id: 7, at: 1000, ...swipe })
    expect(touchOfMark(8, { kind: 'tap', point: { x: 0.2, y: 0.3 } }, 5)).toEqual({ id: 8, at: 5, kind: 'tap', point: { x: 0.2, y: 0.3 } })
  })
})

// #1148: a check tapflow added from what a touch changed, taken out in Edit by the person (a status that changes by
// itself), is not written; the others are, and Verify still has the last word on what is.
describe('checks the person took out in Edit', () => {
  const tapSend = { type: 'tapOn', selector: { text: 'Send' } } as const
  const tapBack = { type: 'tapOn', selector: { text: 'Back' } } as const
  const delivered = { text: 'Delivered', role: 'text' }
  const online = { id: 'presence', text: 'Online' }
  const send = { text: 'Send', role: 'button' }
  const sendSaw = { appear: [delivered, online], gone: [send] }
  const backSaw = { appear: [online] }
  const stateWith = (extra: Partial<CaptureState> = {}, verifySaw: [unknown, unknown] = [sendSaw, backSaw]) => {
    const captured = { launchAdded: false, secrets: {}, steps: [{ raw: {}, step: tapSend, observed: sendSaw }, { raw: {}, step: tapBack, observed: backSaw }] }
    const result = { name: 'f', status: 'passed', durationMs: 1, steps: verifySaw.map((observed, index) => ({ index, name: `s${index}`, status: 'passed', durationMs: 1, observed })) }
    return { ...initialState, phase: 'export', captured, name: 'f', verify: { status: 'passed', done: 2, live: [], result }, ...extra } as unknown as CaptureState
  }
  const drop = (state: CaptureState, index: number, kind: 'appear' | 'gone', anchor: object) =>
    reduce(state, { type: 'drop-check', index, kind, anchor } as never)
  // The person drops in Edit, then verifies: the result goes with the edit, so it is put back here as a new Verify.
  const verifiedAgain = (edited: CaptureState, from: CaptureState = stateWith()) => ({ ...edited, verify: from.verify })

  it('leaves out of the file a check taken out, and keeps the rest of that touch\'s', () => {
    const out = exportedFlow(verifiedAgain(drop(stateWith(), 0, 'appear', online)), null)
    expect(out?.steps).toEqual([{ ...tapSend, expect: { appear: [delivered], gone: [send] } }, { ...tapBack, expect: backSaw }])
  })

  it('takes it out of that touch only, the same element after another touch stays', () => {
    const out = exportedFlow(verifiedAgain(drop(stateWith(), 0, 'appear', online)), null)
    expect(out?.steps[1]).toEqual({ ...tapBack, expect: { appear: [online] } })
  })

  it('writes no expect on a touch whose checks were all taken out', () => {
    let state = stateWith()
    for (const [kind, a] of [['appear', delivered], ['appear', online], ['gone', send]] as const) state = drop(state, 0, kind, a)
    expect(exportedFlow(verifiedAgain(state), null)?.steps[0]).toEqual(tapSend)
  })

  it('takes out only on the side it was dropped from: an appear dropped leaves a gone of the same element', () => {
    const out = exportedFlow(verifiedAgain(drop(stateWith(), 0, 'appear', send)), null)
    expect(out?.steps[0]).toEqual({ ...tapSend, expect: sendSaw })
  })

  it('writes them again once restored', () => {
    const restored = reduce(drop(stateWith(), 0, 'appear', online), { type: 'restore-checks', index: 0 } as never)
    expect(exportedFlow(verifiedAgain(restored), null)?.steps[0]).toEqual({ ...tapSend, expect: sendSaw })
  })

  it('is an edit: it drops the verification, and a new replay forgets it', () => {
    const dropped = drop(stateWith(), 0, 'appear', online)
    expect(dropped.verify).toBeNull()
    expect(dropped.droppedChecks).toEqual({ 0: [expect.any(String)] })
    expect(reduce(dropped, { type: 'match-started', total: 2 }).droppedChecks).toEqual({})
  })

  it('still writes only what Verify saw too', () => {
    const verifySawLess = stateWith({}, [{ appear: [delivered] }, backSaw])
    const out = exportedFlow(verifiedAgain(drop(verifySawLess, 0, 'gone', send), verifySawLess), null)
    expect(out?.steps[0]).toEqual({ ...tapSend, expect: { appear: [delivered] } })
  })

  it('offers in Edit what Match saw, less what was taken out and what holds a secret', () => {
    const state = drop(stateWith(), 0, 'appear', online)
    expect(editChecks(state, 0)).toEqual({ watched: true, dropped: 1, checks: [{ kind: 'appear', anchor: delivered }, { kind: 'gone', anchor: send }] })
    const secret = { ...stateWith(), captured: { ...stateWith().captured!, secrets: { CODE: 'Delivered' } } } as CaptureState
    expect(editChecks(secret, 0).checks).toEqual([{ kind: 'appear', anchor: online }, { kind: 'gone', anchor: send }])
  })

  it('says a touch Match did not watch, and one that changed nothing, apart', () => {
    const base = stateWith()
    const steps = base.captured!.steps
    const unwatched = { ...base, captured: { ...base.captured!, steps: [{ ...steps[0]!, observed: undefined }, { ...steps[1]!, observed: null }] } } as CaptureState
    expect(editChecks(unwatched, 0)).toEqual({ watched: false, dropped: 0, checks: [] })
    expect(editChecks(unwatched, 1)).toEqual({ watched: true, dropped: 0, checks: [] })
  })
})

// #1148 B1: a check whose number differs from look to look (a count kept on a server) is kept with its numbers ignored.
describe('checks set to ignore their numbers in Edit', () => {
  const tapPlus = { type: 'tapOn', selector: { text: '+' } } as const
  const added = { text: 'Added', role: 'text' }
  const stateWith = (matchSaw: unknown, verifySaw: unknown, extra: Partial<CaptureState> = {}) => {
    const captured = { launchAdded: false, secrets: {}, steps: [{ raw: {}, step: tapPlus, observed: matchSaw }] }
    const result = { name: 'f', status: 'passed', durationMs: 1, steps: [{ index: 0, name: 's0', status: 'passed', durationMs: 1, observed: verifySaw }] }
    return { ...initialState, phase: 'export', captured, name: 'f', verify: { status: 'passed', done: 1, live: [], result }, ...extra } as unknown as CaptureState
  }
  const toggle = (state: CaptureState, anchor: object) => reduce(state, { type: 'toggle-numbers', index: 0, anchor } as never)
  const verifiedAgain = (edited: CaptureState, from: CaptureState) => ({ ...edited, verify: from.verify })
  const match = { appear: [{ text: 'Cart 5', role: 'text' }, added] }
  const verify = { appear: [{ text: 'Cart 6', role: 'text' }, added] }

  it('leaves out a check whose number differed between Match and Verify, as before', () => {
    expect(exportedFlow(stateWith(match, verify), null)?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [added] } })
  })

  it('writes it with ignoreNumbers once the person set it, Match\'s text kept', () => {
    const base = stateWith(match, verify)
    const out = exportedFlow(verifiedAgain(toggle(base, { text: 'Cart 5', role: 'text' }), base), null)
    expect(out?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [{ text: 'Cart 5', role: 'text', ignoreNumbers: true }, added] } })
  })

  it('matches exactly again once toggled back, and is an edit that drops the verification', () => {
    const base = stateWith(match, verify)
    const on = toggle(base, { text: 'Cart 5', role: 'text' })
    expect(on.verify).toBeNull()
    const off = toggle(on, { text: 'Cart 5', role: 'text' })
    expect(exportedFlow(verifiedAgain(off, base), null)?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [added] } })
    expect(reduce(on, { type: 'match-started', total: 1 }).looseChecks).toEqual({})
  })

  it('stays set across a drop and restore of the same check, and a dropped one is not written', () => {
    const base = stateWith(match, verify)
    const on = toggle(base, { text: 'Cart 5', role: 'text' })
    const dropped = reduce(on, { type: 'drop-check', index: 0, kind: 'appear', anchor: { text: 'Cart 5', role: 'text' } } as never)
    expect(exportedFlow(verifiedAgain(dropped, base), null)?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [added] } })
    const restored = reduce(dropped, { type: 'restore-checks', index: 0 } as never)
    expect(editChecks(restored, 0).checks).toEqual([{ kind: 'appear', anchor: { text: 'Cart 5', role: 'text' }, loose: true }, { kind: 'appear', anchor: added }])
  })
})

// #1460: after Verify, a check whose number differed is offered, and announced only where the touch has no check left.
describe('checks left out because their number differed', () => {
  const tapPlus = { type: 'tapOn', selector: { text: '+' } } as const
  const cart = (n: string | number) => ({ text: `Cart ${n}`, role: 'text' })
  const added = { text: 'Added', role: 'text' }
  const look = (anchor: object, labels: string[], over: object = {}) => ({ anchor, labels, byItself: false, inPlace: true, movedOn: 1, ticks: false, ...over })
  const stateWith = (matchSaw: unknown, verifySaw: unknown, byShape: unknown[], extra: object = {}) => {
    const captured = { launchAdded: false, secrets: {}, steps: [{ raw: {}, step: tapPlus, observed: matchSaw }] }
    const result = { name: 'f', status: 'passed', durationMs: 1, steps: [{ index: 0, name: 's0', status: 'passed', durationMs: 1, observed: verifySaw, byShape }] }
    return { ...initialState, phase: 'verifying', reached: 3, captured, name: 'f', verify: { status: 'passed', done: 1, live: [], result }, ...extra } as unknown as CaptureState
  }
  const keep = (state: CaptureState, index: number, anchor: object) => reduce(state, { type: 'keep-number', index, anchor } as never)
  const only = stateWith({ appear: [cart(5)] }, { appear: [cart(6)] }, [look(cart(5), ['Cart 6'])])

  it('offers it where nothing is left to check, and keeps it without another Verify', () => {
    expect(numberOffers(only, null)).toEqual([{ bare: true, offers: [{ index: 0, anchor: cart(5), seen: 'Cart 6', kept: false }] }])
    expect(exportedFlow(only, null)?.steps[0]).toEqual(tapPlus)
    const kept = keep(only, 0, cart(5))
    expect(kept.verify).toBe(only.verify)
    expect(kept.reached).toBe(3)
    expect(exportedFlow(kept, null)?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [{ ...cart(5), ignoreNumbers: true }] } })
    expect(numberOffers(kept, null)[0]).toEqual({ bare: false, offers: [{ index: 0, anchor: cart(5), seen: 'Cart 6', kept: true }] })
    // Edit shows it as its own number control would.
    expect(editChecks(kept, 0).checks).toEqual([{ kind: 'appear', anchor: cart(5), loose: true }])
    const undone = keep(kept, 0, cart(5))
    expect(exportedFlow(undone, null)?.steps[0]).toEqual(tapPlus)
    expect(numberOffers(undone, null)).toEqual(numberOffers(only, null))
  })

  it('does not call a touch bare that another check or the person\'s own expectation still covers', () => {
    const other = stateWith({ appear: [cart(5), added] }, { appear: [cart(6), added] }, [look(cart(5), ['Cart 6'])])
    expect(numberOffers(other, null)[0]).toMatchObject({ bare: false, offers: [{ kept: false }] })
    const own = { ...only, expected: { 0: [{ text: 'Added' }] } } as CaptureState
    expect(numberOffers({ ...own, verify: { ...only.verify!, result: { ...only.verify!.result!, steps: [...only.verify!.result!.steps, { index: 1, name: 'a', status: 'passed', durationMs: 1 }] } } } as CaptureState, null)[0])
      .toMatchObject({ bare: false })
  })

  it('offers one on a bare touch, a number changed in place before one that is new', () => {
    const likes = { text: 'Likes 3', role: 'text' }
    const state = stateWith({ appear: [likes, cart(5)] }, null, [look(likes, ['Likes 9'], { inPlace: false }), look(cart(5), ['Cart 6'])])
    expect(numberOffers(state, null)[0]!.offers).toEqual([{ index: 0, anchor: cart(5), seen: 'Cart 6', kept: false }])
    // Still that one alone once it is kept.
    expect(numberOffers(keep(state, 0, cart(5)), null)[0]!.offers).toHaveLength(1)
  })

  // Found on Android: a counter that ticked during the tap was offered in place of the cart's own number.
  it('offers the number one touch changes before one that moves on most', () => {
    const viewers = { text: 'Viewers 211', role: 'text' }
    const state = stateWith({ appear: [viewers, cart(5)] }, null, [look(viewers, ['Viewers 217'], { movedOn: 4 }), look(cart(5), ['Cart 6'])])
    expect(numberOffers(state, null)[0]!.offers.map((o) => o.anchor)).toEqual([cart(5)])
  })

  it.each([
    ['moves by itself', look(cart(5), ['Cart 6'], { byItself: true })],
    ['ticks over the run', look(cart(5), ['Cart 6'], { ticks: true })],
    ['is the same number after all', look(cart(5), ['Cart 5'])],
    ['reads as a time now', look(cart(5), ['Cart 5:30'])],
  ])('offers nothing whose number %s', (_, seen) => {
    expect(numberOffers(stateWith({ appear: [cart(5)] }, null, [seen]), null)[0]).toBeUndefined()
  })

  it('offers nothing whose new label is a check already, and one of two of the same shape', () => {
    const row = (n: number) => ({ text: `Row ${n}`, role: 'text' })
    const claimed = stateWith({ appear: [row(5), row(6)] }, { appear: [row(5)] }, [look(row(5), ['Row 5']), look(row(6), ['Row 5'])])
    expect(numberOffers(claimed, null)[0]).toBeUndefined()
    const other = stateWith({ appear: [added, row(5), row(6)] }, { appear: [added, row(8)] }, [look(row(5), ['Row 8']), look(row(6), ['Row 8'])])
    expect(numberOffers(other, null)[0]!.offers).toHaveLength(1)
  })

  it('leaves out every check of one shape at once, as only one of them is shown', () => {
    const [five, six] = [{ text: 'Row 5', role: 'text' }, { text: 'Row 6', role: 'text' }]
    const looseChecks = { 0: [five, six].map((a) => `appear:${JSON.stringify(a)}`) }
    const state = stateWith({ appear: [five, six] }, null, [look(five, ['Row 8']), look(six, ['Row 8'])], { looseChecks })
    expect(numberOffers(state, null)[0]!.offers).toEqual([{ index: 0, anchor: five, seen: 'Row 8', kept: true }])
    expect(exportedFlow(keep(state, 0, five), null)?.steps[0]).toEqual(tapPlus)
  })

  it('offers nothing that would show a secret, though only Verify\'s label holds it', () => {
    const state = stateWith({ appear: [cart(5)] }, null, [look(cart(5), ['Cart 4821'])])
    const secret = { ...state, captured: { ...state.captured!, secrets: { CODE: '4821' } } } as CaptureState
    expect(numberOffers(state, null)[0]!.offers).toHaveLength(1)
    expect(numberOffers(secret, null)[0]).toBeUndefined()
  })

  it('keeps a check set in Edit when Verify saw only a number too long to be a check, and drops one it never saw', () => {
    const loose = { 0: [`appear:${JSON.stringify(cart(5))}`] }
    const long = stateWith({ appear: [cart(5)] }, null, [look(cart(5), ['Cart 1,000'], { byItself: true })], { looseChecks: loose })
    expect(exportedFlow(long, null)?.steps[0]).toEqual({ ...tapPlus, expect: { appear: [{ ...cart(5), ignoreNumbers: true }] } })
    expect(exportedFlow(stateWith({ appear: [cart(5)] }, null, [], { looseChecks: loose }), null)?.steps[0]).toEqual(tapPlus)
  })

  // The flow's steps are not the captured ones by place: an added launch, a removed step and an expectation move them.
  it('keeps the check of the step it was offered on when the flow\'s steps moved', () => {
    const wait = { type: 'tapOn', selector: { text: 'Gone' } } as const
    const back = { type: 'tapOn', selector: { text: 'Back' } } as const
    const captured = { launchAdded: true, secrets: {}, steps: [
      { raw: {}, step: wait }, { raw: {}, step: back }, { raw: {}, step: tapPlus, observed: { appear: [cart(5)] } },
    ] }
    const ran = (index: number, extra: object = {}) => ({ index, name: 's', status: 'passed', durationMs: 1, ...extra })
    const state = { ...only, captured, removed: [0], expected: { 1: [{ text: 'Home' }] }, verify: { ...only.verify!, result: { name: 'f', status: 'passed', durationMs: 1, steps: [
      ran(0), ran(1), ran(2), ran(3), ran(4, { observed: null, byShape: [look(cart(5), ['Cart 6'])] }),
    ] } } } as unknown as CaptureState
    // clearState, launchApp, tap Back, assertVisible Home, tap +.
    expect(flowOf(state, 'com.app')?.steps.map((s) => s.type)).toEqual(['clearState', 'launchApp', 'tapOn', 'assertVisible', 'tapOn'])
    expect(numberOffers(state, 'com.app')[4]).toEqual({ bare: true, offers: [{ index: 2, anchor: cart(5), seen: 'Cart 6', kept: false }] })
    expect(exportedFlow(keep(state, 2, cart(5)), 'com.app')?.steps[4]).toHaveProperty('expect')
  })
})
