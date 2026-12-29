import { describe, it, expect, vi } from 'vitest'
import type { UIElement } from '@tapflowio/agent-core'
import { looksByShape, type StepExpect } from '../effect.js'
import { agreeEffects } from '../capture/index.js'
import { runFlow, type FlowDriver } from '../engine.js'
import { parseFlow, type Step } from '../schema.js'

// #1460: a check whose number differed between Match and Verify. Verify looks for Match's anchors by shape, so the person
// can be offered to keep one with its numbers ignored.
const el = (label: string, over: Partial<UIElement> = {}): UIElement => ({
  role: 'text', label, enabled: true, frame: { x: 0.1, y: 0.1, width: 0.3, height: 0.05 }, ...over,
})
const cart = { text: 'Cart 5', role: 'text' }

describe('looksByShape', () => {
  it('finds a number the touch changed in place', () => {
    expect(looksByShape([cart], { before: [el('Cart 5')], after: [el('Cart 6')], confirm: [el('Cart 6')] }))
      .toEqual([{ anchor: cart, labels: ['Cart 6'], byItself: false, inPlace: true, movedOn: 0, ticks: false }])
  })

  it('finds one that is new on the screen, and tells it from one changed in place', () => {
    expect(looksByShape([cart], { before: [], after: [el('Cart 6')], confirm: [el('Cart 6')] })[0]).toMatchObject({ inPlace: false, byItself: false })
  })

  it('sees nothing when the touch changed nothing, or what it brought was gone a moment later', () => {
    expect(looksByShape([cart], { before: [el('Cart 6')], after: [el('Cart 6')], confirm: [el('Cart 6')] })).toEqual([])
    expect(looksByShape([cart], { before: [], after: [el('Cart 6')], confirm: [] })).toEqual([])
  })

  it('says a number moves by itself, a group separator arriving included', () => {
    const tick = looksByShape([cart], { before: [el('Cart 998')], after: [el('Cart 999')], confirm: [el('Cart 1,000')] })
    expect(tick[0]).toMatchObject({ labels: ['Cart 1,000'], byItself: true })
  })

  it('says so of one that moved between the last touch and this one, which a slow ticker does', () => {
    const reads = { before: [el('Cart 14')], after: [el('Cart 15')], confirm: [el('Cart 15')] }
    expect(looksByShape([cart], { ...reads, previous: [el('Cart 13')] })[0]).toMatchObject({ byItself: true })
    expect(looksByShape([cart], { ...reads, previous: [el('Cart 14')] })[0]).toMatchObject({ byItself: false })
    // Not on that screen at all: it came with a new screen, which is no movement.
    expect(looksByShape([cart], { ...reads, previous: [] })[0]).toMatchObject({ byItself: false })
  })

  it('takes a number that came late for the touch\'s only when one more read finds it still', () => {
    const late = { before: [el('Cart 5')], after: [el('Cart 5')], confirm: [el('Cart 6')] }
    expect(looksByShape([cart], { ...late, again: [el('Cart 6')] })[0]).toMatchObject({ labels: ['Cart 6'], byItself: false })
    expect(looksByShape([cart], { ...late, again: [el('Cart 7')] })[0]).toMatchObject({ byItself: true })
    expect(looksByShape([cart], late)[0]).toMatchObject({ byItself: true })
    // Back to what it was: it did not last.
    expect(looksByShape([cart], { ...late, again: [el('Cart 5')] })).toEqual([])
  })

  // Another effect that came late asks for the extra read; a number first seen there was confirmed by none (CodeRabbit, #1597).
  it('does not take a number only the extra read found for the touch\'s', () => {
    const reads = { before: [], after: [], confirm: [el('Saved')], again: [el('Saved'), el('Cart 6')] }
    expect(looksByShape([cart], reads)[0]).toMatchObject({ labels: ['Cart 6'], byItself: true })
  })

  it('looks only at elements the anchor may be shown on', () => {
    const other = el('Cart 6', { role: 'button' })
    expect(looksByShape([cart], { before: [], after: [other], confirm: [other] })).toEqual([])
  })
})

