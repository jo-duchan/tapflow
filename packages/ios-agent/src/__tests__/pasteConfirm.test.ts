import { describe, expect, it } from 'vitest'
import type { ObserverRead } from '../AppObserver.js'
import { APP_READY_WAIT_MS, PASTE_CONFIRM_MS, pasteAndConfirm, pasteTargetOf } from '../pasteConfirm.js'

const FRAME = { x: 0, y: 0, width: 100, height: 30 }
const field = (value: string): ObserverRead => ({ kind: 'answer', keyboard: null, field: { identifier: 'email', placeholder: '', frame: FRAME, value } })
const secure: ObserverRead = { kind: 'answer', keyboard: null, field: { identifier: 'pw', placeholder: '', frame: FRAME, type: 'secure' } }
const silent: ObserverRead = { kind: 'silent' }
const away: ObserverRead = { kind: 'away' }

/** A fake clock and a read that answers from `script(t)` at time t; records when the chord went out. */
function harness(script: (t: number, pasted: number | null) => ObserverRead) {
  let t = 0
  let pastedAt: number | null = null
  let pastes = 0
  let reads = 0
  const deps = {
    read: async () => { reads++; return script(t, pastedAt) },
    paste: () => { pastes++; pastedAt = t },
    now: () => t,
    sleep: async (ms: number) => { t += ms },
  }
  return { deps, get pastes() { return pastes }, get pastedAt() { return pastedAt }, get reads() { return reads }, get t() { return t } }
}

describe('pasteTargetOf', () => {
  it('reads a non-secure value, and nothing comparable from a secure field', () => {
    expect(pasteTargetOf(field('a'))).toEqual({ kind: 'value', value: 'a' })
    expect(pasteTargetOf(secure)).toEqual({ kind: 'unchecked' })
    expect(pasteTargetOf({ kind: 'answer', keyboard: null, field: { reason: 'no-focus' } })).toEqual({ kind: 'unchecked' })
    expect(pasteTargetOf(silent)).toEqual({ kind: 'silent' })
    expect(pasteTargetOf(away)).toEqual({ kind: 'away' })
  })
})

describe('pasteAndConfirm', () => {
  const opts = { waitForApp: true, settleMs: 100, text: 'qa@x.test' }

  it('reports landed once the field changes, without waiting for the deadline', async () => {
    const h = harness((t, p) => field(p !== null && t >= p + 300 ? 'qa@x.test' : ''))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'landed', gaveUpWaiting: false })
    expect(h.pastes).toBe(1)
    expect(h.t).toBeLessThan(PASTE_CONFIRM_MS)
  })

  // #1398: a ⌘V sent while the app's main thread is busy is refused once its authentication expires.
  it('waits for a silent app to answer before sending the chord', async () => {
    const h = harness((t, p) => (t < 2_000 ? silent : field(p !== null ? 'x' : '')))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(h.pastedAt).toBeGreaterThanOrEqual(2_000)
    expect(r).toEqual({ outcome: 'landed', gaveUpWaiting: false })
  })

  it('pastes anyway once the wait runs out, and reports an app that never answers as unanswered', async () => {
    const h = harness(() => silent)
    const r = await pasteAndConfirm(h.deps, opts)
    expect(h.pastedAt).toBeGreaterThanOrEqual(APP_READY_WAIT_MS)
    expect(h.pastes).toBe(1)
    expect(r).toEqual({ outcome: 'unanswered', gaveUpWaiting: true })
  })

  it('after giving up, leaves an app that left the front unchecked, not unanswered', async () => {
    const h = harness((t, p) => (p === null ? silent : away))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'unchecked', gaveUpWaiting: true })
  })

  it('after giving up, leaves a secure field the app answers for unchecked', async () => {
    const h = harness((t, p) => (p === null ? silent : secure))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'unchecked', gaveUpWaiting: true })
  })

  // Measured once on iOS 27.0: the app stayed busy for 8 s, past the wait. Its value before the chord is unknown, so the
  // text is looked for.
  it('after giving up, reports landed when the app answers with the text in the field', async () => {
    const h = harness((t, p) => (p === null || t < p + 1_000 ? silent : field('qa@x.test')))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'landed', gaveUpWaiting: true })
  })

  it('after giving up, reports not-landed when the app answers without the text', async () => {
    const h = harness((t, p) => (p === null || t < p + 1_000 ? silent : field('')))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'not-landed', gaveUpWaiting: true })
    expect(h.pastes).toBe(1)
  })

  it('does not wait for an app the observer has never answered for', async () => {
    const h = harness(() => silent)
    const r = await pasteAndConfirm(h.deps, { ...opts, waitForApp: false })
    expect(h.pastedAt).toBe(0)
    expect(h.reads).toBe(1)
    expect(r).toEqual({ outcome: 'unchecked', gaveUpWaiting: false })
  })

  it('does not wait for an app that is not in front', async () => {
    const h = harness(() => away)
    const r = await pasteAndConfirm(h.deps, opts)
    expect(h.pastedAt).toBe(0)
    expect(r.outcome).toBe('unchecked')
  })

  it('does not watch a secure field: it waits the settle time and leaves it unchecked', async () => {
    const h = harness(() => secure)
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r.outcome).toBe('unchecked')
    expect(h.reads).toBe(1)
    expect(h.t).toBe(100)
  })

  it('reports not-landed when a readable field stays the same, and never sends the chord twice', async () => {
    const h = harness(() => field('before'))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'not-landed', gaveUpWaiting: false })
    expect(h.pastes).toBe(1)
    expect(h.t).toBeGreaterThanOrEqual(PASTE_CONFIRM_MS)
  })

  // CodeRabbit on #1405: a first read queued behind others can take the whole wait, so the loop never runs.
  it('counts a first read that outlasts the wait as having waited', async () => {
    const h = harness(() => silent)
    h.deps.read = (orig => async () => { const r = await orig(); if (h.reads === 1) await h.deps.sleep(APP_READY_WAIT_MS); return r })(h.deps.read)
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'unanswered', gaveUpWaiting: true })
  })

  it('reports an app that answered before the chord and nothing after it as unanswered', async () => {
    const h = harness((t, p) => (p === null ? field('') : silent))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'unanswered', gaveUpWaiting: false })
  })

  // A capture replay's `replace` step selects all and pastes: over a field already holding the text, nothing changes.
  it('leaves a field that already held exactly the text unchecked when it does not change', async () => {
    const h = harness(() => field('qa@x.test'))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'unchecked', gaveUpWaiting: false })
  })

  it('still reports landed when a field that held the text gets it again', async () => {
    const h = harness((t, p) => field(p === null ? 'qa@x.test' : 'qa@x.testqa@x.test'))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r.outcome).toBe('landed')
  })

  it('keeps watching through reads the app does not answer after the chord', async () => {
    const h = harness((t, p) => (p === null ? field('') : t < p + 1_000 ? silent : field('typed')))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r.outcome).toBe('landed')
  })
})

