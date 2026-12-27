import type { PointSpace } from '@tapflowio/protocol'
import type { CaptureEntry, CapturedMessage } from '@tapflowio/protocol/capture'
import type { FocusedField, KeyboardState, TouchLanding, TouchObservation } from '@tapflowio/protocol'
import { keyChar } from './keys.js'
import { judgeTouch, keyboardTimeline, type KeyboardTimeline } from './keyboard.js'

export type Point = [number, number]
export type Fingers = [Point, Point]

/** Why a step is left out before Match replays it, by what the app reported of the touch (record-time observation):
 *  `stopped-scroll`, a tap that went down while a list was still gliding, which the OS takes as "stop" on both
 *  platforms and delivers to nothing — replayed on a settled screen it would press what the person never pressed. */
export type DropReason =
  | 'stopped-scroll'
  /** Tapped again on the same element with the screen unchanged in between: this first tap did nothing, and the one
   *  after it is the one that acted (`retryCandidates`, confirmed by the recorded pictures). */
  | 'retried'

/** What the agent said about a step: its ack, or none — a message nothing acks, or an ack the record does not have. */
export type Outcome = 'landed' | 'refused' | 'unknown'

/** A recorded message with the relay's clock, as the raw replayer sends it again. */
export interface TimedMessage {
  at: number
  msg: CapturedMessage
}

interface StepBase {
  /** The relay's clock at the step's first and last message. */
  at: number
  endAt: number
  outcome: Outcome
  /** The chrome in force when the step began (images emptied). It lags a turn by up to 3.6 s, so it is for showing the
   *  step, never for placing its points: those are placed against the screen read when the step is replayed. */
  chrome?: unknown
  /** What the replayer sends, in order, with the times they were sent. */
  messages: TimedMessage[]
  /** Where the relay keeps the screen this step began on (1b-3b): the first `requestId` among its messages — a touch's
   *  end, a button's press, a typed run's first key; a merged password step's is its last typing's, which it is dated by. Absent on a step whose messages carry none (a turn, a fold, the
   *  keyboard toggle), which therefore has no picture. */
  thumbnailKey?: string
  /** Whether the home screen was in front when the step began, by the last keyboard read answered before it (`onHome`):
   *  where the default range starts when the app was opened from its icon. Absent when no read said. */
  onHome?: boolean
  /** Where the on-screen keyboard was as the step began, in the picture's space (the frame's, `frameRect ?? rect`), for
   *  Match to leave out of its comparison (1b-3b): its suggestions differ between any two runs. Both the last read
   *  answered before the step and the first asked after it: right after a field is tapped the one before can still have
   *  the keyboard on its way up, or be missing, and leaving a little more out costs less than a false stop. */
  keyboardRect?: KeyboardRect
  /** The device was off the network as the step began: by the agent's reports, and by a switch before it that landed.
   *  Absent when it was on, or nothing said. */
  whileOffline?: true
  /** Left out before the replay (`DropReason`): not sent, not compared, not in the flow, and said so in the list. */
  dropped?: DropReason
}

type KeyboardRect = NonNullable<KeyboardState['rect']>

/** A person's action on the device: the unit the dialog lists, replays and turns into a flow step. */
/** `keyboard: 'unknown'`: the soft keyboard may have been up around the touch and the reads could not say whether it was on a key
 *  (#1135). Replayed and kept as the person did it, and marked, since a key it was would type in the replay. */
type Touch = {
  space?: PointSpace
  keyboard?: 'unknown'
  /** What the agent reported of this touch's touch-down (`capture:touched`): whether a list was moving, the element
   *  and button it hit. Absent where no report came — an older agent, a touch outside the app, a hit read too late. */
  touched?: TouchObservation
  /** Where the agent saw it go down (#1214): the app, the home screen, a system surface, a prompt the app raised, or
   *  another app. Absent from an agent that does not say, or where it could not; the reads judge such a touch. */
  landed?: TouchLanding
  /** On a tap: the agent could not read in time what it hit (`capture:missed`). Says nothing of where it went down, so
   *  the range's start is never judged by it: an icon's tap on the home screen can be one. */
  missed?: true
}

/** A step the agent placed on the home screen (#1214): the launcher's own surface, or Spotlight, which searches from it
 *  in a process of its own. */
export const landedHome = (l: TouchLanding | undefined): boolean => l?.on === 'home' || (l?.on === 'other' && l.id === 'com.apple.Spotlight')

