import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UIElement } from '@tapflowio/agent-core'
import type { KeyboardState } from '@tapflowio/protocol'
import type { CaptureEntry, CapturedMessage } from '@tapflowio/protocol/capture'
import {
  cutsShort, cutShort, CUT_SHORT_MS,
  askedValues, segment, defaultRange, rangeWarnings, stepsBeforeRange, matchStep, reachQuestions, toFlowSteps, flowSteps, flowToYaml, anchorsToYaml, rawStepLabel, capturedStepLabel,
  recordedTarget, recordedSelector, scrollDirectionOf, replayStep, noResponseTaps, leaveOut, retryCandidates, dropRetried, madeMidTransition,
  withoutSecretNames,
  type MatchContext, type RawStep, type CapturedStep,
  reportedTap,
} from '../capture/index.js'
import type { Step } from '../schema.js'
import type { TouchLanding, TouchObservation } from '@tapflowio/protocol'
import { parseFlow } from '../schema.js'
import { matchSelector } from '../selector.js'

// A recording as the relay keeps it: messages stamped with its clock, acks after the inputs they answer.
class Rec {
  entries: CaptureEntry[] = []
  t = 1000
  private n = 0
  at(ms: number): this { this.t = ms; return this }
  wait(ms: number): this { this.t += ms; return this }
  msg(msg: CapturedMessage, ok?: boolean): this {
    this.entries.push({ at: this.t, kind: 'input', msg })
    const id = 'requestId' in msg ? msg.requestId : undefined
    if (ok !== undefined && id) this.entries.push({ at: this.t + 5, kind: 'ack', requestId: id, ok })
    return this
  }
  id(): string { return `r${++this.n}` }
  chrome(chrome: unknown): this { this.entries.push({ at: this.t, kind: 'chrome', chrome }); return this }
  touch(path: Array<[number, number]>, opts: { holdMs?: number; stepMs?: number; ok?: boolean; space?: 'frame' } = {}): this {
    const [first, ...moves] = path
    const space = opts.space ? { space: opts.space } : {}
    this.msg({ type: 'input:touch:start', sessionId: 's', payload: { x: first![0], y: first![1], ...space } })
    this.wait(opts.holdMs ?? 0)
    for (const [x, y] of moves) this.wait(opts.stepMs ?? 16).msg({ type: 'input:touch:move', sessionId: 's', payload: { x, y, ...space } })
    return this.wait(opts.stepMs ?? 60).msg({ type: 'input:touch:end', sessionId: 's', requestId: this.id() }, opts.ok ?? true)
  }
  key(code: string, modifiers = 0, ok = true): this {
    return this.wait(120).msg({ type: 'input:key', sessionId: 's', requestId: this.id(), payload: { code, modifiers } }, ok)
  }
  type(text: string): this {
    for (const ch of text) {
      if (/[a-z]/.test(ch)) this.key(`Key${ch.toUpperCase()}`)
      else if (/[A-Z]/.test(ch)) this.key(`Key${ch}`, 0x02)
      else if (/[0-9]/.test(ch)) this.key(`Digit${ch}`)
      else if (ch === ' ') this.key('Space')
      else if (ch === '@') this.key('Digit2', 0x02)
      else if (ch === '.') this.key('Period')
      else throw new Error(`no key for ${ch}`)
    }
    return this
  }
  launch(buildId = 7): this { return this.wait(100).msg({ type: 'app:launch', sessionId: 's', requestId: this.id(), buildId }, true) }
  install(buildId = 7): this { return this.wait(100).msg({ type: 'app:install', sessionId: 's', requestId: this.id(), buildId }, true) }
  steps(): RawStep[] { return segment(this.entries) }
  /** The app's report of the last touch (record-time observation), keyed by its end as the relay keeps it. */
  touched(touched: Omit<TouchObservation, 'point'>): this {
    const end = [...this.entries].reverse().find((e) => e.kind === 'input' && e.msg.type === 'input:touch:end')
    const requestId = end && end.kind === 'input' && 'requestId' in end.msg ? end.msg.requestId! : ''
    this.entries.push({ at: this.t + 10, kind: 'touched', requestId, touched: { point: { x: 0, y: 0 }, ...touched } })
    return this
  }
  /** The agent could not read what the last touch hit. */
  missed(): this {
    const end = [...this.entries].reverse().find((e) => e.kind === 'input' && e.msg.type === 'input:touch:end')
    this.entries.push({ at: this.t + 10, kind: 'missed', requestId: end && end.kind === 'input' && 'requestId' in end.msg ? end.msg.requestId! : '' })
    return this
  }
  /** Where the agent saw the last touch go down (#1214), keyed by its end as the relay keeps it. */
  landed(on: TouchLanding['on'], id?: string): this {
    const end = [...this.entries].reverse().find((e) => e.kind === 'input' && e.msg.type === 'input:touch:end')
    const requestId = end && end.kind === 'input' && 'requestId' in end.msg ? end.msg.requestId! : ''
    this.entries.push({ at: this.t + 5, kind: 'landed', requestId, landed: id ? { on, id } : { on } })
    return this
  }
}

const el = (over: Partial<UIElement>): UIElement => ({
  role: 'button', label: '', enabled: true, frame: { x: 0, y: 0, width: 1, height: 1 }, ...over,
})
const SCREEN = el({ role: 'other', label: '' })
const ctxOf = (tree: UIElement[], extra: Partial<MatchContext> = {}): MatchContext => ({ tree: [SCREEN, ...tree], ...extra })

describe('segment: a recording as the actions a person took', () => {
  it('reads a quick touch as a tap, and a held one as a long press with its length', () => {
    const steps = new Rec().touch([[0.4, 0.6]], { stepMs: 80 }).wait(500).touch([[0.4, 0.6]], { stepMs: 900 }).steps()
    expect(steps.map((s) => s.kind)).toEqual(['tap', 'longPress'])
    expect(steps[0]).toMatchObject({ point: [0.4, 0.6], outcome: 'landed' })
    expect(steps[1]).toMatchObject({ durationMs: 900 })
  })

  it('reads movement as a swipe ending where the last move was, since the end carries no point', () => {
    const [s] = new Rec().touch([[0.5, 0.8], [0.5, 0.6], [0.5, 0.3]]).steps()
    expect(s).toMatchObject({ kind: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3] })
  })

  it('reads a thinned flick, with only its last move left, as a swipe', () => {
    // The relay's budget keeps a gesture's start and last move.
    const [s] = new Rec().touch([[0.5, 0.8], [0.5, 0.2]]).steps()
    expect(s).toMatchObject({ kind: 'swipe', to: [0.5, 0.2] })
  })

  it('keeps a tremble under the dashboard\'s drag threshold a tap', () => {
    const [s] = new Rec().touch([[0.5, 0.5], [0.51, 0.505]]).steps()
    expect(s!.kind).toBe('tap')
  })

  it('reads a hold and then a move as a drag after a long press', () => {
    const [s] = new Rec().touch([[0.5, 0.5], [0.5, 0.7]], { holdMs: 700 }).steps()
    expect(s!.kind).toBe('holdDrag')
  })

  it('drops a cancelled touch: the app saw no tap', () => {
    const r = new Rec()
    r.msg({ type: 'input:touch:start', sessionId: 's', payload: { x: 0.5, y: 0.5 } }).msg({ type: 'input:touch:cancel', sessionId: 's' })
    expect(r.steps()).toEqual([])
  })

  it('marks an input the device refused', () => {
    const [s] = new Rec().touch([[0.5, 0.5]], { ok: false }).steps()
    expect(s!.outcome).toBe('refused')
  })

  it('reads a pinch from its first and last fingers', () => {
    const r = new Rec()
    r.msg({ type: 'input:pinch:start', sessionId: 's', payload: { f0: { x: 0.45, y: 0.5 }, f1: { x: 0.55, y: 0.5 } } })
      .wait(16).msg({ type: 'input:pinch:move', sessionId: 's', payload: { f0: { x: 0.4, y: 0.5 }, f1: { x: 0.6, y: 0.5 } } })
      .wait(300).msg({ type: 'input:pinch:end', sessionId: 's', requestId: 'p' }, true)
    expect(r.steps()[0]).toMatchObject({ kind: 'pinch', start: [[0.45, 0.5], [0.55, 0.5]], end: [[0.4, 0.5], [0.6, 0.5]], durationMs: 316 })
  })

  it('types a run of character keys as one text, shift included', () => {
    const [s] = new Rec().type('hI 2').steps()
    expect(s).toMatchObject({ kind: 'text', text: 'hI 2' })
  })

  it('cuts a run at a key that types nothing, so each piece is judged by its own field', () => {
    // Email, Tab, password: one run would put the password into the email field's verdict.
    const steps = new Rec().type('a@b.co').key('Tab').type('hunter').steps()
    expect(steps.map((s) => s.kind === 'text' ? `text:${s.text}` : s.kind === 'key' ? `key:${s.code}` : s.kind))
      .toEqual(['text:a@b.co', 'key:Tab', 'text:hunter'])
  })

  it('cuts a run at a pause, and keeps a chord out of it', () => {
    const steps = new Rec().type('ab').wait(3000).type('cd').wait(11_000).type('ef').key('KeyA', 0x08).steps()
    expect(steps.map((s) => s.kind === 'text' ? s.text : s.kind)).toEqual(['abcd', 'ef', 'key'])
  })

  it('never reads Caps Lock as upper case, and keeps a Caps Lock nothing followed', () => {
    // Measured on iOS 26.5 with Korean and English keyboards: Caps Lock switched the language, `aㅠc`, not the case.
    const steps = new Rec().key('CapsLock').key('KeyA').key('KeyB', 0x02).key('CapsLock').key('KeyC').key('Tab')
      .key('CapsLock').key('Enter').steps()
    expect(steps.map((s) => s.kind === 'text' ? s.text : s.kind === 'key' ? s.code : s.kind)).toEqual(['aBc', 'Tab', 'CapsLock', 'Enter'])
  })

  describe('typing into one field, as the relay read it (#1135)', () => {
    const email = { identifier: 'form.email', placeholder: 'Email', frame: { x: 0, y: 0, width: 1, height: 1 }, secure: false }
    /** The relay's reads: which field just after the first key, and what it holds `pauseMs` after the last. */
    const read = (r: Rec, phase: 'focus' | 'value', field: typeof email & { value?: string } | null, answerMs = 40, reason?: 'secure') => {
      const requestedAt = r.t
      r.entries.push({ at: requestedAt + answerMs, kind: 'field', phase, requestedAt, field, ...(reason ? { reason } : {}) })
      return r
    }
    const texts = (r: Rec) => r.steps().filter((s) => s.kind === 'text' || s.kind === 'key')
      .map((s) => s.kind === 'text' ? `${s.replace ? '=' : ''}${s.text}${s.fieldRead ? `?${s.fieldRead}` : ''}` : s.kind === 'key' ? s.code : '')

    it('makes the runs and edit keys typed into one field one step with the value the field held', () => {
      // `ab`, Backspace, Hangul typed as keys: the field holds what the device's IME made of them, which the keys cannot say.
      const r = new Rec().key('KeyA')
      read(r, 'focus', { ...email, value: 'a' }).key('KeyB').key('Backspace').key('KeyD').key('KeyK').key('KeyS').wait(700)
      read(r, 'value', { ...email, value: 'a안' })
      r.wait(500).key('Tab')
      const steps = r.steps()
      expect(texts(r)).toEqual(['=a안', 'Tab'])
      expect(steps[0]!.messages).toHaveLength(6)
    })

    // 1b-3b: the merged step keeps the key its picture is under, the run's first key.
    it('keys the merged step by the run\'s first key', () => {
      const r = new Rec().key('KeyA')
      read(r, 'focus', { ...email, value: 'a' }).key('KeyB').wait(700)
      read(r, 'value', { ...email, value: 'ab' })
      const [step] = r.steps()
      expect(step).toMatchObject({ kind: 'text', text: 'ab', replace: true, thumbnailKey: 'r1' })
    })

    it('goes on through Caps Lock, which switches the keyboard\'s language and types nothing', () => {
      // A text run takes Caps Lock in, so one read after the run covers both languages.
      const r = new Rec().key('KeyD')
      read(r, 'focus', email).key('KeyK').key('KeyS').key('CapsLock').key('KeyH').key('KeyI').wait(700)
      read(r, 'value', { ...email, value: '안hi' })
      r.wait(500).key('Tab')
      expect(texts(r)).toEqual(['=안hi', 'Tab'])
    })

    it('says which field the typing went into, for a replay that has to focus it', () => {
      const r = new Rec().key('KeyA')
      read(r, 'focus', email).wait(700)
      read(r, 'value', { ...email, value: 'a' })
      r.wait(500).key('Tab')
      expect(r.steps()[0]).toMatchObject({ kind: 'text', text: 'a', field: 'form.email' })
    })

    // #1140: a password on the soft keyboard was dropped as keys, and the flow had no password step.
    it('makes a password typed on the soft keyboard one secret step whose value is asked, with nothing to start from after a soft key', () => {
      const pw = { ...email, identifier: 'form.password', secure: true }
      const r = new Rec().launch()
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: { shown: true, rect: { x: 0, y: 0.6, width: 1, height: 0.4 } }, settled: true })
      r.wait(100).key('KeyA')
      read(r, 'focus', pw, 40, 'secure')
      r.wait(100).touch([[0.3, 0.8]])
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: { shown: true, rect: { x: 0, y: 0.6, width: 1, height: 0.4 } }, settled: true })
      r.wait(700)
      read(r, 'value', pw, 40, 'secure')
      r.wait(500).key('Tab')
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['launch', 'text', 'key'])
      expect(steps[1]).toMatchObject({ kind: 'text', text: '', askValue: true, fieldRead: 'secure', field: 'form.password' })
      expect(askedValues(steps, { start: 0, end: 3 })).toEqual([1])
      expect(askedValues(steps, { start: 2, end: 3 })).toEqual([])
    })

    // iOS E2E: typed on the soft keyboard, deleted, tapped the field, typed again on the computer's keyboard. Replayed
    // as two steps, the asked value and the later keys were typed one after the other.
    it('makes a password field typed into again one asked secret where the typing ended, starting from the later keys', () => {
      const pw = { ...email, identifier: 'form.password', secure: true }
      const up = { shown: true as const, rect: { x: 0, y: 0.6, width: 1, height: 0.4 } }
      const r = new Rec().launch()
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: up, settled: true })
      r.wait(100).touch([[0.3, 0.8]])
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: up, settled: true })
      read(r, 'focus', pw, 40, 'secure').wait(700)
      read(r, 'value', pw, 40, 'secure')
      r.wait(500).touch([[0.5, 0.2]])
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: { shown: false }, settled: true })
      r.wait(300).key('KeyE')
      read(r, 'focus', pw, 40, 'secure').key('Backspace').key('KeyA').key('KeyB').wait(700)
      read(r, 'value', pw, 40, 'secure')
      r.wait(500).key('Tab')
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['launch', 'tap', 'text', 'key'])
      expect(steps[2]).toMatchObject({ kind: 'text', text: 'ab', askValue: true, replace: true, field: 'form.password' })
      // Dated by the last typing (⌫ cut it from the E), so pictured by it too: the first typing's screen is before the tap.
      const keyA = r.entries.find((e) => e.kind === 'input' && e.msg.type === 'input:key' && e.msg.payload.code === 'KeyA')
      expect(keyA?.at).toBe(steps[2]!.at)
      expect(steps[2]!.thumbnailKey).toBe(keyA?.kind === 'input' && 'requestId' in keyA.msg ? keyA.msg.requestId : 'missing')
    })

    // Review: helpers for a password typed on the soft keyboard (a tap on a key) and on the computer's.
    const UP = { shown: true as const, rect: { x: 0, y: 0.6, width: 1, height: 0.4 } }
    const softKey = (r: Rec) => {
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: UP, settled: true })
      r.wait(100).touch([[0.3, 0.8]])
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: UP, settled: true })
      return r
    }
    const pw = (placeholder = 'Password') => ({ ...email, identifier: 'form.password', placeholder, secure: true })

    it('keeps a tap that is not a way back into the field where it was, outside the merged password', () => {
      const r = new Rec().launch()
      softKey(r)
      read(r, 'focus', pw(), 40, 'secure').wait(700)
      read(r, 'value', pw(), 40, 'secure')
      r.wait(500).touch([[0.5, 0.5]])          // Sign in
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: { shown: false }, settled: true })
      r.wait(500).touch([[0.5, 0.2]])          // back into the field
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: UP, settled: true })
      softKey(r)
      read(r, 'focus', pw(), 40, 'secure').wait(700)
      read(r, 'value', pw(), 40, 'secure')
      r.wait(500).key('Tab')
      expect(r.steps().map((s) => s.kind)).toEqual(['launch', 'text', 'tap', 'tap', 'text', 'key'])
    })

    it('keeps a password and its confirmation apart though they share an identifier', () => {
      const r = new Rec().launch()
      softKey(r)
      read(r, 'focus', pw('Password'), 40, 'secure').wait(700)
      read(r, 'value', pw('Password'), 40, 'secure')
      r.wait(500).touch([[0.5, 0.3]])
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard: UP, settled: true })
      softKey(r)
      read(r, 'focus', pw('Confirm'), 40, 'secure').wait(700)
      read(r, 'value', pw('Confirm'), 40, 'secure')
      r.wait(500).key('Tab')
      expect(r.steps().filter((s) => s.kind === 'text' && s.askValue)).toHaveLength(2)
    })

    it('starts the asked value from the computer\'s keys after the last soft key, Backspace applied', () => {
      const r = new Rec().launch()
      softKey(r)
      read(r, 'focus', pw(), 40, 'secure')
      r.key('KeyA').key('KeyB').key('KeyX').key('Backspace').key('KeyC').wait(700)
      read(r, 'value', pw(), 40, 'secure')
      r.wait(500).key('Tab')
      expect(r.steps().find((s) => s.kind === 'text')).toMatchObject({ text: 'abc', askValue: true })
    })

    it('leaves a password typed twice on the computer\'s keyboard as it was typed', () => {
      const r = new Rec().key('KeyA')
      read(r, 'focus', pw(), 40, 'secure').wait(700)
      read(r, 'value', pw(), 40, 'secure')
      r.wait(500).touch([[0.5, 0.2]])
      r.wait(300).key('KeyB')
      read(r, 'focus', pw(), 40, 'secure').wait(700)
      read(r, 'value', pw(), 40, 'secure')
      r.wait(500).key('Tab')
      expect(r.steps().filter((s) => s.kind === 'text').map((s) => s.kind === 'text' && s.text)).toEqual(['a', 'b'])
    })

    it('asks nothing for a password typed only on the computer\'s keyboard', () => {
      const pw = { ...email, identifier: 'form.password', secure: true }
      const r = new Rec().key('KeyA')
      read(r, 'focus', pw, 40, 'secure').key('KeyB').wait(700)
      read(r, 'value', pw, 40, 'secure')
      r.wait(500).key('Tab')
      expect(r.steps().some((s) => s.kind === 'text' && s.askValue)).toBe(false)
    })

    it('keeps no read that raced an input: one answered after the next input, or asked before the last', () => {
      const late = new Rec().key('KeyA')
      read(late, 'focus', email).wait(700)
      read(late, 'value', { ...email, value: 'a' }, 400)
      late.wait(100).key('Tab')
      expect(texts(late)).toEqual(['a?unread', 'Tab'])

      const early = new Rec().key('KeyA')
      read(early, 'focus', email).wait(700)
      read(early, 'value', { ...email, value: 'a' })
      early.wait(100).key('KeyB').wait(700)
      read(early, 'value', { ...email, value: 'ab' })
      expect(texts(early)).toEqual(['=ab'])

      // Asked just before the last key, answered after it: it may not have seen that key.
      const straddled = new Rec().key('KeyA')
      read(straddled, 'focus', email).wait(700)
      read(straddled, 'value', { ...email, value: 'a' }, 300)
      straddled.wait(100).key('KeyB')
      expect(texts(straddled)).toEqual(['ab?unread'])
    })

    it('takes no value from a field other than the one typed into, or an empty one', () => {
      const moved = new Rec().key('KeyA')
      read(moved, 'focus', email).key('KeyB').wait(700)
      // A one-time-code field moved focus on by itself: the read is of the next box.
      read(moved, 'value', { ...email, identifier: 'otp.2', value: '3' })
      expect(texts(moved)).toEqual(['ab?unread'])

      const emptied = new Rec().key('KeyA')
      read(emptied, 'focus', email).wait(700)
      read(emptied, 'value', { ...email, value: '' })
      expect(texts(emptied)).toEqual(['a?unread'])
    })

    it('ends a field at a key that is not an edit, so a read after it says nothing about the typing before', () => {
      const r = new Rec().key('KeyA')
      read(r, 'focus', email).key('Escape').key('KeyB')
      // No focus read for the second run (the relay asks again after Escape, Tab, Enter and chords, so this is a read
      // that failed): its field is unknown, so it is unread, not a silent guess.
      r.wait(700)
      read(r, 'value', { ...email, value: 'ab' })
      expect(texts(r)).toEqual(['a?unread', 'Escape', 'b?unread'])
    })

    it('ends a field at Enter and Tab, which move or submit it', () => {
      const r = new Rec().key('KeyA')
      read(r, 'focus', email).wait(700)
      read(r, 'value', { ...email, value: 'a' })
      r.wait(100).key('Enter').key('KeyB')
      read(r, 'focus', null).wait(700)
      expect(texts(r)).toEqual(['=a', 'Enter', 'b?unread'])
    })

    it('says a secure field was not read rather than unread, and leaves typing alone where nothing reads fields', () => {
      const secret = new Rec().key('KeyA')
      read(secret, 'focus', { ...email, secure: true }, 40, 'secure').wait(700)
      expect(texts(secret)).toEqual(['a?secure'])
      // Android: its agent names no field-value capability, so the relay reads nothing and the keys are the text.
      expect(texts(new Rec().key('KeyA').key('Backspace').key('KeyB'))).toEqual(['a', 'Backspace', 'b'])
    })
  })

  it('leaves a key the device refused out of the text and out of the replay', () => {
    // A refusal can be transient (the input channel still starting): sent again, it would land and type a letter the
    // flow does not have.
    const [s] = new Rec().key('KeyA').key('KeyB', 0, false).key('KeyC').steps()
    expect(s).toMatchObject({ kind: 'text', text: 'ac' })
    expect(s!.messages).toHaveLength(2)
  })

  it('pairs a button\'s down and up, the way iOS\'s bezel sends every press', () => {
    const r = new Rec()
    r.msg({ type: 'input:button', sessionId: 's', requestId: 'd', payload: { name: 'volume_up', phase: 'down' } }, true)
      .wait(120).msg({ type: 'input:button', sessionId: 's', requestId: 'u', payload: { name: 'volume_up', phase: 'up' } }, true)
      .wait(100).msg({ type: 'input:button', sessionId: 's', requestId: 'h', payload: { name: 'home' } }, true)
    expect(r.steps()).toMatchObject([{ kind: 'button', name: 'volume_up', heldMs: 120 }, { kind: 'button', name: 'home' }])
  })

  it('carries a chrome entry to the steps after it, for showing them', () => {
    const steps = new Rec().chrome({ bodyRotation: 90 }).touch([[0.5, 0.5]]).steps()
    expect(steps[0]!.chrome).toEqual({ bodyRotation: 90 })
  })
})

