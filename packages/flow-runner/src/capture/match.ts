import type { DevicePosture, ObservedElement, PointSpace, ReachResult, TouchObservation, UIElement } from '@tapflowio/protocol'
import type { InterfaceTurn } from '@tapflowio/protocol/screen'
import type { InElement, ScrollDirection, Selector, Step } from '../schema.js'
import type { StepExpect } from '../effect.js'
import { movedOnSlant, progress } from '../scrollProgress.js'
import { isControl, matchSelector } from '../selector.js'
import { controlSelector, controlSelectors, ROW_SWITCH_ID, sameFrame } from '../controls.js'
import { visible } from '../unseen.js'
import { exactUntil, selectorFor } from '../suggest.js'
import { modifierNames } from './keys.js'
import { LONG_PRESS_MS, TAP_SLOP, type Point, type RawStep } from './segment.js'

/** What the screen was when a step was replayed: the host reads it just before sending the step, and once after. */
export interface MatchContext {
  /** The tree read just before the step was sent again. */
  tree: UIElement[]
  /** Read just after it. Typing is judged by both reads: an Enter or a Tab can move the focus it typed into. */
  treeAfter?: UIElement[]
  /** The app's turn from the read before (`UiTreeResponse.interfaceTurn`, iOS). The dashboard sends iOS points in the
   *  portrait framebuffer, and a flow's points are in the app as drawn. */
  interfaceTurn?: InterfaceTurn
  /** The device's `AndroidChrome.streamRotation`, read when the screen had settled: the turn from the video frame to
   *  the screen Android draws, for a point sent in the frame's space (Android body mode). The chrome recorded beside
   *  the step lags a turn by up to 3.6 s and must not be used for this. */
  frameTurn?: 0 | 90 | 180 | 270
  /** The height ÷ width of the space `tree`'s frames are fractions of, from the same read (`UiTreeResponse.aspect`).
   *  Absent when the agent did not say: a phone held upright is assumed. */
  screenAspect?: number
  /** The device's orientation once a rotate step has settled (`chromeOrientation` of its chrome). */
  orientationAfter?: 'portrait' | 'landscape' | 'upside-down'
  /** The device's postures, most closed first (`device:postures`). */
  postures?: DevicePosture[]
  platform?: string
  /** The device's answers to `reachQuestions` for this step, in their order, asked against `tree` (#1125). Absent where
   *  the host could not ask: the step is then judged by the tree's frames alone, as it was before reach. */
  reach?: ReachResult[]
}

export type SkipReason =
  | 'refused' | 'hold-drag' | 'held-button' | 'too-long' | 'no-pinch'
  /** The device did not say which way a rotate left it: no chrome showed the turn in time, or its chrome cannot say
   *  (a multi-panel iOS device, Android without a body turn). */
  | 'orientation-unknown'
  /** The device ended up upside down, which a flow's `setOrientation` cannot turn it to. */
  | 'orientation-upside-down'
  | 'posture-between'
  /** The run installs and resets the app itself (`--build`, and the reset it does by default). */
  | 'install'
  /** Not given since #1552, which writes a switch as `setNetwork`; kept for a reader that names every reason. */
  | 'network'
  | 'cut' | 'keyboard'
  /** A key on the soft keyboard whose typing no field read caught (#1135): what it typed is not known. */
  | 'keyboard-key'
  /** Went down on a list that was still moving: it stopped the list and pressed nothing (`RawStep.dropped`). */
  | 'stopped-scroll'
  /** Tapped again right after on the same element, the screen unchanged: the first tap did nothing (`RawStep.dropped`). */
  | 'retried'
  /** The app did not respond to it when it was recorded (`TouchObservation.acted === false`), and the person left it
   *  out at the end of Match (`noResponseTaps`, `leaveOut`). */
  | 'no-response'
  /** Its name holds a value typed as a secret and it has no unnamed form to fall back to (`withoutSecretNames`). */
  | 'holds-secret'

export type FragileReason =
  /** Tapped where the tree names no element. */
  | 'no-element'
  /** The element under the point could not be named so that a selector finds it alone. */
  | 'no-selector'
  /** Tapping the element's centre would not tap what the person did: a bigger element, or one partly covered — in the
   *  tree, or on the device where it can say (#1125). */
  | 'not-centre'
  /** The point lies in two named elements, neither inside the other, and the app did not say which took it: the frames
   *  cannot (SwiftUI's tab bar buttons overlap, and a touch in both went to the one the size rule did not pick). */
  | 'overlap'
  /** A swipe replays its two ends at the speed it was made, not what it brought on screen. */
  | 'swipe'
  /** Typed on a device whose agent reads fields, but no read of this one was usable — typed too fast before the next
   *  input, or the field changed under it — so the text is the keys read on a US layout, a guess on iOS (#1135). */
  | 'field-unread'
  /** The soft keyboard may have been up around the touch and its reads could not say whether it was on a key (#1135). Replayed as
   *  a tap: one on a key would type, which a following `replace` overwrites. */
  | 'keyboard-unknown'
  /** A touch made while the screen the tap before it brought was still coming (`madeMidTransition`), whose effect the
   *  app did not report: replayed, but it may now land on that screen and do what the person's did not. */
  | 'mid-transition'
  /** The app was drawn upright where the person had it sideways, or the other way round (#1428): laid out again, so the
   *  recorded point is not the same element. An app that does not turn with the device. */
  | 'turned'
  /** A tap on a switch Match could not bring back to the state it was in when it was tapped, so what the tap leaves on
   *  replay may be the opposite of what the person's did. */
  | 'switch-state'
  /** A `turnOn` / `turnOff` whose switch only its name finds, and the name says its state ("Off", then "On"): a run that
   *  starts in the other state does not find it. */
  | 'state-name'
  /** Its name held a value typed as a secret, so it is said by its point, or as the swipe it was (`withoutSecretNames`). */
  | 'secret-name'

export interface CapturedStep {
  raw: RawStep
  /** `null`: the step cannot be said in a flow, for `skipped`. */
  step: Step | null
  skipped?: SkipReason
  fragile?: FragileReason
  /** Its screen was not compared, at the person's word: Match stopped on it as mostly different and they went on, then
   *  or in an earlier Match of the same capture (#1178). Set by the dashboard's Match; nothing here reads it. Apart from
   *  `fragile`, which holds one reason, since a step can be both. */
  notCompared?: true
  /** A tap whose hit was not read in time (`RawStep.missed`), named where that matters most: by its place among elements
   *  alike, or on a switch or checkbox, whose state then went unread too. Edit marks it; any other missed tap only says
   *  so. Apart from `fragile` for the reason `notCompared` is. */
  unsureTarget?: true
  /** Typed into a field that hides its text, or one whose kind could not be read: kept out of the flow as a secret. */
  secret?: { value: string; known: boolean }
  /** Turned into a step that says what the person meant (`scroll { until }`). */
  auto?: true
  /** On a step named by an element: the same touch said without the name — a tap's or a long press's point, a pinch's
   *  middle, the swipe a `scroll { until }` was — for when the name turns out to hold a secret's value, which can be
   *  known only after Match (a value made a secret in Edit). See `withoutSecretNames`. */
  unnamed?: Step
  /** On a tap that was seen to turn a switch: the `turnOn` / `turnOff` it is written as. `toFlowSteps` puts it in `step`'s
   *  place, `step` being how the same touch is said when this one cannot be written (`withTurn`). */
  turn?: TurnStep
  /** The tree the step was matched against, kept for the scroll rule in `toFlowSteps`, and for Edit to show on the step's
   *  picture an element a touch took away (a "gone" check). */
  tree?: UIElement[]
  /** `tree`'s app turn (`MatchContext.interfaceTurn`), on a touch: a turned iOS app's tree is the app's, turned from the
   *  picture, so Edit draws on the picture only an upright one's. */
  interfaceTurn?: InterfaceTurn
  /** On a swipe: the elements of `tree`, by index, that were on it but not wholly in view — partly off the screen, or
   *  their centre covered on the device (#1125). The scroll rule reads them as not yet brought into view. */
  notInView?: number[]
  /** On a swipe: `tree`'s aspect (`MatchContext.screenAspect`), for the scroll rule's reading of a list's frame. */
  screenAspect?: number
  /** On a touch: what Match's replay saw it do, from the screen before it to the screen the next step was read on.
   *  Export writes only what Verify saw it do as well (`agreedEffect`), since a number that changes by itself usually
   *  reads differently minutes apart (#1125). Absent where the replay could not read the screen after it. */
  observed?: StepExpect | null
}

export type TurnStep = Extract<Step, { type: 'turnOn' | 'turnOff' }>

/** Reasons that are about how a touch is named: a `turnOn` / `turnOff` has a name of its own. */
const NAMING = new Set<FragileReason>(['no-element', 'no-selector', 'not-centre', 'overlap'])