export type RawStep = StepBase & (
  | { kind: 'tap'; point: Point } & Touch
  | { kind: 'longPress'; point: Point; durationMs: number } & Touch
  | { kind: 'swipe'; from: Point; to: Point; durationMs: number } & Touch
  /** Held, then moved: a drag after a long press. No flow step says it. */
  | { kind: 'holdDrag'; from: Point; to: Point; durationMs: number } & Touch
  /**
   * A touch on the soft keyboard (#1135): what it typed is in the field's value when the relay read it, and then the
   * keys are folded into that `text` step. Left on its own, nothing said what it typed. Never replayed: a key types by
   * the keyboard's state, which a replay does not share.
   */
  | { kind: 'keyboardKey'; point: Point; space?: PointSpace }
  /** The keyboard's action key (Done, Next, Search), told by the keyboard closing after it. */
  | { kind: 'imeAction' }
  | { kind: 'pinch'; start: Fingers; end: Fingers; space?: PointSpace; durationMs: number }
  /**
   * Keys that each typed a character, in a row, and what they typed. Two ways to know it:
   * - `replace`: the relay read the field once the person paused (#1135), so `text` is what the field held, and the
   *   step is every run and edit key typed into that one field. Whatever the device's IME, language or Caps Lock made
   *   of the keys is in it.
   * - otherwise, `text` is the keys read on a US layout, a guess on both platforms: the device's IME decides what
   *   they type (Gboard on Android). `fieldRead` says whether a read was tried: `unread` when the agent reads fields
   *   but none was usable (the warning is the reader's), `secure` for a field that never shows its value. Absent: the
   *   relay read no field at all (an agent without `field-value`), and the matcher warns.
   * - `field`: the identifier of the field the relay read it went into. A field focused before the range began has no
   *   tap in it, so a replay from a fresh launch taps this one first (`focusTap`).
   * - `askValue`: typed on the soft keyboard into a field that hides its text (#1140), so neither the keys nor a read
   *   can say what it holds: the person says it before Match. `text` is what keys on the computer's keyboard typed in
   *   the same field, if any, for them to start from.
   */
  | { kind: 'text'; text: string; replace?: true; fieldRead?: 'unread' | 'secure'; field?: string; fieldPlaceholder?: string; askValue?: true }
  /** A key that types no character — Enter, Tab, Backspace, an arrow — or a chord. */
  | { kind: 'key'; code: string; modifiers: number }
  | { kind: 'paste'; text: string }
  /** `input:type` in a person's recording. The dashboard types key by key, and the relay records neither an MCP holder
   *  nor the Flow Capture dialog's own replays (paused), so only a third-party client declaring itself a dashboard
   *  reaches this. */
  | { kind: 'type'; text: string }
  /** `heldMs` when it came as a down and an up, the way iOS's bezel sends every press. */
  | { kind: 'button'; name: string; heldMs?: number }
  | { kind: 'rotate'; to: { orientation: 'portrait' | 'landscape' } | { direction: 'clockwise' | 'counterclockwise' } | null }
  | { kind: 'posture'; postureId: string }
  | { kind: 'keyboardToggle' }
  | { kind: 'launch'; buildId: number }
  | { kind: 'install'; buildId: number }
  | { kind: 'clearState'; bundleId: string }
  | { kind: 'openUrl'; url: string }
  | { kind: 'network'; offline: boolean }
  | { kind: 'cut' }
)

/** Both platforms recognise a long press at about half a second. */
export const LONG_PRESS_MS = 500
/** The dashboard sends no move until the pointer has gone this far (`DRAG_THRESHOLD`), so a smaller one is a tap's
 *  tremble, kept as a tap. */
export const TAP_SLOP = 0.02
/** A pause this long between two keys starts a new run: the person may have moved on between them. Not shorter:
 *  measured, a person typing a seven-character password paused 2.1 s in the middle of it, and a run cut there made
 *  one field two secrets. */
export const KEY_RUN_GAP_MS = 10_000

type Msg<T extends CapturedMessage['type']> = Extract<CapturedMessage, { type: T }>

/**
 * A capture's entries as the actions a person took. Each action keeps its messages, so the replayer can send it again;
 * the agent's acks settle each action's outcome; a chrome entry is carried forward to the actions after it.
 *
 * A run of typing is cut at every key that types no character, at every other input, and at a pause: each piece is
 * typed into whatever field had focus when it began, and an Enter or a Tab can move that focus. Thinning (the relay's
 * budget) keeps a gesture's start and its first and last moves, which is all this reads.
 */