// #1135: the soft keyboard, judged by the relay's reads on either side of a touch.
describe('segment: touches on the soft keyboard', () => {
  const SHOWN = { shown: true as const, rect: { x: 0, y: 0.6, width: 1, height: 0.4 } }
  const HIDDEN = { shown: false as const }
  /** A keyboard read asked now and answered `answerMs` later. */
  const kb = (r: Rec, keyboard: { shown: boolean | null; rect?: typeof SHOWN.rect }, opts: { answerMs?: number; settled?: boolean } = {}) => {
    r.entries.push({ at: r.t + (opts.answerMs ?? 20), kind: 'keyboard', requestedAt: r.t, keyboard, settled: opts.settled ?? false })
    return r
  }
  const kinds = (r: Rec) => r.steps().map((s) => ('keyboard' in s && s.keyboard ? `${s.kind}?` : s.kind))

  it('takes a touch on the keyboard, up before and after it, as a key', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.3, 0.8]])
    kb(r, SHOWN)
    expect(kinds(r)).toEqual(['launch', 'keyboardKey'])
  })

  it('still takes it as a key when fast typing left only an older read before it', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.3, 0.8]]).wait(30).touch([[0.5, 0.8]])
    kb(r, SHOWN)
    expect(kinds(r)).toEqual(['launch', 'keyboardKey', 'keyboardKey'])
  })

  it('takes a tap on the action key that closed the keyboard as imeAction', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.9, 0.95]])
    kb(r, HIDDEN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'imeAction'])
  })

  // E2E of #1135 (iOS): after Return the keyboard read as shown, below the screen; the tap was replayed onto a tab.
  it('takes the action key as closing a keyboard that is left shown below the screen', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.9, 0.95]])
    kb(r, { shown: true, rect: { x: 0, y: 1, width: 1, height: 0.05 } }, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'imeAction'])
  })

  it('does not know a tap that closed the keyboard from anywhere else on it', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.1, 0.65]])
    kb(r, HIDDEN)
    expect(kinds(r)).toEqual(['launch', 'tap?'])
  })

  it('does not take the action key from a read that came before another input', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).key('Enter').wait(50).touch([[0.9, 0.95]])
    kb(r, HIDDEN)
    expect(kinds(r)).toEqual(['launch', 'key', 'tap?'])
  })

  it('takes a tap while the keyboard was down as the app\'s, even where the keyboard then came up', () => {
    // A field at the bottom of the screen: the keyboard rises over the point the person tapped.
    const r = new Rec().launch()
    kb(r, HIDDEN).wait(100).touch([[0.5, 0.9]])
    kb(r, SHOWN)
    expect(kinds(r)).toEqual(['launch', 'tap'])
  })

  // E2E of #1135 (iOS): after a soft-keyboard toggle both reads had the keyboard below the screen; the person tapped a
  // key 2 s later, and only the read after it had the keyboard there.
  it('does not take a tap as the app\'s when the keyboard was up elsewhere and settled over it after', () => {
    const below = { shown: true as const, rect: { x: 0, y: 1, width: 1, height: 0.09 } }
    const r = new Rec().launch()
    kb(r, below, { settled: true }).wait(100).touch([[0.1, 0.75]])
    kb(r, SHOWN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'tap?'])
  })

  it('passes over a read that could not tell, and judges by the ones that could', () => {
    const r = new Rec().launch()
    kb(r, { shown: null }).wait(100).touch([[0.3, 0.8]])
    kb(r, HIDDEN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'tap'])
  })

  // E2E of #1135 (iOS): after a soft-keyboard toggle the reads had the keyboard below the screen until the next input,
  // and the first key after it was left unknown.
  it('judges the touch right after a keyboard toggle by where the keyboard came to rest', () => {
    const below = { shown: true as const, rect: { x: 0, y: 1, width: 1, height: 0.09 } }
    const r = new Rec().launch()
    r.wait(100).msg({ type: 'input:keyboard:toggle', sessionId: 's' })
    kb(r, below, { settled: true }).wait(2000).touch([[0.1, 0.9]])
    kb(r, SHOWN, { settled: true })
    r.wait(500).msg({ type: 'input:keyboard:toggle', sessionId: 's' })
    kb(r, below, { settled: true }).wait(2000).touch([[0.5, 0.3]])
    kb(r, SHOWN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'keyboardToggle', 'keyboardKey', 'keyboardToggle', 'tap'])
  })

  // Review: Return as the first touch after a toggle put the keyboard away; taken as the app's, it was replayed onto
  // whatever was under it.
  it('does not take the touch after a toggle that put the keyboard away as the app\'s', () => {
    const r = new Rec().launch()
    kb(r, HIDDEN, { settled: true })
    r.wait(100).msg({ type: 'input:keyboard:toggle', sessionId: 's' })
    kb(r, HIDDEN, { settled: true }).wait(1000).touch([[0.9, 0.95]])
    kb(r, HIDDEN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'keyboardToggle', 'tap?'])
  })

  it('takes a tap off the keyboard as the app\'s', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.5, 0.3]])
    kb(r, HIDDEN)
    expect(kinds(r)).toEqual(['launch', 'tap'])
  })

  it('marks a tap it cannot judge: a stale read with the keyboard down, or an unknown one', () => {
    const stale = new Rec().launch()
    kb(stale, HIDDEN).wait(100).key('Enter').wait(50).touch([[0.5, 0.3]])
    expect(kinds(stale)).toEqual(['launch', 'key', 'tap?'])
    const unknown = new Rec().launch()
    kb(unknown, { shown: null }).wait(100).touch([[0.5, 0.3]])
    expect(kinds(unknown)).toEqual(['launch', 'tap?'])
  })

  it('judges a capture\'s first touch by the read after it', () => {
    const app = new Rec().touch([[0.5, 0.3]])
    kb(app, HIDDEN)
    expect(kinds(app)).toEqual(['tap'])
    const onKeys = new Rec().touch([[0.5, 0.9]])
    kb(onKeys, SHOWN)
    expect(kinds(onKeys)).toEqual(['tap?'])
  })

  it('uses the settled read after a touch over an earlier one that caught the keyboard moving', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.9, 0.95]])
    kb(r, SHOWN).wait(300)
    kb(r, HIDDEN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'imeAction'])
  })

  it('takes a swipe that starts on the keyboard as a key (gesture typing), and leaves the app\'s alone', () => {
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.2, 0.8], [0.5, 0.75], [0.8, 0.8]])
    kb(r, SHOWN).wait(100).touch([[0.5, 0.3], [0.5, 0.2], [0.5, 0.1]])
    kb(r, SHOWN)
    expect(kinds(r)).toEqual(['launch', 'keyboardKey', 'swipe'])
  })

  it('judges a point in the frame\'s space by the keyboard in that space', () => {
    const turned = { shown: true as const, rect: SHOWN.rect, frameRect: { x: 0.6, y: 0, width: 0.4, height: 1 } }
    const r = new Rec().launch()
    kb(r, turned).wait(100).touch([[0.8, 0.2]], { space: 'frame' })
    kb(r, turned).wait(100).touch([[0.2, 0.8]], { space: 'frame' })
    kb(r, turned)
    expect(kinds(r)).toEqual(['launch', 'keyboardKey', 'tap'])
  })

  it('takes no touch as a key on a keyboard that is down, whatever rect it reported', () => {
    const down = { shown: false as const, rect: SHOWN.rect }
    const r = new Rec().launch()
    kb(r, down).wait(100).touch([[0.3, 0.8]])
    kb(r, down)
    expect(kinds(r)).toEqual(['launch', 'tap'])
  })

  it('judges a touch by the reads before the next input, not by what a later input did', () => {
    // A key on the keyboard that stayed up, then an Enter that closed it: the key is not the action key.
    const r = new Rec().launch()
    kb(r, SHOWN).wait(100).touch([[0.9, 0.95]])
    kb(r, SHOWN, { settled: true }).wait(200).key('Enter')
    kb(r, HIDDEN, { settled: true })
    expect(kinds(r)).toEqual(['launch', 'keyboardKey', 'key'])
  })

  it('leaves touches as they were when the agent reads no keyboard', () => {
    expect(kinds(new Rec().launch().touch([[0.5, 0.9]]))).toEqual(['launch', 'tap'])
  })

  describe('typed on the keyboard, read from the field', () => {
    const email = { identifier: 'form.email', placeholder: 'Email', frame: { x: 0, y: 0, width: 1, height: 0.1 }, secure: false }
    const read = (r: Rec, phase: 'focus' | 'value', field: typeof email & { value?: string }, reason?: 'secure') => {
      r.entries.push({ at: r.t + 30, kind: 'field', phase, requestedAt: r.t, field, ...(reason ? { reason } : {}) })
      return r
    }
    const typedOnKeys = (r: Rec) => {
      kb(r, SHOWN).wait(100).touch([[0.2, 0.8]])
      read(r, 'focus', { ...email, value: '' })
      kb(r, SHOWN).wait(150).touch([[0.4, 0.8]])
      kb(r, SHOWN).wait(150).touch([[0.6, 0.7]])
      kb(r, SHOWN, { settled: true }).wait(700)
      return r
    }

    it('makes the keys one text step with the value read, carrying every touch', () => {
      const r = typedOnKeys(new Rec().launch())
      read(r, 'value', { ...email, value: '안녕' })
      r.wait(200).touch([[0.5, 0.3]])
      kb(r, HIDDEN)
      const steps = r.steps()
      expect(steps.map((s) => (s.kind === 'text' ? `${s.kind}=${s.text}` : s.kind))).toEqual(['launch', 'text=안녕', 'tap'])
      expect(steps[1]).toMatchObject({ replace: true })
      expect(steps[1]!.messages.filter((m) => m.msg.type === 'input:touch:start')).toHaveLength(3)
    })

    it('keeps the keys as keys, out of the flow, when no read caught what they typed', () => {
      const r = typedOnKeys(new Rec().launch())
      r.wait(200).touch([[0.5, 0.3]])
      kb(r, HIDDEN)
      expect(kinds(r)).toEqual(['launch', 'keyboardKey', 'keyboardKey', 'keyboardKey', 'tap'])
    })
  })
})

// 1b-3b: the relay keeps the screen each step began on under the step's first requestId.
describe('segment: where each step\'s picture is kept', () => {
  it('keys a touch by its end, a button by its press, a typed run by its first key, a command by its own', () => {
    const r = new Rec().launch()
    r.touch([[0.4, 0.6]])
    r.msg({ type: 'input:button', sessionId: 's', requestId: 'down', payload: { name: 'volume_up', phase: 'down' } }, true)
      .wait(120).msg({ type: 'input:button', sessionId: 's', requestId: 'up', payload: { name: 'volume_up', phase: 'up' } }, true)
    r.type('hi')
    r.msg({ type: 'input:rotate', sessionId: 's' })
    const steps = r.steps()
    expect(steps.map((s) => [s.kind, s.thumbnailKey])).toEqual([
      ['launch', 'r1'], ['tap', 'r2'], ['button', 'down'], ['text', 'r3'], ['rotate', undefined],
    ])
  })
})

// 1b-3b: Match leaves the on-screen keyboard out of its comparison, where the recording saw it as the step began.
describe('segment: where the keyboard was as each step began', () => {
  const kb = (r: Rec, keyboard: KeyboardState, at = r.t + 20, requestedAt = r.t) => {
    r.entries.push({ at, kind: 'keyboard', requestedAt, keyboard, settled: true })
    return r
  }
  const UP = { x: 0, y: 0.6, width: 1, height: 0.4 }

  it('takes the frame\'s rect where the agent gives one, the picture being the frame', () => {
    const r = new Rec().launch()
    kb(r.wait(100), { shown: true, rect: UP, frameRect: { x: 0.6, y: 0, width: 0.4, height: 1 } }).wait(100).touch([[0.3, 0.3]])
    expect(r.steps()[1]!.keyboardRect).toEqual({ x: 0.6, y: 0, width: 0.4, height: 1 })
  })

  it('joins the read before the step and the first asked after it, one of them still on its way up', () => {
    const r = new Rec().launch()
    kb(r.wait(100), { shown: true, rect: { x: 0, y: 0.8, width: 1, height: 0.2 } }).wait(100)
    const at = r.t
    r.touch([[0.3, 0.3]])
    kb(r, { shown: true, rect: UP }, r.t + 20, at + 10)
    expect(r.steps()[1]!.keyboardRect).toEqual(UP)
  })

  // CodeRabbit on #1155: a step with no read of its own must not take the next step's keyboard.
  it('takes no read asked after the next step began', () => {
    const r = new Rec().launch().wait(100)
    r.touch([[0.3, 0.3]]).wait(100)
    const next = r.t
    r.touch([[0.5, 0.5]])
    kb(r, { shown: true, rect: UP }, r.t + 20, next + 10)
    const steps = r.steps()
    expect(steps[1]!.keyboardRect).toBeUndefined()
    expect(steps[2]!.keyboardRect).toEqual(UP)
  })

  // Review of 1b-3b: the first read asked after the step, not the first answered.
  it('takes the read asked first after the step, whichever answered first', () => {
    const r = new Rec().launch().wait(100)
    const at = r.t
    r.touch([[0.3, 0.3]])
    kb(r, { shown: false }, r.t + 10, at + 50)
    kb(r, { shown: true, rect: UP }, r.t + 20, at + 10)
    expect(r.steps()[1]!.keyboardRect).toEqual(UP)
  })

  it('takes the read after when there was none before, and leaves a step with the keyboard down alone', () => {
    const r = new Rec().launch().wait(100)
    const at = r.t
    r.touch([[0.3, 0.3]])
    kb(r, { shown: true, rect: UP }, r.t + 20, at + 10).wait(100)
    kb(r, { shown: false }).wait(100)
    const later = r.t
    r.touch([[0.5, 0.5]])
    kb(r, { shown: false }, r.t + 20, later + 10)
    const steps = r.steps()
    expect(steps[1]!.keyboardRect).toEqual(UP)
    expect(steps[2]!.keyboardRect).toBeUndefined()
  })
})

describe('stepsBeforeRange', () => {
  const at = (onHome: boolean | undefined, over: Partial<RawStep> = {}): RawStep =>
    ({ at: 0, endAt: 0, outcome: 'landed', messages: [], kind: 'tap', point: [0.5, 0.5], ...(onHome === undefined ? {} : { onHome }), ...over }) as RawStep

  it('names the steps taken in the app before the start, back to the last clean start', () => {
    const steps = [at(false), at(undefined, { kind: 'clearState', bundleId: 'b' } as Partial<RawStep>), at(false), at(true), at(undefined), at(false), at(false)]
    // #1 is before the clear-state: a replay starting there would clear what it did and stop at the same place.
    expect(stepsBeforeRange(steps, { start: 6, end: 7 })).toEqual([2, 5])
  })

  it('leaves out a refused step and a refused clear-state', () => {
    const steps = [at(false), at(undefined, { kind: 'clearState', bundleId: 'b', outcome: 'refused' } as Partial<RawStep>), at(false, { outcome: 'refused' }), at(false)]
    expect(stepsBeforeRange(steps, { start: 3, end: 4 })).toEqual([0])
  })
})