/** `s`, a tap, as the `turnOn` / `turnOff` it was seen to be. */
export function withTurn<S extends CapturedStep>(s: S, turn: TurnStep, byState = false): S {
  const { fragile, ...rest } = s
  const why = fragile && !NAMING.has(fragile) ? fragile : byState ? 'state-name' : undefined
  return { ...rest, ...(why ? { fragile: why } : {}), turn } as S
}

const MAX_GESTURE_MS = 60_000
const MIN_SCALE = 0.1
const MAX_SCALE = 10
/** A scale this close to 1 moved the fingers, not the content. */
const PINCH_DEAD_ZONE = 0.05

/** A point carried by a quarter turn clockwise — the inverse of `toFramePoint`, and the turn from Android's video
 *  frame to its screen (the dashboard's `turnPoint`). */
function turned([x, y]: Point, turn: 0 | 90 | 180 | 270 | undefined): Point {
  switch (turn) {
    case 90: return [1 - y, x]
    case 180: return [1 - x, 1 - y]
    case 270: return [y, 1 - x]
    default: return [x, y]
  }
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000

/** A recorded point on the screen as the app draws it — the space of the tree and of a flow. */
export function toScreen(point: Point, space: PointSpace | undefined, ctx: Pick<MatchContext, 'interfaceTurn' | 'frameTurn'>): Point {
  const p = space === 'frame' ? turned(point, ctx.frameTurn) : turned(point, ctx.interfaceTurn)
  return [round4(p[0]), round4(p[1])]
}

export const contains = (e: UIElement, [x, y]: Point): boolean =>
  e.frame.width > 0 && e.frame.height > 0
  && x >= e.frame.x && x <= e.frame.x + e.frame.width && y >= e.frame.y && y <= e.frame.y + e.frame.height

/** The element a point lands on: the smallest that contains it, the tree being a flat list of frames. Ties go to the
 *  later element, which is drawn over the earlier. */
export function hitTest(tree: readonly UIElement[], point: Point): UIElement | null {
  let best: UIElement | null = null
  for (const e of tree) {
    if (!contains(e, point)) continue
    if (!best || e.frame.width * e.frame.height <= best.frame.width * best.frame.height) best = e
  }
  return best
}

/**
 * The element a touch at `point` is named after. The app's own report of what it hit comes first, when that element
 * holds the point. Without one, the smallest element under the point (`hitTest`), unless another named element holds
 * the point too and neither holds the other: which of two overlapping elements takes a touch is the app's hit test, and
 * the frames do not carry it. Measured on iOS 26.5 (sample-swiftui): the tab bar's List and Hard buttons overlap, a
 * touch at x 0.408 went to List, and the size rule — equal sizes, the later one — named Hard, which Verify then passed.
 */
export function touchedElement(tree: readonly UIElement[], point: Point, touched?: TouchObservation): UIElement | 'overlap' | null {
  const hit = hitTest(tree, point)
  const reported = recordedTarget(tree, touched)
  // A report names the nearest button around the touch, often a row or a cell around a smaller hit: that hit is what the
  // frames name and its centre takes the touch, so it stays. The report decides between elements that do not nest.
  // A control a person aims at only has to sit in it: a SwiftUI Toggle's switch runs 2 pt past its row, and a capture that
  // named the row wrote a tap on its centre, which does nothing (E2E 12-21, iOS 26.5).
  if (reported && contains(reported, point)) return hit && hit !== reported && aimedInside(hit, reported) ? hit : reported
  if (!hit) return null
  const rival = tree.some((e) => e !== hit && AIMED.has(e.role) && (e.label || e.identifier) && contains(e, point)
    && !sitsIn(hit, e) && !sitsIn(e, hit))
  return rival ? 'overlap' : hit
}

/** What a person aims a touch at. Not `other`, `text`, `image` or `list`: an iOS scroll bar is a named `other` down the
 *  right edge over every row (review of A-7), and a label or picture beside a control is not what a tap was for. */
export const AIMED: ReadonlySet<UIElement['role']> = new Set(['button', 'cell', 'tab', 'switch', 'checkbox', 'slider', 'input'])

/** `outer` holds `inner`, to a thousandth: both agents round a frame's edges apart, so a child flush with its parent's
 *  edge can end a hair past it (Android, 15% of flush pairs on a 1080 × 2400 grid). */
export const holds = (outer: UIElement, inner: UIElement): boolean =>
  inner.frame.x >= outer.frame.x - 0.001 && inner.frame.y >= outer.frame.y - 0.001
  && inner.frame.x + inner.frame.width <= outer.frame.x + outer.frame.width + 0.001
  && inner.frame.y + inner.frame.height <= outer.frame.y + outer.frame.height + 0.001

/** `inner` sits in `outer`: held by it, or smaller with its centre inside — a SwiftUI Toggle's switch runs 2 pt past
 *  its row's right edge (iOS 26.5: row x 20–382, switch 321–384 of a 402-pt window), and is no rival of the row; `at` finds it inside the row. */
export const sitsIn = (inner: UIElement, outer: UIElement): boolean => holds(outer, inner)
  || (inner.frame.width * inner.frame.height < outer.frame.width * outer.frame.height && contains(outer, centre(inner)))

export const centre = (e: UIElement): Point => [e.frame.x + e.frame.width / 2, e.frame.y + e.frame.height / 2]

/**
 * A selector for what is at `point`, or why the point has to be kept. A selector is used only when the element's centre
 * lands on it: then whatever the engine taps on it, the person's touch went to it too. The tree alone cannot say that —
 * an iOS row under a tab bar, or under a scrim the tree names, has a frame whose centre is the bar (#1125) — so where the
 * device answered, its word decides: reached at the centre, or the point is kept. Where it could not judge, the tree's
 * frames are all there is, as before reach.
 */
export function target(
  tree: UIElement[], point: Point, reach: ReachResult | undefined, touched?: TouchObservation,
): { selector: Selector; inElement?: InElement } | { fragile: FragileReason } {
  const hit = touchedElement(tree, point, touched)
  if (hit === 'overlap') return { fragile: 'overlap' }
  if (!hit) return { fragile: 'no-element' }
  if (hitTest(tree, centre(hit)) !== hit) return { fragile: 'not-centre' }
  // Covered: the person's point may have gone to the cover, whatever the element would be named by.
  if (reach?.state === 'occluded') return { fragile: 'not-centre' }
  // Another row's than the one touched, or not known to be the same: named, it would be that row's with certainty.
  if (touched && !isReported(tree, hit, touched)) return { fragile: 'no-selector' }
  const selector = tapSelector(tree, hit)
  if (!selector) {
    // Unnamed: a named element around it, touched where the hit is (`at`, A-3). The reach was asked about that
    // element, and the engine needs it reachable, not reached at its centre, since the touch goes elsewhere in it.
    const inside = insideNamed(tree, hit)
    if (!inside) return { fragile: 'no-selector' }
    return { selector: inside.selector, inElement: inside.inElement }
  }
  // Covered at its centre or wholly: the person's point may have gone to the cover, and only replaying it says so.
  if (reach?.state === 'reachable' && !reach.atCentre) return { fragile: 'not-centre' }
  return { selector }
}

/**
 * The element a touch's reach is asked about, for the host to ask before it replays the step: the one `target` names
 * it by — the hit, or the named element around an unnamed hit (`at`) — or `null` for a touch that will stay a point.
 */
export function reachSubject(tree: UIElement[], point: Point, touched?: TouchObservation): UIElement | null {
  const hit = touchedElement(tree, point, touched)
  if (!hit || hit === 'overlap') return null
  return tapSelector(tree, hit) ? hit : insideNamed(tree, hit)?.element ?? hit
}

/** One element's copy in another read, or a container drawn exactly over its content: the same box to a thousandth. */
export const sameBox = (a: UIElement, b: UIElement): boolean => holds(a, b) && holds(b, a)

/**
 * A named element around an unnamed `hit`, and where in it the hit is (A-3): a SwiftUI Toggle's row is a named switch
 * whose centre does nothing, the switch that acts unnamed at its end. Only a control with its own caption: the smallest
 * named element holding the hit, holding no other named element but a caption its own label contains, so a list or a
 * screen is never borrowed as a name — `at` in a scroll view is a screen point with a name on it. The hit's role when
 * it is the only one of its role inside (found again at replay, so it follows the layout); otherwise the hit's centre
 * as a fraction of the frame, to a hundredth, kept only when that point still lands on the hit. Not by index.
 */
function insideNamed(tree: UIElement[], hit: UIElement): { element: UIElement; selector: Selector; inElement: InElement } | null {
  let around: UIElement | null = null
  for (const e of tree) {
    // A control a person aims at, never a list or a container: a list's unnamed rows leave it uncrowded, and a fraction
    // of a list is a screen point with a name on it, moving with the scroll (CodeRabbit on #1517).
    if (e === hit || !AIMED.has(e.role) || sameBox(e, hit) || !sitsIn(hit, e) || !(e.label || e.identifier) || e.secure === true) continue
    if (!around || e.frame.width * e.frame.height < around.frame.width * around.frame.height) around = e
  }
  if (!around) return null
  const outer = around
  const crowded = tree.some((o) => o !== outer && o !== hit && !sameBox(o, outer) && sitsIn(o, outer)
    && (o.identifier || (o.label && !outer.label.includes(o.label))))
  if (crowded) return null
  const selector = selectorFor(tree, outer)
  if (!selector || selector.index !== undefined) return null
  const alike = tree.filter((o) => o !== outer && !sameBox(o, outer) && o.role === hit.role && sitsIn(o, outer))
  if (AIMED.has(hit.role) && alike.length === 1) return { element: outer, selector, inElement: { role: hit.role } }
  const f = outer.frame
  const [cx, cy] = centre(hit)
  const fraction: [number, number] = [
    Math.min(1, Math.max(0, Math.round(((cx - f.x) / f.width) * 100) / 100)),
    Math.min(1, Math.max(0, Math.round(((cy - f.y) / f.height) * 100) / 100)),
  ]
  if (hitTest(tree, [f.x + fraction[0] * f.width, f.y + fraction[1] * f.height]) !== hit) return null
  return { element: outer, selector, inElement: { fraction } }
}

/** The point a touch step was made at, on the screen as the app draws it; `null` for a step that touches no element. */
function touchedAt(raw: RawStep, ctx: Pick<MatchContext, 'interfaceTurn' | 'frameTurn'>): Point | null {
  switch (raw.kind) {
    case 'tap': case 'longPress': return toScreen(raw.point, raw.space, ctx)
    case 'pinch': {
      const [a, b] = raw.start.map((f) => toScreen(f, raw.space, ctx)) as [Point, Point]
      return [round4((a[0] + b[0]) / 2), round4((a[1] + b[1]) / 2)]
    }
    default: return null
  }
}

/** The most a swipe asks about: the relay's limit on one reach. */
const MAX_SWIPE_QUESTIONS = 64

const overlaps = (a: UIElement, b: UIElement): boolean => {
  const w = Math.min(a.frame.x + a.frame.width, b.frame.x + b.frame.width) - Math.max(a.frame.x, b.frame.x)
  const h = Math.min(a.frame.y + a.frame.height, b.frame.y + b.frame.height) - Math.max(a.frame.y, b.frame.y)
  return w > 1e-4 && h > 1e-4
}
const within = (inner: UIElement, outer: UIElement): boolean =>
  inner.frame.x >= outer.frame.x && inner.frame.y >= outer.frame.y
  && inner.frame.x + inner.frame.width <= outer.frame.x + outer.frame.width
  && inner.frame.y + inner.frame.height <= outer.frame.y + outer.frame.height
const offScreenPart = (e: UIElement): boolean =>
  e.frame.x < 0 || e.frame.y < 0 || e.frame.x + e.frame.width > 1 || e.frame.y + e.frame.height > 1

/**
 * The elements of `ctx.tree` whose reach decides how `raw` is matched (#1125), for the host to ask the device before it
 * replays the step and hand back as `MatchContext.reach`, in this order.
 *
 * - A tap, long press or pinch: the element under its point.
 * - A swipe: each element on the screen the swipe started from that something else in the tree overlaps without either
 *   holding the other — a row under a bar, a FAB or a named scrim. The scroll rule needs to know which of them were in
 *   view, and asking every element would cost a reach each (130 ms on iOS, measured); one nothing in the tree overlaps
 *   is taken as in view, which is all the tree could say before. A frame running off the screen is not in view and needs
 *   no question.
 */
export function reachQuestions(raw: RawStep, ctx: Pick<MatchContext, 'tree' | 'interfaceTurn' | 'frameTurn'>): UIElement[] {
  if (raw.outcome === 'refused' || raw.dropped) return []
  if (raw.kind === 'swipe') return swipeQuestions(ctx.tree)
  const p = touchedAt(raw, ctx)
  // The element `target` will name, so the reach the host asks is about it.
  const subject = p ? reachSubject(ctx.tree, p, raw.kind === 'tap' || raw.kind === 'longPress' ? raw.touched : undefined) : null
  return subject ? [subject] : []
}

function swipeQuestions(tree: readonly UIElement[]): UIElement[] {
  const asked: UIElement[] = []
  for (const e of tree) {
    if (asked.length >= MAX_SWIPE_QUESTIONS) break
    if (e.frame.width <= 0 || e.frame.height <= 0 || offScreenPart(e)) continue
    if (tree.some((o) => o !== e && overlaps(o, e) && !within(o, e) && !within(e, o))) asked.push(e)
  }
  return asked
}

/** Which of a swipe's tree was on it but not wholly in view, by index: off the screen in part, or not reached at its
 *  centre where the device answered (an element it could not judge counts as in view, as `scroll { until }` does). */
function notInView(tree: UIElement[], ctx: MatchContext): number[] {
  const asked = swipeQuestions(tree)
  const out = new Set<number>()
  tree.forEach((e, i) => { if (e.frame.width > 0 && e.frame.height > 0 && offScreenPart(e)) out.add(i) })
  if (ctx.reach && ctx.reach.length === asked.length) {
    asked.forEach((e, k) => {
      const r = ctx.reach![k]!
      if (r.state === 'unknown' || (r.state === 'reachable' && r.atCentre)) return
      out.add(tree.indexOf(e))
    })
  }
  return [...out].sort((a, b) => a - b)
}

/** Where typing went: the field with text focus. */
const focusedIn = (tree: readonly UIElement[] | undefined): UIElement | undefined => tree?.find((e) => e.focused === true)

/** Typed text may be written down only when the field it went into is known not to hide it — before and after. */
function typedSecretly(ctx: MatchContext): boolean {
  const before = focusedIn(ctx.tree)
  if (before?.secure !== false) return true
  if (ctx.treeAfter === undefined) return false
  const after = focusedIn(ctx.treeAfter)
  return after !== undefined && after.secure !== false
}

/** Whether a field hiding the text is known to (`secure: true`), rather than unknown. */
const knownSecret = (ctx: MatchContext): boolean => focusedIn(ctx.tree)?.secure === true

function typed(raw: RawStep, text: string, ctx: MatchContext): CapturedStep {
  // A secret's value is the same guess, so it is marked too. A run with neither a value nor a tried read is one the
  // relay never read — an agent without `field-value` — and the same guess on both
  // platforms: the keys went through the device's IME, Gboard on Android, which composes them in its own language.
  const unread = raw.kind === 'text'
    && (raw.fieldRead === 'unread' || (raw.fieldRead === undefined && raw.replace !== true))
  const guess = unread ? { fragile: 'field-unread' as const } : {}
  // Read as a password field when it was typed, or a value the person gave for one: still a secret whatever field
  // Match finds focused, which can be another one, or a "show password" left on that reads it as plain text — the
  // YAML would carry it.
  const keptSecret = raw.kind === 'text' && (raw.fieldRead === 'secure' || raw.askValue === true)
  if (keptSecret || typedSecretly(ctx)) {
    return { raw, step: null, secret: { value: text, known: keptSecret || knownSecret(ctx) }, ...guess }
  }
  const replace = raw.kind === 'text' && raw.replace === true
  return { raw, step: replace ? { type: 'inputText', text, replace: true } : { type: 'inputText', text }, ...guess }
}

/**
 * One recorded action as a flow step, against the screen it was replayed on. Pure: the host replays, reads, and
 * calls this; nothing here touches a device.
 */
export function matchStep(raw: RawStep, ctx: MatchContext): CapturedStep {
  const matched = matchAction(raw, ctx)
  // A touch the keyboard reads could not place says so above any other reason: the person decides whether it was a key.
  return 'keyboard' in raw && raw.keyboard === 'unknown' && matched.step ? { ...matched, fragile: 'keyboard-unknown' } : matched
}

/** Whether a tap nobody read the hit of is on something the tree alone names weakly (`CapturedStep.unsureTarget`). */
function unsureTarget(tree: UIElement[], p: Point, selector: Selector): boolean {
  return selector.index !== undefined || tree.some((e) => isControl(e) && contains(e, p))
}

function matchAction(raw: RawStep, ctx: MatchContext): CapturedStep {
  if (raw.outcome === 'refused') return { raw, step: null, skipped: 'refused' }
  if (raw.dropped) return { raw, step: null, skipped: raw.dropped }
  // One question for a touch: the element under its point.
  const reach = ctx.reach?.length === 1 ? ctx.reach[0] : undefined
  switch (raw.kind) {
    case 'tap': {
      const p = toScreen(raw.point, raw.space, ctx)
      const t = target(ctx.tree, p, reach, raw.touched)
      const seen = { tree: ctx.tree, ...(ctx.interfaceTurn !== undefined ? { interfaceTurn: ctx.interfaceTurn } : {}) }
      return 'selector' in t
        ? { raw, step: { type: 'tapOn', selector: t.selector, ...(t.inElement ? { inElement: t.inElement } : {}) }, ...seen, unnamed: { type: 'tapPoint', at: p }, ...(raw.missed && unsureTarget(ctx.tree, p, t.selector) ? { unsureTarget: true as const } : {}) }
        : { raw, step: { type: 'tapPoint', at: p }, fragile: t.fragile, ...seen }
    }
    case 'longPress': {
      if (raw.durationMs > MAX_GESTURE_MS) return { raw, step: null, skipped: 'too-long' }
      const p = toScreen(raw.point, raw.space, ctx)
      const t = target(ctx.tree, p, reach, raw.touched)
      // The screen it was made on, as a tap's: Edit shows there what a long press took away.
      const seen = { tree: ctx.tree, ...(ctx.interfaceTurn !== undefined ? { interfaceTurn: ctx.interfaceTurn } : {}) }
      return 'selector' in t
        ? { raw, step: { type: 'longPressOn', selector: t.selector, durationMs: raw.durationMs, ...(t.inElement ? { inElement: t.inElement } : {}) }, ...seen, unnamed: { type: 'longPressPoint', at: p, durationMs: raw.durationMs } }
        : { raw, step: { type: 'longPressPoint', at: p, durationMs: raw.durationMs }, fragile: t.fragile, ...seen }
    }
    case 'swipe':
      return {
        raw,
        step: { type: 'swipe', from: toScreen(raw.from, raw.space, ctx), to: toScreen(raw.to, raw.space, ctx), durationMs: Math.max(1, raw.durationMs) },
        fragile: 'swipe',
        tree: ctx.tree,
        notInView: notInView(ctx.tree, ctx),
        ...(ctx.screenAspect !== undefined ? { screenAspect: ctx.screenAspect } : {}),
      }
    case 'holdDrag': return { raw, step: null, skipped: 'hold-drag' }
    case 'pinch': {
      const start = raw.start.map((f) => toScreen(f, raw.space, ctx)) as [Point, Point]
      const end = raw.end.map((f) => toScreen(f, raw.space, ctx)) as [Point, Point]
      const from = Math.hypot(start[0][0] - start[1][0], start[0][1] - start[1][1])
      const to = Math.hypot(end[0][0] - end[1][0], end[0][1] - end[1][1])
      const scale = from > 0 ? to / from : 1
      if (Math.abs(scale - 1) < PINCH_DEAD_ZONE) return { raw, step: null, skipped: 'no-pinch' }
      if (raw.durationMs > MAX_GESTURE_MS) return { raw, step: null, skipped: 'too-long' }
      const mid: Point = [round4((start[0][0] + start[1][0]) / 2), round4((start[0][1] + start[1][1]) / 2)]
      // A pinch has no `at`: its middle is placed on an element's centre, so an unnamed one keeps the point.
      const found = target(ctx.tree, mid, reach)
      const t = 'inElement' in found && found.inElement ? { fragile: 'no-selector' as const } : found
      const pinch = { scale: Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) * 100) / 100, durationMs: Math.max(1, raw.durationMs) }
      return {
        raw,
        step: { type: 'pinch', on: 'selector' in t ? t.selector : mid, ...pinch },
        ...('fragile' in t ? { fragile: t.fragile } : { unnamed: { type: 'pinch', on: mid, ...pinch } }),
      }
    }
    case 'text': return typed(raw, raw.text, ctx)
    case 'type': return typed(raw, raw.text, ctx)
    case 'paste': return typed(raw, raw.text, ctx)
    case 'key': {
      const modifiers = modifierNames(raw.modifiers)
      return { raw, step: modifiers.length > 0 ? { type: 'pressKey', code: raw.code, modifiers } : { type: 'pressKey', code: raw.code } }
    }
    case 'button':
      if (raw.heldMs !== undefined && raw.heldMs >= LONG_PRESS_MS) return { raw, step: null, skipped: 'held-button' }
      return { raw, step: { type: 'pressButton', name: raw.name } }
    case 'rotate': {
      const to = raw.to && 'orientation' in raw.to ? raw.to.orientation : ctx.orientationAfter
      if (to === 'upside-down') return { raw, step: null, skipped: 'orientation-upside-down' }
      if (to !== 'portrait' && to !== 'landscape') return { raw, step: null, skipped: 'orientation-unknown' }
      return { raw, step: { type: 'setOrientation', orientation: to } }
    }
    case 'posture': {
      const ids = ctx.postures?.map((p) => p.id) ?? []
      if (ids.length >= 2 && raw.postureId === ids[0]) return { raw, step: { type: 'setPosture', posture: 'folded' } }
      if (ids.length >= 2 && raw.postureId === ids[ids.length - 1]) return { raw, step: { type: 'setPosture', posture: 'unfolded' } }
      return { raw, step: null, skipped: 'posture-between' }
    }
    case 'launch': {
      const msg = raw.messages[0]!.msg
      const options = msg.type === 'app:launch'
        ? { ...(msg.arguments ? { arguments: msg.arguments } : {}), ...(msg.env ? { env: msg.env } : {}), ...(msg.restart ? { restart: msg.restart } : {}) }
        : {}
      return { raw, step: Object.keys(options).length > 0 ? { type: 'launchApp', options } : { type: 'launchApp' } }
    }
    case 'clearState': return { raw, step: { type: 'clearState', appId: raw.bundleId } }
    case 'openUrl': return { raw, step: { type: 'openUrl', url: raw.url } }
    case 'install': return { raw, step: null, skipped: 'install' }
    case 'network': return { raw, step: { type: 'setNetwork', network: raw.offline ? 'offline' : 'online' } }
    case 'cut': return { raw, step: null, skipped: 'cut' }
    case 'keyboardToggle': return { raw, step: null, skipped: 'keyboard' }
    case 'keyboardKey': return { raw, step: null, skipped: 'keyboard-key' }
    case 'imeAction': return { raw, step: { type: 'imeAction' } }
  }
}