export function segment(entries: readonly CaptureEntry[]): RawStep[] {
  const acks = new Map<string, boolean>()
  for (const e of entries) if (e.kind === 'ack') acks.set(e.requestId, e.ok)
  const outcomeOf = (requestId: string | undefined): Outcome => {
    if (requestId === undefined) return 'unknown'
    const ok = acks.get(requestId)
    return ok === undefined ? 'unknown' : ok ? 'landed' : 'refused'
  }

  const out: RawStep[] = []
  const keyboard = keyboardTimeline(entries)
  let chrome: unknown
  let offline = false
  /** Where the steps so far leave the network, when it is not where the device says it is: put right before the next
   *  step. A device can come back online with no switch (its agent restarted, the filter let go). */
  let implied = false
  let reportedAt = 0
  let touch: TimedMessage[] | null = null
  let pinch: TimedMessage[] | null = null
  let run: { steps: TimedMessage[]; text: string } | null = null
  const buttonsDown = new Map<string, TimedMessage>()
  /** The network when the gesture or held button in progress began: it is pushed at its end, and was made in this. */
  let begunOffline = false
  const push = (step: RawStep, was = offline): void => {
    if (out.length === 0) implied = was
    if (step.kind === 'network') {
      if (step.outcome !== 'refused') implied = step.offline
    } else if (implied !== was) {
      // Not before the end of a gesture it was reported during.
      const at = Math.max(reportedAt, out[out.length - 1]?.endAt ?? 0)
      out.push({ at, endAt: at, outcome: 'landed', messages: [], kind: 'network', offline: was, ...(chrome === undefined ? {} : { chrome }), ...(implied ? { whileOffline: true as const } : {}) })
      implied = was
    }
    out.push({ ...step, ...(chrome === undefined ? {} : { chrome }), ...(was ? { whileOffline: true as const } : {}) })
  }
  const base = (messages: TimedMessage[], outcome: Outcome) => ({
    at: messages[0]!.at, endAt: messages[messages.length - 1]!.at, outcome, messages, ...thumbnailKeyOf(messages),
  })
  const endRun = (): void => {
    if (run && run.text.length > 0) push({ ...base(run.steps, 'landed'), kind: 'text', text: run.text })
    // Caps Lock with nothing typed after it still changed the device, so it is a step of its own.
    else if (run) for (const t of run.steps) push({ ...base([t], outcomeOf((t.msg as Msg<'input:key'>).requestId)), kind: 'key', code: (t.msg as Msg<'input:key'>).payload.code, modifiers: 0 })
    run = null
  }

  for (const e of entries) {
    if (e.kind === 'chrome') { chrome = e.chrome; continue }
    // The run typed before it was typed before it.
    if (e.kind === 'network') { if (e.offline !== offline) endRun(); offline = e.offline; reportedAt = e.at; continue }
    if (e.kind !== 'input') continue
    const timed: TimedMessage = { at: e.at, msg: e.msg }
    const m = e.msg

    if (m.type === 'input:key') {
      const modifiers = m.payload.modifiers ?? 0
      const refused = outcomeOf(m.requestId) === 'refused'
      if (m.payload.code === 'CapsLock' && modifiers === 0) {
        // Refused, it toggled nothing; and it is not replayed, since a refusal can be transient (the input channel
        // still starting) and would land on replay, changing what every letter after it types.
        if (refused) continue
        run ??= { steps: [], text: '' }
        run.steps.push(timed)
        continue
      }
      const char = keyChar(m.payload.code, modifiers)
      if (char !== null) {
        const last = run?.steps[run.steps.length - 1]
        if (run && last && e.at - last.at > KEY_RUN_GAP_MS) endRun()
        // A key the device refused typed nothing: neither written down nor sent again, for the reason above.
        if (refused) continue
        run ??= { steps: [], text: '' }
        run.steps.push(timed)
        run.text += char
        continue
      }
      endRun()
      push({ ...base([timed], outcomeOf(m.requestId)), kind: 'key', code: m.payload.code, modifiers })
      continue
    }
    endRun()

    switch (m.type) {
      case 'input:touch:start':
        touch = [timed]
        begunOffline = offline
        break
      case 'input:touch:move':
        touch?.push(timed)
        break
      case 'input:touch:cancel':
        // Lifted without completing: the app saw no tap, so there is no step.
        touch = null
        break
      case 'input:touch:end': {
        if (!touch) break
        touch.push(timed)
        push(onKeyboard(touchStep(touch, outcomeOf(m.requestId)), keyboard), begunOffline)
        touch = null
        break
      }
      case 'input:pinch:start':
        pinch = [timed]
        begunOffline = offline
        break
      case 'input:pinch:move':
        pinch?.push(timed)
        break
      case 'input:pinch:end': {
        if (!pinch) break
        pinch.push(timed)
        push(pinchStep(pinch, outcomeOf(m.requestId)), begunOffline)
        pinch = null
        break
      }
      case 'input:button': {
        const { name, phase } = m.payload
        if (phase === 'down') { buttonsDown.set(name, timed); begunOffline = offline; break }
        if (phase === 'up') {
          const down = buttonsDown.get(name)
          buttonsDown.delete(name)
          if (!down) break
          const outcome = worst(outcomeOf((down.msg as Msg<'input:button'>).requestId), outcomeOf(m.requestId))
          push({ ...base([down, timed], outcome), kind: 'button', name, heldMs: timed.at - down.at }, begunOffline)
          break
        }
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'button', name })
        break
      }
      case 'input:type':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'type', text: m.payload.text })
        break
      case 'clipboard:write':
        // Recorded only with pasteAfter (`CaptureStore`): a paste, not a copy to the device's clipboard.
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'paste', text: m.payload.text })
        break
      case 'clipboard:read':
        // Recorded only when it presses cut.
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'cut' })
        break
      case 'input:rotate':
        push({ ...base([timed], 'unknown'), kind: 'rotate', to: m.payload ?? null })
        break
      case 'input:posture':
        push({ ...base([timed], 'unknown'), kind: 'posture', postureId: m.payload.postureId })
        break
      case 'input:keyboard:toggle':
        push({ ...base([timed], 'unknown'), kind: 'keyboardToggle' })
        break
      case 'app:launch':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'launch', buildId: m.buildId })
        break
      case 'app:install':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'install', buildId: m.buildId })
        break
      case 'app:clear-state':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'clearState', bundleId: m.payload.bundleId })
        break
      case 'open-url':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'openUrl', url: m.payload.url })
        break
      case 'network:set':
        push({ ...base([timed], outcomeOf(m.requestId)), kind: 'network', offline: m.payload.offline })
        // Not at the report, which comes after the answer: a tap made in between was made offline already. One whose
        // outcome is not known is replayed, so it counts; the next report corrects it.
        if (outcomeOf(m.requestId) !== 'refused') offline = begunOffline = m.payload.offline
        break
    }
  }
  endRun()
  // Touches first: `withHome` reads the app's report of a touch as where it went down.
  return withKeyboardRect(withHome(withTouches(oneAskedSecret(withFieldValues(out, entries)), entries), entries), entries)
}