describe('defaultRange', () => {
  it('starts at the first launch after the last install or clear-state', () => {
    const steps = new Rec().install().launch().touch([[0.1, 0.1]]).install().launch().touch([[0.2, 0.2]]).steps()
    expect(defaultRange(steps)).toEqual({ start: 4, end: 6 })
    expect(rangeWarnings(steps, defaultRange(steps))).toEqual([])
  })

  it('starts after an install the person opened from the home screen, and says there was no launch', () => {
    // Measured in the dashboard: its install does not launch the app, and a person taps the icon as often as Launch.
    const steps = new Rec().install().touch([[0.17, 0.48]]).touch([[0.4, 0.2]]).steps()
    expect(defaultRange(steps)).toEqual({ start: 1, end: 3 })
    expect(rangeWarnings(steps, defaultRange(steps))).toEqual(['no-launch-at-start'])
  })

  it('falls back to the last launch, and says the app ran on old data', () => {
    const steps = new Rec().launch().touch([[0.1, 0.1]]).launch().touch([[0.2, 0.2]]).steps()
    expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
    expect(rangeWarnings(steps, defaultRange(steps))).toEqual(['no-clean-start'])
  })

  it('never ends empty when the capture ends with the install', () => {
    expect(defaultRange(new Rec().launch().touch([[0.1, 0.1]]).install().steps())).toEqual({ start: 0, end: 3 })
    expect(defaultRange(new Rec().touch([[0.1, 0.1]]).install().steps())).toEqual({ start: 0, end: 2 })
  })

  it('starts at the beginning without a launch, and says so', () => {
    const steps = new Rec().touch([[0.1, 0.1]]).steps()
    expect(defaultRange(steps)).toEqual({ start: 0, end: 1 })
    expect(rangeWarnings(steps, defaultRange(steps))).toEqual(['no-launch-at-start'])
  })

  // Measured on Android (2026-11-09): a person opened the app from the drawer, and Match replayed the drawer's swipe and
  // the icon's tap on top of the launched app. The reads after each input say whether the home screen was in front.
  describe('after the home screen', () => {
    const read = (r: Rec, keyboard: KeyboardState) => {
      r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard, settled: false })
      return r.wait(100)
    }
    const HOME: KeyboardState = { shown: false, onHome: true }
    const APP: KeyboardState = { shown: false, onHome: false }
    // iOS: the runner's answer while the app is not in front, which the keyboard's own judging takes as no read.
    const IOS_HOME: KeyboardState = { shown: null, onHome: true }

    it('starts at the first step taken in the app, and says nothing of a launch', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.47, 0.52], [0.47, 0.31]])
      read(r, HOME).touch([[0.42, 0.725]])
      // Measured order: the read the icon's tap starts still says home; the app's comes a read or more later.
      read(read(r, HOME), APP).touch([[0.5, 0.4]])
      read(r, APP).touch([[0.5, 0.6]])
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'swipe', 'tap', 'tap', 'tap'])
      expect(defaultRange(steps)).toEqual({ start: 3, end: 5 })
      expect(rangeWarnings(steps, defaultRange(steps))).toEqual([])
    })

    it('reads iOS\'s home screen, which the keyboard judging drops', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.2, 0.3]])
      read(read(r, IOS_HOME), APP).touch([[0.5, 0.4]])
      expect(defaultRange(r.steps())).toEqual({ start: 2, end: 3 })
    })

    it('leaves out only the home screen before the app, not a visit to it later', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      read(read(r, HOME), APP).touch([[0.5, 0.4]])
      read(r, HOME).touch([[0.5, 0.9]])
      read(read(r, HOME), APP).touch([[0.5, 0.5]])
      expect(defaultRange(r.steps())).toEqual({ start: 2, end: 5 })
    })

    it('stops at a step it cannot place, as before the reads said', () => {
      const r = new Rec().install()
      read(r, { shown: null }).touch([[0.2, 0.3]])
      read(r, APP).touch([[0.5, 0.4]])
      const steps = r.steps()
      expect(defaultRange(steps)).toEqual({ start: 1, end: 3 })
      expect(rangeWarnings(steps, defaultRange(steps))).toEqual(['no-launch-at-start'])
    })

    it('starts after the install as before when nothing was taken in the app', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      read(r, HOME).touch([[0.4, 0.3]])
      expect(defaultRange(r.steps())).toEqual({ start: 1, end: 3 })
    })

    it('reads a step by the last read answered before it began, not one that came after', () => {
      const r = new Rec().install()
      read(r, HOME)
      r.touch([[0.2, 0.3]])
      // Answered after the tap began: it says what the tap did, not where it was made.
      r.entries.push({ at: r.t + 1, kind: 'keyboard', requestedAt: r.t - 200, keyboard: APP, settled: false })
      r.wait(100).touch([[0.5, 0.4]])
      expect(defaultRange(r.steps())).toEqual({ start: 2, end: 3 })
    })

    // Measured on iOS 26.5: a read takes about half a second, and home-screen pages turned faster than that left the
    // second swipe with no read answered before it began. The one asked after the first ended answered before the second
    // lifted, and a touch changes what is in front only as it lifts.
    it('places a quick home-screen swipe by a read answered before it lifted', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.9, 0.5], [0.2, 0.5]])
      const asked = r.t
      r.wait(60).touch([[0.9, 0.5], [0.2, 0.5]], { stepMs: 120 })
      r.entries.push({ at: r.t - 20, kind: 'keyboard', requestedAt: asked, keyboard: IOS_HOME, settled: false })
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true, true, false])
      expect(defaultRange(steps)).toEqual({ start: 4, end: 5 })
    })

    // Review: the relay keeps reading while the home screen is in front, so a read can be asked while a touch is held.
    // Asked about a screen the touch is already on, it does not say where the touch began.
    it('does not place a touch by a read asked after it began', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      const start = r.t + 50
      r.wait(50).touch([[0.5, 0.5]], { holdMs: 1000 })
      r.entries.push({ at: start + 400, kind: 'keyboard', requestedAt: start + 100, keyboard: HOME, settled: false })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, undefined])
    })

    // A button acts as it goes down: a read answered while it was held says what the press did.
    it('places a button only by a read answered before it went down', () => {
      const r = new Rec().install()
      read(r, APP)
      const asked = r.t
      r.msg({ type: 'input:button', sessionId: 's', requestId: 'd', payload: { name: 'home', phase: 'down' } }, true)
      r.entries.push({ at: r.t + 60, kind: 'keyboard', requestedAt: asked, keyboard: HOME, settled: false })
      r.wait(120).msg({ type: 'input:button', sessionId: 's', requestId: 'u', payload: { name: 'home', phase: 'up' } }, true)
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'button'])
      expect(steps[1]!.onHome).toBe(false)
    })

    // A tap made before the next read answered: the read before it is the one the icon's tap started, still home.
    it('keeps a quick first tap in the app, which only the read after it places', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      read(r, HOME).touch([[0.42, 0.725]])
      read(r, HOME).touch([[0.5, 0.4]])
      read(r, APP).touch([[0.5, 0.6]])
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true, undefined, false])
      expect(defaultRange(steps)).toEqual({ start: 3, end: 5 })
    })

    // A read asked for on the home screen that answered only after the icon's tap: it says nothing of where the tap
    // after the icon's was made, and with no read after that tap to place it either, the tap is not known.
    it('takes no read an input overtook as placing the step after it', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      read(r, HOME)
      // Asked for as the icon's tap began, answered after it ended.
      const asked = r.t
      r.touch([[0.42, 0.725]])
      r.entries.push({ at: r.t + 5, kind: 'keyboard', requestedAt: asked, keyboard: HOME, settled: false })
      r.wait(100).touch([[0.5, 0.4]])
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true, undefined])
      expect(defaultRange(steps)).toEqual({ start: 3, end: 4 })
    })

    // iOS reports each touch the app takes, numbered from 1 in its process: the icon's tap is the one no app reported
    // just before the app's first report. Measured on iOS 26.5 the range otherwise kept the icon's tap.
    it('leaves out the icon\'s tap when the app reports the next touch as its first', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.5, 0.75], [0.5, 0.6]])
      read(r, IOS_HOME).touch([[0.3, 0.7]])
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      read(r, APP).touch([[0.41, 0.93]]).touched({ moving: false, seq: 1 })
      read(r, APP).touch([[0.58, 0.93]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true, true, false, false])
      expect(defaultRange(steps)).toEqual({ start: 4, end: 6 })
      expect(rangeWarnings(steps, defaultRange(steps))).toEqual([])
    })

    // Design review: a quick first tap whose report came too late to be paired looks like the icon's tap. Only the app's
    // first report says which tap opened it.
    it('keeps a first tap in the app that has no report, when the icon\'s tap was already read as home', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      read(r, IOS_HOME).touch([[0.41, 0.93]])
      read(r, APP).touch([[0.58, 0.93]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, undefined, false])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
    })

    // #1224, measured on iOS 26.5 (Food Truck): home-screen pages turned faster than the reads, so no read placed the
    // icon's tap — the one before it was asked before the last swipe ended, the next answered just after the tap lifted.
    // The app's first report after it still says which tap opened it, as long as the step before was home.
    it('leaves out the icon\'s tap no read placed, after a step read as home, when the app reports the next touch as its first', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.3, 0.68], [0.88, 0.68]])
      // Asked after the swipe ended and before the tap began, answered 18 ms after the tap lifted: it places neither the
      // tap nor anything after it, but says the swipe stayed on the home screen.
      const asked = r.t
      r.wait(60).touch([[0.19, 0.48]])
      r.entries.push({ at: r.t + 18, kind: 'keyboard', requestedAt: asked, keyboard: IOS_HOME, settled: false })
      read(r.wait(100), { shown: null }).touch([[0.42, 0.84], [0.42, 0.5]]).touched({ moving: false, seq: 1 })
      read(r, APP).touch([[0.3, 0.42]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'swipe', 'tap', 'swipe', 'tap'])
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true, false, false])
      expect(defaultRange(steps)).toEqual({ start: 3, end: 5 })
      expect(rangeWarnings(steps, defaultRange(steps))).toEqual([])
    })

    // Pre-PR review: a permission alert the app raised as it started, its Allow tapped before any read placed it, then the
    // app's first touch. The step before is the icon's tap, which left home: Allow is kept.
    it('keeps an unplaced tap right after the icon\'s, which left home, though the app reports the next touch as its first', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      // The app coming up: the next read can say nothing of home.
      read(r, { shown: null }).touch([[0.5, 0.62]])
      read(r.wait(100), APP).touch([[0.42, 0.84]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, undefined, false])
      expect(defaultRange(steps).start).toBe(2)
    })

    // CodeRabbit on #1225: the read that says the step before stayed home must be one asked before this step began. A
    // read asked after a later trip home (icon, Allow, the app's first touch, Home) would vouch for the icon's tap.
    it('does not take a read asked after the next step began as the step before staying home', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      r.wait(60).touch([[0.5, 0.62]])
      r.wait(100).touch([[0.42, 0.84]]).touched({ moving: false, seq: 1 })
      read(r.wait(400), IOS_HOME)
      const steps = r.steps()
      expect(steps[2]!.onHome).toBeUndefined()
      expect(defaultRange(steps).start).toBe(2)
    })

    // CodeRabbit on #1225, second pass: an app takes a moment to come up, so the read right after the icon's tap still
    // says home. A tap is never vouched for as having stayed home: it may be the one that opened the app. Costs a folder
    // opened by a tap, whose icon tap is left unknown as before this rule (the range warns and the person moves it).
    it('does not take a tap as having stayed home, though the read right after it says home', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      // Asked right after the icon's tap, answered while the app was still coming up.
      r.entries.push({ at: r.t + 180, kind: 'keyboard', requestedAt: r.t + 10, keyboard: IOS_HOME, settled: false })
      r.wait(60).touch([[0.5, 0.62]])
      r.wait(100).touch([[0.42, 0.84]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps[1]!.onHome).toBe(true)
      expect(steps[2]!.onHome).toBeUndefined()
      expect(defaultRange(steps).start).toBe(2)
    })

    // The same recording, one fact changed each: either is enough to leave the tap unknown, as before.
    const iconRun = (before: KeyboardState, firstSeq: number) => {
      const r = new Rec().install()
      read(r, before).touch([[0.3, 0.68], [0.88, 0.68]])
      const asked = r.t
      r.wait(60).touch([[0.19, 0.48]])
      r.entries.push({ at: r.t + 18, kind: 'keyboard', requestedAt: asked, keyboard: before, settled: false })
      read(r.wait(100), { shown: null }).touch([[0.42, 0.84], [0.42, 0.5]]).touched({ moving: false, seq: firstSeq })
      read(r, APP).touch([[0.3, 0.42]]).touched({ moving: false, seq: firstSeq + 1 })
      return r.steps()
    }

    it('leaves a tap no read placed unknown when the step before it was not read as home either', () => {
      const steps = iconRun({ shown: null }, 1)
      expect(steps[2]!.onHome).toBeUndefined()
      expect(defaultRange(steps).start).toBe(1)
    })

    it('leaves a tap no read placed unknown when the app\'s next report is not its first', () => {
      const steps = iconRun(IOS_HOME, 2)
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, undefined, false, false])
      expect(defaultRange(steps).start).toBe(2)
    })

    // A touch no app reported between them (a permission alert's Allow, SpringBoard's) leaves the first unknown.
    it('does not take a tap for the icon\'s when another unreported touch comes before the app\'s first', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      read(r, APP).touch([[0.5, 0.6]])
      read(r, APP).touch([[0.41, 0.93]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps[1]!.onHome).toBeUndefined()
      expect(defaultRange(steps)).toEqual({ start: 1, end: 4 })
    })

    // Pre-PR review: a launch between them is what opened the app, so the tap before it is not the icon's.
    it('does not take a tap for the icon\'s when a launch comes before the app\'s first touch', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.62, 0.38]])
      read(r, APP).launch()
      read(r, APP).touch([[0.41, 0.93]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'tap', 'launch', 'tap'])
      expect(steps[1]!.onHome).toBeUndefined()
    })

    it('places a touch the app reported in the app, whatever a read says', () => {
      const r = new Rec().install()
      read(r, IOS_HOME).touch([[0.2, 0.3]]).touched({ moving: false, seq: 1 })
      read(r, IOS_HOME).touch([[0.5, 0.4]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, false, false])
      expect(defaultRange(steps)).toEqual({ start: 1, end: 3 })
    })

    it('does not take a pinch for the icon\'s tap', () => {
      const r = new Rec().install()
      read(r, IOS_HOME)
      r.msg({ type: 'input:pinch:start', sessionId: 's', payload: { f0: { x: 0.45, y: 0.5 }, f1: { x: 0.55, y: 0.5 } } })
        .wait(16).msg({ type: 'input:pinch:move', sessionId: 's', payload: { f0: { x: 0.4, y: 0.5 }, f1: { x: 0.6, y: 0.5 } } })
        .wait(300).msg({ type: 'input:pinch:end', sessionId: 's', requestId: r.id() }, true)
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps[1]!.kind).toBe('pinch')
      expect(steps[1]!.onHome).toBeUndefined()
    })

    it('keeps an open-url sent from the home screen: it is how the app was opened', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      read(r, HOME).msg({ type: 'open-url', sessionId: 's', requestId: r.id(), payload: { url: 'app://orders/7' } }, true)
      read(read(r, HOME), APP).touch([[0.5, 0.4]])
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'tap', 'openUrl', 'tap'])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
    })

    it('leaves out a home press on the home screen, and keeps a volume press: it changes the device the flow runs on', () => {
      const press = (r: Rec, name: string) => r.msg({ type: 'input:button', sessionId: 's', requestId: r.id(), payload: { name } }, true)
      const r = new Rec().install()
      press(read(r, HOME), 'home')
      press(read(r, HOME), 'volume_up')
      read(read(r, HOME), APP).touch([[0.5, 0.4]])
      const steps = r.steps()
      expect(steps.map((s) => (s.kind === 'button' ? s.name : s.kind))).toEqual(['install', 'home', 'volume_up', 'tap'])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
    })

    // #1194, measured on Android 16 (Pixel 9): a swipe right opens the Google feed, which is another package and reads as
    // not home, so the swipe onto it is not placed (home before, not after) and the one back is off the home screen. The
    // drawer's swipe and the icon's tap followed, and all of it was kept in the flow.
    it('leaves out a screen beside the home screen when the home screen comes after it', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.5, 0.8], [0.5, 0.3]])
      read(r, HOME).touch([[0.2, 0.5], [0.9, 0.5]])
      read(r, APP).touch([[0.9, 0.5], [0.2, 0.5]])
      read(r, HOME).touch([[0.5, 0.9], [0.5, 0.2]])
      read(r, HOME).touch([[0.3, 0.4]])
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      read(r, APP).touch([[0.5, 0.6]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, undefined, false, true, true, false, false])
      expect(defaultRange(steps)).toEqual({ start: 6, end: 8 })
    })

    // A permission dialog the app opens is another package too, and reads the same as the search screen: what follows it
    // decides. Its Allow comes after the icon's tap, so it stays.
    it('keeps a tap off the home screen after the icon\'s tap, such as a permission dialog\'s Allow', () => {
      const r = new Rec().install()
      // The read after the icon's tap still says home while the app comes up, then the dialog is in front.
      read(r, HOME).touch([[0.3, 0.4]])
      read(read(r, HOME), APP).touch([[0.5, 0.7]])
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, false, false])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
    })

    // Without a touch the app reported there is no point it was surely in front by, and a visit home later is the
    // person's own (the case above, 'not a visit to it later').
    it('does not look past a screen beside the home screen when the app reported no touch', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.5], [0.9, 0.5]])
      read(read(r, HOME), APP).touch([[0.9, 0.5], [0.2, 0.5]])
      read(r, HOME).touch([[0.3, 0.4]])
      read(read(r, HOME), APP).touch([[0.5, 0.4]])
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, false, true, false])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 5 })
    })

    // Adversarial review: a report from before the clean start is another run of the app, not where this one began.
    it('looks for the app\'s first touch after the clean start', () => {
      const r = new Rec().launch()
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      r.msg({ type: 'app:clear-state', sessionId: 's', requestId: r.id(), payload: { bundleId: 'b' } }, true)
      read(r, HOME).touch([[0.2, 0.5], [0.9, 0.5]])
      read(r, APP).touch([[0.9, 0.5], [0.2, 0.5]])
      read(r, HOME).touch([[0.3, 0.4]])
      read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['launch', 'tap', 'clearState', 'swipe', 'swipe', 'tap', 'tap'])
      expect(defaultRange(steps)).toEqual({ start: 6, end: 7 })
    })

    // Adversarial review: the app took a touch whose report was not paired (seq 1 missing), so a step before the first
    // paired one may be in the app — the skip stays where the reads put it.
    it('does not look past a step when the app\'s first paired touch is not its first', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.5], [0.9, 0.5]])
      read(read(r, HOME), APP).touch([[0.9, 0.5], [0.2, 0.5]])
      read(r, HOME).touch([[0.3, 0.4]])
      read(read(r, HOME), APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 2 })
      const steps = r.steps()
      expect(steps.map((s) => s.onHome)).toEqual([undefined, true, false, true, false])
      expect(defaultRange(steps)).toEqual({ start: 2, end: 5 })
    })

    it('does not look past a step that does not find the app', () => {
      const typed = new Rec().install()
      read(typed, APP).msg({ type: 'open-url', sessionId: 's', requestId: typed.id(), payload: { url: 'app://x' } }, true)
      read(typed, HOME).touch([[0.3, 0.4]])
      read(typed, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
      expect(defaultRange(typed.steps())).toEqual({ start: 1, end: 4 })
    })

    it('keeps a Launch in charge when there is one', () => {
      const r = new Rec().install()
      read(r, HOME).touch([[0.2, 0.3]])
      r.launch()
      read(r, APP).touch([[0.5, 0.4]])
      expect(defaultRange(r.steps())).toEqual({ start: 2, end: 4 })
    })
  })
})