/**
 * How a tap on `el` is named: `selectorFor`, but a switch named only by its place among those that share its id
 * (`{ id: android:id/switch_widget, index: 2 }`, whichever row that is by then), or by that id alone, by its row's title instead, where one
 * element alone shows it. The agent titles only a row that takes the touch, so a tap on the title does the same. `null`
 * rather than the place when the title is on several.
 */
export function tapSelector(tree: UIElement[], el: UIElement): Selector | null {
  const own = selectorFor(tree, el)
  if (!el.rowLabel || (own && own.index === undefined && !ROW_SWITCH_ID.test(own.id ?? ''))) return own
  const titles = tree.filter((e) => e.label === el.rowLabel && e.secure !== true)
  const named = titles.length === 1 ? selectorFor(tree, titles[0]!) : null
  return named && named.index === undefined ? named : null
}

/** Whether `hit`, under the recorded point now, can be what the report is of: not when the report does not say which
 *  element that is, and with a row's title only the control of that row or what is in it. */
function isReported(tree: readonly UIElement[], hit: UIElement, touched: TouchObservation): boolean {
  const found = reportedMatch(tree, touched)
  if (found === 'unsure') return false
  return touched.rowLabel === undefined || (found !== null && holds(found.element, hit))
}

/**
 * How a host replays a tap the app reported (the dashboard's Match, #1525): on the reported element, with `at` when the
 * touch went down on a control inside it that gives way (a Toggle's switch, `insideNamed` naming it as `matchStep`
 * does); `'point'` when it gave way and cannot be named so, or when the report fits several elements and does not say
 * which; `null` when the tree has no such element. `moved`: found by an Android resource id alone, and not where it was,
 * so it may be another row's and the screen is to be compared. The touch is
 * placed where it lay in the element when it was recorded, not at the recorded screen point: a fling the replay sent
 * leaves the list at another offset, and the point then lies on another row, whose switch does not sit in this one.
 */