const TOUCH_KINDS = new Set<RawStep['kind']>(['tap', 'longPress', 'swipe', 'holdDrag'])

/**
 * Each touch with the app's report of it (`touched`, joined by the gesture's end), and a tap the report says went down
 * on a moving list dropped (`stopped-scroll`): measured on iOS 26.5, such a tap starts SwiftUI's recogniser and never
 * ends it, only the scroll's pan does — the list stops and nothing is pressed. The person then taps again, and Match,
 * replaying on a list that has long since settled, would press with the first tap what the second pressed.
 */
function withTouches(steps: RawStep[], entries: readonly CaptureEntry[]): RawStep[] {
  const reports = new Map<string, TouchObservation>()
  const landings = new Map<string, TouchLanding>()
  // The later of two for one gesture: the agent repeats the report once the app's verdict (`acted`) is in.
  for (const e of entries) if (e.kind === 'touched') reports.set(e.requestId, e.touched)
  // One landing per gesture: the relay keeps the first (#1214).
  for (const e of entries) if (e.kind === 'landed' && !landings.has(e.requestId)) landings.set(e.requestId, e.landed)
  const missed = new Set(entries.flatMap((e) => (e.kind === 'missed' ? [e.requestId] : [])))
  if (reports.size === 0 && landings.size === 0 && missed.size === 0) return steps
  return steps.map((s) => {
    if (!TOUCH_KINDS.has(s.kind)) return s
    const end = s.messages.find((m) => m.msg.type === 'input:touch:end')?.msg
    const id = end && 'requestId' in end && end.requestId ? end.requestId : undefined
    const touched = id ? reports.get(id) : undefined
    const landed = id ? landings.get(id) : undefined
    const unread = s.kind === 'tap' && !touched && id !== undefined && missed.has(id)
    if (!touched && !landed && !unread) return s
    const stopped = s.kind === 'tap' && touched?.moving === true && s.outcome !== 'refused'
    return { ...s, ...(touched ? { touched } : {}), ...(landed ? { landed } : {}), ...(unread ? { missed: true as const } : {}), ...(stopped ? { dropped: 'stopped-scroll' as const } : {}) }
  })
}