// F8: a field that refuses paste drops the chord (measured on iOS 26.5 with the UIKit sample's "Code" field), so the
// observer's `paste: false` is read before it, and the chord is not sent.
describe('a field that refuses paste', () => {
  const opts = { waitForApp: true, settleMs: 100, text: '1234' }
  const refusing = (extra: Record<string, unknown>, secureField = false): ObserverRead => ({
    kind: 'answer', keyboard: null,
    field: { identifier: 'code', placeholder: '', frame: FRAME, ...(secureField ? { type: 'secure' } : { value: '' }), ...extra },
  })

  it('reads as refused only with text on the pasteboard, and never from an observer without the fields', () => {
    expect(pasteTargetOf(refusing({ paste: false, pasteboardHasText: true }))).toEqual({ kind: 'refused', value: '' })
    expect(pasteTargetOf(refusing({ paste: false, pasteboardHasText: true }, true))).toEqual({ kind: 'refused' })
    // UIKit answers no to paste with nothing on the pasteboard: the agent's text not yet seen by the app.
    expect(pasteTargetOf(refusing({ paste: false, pasteboardHasText: false }))).toEqual({ kind: 'value', value: '' })
    expect(pasteTargetOf(refusing({ paste: false }))).toEqual({ kind: 'value', value: '' })
    expect(pasteTargetOf(refusing({ paste: true, pasteboardHasText: true }))).toEqual({ kind: 'value', value: '' })
    expect(pasteTargetOf(refusing({ paste: 0, pasteboardHasText: 1 }))).toEqual({ kind: 'value', value: '' })
    expect(pasteTargetOf(refusing({ paste: false, pasteboardHasText: 1 }))).toEqual({ kind: 'value', value: '' })
  })

  it('does not send the chord, and spends no confirm window', async () => {
    const h = harness(() => refusing({ paste: false, pasteboardHasText: true }))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'refused', gaveUpWaiting: false })
    expect(h.pastes).toBe(0)
    expect(h.t).toBe(0)
  })

  it('waits for a busy app, and decides from its answer', async () => {
    const h = harness((t) => (t < 1_000 ? silent : refusing({ paste: false, pasteboardHasText: true })))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'refused', gaveUpWaiting: false })
    expect(h.pastes).toBe(0)
  })

  // Pre-PR review: an app busy past the wait answers after the chord; left unchecked, that was a done with nothing typed.
  it('reports a refusal first seen after the chord as not landed, not unchecked: the chord was sent', async () => {
    const h = harness((t, p) => (p === null ? silent : refusing({ paste: false, pasteboardHasText: true }, true)))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'not-landed', gaveUpWaiting: true })
    expect(h.pastes).toBe(1)
  })

  // A field that refuses paste once the paste filled it: the paste landed, and typing it again would type it twice.
  it('reports a paste that filled a field which then refuses paste as landed', async () => {
    const h = harness((t, p) => (p === null
      ? refusing({ paste: true, pasteboardHasText: true })
      : refusing({ paste: false, pasteboardHasText: true, value: '1234' })))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'landed', gaveUpWaiting: false })
    expect(h.pastes).toBe(1)
  })

  it('sends the chord as before when the pasteboard is not seen yet', async () => {
    const h = harness((t, p) => refusing({ paste: false, pasteboardHasText: false, value: p !== null ? '1234' : '' }))
    const r = await pasteAndConfirm(h.deps, opts)
    expect(r).toEqual({ outcome: 'landed', gaveUpWaiting: false })
    expect(h.pastes).toBe(1)
  })
})