export function reportedTap(tree: readonly UIElement[], point: Point, touched: TouchObservation | undefined): { element: UIElement; inElement?: InElement; moved?: true } | 'point' | null {
  const found = reportedMatch(tree, touched)
  if (!found) return null
  if (found === 'unsure') return 'point'
  const { element } = found
  const placed = placedIn(found, point, touched!)
  const hit = hitTest(tree, placed)
  // A row whose unnamed switch the tree did not carry would be its own hit here, and tapped at its centre; no tree that
  // keeps the row and drops the switch has been seen (review of #1525, no reaching path).
  const { observed } = found
  const moved = observed && !observed.label && !observed.input && RESOURCE_ID.test(observed.identifier ?? '') && !inPlace(element, observed) ? { moved: true as const } : {}
  if (!hit || !givesWay(hit, element)) return { element, ...moved }
  const inside = insideNamed(tree as UIElement[], hit)
  return inside && inside.element === element ? { element, inElement: inside.inElement, ...moved } : 'point'
}

/** Where a touch recorded at `point` lies now, by where it lay in the element the app reported. */
function placedIn({ element, observed }: Reported, point: Point, touched: TouchObservation): Point {
  // Found by its row's title: the report's frame is of what had a name there, not of this.
  if (!observed) return centre(element)
  const was = observed.frame
  // Not while a list was moving: the frame is read after the touch (Android reads it from outside the app), and a glide
  // between the two would shift the placement by however far the list ran (review of #1525).
  return was && was.width > 0 && was.height > 0 && !touched.moving
    ? [element.frame.x + ((point[0] - was.x) / was.width) * element.frame.width, element.frame.y + ((point[1] - was.y) / was.height) * element.frame.height]
    : point
}