/** Each step with the keyboard area around its start (`keyboardRect`), from the raw reads as `withHome` takes them. */
function withKeyboardRect(steps: RawStep[], entries: readonly CaptureEntry[]): RawStep[] {
  const reads = entries.flatMap((e) => (e.kind === 'keyboard' ? [e] : [])).sort((a, b) => a.at - b.at)
  if (reads.length === 0) return steps
  // The picture is the frame, so the frame's rect where the agent gives one (Android sideways), else the screen's.
  const shown = (k: KeyboardState | undefined) => (k?.shown === true ? k.frameRect ?? k.rect : undefined)
  let i = 0
  let last: KeyboardState | undefined
  return steps.map((s, n) => {
    while (i < reads.length && reads[i]!.at <= s.at) last = reads[i++]!.keyboard
    const before = shown(last)
    // The first asked after the step began and before the next one did, by when it was asked: `reads` are in the order
    // they were answered, and a read asked after the next step began is about that step's screen.
    const end = steps[n + 1]?.at ?? Infinity
    let first: (typeof reads)[number] | undefined
    for (const r of reads) if (r.requestedAt >= s.at && r.requestedAt < end && (!first || r.requestedAt < first.requestedAt)) first = r
    const after = shown(first?.keyboard)
    const rect = before && after ? union(before, after) : before ?? after
    return rect ? { ...s, keyboardRect: rect } : s
  })
}

function union(a: KeyboardRect, b: KeyboardRect): KeyboardRect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/**
 * Each step marked with whether the home screen was in front as it began: the last keyboard read answered before its
 * first message. From the raw entries, not `keyboardTimeline`, which drops iOS's reads off the app (`shown: null`).
 *
 * Home is also asked of the first read taken after the step: a read before it can be stale, taken just after the icon
 * tap while the app was still coming up, and a person quick to tap in the app would have that tap read as the home
 * screen's and left out. A step home before and the app after is not known, which stops the default range there —
 * unless it is the icon's tap by the app's own reports (`openedTheApp`).
 */
function withHome(steps: RawStep[], entries: readonly CaptureEntry[]): RawStep[] {
  const reads = entries.flatMap((e) => (e.kind === 'keyboard' ? [e] : [])).sort((a, b) => a.at - b.at)
  if (reads.length === 0 && !steps.some((s) => 'landed' in s && s.landed)) return steps
  let i = 0
  let previousEnd = -Infinity
  // The step before stayed on the home screen: not a tap, placed there, and the first read asked after it ended, and
  // before the next step began, says home too — a page turned. Answered late is fine (the measured case's was, 18 ms
  // after the tap lifted); asked late is not: a read after a later trip home would vouch for the icon's tap. Never a
  // tap: an app takes a moment to come up, so the read right after the icon's tap still says home, and the tap after it
  // could be a permission alert's Allow (CodeRabbit on #1225, twice). A folder opened by a tap leaves its icon's tap
  // unknown, as before this rule: the range warns, and the person moves the start.
  let stayedHome = false
  return steps.map((s, n) => {
    const placed = place(s, n)
    const nextAt = steps[n + 1]?.at ?? Infinity
    stayedHome = placed.onHome === true && s.kind !== 'tap'
      && reads.find((r) => r.requestedAt >= s.endAt && r.requestedAt < nextAt)?.keyboard.onHome === true
    return placed
  })

  function place(s: RawStep, n: number): RawStep {
    const sinceLast = previousEnd
    previousEnd = s.endAt
    // The agent saw where it went down (#1214): settled, whatever the reads around it say. A system surface or another
    // app is neither the home screen nor the app, so `onHome` is left to the reads there — Match counts a step placed
    // off the home screen as one taken in the app (`stepsBeforeRange`), and the range reads the landing itself.
    const landed = 'landed' in s ? s.landed : undefined
    if (landedHome(landed)) return { ...s, onHome: true }
    if (landed?.on === 'app' || landed?.on === 'alert') return { ...s, onHome: false }
    // A report says this touch went down in the app, whatever a read trailing the icon's tap says. No touch on the home
    // screen is reported: iOS's observer runs only in the app under test, and Android's agent reports only a touch whose
    // topmost window is that app's.
    if ('touched' in s && s.touched) return { ...s, onHome: false }
    // A read asked for before the step ahead ended, and answered after it, is about the screen that step left: the icon
    // tap's would place the first tap in the app on the home screen. A touch changes what is in front only once it lifts
    // (an icon opens its app, a swipe up goes home), so a read answered before it lifted still tells where it began: a
    // read takes about half a second, and a person turning home-screen pages faster than that left a swipe with none
    // answered before it began (iOS 26.5). Still one asked before it began: that is the read the measured case had, and
    // a later one is asked about a screen the touch is already on. A button acts as it goes down, so for one only a read
    // before it counts. What this cannot tell: a swipe home made within a read of opening the app reads as made on the
    // home screen.
    const until = TOUCH_KINDS.has(s.kind) ? s.endAt : s.at
    // Reads are asked one at a time, so in answer order they are in asking order too.
    while (i < reads.length && reads[i]!.at <= until) i++
    let k = i - 1
    while (k >= 0 && reads[k]!.requestedAt > s.at) k--
    const lastRead = k >= 0 ? reads[k] : undefined
    const last = lastRead && lastRead.requestedAt >= sinceLast ? lastRead.keyboard.onHome : undefined
    // No read placed it — the person moved faster than the reads, one before it asked during the step ahead and the
    // next answered just after it lifted (#1224, iOS 26.5) — yet the step before stayed home: the app's first report
    // still says whether this tap is the one that opened it, on the same evidence as below. Not after a step that left
    // home: a permission alert's Allow, tapped as the app came up, sits right before the app's first touch as well
    // (pre-PR review), and the replay would launch into an alert nobody taps.
    if (last === undefined) return stayedHome && openedTheApp(steps, n) ? { ...s, onHome: true } : s
    const after = last ? reads.find((r) => r.requestedAt >= s.endAt)?.keyboard.onHome : undefined
    if (last && after === false) return openedTheApp(steps, n) ? { ...s, onHome: true } : s
    return { ...s, onHome: last }
  }
}