describe('matchStep', () => {
  const signIn = el({ label: 'Sign in', frame: { x: 0.3, y: 0.55, width: 0.4, height: 0.1 } })

  it('writes the restart a launch was recorded with', () => {
    const [launch] = new Rec().msg({ type: 'app:launch', sessionId: 's', requestId: 'l', buildId: 7, restart: true }, true).steps()
    expect(matchStep(launch!, { tree: [] }).step).toEqual({ type: 'launchApp', options: { restart: true } })
  })

  it('names the element a tap landed on', () => {
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    expect(matchStep(tap!, ctxOf([signIn])).step).toEqual({ type: 'tapOn', selector: { text: 'Sign in' } })
  })

  it('keeps the point when no element is there to name', () => {
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    const m = matchStep(tap!, { tree: [] })
    expect(m).toMatchObject({ step: { type: 'tapPoint', at: [0.45, 0.6] }, fragile: 'no-element' })
  })

  it('keeps the point when tapping the element\'s centre would land on something else', () => {
    // A wide cell with a small button on its middle: the person tapped the cell's edge.
    const cell = el({ role: 'cell', label: 'Row', frame: { x: 0, y: 0.5, width: 1, height: 0.2 } })
    const star = el({ label: 'Star', frame: { x: 0.45, y: 0.55, width: 0.1, height: 0.1 } })
    const [tap] = new Rec().touch([[0.1, 0.6]]).steps()
    expect(matchStep(tap!, ctxOf([cell, star]))).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'not-centre' })
  })

  // A-7 of #1095's replay plan, measured on iOS 26.5 (sample-swiftui): the tab bar's List and Hard buttons overlap, and a
  // touch in both went to List, which the size rule (equal sizes, the later one) named Hard.
  // A-3: a SwiftUI Toggle is a named switch row whose centre does nothing; the switch that acts sits unnamed at its end.
  describe('an unnamed element inside a named one', () => {
    const row = el({ role: 'switch', label: 'Airplane Mode', frame: { x: 0.04, y: 0.3, width: 0.92, height: 0.06 } })
    const knob = el({ role: 'switch', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } })
    const tapAt = (x: number, y: number) => new Rec().touch([[x, y]]).steps()[0]!

    it('names the tap after the element around it, at the one of its role inside', () => {
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, knob])).step)
        .toEqual({ type: 'tapOn', selector: { text: 'Airplane Mode' }, inElement: { role: 'switch' } })
      expect(reachQuestions(tapAt(0.85, 0.33), ctxOf([row, knob]))).toEqual([row])
    })

    // CodeRabbit on #1517: a list whose rows carry no names is not crowded, and a fraction of it moves with the scroll.
    it('never borrows a list as the name, even one whose rows are unnamed', () => {
      const list = el({ role: 'list', label: 'Photos', identifier: 'photos', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const cells = [0.1, 0.3, 0.5].map((y) => el({ role: 'cell', label: '', frame: { x: 0, y, width: 1, height: 0.2 } }))
      const m = matchStep(tapAt(0.5, 0.4), ctxOf([list, ...cells]))
      expect(m.step).not.toHaveProperty('inElement')
      expect(m.fragile).toBe('no-selector')
    })

    it('names a tap on a real Toggle\'s switch, which overhangs its row (iOS 26.5)', () => {
      const r = el({ role: 'switch', label: 'Notifications', identifier: 'form.notify', frame: { x: 20 / 402, y: 208 / 874, width: 362 / 402, height: 28 / 874 } })
      const caption = el({ role: 'text', label: 'Notifications', frame: { x: 20 / 402, y: 211.8 / 874, width: 96 / 402, height: 20.3 / 874 } })
      const k = el({ role: 'switch', label: '', frame: { x: 321 / 402, y: 208 / 874, width: 63 / 402, height: 28 / 874 } })
      expect(matchStep(tapAt(0.87, 0.254), ctxOf([r, caption, k])).step)
        .toMatchObject({ type: 'tapOn', inElement: { role: 'switch' } })
      // The app reports the row (`form.notify`), the nearest button around the touch: the switch it holds still names it,
      // though it runs 2 pt past the row (E2E 12-21, the dashboard exported a tap on the row's centre, which does nothing).
      const reported = { ...tapAt(0.87, 0.254), touched: { point: { x: 0.87, y: 0.254 }, moving: false, element: { identifier: 'form.notify', traits: 1 } } } as RawStep
      expect(matchStep(reported, ctxOf([r, caption, k])).step)
        .toMatchObject({ type: 'tapOn', inElement: { role: 'switch' } })
    })

    // Review on the fix: a cell and a button drawn over it to a thousandth are one control, and the report stands.
    it('keeps a report whose control is a copy of it to a thousandth', () => {
      const frame = { x: 0.05, y: 0.3, width: 0.9, height: 0.08 }
      const cell = el({ role: 'cell', label: 'Settings', identifier: 'row.settings', frame })
      const button = el({ role: 'button', label: 'Settings', frame })
      const touched = { point: { x: 0.5, y: 0.34 }, moving: false, element: { identifier: 'row.settings', traits: 1 } }
      expect(reportedTap([cell, button], [0.5, 0.34], touched)).toEqual({ element: cell })
      expect(reportedTap([button, cell], [0.5, 0.34], touched)).toEqual({ element: cell })
    })

    // #1525: how Match replays a tap the app reported. The real Toggle frames (iOS 26.5, 402×874 pt), the row 28 pt tall.
    describe('reportedTap', () => {
      const H = 28 / 874
      const rowAt = (id: string, y: number) => [
        el({ role: 'switch', label: id, identifier: id, frame: { x: 20 / 402, y, width: 362 / 402, height: H } }),
        el({ role: 'switch', label: '', frame: { x: 321 / 402, y, width: 63 / 402, height: H } }),
      ]
      const y0 = 208 / 874
      const onRow = (id: string) => ({ point: { x: 0.87, y: y0 + H / 2 }, moving: false, element: { identifier: id, label: id, traits: 1, frame: { x: 20 / 402, y: y0, width: 362 / 402, height: H } } })

      it('taps the row with at when the touch went down on its switch', () => {
        const tree = rowAt('form.notify', y0)
        expect(reportedTap(tree, [0.87, y0 + H / 2], onRow('form.notify'))).toEqual({ element: tree[0], inElement: { role: 'switch' } })
      })

      it('places the touch where it lay in the row, after a fling left the list two rows over', () => {
        const c = rowAt('row.c', y0 - 2 * H)
        const e = rowAt('row.e', y0)
        expect(reportedTap([...c, ...e], [0.87, y0 + H / 2], onRow('row.c'))).toEqual({ element: c[0], inElement: { role: 'switch' } })
      })

      it('replays at the point when the switch gave way and cannot be named in the row', () => {
        const tree = [...rowAt('form.notify', y0), el({ role: 'button', label: 'Info', identifier: 'info', frame: { x: 30 / 402, y: y0, width: 20 / 402, height: H } })]
        expect(reportedTap(tree, [0.87, y0 + H / 2], onRow('form.notify'))).toBe('point')
      })

      it('places by the screen point when the list was moving as the touch went down', () => {
        const c = rowAt('row.c', y0 - 2 * H)
        const e = rowAt('row.e', y0)
        expect(reportedTap([...c, ...e], [0.87, y0 + H / 2], { ...onRow('row.c'), moving: true })).toEqual({ element: c[0] })
      })

      it('is null when the tree does not hold the reported element', () => {
        expect(reportedTap(rowAt('row.c', y0), [0.87, y0 + H / 2], onRow('row.z'))).toBeNull()
      })
    })

    it('names a reported cell, not a caption that runs past it, when the touch went down on the caption', () => {
      const cell = el({ role: 'cell', label: 'Settings', identifier: 'row.settings', frame: { x: 0.05, y: 0.3, width: 0.9, height: 0.08 } })
      const price = el({ role: 'text', label: '$12.99', frame: { x: 0.8, y: 0.32, width: 0.16, height: 0.04 } })
      const raw = { ...tapAt(0.85, 0.34), touched: { point: { x: 0.85, y: 0.34 }, moving: false, element: { identifier: 'row.settings', traits: 1 } } } as RawStep
      expect(matchStep(raw, ctxOf([cell, price])).step).toEqual({ type: 'tapOn', selector: { text: 'Settings' } })
    })

    it('keeps a long press there too', () => {
      const raw = new Rec().touch([[0.85, 0.33]], { stepMs: 900 }).steps()[0]!
      expect(matchStep(raw, ctxOf([row, knob])).step)
        .toMatchObject({ type: 'longPressOn', selector: { text: 'Airplane Mode' }, inElement: { role: 'switch' } })
    })

    it('takes a fraction of the frame, to a hundredth, when the role cannot tell it apart', () => {
      const dot = el({ role: 'other', label: '', frame: { x: 0.8, y: 0.31, width: 0.12, height: 0.04 } })
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, dot])).step)
        .toEqual({ type: 'tapOn', selector: { text: 'Airplane Mode' }, inElement: { fraction: [0.89, 0.5] } })
      const twin = el({ role: 'switch', label: '', frame: { x: 0.1, y: 0.31, width: 0.12, height: 0.04 } })
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, knob, twin])).step)
        .toMatchObject({ inElement: { fraction: [0.89, 0.5] } })
    })

    it('does not borrow a name from an element holding other named ones, as a list or a screen does', () => {
      const list = el({ role: 'list', label: 'Settings', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const other = el({ role: 'button', label: 'General', frame: { x: 0, y: 0.5, width: 1, height: 0.06 } })
      const loose = el({ role: 'switch', label: '', frame: { x: 0.8, y: 0.21, width: 0.12, height: 0.04 } })
      const m = matchStep(tapAt(0.85, 0.23), ctxOf([list, other, loose]))
      expect(m.step).toMatchObject({ type: 'tapPoint' })
      expect(m.fragile).toBe('no-selector')
    })

    it('lets a caption the element\'s own label holds sit inside it', () => {
      const caption = el({ role: 'text', label: 'Airplane', frame: { x: 0.08, y: 0.31, width: 0.3, height: 0.04 } })
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, caption, knob])).step)
        .toMatchObject({ selector: { text: 'Airplane Mode' }, inElement: { role: 'switch' } })
      const stranger = el({ role: 'text', label: 'Off', frame: { x: 0.6, y: 0.31, width: 0.1, height: 0.04 } })
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, stranger, knob])).step).toMatchObject({ type: 'tapPoint' })
    })

    it('borrows from the smallest named element around it, not a section holding the row', () => {
      const section = el({ role: 'cell', label: 'Connectivity', frame: { x: 0, y: 0.2, width: 1, height: 0.3 } })
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([section, row, knob])).step)
        .toMatchObject({ selector: { text: 'Airplane Mode' }, inElement: { role: 'switch' } })
    })

    it('keeps the point when the element around it is named only by its place in the list', () => {
      const again = { ...row, frame: { ...row.frame, y: 0.5 } }
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, knob, again])).step).toMatchObject({ type: 'tapPoint' })
    })

    it('keeps the point when the fraction, rounded, no longer lands on what was touched', () => {
      const dot = el({ role: 'other', label: '', frame: { x: 0.85, y: 0.31, width: 0.003, height: 0.04 } })
      expect(matchStep(tapAt(0.8515, 0.33), ctxOf([row, dot])).step).toMatchObject({ type: 'tapPoint' })
    })

    // A named copy in the touched element's own frame is not around it: borrowing its name, the replay would look for
    // the switch inside a frame that holds only itself.
    it('does not borrow from a named copy in the same frame', () => {
      const copy = { ...knob, label: 'toggle', role: 'other' as const }
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, copy, knob])).step).toMatchObject({ type: 'tapPoint' })
    })

    it('says a covered touch is covered, even where nothing around it could name it', () => {
      const loose = el({ role: 'switch', label: '', frame: { x: 0.8, y: 0.61, width: 0.12, height: 0.04 } })
      const m = matchStep(tapAt(0.85, 0.63), ctxOf([loose], { reach: [{ state: 'occluded', by: 'Scrim' }] }))
      expect(m.fragile).toBe('not-centre')
    })

    it('keeps the point when the device says the element around it is covered', () => {
      const m = matchStep(tapAt(0.85, 0.33), ctxOf([row, knob], { reach: [{ state: 'occluded', by: 'Scrim' }] }))
      expect(m.step).toMatchObject({ type: 'tapPoint' })
      expect(m.fragile).toBe('not-centre')
    })

    it('takes the element around it reached off its centre, since the touch goes elsewhere in it', () => {
      const reach = [{ state: 'reachable' as const, point: [0.3, 0.33] as [number, number], atCentre: false, frame: row.frame }]
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, knob], { reach })).step).toMatchObject({ inElement: { role: 'switch' } })
    })

    it('writes nothing new for a named hit, and a pinch keeps its point', () => {
      const named = { ...knob, label: 'Wi-Fi' }
      expect(matchStep(tapAt(0.85, 0.33), ctxOf([row, named])).step).toEqual({ type: 'tapOn', selector: { text: 'Wi-Fi' } })
      const r = new Rec()
      r.msg({ type: 'input:pinch:start', sessionId: 's', payload: { f0: { x: 0.83, y: 0.33 }, f1: { x: 0.87, y: 0.33 } } })
        .wait(16).msg({ type: 'input:pinch:move', sessionId: 's', payload: { f0: { x: 0.8, y: 0.33 }, f1: { x: 0.9, y: 0.33 } } })
        .wait(300).msg({ type: 'input:pinch:end', sessionId: 's', requestId: 'p' }, true)
      const pinch = r.steps()[0]!
      expect(matchStep(pinch, ctxOf([row, knob])).step).toMatchObject({ type: 'pinch', on: [0.85, 0.33] })
    })
  })

  describe('a point in two overlapping elements', () => {
    const list = el({ role: 'button', label: 'List', identifier: 'tab.list', frame: { x: 0.232, y: 0.9, width: 0.196, height: 0.08 } })
    const hard = el({ role: 'button', label: 'Hard', identifier: 'tab.hard', frame: { x: 0.402, y: 0.9, width: 0.196, height: 0.08 } })
    const tapAt = (touched?: Partial<TouchObservation>): RawStep => {
      const raw = new Rec().touch([[0.408, 0.94]]).steps()[0]!
      return (touched ? { ...raw, touched: { point: { x: 0.408, y: 0.94 }, moving: false, ...touched } } : raw) as RawStep
    }

    it('is named after the one the app said it hit', () => {
      const m = matchStep(tapAt({ button: { identifier: 'tab.list', label: 'List', traits: 1, frame: list.frame } }), ctxOf([list, hard]))
      expect(m.step).toEqual({ type: 'tapOn', selector: { text: 'List' } })
      expect(reachQuestions(tapAt({ button: { identifier: 'tab.list', label: 'List', traits: 1, frame: list.frame } }), ctxOf([list, hard]))).toEqual([list])
    })

    it('keeps the point when the app did not say, and asks the device nothing', () => {
      expect(matchStep(tapAt(), ctxOf([list, hard]))).toMatchObject({ step: { type: 'tapPoint', at: [0.408, 0.94] }, fragile: 'overlap' })
      expect(reachQuestions(tapAt(), ctxOf([list, hard]))).toEqual([])
    })

    it('goes by the frames when the reported element does not hold the point', () => {
      const elsewhere = el({ role: 'button', label: 'Form', identifier: 'tab.form', frame: { x: 0, y: 0.9, width: 0.2, height: 0.08 } })
      expect(matchStep(tapAt({ button: { identifier: 'tab.form', label: 'Form', traits: 1 } }), ctxOf([elsewhere, list, hard])))
        .toMatchObject({ fragile: 'overlap' })
    })

    it('is not kept from its name by an unnamed view across it', () => {
      // A background or a selection highlight: nothing a selector could name, so nothing the touch could be named after.
      const glow = el({ role: 'other', frame: { x: 0.3, y: 0.92, width: 0.2, height: 0.08 } })
      expect(matchStep(tapAt(), ctxOf([glow, hard])).step).toEqual({ type: 'tapOn', selector: { text: 'Hard' } })
    })

    it('is not kept from its name by an iOS scroll bar down the edge', () => {
      // Measured shape (effect-ios-keyboard.json): a named `other` at x 0.918–0.993 over every row.
      // A close button at the row's end, under the bar's edge: the button is hit, and the bar is no rival for it.
      const close = el({ role: 'button', label: 'Close', frame: { x: 0.9, y: 0.3, width: 0.06, height: 0.04 } })
      const bar = el({ role: 'other', label: 'Vertical scroll bar, 1 page', frame: { x: 0.918, y: 0.2, width: 0.075, height: 0.71 } })
      const [tap] = new Rec().touch([[0.93, 0.32]]).steps()
      expect(matchStep(tap!, ctxOf([close, bar])).step).toEqual({ type: 'tapOn', selector: { text: 'Close' } })
    })

    // Measured on iOS 26.5 (SwiftUI sample, 402 × 874 pt): a Toggle's switch runs 2 pt past its row's right edge.
    it('does not take a Toggle\'s row for a rival of the switch that overhangs it', () => {
      const row = el({ role: 'switch', label: 'Notifications', identifier: 'form.notify', frame: { x: 20 / 402, y: 208 / 874, width: 362 / 402, height: 28 / 874 } })
      const knob = el({ role: 'switch', label: '', frame: { x: 321 / 402, y: 208 / 874, width: 63 / 402, height: 28 / 874 } })
      const [tap] = new Rec().touch([[0.87, 0.254]]).steps()
      expect(matchStep(tap!, ctxOf([row, knob])).fragile).not.toBe('overlap')
    })

    it('reads a child flush with its parent\'s edge as inside it, past rounding', () => {
      const cell = el({ role: 'cell', label: 'Settings', frame: { x: 0, y: 0.5, width: 0.5, height: 0.1 } })
      const chevron = el({ role: 'button', label: 'More', frame: { x: 0.45, y: 0.52, width: 0.0500001, height: 0.06 } })
      const [tap] = new Rec().touch([[0.48, 0.55]]).steps()
      expect(matchStep(tap!, ctxOf([cell, chevron])).step).toEqual({ type: 'tapOn', selector: { text: 'More' } })
    })

    it('names the element hit inside a container the app reported', () => {
      // Android's touch report names the clickable row; the hit is its subtitle, whose centre takes the touch.
      const cell = el({ role: 'cell', identifier: 'cell.photos', frame: { x: 0, y: 0.3, width: 1, height: 0.1 } })
      const subtitle = el({ role: 'text', label: '12 items', frame: { x: 0.1, y: 0.35, width: 0.3, height: 0.03 } })
      const raw = { ...new Rec().touch([[0.2, 0.36]]).steps()[0]!, touched: { point: { x: 0.2, y: 0.36 }, moving: false,
        button: { identifier: 'cell.photos', traits: 1 }, element: { label: '12 items', traits: 0 } } } as RawStep
      expect(matchStep(raw, ctxOf([cell, subtitle])).step).toEqual({ type: 'tapOn', selector: { text: '12 items' } })
    })

    it('still names the smaller of two where one holds the other', () => {
      const bar = el({ role: 'other', label: 'Tab Bar', frame: { x: 0, y: 0.88, width: 1, height: 0.12 } })
      expect(matchStep(tapAt(), ctxOf([bar, hard])).step).toEqual({ type: 'tapOn', selector: { text: 'Hard' } })
    })
  })

  // #1125: the tree cannot see what covers an element on the device — an iOS row under the tab bar keeps its whole frame.
  describe('where the device says a touch on the element lands', () => {
    const row = el({ role: 'cell', label: 'Row 13', frame: { x: 0, y: 0.86, width: 1, height: 0.06 } })
    const tapRow = () => new Rec().touch([[0.1, 0.87]]).steps()[0]!
    const reachable = (atCentre: boolean) => ({ state: 'reachable' as const, point: [0.1, 0.87] as [number, number], atCentre, frame: row.frame })

    it('asks about the element under the point', () => {
      expect(reachQuestions(tapRow(), ctxOf([row]))).toEqual([row])
    })

    it('names it when the device reaches it at its centre', () => {
      expect(matchStep(tapRow(), ctxOf([row], { reach: [reachable(true)] })).step).toEqual({ type: 'tapOn', selector: { text: 'Row 13' } })
    })

    it('keeps the point when its centre is covered on the device, or all of it is', () => {
      for (const r of [reachable(false), { state: 'occluded' as const, by: 'Tab Bar' }]) {
        expect(matchStep(tapRow(), ctxOf([row], { reach: [r] }))).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'not-centre' })
      }
    })

    it('goes by the tree where the device cannot judge', () => {
      const m = matchStep(tapRow(), ctxOf([row], { reach: [{ state: 'unknown', reason: 'old agent' }] }))
      expect(m.step).toEqual({ type: 'tapOn', selector: { text: 'Row 13' } })
    })
  })

  it('never names an element by a label that may be what was typed into it', () => {
    // An Android password node of another class: secure, not an input, its label the masked text.
    const node = el({ role: 'other', label: '••••', secure: true, frame: { x: 0.2, y: 0.4, width: 0.6, height: 0.1 } })
    const [tap] = new Rec().touch([[0.5, 0.45]]).steps()
    const m = matchStep(tap!, ctxOf([node]))
    expect(JSON.stringify(m.step)).not.toContain('••••')
  })

  it('places an iOS point by the app\'s turn, and an Android body-mode point by the screen\'s settled turn', () => {
    // iOS sends the portrait framebuffer; a landscape app (turn 90) draws (0.2, 0.3) of the frame at (0.7, 0.2).
    const [ios] = new Rec().touch([[0.2, 0.3]]).steps()
    expect(matchStep(ios!, { tree: [], interfaceTurn: 90 }).step).toEqual({ type: 'tapPoint', at: [0.7, 0.2] })
    // Body mode sends the frame's own point; the recorded chrome lags and is not read.
    const [android] = new Rec().chrome({ streamRotation: 0 }).touch([[0.2, 0.3]], { space: 'frame' }).steps()
    expect(matchStep(android!, { tree: [], frameTurn: 270 }).step).toEqual({ type: 'tapPoint', at: [0.3, 0.8] })
    // A point with no space is already the screen's, whatever the frame does.
    const [plain] = new Rec().touch([[0.2, 0.3]]).steps()
    expect(matchStep(plain!, { tree: [], frameTurn: 270 }).step).toEqual({ type: 'tapPoint', at: [0.2, 0.3] })
  })

  describe('typing', () => {
    const field = (over: Partial<UIElement>) => el({ role: 'input', label: '', frame: { x: 0.1, y: 0.3, width: 0.8, height: 0.08 }, ...over })
    const [text] = new Rec().type('hunter').steps()

    it('writes typing into a field known not to hide it', () => {
      expect(matchStep(text!, ctxOf([field({ focused: true, secure: false })])).step).toEqual({ type: 'inputText', text: 'hunter' })
    })

    it.each([
      ['a field that hides its text', { focused: true, secure: true }, true],
      ['a field that cannot say', { focused: true }, false],
    ] as const)('keeps it out of the flow for %s', (_, over, known) => {
      const m = matchStep(text!, ctxOf([field(over)]))
      expect(m.step).toBeNull()
      expect(m.secret).toEqual({ value: 'hunter', known })
    })

    it('writes a field\'s read value as replacing it, and marks a guess where a read was tried and failed', () => {
      const typed = (over: Partial<Extract<RawStep, { kind: 'text' }>>) => ({ ...text!, ...over }) as RawStep
      const plain = ctxOf([field({ focused: true, secure: false })])
      expect(matchStep(typed({ text: '안녕', replace: true }), plain)).toEqual({ raw: expect.anything(), step: { type: 'inputText', text: '안녕', replace: true } })
      expect(matchStep(typed({ fieldRead: 'unread' }), plain)).toMatchObject({ step: { type: 'inputText', text: 'hunter' }, fragile: 'field-unread' })
      // A secret's value is the same guess, so it is marked too; a secure field was never going to be read.
      expect(matchStep(typed({ fieldRead: 'unread' }), ctxOf([field({ focused: true, secure: true })]))).toMatchObject({ step: null, fragile: 'field-unread' })
      expect(matchStep(typed({ fieldRead: 'secure' }), ctxOf([field({ focused: true, secure: true })])).fragile).toBeUndefined()
    })

    // Review of #1143: with no field read in the whole capture (an agent without `field-value`, a Mac over its memory
    // line), the segmenter marks nothing, and the guess went out unmarked. Android's keys go through Gboard, which
    // composes them in its own language as iOS's IME does, so it is the same guess there.
    it('marks a run the relay never read as a guess, on either platform', () => {
      const field0 = [field({ focused: true, secure: false })]
      expect(matchStep(text!, ctxOf(field0, { platform: 'ios' })).fragile).toBe('field-unread')
      expect(matchStep(text!, ctxOf(field0, { platform: 'android' })).fragile).toBe('field-unread')
      expect(matchStep({ ...text!, text: '안녕', replace: true } as RawStep, ctxOf(field0, { platform: 'ios' })).fragile).toBeUndefined()
      expect(matchStep({ ...text!, fieldRead: 'secure' } as RawStep, ctxOf([field({ focused: true, secure: true })], { platform: 'ios' })).fragile).toBeUndefined()
    })

    // Review of #1143: Match can find another field focused than the one typed into, and a plain one wrote the guess
    // into the file.
    it('keeps a run read as a password field a secret, whatever field Match finds focused', () => {
      const plain = ctxOf([field({ focused: true, secure: false })])
      expect(matchStep({ ...text!, fieldRead: 'secure' } as RawStep, plain)).toMatchObject({ step: null, secret: { value: 'hunter', known: true } })
    })

    it('keeps it out when no field has focus', () => {
      expect(matchStep(text!, ctxOf([field({ secure: false })])).secret).toBeDefined()
    })

    it('keeps it out when focus is in a secret field after it', () => {
      const after = [SCREEN, field({ focused: true, secure: true })]
      expect(matchStep(text!, ctxOf([field({ focused: true, secure: false })], { treeAfter: after })).secret).toBeDefined()
    })

    // Android sets a field's text since #1135, so a paste of any text replays as typed, as on iOS.
    it('takes a paste of any text on both platforms', () => {
      const r = new Rec()
      r.msg({ type: 'clipboard:write', sessionId: 's', requestId: 'c', payload: { text: '김철수', pasteAfter: true } }, true)
      const [korean] = r.steps()
      const ctx = ctxOf([field({ focused: true, secure: false })], { platform: 'android' })
      expect(matchStep(korean!, ctx).step).toEqual({ type: 'inputText', text: '김철수' })
      expect(matchStep(korean!, { ...ctx, platform: 'ios' }).step).toEqual({ type: 'inputText', text: '김철수' })
    })
  })

  it('says a key that types nothing as a key, with its modifiers', () => {
    const [enter, chord] = new Rec().key('Enter').key('KeyA', 0x08).steps()
    expect(matchStep(enter!, ctxOf([])).step).toEqual({ type: 'pressKey', code: 'Enter' })
    expect(matchStep(chord!, ctxOf([])).step).toEqual({ type: 'pressKey', code: 'KeyA', modifiers: ['meta'] })
  })

  it('leaves out what a flow cannot say, with the reason', () => {
    const r = new Rec().touch([[0.5, 0.5], [0.5, 0.7]], { holdMs: 700 }).touch([[0.5, 0.5]], { ok: false }).install()
    r.msg({ type: 'network:set', sessionId: 's', requestId: 'n', payload: { offline: true } }, false)
    expect(r.steps().map((s) => matchStep(s, ctxOf([])).skipped)).toEqual(['hold-drag', 'refused', 'install', 'refused'])
  })

  describe('a network switch (#1552)', () => {
    const net = (r: Rec, offline: boolean, ok?: boolean) => r.wait(5_000).msg({ type: 'network:set', sessionId: 's', requestId: r.id(), payload: { offline } }, ok)
    const report = (r: Rec, offline: boolean) => { r.entries.push({ at: r.t + 20, kind: 'network', offline }); return r }
    const flowOf = (steps: RawStep[]) => flowSteps(toFlowSteps(steps.map((s) => matchStep(s, ctxOf([])))), { appId: 'com.x' }).map((s) => s.type)

    it('is a setNetwork step, and says of the steps after it that they were taken offline', () => {
      const r = new Rec().launch()
      net(r, true, true).wait(1_000).touch([[0.5, 0.5]])
      net(r, false, true).wait(1_000).touch([[0.5, 0.5]])
      const steps = r.steps()
      expect(steps.map((s) => s.whileOffline ?? false)).toEqual([false, false, true, true, false])
      expect(matchStep(steps[1]!, ctxOf([])).step).toEqual({ type: 'setNetwork', network: 'offline' })
      expect(matchStep(steps[3]!, ctxOf([])).step).toEqual({ type: 'setNetwork', network: 'online' })
    })

    it('changes nothing after it when the device refused it, and goes by the device\'s own report', () => {
      const refused = net(new Rec().launch(), true, false).wait(1_000).touch([[0.5, 0.5]])
      expect(refused.steps()[2]!.whileOffline).toBeUndefined()
      // Never answered: the report says where it is.
      const reported = report(net(new Rec().launch(), true), true).wait(1_000).touch([[0.5, 0.5]])
      expect(reported.steps()[2]!.whileOffline).toBe(true)
      expect(report(reported, false).wait(1_000).touch([[0.5, 0.5]]).steps().at(-1)!.whileOffline).toBeUndefined()
    })

    // A step whose outcome is not known is replayed, so what follows was made offline (Android just booted: `state-unconfirmed`).
    it('counts when it was never answered', () => {
      const steps = net(new Rec().install(), true).launch().steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'network', 'launch'])
      expect(steps[2]!.whileOffline).toBe(true)
    })

    // What a tap made offline brought ("You're offline") is there to check: going back online cuts nothing.
    it('cuts short what a tap began only when it goes offline', () => {
      const r = net(new Rec().launch(), true, true).wait(5_000).touch([[0.5, 0.5]]).wait(-4_000)
      const [, , touch, on] = net(r, false, true).steps()
      expect(on!.at - touch!.endAt).toBeLessThan(CUT_SHORT_MS)
      expect(cutsShort(touch, on!)).toBe(false)
      expect(cutsShort(touch, { ...on!, offline: true } as RawStep)).toBe(true)
    })

    // The agent restarted and the boot brought it online, or the filter let go: the tap after it was made online.
    it('is put in where the device came back by itself', () => {
      const r = report(net(new Rec().launch(), true, true), true).wait(4_000).touch([[0.5, 0.5]])
      const steps = report(r, false).wait(9_000).touch([[0.5, 0.5]]).touch([[0.5, 0.5]]).steps()
      expect(steps.map((s) => (s.kind === 'network' ? s.offline : s.kind))).toEqual(['launch', true, 'tap', false, 'tap', 'tap'])
      expect(steps.map((s) => s.whileOffline ?? false)).toEqual([false, false, true, true, false, false])
      expect(cutsShort(steps[2], { ...steps[3]!, at: steps[2]!.endAt })).toBe(false)
    })

    // A press held while the device came back was begun offline, and was made in that.
    it('is put in after a gesture the device came back during', () => {
      const down = net(new Rec().launch(), true, true).wait(4_000)
      down.msg({ type: 'input:touch:start', sessionId: 's', payload: { x: 0.5, y: 0.5 } })
      const r = report(down, false).wait(1_000)
      r.msg({ type: 'input:touch:end', sessionId: 's', requestId: r.id() }, true)
      const steps = r.wait(1_000).touch([[0.5, 0.5]]).steps()
      expect(steps.map((s) => (s.kind === 'network' ? s.offline : s.kind))).toEqual(['launch', true, 'longPress', false, 'tap'])
      expect(steps.map((s) => s.whileOffline ?? false)).toEqual([false, false, true, true, false])
      expect(steps[3]!.at).toBeGreaterThanOrEqual(steps[2]!.endAt)
    })

    it('is not put in for a replay between two steps, which leaves it where it was', () => {
      const r = report(net(new Rec().launch(), true, true), true)
      expect(report(report(r, false), true).wait(1_000).touch([[0.5, 0.5]]).steps().map((s) => s.kind)).toEqual(['launch', 'network', 'tap'])
    })

    it('is where a capture begun offline starts', () => {
      expect(report(new Rec(), true).launch().steps()[0]!.whileOffline).toBe(true)
    })

    it('leaves the default range at the launch, which says it was made offline', () => {
      const steps = net(new Rec().install(), true, true).launch().touch([[0.5, 0.5]]).steps()
      const range = defaultRange(steps)
      expect(range).toEqual({ start: 2, end: 4 })
      expect(steps[range.start]!.whileOffline).toBe(true)
      // Moved back to the switch, the range still starts with a launch.
      expect(rangeWarnings(steps, { start: 1, end: 4 })).toEqual([])
      expect(rangeWarnings(net(new Rec(), true, true).touch([[0.5, 0.5]]).steps(), { start: 0, end: 2 })).toEqual(['no-launch-at-start'])
    })

    // Made on the home screen on the way to the icon, it does not hold the range there: the first tap in the app says it.
    it('is passed over with the home-screen steps the range leaves out', () => {
      const r = new Rec().install().wait(500).touch([[0.9, 0.5], [0.1, 0.5]]).landed('home')
      net(r, true, true)
      r.entries.push({ at: r.t - 1_000, kind: 'keyboard', requestedAt: r.t - 1_100, keyboard: { shown: false, onHome: true }, settled: true })
      r.wait(500).touch([[0.5, 0.5]]).landed('home').wait(2_000).touch([[0.2, 0.2]]).landed('app')
      const steps = r.steps()
      expect(steps.map((s) => s.kind)).toEqual(['install', 'swipe', 'network', 'tap', 'tap'])
      expect(defaultRange(steps)).toEqual({ start: 4, end: 5 })
      expect(steps[4]!.whileOffline).toBe(true)
    })

    it('adds no launch behind a flow that goes offline and then launches', () => {
      expect(flowOf(net(new Rec(), true, true).launch().steps())).toEqual(['clearState', 'setNetwork', 'launchApp'])
      expect(flowOf(net(new Rec(), true, true).touch([[0.5, 0.5]]).steps())).toEqual(['clearState', 'launchApp', 'setNetwork', 'tapPoint'])
    })

    it('cuts short what an action just before it began, up to three seconds', () => {
      const pair = (gap: number, first = (r: Rec) => r.touch([[0.5, 0.5]])) => {
        const r = first(new Rec())
        r.wait(gap).msg({ type: 'network:set', sessionId: 's', requestId: 'n', payload: { offline: true } }, true)
        return r.steps()
      }
      const cuts = (steps: RawStep[]) => cutsShort(steps[0], steps[1]!)
      expect(cuts(pair(CUT_SHORT_MS))).toBe(true)
      expect(cuts(pair(CUT_SHORT_MS + 1))).toBe(false)
      expect(cuts(pair(500, (r) => r.key('Enter')))).toBe(true)
      expect(cuts(pair(500, (r) => r.launch()))).toBe(false)
      expect(cutsShort(undefined, pair(500)[1]!)).toBe(false)
    })

    it('leaves a touch to be watched where the person put a check before the switch', () => {
      const r = new Rec().touch([[0.5, 0.5]])
      r.wait(500).msg({ type: 'network:set', sessionId: 's', requestId: 'n', payload: { offline: true } }, true)
      const [touch, off] = r.steps().map((s) => matchStep(s, ctxOf([])))
      expect(cutShort([touch!, off!])).toEqual(new Set([touch!.step]))
      expect(cutShort([touch!, { raw: touch!.raw, step: { type: 'assertVisible', selector: { text: 'Uploading' } } }, off!]).size).toBe(0)
    })
  })

  it('turns a rotate into the orientation it ended in', () => {
    const r = new Rec()
    r.msg({ type: 'input:rotate', sessionId: 's', payload: { direction: 'clockwise' } })
    r.msg({ type: 'input:rotate', sessionId: 's', payload: { orientation: 'portrait' } })
    const [turn, upright] = r.steps()
    expect(matchStep(turn!, ctxOf([], { orientationAfter: 'landscape' })).step).toEqual({ type: 'setOrientation', orientation: 'landscape' })
    // Upside down was reported, but a flow cannot turn a device there; no report at all is another reason to leave it out.
    expect(matchStep(turn!, ctxOf([], { orientationAfter: 'upside-down' })).skipped).toBe('orientation-upside-down')
    expect(matchStep(turn!, ctxOf([])).skipped).toBe('orientation-unknown')
    expect(matchStep(upright!, ctxOf([])).step).toEqual({ type: 'setOrientation', orientation: 'portrait' })
  })

  it('names a posture by its end of the list', () => {
    const postures = [{ id: 'CLOSED', label: 'Folded' }, { id: 'HALF', label: 'Half' }, { id: 'OPENED', label: 'Open' }]
    const r = new Rec()
    for (const postureId of ['CLOSED', 'HALF', 'OPENED']) r.msg({ type: 'input:posture', sessionId: 's', payload: { postureId } })
    expect(r.steps().map((s) => matchStep(s, ctxOf([], { postures })).step?.type ?? matchStep(s, ctxOf([], { postures })).skipped))
      .toEqual(['setPosture', 'posture-between', 'setPosture'])
  })
})

