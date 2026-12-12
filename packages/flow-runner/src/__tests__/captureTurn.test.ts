import { describe, expect, it } from 'vitest'
import type { TouchObservation } from '@tapflowio/protocol'
import { chromeTurn, rangeStartTurn, recordedAppTurn, recordedTurns, replaced, turnsBetween, type RawStep } from '../capture/index.js'

// #1428: a range recorded at one landscape and replayed at the other put every point 180° across.

const ios = (streamRotation: number) => ({ framePng: '', streamRotation })
const step = (kind: string, extra: Record<string, unknown> = {}): RawStep =>
  ({ kind, at: 0, endAt: 0, outcome: 'landed', messages: [], ...extra }) as unknown as RawStep
const touched = (interfaceTurn?: 0 | 90 | 180 | 270): TouchObservation => ({ point: { x: 0.11, y: 0.39 }, moving: false, ...(interfaceTurn !== undefined ? { interfaceTurn } : {}) })
const tap = (chrome: unknown, turn?: 0 | 90 | 180 | 270) => step('tap', { point: [0.11, 0.39], chrome, touched: touched(turn) })
const rotate = (direction: 'clockwise' | 'counterclockwise', extra: Record<string, unknown> = {}) => step('rotate', { to: { direction }, ...extra })

describe('chromeTurn', () => {
  it('reads the held turn where the chrome can say it', () => {
    expect([0, 90, 180, 270].map((t) => chromeTurn(ios(t)))).toEqual([0, 90, 180, 270])
    expect(chromeTurn({ bodyRotation: 270 })).toBe(270)
    // A multi-panel iPhone's value includes its panel's own turn; scrcpy's chrome carries none.
    expect(chromeTurn({ framePng: '', streamRotation: 90, scaleBasis: 2 })).toBeUndefined()
    expect(chromeTurn({ streamRotation: 0 })).toBeUndefined()
    expect(chromeTurn(undefined)).toBeUndefined()
  })
})

describe('rangeStartTurn', () => {
  it('is the first touch\'s turn, less the quarter turns replayed before it', () => {
    // The first step's chrome still says upright: it lags the turn. The person touched once it had turned.
    const steps = [step('launch', { chrome: ios(0) }), rotate('clockwise', { chrome: ios(0) }), tap(ios(90))]
    expect(rangeStartTurn(steps, { start: 0, end: 3 })).toBe(0)
    expect(rangeStartTurn(steps, { start: 2, end: 3 })).toBe(90)
    expect(rangeStartTurn([step('launch', { chrome: ios(270) }), rotate('counterclockwise'), rotate('counterclockwise'), tap(ios(90))], { start: 0, end: 4 })).toBe(270)
  })

  // Android's chrome follows a turn by up to 3.6 s, and a person can touch sooner.
  it('reads a touch still showing the turn before the last one sent as late', () => {
    const android = (bodyRotation: number) => ({ buttons: [], streamType: 'h264', bodyRotation, streamRotation: 0 })
    expect(rangeStartTurn([step('launch', { chrome: android(0) }), rotate('clockwise', { chrome: android(0) }), tap(android(0))], { start: 0, end: 3 })).toBe(0)
    // Two turns before the chrome showed either.
    expect(rangeStartTurn([step('launch', { chrome: android(0) }), rotate('clockwise', { chrome: android(0) }), rotate('clockwise', { chrome: android(0) }), tap(android(0))], { start: 0, end: 4 })).toBe(0)
    // Turned and turned back: the touch shows the first turn's chrome, which is where the device is again.
    expect(rangeStartTurn([step('launch', { chrome: ios(0) }), rotate('clockwise', { chrome: ios(0) }), rotate('counterclockwise', { chrome: ios(90) }), tap(ios(0))], { start: 0, end: 4 })).toBe(0)
  })

  it('takes back only the turns the replay sends', () => {
    const steps = [step('launch', { chrome: ios(0) }), rotate('clockwise', { outcome: 'refused' }), tap(ios(0))]
    expect(rangeStartTurn(steps, { start: 0, end: 3 })).toBe(0)
  })

  it('reads the first step where nothing better says it', () => {
    // A turn to a named orientation cannot be taken back; a range with no touch has none to read.
    expect(rangeStartTurn([step('launch', { chrome: ios(90) }), step('rotate', { to: { orientation: 'landscape' } }), tap(ios(270))], { start: 0, end: 3 })).toBe(90)
    expect(rangeStartTurn([step('launch', { chrome: ios(180) }), step('text', { text: 'a' })], { start: 0, end: 2 })).toBe(180)
    expect(rangeStartTurn([step('launch', { chrome: ios(90) }), tap({ framePng: '', streamRotation: 0, scaleBasis: 2 })], { start: 0, end: 2 })).toBe(90)
    expect(rangeStartTurn([step('launch'), tap(undefined)], { start: 0, end: 2 })).toBeUndefined()
  })
})