/**
 * Whether the step at `n`, home before it and the app after it, is the tap that opened the app from its icon: a tap no
 * app reported, followed straight by a touch the app reports as the first in its process (`seq` 1).
 * A missing report alone cannot say it: an app just started may report its first tap too late to be paired, and that
 * tap looks the same (design review). Anything else stays unknown, which stops the default range's skip there.
 *
 * It need not be the icon: a widget, a Spotlight result or a notification of the app opens it the same way, and the
 * replay's own launch stands for each. Another app's icon would open that app, and coming back takes a touch of its own,
 * so the next step would not be the app's first. What this cannot tell: another app opening this one by a link with no
 * touch between, whose screen the replay's plain launch may not reach.
 */
function openedTheApp(steps: readonly RawStep[], n: number): boolean {
  const s = steps[n]!
  if (s.kind !== 'tap' || s.touched) return false
  // The very next step: a launch, a link or a button between them would be what opened the app, not this tap.
  const next = steps[n + 1]
  return next !== undefined && 'touched' in next && next.touched?.seq === 1
}

/** A touch as the keyboard reads around it judge it: a key, the action key, the app, or not known. */
function onKeyboard(step: RawStep, t: KeyboardTimeline | null): RawStep {
  if (!t || (step.kind !== 'tap' && step.kind !== 'longPress' && step.kind !== 'swipe' && step.kind !== 'holdDrag')) return step
  const start = step.kind === 'tap' || step.kind === 'longPress' ? step.point : step.from
  const verdict = judgeTouch(t, step.at, step.endAt, start, step.space)
  const { at, endAt, outcome, messages, chrome } = step
  const base = { at, endAt, outcome, messages, ...(chrome === undefined ? {} : { chrome }) }
  if (verdict === 'key') return { ...base, kind: 'keyboardKey', point: start, ...(step.space ? { space: step.space } : {}) }
  // Only a tap presses the action key; a held or dragged one did something else.
  if (verdict === 'imeAction') return step.kind === 'tap' ? { ...base, kind: 'imeAction' } : { ...step, keyboard: 'unknown' }
  return verdict === 'unknown' ? { ...step, keyboard: 'unknown' } : step
}

/** Keys that edit what a field holds without typing a character: a run of typing goes on through them. */
const EDIT_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])
const isEdit = (s: RawStep): boolean => s.kind === 'key' && EDIT_KEYS.has(s.code) && (s.modifiers & ~0x02) === 0
/** What a group of typing into one field is made of: text runs, edit keys, and keys on the soft keyboard. */
const isTyping = (s: RawStep): boolean => s.kind === 'text' || s.kind === 'keyboardKey' || isEdit(s)

const sameField = (a: FocusedField, b: FocusedField): boolean =>
  a.identifier === b.identifier && a.placeholder === b.placeholder
  // A field with no identifier is told apart by where it is: the keyboard is already up by the first read.
  && (a.identifier !== '' || (a.frame.x === b.frame.x && a.frame.y === b.frame.y))

/**
 * Typing into one field as one step with the value the relay read (#1135). A group is the text runs and edit keys
 * between two other inputs. Its value read counts only when it was asked after the group's last input, answered
 * before the next one, and is of the field the group's first key went into — a read that raced an input, or an app
 * that moved focus by itself (a one-time-code field), says nothing about this field. Two fields that move focus on
 * the first character are the one case the identity check cannot catch.
 */