describe('matchStep: the soft keyboard (#1135)', () => {
  const step = (over: Partial<RawStep> & Pick<RawStep, 'kind'>): RawStep =>
    ({ at: 0, endAt: 1, outcome: 'landed', messages: [], ...over } as RawStep)

  it('keeps a key on the keyboard out of the flow, with the reason', () => {
    expect(matchStep(step({ kind: 'keyboardKey', point: [0.5, 0.8] }), ctxOf([]))).toMatchObject({ step: null, skipped: 'keyboard-key' })
  })

  // Review: a "show password" left on reads the field as plain text at replay; the asked value must stay out of YAML.
  it('keeps a password the person gave a secret though the replayed field reads as plain text', () => {
    const plain = el({ role: 'input', secure: false, focused: true, identifier: 'form.password' })
    const asked = step({ kind: 'text', text: 's3cret', replace: true, fieldRead: 'secure', askValue: true })
    expect(matchStep(asked, ctxOf([plain], { treeAfter: [SCREEN, plain] }))).toMatchObject({ step: null, secret: { value: 's3cret', known: true } })
  })

  it('says the action key as imeAction', () => {
    expect(matchStep(step({ kind: 'imeAction' }), ctxOf([])).step).toEqual({ type: 'imeAction' })
  })

  it('marks a touch the reads could not judge, above the reason it would have had', () => {
    const tap = step({ kind: 'tap', point: [0.5, 0.5], keyboard: 'unknown' })
    expect(matchStep(tap, ctxOf([el({ label: 'OK', frame: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 } })]))).toMatchObject({
      step: { type: 'tapOn' }, fragile: 'keyboard-unknown',
    })
    expect(matchStep(tap, ctxOf([])).fragile).toBe('keyboard-unknown')
  })

  it('labels them without what was typed', () => {
    expect(rawStepLabel(step({ kind: 'keyboardKey', point: [0.5, 0.8] }))).toBe('keyboard key')
    expect(rawStepLabel(step({ kind: 'imeAction' }))).toBe('imeAction')
  })

  it('writes imeAction as the bare keyword, and reads it back', () => {
    const steps = [{ type: 'pressKey' as const, code: 'KeyA' }, { type: 'imeAction' as const }]
    const yaml = flowToYaml({ name: 'f', steps })
    expect(yaml).toContain('- imeAction\n')
    expect(parseFlow(yaml, 'f.yaml').steps).toEqual(steps)
  })
})