/**
 * The switch or checkbox a touch at `point` went down on, on this screen, and how a flow names it; `null` when none
 * there says its state, or two that do not nest hold the point. A touch on a row's caption is
 * not on its switch, though it may turn it: nothing was reported of the switch then.
 *
 * Nor one the report cannot tell from another row's (`reportedMatch`), or whose name is gone from the screen, unless
 * what was reported still stands where it did ("Off" is "On" by now): a turn would name that row with certainty. One
 * with a row's title that is gone only when it is on already where the tap turned it on ("Sound is off" is "Sound is
 * on"): nothing is pressed then, and `namedAsRecorded` marks the name. `selector` is `null` when the control is known
 * and nothing names it alone.
 */
export function switchAt(tree: UIElement[], point: Point, touched?: TouchObservation): { control: UIElement; selector: Selector | null } | null {
  const found = reportedMatch(tree, touched)
  if (found === 'unsure') return null
  const said = touched && !touched.surface ? [touched.button, touched.element].filter((o) => o !== undefined) : []
  if (!found && (said.length > 0 || touched?.rowLabel) && !said.some((o) => tree.some((e) => inPlace(e, o)))) return null
  const p = found ? placedIn(found, point, touched!) : point
  const under = tree.filter((e) => isControl(e) && contains(e, p))
    .sort((a, b) => a.frame.width * a.frame.height - b.frame.width * b.frame.height)
  const control = under[0]
  if (!control || control.checked === undefined || under.some((e) => !sitsIn(control, e))) return null
  if (!found && touched?.rowLabel && !(touched.checked === false && control.checked)) return null
  return { control, selector: controlSelector(tree, control) }
}

/**
 * How a flow names `control`, found on already where the tap turned it on, so that no press shows it in its other state:
 * the app's report of the touch does, by the label it had then under the same id. A name that is another now says the
 * state. Where the report has no name for it, an id is taken over a name that may say the state, but not one that rows
 * can share (`RESOURCE_ID`): that switch keeps its name, unmarked. A row's title is told by the one reported, likewise.
 */
export function namedAsRecorded(tree: UIElement[], control: UIElement, touched?: TouchObservation): { selector: Selector; byState?: true } | null {
  const said = [touched?.element, touched?.button, touched?.rowLabel ? { label: touched.rowLabel, identifier: undefined } : undefined].filter((o) => o?.label)
  // Whatever `controlSelector` may name it by: itself, or what a person aims at around it.
  const ours = (e: UIElement) => e === control || (AIMED.has(e.role) && sitsIn(control, e))
  const reported = (e: UIElement) => (e.label && ours(e) ? said.find((o) => o!.identifier && o!.identifier === e.identifier) : undefined)
  const as = (change: (e: UIElement) => UIElement) => {
    const then = tree.map(change)
    return controlSelectors(tree, control, { tree: then, control: then[tree.indexOf(control)]! })
  }
  if (touched?.rowLabel && control.rowLabel && control.rowLabel !== touched.rowLabel) {
    const other = as((e) => (e === control ? { ...e, rowLabel: touched.rowLabel! } : e))
    // An id rows can share does not say it is the same row.
    return other && (RESOURCE_ID.test(other.selector.id ?? '') ? { selector: controlSelector(tree, control)!, byState: true } : other)
  }
  if (tree.some(reported)) return as((e) => { const was = reported(e); return was ? { ...e, label: was.label! } : e })
  // A name the report has too is a name it had in both states. Any other is as good as gone.
  const same = (e: UIElement) => said.some((o) => o!.label === (e.label || e.rowLabel))
  const kept = as((e) => (ours(e) && !same(e) ? { ...e, label: '', rowLabel: undefined } : e))
  const selector = kept && !RESOURCE_ID.test(kept.selector.id ?? '') ? kept.selector : controlSelector(tree, control)
  return selector && { selector }
}

/**
 * Which taps turned a switch, by index, and which way: the opposite of the state the app reported it in just before
 * (`TouchObservation.checked`). Read from the recording, never from a replay, whose switch can start the other way (a
 * setting kept on a server). That each really turns it so is for the replay to see.
 *
 * Not one the app did not respond to, nor two on one switch within a second that both found it the same: the first had
 * not shown yet, and whether it was dropped or late is not known. Further apart, both ask for the same state, as an app
 * that sends the state wanted does.
 */
export function switchTurns(steps: readonly RawStep[]): Map<number, boolean> {
  const out = new Map<number, boolean>()
  let previous: number | undefined
  for (const [i, s] of steps.entries()) {
    if (s.dropped || s.outcome === 'refused') continue
    const before = previous
    previous = undefined
    if (s.kind !== 'tap' || s.touched?.checked === undefined || s.touched.moving || s.touched.acted === false) continue
    out.set(i, !s.touched.checked)
    previous = i
    const a = before === undefined ? undefined : steps[before]!
    if (a?.kind === 'tap' && a.touched?.checked === s.touched.checked && sameTarget(a, s)
      && (s.at - a.at < RETRY_MIN_GAP_MS || (s.touched.tapCount ?? 1) >= 2)) {
      out.delete(before!)
      out.delete(i)
    }
  }
  return out
}

function sameTarget(a: Extract<RawStep, { kind: 'tap' }>, b: Extract<RawStep, { kind: 'tap' }>): boolean {
  if (Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) <= SAME_SPOT) return true
  const sa = recordedSelector(a.touched), sb = recordedSelector(b.touched)
  return sa !== null && sb !== null && JSON.stringify(sa) === JSON.stringify(sb)
}

/** A reported element gives the touch to `hit`, a control a person aims at that sits in it: not a caption or an icon,
 *  which leave the report standing here, and not a copy of it to a thousandth (`sameBox`, as `insideNamed`). */
export const givesWay = (hit: UIElement, reported: UIElement): boolean =>
  hit !== reported && AIMED.has(hit.role) && !sameBox(hit, reported) && sitsIn(hit, reported)

/** `inner` is what a touch inside `outer` was for: held by it, as before, or a control a person aims at that sits in it.
 *  A caption that runs past a reported cell is not, and the cell's name stands (review on the fix). */
const aimedInside = (inner: UIElement, outer: UIElement): boolean => holds(outer, inner) || (AIMED.has(inner.role) && sitsIn(inner, outer))

/**
 * The element of `tree` that a touch's report names (record-time observation): the button it was in, else the element
 * itself, found by identifier, else by label, and of several the one whose frame lies nearest the recorded one. `null`
 * when the report names nothing the tree has — not on this screen, scrolled out of it, or a touch on the keyboard, a
 * web view or Flutter, which the report does not name.
 *
 * Match replays such a tap on this element rather than at the recorded point: a list a fling left at another offset,
 * or one a tap stopped mid-glide in the recording and not in the replay, puts another row under the point.
 */
export function recordedTarget(tree: readonly UIElement[], touched: TouchObservation | undefined): UIElement | null {
  const found = reportedMatch(tree, touched)
  return found && found !== 'unsure' ? found.element : null
}

/** What a report names in a tree, with which of the report's elements it was found by: its frame places the touch inside
 *  it. None when found by its row's title. */
interface Reported { element: UIElement; observed?: ObservedElement }

const inPlace = (e: UIElement, named: ObservedElement): boolean =>
  (e.identifier ?? '') === (named.identifier ?? '') && named.frame !== undefined && sameFrame(e.frame, named.frame)

/**
 * `recordedTarget`, or `'unsure'` when the report fits what the tree has and does not say which: callers then keep the
 * tap at its point and name nothing, where the nearest one would be another row's once the list rests elsewhere.
 *
 * - An unnamed switch or checkbox is the one whose row has the reported title, before anything else: what the report
 *   names under it can be the list it is in.
 * - An identifier with no label, where it is the framework's own for a row's switch (`ROW_SWITCH_ID`) or on several
 *   elements, is only the one still in its place.
 */