describe('recordedTurns', () => {
  it('is each touch\'s own, else the nearest touch\'s between the same two turns', () => {
    const steps = [tap(ios(90), 90), step('pinch', { start: [[0.4, 0.4], [0.6, 0.6]], end: [[0.3, 0.3], [0.7, 0.7]] }), tap(ios(90)),
      rotate('clockwise'), tap(ios(180)), tap(ios(180), 90)]
    expect(recordedTurns(steps)).toEqual([90, 90, 90, undefined, 90, 90])
    expect(recordedAppTurn(steps[0]!)).toBe(90)
    expect(recordedAppTurn(steps[2]!)).toBeUndefined()
  })

  it('does not reach past a turn the replay sends', () => {
    expect(recordedTurns([tap(ios(90), 90), rotate('clockwise'), tap(ios(180))])).toEqual([90, undefined, undefined])
    expect(recordedTurns([tap(ios(90), 90), rotate('clockwise', { outcome: 'refused' }), tap(ios(90))])).toEqual([90, 90, 90])
  })
})

describe('turnsBetween', () => {
  it('turns the fewest quarters, and to upside down through the landscape the app came from', () => {
    expect(turnsBetween(0, 0)).toEqual([])
    expect(turnsBetween(0, 90)).toEqual(['clockwise'])
    expect(turnsBetween(0, 270)).toEqual(['counterclockwise'])
    expect(turnsBetween(270, 0)).toEqual(['clockwise'])
    expect(turnsBetween(0, 180, 270)).toEqual(['counterclockwise', 'counterclockwise'])
    expect(turnsBetween(0, 180, 90)).toEqual(['clockwise', 'clockwise'])
    expect(turnsBetween(0, 180)).toEqual(['clockwise', 'clockwise'])
    expect(turnsBetween(90, 270, 0)).toEqual(['counterclockwise', 'counterclockwise'])
  })
})

describe('replaced', () => {
  // The List tab of an iPhone, recorded with the app at 270 (notch left) and replayed with it at 90: the same place in
  // the app is the other end of the framebuffer.
  const listTab = step('tap', {
    point: [0.11, 0.39],
    messages: [
      { at: 0, msg: { type: 'input:touch:start', sessionId: 's', payload: { x: 0.11, y: 0.39 } } },
      { at: 50, msg: { type: 'input:touch:end', sessionId: 's', requestId: 'r' } },
    ],
  })

  it('carries a tap to the same place in the app at the replay\'s turn', () => {
    const r = replaced(listTab, 270, 90) as Extract<RawStep, { kind: 'tap' }>
    expect(r.point.map((n) => +n.toFixed(4))).toEqual([0.89, 0.61])
    const start = r.messages[0]!.msg as { payload: { x: number; y: number } }
    expect([start.payload.x, start.payload.y].map((n) => +n.toFixed(4))).toEqual([0.89, 0.61])
    expect(r.messages[1]).toEqual(listTab.messages[1])
  })

  it('carries a swipe\'s ends and moves, and a pinch\'s fingers', () => {
    const swipe = step('swipe', {
      from: [0.8, 0.5], to: [0.3, 0.38],
      messages: [
        { at: 0, msg: { type: 'input:touch:start', sessionId: 's', payload: { x: 0.8, y: 0.5 } } },
        { at: 20, msg: { type: 'input:touch:move', sessionId: 's', payload: { x: 0.3, y: 0.38 } } },
      ],
    })
    const r = replaced(swipe, 90, 270) as Extract<RawStep, { kind: 'swipe' }>
    expect([...r.from, ...r.to].map((n) => +n.toFixed(4))).toEqual([0.2, 0.5, 0.7, 0.62])
    expect((r.messages[1]!.msg as { payload: { x: number } }).payload.x).toBeCloseTo(0.7)
    const pinch = step('pinch', {
      start: [[0.4, 0.4], [0.6, 0.6]], end: [[0.3, 0.2], [0.7, 0.8]],
      messages: [{ at: 0, msg: { type: 'input:pinch:start', sessionId: 's', payload: { f0: { x: 0.4, y: 0.4 }, f1: { x: 0.6, y: 0.6 } } } }],
    })
    const p = replaced(pinch, 90, 270) as Extract<RawStep, { kind: 'pinch' }>
    expect(p.end.flat().map((n) => +n.toFixed(4))).toEqual([0.7, 0.8, 0.3, 0.2])
    expect((p.messages[0]!.msg as { payload: { f0: { x: number } } }).payload.f0.x).toBeCloseTo(0.6)
  })

  it('leaves a step as it is where it cannot or need not carry it', () => {
    expect(replaced(listTab, 270, 270)).toBe(listTab)
    expect(replaced(listTab, undefined, 90)).toBe(listTab)
    expect(replaced(listTab, 270, undefined)).toBe(listTab)
    // Upright against sideways is another layout: no point in one is the same element in the other.
    expect(replaced(listTab, 270, 0)).toBe(listTab)
    expect(replaced({ ...listTab, space: 'frame' } as RawStep, 270, 90).messages).toBe(listTab.messages)
  })
})