function withFieldValues(steps: RawStep[], entries: readonly CaptureEntry[]): RawStep[] {
  const reads = entries.flatMap((e) => (e.kind === 'field' ? [e] : []))
  if (reads.length === 0) return steps
  const inputs = entries.flatMap((e) => (e.kind === 'input' ? [e.at] : []))
  const out: RawStep[] = []
  for (let i = 0; i < steps.length;) {
    let j = i
    while (j < steps.length && isTyping(steps[j]!)) j++
    const group = steps.slice(i, j)
    if (!group.some((s) => s.kind === 'text' || s.kind === 'keyboardKey')) { out.push(...steps.slice(i, Math.max(j, i + 1))); i = Math.max(j, i + 1); continue }
    i = j
    const first = group[0]!
    const last = group[group.length - 1]!
    const nextInput = inputs.find((at) => at > last.endAt)
    const focus = reads.find((r) => r.phase === 'focus' && r.requestedAt >= first.at && r.requestedAt <= last.endAt)
    // The agent reads fields (there are reads), but none says which field this went into — typing that went on past
    // a key the relay does not end a run at, like Escape. Not read, so the reader warns.
    if (!focus) { out.push(...group.map((s) => (s.kind === 'text' ? { ...s, fieldRead: 'unread' } as RawStep : s))); continue }
    // The placeholder too, as `sameField` tells fields apart: a password and its confirmation can share an identifier.
    const field = focus.field?.identifier
      ? { field: focus.field.identifier, ...(focus.field.placeholder ? { fieldPlaceholder: focus.field.placeholder } : {}) }
      : {}
    // `phase` is also implied by the times — a focus read is asked at a key, so never between this group's last input
    // and the next — and no test can tell the two apart; it stays so the rule does not rest on the relay's timing alone.
    const value = focus.field && !focus.field.secure ? reads.filter((r) => r.phase === 'value'
      && r.requestedAt > last.endAt && (nextInput === undefined || r.at < nextInput)
      && r.field !== null && !r.field.secure && sameField(r.field, focus.field!)
      && typeof r.field.value === 'string' && r.field.value !== '').at(-1) : undefined
    if (value?.field?.value !== undefined) {
      const messages = group.flatMap((s) => s.messages)
      out.push({
        at: first.at, endAt: last.endAt, outcome: 'landed', messages, ...thumbnailKeyOf(messages),
        ...(first.chrome === undefined ? {} : { chrome: first.chrome }),
        kind: 'text', text: value.field.value, replace: true, ...field,
      })
      continue
    }
    const fieldRead = focus.reason === 'secure' || focus.field?.secure ? 'secure' : 'unread'
    // A password typed on the soft keyboard, even in part: one secret step whose value the person gives. Left as keys,
    // the flow had no password step at all (#1140).
    if (fieldRead === 'secure' && group.some((s) => s.kind === 'keyboardKey')) {
      const messages = group.flatMap((s) => s.messages)
      out.push({
        at: first.at, endAt: last.endAt, outcome: 'landed', messages, ...thumbnailKeyOf(messages),
        ...(first.chrome === undefined ? {} : { chrome: first.chrome }),
        kind: 'text', text: keysAfter(group, (s) => s.kind === 'keyboardKey'), replace: true,
        fieldRead, ...field, askValue: true,
      })
      continue
    }
    out.push(...group.map((s) => (s.kind === 'text' ? { ...s, fieldRead, ...field } as RawStep : s)))
  }
  return out
}

/**
 * A password field typed into more than once, on the soft keyboard at least once: one secret step, where the typing
 * ended, whose value the person gives (#1140). No read can say what the field holds, so earlier typing may have been
 * deleted (on the soft keyboard, measured: typed, deleted, typed again on the computer's keyboard) or kept; replayed one
 * after another, the asked value and the later keys were typed together. A tap between them is kept: it is how the
 * person went back to the field. The value starts from the computer's keys typed after the last soft-keyboard run.
 */