function reportedMatch(tree: readonly UIElement[], touched: TouchObservation | undefined): Reported | 'unsure' | null {
  if (!touched || touched.surface) return null
  if (touched.rowLabel) {
    const rows = tree.filter((e) => e.rowLabel === touched.rowLabel)
    return rows.length > 1 ? 'unsure' : rows[0] ? { element: rows[0] } : null
  }
  let unsure = false
  for (const named of [touched.button, touched.element]) {
    if (!named) continue
    if (named.identifier && !named.label && !named.input) {
      const same = tree.filter((e) => e.identifier === named.identifier)
      if (same.length > 1 || (same.length === 1 && ROW_SWITCH_ID.test(named.identifier))) {
        const there = same.filter((e) => inPlace(e, named))
        if (there.length > 0) return { element: there[0]!, observed: named }
        unsure = true
        continue
      }
    }
    const found = named.identifier
      ? sameLabel(tree.filter((e) => e.identifier === named.identifier), named)
      : named.label && !named.input ? tree.filter((e) => e.label === named.label && e.secure !== true) : []
    const nearest = nearestTo(found, named)
    if (nearest) return { element: nearest, observed: named }
  }
  return unsure ? 'unsure' : null
}

/**
 * Of the elements one identifier names, those with the reported label too. An Android list gives every row's text the
 * same resource id (`com.app:id/title`), and the nearest of them to the recorded frame is whichever row a fling left
 * there, not the one tapped — and with the others scrolled away the one left is not it either (CodeRabbit on #1187).
 * None left (the label changed) is none: the tap goes to its point, and is compared.
 */
function sameLabel(found: UIElement[], named: ObservedElement): UIElement[] {
  if (!named.label) return found
  // One element with an identifier no list shares is the one, whatever its label says now (a counter, a cart): only
  // an Android resource id (`pkg:id/name`) is one that rows share, and needs the label even alone (review of #1187).
  if (found.length === 1 && !RESOURCE_ID.test(named.identifier ?? '')) return found
  return found.filter((e) => e.label === named.label)
}

const RESOURCE_ID = /^[\w.]+:id\//

function nearestTo(found: UIElement[], named: ObservedElement): UIElement | null {
  if (found.length <= 1) return found[0] ?? null
  if (!named.frame) return null
  const f = named.frame
  const d = (e: UIElement) => Math.hypot(e.frame.x + e.frame.width / 2 - (f.x + f.width / 2), e.frame.y + e.frame.height / 2 - (f.y + f.height / 2))
  return found.reduce((a, b) => (d(b) < d(a) ? b : a))
}

/**
 * Pairs of taps one after the other that the app named as the same element (`recordedSelector`): the first may have
 * done nothing and the second be its retry — a menu item that took two taps, a button pressed again (P2c, the user's
 * session af948002). Only candidates: the host confirms one by the recorded pictures, the screen the same before both,
 * since a stepper's + pressed twice is the same element too and changes the screen each time. Replaying such a first
 * tap acts where the recording's did not, and the second then lands on the screen the first made.
 */
export function retryCandidates(steps: readonly RawStep[]): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (let i = 0; i + 1 < steps.length; i++) {
    const a = steps[i]!, b = steps[i + 1]!
    if (a.kind !== 'tap' || b.kind !== 'tap' || a.dropped || b.dropped || a.outcome === 'refused' || b.outcome === 'refused') continue
    // A double tap is two taps by design, and iOS says so (`tapCount`). Closer than a second, the second's picture can
    // still be the screen from before the first acted: the viewer draws the stream late (review of P2c).
    // Either side: a double tap's second, then a later single tap on it, is not its retry (an outside review of #1171).
    if ((a.touched?.tapCount ?? 1) >= 2 || (b.touched?.tapCount ?? 1) >= 2 || b.at - a.at < RETRY_MIN_GAP_MS) continue
    // A tap into a field may only place the caret: no picture shows that, and the second may then open its menu.
    if (a.touched?.element?.input || b.touched?.element?.input) continue
    // The second found the switch the other way: the first turned it, whatever the pictures show.
    if (a.touched?.checked !== undefined && b.touched?.checked !== undefined && a.touched.checked !== b.touched.checked) continue
    const sa = recordedSelector(a.touched), sb = recordedSelector(b.touched)
    if (sa && sb && JSON.stringify(sa) === JSON.stringify(sb)) out.push([i, i + 1])
  }
  return out
}

/** The least time between two taps for the second's recorded picture to show what the first did. */
export const RETRY_MIN_GAP_MS = 1_000

/** The steps with those at `indices` left out before the replay as retried (`retryCandidates`, confirmed). */
export function dropRetried(steps: readonly RawStep[], indices: Iterable<number>): RawStep[] {
  const out = new Set(indices)
  return steps.map((s, i) => (out.has(i) && !s.dropped ? { ...s, dropped: 'retried' as const } : s))
}

/** A selector for what a touch's report names, for an element the screen does not show yet (`scroll { until }`). */
export function recordedSelector(touched: TouchObservation | undefined): Selector | null {
  if (!touched || touched.surface) return null
  // A row's title before what else was named there, as `reportedMatch` does.
  if (touched.rowLabel && visible(touched.rowLabel)) return { label: touched.rowLabel, exact: true }
  // The button first, then the element, as `recordedTarget` looks: a button the report names only by its traits
  // leaves the element's name to search by.
  for (const named of [touched.button, touched.element]) {
    // With its label where rows share the identifier (an Android resource id): by the id alone the search stops at the
    // first row it scrolls to. Anywhere else the id is the one element's, whose label may have changed (a counter).
    // A label only a person can read: an icon font's glyph selects the element but reads as a box (`visible`).
    const label = named?.label && visible(named.label) ? named.label : undefined
    if (named?.identifier) {
      // By the id every row's switch has, the search would stop at the first.
      if (!named.label && !named.input && ROW_SWITCH_ID.test(named.identifier)) continue
      // A shared resource id with a label nobody can read: by the id alone the search would stop at the first row, so
      // not named at all, and the tap stays a point (adversarial review).
      if (RESOURCE_ID.test(named.identifier) && named.label && !label && !named.input) return null
      return label && !named.input && RESOURCE_ID.test(named.identifier)
        ? { id: named.identifier, label, exact: true } : { id: named.identifier }
    }
    // A button's label is usually its text's too, in the tree as a `button` and a `text` of one name (SwiftUI, measured
    // on Food Truck's order rows): by the label alone the search matched two and never settled, scrolling the list to
    // its end and back (the user's session ff5d3d3c). The trait says which one was touched.
    if (named && label && !named.input) return { label, exact: true, ...(named.traits & 1 ? { role: 'button' } : {}) }
  }
  return null
}

/** The way a swipe scrolls, as `scroll` says it, on the screen as the app draws it; `null` for one `scroll` could not
 *  make (off the middle, or as far across as along). `screenAspect` is that screen's, from the read the swipe began on.
 *  It says nothing of whether the swipe scrolled: that is the screen's to show (`toFlowSteps`). */
export function scrollDirectionOf(raw: RawStep, ctx: Pick<MatchContext, 'interfaceTurn' | 'frameTurn' | 'screenAspect'>): ScrollDirection | null {
  if (raw.kind !== 'swipe') return null
  return scrollDirection(toScreen(raw.from, raw.space, ctx), toScreen(raw.to, raw.space, ctx), ctx.screenAspect)
}

/**
 * The way a swipe goes, along the axis it moved further on in pixels (`aspect` is the screen's height ÷ width,
 * `UiTreeResponse.aspect`; a phone held upright when it is not known, as `listAxis` assumes), and only across the middle
 * of the screen, where `scroll` makes its own swipe. How far it leans is not judged here (#1218): whether it was a scroll
 * at all is `toFlowSteps`' to say, from what the screen did — content that travelled along one axis only (`progress`),
 * or the axis of the list it began in. A scroll view locks to its axis, so a scroll made with a leaning mouse moves its
 * content straight; a map dragged on a slant moves it on a slant, and stays a swipe. Judged by the finger's slant, as
 * it was until #1218 (2:1 in fractions of the screen), a vertical scroll on an upright phone had to be within ~13°.
 * The middle stays in fractions: `scroll` crosses the screen there in fractions too.
 */
function scrollDirection(from: Point, to: Point, aspect = 2): ScrollDirection | null {
  const dx = to[0] - from[0]
  // In widths, so both axes are in one unit.
  const dy = (to[1] - from[1]) * aspect
  if (Math.abs(dy) > Math.abs(dx)) {
    const x = (from[0] + to[0]) / 2
    if (Math.abs(x - 0.5) > 0.3) return null
    // The finger moving up brings what is further down onto the screen.
    return dy < 0 ? 'down' : 'up'
  }
  if (Math.abs(dx) > Math.abs(dy)) {
    const y = (from[1] + to[1]) / 2
    if (Math.abs(y - 0.5) > 0.2) return null
    return dx < 0 ? 'right' : 'left'
  }
  return null
}