describe('toFlowSteps', () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => el({ role: 'cell', label: `Item ${i}`, frame: { x: 0, y: i * 0.1, width: 1, height: 0.1 } }))
  const item30 = el({ role: 'cell', label: 'Item 30', frame: { x: 0, y: 0.5, width: 1, height: 0.1 } })
  // The same list after the swipe: its rows moved up with the finger, and Item 30 came on. A scroll, as a device shows it.
  const scrolledTo30 = [...list(8).map((e) => ({ ...e, frame: { ...e.frame, y: e.frame.y - 0.3 } })).filter((e) => e.frame.y >= 0), item30]

  it('turns a swipe that brought the tapped element on screen into scroll until it', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(list(8))), matchStep(tap!, ctxOf(scrolledTo30))])
    expect(flow.steps.map((s) => s.step)).toEqual([
      { type: 'scroll', direction: 'down', until: { label: 'Item 30', exact: true } },
      { type: 'tapOn', selector: { text: 'Item 30' } },
    ])
    expect(flow.steps[0]!.auto).toBe(true)
  })

  // A drag-and-drop that completed a puzzle brought Retry on a new screen (iOS, wdio demo app). As a scroll, Verify never
  // dragged the last piece and searched for Retry on the puzzle.
  it('keeps a swipe after which the screen was replaced, not scrolled', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
    const puzzle = [el({ label: 'Drag and Drop', frame: { x: 0.2, y: 0.1, width: 0.6, height: 0.05 } }), el({ role: 'image', identifier: 'drag-c1', frame: { x: 0.4, y: 0.8, width: 0.2, height: 0.1 } })]
    const done = [el({ label: 'Congratulations', frame: { x: 0.2, y: 0.4, width: 0.6, height: 0.05 } }), el({ label: 'Retry', frame: { x: 0.3, y: 0.5, width: 0.4, height: 0.08 } })]
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(puzzle)), matchStep(tap!, ctxOf(done))])
    expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
  })

  // A fling past a whole screen leaves nothing in common; inside a scroll container it is still a scroll.
  it('turns a swipe inside a list into a scroll even when nothing on screen stayed', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
    const table = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.9 } })
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([table, ...list(8)])), matchStep(tap!, ctxOf([table, item30]))])
    expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
  })

  // #1178: Match's trace that the swipe's screen was not compared goes with the scroll it becomes.
  it('keeps a swipe\'s not-compared trace on the scroll it becomes', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
    const table = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.9 } })
    const flow = toFlowSteps([{ ...matchStep(swipe!, ctxOf([table, ...list(8)])), notCompared: true }, matchStep(tap!, ctxOf([table, item30]))])
    expect(flow.steps[0]).toMatchObject({ step: { type: 'scroll' }, notCompared: true })
    expect(flow.steps[1]!.notCompared).toBeUndefined()
  })

  // Review: the view a touch begins on takes the scroll, so a fling that ends in the tab bar is still one.
  it('takes a swipe begun in a list and ended below it for a scroll', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.6], [0.5, 0.1]]).touch([[0.5, 0.55]]).steps()
    const table = el({ role: 'list', frame: { x: 0, y: 0.2, width: 1, height: 0.6 } })
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([table, ...list(8)])), matchStep(tap!, ctxOf([table, item30]))])
    expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
  })

  // A sideways swipe on a row of a vertical list reveals its Delete; as a scroll, the engine's swipe across the middle
  // of the screen would reveal another row's, or none.
  it('keeps a sideways swipe in a vertical list as a swipe', () => {
    const [swipe, tap] = new Rec().touch([[0.8, 0.35], [0.4, 0.35]]).touch([[0.9, 0.35]]).steps()
    const table = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
    const row = (x: number) => el({ role: 'cell', label: 'Mail from Ann', frame: { x, y: 0.3, width: 1, height: 0.1 } })
    const del = el({ role: 'button', label: 'Delete', frame: { x: 0.8, y: 0.3, width: 0.2, height: 0.1 } })
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([table, row(0), ...list(3)])), matchStep(tap!, ctxOf([table, row(-0.2), del, ...list(3)]))])
    expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
  })

  // A carousel inside a vertical list scrolls sideways: the innermost list decides.
  it('takes a sideways swipe in a carousel inside a vertical list for a scroll', () => {
    const [swipe, tap] = new Rec().touch([[0.8, 0.35], [0.2, 0.35]]).touch([[0.5, 0.35]]).steps()
    const table = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
    const carousel = el({ role: 'list', frame: { x: 0, y: 0.25, width: 1, height: 0.2 } })
    const card = (n: number, x: number) => el({ role: 'cell', label: `Card ${n}`, frame: { x, y: 0.27, width: 0.4, height: 0.16 } })
    const flow = toFlowSteps([
      matchStep(swipe!, ctxOf([table, carousel, card(1, 0.05), card(2, 0.55)])),
      matchStep(tap!, ctxOf([table, carousel, card(2, -0.05), card(3, 0.45)])),
    ])
    expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'right' })
  })

  // The list's axis from its items where its frame would say otherwise, and from its frame (height counted twice) where
  // the items cannot say.
  describe('the way a list scrolls', () => {
    it('is sideways for items side by side, though the frame is tall: a pager of cards', () => {
      const [swipe, tap] = new Rec().touch([[0.8, 0.5], [0.2, 0.5]]).touch([[0.5, 0.5]]).steps()
      const pager = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const card = (n: number, x: number) => el({ role: 'cell', label: `Card ${n}`, frame: { x, y: 0.2, width: 0.4, height: 0.6 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([pager, card(1, 0.05), card(2, 0.55)])), matchStep(tap!, ctxOf([pager, card(2, -0.05), card(3, 0.45)]))])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'right' })
    })

    // Review: a container around a full-screen list (a window) lies within its frame too, and as the outermost element
    // it hid the cards; the frame then said vertical.
    it('is sideways for a full-screen row of cards inside a window of the same size', () => {
      const [swipe, tap] = new Rec().touch([[0.8, 0.5], [0.2, 0.5]]).touch([[0.5, 0.5]]).steps()
      const window = el({ role: 'other', label: 'Window', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const pager = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const card = (n: number, x: number) => el({ role: 'cell', label: `Card ${n}`, frame: { x, y: 0.2, width: 0.4, height: 0.6 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([window, pager, card(1, 0.05), card(2, 0.55)])),
        matchStep(tap!, ctxOf([window, pager, card(2, -0.05), card(3, 0.45)])),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'right' })
    })

    // Review: a cell the size of its list is one of its items, not a container around it; dropped, the two controls
    // side by side inside it read as a row and the sideways swipe that showed Delete became a scroll.
    it('keeps a list-sized cell as an item: a sideways swipe on its row stays a swipe', () => {
      const [swipe, tap] = new Rec().touch([[0.8, 0.35], [0.4, 0.35]]).touch([[0.9, 0.35]]).steps()
      const table = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const row = (x: number) => [
        el({ role: 'cell', label: 'Mail from Ann', frame: { x, y: 0.1, width: 1, height: 0.8 } }),
        el({ role: 'text', label: 'Mail from Ann', frame: { x: x + 0.05, y: 0.32, width: 0.4, height: 0.06 } }),
        el({ role: 'button', label: 'Star', frame: { x: x + 0.6, y: 0.32, width: 0.1, height: 0.06 } }),
      ]
      const del = el({ role: 'button', label: 'Delete', frame: { x: 0.8, y: 0.1, width: 0.2, height: 0.8 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([table, ...row(0)])), matchStep(tap!, ctxOf([table, ...row(-0.2), del]))])
      expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
    })

    // #1196: a frame is fractions of the tree's space, so its shape needs that space's aspect. A list 0.3 wide and 0.5
    // tall is taller than wide on a phone held upright (×2) and wider than tall in landscape (×0.45).
    describe('by its frame, in the tree\'s own aspect', () => {
      const one = el({ role: 'list', frame: { x: 0.35, y: 0.25, width: 0.3, height: 0.5 } })
      const card = (n: number) => el({ role: 'cell', label: `Card ${n}`, frame: { x: 0.37, y: 0.3, width: 0.26, height: 0.4 } })
      const flowOf = (from: [number, number], to: [number, number], aspect?: number) => {
        const [swipe, tap] = new Rec().touch([from, to]).touch([[0.5, 0.5]]).steps()
        const extra = aspect === undefined ? {} : { screenAspect: aspect }
        return toFlowSteps([matchStep(swipe!, ctxOf([one, card(1)], extra)), matchStep(tap!, ctxOf([one, card(2)], extra))])
      }

      it('is sideways in landscape: a sideways swipe in it is a scroll, a vertical one stays a swipe', () => {
        expect(flowOf([0.6, 0.5], [0.4, 0.5], 0.45).steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'right' })
        expect(flowOf([0.5, 0.65], [0.5, 0.35], 0.45).steps[0]!.step?.type).toBe('swipe')
      })

      it('is vertical held upright, and with no aspect, as a phone held upright', () => {
        for (const aspect of [2.2, undefined]) {
          expect(flowOf([0.5, 0.65], [0.5, 0.35], aspect).steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
          expect(flowOf([0.6, 0.5], [0.4, 0.5], aspect).steps[0]!.step?.type).toBe('swipe')
        }
      })
    })

    it('is vertical for items stacked, though the frame is wide: a sideways swipe on a short list\'s row stays a swipe', () => {
      const [swipe, tap] = new Rec().touch([[0.8, 0.35], [0.4, 0.35]]).touch([[0.9, 0.35]]).steps()
      const short = el({ role: 'list', frame: { x: 0, y: 0.2, width: 1, height: 0.4 } })
      const rows = (shift: number) => [0.25, 0.35, 0.45].map((y, i) => el({ role: 'cell', label: `Mail ${i}`, frame: { x: i === 1 ? shift : 0, y, width: 1, height: 0.08 } }))
      const del = el({ role: 'button', label: 'Delete', frame: { x: 0.8, y: 0.35, width: 0.2, height: 0.08 } })
      // A tab outside the list is not one of its items: counted, the layout would read as a grid.
      const tab = el({ role: 'tab', label: 'Inbox', frame: { x: 0.05, y: 0.92, width: 0.2, height: 0.06 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([short, ...rows(0), tab])), matchStep(tap!, ctxOf([short, ...rows(-0.2), del, tab]))])
      expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
    })

    // Review: trees are flat, so a row's label and switch sit beside it; only the rows count. A short list (under half
    // the screen) read by its frame would have been sideways, and its vertical scroll would have stayed a swipe.
    it('reads rows by their outermost frames, not the labels and switches inside them', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.75], [0.5, 0.55]]).touch([[0.5, 0.63]]).steps()
      const sheet = el({ role: 'list', frame: { x: 0, y: 0.5, width: 1, height: 0.4 } })
      const row = (n: number, y: number) => [
        el({ role: 'cell', label: `Setting ${n}`, frame: { x: 0, y, width: 1, height: 0.08 } }),
        el({ role: 'text', label: `Setting ${n}`, frame: { x: 0.05, y: y + 0.02, width: 0.4, height: 0.04 } }),
        el({ role: 'switch', label: `Setting ${n}`, identifier: `switch.${n}`, frame: { x: 0.8, y: y + 0.02, width: 0.12, height: 0.04 } }),
      ]
      const scrollBar = el({ label: 'Vertical scroll bar', frame: { x: 0.99, y: 0.52, width: 0.01, height: 0.3 } })
      const before = [sheet, ...row(1, 0.52), ...row(2, 0.62), ...row(3, 0.72), scrollBar]
      const after = [sheet, ...row(3, 0.52), ...row(4, 0.62), ...row(5, 0.72), scrollBar]
      const flow = toFlowSteps([matchStep(swipe!, ctxOf(before)), matchStep(tap!, ctxOf(after))])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    // A pager shows one page (pages off screen are dropped from the tree), so its way cannot be read and its frame says
    // vertical: a sideways swipe on it stays a swipe, which replayed at its points turns the same one page.
    it('keeps a sideways swipe on a tall pager as a swipe', () => {
      const [swipe, tap] = new Rec().touch([[0.8, 0.5], [0.2, 0.5]]).touch([[0.5, 0.75]]).steps()
      const pager = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const page = (n: number, x: number) => [
        el({ label: `Page ${n}`, identifier: `page.${n}`, frame: { x, y: 0.1, width: 1, height: 0.8 } }),
        el({ role: 'text', label: `Title ${n}`, frame: { x: x + 0.1, y: 0.2, width: 0.8, height: 0.06 } }),
      ]
      const next = el({ role: 'button', label: 'Start', frame: { x: 0.3, y: 0.72, width: 0.4, height: 0.06 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([pager, ...page(1, 0)])), matchStep(tap!, ctxOf([pager, ...page(2, 0), next]))])
      expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
    })

    // #1218, iOS 26.4 held sideways: a list filling the screen is wider than tall, so read by its frame it scrolled
    // sideways and a vertical scroll in it stayed a swipe. Its rows say otherwise once they are counted.
    describe('a full-screen list on a screen turned sideways', () => {
      const aspect = 0.46
      const table = el({ role: 'list', identifier: 'list.table', frame: { x: 0, y: 0.066, width: 1, height: 0.934 } })
      // iOS lists each row twice, as its cell and as the button inside it, in one frame.
      const rows = (first: number, top: number) => Array.from({ length: 8 }, (_, i) => {
        const frame = { x: 0, y: top + i * 0.133, width: 1, height: 0.133 }
        return [el({ role: 'cell', frame: { ...frame } }), el({ role: 'button', label: `Row ${first + i}`, identifier: `list.row.${first + i}`, frame: { ...frame } })]
      }).flat().filter((e) => e.frame.y < 1)
      const flowOf = (floating: UIElement[]) => {
        const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.62, 0.3]]).touch([[0.15, 0.75]]).steps()
        return toFlowSteps([
          matchStep(swipe!, ctxOf([table, ...rows(0, 0.066), ...floating], { screenAspect: aspect })),
          matchStep(tap!, ctxOf([table, ...rows(6, -0.07), ...floating], { screenAspect: aspect })),
        ])
      }

      it('is vertical by its rows, though cell and button share a frame', () => {
        expect(flowOf([]).steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
      })

      // What else the tree held: a dimming overlay over the bottom rows, a label and a button floating over the list, the
      // tab bar. Most of the items stand in one column; the one off it no longer sends the list to its frame.
      it('is vertical by most of its items, past a button floating off their column', () => {
        const floating = [
          el({ role: 'image', label: 'AdditionalDimmingOverlay', frame: { x: 0, y: 0.684, width: 1, height: 0.316 } }),
          el({ role: 'text', label: 'Decor', identifier: 'list.decor', frame: { x: 0.445, y: 0.318, width: 0.11, height: 0.113 } }),
          el({ role: 'button', label: 'Add', identifier: 'list.fab', frame: { x: 0.846, y: 0.654, width: 0.066, height: 0.142 } }),
          el({ role: 'tab', label: 'Tab Bar', frame: { x: 0, y: 0.837, width: 1, height: 0.163 } }),
        ]
        expect(flowOf(floating).steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
      })
    })

    // Review of #1218: with no slant limit, a pan on a slant across a sheet scrollable both ways read as down, through
    // the list it began in, and `scroll` would never have reached the column to the right.
    it('keeps a swipe that moved the content on a slant as a swipe', () => {
      const [swipe, tap] = new Rec().touch([[0.65, 0.6], [0.35, 0.35]]).touch([[0.8, 0.85]]).steps()
      const sheet = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const grid = (dx: number, dy: number) => Array.from({ length: 12 * 6 }, (_, k) => {
        const r = Math.floor(k / 6), c = k % 6
        return el({ role: 'cell', label: `R${r}C${c}`, frame: { x: c * 0.25 + dx, y: r * 0.1 + dy, width: 0.25, height: 0.1 } })
      }).filter((e) => e.frame.x < 1 && e.frame.y < 1 && e.frame.x + e.frame.width > 0 && e.frame.y + e.frame.height > 0)
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([sheet, ...grid(0, 0)], { screenAspect: 2.17 })),
        matchStep(tap!, ctxOf([sheet, ...grid(-0.25, -0.2)], { screenAspect: 2.17 })),
      ])
      expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
    })

    // Re-review of #1218: a collapsing header's title slides up and over while the rows scroll straight. One element on a
    // slant is not the content panned on one.
    it('takes a scroll for one, though a collapsing title moved on a slant', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.4]]).touch([[0.5, 0.75]]).steps()
      const table = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const items = (first: number, top: number) => Array.from({ length: 12 }, (_, i) => el({ role: 'cell', label: `Item ${first + i}`, frame: { x: 0, y: top + i * 0.1, width: 1, height: 0.1 } }))
        .filter((e) => e.frame.y < 1 && e.frame.y + e.frame.height > 0)
      const title = (x: number, y: number) => el({ role: 'text', label: 'Profile', frame: { x, y, width: 0.3, height: 0.05 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([table, title(0.08, 0.2), ...items(0, 0.3)])),
        matchStep(tap!, ctxOf([table, title(0.18, 0.04), ...items(4, -0.1)])),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    // Counted by element, not by group: unlabelled cells are one group of the same identity, however many rows they are,
    // and two things sliding on a slant over them (a title, an avatar) are two.
    it('takes a scroll for one, though two things slid on a slant over a group of unlabelled rows', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.4]]).touch([[0.5, 0.75]]).steps()
      const table = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const cells = (top: number) => Array.from({ length: 7 }, (_, i) => el({ role: 'cell', frame: { x: 0, y: top + i * 0.1, width: 1, height: 0.1 } }))
      const header = (x: number, y: number) => [
        el({ role: 'text', label: 'Profile', frame: { x, y, width: 0.3, height: 0.05 } }),
        el({ role: 'image', label: 'Avatar', frame: { x: x + 0.3, y, width: 0.1, height: 0.05 } }),
      ]
      const target = el({ role: 'button', label: 'Sign out', frame: { x: 0.1, y: 0.72, width: 0.8, height: 0.06 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([table, ...header(0.08, 0.2), ...cells(0.3)])),
        matchStep(tap!, ctxOf([table, ...header(0.18, 0.04), ...cells(-0.1), target])),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    // CodeRabbit on #1429: a group's pairs move together within a hundredth of each other, so one jittering a little past
    // it does not make the rest slanted: each pair is judged by its own move.
    it('takes a scroll for one, though the first of a group of unlabelled rows jittered sideways', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.4]]).touch([[0.5, 0.75]]).steps()
      const table = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const cells = (top: number, jitter: (i: number) => number) => Array.from({ length: 7 }, (_, i) =>
        el({ role: 'cell', frame: { x: jitter(i), y: top + i * 0.1, width: 1, height: 0.1 } }))
      const target = el({ role: 'button', label: 'Sign out', frame: { x: 0.1, y: 0.72, width: 0.8, height: 0.06 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([table, ...cells(0.3, () => 0)])),
        matchStep(tap!, ctxOf([table, ...cells(-0.1, (i) => (i === 0 ? 0.012 : 0.004)), target])),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    // The other way round: unlabelled tiles are one group too, and six of them panned on a slant outnumber two labels that
    // went straight up, however the group is weighed.
    it('keeps a swipe where a group of unlabelled tiles moved on a slant past two that went straight', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.45, 0.4]]).touch([[0.5, 0.75]]).steps()
      const sheet = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
      const tiles = (dx: number, dy: number) => Array.from({ length: 6 }, (_, k) =>
        el({ role: 'image', frame: { x: 0.1 + (k % 3) * 0.3 + dx, y: 0.3 + Math.floor(k / 3) * 0.2 + dy, width: 0.2, height: 0.15 } }))
      const labels = (dy: number) => [
        el({ role: 'text', label: 'North', frame: { x: 0.02, y: 0.4 + dy, width: 0.06, height: 0.03 } }),
        el({ role: 'text', label: 'South', frame: { x: 0.02, y: 0.6 + dy, width: 0.06, height: 0.03 } }),
      ]
      const target = el({ role: 'button', label: 'Here', frame: { x: 0.4, y: 0.72, width: 0.2, height: 0.06 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([sheet, ...tiles(0, 0), ...labels(0)])),
        matchStep(tap!, ctxOf([sheet, ...tiles(-0.05, -0.2), ...labels(-0.2), target])),
      ])
      expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
    })

    // Review of #1218: a majority read where the old rule fell to the frame had to be a clear one. A row of four filter
    // chips over three cards outnumbers the cards' column by one, and the list was read as sideways.
    it('is read by its frame where neither way holds a clear majority: chips over a column of cards', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.75], [0.5, 0.45]]).touch([[0.5, 0.7]]).steps()
      const feed = el({ role: 'list', frame: { x: 0, y: 0.1, width: 1, height: 0.8 } })
      const chips = ['All', 'New', 'Hot', 'Top'].map((label, i) => el({ role: 'button', label, frame: { x: 0.03 + i * 0.24, y: 0.12, width: 0.2, height: 0.04 } }))
      const card = (n: number, y: number) => el({ role: 'button', label: `Card ${n}`, frame: { x: 0.03, y, width: 0.94, height: 0.2 } })
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([feed, ...chips, card(1, 0.2), card(2, 0.42), card(3, 0.64)])),
        matchStep(tap!, ctxOf([feed, card(2, 0.12), card(3, 0.34), card(4, 0.56), card(5, 0.78)])),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    // Re-review of #1218: the same chips over a longer column of cards, held sideways, where the frame says sideways.
    it('is vertical for a column of cards under a row of chips, held sideways', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.55, 0.35]]).touch([[0.5, 0.6]]).steps()
      const feed = el({ role: 'list', frame: { x: 0, y: 0.066, width: 1, height: 0.934 } })
      const chips = ['All', 'New', 'Hot', 'Top'].map((label, i) => el({ role: 'button', label, frame: { x: 0.03 + i * 0.12, y: 0.08, width: 0.1, height: 0.05 } }))
      const cards = (first: number, top: number) => Array.from({ length: 6 }, (_, i) => el({ role: 'button', label: `Card ${first + i}`, frame: { x: 0.03, y: top + i * 0.14, width: 0.94, height: 0.12 } }))
      const flow = toFlowSteps([
        matchStep(swipe!, ctxOf([feed, ...chips, ...cards(0, 0.15)], { screenAspect: 0.46 })),
        matchStep(tap!, ctxOf([feed, ...cards(3, 0.15)], { screenAspect: 0.46 })),
      ])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })

    it('is vertical for one item in a frame wider than tall in parts of the screen but taller in pixels', () => {
      const [swipe, tap] = new Rec().touch([[0.5, 0.6], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
      const box = el({ role: 'list', frame: { x: 0, y: 0.2, width: 1, height: 0.6 } })
      const item = (y: number) => el({ role: 'cell', label: 'Item 1', frame: { x: 0, y, width: 1, height: 0.1 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([box, item(0.5)])), matchStep(tap!, ctxOf([box, item(0.2), item30]))])
      expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', direction: 'down' })
    })
  })

  // Review: a screen wrapped whole in a scroll view, where a drag opened another screen that has none.
  it('keeps a swipe begun in a scroll view when the next screen has none there', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.55]]).steps()
    const page = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
    const done = [el({ label: 'Congratulations', frame: { x: 0.2, y: 0.4, width: 0.6, height: 0.05 } }), el({ label: 'Retry', frame: { x: 0.3, y: 0.5, width: 0.4, height: 0.08 } })]
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([page, el({ role: 'image', identifier: 'drag-c1', frame: { x: 0.4, y: 0.8, width: 0.2, height: 0.1 } })])), matchStep(tap!, ctxOf(done))])
    expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
  })

  // Design review of the exact search: rows whose labels contain the tapped one's ("Item 30" for "Item 3") made the
  // element read as already there, so the swipe was kept and replayed at a length nothing reproduces.
  it('does not take a label that contains the tapped one as the element already in view', () => {
    // A fling past a whole screen: nothing in common, so the swipe counts as a scroll by beginning inside the list.
    const page = el({ role: 'list', frame: { x: 0, y: 0, width: 1, height: 1 } })
    const rows = (from: number) => Array.from({ length: 6 }, (_, i) => el({ role: 'cell', label: `Item ${from + i}`, frame: { x: 0, y: 0.1 + i * 0.1, width: 1, height: 0.1 } }))
    // The tap's screen holds no label containing "Item 3", so its name stays the plain text.
    const [swipe, tap] = new Rec().touch([[0.5, 0.3], [0.5, 0.8]]).touch([[0.5, 0.35]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([page, ...rows(30)])), matchStep(tap!, ctxOf([page, ...rows(1)]))])
    expect(flow.steps[1]!.step).toEqual({ type: 'tapOn', selector: { text: 'Item 3' } })
    expect(flow.steps[0]!.step).toEqual({ type: 'scroll', direction: 'up', until: { label: 'Item 3', exact: true } })
  })

  it('keeps a swipe whose tapped element was on screen already: a pager, not a scroll', () => {
    const cont = el({ label: 'Continue', frame: { x: 0.3, y: 0.85, width: 0.4, height: 0.08 } })
    const [swipe, tap] = new Rec().touch([[0.8, 0.5], [0.2, 0.5]]).touch([[0.5, 0.89]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf([cont])), matchStep(tap!, ctxOf([cont]))])
    expect(flow.steps.map((s) => s.step?.type)).toEqual(['swipe', 'tapOn'])
  })

  // iOS E2E: a scroll made with a mouse leans; at 4:1 it stayed a swipe and the tap after it failed in Verify.
  it('takes a swipe that leans, as one made with a mouse does, as the scroll it was', () => {
    const [swipe, tap] = new Rec().touch([[0.225, 0.724], [0.41, 0.286]]).touch([[0.5, 0.55]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(list(8))), matchStep(tap!, ctxOf(scrolledTo30))])
    expect(flow.steps[0]!.step).toEqual({ type: 'scroll', direction: 'down', until: { label: 'Item 30', exact: true } })
  })

  // #1218: on a sideways screen a swipe 0.2 across and 0.3 up went further across in pixels. Across a vertical list it
  // is not that list's scroll; read in fractions, it was one, and became `scroll down`.
  it('reads a swipe on a sideways screen by its pixels, not across a list it did not scroll', () => {
    const [swipe, tap] = new Rec().touch([[0.4, 0.7], [0.6, 0.4]]).touch([[0.5, 0.55]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(list(8), { screenAspect: 0.45 })), matchStep(tap!, ctxOf(scrolledTo30))])
    expect(flow.steps[0]!.step?.type).toBe('swipe')
  })

  // #1125, iOS E2E: Row 13 was in the tree under the tab bar when the swipe began, so the swipe stayed a swipe, replayed
  // shorter, and the tap on Row 13 landed on the tab.
  describe('an element on the screen the swipe began from, but not in view', () => {
    const under = el({ role: 'cell', label: 'Row 13', frame: { x: 0, y: 0.86, width: 1, height: 0.06 } })
    const bar = el({ role: 'other', label: 'Tab Bar', frame: { x: 0, y: 0.89, width: 1, height: 0.11 } })
    const row13 = el({ role: 'cell', label: 'Row 13', frame: { x: 0, y: 0.5, width: 1, height: 0.06 } })
    const steps = () => new Rec().touch([[0.5, 0.8], [0.5, 0.3]]).touch([[0.5, 0.53]]).steps()

    it('asks the device about each element something else overlaps', () => {
      const [swipe] = steps()
      expect(reachQuestions(swipe!, ctxOf([...list(3), under, bar]))).toEqual([under, bar])
    })

    it('becomes scroll until it when the device does not reach it at its centre', () => {
      const [swipe, tap] = steps()
      const reach = [
        { state: 'reachable' as const, point: [0.5, 0.87] as [number, number], atCentre: false, frame: under.frame },
        { state: 'reachable' as const, point: [0.5, 0.95] as [number, number], atCentre: true, frame: bar.frame },
      ]
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([...list(3), under, bar], { reach })), matchStep(tap!, ctxOf([row13]))])
      expect(flow.steps[0]!.step).toEqual({ type: 'scroll', direction: 'down', until: { label: 'Row 13', exact: true } })
    })

    it('stays a swipe where the device cannot judge, as the tree alone said before', () => {
      const [swipe, tap] = steps()
      const reach = [{ state: 'unknown' as const, reason: 'old agent' }, { state: 'unknown' as const, reason: 'old agent' }]
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([...list(3), under, bar], { reach })), matchStep(tap!, ctxOf([row13]))])
      expect(flow.steps[0]!.step?.type).toBe('swipe')
    })

    it('becomes scroll until it when its frame runs off the screen, with nothing to ask', () => {
      const [swipe, tap] = steps()
      const cut = el({ role: 'cell', label: 'Row 13', frame: { x: 0, y: 0.97, width: 1, height: 0.06 } })
      const flow = toFlowSteps([matchStep(swipe!, ctxOf([...list(3), cut])), matchStep(tap!, ctxOf([row13]))])
      expect(flow.steps[0]!.step).toEqual({ type: 'scroll', direction: 'down', until: { label: 'Row 13', exact: true } })
    })
  })

  it('keeps a diagonal swipe a swipe', () => {
    const [swipe, tap] = new Rec().touch([[0.2, 0.8], [0.7, 0.3]]).touch([[0.5, 0.55]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(list(3))), matchStep(tap!, ctxOf(scrolledTo30))])
    expect(flow.steps[0]!.step?.type).toBe('swipe')
  })

  it('begins a flow with a launch when the range has none, and adds none when it has one', () => {
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    const [launch] = new Rec().launch().steps()
    const r = new Rec()
    r.msg({ type: 'app:clear-state', sessionId: 's', requestId: 'c', payload: { bundleId: 'com.x' } }, true)
    const [clear] = r.steps()
    const without = toFlowSteps([matchStep(tap!, { tree: [] })])
    expect(without.launchAdded).toBe(true)
    expect(flowSteps(without).map((s) => s.type)).toEqual(['launchApp', 'tapPoint'])
    const withLaunch = toFlowSteps([clear!, launch!, tap!].map((s) => matchStep(s, { tree: [] })))
    expect(withLaunch.launchAdded).toBe(false)
    expect(flowSteps(withLaunch).map((s) => s.type)).toEqual(['clearState', 'launchApp', 'tapPoint'])
  })

  it('keeps a secret that replaces a field read whole as replacing it', () => {
    const [typed] = new Rec().type('pw').steps()
    const raw = { ...typed!, kind: 'text', text: 'pw', replace: true } as RawStep
    const flow = toFlowSteps([{ raw, step: null, secret: { value: 'pw', known: true } }])
    expect(flow.steps[0]!.step).toEqual({ type: 'inputSecret', name: 'PASSWORD', replace: true })
  })

  it('names each secret, and hands its value to the dialog only', () => {
    const field = (secure?: boolean) => el({ role: 'input', focused: true, ...(secure === undefined ? {} : { secure }), frame: { x: 0, y: 0.3, width: 1, height: 0.1 } })
    const [a, , b, , c] = new Rec().type('one').key('Tab').type('two').key('Tab').type('three').steps()
    const flow = toFlowSteps([matchStep(a!, ctxOf([field(true)])), matchStep(b!, ctxOf([field(true)])), matchStep(c!, ctxOf([field()]))])
    expect(flow.steps.map((s) => s.step)).toEqual([
      { type: 'inputSecret', name: 'PASSWORD' }, { type: 'inputSecret', name: 'PASSWORD_2' }, { type: 'inputSecret', name: 'SECRET' },
    ])
    expect(flow.secrets).toEqual({ PASSWORD: 'one', PASSWORD_2: 'two', SECRET: 'three' })
  })
})

describe('withoutSecretNames: a name holding a secret, said without it (#1248\'s follow-up)', () => {
  const copy = el({ label: 'Copy tok-123', frame: { x: 0.3, y: 0.55, width: 0.4, height: 0.1 } })
  const list = (n: number) => Array.from({ length: n }, (_, i) => el({ role: 'cell', label: `Item ${i}`, frame: { x: 0, y: i * 0.1, width: 1, height: 0.1 } }))
  const item30 = el({ role: 'cell', label: 'Item 30', frame: { x: 0, y: 0.5, width: 1, height: 0.1 } })
  const scrolledTo30 = [...list(8).map((e) => ({ ...e, frame: { ...e.frame, y: e.frame.y - 0.3 } })).filter((e) => e.frame.y >= 0), item30]

  it('taps the point a tap named by a secret was made at, marked', () => {
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    const m = matchStep(tap!, ctxOf([copy]))
    expect(m.step).toEqual({ type: 'tapOn', selector: { text: 'Copy tok-123' } })
    expect(withoutSecretNames(m, ['tok-123'])).toMatchObject({ step: { type: 'tapPoint', at: [0.45, 0.6] }, fragile: 'secret-name' })
  })

  it('keeps a reason it was fragile already', () => {
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    const m = { ...matchStep(tap!, ctxOf([copy])), fragile: 'mid-transition' as const }
    expect(withoutSecretNames(m, ['tok-123'])).toMatchObject({ step: { type: 'tapPoint' }, fragile: 'mid-transition' })
  })

  it('long-presses by its point too', () => {
    const [hold] = new Rec().touch([[0.45, 0.6]], { holdMs: 1200 }).steps()
    expect(withoutSecretNames(matchStep(hold!, ctxOf([copy])), ['tok-123'])).toMatchObject({ step: { type: 'longPressPoint', at: [0.45, 0.6] }, fragile: 'secret-name' })
  })

  it('replays a scroll to a secret\'s element as the swipe it was', () => {
    const [swipe, tap] = new Rec().touch([[0.5, 0.7], [0.5, 0.4]]).touch([[0.5, 0.55]]).steps()
    const flow = toFlowSteps([matchStep(swipe!, ctxOf(list(8))), matchStep(tap!, ctxOf(scrolledTo30))])
    expect(flow.steps[0]!.step).toMatchObject({ type: 'scroll', until: { label: 'Item 30', exact: true } })
    const out = flow.steps.map((s) => withoutSecretNames(s, ['m 30']))
    expect(out.map((s) => [s.step?.type, s.fragile, s.auto])).toEqual([['swipe', 'secret-name', undefined], ['tapPoint', 'secret-name', undefined]])
  })

  it('leaves out a step with no unnamed form, and keeps every other step the same object', () => {
    const check: CapturedStep = { raw: new Rec().touch([[0.45, 0.6]]).steps()[0]!, step: { type: 'assertVisible', selector: { label: 'Hi tok-123' } } }
    expect(withoutSecretNames(check, ['tok-123'])).toMatchObject({ step: null, skipped: 'holds-secret' })
    const [tap] = new Rec().touch([[0.45, 0.6]]).steps()
    const m = matchStep(tap!, ctxOf([copy]))
    expect(withoutSecretNames(m, ['other'])).toBe(m)
    expect(withoutSecretNames(m, [])).toBe(m)
  })
})

// #1148: Run detail tells a person which lines to remove, so they must be the lines `flowToYaml` wrote.
describe('anchorsToYaml', () => {
  const flowWith = (expect: Record<string, unknown>) => flowToYaml({ name: 'f', steps: [{ type: 'tapOn', selector: { text: 'Save' }, expect }] } as never)

  it('writes anchors as they stand in a captured flow, block style', () => {
    const appear = [{ text: 'Online', role: 'text' }, { text: '3 new', role: 'text' }]
    const lines = anchorsToYaml(appear)
    expect(lines).toBe('- text: Online\n  role: text\n- text: 3 new\n  role: text')
    expect(flowWith({ appear })).toContain(lines.split('\n').map((l) => `        ${l}`).join('\n'))
  })

  // #1148 B1: the line Run detail offers in place of one, and a flow that holds it reads back the same.
  it('writes a check that ignores numbers with its key, and a flow holding one reads back', () => {
    const appear = [{ text: 'Cart 3', role: 'text', ignoreNumbers: true }]
    const lines = anchorsToYaml(appear as never)
    expect(lines).toBe('- text: Cart 3\n  role: text\n  ignoreNumbers: true')
    expect(flowWith({ appear })).toContain(lines.split('\n').map((l) => `        ${l}`).join('\n'))
  })

  it('writes a whole expect, or one side of it, as the block to remove', () => {
    expect(anchorsToYaml({ expect: { gone: [{ id: 'save.button' }] } })).toBe('expect:\n  gone:\n    - id: save.button')
    expect(anchorsToYaml({ appear: [{ text: 'Saved', checked: true }] })).toBe('appear:\n  - text: Saved\n    checked: true')
  })

  it('escapes what no one can see, and quotes what would not read back as text', () => {
    expect(anchorsToYaml([{ text: 'a\u200Bb' }])).toBe('- text: "a\\u200Bb"')
    expect(anchorsToYaml([{ text: '42' }])).toBe('- text: "42"')
  })
})