function oneAskedSecret(steps: RawStep[]): RawStep[] {
  const out: RawStep[] = []
  for (let i = 0; i < steps.length;) {
    const first = steps[i]!
    const field = first.kind === 'text' && first.fieldRead === 'secure' ? first.field : undefined
    if (!field || first.kind !== 'text') { out.push(first); i++; continue }
    const into = (s: RawStep | undefined) => s?.kind === 'text' && s.fieldRead === 'secure' && s.field === field
      && s.fieldPlaceholder === first.fieldPlaceholder
    // The run: typing into this field, its edit keys, and a tap only where it went back into the field — the tap just
    // before typing into it again. Any other tap (Sign in, a "show password" eye) ends the run, so it keeps its place.
    let j = i
    let lastTyping = i
    while (j < steps.length) {
      const s = steps[j]!
      if (into(s)) lastTyping = j
      else if (!isEdit(s) && !(s.kind === 'tap' && into(steps[j + 1]))) break
      j++
    }
    const run = steps.slice(i, lastTyping + 1)
    const typed = run.filter((s): s is Extract<RawStep, { kind: 'text' }> => s.kind === 'text')
    if (typed.length < 2 || !typed.some((s) => s.askValue)) { out.push(...run); i = lastTyping + 1; continue }
    // Kept: the taps, in order, before the one step.
    out.push(...run.filter((s) => s.kind === 'tap'))
    const last = run[run.length - 1]!
    const messages = run.flatMap((s) => (s.kind === 'tap' ? [] : s.messages))
    out.push({
      // The picture of the typing it is dated by: the replay types it where the last typing began, after the taps.
      at: last.at, endAt: last.endAt, outcome: 'landed', messages, ...(last.thumbnailKey ? { thumbnailKey: last.thumbnailKey } : {}),
      ...(last.chrome === undefined ? {} : { chrome: last.chrome }),
      kind: 'text', text: keysAfter(run, (s) => s.kind === 'text' && !!s.askValue), replace: true, fieldRead: 'secure', field,
      ...(first.fieldPlaceholder ? { fieldPlaceholder: first.fieldPlaceholder } : {}), askValue: true,
    })
    i = lastTyping + 1
  }
  return out
}

/** What the computer's keyboard typed after the last soft-keyboard typing in `run`, Backspace applied; '' once an edit
 *  key that moves the caret makes it a guess. Both the asked step and the merged one start from it. */
function keysAfter(run: RawStep[], soft: (s: RawStep) => boolean): string {
  const from = run.map(soft).lastIndexOf(true)
  let text = ''
  for (const s of run.slice(from + 1)) {
    if (s.kind === 'text') text += s.text
    else if (s.kind === 'key' && s.code === 'Backspace') text = text.slice(0, -1)
    else if (s.kind === 'key') return ''
  }
  return text
}

function worst(a: Outcome, b: Outcome): Outcome {
  if (a === 'refused' || b === 'refused') return 'refused'
  return a === 'unknown' || b === 'unknown' ? 'unknown' : 'landed'
}

const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1])

/** `thumbnailKey`: the first requestId among a step's messages, which is what the dashboard keyed its picture by
 *  (`oneAskedSecret` takes its last typing's instead). */
function thumbnailKeyOf(messages: TimedMessage[]): { thumbnailKey?: string } {
  for (const m of messages) if ('requestId' in m.msg && m.msg.requestId) return { thumbnailKey: m.msg.requestId }
  return {}
}

function touchStep(messages: TimedMessage[], outcome: Outcome): RawStep {
  const start = messages[0]!
  const { x, y, space } = (start.msg as Msg<'input:touch:start'>).payload
  const from: Point = [x, y]
  const moves = messages.filter((t) => t.msg.type === 'input:touch:move')
  const points = moves.map((t) => {
    const p = (t.msg as Msg<'input:touch:move'>).payload
    return { at: t.at, point: [p.x, p.y] as Point }
  })
  const durationMs = messages[messages.length - 1]!.at - start.at
  const base = { at: start.at, endAt: messages[messages.length - 1]!.at, outcome, messages, ...thumbnailKeyOf(messages), ...(space ? { space } : {}) }
  const firstAway = points.find((p) => distance(p.point, from) >= TAP_SLOP)
  if (!firstAway) {
    return durationMs >= LONG_PRESS_MS
      ? { ...base, kind: 'longPress', point: from, durationMs }
      : { ...base, kind: 'tap', point: from }
  }
  // The dashboard's end carries no point, so the last move is where the finger lifted.
  const to = points[points.length - 1]!.point
  return firstAway.at - start.at >= LONG_PRESS_MS
    ? { ...base, kind: 'holdDrag', from, to, durationMs }
    : { ...base, kind: 'swipe', from, to, durationMs }
}

function pinchStep(messages: TimedMessage[], outcome: Outcome): RawStep {
  const first = (messages[0]!.msg as Msg<'input:pinch:start'>).payload
  const moves = messages.filter((t) => t.msg.type === 'input:pinch:move')
  const last = moves.length > 0 ? (moves[moves.length - 1]!.msg as Msg<'input:pinch:move'>).payload : first
  return {
    at: messages[0]!.at, endAt: messages[messages.length - 1]!.at, outcome, messages, ...thumbnailKeyOf(messages),
    kind: 'pinch',
    start: [[first.f0.x, first.f0.y], [first.f1.x, first.f1.y]],
    end: [[last.f0.x, last.f0.y], [last.f1.x, last.f1.y]],
    durationMs: messages[messages.length - 1]!.at - messages[0]!.at,
    ...(first.space ? { space: first.space } : {}),
  }
}