/** A matched tap the app did not respond to when it was recorded, as Match's review offers it: `index` into the matched
 *  steps, `repeat` when iOS counted it a quick repeat of the tap before (`tapCount`). */
export interface NoResponseTap {
  index: number
  repeat: boolean
}

/** Steps that type into whatever is focused: a tap right before one may be what focused the field. */
const TYPES = new Set<RawStep['kind']>(['text', 'type', 'paste', 'keyboardKey', 'key'])

/** How soon after the tap before it, start to start, a touch counts as made while that tap's screen was still coming:
 *  doubled taps measured 166, 191 and 282 ms apart (2026-11-16), a deliberate next tap a second or more. */
export const MID_TRANSITION_MS = 400

/** How far a doubled tap's second touch may land from the first: a finger's tremble, twice a tap's own slop. Keys of a
 *  keypad the app names nothing on are as quick, and land a key apart. */
const SAME_SPOT = 2 * TAP_SLOP

/**
 * Whether `raw` is a tap made while the screen `previous` brought was still coming — a doubled tap's second touch, or a
 * touch that landed on a screen between two: the agent counted it a repeat (`tapCount` 2), or, at the same spot, the app named
 * nothing under it or did not report it at all. Only after a tap the app reported, so that neither is a device that reports none
 * (an older agent), where nothing says what either did. Its recorded picture is the screen from before `previous` acted, which
 * a replay that waits for that tap never sees: Match does not stop on it (part (d) of the Match repair plan).
 */
export function madeMidTransition(raw: RawStep, previous: RawStep | undefined): boolean {
  if (raw.kind !== 'tap' || previous?.kind !== 'tap' || !previous.touched) return false
  if (raw.at - previous.at >= MID_TRANSITION_MS) return false
  const t = raw.touched
  // iOS counts a repeat only at one spot; a touch it says nothing about must show it was one.
  if (t && (t.tapCount ?? 1) >= 2) return true
  const sameSpot = Math.hypot(raw.point[0] - previous.point[0], raw.point[1] - previous.point[1]) <= SAME_SPOT
  // A name on the button counts as one on the element does: `recordedSelector` finds a tap by either (CodeRabbit, #1176).
  return sameSpot && (!t || !(t.element?.identifier || t.element?.label || t.button?.identifier || t.button?.label))
}

/**
 * The matched taps the app did not respond to when they were recorded (record-time observation, P2c): a stray tap on a
 * title, a retry of a dead button, the second of a doubled tap. Only a verdict of "no" counts — `acted` absent is
 * unknown (a web view, React Native on iOS, an older agent, an Android tap whose frames could be someone else's) and
 * the tap stays as it is. A step the replay added has no
 * report, and a tap already skipped is out of the flow anyway. Two more are kept without asking, since leaving them out
 * would make Verify run something other than what Match did:
 * - one Match saw change the screen (`observed`): the record's "no" was wrong, or the replay tapped the element's centre
 *   where the person had tapped its padding;
 * - one right before typing: if it focused the field, the flow without it types into nothing.
 */
export function noResponseTaps(matched: readonly CapturedStep[]): NoResponseTap[] {
  const out: NoResponseTap[] = []
  matched.forEach((m, index) => {
    if (m.raw.kind !== 'tap' || m.step === null || m.raw.touched?.acted !== false) return
    if (m.observed && ((m.observed.appear?.length ?? 0) > 0 || (m.observed.gone?.length ?? 0) > 0)) return
    // A typed secret has no step until `toFlowSteps` names it (CodeRabbit, #1171): it still types into what the tap focused.
    const next = matched.slice(index + 1).find((s) => s.step !== null || s.secret !== undefined)
    if (next && TYPES.has(next.raw.kind)) return
    out.push({ index, repeat: (m.raw.touched.tapCount ?? 1) >= 2 })
  })
  return out
}

/**
 * The matched steps with those at `indices` left out (`no-response`). Before `toFlowSteps`, which reads a tap after a
 * swipe to turn the swipe into a scroll: a tap that is not in the flow cannot be what the swipe was for.
 */
export function leaveOut(matched: readonly CapturedStep[], indices: Iterable<number>): CapturedStep[] {
  const out = new Set(indices)
  return matched.map((m, i) => (out.has(i) ? { raw: m.raw, step: null, skipped: 'no-response' as const } : m))
}

export interface CapturedFlow {
  steps: CapturedStep[]
  /** The range did not begin with a launch, so `launchApp` goes first: a flow that does not launch its app starts on
   *  whatever screen the device happens to show. */
  launchAdded: boolean
  /** The values of the secrets the flow names, by name, for verifying it in the dialog. Never written to the file. */
  secrets: Record<string, string>
}

/**
 * Whether a swipe began inside a scroll container the tree names, and the screen after it still has one there: the view
 * a touch begins on takes the scroll, wherever the finger ends (a fling into the tab bar). The second half narrows a
 * screen wrapped whole in a scroll view, where a drag that opens another screen began "inside" one too; a new screen
 * with a list in the same place is not told apart.
 */
/** The smallest scroll container the tree names at a point: a carousel inside a vertical list is the carousel. */
function innermostList(tree: readonly UIElement[], point: Point): UIElement | undefined {
  const holds = (f: UIElement['frame']) => point[0] >= f.x && point[0] <= f.x + f.width && point[1] >= f.y && point[1] <= f.y + f.height
  let best: UIElement | undefined
  for (const e of tree) {
    if (e.role !== 'list' || !holds(e.frame)) continue
    if (!best || e.frame.width * e.frame.height < best.frame.width * best.frame.height) best = e
  }
  return best
}

/**
 * The way a list scrolls, which the tree does not say: the way its items are laid out — stacked (one column) is
 * vertical, side by side (one row) horizontal, by which holds more of them — sideways only clearly more: a button
 * floating over a list, off its column, does not make it a grid (#1218). A grid, or a list with one item, by its frame's shape in pixels: frames are
 * in parts of the tree's space, whose height ÷ width the agent sends with the tree (`aspect`, #1196) — about 2 on a phone
 * held upright, which is assumed when it did not say, 0.45 on one turned, 1.44 on an iPad.
 */
function listAxis(tree: readonly UIElement[], list: UIElement, aspect = 2): 'x' | 'y' {
  const f = list.frame
  // Its items: what lies within it, not a container around it whose centre happens to fall inside.
  const within = (g: UIElement['frame']) => g.x >= f.x - 0.01 && g.y >= f.y - 0.01 && g.x + g.width <= f.x + f.width + 0.01
    && g.y + g.height <= f.y + f.height + 0.01
  // Trees are flat: a row's label and switch are its siblings, and counted as items they make every list a grid. Only
  // the outermost count, and nothing thinner than a fiftieth of the screen (a scroll bar at the list's edge).
  const inside = (a: UIElement['frame'], b: UIElement['frame']) => a !== b && a.x >= b.x - 0.001 && a.y >= b.y - 0.001
    && a.x + a.width <= b.x + b.width + 0.001 && a.y + a.height <= b.y + b.height + 0.001
  // Nothing around the list is one of its items: a window around a full-screen list lies within its frame too, and as
  // the outermost element it would hide every card. A frame cannot tell what is around the list from a cell the list's
  // size inside it, the order can: both agents flatten a parent before its children (Android's dump in document order,
  // iOS's debugDescription line by line), so what holds the list and comes before it is around it.
  const at = tree.indexOf(list)
  const candidates = tree.filter((e, i) => e !== list && e.role !== 'list' && !(i < at && inside(f, e.frame))
    && within(e.frame) && e.frame.width >= 0.02 && e.frame.height >= 0.02)
  // Two in one frame hold each other, and dropping both lost every row of an iOS list, which carries each as its cell and
  // the button inside it (#1218): the first of them stays.
  const centres = candidates.filter((e, i) => !candidates.some((o, j) => o !== e && inside(e.frame, o.frame)
    && (j < i || !inside(o.frame, e.frame))))
    .map((e) => [e.frame.x + e.frame.width / 2, e.frame.y + e.frame.height / 2] as const)
  if (centres.length >= 2) {
    // The most centres in one column, and in one row. A vertical list often holds a row side by side (chips over cards,
    // carousels three cards wide), a sideways one hardly ever a stack: sideways only on twice the column, else the frame
    // (review of #1218).
    const most = (k: 0 | 1) => Math.max(...centres.map((c) => centres.filter((o) => Math.abs(o[k] - c[k]) < 0.01).length))
    const column = most(0)
    const row = most(1)
    if (column > row) return 'y'
    if (row >= 2 * column) return 'x'
  }
  return f.height * aspect >= f.width ? 'y' : 'x'
}