describe('flowToYaml', () => {
  it('writes every kind of step so it reads back as the same steps', () => {
    const steps = [
      { type: 'clearState', appId: 'com.example' }, { type: 'launchApp', options: { arguments: { demo: true } } },
      { type: 'tapOn', selector: { text: 'Sign in' } }, { type: 'tapOn', selector: { label: 'Go', role: 'button', index: 1 } },
      { type: 'tapPoint', at: [0.4, 0.6] }, { type: 'inputText', text: 'a: "b"\n' }, { type: 'inputSecret', name: 'PASSWORD' },
      { type: 'pressKey', code: 'Enter' }, { type: 'pressKey', code: 'KeyA', modifiers: ['meta'] },
      { type: 'swipe', from: [0.5, 0.8], to: [0.5, 0.2], durationMs: 250.5 },
      { type: 'scroll', direction: 'down', until: { id: 'row-30' } }, { type: 'openUrl', url: 'app://x' },
      { type: 'pressButton', name: 'home' }, { type: 'longPressOn', selector: { text: 'Map' }, durationMs: 900 },
      { type: 'longPressPoint', at: [0.1, 0.2], durationMs: 700 }, { type: 'pinch', on: [0.5, 0.5], scale: 1.8, durationMs: 400 },
      { type: 'pinch', on: { text: 'Map' }, scale: 0.5, durationMs: 400 },
      { type: 'setOrientation', orientation: 'landscape' }, { type: 'setPosture', posture: 'folded' },
    ] as const
    const yaml = flowToYaml({ name: 'Captured', appId: 'com.example', steps: steps as never })
    expect(parseFlow(yaml, 'x.yaml').steps).toEqual(steps)
    expect(yaml).toContain('tapOn: [ 0.4, 0.6 ]')
    expect(yaml).toContain('inputText:\n      secret: PASSWORD')
  })

  // A character a person cannot see is written as its escape, so the file says what it is, and reads back the same.
  it('writes an icon glyph, a zero-width space and a control as escapes, and keeps a joiner and plain text as they are', () => {
    const steps = [
      // First, so a stand-in named the same would be found here before the escaped string it stands for.
      { type: 'tapOn', selector: { text: 'tapflowEscaped0x' } },
      { type: 'tapOn', selector: { text: '\u{F01F0}' } },
      { type: 'tapOn', selector: { label: 'Save\u200B', role: 'button' } },
      { type: 'inputText', text: 'a\u0007"b"\\' },
      { type: 'tapOn', selector: { text: '👩\u200D💻 Dev' } },
      { type: 'tapOn', selector: { text: 'Sign in' }, expect: { gone: [{ text: '\uE5CD', role: 'button' }] } },
      { type: 'tapOn', selector: { text: 'a\u2028b' } },
      // Review (CodeRabbit): a joiner is text only beside text; alone it shows nothing.
      { type: 'tapOn', selector: { text: '\u200D' } },
      { type: 'tapOn', selector: { text: ' \u3000' } },
    ] as const
    const yaml = flowToYaml({ name: 'Login\u200B', tags: ['\u3164'], steps: steps as never })
    expect(parseFlow(yaml, 'x.yaml').name).toBe('Login\u200B')
    expect(yaml).toContain('name: "Login\\u200B"')
    expect(yaml).toContain('tapOn: "a\\u2028b"')
    expect(yaml).toContain('tapOn: "\\u200D"')
    expect(yaml).toContain('tapOn: " \\u3000"')
    expect(yaml).toContain('tags: [ "\\u3164" ]')
    expect(parseFlow(yaml, 'x.yaml').steps).toEqual(steps)
    expect(yaml).toContain('tapOn: "\\U000F01F0"')
    expect(yaml).toContain('label: "Save\\u200B"')
    expect(yaml).toContain('inputText: "a\\x07\\"b\\"\\\\"')
    expect(yaml).toContain('tapOn: 👩\u200D💻 Dev')
    expect(yaml).toContain('tapOn: tapflowEscaped0x')
    expect(yaml).toContain('text: "\\uE5CD"')
  })

  // #1125: what a touch brings rides beside its action, in the same file.
  it('writes what a touch brings beside it, and it reads back', () => {
    const steps = [
      { type: 'tapOn', selector: { text: 'Save' }, expect: { appear: [{ text: 'Saved', role: 'text' }], gone: [{ id: 'save', checked: false }] } },
      { type: 'longPressPoint', at: [0.1, 0.2], durationMs: 700, expect: { appear: [{ id: 'menu' }] } },
    ] as const
    const yaml = flowToYaml({ name: 'x', steps: steps as never })
    expect(parseFlow(yaml, 'x.yaml').steps).toEqual(steps)
    expect(yaml).toContain('  - tapOn: Save\n    expect:\n      appear:\n')
    const sized = flowToYaml({ name: 'x', viewport: { width: 402, height: 874 }, steps: steps as never })
    expect(parseFlow(sized, 'x.yaml').viewport).toEqual({ width: 402, height: 874 })
  })

  it('refuses to write a flow that would read back as different steps', () => {
    // A selector carrying both text and an id: the file can say only the text, and would tap by it alone.
    const steps = [{ type: 'tapOn', selector: { text: 'Go', id: 'go' } }] as const
    expect(() => flowToYaml({ name: 'x', steps: steps as never })).toThrow(/does not read back as the same steps/)
  })
})

describe('labels', () => {
  it('say what each action was without anything typed, pasted or opened', () => {
    const r = new Rec().touch([[0.4, 0.6]]).type('hunter2').key('KeyV', 0x08)
    r.msg({ type: 'clipboard:write', sessionId: 's', requestId: 'c', payload: { text: 'pasted-secret', pasteAfter: true } }, true)
    r.msg({ type: 'open-url', sessionId: 's', requestId: 'o', payload: { url: 'app://token=abc' } }, true)
    const labels = r.steps().map(rawStepLabel)
    expect(labels).toEqual(['tapOn 40%, 60%', 'inputText (7 chars)', 'pressKey meta+character', 'inputText (13 chars, pasted)', 'openUrl'])
    const matched = r.steps().map((s) => capturedStepLabel(matchStep(s, ctxOf([el({ role: 'input', focused: true, secure: false })]))))
    expect(matched.join(' ')).not.toMatch(/hunter2|pasted-secret|token=abc/)
  })
})

// Recorded in the dashboard on 2026-11-08 (iPhone 17 Pro iOS 26.4 with the UIKit sample, Pixel 6 Android 14 with the
// Compose sample): launch from the home screen, an email and a fake password on the Form tab, two swipes and a tap
// on the List tab, a hold, two pinches and a turn on the Gestures tab. Thresholds set from hand-written messages
// are held here to what a person's hand produced.
describe('recorded in the dashboard', () => {
  const load = (name: string): CaptureEntry[] =>
    (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8')) as { entries: CaptureEntry[] }).entries
  const shape = (steps: RawStep[]) => steps.map((s) => s.kind === 'key' ? `key:${s.code}` : s.kind)

  it.each([
    ['capture-ios-uikit.json', [
      'install', 'tap', 'tap', 'text', 'key:Backspace', 'text', 'tap', 'text', 'key:Enter', 'tap', 'key:Enter', 'tap',
      'swipe', 'swipe', 'tap', 'tap', 'longPress', 'pinch', 'pinch', 'rotate',
    ]],
    ['capture-android-compose.json', [
      'install', 'tap', 'tap', 'text', 'tap', 'text', 'key:Enter', 'tap', 'tap', 'tap', 'swipe', 'swipe', 'tap', 'tap',
      'longPress', 'pinch', 'pinch', 'rotate',
    ]],
  ])('reads %s as the actions the person took', (file, kinds) => {
    const steps = segment(load(file))
    expect(shape(steps)).toEqual(kinds)
    expect(steps.every((s) => s.outcome !== 'refused')).toBe(true)
    // Opened from the home screen, not with Launch: the range starts right after the install.
    expect(defaultRange(steps).start).toBe(1)
  })

  it('types the email and the password each as one run, Caps Lock and a pause in the middle included', () => {
    // On iOS the person turned Caps Lock on and off before the email, and paused 2.1 s inside the password.
    for (const file of ['capture-ios-uikit.json', 'capture-android-compose.json']) {
      const runs = segment(load(file)).flatMap((s) => s.kind === 'text' ? [s] : [])
      expect(runs.slice(-2).map((s) => s.text)).toEqual(['a@b.co', 'hunter2'])
      // Recorded before the relay read fields: no read tried, so neither is marked.
      expect(runs.some((s) => s.fieldRead !== undefined || s.replace)).toBe(false)
    }
  })
})

// Record-time observation (P2b): what the app reported of each touch decides what Match replays and how.
describe('touch reports', () => {
  const load = (): CaptureEntry[] =>
    (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'capture-ios-touched.json'), 'utf8')) as { entries: CaptureEntry[] }).entries

  it('leaves out a tap that went down on a moving list, and only that: the user\'s session 76c2ee09', () => {
    const steps = segment(load())
    // #33 back, #34 back (same point, other element), #35 swipe, #36 stopped the glide, #37 its retry, #38–39 swipes, #40 a row.
    expect(steps.map((s) => s.kind)).toEqual(['tap', 'tap', 'swipe', 'tap', 'tap', 'swipe', 'swipe', 'tap'])
    expect(steps.map((s) => s.dropped ?? null)).toEqual([null, null, null, 'stopped-scroll', null, null, null, null])
    expect(steps.every((s) => 'touched' in s && s.touched !== undefined)).toBe(true)
    const named = (s: RawStep) => ('touched' in s ? s.touched?.element?.label : undefined)
    expect([named(steps[0]!), named(steps[1]!)]).toEqual(['Donuts', 'Truck'])
  })

  // P2c, the user's session af948002: a menu item that took two taps; the first, replayed, chose it, and the second
  // opened the menu again.
  describe('retried taps', () => {
    const blueberry = { label: 'Blueberry Dough', traits: 1 }
    it('pairs taps one after the other on the same named element, and nothing else', () => {
      const steps = new Rec()
        .touch([[0.6, 0.52]]).touched({ moving: false, element: blueberry })
        .wait(1500).touch([[0.45, 0.51]]).touched({ moving: false, element: blueberry })
        .wait(1500).touch([[0.1, 0.1]]).touched({ moving: false, element: { label: 'Back', traits: 1 } })
        .touch([[0.5, 0.5]]).touched({ moving: false, element: { label: 'Plus', traits: 1 } })
        .touch([[0.5, 0.5]])
        .steps()
      expect(retryCandidates(steps)).toEqual([[0, 1]])
      const out = dropRetried(steps, [0])
      expect(out.map((s) => s.dropped ?? null)).toEqual(['retried', null, null, null, null])
      expect(matchStep(out[0]!, ctxOf([])).skipped).toBe('retried')
    })
    it('does not pair across another step, a refused tap, or one already left out', () => {
      const steps = new Rec()
        .touch([[0.6, 0.52]]).touched({ moving: true, element: blueberry })
        .touch([[0.45, 0.51]]).touched({ moving: false, element: blueberry })
        .steps()
      // The first stopped a list: it is out already.
      expect(retryCandidates(steps)).toEqual([])
      const refused = new Rec().touch([[0.6, 0.52]], { ok: false }).touched({ moving: false, element: blueberry })
        .touch([[0.45, 0.51]]).touched({ moving: false, element: blueberry }).steps()
      expect(retryCandidates(refused)).toEqual([])
    })
    // Review of P2c: a double tap is two taps by design; a quick second tap's picture may predate the first's effect;
    // a field's first tap may only place the caret.
    it('does not pair a double tap, two taps under a second apart, or taps into a field', () => {
      const pair = (b: Partial<TouchObservation>, gap = 1500, element = blueberry) => retryCandidates(new Rec()
        .touch([[0.6, 0.52]]).touched({ moving: false, element })
        .wait(gap).touch([[0.6, 0.52]]).touched({ moving: false, element, ...b }).steps())
      expect(pair({})).toEqual([[0, 1]])
      expect(pair({ tapCount: 2 })).toEqual([])
      expect(pair({}, 400)).toEqual([])
      expect(pair({}, 1500, { identifier: 'form.email', traits: 0, input: true } as never)).toEqual([])
    })
    // An outside review of #1171: a double tap, then a single tap on the same element later.
    it('does not take a double tap\'s second for the first of a retry', () => {
      const steps = new Rec()
        .touch([[0.6, 0.52]]).touched({ moving: false, element: blueberry, tapCount: 1 })
        .wait(160).touch([[0.6, 0.52]]).touched({ moving: false, element: blueberry, tapCount: 2 })
        .wait(3500).touch([[0.6, 0.52]]).touched({ moving: false, element: blueberry, tapCount: 1 })
        .steps()
      expect(retryCandidates(steps)).toEqual([])
    })
  })

  // P2c: the taps Match's review offers to leave out, and leaving them out before the flow is made.
  describe('no-response taps', () => {
    const tapOn = (label: string): Step => ({ type: 'tapOn', selector: { label } })
    const tapRaw = (touched?: Partial<TouchObservation>): RawStep =>
      ({ ...new Rec().touch([[0.5, 0.5]]).steps()[0]!, ...(touched ? { touched: { point: { x: 0.5, y: 0.5 }, moving: false, ...touched } } : {}) }) as RawStep
    it('offers only taps the app said it did not respond to, still in the flow, and marks a repeat', () => {
      const matched: CapturedStep[] = [
        { raw: tapRaw({ acted: false }), step: tapOn('Title') },
        { raw: tapRaw({ acted: true }), step: tapOn('Buy') },
        { raw: tapRaw(), step: tapOn('Unknown') },
        { raw: tapRaw({ acted: false, tapCount: 2 }), step: { type: 'tapPoint', at: [0.5, 0.5] } },
        // Already out of the flow (refused, or stopped a list): nothing to ask.
        { raw: tapRaw({ acted: false }), step: null, skipped: 'refused' },
        { raw: { ...new Rec().touch([[0.5, 0.8], [0.5, 0.5], [0.5, 0.3]]).steps()[0]!, touched: { point: { x: 0.5, y: 0.8 }, moving: false, acted: false } } as RawStep, step: { type: 'swipe', from: [0.5, 0.8], to: [0.5, 0.3], durationMs: 300 } },
      ]
      expect(noResponseTaps(matched)).toEqual([{ index: 0, repeat: false }, { index: 3, repeat: true }])
    })
    it('does not offer one Match saw change the screen, or one right before typing', () => {
      const typed = { ...tapRaw(), kind: 'text' } as unknown as RawStep
      const matched: CapturedStep[] = [
        { raw: tapRaw({ acted: false }), step: tapOn('Menu'), observed: { appear: [{ text: 'Settings' }] } },
        { raw: tapRaw({ acted: false }), step: tapOn('Empty'), observed: { appear: [], gone: [] } },
        { raw: tapRaw({ acted: false }), step: tapOn('Email') },
        { raw: tapRaw({ acted: false }), step: null, skipped: 'keyboard' },
        { raw: typed, step: { type: 'inputText', text: 'abc' } },
      ]
      expect(noResponseTaps(matched).map((t) => t.index)).toEqual([1])
    })
    // CodeRabbit on #1171: a typed secret has no step until the flow is made, and still types into the focused field.
    it('does not offer a tap right before a typed secret', () => {
      const secret = { ...tapRaw(), kind: 'text' } as unknown as RawStep
      expect(noResponseTaps([
        { raw: tapRaw({ acted: false }), step: tapOn('Password') },
        { raw: secret, step: null, secret: { value: 'hunter2', known: true } },
      ])).toEqual([])
    })
    // Design review of P2c: the flow reads the next step it has, so the swipe is for the tap after a left-out one.
    // Rows 1–5 before the swipe; after it Rows 4 and 5 have moved up with the finger and Row 9 has come on: a scroll.
    const rows = (labels: number[], top: number) => labels.map((n, i) => el({ role: 'cell', label: `Row ${n}`, frame: { x: 0, y: top + i * 0.15, width: 1, height: 0.1 } }))
    const before = rows([1, 2, 3, 4, 5], 0.1)
    const after = [...rows([4, 5, 6, 7, 8, 9], 0.0), el({ label: 'Title', frame: { x: 0, y: 0.92, width: 1, height: 0.05 } })]
    it('turns a swipe before a left-out tap into a scroll to the tap after it', () => {
      const swipe: CapturedStep = { raw: new Rec().touch([[0.5, 0.8], [0.5, 0.5], [0.5, 0.2]]).steps()[0]!, step: { type: 'swipe', from: [0.5, 0.8], to: [0.5, 0.2], durationMs: 300 }, tree: before }
      const out = toFlowSteps(leaveOut([swipe, { raw: tapRaw({ acted: false }), step: tapOn('Title'), tree: after }, { raw: tapRaw({ acted: true }), step: tapOn('Row 9'), tree: after }], [1]))
      expect(out.steps[0]!.step).toEqual({ type: 'scroll', direction: 'down', until: { label: 'Row 9', exact: true } })
    })
    it('leaves them out before the flow is made, so a swipe for one alone stays a swipe', () => {
      // The row was not on the screen the swipe started from: the swipe brought it, so it is a scroll to the row.
      const swipe: CapturedStep = { raw: new Rec().touch([[0.5, 0.8], [0.5, 0.5], [0.5, 0.2]]).steps()[0]!, step: { type: 'swipe', from: [0.5, 0.8], to: [0.5, 0.2], durationMs: 300 }, tree: before }
      const tap: CapturedStep = { raw: tapRaw({ acted: false }), step: tapOn('Row 9'), tree: after }
      expect(toFlowSteps([swipe, tap]).steps[0]!.step).toMatchObject({ type: 'scroll' })
      const out = toFlowSteps(leaveOut([swipe, tap], [1]))
      expect(out.steps.map((s) => s.step?.type ?? s.skipped)).toEqual(['swipe', 'no-response'])
    })
  })

  // P2a: the agent repeats a gesture's report once the app's verdict is in; the later one is the gesture's.
  it('takes the later of two reports for one gesture', () => {
    const [tap] = new Rec().touch([[0.3, 0.3]]).touched({ moving: false, tapCount: 1 }).touched({ moving: false, tapCount: 1, acted: false }).steps()
    expect(tap && 'touched' in tap ? tap.touched : undefined).toEqual({ point: { x: 0, y: 0 }, moving: false, tapCount: 1, acted: false })
  })

  it('does not leave out a moving tap the device refused (already skipped), nor a swipe that began mid-glide', () => {
    const steps = new Rec().touch([[0.5, 0.5]], { ok: false }).touched({ moving: true })
      .wait(500).touch([[0.5, 0.8], [0.5, 0.5], [0.5, 0.3]]).touched({ moving: true }).steps()
    expect(steps.map((s) => s.dropped ?? null)).toEqual([null, null])
    expect(matchStep(steps[0]!, ctxOf([])).skipped).toBe('refused')
  })

  it('skips a dropped tap in Match: not replayed, no reach asked, matched as stopped-scroll', async () => {
    const [tap] = new Rec().touch([[0.3, 0.3]]).touched({ moving: true, element: { label: 'New Orders', traits: 1 } }).steps()
    const ctx = ctxOf([el({ label: 'New Orders', frame: { x: 0.2, y: 0.2, width: 0.2, height: 0.2 } })])
    expect(reachQuestions(tap!, ctx)).toEqual([])
    expect(matchStep(tap!, ctx)).toMatchObject({ step: null, skipped: 'stopped-scroll' })
    let sent = 0
    const channel = { replayInputs: async () => { sent++ } } as unknown as Parameters<typeof replayStep>[0]
    expect(await replayStep(channel, 's', tap!)).toBe('not-replayed')
    expect(sent).toBe(0)
  })

  it('never starts the range on a dropped tap, and does not count one before it', () => {
    const steps = new Rec().install().touch([[0.3, 0.3]]).touched({ moving: true }).touch([[0.3, 0.3]]).touched({ moving: false }).steps()
    expect(defaultRange(steps).start).toBe(2)
    // A range the person started on it warns by the first step the replay sends, which the reads place in the app.
    const withHome = steps.map((s, i) => (i === 2 ? { ...s, onHome: false } : s))
    expect(rangeWarnings(withHome, { start: 1, end: 3 })).toEqual([])
    const before = steps.map((s) => ({ ...s, onHome: false }))
    expect(stepsBeforeRange(before, { start: 3, end: 3 })).toEqual([2])
    // CodeRabbit on #1167: with no install or launch the fallback chose the first step, dropped or not.
    const bare = new Rec().touch([[0.3, 0.3]]).touched({ moving: true }).touch([[0.3, 0.3]]).touched({ moving: false }).steps()
    expect(defaultRange(bare).start).toBe(1)
  })

  // A doubled tap's second touch lands while the first one's screen is still coming (Food Truck 282 ms, wdio 166 and
  // 191 ms after the first, 2026-11-16): the recording pictured the screen before the first acted, the replay waits
  // for it, so the two never look alike.
  describe('madeMidTransition', () => {
    const tapAt = (at: number, touched?: Partial<TouchObservation>): RawStep => ({
      kind: 'tap', point: [0.5, 0.5], at, endAt: at + 100, outcome: 'landed', messages: [],
      ...(touched ? { touched: { point: { x: 0.5, y: 0.5 }, moving: false, ...touched } } : {}),
    }) as RawStep
    const first = tapAt(0, { element: { label: 'Active', traits: 1 }, tapCount: 1 })
    it('is a second touch iOS counted as one', () => {
      expect(madeMidTransition(tapAt(280, { element: { label: 'Active', traits: 1 }, tapCount: 2 }), first)).toBe(true)
    })
    it('is a touch the app named nothing under, or one it did not report', () => {
      expect(madeMidTransition(tapAt(280, { tapCount: 1 }), first)).toBe(true)
      expect(madeMidTransition(tapAt(280), first)).toBe(true)
    })
    it('is not a named single touch, however soon', () => {
      expect(madeMidTransition(tapAt(280, { element: { label: 'OK', traits: 1 }, tapCount: 1 }), first)).toBe(false)      // CodeRabbit on #1176: a name on the button alone is a name too, as `recordedSelector` finds it by.
      expect(madeMidTransition(tapAt(280, { button: { label: 'OK', traits: 1 }, tapCount: 1 }), first)).toBe(false)
      expect(madeMidTransition(tapAt(280, { button: { identifier: 'ok', traits: 1 }, tapCount: 1 }), first)).toBe(false)
    })
    it('is not one made after the gap, start to start', () => {
      expect(madeMidTransition(tapAt(450, { tapCount: 2 }), first)).toBe(false)
    })
    it('is not an unnamed touch a key away (a keypad the app names nothing on)', () => {
      const key2 = { ...tapAt(250, { tapCount: 1 }), point: [0.62, 0.5] } as RawStep
      expect(madeMidTransition(key2, first)).toBe(false)
      expect(madeMidTransition({ ...tapAt(250), point: [0.62, 0.5] } as RawStep, first)).toBe(false)
    })
    it('is a repeat iOS counted, wherever the point read', () => {
      expect(madeMidTransition({ ...tapAt(250, { tapCount: 2 }), point: [0.62, 0.5] } as RawStep, first)).toBe(true)
    })
    it('is not one after a touch the device did not report (Android): nothing says what either did', () => {
      expect(madeMidTransition(tapAt(280), tapAt(0))).toBe(false)
    })
    it('is not one after anything but a tap', () => {
      expect(madeMidTransition(tapAt(280, { tapCount: 2 }), { ...first, kind: 'swipe' } as RawStep)).toBe(false)
      expect(madeMidTransition(tapAt(280, { tapCount: 2 }), undefined)).toBe(false)
    })
  })

  describe('recordedTarget', () => {
    const at = (x: number, y: number) => ({ x, y, width: 0.2, height: 0.05 })
    it('finds the button by identifier first, then the element by label, nearest the recorded frame among several', () => {
      const a = el({ label: 'Glaze', frame: at(0.1, 0.2) })
      const b = el({ label: 'Glaze', frame: at(0.1, 0.7) })
      const cell = el({ label: 'Daytime, Salty', identifier: 'cell.3', frame: at(0.5, 0.5) })
      expect(recordedTarget([a, b], { point: { x: 0, y: 0 }, moving: false, element: { label: 'Glaze', traits: 0, frame: at(0.1, 0.68) } })).toBe(b)
      // The cell, not its subtitle, even where the subtitle is in the tree on its own.
      const subtitle = el({ label: 'Salty', frame: at(0.5, 0.52) })
      expect(recordedTarget([a, subtitle, cell], { point: { x: 0, y: 0 }, moving: false, element: { label: 'Salty', traits: 0 }, button: { identifier: 'cell.3', traits: 1 } })).toBe(cell)
      // Several with no frame to choose by: none rather than a guess.
      expect(recordedTarget([a, b], { point: { x: 0, y: 0 }, moving: false, element: { label: 'Glaze', traits: 0 } })).toBeNull()
    })
    // Review of P4: an Android list's rows share a resource id, and a fling leaves another row where the tapped one was.
    it('tells rows that share an identifier apart by label, and names none when the label is gone', () => {
      const row = (label: string, y: number) => el({ label, identifier: 'com.app:id/title', frame: at(0, y) })
      const rows = [row('Item 30', 0.3), row('Item 31', 0.4), row('Item 37', 0.9)]
      const tapped: TouchObservation = { point: { x: 0, y: 0 }, moving: false, element: { identifier: 'com.app:id/title', label: 'Item 37', traits: 0, frame: at(0, 0.4) } }
      expect(recordedTarget(rows, tapped)).toBe(rows[2])
      expect(recordedTarget(rows.slice(0, 2), tapped)).toBeNull()
      // One row of that id left on the screen is not the tapped one either.
      expect(recordedTarget([rows[0]!], tapped)).toBeNull()
      expect(recordedTarget([rows[2]!], tapped)).toBe(rows[2])
      expect(matchSelector(rows, recordedSelector(tapped)!)).toEqual([rows[2]])
    })
    // Review of #1187: an identifier only one element has (iOS, a Compose test tag) names it whatever its label says now.
    it('keeps an element alone with an identifier no list shares, though its label changed', () => {
      const counter = el({ label: 'Count: 4', identifier: 'counter', frame: at(0.4, 0.5) })
      const recorded: TouchObservation = { point: { x: 0, y: 0 }, moving: false, element: { identifier: 'counter', label: 'Count: 3', traits: 1 } }
      expect(recordedTarget([counter], recorded)).toBe(counter)
    })
    it('names nothing for the keyboard, a web view or Flutter, a text input by its label, or a secure field', () => {
      const field = el({ role: 'input', label: 'hunter2', secure: true })
      const obs = (over: Partial<TouchObservation>): TouchObservation => ({ point: { x: 0, y: 0 }, moving: false, ...over })
      expect(recordedTarget([el({ label: 'q' })], obs({ surface: 'keyboard', element: { label: 'q', traits: 0 } }))).toBeNull()
      expect(recordedTarget([field], obs({ element: { label: 'hunter2', traits: 0, input: true } }))).toBeNull()
      // A field that does not hide its text is not named by it either: its label can be what was typed.
      const plain = el({ role: 'input', label: 'a@b.co', secure: false })
      expect(recordedTarget([plain], obs({ element: { label: 'a@b.co', traits: 0, input: true } }))).toBeNull()
      expect(recordedTarget([field], obs({ element: { label: 'hunter2', traits: 0 } }))).toBeNull()
      expect(recordedSelector(obs({ element: { label: 'hunter2', traits: 0, input: true } }))).toBeNull()
      expect(recordedSelector(obs({ element: { label: 'Order#1215', traits: 1 } }))).toEqual({ label: 'Order#1215', exact: true, role: 'button' })
      expect(recordedSelector(obs({ element: { label: 'Truck', traits: 0 } }))).toEqual({ label: 'Truck', exact: true })
      // An icon font's glyph selects the tab but reads as a box in the flow: by the id alone, or not named.
      expect(recordedSelector(obs({ element: { label: '\uE88A', traits: 1 } }))).toBeNull()
      // A resource id rows share, whose label is a glyph: by the id alone the search stops at the first row, so none.
      expect(recordedSelector(obs({ element: { identifier: 'com.app:id/tab', label: '\uE88A', traits: 1 } }))).toBeNull()
      expect(recordedSelector(obs({ element: { identifier: 'tab.home', label: '\uE88A', traits: 1 } }))).toEqual({ id: 'tab.home' })
      // The user's session ff5d3d3c: a row is a button and a text of one label; the selector finds the row alone.
      const row = [el({ role: 'button', label: 'Order#1212' }), el({ role: 'text', label: 'Order#1212' })]
      expect(matchSelector(row, recordedSelector(obs({ element: { label: 'Order#1212', traits: 1 } }))!)).toEqual([row[0]])
      expect(recordedSelector(obs({ element: { identifier: 'row.7', label: 'x', traits: 1 } }))).toEqual({ id: 'row.7' })
      expect(recordedSelector(obs({ element: { identifier: 'com.app:id/title', label: 'Item 37', traits: 0 } }))).toEqual({ id: 'com.app:id/title', label: 'Item 37', exact: true })
      expect(recordedSelector(obs({ element: { identifier: 'form.email', traits: 0, input: true } }))).toEqual({ id: 'form.email' })
      // A button named only by its traits leaves the element's name to search by (CodeRabbit on #1167).
      expect(recordedSelector(obs({ button: { traits: 1 }, element: { label: 'Salty', traits: 0 } }))).toEqual({ label: 'Salty', exact: true })
    })
  })

  // #1218: the axis is the one the swipe moved further along in pixels (`screenAspect`, height ÷ width), however it
  // leans; whether it scrolled is the screen's to show (`toFlowSteps`). In fractions an upright phone's swipe 0.3 across
  // and 0.2 down read as horizontal, and a sideways screen's 0.2 across and 0.3 down as vertical.
  it('says which way a swipe goes by the axis it moved further along, in pixels', () => {
    const swipe = (from: [number, number], to: [number, number]) => new Rec().touch([from, to]).steps()[0]!
    // Upright iPhone (2.17): 0.3 across and 0.2 up is 0.43 widths up.
    expect(scrollDirectionOf(swipe([0.35, 0.6], [0.65, 0.4]), { screenAspect: 2.17 })).toBe('down')
    // Sideways (0.45): 0.2 across and 0.3 up is 0.135 widths up.
    expect(scrollDirectionOf(swipe([0.6, 0.65], [0.4, 0.35]), { screenAspect: 0.45 })).toBe('right')
    // Upside down the axis is the same and the way reverses.
    expect(scrollDirectionOf(swipe([0.6, 0.65], [0.4, 0.35]), { screenAspect: 0.45, interfaceTurn: 180 })).toBe('left')
    // A leaning scroll is still one: 40° off vertical on an iPad (1.44).
    expect(scrollDirectionOf(swipe([0.42, 0.65], [0.58, 0.35]), { screenAspect: 1.44 })).toBe('down')
    // The middle the engine swipes across is judged on the axis chosen in pixels: on a sideways screen this one goes
    // across, low on the screen, which `scroll` cannot make; by fractions it read as vertical, through the middle.
    expect(scrollDirectionOf(swipe([0.4, 0.88], [0.6, 0.63]), { screenAspect: 0.45 })).toBeNull()
  })

  it('says which way a swipe scrolls, as `scroll` does', () => {
    const [up, edge] = new Rec().touch([[0.5, 0.8], [0.5, 0.5], [0.5, 0.3]]).wait(300).touch([[0.05, 0.8], [0.1, 0.55], [0.15, 0.3]]).steps()
    expect(scrollDirectionOf(up!, {})).toBe('down')
    // Up the left edge, away from the middle `scroll` swipes across.
    expect(scrollDirectionOf(edge!, {})).toBeNull()
  })
})