describe('agreeEffects with what the first look met by shape', () => {
  const tap: Step = { type: 'tapOn', selector: { text: '+' } }
  const loose = { ...cart, ignoreNumbers: true as const }
  const agree = (one: StepExpect | null, other: StepExpect | null, shown?: object[]) =>
    (agreeEffects({ steps: [tap] }, [one], [other], shown ? [shown as never] : undefined).steps[0] as { expect?: StepExpect }).expect

  it('keeps a check set to ignore numbers when the first look had no anchor of it, or none at all', () => {
    const saved = { text: 'Saved', role: 'text' }
    expect(agree(null, { appear: [loose] }, [cart])).toEqual({ appear: [loose] })
    expect(agree({ appear: [saved], gone: [saved] }, { appear: [loose, saved], gone: [saved] }, [cart])).toEqual({ appear: [saved, loose], gone: [saved] })
  })

  it('keeps nothing the person did not set, nothing the first look did not meet, and nothing twice', () => {
    expect(agree(null, { appear: [cart] }, [cart])).toBeUndefined()
    expect(agree(null, { appear: [loose] }, [])).toBeUndefined()
    expect(agree(null, { appear: [loose] })).toBeUndefined()
    expect(agree({ appear: [{ text: 'Cart 6', role: 'text' }] }, { appear: [loose] }, [cart])).toEqual({ appear: [loose] })
    const six = { text: 'Cart 6', role: 'text', ignoreNumbers: true as const }
    expect(agree(null, { appear: [loose, six] }, [cart, { text: 'Cart 6', role: 'text' }])).toEqual({ appear: [loose] })
  })
})