function insideList(before: readonly UIElement[], after: readonly UIElement[] | undefined, from: Point): boolean {
  const holds = (f: UIElement['frame'], p: Point) => p[0] >= f.x && p[0] <= f.x + f.width && p[1] >= f.y && p[1] <= f.y + f.height
  const same = (a: UIElement['frame'], b: UIElement['frame']) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01
    && Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01
  return before.some((e) => e.role === 'list' && holds(e.frame, from) && !!after?.some((n) => n.role === 'list' && same(n.frame, e.frame)))
}

/**
 * The matched steps of a range as the flow's steps, with two decisions that need a neighbour:
 *
 * - **A swipe that scrolled a tapped element into view becomes `scroll { until }`** — what the swipe was for, since its
 *   distance does not replay (a fling's length depends on its release). Only when the element was not wholly in view on
 *   the screen the swipe started from (absent, or there but in `notInView`: an iOS tree carries the rows under a tab
 *   bar, #1125), and the swipe could be the engine's own (across the middle): a pager swiped to a page whose
 *   button every page has must stay a swipe and a tap.
 * - **A tap seen to turn a switch is written as `turnOn` / `turnOff`** (`CapturedStep.turn`).
 * - **A flow begins with a launch**: one is added when the range has none (`launchAdded`).
 * - **Each secret gets a name**: `PASSWORD` for a field that says it hides its text, `SECRET` for one that could not
 *   say, numbered from the second.
 */
export function toFlowSteps(matched: readonly CapturedStep[]): CapturedFlow {
  const steps = matched.map((m) => ({ ...m }))
  for (let i = 0; i + 1 < steps.length; i++) {
    const swipe = steps[i]!
    const next = steps.slice(i + 1).find((s) => s.step !== null)
    const touch = next?.turn ?? next?.step
    if (swipe.step?.type !== 'swipe' || !next || !touch || !swipe.tree) continue
    if (touch.type !== 'tapOn' && touch.type !== 'turnOn' && touch.type !== 'turnOff') continue
    const direction = scrollDirection(swipe.step.from, swipe.step.to, swipe.screenAspect)
    const hidden = new Set(swipe.notInView ?? [])
    // What the scroll searches by, exact where that finds the tap's element (`exactUntil`); in view by the same test, or
    // Row 20 on the swipe's screen would count "Row 2" as already there.
    const until = next.tree ? exactUntil(touch.selector, next.tree) : touch.selector
    const inView = matchSelector(swipe.tree, until).some((e) => !hidden.has(swipe.tree!.indexOf(e)))
    if (!direction || inView) continue
    // A turn's name can be one only a turn resolves (a switch by its row's title and a role): no scroll would stop at it.
    if (next.turn && next.tree && matchSelector(next.tree, until).length === 0) continue
    // Only a swipe that scrolled. A drag-and-drop that completed a puzzle brought a Retry on a new screen, and as a
    // scroll its piece was never dragged and Verify searched the puzzle for Retry (iOS, wdio demo app). Scrolled is what
    // was on screen before it travelling with the finger by the tap after it, or — a fling past a whole screen leaves
    // nothing in common — the swipe begun inside a scroll container (`list`: a table, collection or scroll view on iOS,
    // a RecyclerView or ScrollView on Android; the puzzle has none). A Compose list is not a `list` in the tree, so a
    // fling past a whole screen of one stays a swipe, replayed as it was made.
    const axis = direction === 'up' || direction === 'down' ? 'y' : 'x'
    const sign = Math.sign(axis === 'y' ? swipe.step.to[1] - swipe.step.from[1] : swipe.step.to[0] - swipe.step.from[0])
    // Across the list it began in (sideways in a vertical list) is a row's own gesture — revealing its Delete — which the
    // engine's swipe across the middle of the screen would make on another row, or none: it stays a swipe.
    const list = innermostList(swipe.tree, swipe.step.from)
    if (list && listAxis(swipe.tree, list, swipe.screenAspect) !== axis) continue
    // Content that went on a slant was panned both ways (a sheet scrolling both ways, a drag on a screen that is one
    // scroll view): `scroll` searches along one axis and would not reach what came in from the side (review of #1218).
    if (next.tree && movedOnSlant(swipe.tree, next.tree)) continue
    const moved = !!next.tree && progress(swipe.tree, next.tree, axis, sign, []) === 'moved'
    if (!moved && !insideList(swipe.tree, next.tree, swipe.step.from)) continue
    // A trace Match left on the swipe goes with it (#1178): the scroll is the same gesture, still not compared.
    steps[i] = { raw: swipe.raw, step: { type: 'scroll', direction, until }, auto: true, unnamed: swipe.step,
      ...(swipe.notCompared ? { notCompared: true as const } : {}) }
  }

  // A tap seen to turn a switch, as that: after the scrolls, whose steps are looked for by index above.
  for (const [i, { turn, ...s }] of steps.entries()) if (turn && s.step) steps[i] = { ...s, step: turn, unnamed: s.unnamed ?? s.step }

  const secrets: Record<string, string> = {}
  const used = new Map<string, number>()
  for (const [i, s] of steps.entries()) {
    if (!s.secret) continue
    const base = s.secret.known ? 'PASSWORD' : 'SECRET'
    const n = (used.get(base) ?? 0) + 1
    used.set(base, n)
    const name = n === 1 ? base : `${base}_${n}`
    secrets[name] = s.secret.value
    // A field's whole value replaces what it holds, as a written one does; typed after it, it would double up (#1135).
    steps[i] = { ...s, step: s.raw.kind === 'text' && s.raw.replace ? { type: 'inputSecret', name, replace: true } : { type: 'inputSecret', name } }
  }
  return { steps, secrets, launchAdded: !startsWithLaunch(steps) }
}

/** Whether the flow's own launch is what starts it. A clear-state may come before it, and a network switch (an app
 *  started offline); anything else means the flow already started without one. */
export function startsWithLaunch(steps: readonly CapturedStep[]): boolean {
  return steps.flatMap((s) => (s.step ? [s.step] : [])).find((s) => s.type !== 'clearState' && s.type !== 'setNetwork')?.type === 'launchApp'
}

/** How soon after an action a network switch counts as made to cut short what the action began. */
export const CUT_SHORT_MS = 3_000
/** What can begin a request. Not a launch, which is waited out before anything after it, nor typing, whose field is read
 *  after it to tell a password. */
const BEGINS_A_REQUEST = new Set<RawStep['kind']>(['tap', 'longPress', 'swipe', 'holdDrag', 'pinch', 'key', 'imeAction', 'button'])

/**
 * Whether `next` is the person going offline right after `action` (not a switch `segment` put in for a device that
 * switched by itself, nor going back online, which cuts nothing): an upload begun and cut off. A host sends it at the
 * recorded pace, reading nothing in between, since waiting for the screen to settle takes a second or more and a short
 * upload is over by then. The other way to read three seconds — a page opened, then gone offline to use it — cannot be
 * told apart, and its flow fails at the next step in Verify, where the person can say what to wait for.
 */
export function cutsShort(action: RawStep | undefined, next: RawStep): boolean {
  return action !== undefined && next.kind === 'network' && next.offline && next.messages.length > 0 && BEGINS_A_REQUEST.has(action.kind) && next.at - action.endAt <= CUT_SHORT_MS
}

/** The steps a network switch right after them cuts short, for Verify not to watch (`EngineOptions.notObserved`). A
 *  check the person put between the two is theirs to wait for. */
export function cutShort(steps: readonly CapturedStep[]): Set<Step> {
  const said = steps.filter((s) => s.step !== null)
  return new Set(said.flatMap((s, i) => (s.step!.type !== 'assertVisible' && said[i + 1]?.step?.type === 'setNetwork' && cutsShort(s.raw, said[i + 1]!.raw) ? [s.step!] : [])))
}

/**
 * The flow's steps, in order: a clear-state when the app is known, the added launch, then every step a flow can say. The
 * clear-state is what makes the file start where the replay did whichever way it is run — `run_flow` does not reset the
 * app, nor does `flow run --no-reset` — at the cost of pinning the flow to that bundle id (the flow's `appId`, so a
 * build with another one skips it rather than clearing the wrong app). Without a bundle id there is none to clear.
 */
export function flowSteps(captured: CapturedFlow, opts: { appId?: string } = {}): Step[] {
  const said = captured.steps.flatMap((s) => (s.step ? [s.step] : []))
  // A clear-state the range began with stays first, and the launch goes after it, never before. It stands in for the
  // added one only when it clears this app: one naming another app (a companion it also resets) is kept and this app is
  // still cleared, so the flow does not start on whatever data the app under test had.
  const first = said[0]
  const leads = first?.type === 'clearState'
  const clearsThis = leads && (first.appId === undefined || first.appId === opts.appId)
  const added: Step[] = opts.appId !== undefined && !clearsThis ? [{ type: 'clearState' }] : []
  const lead = leads ? [first, ...added] : added
  const rest = leads ? said.slice(1) : said
  return [...lead, ...(captured.launchAdded ? [{ type: 'launchApp' } as Step] : []), ...rest]
}