// #1214: the agent says where each touch went down. A landing settles its step; a step without one is judged as before.
describe('the default range by where touches landed', () => {
  const read = (r: Rec, keyboard: KeyboardState) => {
    r.entries.push({ at: r.t + 20, kind: 'keyboard', requestedAt: r.t, keyboard, settled: false })
    return r.wait(100)
  }
  const HOME: KeyboardState = { shown: false, onHome: true }
  const APP: KeyboardState = { shown: false, onHome: false }
  const FEED = 'com.google.android.googlequicksearchbox'

  // The issue's recording: the app opened from its icon showed a permission dialog, the person allowed it, went home,
  // and opened the app again before touching it. The reads alone left the Allow out with the trip home.
  it('keeps a prompt the app raised, and the trip home after it', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, APP).touch([[0.5, 0.7]]).landed('alert', 'com.google.android.permissioncontroller')
    read(r, HOME).touch([[0.5, 0.95], [0.5, 0.4]]).landed('app')
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 }).landed('app')
    const steps = r.steps()
    expect(defaultRange(steps)).toEqual({ start: 2, end: 6 })
    // The same recording with no landings is what the issue reported: the Allow is left out.
    const bare = new Rec().install()
    read(bare, HOME).touch([[0.3, 0.4]])
    read(bare, APP).touch([[0.5, 0.7]])
    read(bare, HOME).touch([[0.5, 0.95], [0.5, 0.4]])
    read(bare, HOME).touch([[0.3, 0.4]])
    read(bare, APP).touch([[0.5, 0.4]]).touched({ moving: false, seq: 1 })
    expect(defaultRange(bare.steps()).start).toBeGreaterThan(2)
  })

  it('places a step by its landing over the reads', () => {
    const r = new Rec().install()
    read(r, APP).touch([[0.3, 0.4]]).landed('home')
    read(r, HOME).touch([[0.5, 0.4]]).landed('app')
    read(r, HOME).touch([[0.5, 0.6]]).landed('alert', 'com.apple.springboard')
    read(r, APP).touch([[0.5, 0.2]]).landed('other', 'com.apple.Spotlight')
    const steps = r.steps()
    expect(steps.map((s) => s.onHome)).toEqual([undefined, true, false, false, true])
  })

  // Neither the home screen nor the app: the reads say, so Match does not count the shade or another app as a step in
  // the app (`stepsBeforeRange`), and a range starting there still warns.
  it('leaves a system surface and another app to the reads', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.5, 0.01], [0.5, 0.5]]).landed('system', 'com.android.systemui')
    read(r, HOME).touch([[0.9, 0.5], [0.2, 0.5]]).landed('other', FEED)
    const steps = r.steps()
    expect(steps.map((s) => s.onHome)).toEqual([undefined, true, true])
    const off = new Rec().install()
    read(off, { shown: null }).touch([[0.5, 0.5]]).landed('other', 'com.google.android.gms')
    const offSteps = off.steps()
    expect(offSteps[1]!.onHome).toBeUndefined()
    expect(stepsBeforeRange(offSteps, { start: 2, end: 2 })).toEqual([])
    expect(rangeWarnings(offSteps, { start: 1, end: 2 })).toEqual(['no-launch-at-start'])
  })

  // #1194 by landings: the swipe onto the feed starts on the launcher, the swipe back on the feed, then home and the icon.
  it('skips the feed when the home screen comes after it', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.2, 0.5], [0.9, 0.5]]).landed('home')
    read(r, APP).touch([[0.9, 0.5], [0.2, 0.5]]).landed('other', FEED)
    read(r, HOME).touch([[0.5, 0.9], [0.5, 0.2]]).landed('home')
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, APP).touch([[0.5, 0.4]]).landed('app')
    expect(defaultRange(r.steps())).toEqual({ start: 5, end: 6 })
  })

  // Design review: a sheet the app raised as it opened (a sign-in, a purchase) is another app's window, with the app
  // after it, not the home screen: it stays.
  it('keeps another app\'s sheet when the app comes after it', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, APP).touch([[0.5, 0.8]]).landed('other', 'com.google.android.gms')
    read(r, APP).touch([[0.5, 0.4]]).landed('app')
    expect(defaultRange(r.steps())).toEqual({ start: 2, end: 4 })
  })

  // iOS reads say the home screen for any app off the screen, a sheet another process shows over the app included: the
  // landing outranks them (#1214, PR b), and the sheet with the app after it stays, with or without the app's report.
  it('keeps another app\'s sheet the reads place on the home screen, when the app comes after it', () => {
    for (const reported of [false, true]) {
      const r = new Rec().install()
      read(r, HOME).touch([[0.3, 0.4]]).landed('home')
      read(r, HOME).touch([[0.5, 0.8]]).landed('other', 'com.apple.AuthKitUIService')
      const app = read(r, APP).touch([[0.5, 0.4]]).landed('app')
      if (reported) app.touched({ moving: false, seq: 1 })
      const steps = r.steps()
      expect(defaultRange(steps)).toEqual({ start: 2, end: 4 })
      // As on Android, where the reads place the sheet in the app: the range starts in the app, no launch is missing.
      expect(rangeWarnings(steps, defaultRange(steps))).toEqual([])
      // A range ending on the sheet replays no step in the app: the app after it is not what it starts in.
      expect(rangeWarnings(steps, { start: 2, end: 3 })).toEqual(['no-launch-at-start'])
      // Nor does one whose app step after the sheet is left out: the replay does not send it (CodeRabbit on #1236).
      const dropped = steps.map((s, i) => (i === 3 ? { ...s, dropped: 'stopped-scroll' as const } : s))
      expect(rangeWarnings(dropped, { start: 2, end: 4 })).toEqual(['no-launch-at-start'])
    }
  })

  it('looks past a left-out step after the sheet for the app step the replay does send', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, HOME).touch([[0.5, 0.8]]).landed('other', 'com.apple.AuthKitUIService')
    read(r, APP).touch([[0.5, 0.4]]).landed('app')
    read(r, APP).touch([[0.5, 0.6]]).landed('app')
    const steps = r.steps().map((s, i) => (i === 3 ? { ...s, dropped: 'stopped-scroll' as const } : s))
    expect(rangeWarnings(steps, { start: 2, end: 5 })).toEqual([])
  })

  it('skips another app the reads place on the home screen when the home screen comes after it', () => {
    for (const reported of [false, true]) {
      const r = new Rec().install()
      read(r, HOME).touch([[0.3, 0.4]]).landed('home')
      read(r, HOME).touch([[0.5, 0.8]]).landed('other', 'com.apple.Maps')
      read(r, HOME).touch([[0.3, 0.4]]).landed('home')
      const app = read(r, APP).touch([[0.5, 0.4]]).landed('app')
      if (reported) app.touched({ moving: false, seq: 1 })
      expect(defaultRange(r.steps())).toEqual({ start: 4, end: 5 })
    }
  })

  // Design review: a banner, Control Center or the shade before the app opened is skipped as the home screen is.
  it('skips a system surface before the app', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.5, 0.01], [0.5, 0.5]]).landed('system', 'com.android.systemui')
    read(r, APP).touch([[0.5, 0.1]]).landed('system', 'com.android.systemui')
    read(r, APP).touch([[0.5, 0.4]]).landed('app')
    expect(defaultRange(r.steps())).toEqual({ start: 3, end: 4 })
  })

  it('stops at a touch it cannot place, as before', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.3, 0.4]]).landed('home')
    read(r, { shown: null }).touch([[0.5, 0.8]])
    read(r, APP).touch([[0.5, 0.4]]).landed('app')
    expect(defaultRange(r.steps())).toEqual({ start: 2, end: 4 })
  })

  it('keeps the first landing of a gesture', () => {
    const r = new Rec().install()
    read(r, HOME).touch([[0.3, 0.4]]).landed('home').landed('app')
    const step = r.steps()[1]!
    expect('landed' in step ? step.landed : undefined).toEqual({ on: 'home' })
  })
})

// Edit shows a check that a touch took away ("gone") on the screen the touch was made on (bundle ③): the step keeps that
// screen's tree, a long press's too, and the app's turn, since a turned iOS app's tree is not the picture's.
describe('the screen a touch was made on', () => {
  const save = el({ role: 'button', label: 'Save', frame: { x: 0.3, y: 0.5, width: 0.4, height: 0.08 } })

  it('keeps the tree and the turn on a tap', () => {
    const [tap] = new Rec().touch([[0.5, 0.54]]).steps()
    const m = matchStep(tap!, ctxOf([save], { interfaceTurn: 90 }))
    expect(m.tree).toContain(save)
    expect(m.interfaceTurn).toBe(90)
  })

  it('keeps them on a long press, named or by its point', () => {
    const [hold] = new Rec().touch([[0.5, 0.54]], { holdMs: 900 }).steps()
    const named = matchStep(hold!, ctxOf([save], { interfaceTurn: 0 }))
    expect(named.step?.type).toBe('longPressOn')
    expect(named.tree).toContain(save)
    expect(named.interfaceTurn).toBe(0)
    const [miss] = new Rec().touch([[0.05, 0.05]], { holdMs: 900 }).steps()
    const point = matchStep(miss!, ctxOf([save]))
    expect(point.step?.type).toBe('longPressPoint')
    expect(point.tree).toContain(save)
    expect(point.interfaceTurn).toBeUndefined()
  })
})

describe('a tap whose hit was not read in time (`capture:missed`)', () => {
  const missedTap = (tree: UIElement[], at: [number, number] = [0.5, 0.22]) => matchStep(new Rec().touch([at]).missed().steps()[0]!, ctxOf(tree))
  const row = (y: number, over: Partial<UIElement> = {}) => el({ label: 'Row', frame: { x: 0.1, y, width: 0.8, height: 0.05 }, ...over })

  it('is said on the tap alone, never on a swipe or a long press', () => {
    const kinds = new Rec().touch([[0.5, 0.2]]).missed().wait(2_000).touch([[0.5, 0.8], [0.5, 0.6], [0.5, 0.3]]).missed()
      .wait(2_000).touch([[0.5, 0.2]], { holdMs: 900 }).missed().steps()
    expect(kinds.map((s) => [s.kind, 'missed' in s && s.missed === true])).toEqual([['tap', true], ['swipe', false], ['longPress', false]])
  })

  it('gives way to a report of the same tap', () => {
    const tap = new Rec().touch([[0.5, 0.2]]).missed().touched({ moving: false }).steps()[0]!
    expect(tap).not.toHaveProperty('missed')
    expect(tap).toHaveProperty('touched')
  })

  // An icon's tap on the home screen can be one: nothing about where the app begins may follow from it.
  it('does not move where the range starts', () => {
    const steps = (missed: boolean) => {
      const r = new Rec().install().wait(2_000).touch([[0.3, 0.3]])
      if (missed) r.missed()
      return r.wait(2_000).touch([[0.5, 0.5]]).steps()
    }
    expect(defaultRange(steps(true))).toEqual(defaultRange(steps(false)))
    expect(rangeWarnings(steps(true), defaultRange(steps(true)))).toEqual(rangeWarnings(steps(false), defaultRange(steps(false))))
  })

  it('leaves an icon\'s tap told by the app\'s first touch out of the range', () => {
    const steps = (missed: boolean) => {
      const r = new Rec().install().wait(2_000)
      r.entries.push({ at: r.t, kind: 'keyboard', requestedAt: r.t - 50, keyboard: { shown: false, onHome: true }, settled: true })
      r.wait(500).touch([[0.3, 0.3]])
      if (missed) r.missed()
      r.entries.push({ at: r.t + 400, kind: 'keyboard', requestedAt: r.t + 100, keyboard: { shown: false, onHome: false }, settled: true })
      return r.wait(2_000).touch([[0.5, 0.5]]).touched({ moving: false, seq: 1 }).steps()
    }
    expect(defaultRange(steps(false)).start).toBe(2)
    expect(defaultRange(steps(true)).start).toBe(2)
  })

  it('is marked where it is named by its place, or on a switch, and nowhere else', () => {
    expect(missedTap([row(0.2), row(0.4)])).toMatchObject({ step: { type: 'tapOn', selector: { index: 0 } }, unsureTarget: true })
    expect(missedTap([row(0.2, { role: 'switch', label: 'Wi-Fi', checked: false })])).toMatchObject({ step: { type: 'tapOn' }, unsureTarget: true })
    const plain = missedTap([row(0.2, { label: 'Continue' }), row(0.4, { role: 'switch', label: 'Wi-Fi', checked: false })])
    expect(plain).toMatchObject({ step: { type: 'tapOn' }, raw: { missed: true } })
    expect(plain).not.toHaveProperty('unsureTarget')
    // The same taps, read in time or by an agent that does not say: as before.
    const read = matchStep(new Rec().touch([[0.5, 0.22]]).steps()[0]!, ctxOf([row(0.2), row(0.4)]))
    expect(read).not.toHaveProperty('unsureTarget')
  })
})