describe('a run asked to judge anchors by shape', () => {
  const plus = el('+', { role: 'button', frame: { x: 0.1, y: 0.6, width: 0.3, height: 0.05 } })
  // The screen by the reads since the tap: the settle wait makes three, the confirming read is the fourth.
  const run = async (shown: (n: number) => string, judge = true, more: (n: number) => UIElement[] = () => []) => {
    let now = 0
    let reads = 0
    let tapped = false
    const sleeps: number[] = []
    const clock = { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms } }
    const driver = {
      queryUITree: vi.fn(async () => (tapped ? [plus, el(shown(++reads)), ...more(reads)] : [plus, el('Cart 5')])),
      tap: vi.fn(async () => { tapped = true }),
    } as unknown as FlowDriver
    const flow = parseFlow('steps:\n  - tapOn: "+"\n', 'f.yaml')
    const result = await runFlow(flow, driver, {
      pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock,
      ...(judge ? { judgeByShape: new Map([[flow.steps[0]!, [cart]]]) } : {}),
    })
    return { step: result.steps[0]!, confirms: sleeps.filter((ms) => ms === 1500).length }
  }

  it('says what it saw, and leaves what it observed as it was', async () => {
    const { step, confirms } = await run(() => 'Cart 6')
    expect(step.byShape).toEqual([{ anchor: cart, labels: ['Cart 6'], byItself: false, inPlace: true, movedOn: 1, ticks: false }])
    expect(confirms).toBe(1)
    const plain = await run(() => 'Cart 6', false)
    expect(plain.step).not.toHaveProperty('byShape')
    expect(step.observed).toEqual(plain.step.observed)
  })

  it('reads once more for a number that came late, only when asked, and observes the same', async () => {
    const late = (n: number) => (n <= 3 ? 'Cart 5' : 'Cart 6')
    const { step, confirms } = await run(late)
    expect(step.byShape).toEqual([{ anchor: cart, labels: ['Cart 6'], byItself: false, inPlace: true, movedOn: 1, ticks: false }])
    expect(confirms).toBe(2)
    const plain = await run(late, false)
    expect(plain.confirms).toBe(1)
    expect(step.observed).toEqual(plain.step.observed)
  })

  // The read more is for the number alone: a toast that the first two agreed on is still what the touch did.
  it('does not hold the rest of what it observed to the read made for a number', async () => {
    const toast = el('Saved', { frame: { x: 0.1, y: 0.3, width: 0.3, height: 0.05 } })
    const { step, confirms } = await run((n) => (n <= 3 ? 'Cart 5' : 'Cart 6'), true, (n) => (n <= 4 ? [toast] : []))
    expect(confirms).toBe(2)
    expect(step.observed).toEqual({ appear: [{ text: 'Saved', role: 'text' }] })
  })

  it('tells a slow ticker by what it did since the touch before', async () => {
    const other = el('Other', { role: 'button', frame: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } })
    let taps = 0
    let now = 0
    // Each touch adds one, and `drift` more come between the two touches with no touch to bring them.
    const go = async (drift: number) => {
      taps = 0
      let readsAfterFirst = 0
      const driver = {
        queryUITree: vi.fn(async () => {
          if (taps === 1) readsAfterFirst++
          // Settle (3) and confirm (1) read the first touch's number; what comes next is the screen before the second.
          const n = 5 + taps + (readsAfterFirst > 4 || taps > 1 ? drift : 0)
          return [plus, other, el(`Cart ${n}`)]
        }),
        tap: vi.fn(async () => { taps++ }),
      } as unknown as FlowDriver
      const flow = parseFlow('steps:\n  - tapOn: "Other"\n  - tapOn: "+"\n', 'f.yaml')
      const result = await runFlow(flow, driver, {
        pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock: { now: () => now, sleep: async (ms) => { now += ms } },
        judgeByShape: new Map([[flow.steps[1]!, [cart]]]),
      })
      return result.steps[1]!.byShape?.[0]?.byItself
    }
    expect(await go(0)).toBe(false)
    expect(await go(1)).toBe(true)
  })

  // A 4 s ticker on Android: between the reads around a touch it stood still, and it was offered on every one. `at` is a
  // tap's point; `viewers` is what the screen shows after `done` taps, `undefined` for a screen without it.
  type Tap = string | [number, number]
  const ticking = async (taps: Tap[], viewers: (done: number, reads: number) => string[] = (n) => [`Viewers ${200 + n}`]) => {
    let done = 0
    let reads = 0
    let now = 0
    let cartNow = 5
    const buttons = ['+', 'A', 'B', 'C', 'D', 'E'].map((l, i) => el(l, { role: 'button', frame: { x: 0.1, y: 0.5 + i / 20, width: 0.3, height: 0.04 } }))
    const driver = {
      queryUITree: vi.fn(async () => [...buttons, el(`Cart ${cartNow}`), ...viewers(done, ++reads).map((l, i) => el(l, { frame: { x: 0.1, y: 0.3 + i / 20, width: 0.3, height: 0.04 } }))]),
      tap: vi.fn(async (_x: number, y: number) => { done++; reads = 0; if (y < 0.545) cartNow++ }),
    } as unknown as FlowDriver
    const flow = parseFlow(`steps:\n${taps.map((t) => `  - tapOn: ${JSON.stringify(t)}\n`).join('')}`, 'f.yaml')
    const result = await runFlow(flow, driver, {
      pollIntervalMs: 500, defaultTimeoutMs: 10_000, observeEffects: true, clock: { now: () => now, sleep: async (ms) => { now += ms } },
      judgeByShape: new Map([[flow.steps[0]!, [{ text: 'Viewers 190', role: 'text' }, { text: 'Cart 4', role: 'text' }]]]),
    })
    return Object.fromEntries(result.steps[0]!.byShape!.map((l) => [l.anchor.text!.split(' ')[0], [l.movedOn, l.ticks]]))
  }

  it('takes a number that moves on most of what is touched for a ticker, and leaves its look at the touch as it was', async () => {
    expect(await ticking(['+', 'A', 'B'])).toEqual({ Viewers: [3, true], Cart: [1, false] })
  })

  it('does not take one for it that one button moves, however often it is pressed, nor on two touches', async () => {
    expect(await ticking(['+', '+', '+', '+', 'A'])).toEqual({ Viewers: [2, false], Cart: [1, false] })
    expect((await ticking([[0.2, 0.51], [0.21, 0.52], [0.22, 0.53]]))['Cart']).toEqual([1, false])
  })

  it('goes by the touches it was on the screen for', async () => {
    const all: Tap[] = ['+', 'A', 'B', 'C', 'D', 'E']
    expect((await ticking(all, (n) => [`Viewers ${200 + Math.min(n, 3)}`]))['Viewers']).toEqual([3, false])
    expect((await ticking(all, (n) => (n <= 3 ? [`Viewers ${200 + n}`] : [])))['Viewers']).toEqual([3, true])
  })

  it('counts a tick between two touches, and not one label giving way to another in a list', async () => {
    // After the first touch it ticks only once a touch has been read (4 reads), before the next one is made.
    expect((await ticking(['+', 'A', 'B', 'C'], (n, reads) => [`Viewers ${200 + n + (n > 0 && reads > 4 ? 1 : 0)}`]))['Viewers']).toEqual([4, true])
    expect((await ticking(['+', 'A', 'B'], (n) => [`Viewers ${n}`, `Viewers ${n + 1}`]))['Viewers']).toEqual([0, false])
  })

  it('has no look when the touch did nothing', async () => {
    expect((await run(() => 'Cart 5')).step).not.toHaveProperty('byShape')
  })
})
