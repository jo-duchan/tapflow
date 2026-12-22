import { describe, it, expect } from 'vitest'
import { observerReachResults } from '../observerReach'

// The app's reach answer (#1505 PR C) is trusted entry by entry: anything it cannot vouch for is the runner's.
describe('observerReachResults', () => {
  const FRAME = { x: 0.1, y: 0.2, width: 0.5, height: 0.05 }

  it('takes reachable, offscreen and missing as the app gave them', () => {
    expect(observerReachResults([
      { state: 'reachable', point: [0.3, 0.22], atCentre: 1, frame: FRAME },
      { state: 'reachable', point: [0.3, 0.22], atCentre: false, frame: FRAME },
      { state: 'offscreen' },
      { state: 'missing', candidates: 2 },
    ], 4)).toEqual([
      { state: 'reachable', point: [0.3, 0.22], atCentre: true, frame: FRAME },
      { state: 'reachable', point: [0.3, 0.22], atCentre: false, frame: FRAME },
      { state: 'offscreen' },
      { state: 'missing', candidates: 2 },
    ])
  })

  it('leaves to the runner what the app handed back, and what the runner alone decides', () => {
    expect(observerReachResults([
      { state: 'runner', why: 'covered' },
      { state: 'occluded' },
      { state: 'unknown', reason: 'x' },
      null,
    ], 4)).toEqual([undefined, undefined, undefined, undefined])
  })

  it.each([
    ['a point of one coordinate', { state: 'reachable', point: [0.3], atCentre: true, frame: FRAME }],
    ['a point that is not a number', { state: 'reachable', point: [0.3, null], atCentre: true, frame: FRAME }],
    ['no frame', { state: 'reachable', point: [0.3, 0.2], atCentre: true }],
    ['a frame side missing', { state: 'reachable', point: [0.3, 0.2], atCentre: true, frame: { x: 0, y: 0, width: 1 } }],
    ['a point off the screen', { state: 'reachable', point: [1.2, 0.2], atCentre: true, frame: FRAME }],
    ['a frame of no width', { state: 'reachable', point: [0.3, 0.2], atCentre: true, frame: { ...FRAME, width: 0 } }],
    ['atCentre not a boolean', { state: 'reachable', point: [0.3, 0.2], atCentre: 2, frame: FRAME }],
    ['candidates not a count', { state: 'missing', candidates: -1 }],
    ['candidates absent', { state: 'missing' }],
  ])('leaves to the runner an entry with %s', (_, entry) => {
    expect(observerReachResults([entry], 1)).toEqual([undefined])
  })

  it('leaves every target to the runner when the list is not one entry per target', () => {
    expect(observerReachResults([{ state: 'offscreen' }], 2)).toEqual([undefined, undefined])
  })
})
