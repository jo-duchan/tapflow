import type { UIElement } from '@tapflowio/agent-core'
import { visible } from './unseen.js'

/**
 * What a touch was seen to do, and what a replay must see it do again (#1125). A tap that landed on the wrong element,
 * or on an overlay the tree does not show, passes every check that looks only at whether the touch was sent — so a flow
 * Flow Capture writes carries, on each touch, what changed on the screen when it was verified, and the engine looks for
 * that change after the touch.
 *
 * The rules are tester-army/e2e's end check (`endAnchors`/`goneAnchors`), fitted to a mobile tree:
 *
 * - **An anchor names an element by what it says, never where it is or what it was minted as**: its identifier when one
 *   is stable and its label when that is, else its role and label, and the switch or selection state a tap changes. The
 *   label rides beside the identifier because a tap's effect is often a label changing on an element that keeps its id
 *   (a status, a count) — measured on the sample app, an id-only key saw nothing. A frame is not in the key, so a device
 *   of another size still finds it.
 * - **Never from what was typed or what hides it**: no input, no secure element, no keyboard key, and no label holding a
 *   secret's value — the anchors are written into the flow file.
 * - **Never from text that changes by itself**: a clock time, a date, a number of four digits or more (an order number, a
 *   year, a price) or a relative time ("3분 전", "5 min ago") is not an anchor. A small number is: a count a tap set, or
 *   "Row 2", replays the same from a cleared app. Every label with a digit was the first rule, and it dropped the most
 *   common effect there is.
 * - **Appeared means newly there; gone means no element on the screen after matches**, so a label that moved to another
 *   node did not go.
 * - **Evidence, not presence**: a replay passes only when the screen before the touch did not already look like the
 *   effect — otherwise data left from an earlier run passes it.
 */
export interface EffectAnchor {
  id?: string
  text?: string
  role?: string
  checked?: boolean
  selected?: boolean
  /**
   * `appear` only, with `text` (#1148): the text matches with each number in it (digits with their separators, `1,000`) counting as any number, and the touch
   * is held to bringing up a label of that shape the screen before it did not show as often — "Cart 4" becoming
   * "Cart 5", or "3 new" appearing as "5 new". A number kept on a server differs between Match's look, Verify's and
   * every later run; matched exactly, such a check never reaches the file. Never written by capture itself.
   */
  ignoreNumbers?: true
}

export interface StepExpect {
  appear?: EffectAnchor[]
  gone?: EffectAnchor[]
}

/** How many of each a step keeps. Every one must hold on replay, so each is a way to fail on a smaller screen too. */
const MAX_ANCHORS = 4
/** Labels longer than this are prose that reflows, not a name. */
const MAX_TEXT = 80
/** The upper part of the screen: what a smaller device still shows of a list. */
const UPPER = 0.6
/** An identifier the app minted per run: a run of hex or a long token. */
const MINTED = /[0-9a-f]{8,}|[A-Za-z0-9_-]{41,}/i
/** Text that changes by itself between runs: a clock, a date, a long number, a time ago. */
const VOLATILE = [
  /\d{1,2}\s*:\s*\d{2}/,
  /\d{1,4}\s*[./\-년월]\s*\d{1,2}/,
  /\d(?:[\d,.\s]*\d){3,}/,
  /\d+\s*(?:초|분|시간|일|주|개월|달|년)\s*(?:전|후)/,
  /\d+\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mo|months?|y|yrs?|years?)\s+ago/i,
  // tester-army/e2e's: a duration or an age, and a generated key (letters and digits mixed, twelve or more).
  /\b\d+\s*(?:ms|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|weeks?|months?|years?)\b/i,
  /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{12,}\b/,
]
const volatile = (text: string): boolean => VOLATILE.some((re) => re.test(text))
/** iOS keyboard keys and the keyboard itself (Android's keyboard is another window and not in the app's tree). */
const KEYBOARD_ROLES = new Set(['Key', 'Keyboard'])
/** The clock, a date and a time ago of `VOLATILE` — not its long numbers, which are also the values a person checks
 *  (a total, an order number): what Flow Capture warns about when a person expects such text (1b-3c). */
export const tellsTime = (text: string): boolean => [0, 1, 3, 4].some((i) => VOLATILE[i]!.test(text))
/** An element nothing typed or hides: an input shows what was typed, a secure one hides it, a key is the keyboard. */
export const showsTyping = (e: UIElement): boolean => e.role === 'input' || e.secure === true || (e.rawRole !== undefined && KEYBOARD_ROLES.has(e.rawRole))
/**
 * The elements an iOS screen shows on or under its soft keyboard, which no touch in the app brought or took away: every
 * one wholly inside the keys' bounding box grown by a key's height. Only the letter keys say `Key`; shift,
 * return, emoji, dictation and the keyboard switch are `Button`, and the prediction bar and the keyboard's own views
 * (`inputView`, `SystemInputAssistantView`) are `Other` (iOS 26.5, #1095's 2nd and 3rd trials: they became a tap's
 * `appear` three times). The app's own elements the keyboard covers (a tab bar) go too: nobody can see them. Grown by a
 * key's height, not to the screen's edges, so a floating keyboard leaves the rest of the screen alone, and an app element
 * just above a docked keyboard ("Picture of the day" in the trial's tree) stays an anchor; one closer than that can be
 * missed, which is the safe direction. A keyboard with no `Key` at all is not found: the bar iOS may show alone while a
 * hardware keyboard is connected (the dashboard's keyboard toggle) is unmeasured, and would be found by
 * `SystemInputAssistantView`'s frame once a tree shows it. Android's keyboard is another window and
 * not in the app's tree, so there is nothing to find there.
 */
export function keyboardArea(tree: readonly UIElement[]): Set<UIElement> {
  const keys = tree.filter((e) => e.rawRole === 'Key' && e.frame.width > 0 && e.frame.height > 0)
  if (keys.length === 0) return new Set()
  const grow = Math.max(...keys.map((k) => k.frame.height))
  const reach = (edge: number) => (edge < grow ? 0 : edge)
  // Grown by a key's height, and to the screen's edge when that is closer than another key: a docked keyboard's last row
  // (emoji, dictation) sits below its keys, against the bottom.
  const left = reach(Math.min(...keys.map((k) => k.frame.x)) - grow)
  const top = reach(Math.min(...keys.map((k) => k.frame.y)) - grow)
  const right = 1 - reach(1 - (Math.max(...keys.map((k) => k.frame.x + k.frame.width)) + grow))
  const bottom = 1 - reach(1 - (Math.max(...keys.map((k) => k.frame.y + k.frame.height)) + grow))
  // A hair of slack for frames rounded to the screen's edge.
  const eps = 0.002
  return new Set(tree.filter((e) => e.frame.x >= left - eps && e.frame.y >= top - eps
    && e.frame.x + e.frame.width <= right + eps && e.frame.y + e.frame.height <= bottom + eps))
}
/** An identifier the app gave the element for good, not one it minted for this run. */
export const lastingId = (e: UIElement): string | undefined => (e.identifier && !MINTED.test(e.identifier) ? e.identifier : undefined)
/** e2e's count text: a tally the screen shows of its own data, which another run's data changes. */
const COUNT_TEXT = [/\b\d+\s*(?:to|-|–)\s*\d+\s+of\s+\d+\b/i, /\b\d+\s+(?:results?|items?|rows?|entries|records?|matches|total)\b/i]
/** A label with its numbers taken out: two labels of one shape that differ only in their numbers. */
export const shapeOf = (text: string): string => text.replace(/\d+/g, '#')
/**
 * One number as a check that ignores numbers sees it (#1148 B1): a run of digits with its group and decimal separators,
 * so `999` and `1,000` (or `1 000` with a no-break space, as some locales group) are one number each, and `5` and `4.5`
 * too. A plain space is not a separator: `1 of 3` is two numbers. Capture's drift check keeps `shapeOf`, which only
 * ever drops more anchors.
 */
const NUMBER = /\d+(?:[.,\u00a0\u202f]\d+)*/g
// A character no label holds stands for a number, so a label with a literal `#` ("Cart #") is not one with a number
// (CodeRabbit on #1462).
const looseShape = (text: string): string => text.replace(NUMBER, '\u0000')
/** `text` cut at its numbers, as a check that ignores numbers sees them: text and number alternate, text first. */
export const splitNumbers = (text: string): string[] => text.split(/(\d+(?:[.,\u00a0\u202f]\d+)*)/)
const hasDigit = (text: string): boolean => /\d/.test(text)

/**
 * Judged by shape, not by element: one row whose number moved bars every `Row #` label, which drops a real `Row 3`
 * effect sometimes — the safe direction, a missed anchor and never a false pass (review of #1125).
 *
 * Shapes whose numbers were seen to move with nothing done about it, so their text cannot be an anchor (#1125):
 * - between the settled read and the confirming one 1.5 s later — a live counter, a timer;
 * - between the screen before the touch and after it, for count text only (e2e's rule): `41 items` becoming `42 items`
 *   is the list's data. Any other label that changed only in a number is the touch's effect (`tapped:row.2`).
 */
function driftingShapes(
  before: readonly UIElement[], after: readonly UIElement[], confirm: readonly UIElement[], earlier?: readonly UIElement[],
): Set<string> {
  const drifting = new Set<string>()
  const moved = (from: readonly UIElement[], to: readonly UIElement[], only?: (label: string) => boolean) => {
    const labels = new Set(to.map((e) => e.label))
    const shapes = new Map<string, Set<string>>()
    for (const e of to) if (hasDigit(e.label)) shapes.set(shapeOf(e.label), (shapes.get(shapeOf(e.label)) ?? new Set()).add(e.label))
    for (const e of from) {
      if (!hasDigit(e.label) || labels.has(e.label) || (only && !only(e.label))) continue
      if (shapes.has(shapeOf(e.label))) drifting.add(shapeOf(e.label))
    }
  }
  moved(after, confirm)
  if (earlier) moved(earlier, after)
  moved(before, after, (label) => COUNT_TEXT.some((re) => re.test(label)))
  return drifting
}
/** `inner`'s frame lies within `outer`'s: a button inside the dialog it closes. */
const within = (inner: UIElement, outer: UIElement): boolean =>
  inner.frame.x >= outer.frame.x && inner.frame.y >= outer.frame.y
  && inner.frame.x + inner.frame.width <= outer.frame.x + outer.frame.width
  && inner.frame.y + inner.frame.height <= outer.frame.y + outer.frame.height

export function anchorMatches(e: UIElement, a: EffectAnchor): boolean {
  return (a.id === undefined || e.identifier === a.id)
    && (a.text === undefined || e.label === a.text)
    && (a.role === undefined || e.role === a.role)
    && (a.checked === undefined || (e.checked === true) === a.checked)
    && (a.selected === undefined || (e.selected === true) === a.selected)
}

export const isPresent = (tree: readonly UIElement[], a: EffectAnchor): boolean => tree.some((e) => anchorMatches(e, a))

/** `anchorMatches` with the text compared by shape: what an anchor that ignores numbers may be shown on. */
const shapeMatches = (e: UIElement, a: EffectAnchor): boolean =>
  anchorMatches(e, { ...a, text: undefined }) && (a.text === undefined || looseShape(e.label) === looseShape(a.text))

/**
 * Whether `now` shows an anchor that ignores numbers as this touch's doing: some label of its shape is on more of the
 * elements it may be shown on than before the touch. Counted, not collected: a row going from "Qty 1" to "Qty 2" beside
 * another "Qty 2" brings no label the screen lacked, yet one more element shows it (review of #1148 B1). A touch that
 * changed nothing leaves every count as it was. Never met without the screen before, which is the whole evidence.
 *
 * Kept out of `anchorMatches` on purpose: capture, the twin lookup and `effectPending` compare exactly, and a shape
 * there would let "Cart 4" before the touch pass for the "Cart 5" it brings.
 */
function shownAnew(a: EffectAnchor, now: readonly UIElement[], baseline: readonly UIElement[] | undefined): boolean {
  return baseline !== undefined && labelsAnew(a, now, baseline).length > 0
}

/** The labels of an anchor's shape, each with how many of the elements it may be shown on show it. */
function shapeLabels(a: EffectAnchor, tree: readonly UIElement[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const e of tree) if (shapeMatches(e, a)) counts.set(e.label, (counts.get(e.label) ?? 0) + 1)
  return counts
}

/** The labels of an anchor's shape that `now` shows on more elements than `baseline`. */
function labelsAnew(a: EffectAnchor, now: readonly UIElement[], baseline: readonly UIElement[]): string[] {
  const before = shapeLabels(a, baseline)
  return [...shapeLabels(a, now)].filter(([label, n]) => n > (before.get(label) ?? 0)).map(([label]) => label)
}

/** What a touch did to an anchor's text with its numbers ignored (#1460): for a check another look saw with another number. */
export interface ShapeLook {
  /** As it was given. */
  anchor: EffectAnchor
  /** The labels of its shape the touch brought. */
  labels: string[]
  /** Its number was seen to change with no touch to change it, or came too late to tell. */
  byItself: boolean
  /** A label of its shape was on the screen before the touch: the touch changed its number. */
  inPlace: boolean
  /** On how many different touches of the run (by what they touched) a number of its shape moved: one for a count its
   *  button sets, however often it is pressed, and most of them for a ticker. */
  movedOn: number
  /** By the whole run it is a ticker (`NumberMoves`). Its own field, as it says nothing sure of this touch. */
  ticks: boolean
}

/** The screens around one touch: before it, once settled, a moment later, and one more read when something came late.
 *  `previous` is the last screen seen after the touch before it. */
export interface TouchReads {
  before: readonly UIElement[]
  after: readonly UIElement[]
  confirm: readonly UIElement[]
  again?: readonly UIElement[] | undefined
  previous?: readonly UIElement[] | undefined
}

/** Whether an anchor's shape is new on the confirming read alone, as a number a server answers is: it takes one more read
 *  to tell it from one that changes by itself. */
export const cameLate = (a: EffectAnchor, { before, after, confirm }: TouchReads): boolean =>
  labelsAnew(a, after, before).length === 0 && labelsAnew(a, confirm, before).length > 0

/** Whether a number of the anchor's shape changed from one screen to the other: one label of it left and another came. */
const numberMoved = (a: EffectAnchor, from: readonly UIElement[] | undefined, to: readonly UIElement[] | undefined): boolean =>
  from !== undefined && to !== undefined && labelsAnew(a, to, from).length > 0 && labelsAnew(a, from, to).length > 0

/** A number that moved on this many different touches, and on over half of those it was on the screen for, is a ticker. */
const TICKER_TOUCHES = 3

/**
 * Tells a ticker by the whole run, where one touch cannot: one that ticks every few seconds moves while a touch is watched
 * and stands still between the reads that would give it away. Offered, it was asked about on every touch that did nothing
 * (measured, a 4 s ticker on Android 15). Counted by what was touched, so a count one button sets is not a ticker for
 * being pressed five times, and only where the screen shows one label of the shape before and after: a price on one screen
 * and another on the next moved nothing. A total that three buttons change can be taken for a ticker, so this decides
 * only what is offered (`ticks`), never what the touch is said to have done; a run of fewer touches can still offer one.
 * Keeps every look so far up to date.
 */
export class NumberMoves {
  private readonly looks: ShapeLook[] = []
  private readonly shapes: Map<string, { anchor: EffectAnchor; on: Set<string>; shown: Set<string> }>

  constructor(anchors: Iterable<EffectAnchor>) {
    this.shapes = new Map([...anchors].map((anchor) => [shapeKey(anchor), { anchor, on: new Set(), shown: new Set() }]))
  }

  touched(target: string, reads: TouchReads, looks: readonly ShapeLook[]): void {
    this.looks.push(...looks)
    for (const s of this.shapes.values()) {
      // From the touch before, so a tick between the two counts; a screen without the label has nothing to compare.
      const from = onlyLabel(s.anchor, reads.previous ?? reads.before)
      const to = onlyLabel(s.anchor, reads.again ?? reads.confirm)
      if (from === undefined || to === undefined) continue
      s.shown.add(target)
      if (from !== to) s.on.add(target)
    }
    for (const look of this.looks) {
      const s = this.shapes.get(shapeKey(look.anchor))
      if (!s) continue
      look.movedOn = s.on.size
      look.ticks = s.on.size >= TICKER_TOUCHES && s.on.size * 2 > s.shown.size
    }
  }
}

/** The label of the one element an anchor of this shape may be shown on; `undefined` for none, or for several. */
function onlyLabel(a: EffectAnchor, tree: readonly UIElement[]): string | undefined {
  const labels = [...shapeLabels(a, tree)]
  return labels.length === 1 && labels[0]![1] === 1 ? labels[0]![0] : undefined
}

/** What a touch at a point was on, for telling two touches of one button from touches of two: the smallest element there,
 *  as no two presses of a finger land on the same point. */
export function elementAt(tree: readonly UIElement[], [x, y]: readonly [number, number]): string | undefined {
  const [e] = tree.filter(({ frame: f }) => x >= f.x && y >= f.y && x <= f.x + f.width && y <= f.y + f.height)
    .sort((a, b) => a.frame.width * a.frame.height - b.frame.width * b.frame.height)
  return e && JSON.stringify([e.identifier, e.role, e.frame])
}

/**
 * Which of `anchors` the touch brought with any number, judged as a run judges one that ignores numbers (`shownAnew`), on
 * the last read. `byItself` looks at the elements the anchor may be shown on, by the shape that takes `1,000` for one
 * number, where `driftingShapes` would miss 999 going to 1,000. It also looks between the last touch and this one, which
 * is what a ticker slower than the reads around a touch gives itself away by; one that moves only while the touch is
 * watched cannot be told apart here (`movedOn` ranks it below what one touch changes). A step in between that changed the number counts too: an offer missed, never a wrong one.
 */
export function looksByShape(anchors: readonly EffectAnchor[], reads: TouchReads): ShapeLook[] {
  const { before, after, confirm, again, previous } = reads
  return anchors.flatMap((anchor): ShapeLook[] => {
    const labels = labelsAnew(anchor, again ?? confirm, before)
    if (labels.length === 0) return []
    const byItself = numberMoved(anchor, previous, before) || numberMoved(anchor, confirm, again)
      || labelsAnew(anchor, confirm, before).length === 0 // Only on the read made after it settled: nothing confirmed it.
      || (cameLate(anchor, reads) ? !again : numberMoved(anchor, after, confirm))
    return [{ anchor, labels, byItself, inPlace: shapeLabels(anchor, before).size > 0, movedOn: 0, ticks: false }]
  })
}

/** Whether two anchors are one check once numbers are ignored. */
export const sameButNumbers = (a: EffectAnchor, b: EffectAnchor): boolean => shapeKey(a) === shapeKey(b)

/** Whether `now` shows an `appear` anchor: as written, or anew by shape when it ignores numbers. */
const appears = (a: EffectAnchor, now: readonly UIElement[], baseline: readonly UIElement[] | undefined): boolean =>
  a.ignoreNumbers ? shownAnew(a, now, baseline) : isPresent(now, a)

/** How an anchor reads in a message: its text or id, and the state it is looked for in. */
export function describeAnchor(a: EffectAnchor): string {
  const name = a.text !== undefined ? `"${a.text}"` : `id=${a.id}`
  const states = [
    ...(a.ignoreNumbers ? ['any number'] : []),
    ...(a.checked === undefined ? [] : [a.checked ? 'on' : 'off']),
    ...(a.selected === undefined ? [] : [a.selected ? 'selected' : 'not selected']),
  ]
  return states.length > 0 ? `${name} (${states.join(', ')})` : name
}

/** Who an element is, as an anchor names it, or `null` when it may not be one. */
function identity(
  e: UIElement, hidden: readonly string[], drifting: ReadonlySet<string>, keyboard: ReadonlySet<UIElement>, withoutId = false,
): EffectAnchor | null {
  if (e.frame.width <= 0 || e.frame.height <= 0) return null
  if (keyboard.has(e)) return null
  const cx = e.frame.x + e.frame.width / 2
  const cy = e.frame.y + e.frame.height / 2
  if (cx < 0 || cx > 1 || cy < 0 || cy > 1) return null
  if (showsTyping(e)) return null
  if (hidden.some((h) => h.length > 0 && (e.label.includes(h) || (e.identifier ?? '').includes(h)))) return null
  // A bare number with no id to name it is a badge or a tally (e2e's rule); with one, the id says what it counts.
  const id = withoutId ? undefined : lastingId(e)
  const bareNumber = /^\d+$/.test(e.label) && !id
  // A label that shows nothing (an icon font's glyph, a box in any other font) is not a name a person can check: the
  // element is anchored by its identifier, or not at all, and one a person can read takes its place.
  const text = e.label.length > 0 && e.label.length <= MAX_TEXT && visible(e.label) && !volatile(e.label) && !bareNumber
    && !drifting.has(shapeOf(e.label))
    ? e.label : undefined
  if (id) return text !== undefined ? { id, text } : { id }
  return text !== undefined ? { text, role: e.role } : null
}

/**
 * Whether the identifier `e` carries is one `other` shows the same element without: the same role, label and frame (to a
 * thousandth), with no id there. SwiftUI gives a tab bar button its SF Symbol's name as an id about 2 s after the UI is
 * up (iOS 26.5, after launchApp has settled), and the first touch saw the whole tab bar appear; a replay slower to reach
 * that touch would find it already there. Such an element is anchored by its label and role alone, so an id that only
 * arrived or left is no change, while its state still is (a first tap on a tab selects it as the ids arrive). An id that
 * changed (`heart` → `heart.fill`) is a change. An element that gained an id in place on a new screen is not counted
 * either: the safe direction, since it only leaves an anchor out.
 */
function idInPlace(e: UIElement, other: readonly UIElement[]): boolean {
  const close = (a: number, b: number) => Math.abs(a - b) < 0.001
  return e.identifier !== undefined && e.identifier !== '' && other.some((o) => !o.identifier && o.role === e.role && o.label === e.label
    && close(o.frame.x, e.frame.x) && close(o.frame.y, e.frame.y) && close(o.frame.width, e.frame.width) && close(o.frame.height, e.frame.height))
}

/** The anchor for `e` on its side of the touch: who it is, and the states that differ from the same element across. */
function anchorOf(e: UIElement, who: EffectAnchor, other: readonly UIElement[]): EffectAnchor {
  const a: EffectAnchor = { ...who }
  const twin = other.filter((o) => anchorMatches(o, who))
  if (e.checked === true || twin.some((o) => o.checked === true)) a.checked = e.checked === true
  if (e.selected === true || twin.some((o) => o.selected === true)) a.selected = e.selected === true
  return a
}

interface Ranked { anchor: EffectAnchor; e: UIElement }

const rank = (list: Ranked[]): EffectAnchor[] => {
  const seen = new Set<string>()
  return list
    .filter(({ anchor }) => {
      const key = JSON.stringify(anchor)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((p, q) => {
      const byId = Number(q.anchor.id !== undefined) - Number(p.anchor.id !== undefined)
      if (byId !== 0) return byId
      const upper = (r: Ranked) => Number(r.e.frame.y + r.e.frame.height / 2 < UPPER)
      const byUpper = upper(q) - upper(p)
      if (byUpper !== 0) return byUpper
      return p.e.frame.width * p.e.frame.height - q.e.frame.width * q.e.frame.height
    })
    .slice(0, MAX_ANCHORS)
    .map((r) => r.anchor)
}

/**
 * What a touch was seen to do: the screen before it, the screen once it settled, and a read a moment later to confirm
 * (a spinner or a toast that was there at the first read is not an effect). `previous` is what earlier steps were seen
 * to bring, whose leaving is not by itself this one's doing; `touched` is the element the touch went to; `earlier` is a
 * settled read before `after`, when `after` is a later read taken as the settled one, so a number that moved between the
 * two is still seen to change by itself (#1498). `null` when nothing that may be an anchor changed.
 */
export function observeEffect(
  before: readonly UIElement[], after: readonly UIElement[], confirm: readonly UIElement[],
  opts: { hidden?: readonly string[]; previous?: StepExpect | null; touched?: UIElement; earlier?: readonly UIElement[] } = {},
): StepExpect | null {
  const hidden = opts.hidden ?? []
  const drifting = driftingShapes(before, after, confirm, opts.earlier)
  const previous = new Set((opts.previous?.appear ?? []).map((a) => JSON.stringify(a)))
  const fromBefore: Ranked[] = []
  const appear: Ranked[] = []
  const keyboardAfter = keyboardArea(after)
  for (const e of after) {
    const who = identity(e, hidden, drifting, keyboardAfter, idInPlace(e, before))
    if (!who) continue
    const anchor = anchorOf(e, who, before)
    if (!isPresent(before, anchor) && isPresent(confirm, anchor)) appear.push({ anchor, e })
  }
  const gone: Ranked[] = []
  const keyboardBefore = keyboardArea(before)
  for (const e of before) {
    const who = identity(e, hidden, drifting, keyboardBefore, idInPlace(e, after))
    if (!who) continue
    const anchor = anchorOf(e, who, after)
    if (isPresent(after, anchor) || isPresent(confirm, anchor)) continue
    ;(previous.has(JSON.stringify(anchor)) ? fromBefore : gone).push({ anchor, e })
  }
  // What an earlier touch brought and is gone now: this touch's doing only when it touched what went (Close on a dialog,
  // or anything inside it) and nothing else changed. A toast going on its own clock while an unrelated touch is watched
  // would otherwise become that touch's `gone`, which a replay then finds already gone (review of #1125). Left out
  // always, the sample app's Close saw nothing.
  const touched = opts.touched
  const closedByTouch = touched !== undefined && fromBefore.some(({ anchor, e }) => anchorMatches(touched, anchor) || within(touched, e))
  if (appear.length === 0 && gone.length === 0 && closedByTouch) gone.push(...fromBefore)
  const expect: StepExpect = {}
  const a = rank(appear)
  const g = rank(gone)
  if (a.length > 0) expect.appear = a
  if (g.length > 0) expect.gone = g
  return a.length > 0 || g.length > 0 ? expect : null
}

export type EffectVerdict =
  | { met: true }
  | { met: false; missing: EffectAnchor; kind: 'appear' | 'gone' }

/** Whether `now` shows the effect: every anchor that appears is there, and every one that goes is not. `baseline` is
 *  the screen before the touch, which an anchor that ignores numbers is judged against. */
export function judgeEffect(expect: StepExpect, now: readonly UIElement[], baseline?: readonly UIElement[]): EffectVerdict {
  const missing = expect.appear?.find((a) => !appears(a, now, baseline))
  if (missing) return { met: false, missing, kind: 'appear' }
  const still = expect.gone?.find((a) => isPresent(now, a))
  if (still) return { met: false, missing: still, kind: 'gone' }
  return { met: true }
}

/** Every anchor `now` does not show as the effect, by side: each still to appear, each still to go. A side with none is
 *  left out, so `{}` is an effect met. */
export function unmetAnchors(expect: StepExpect, now: readonly UIElement[], baseline?: readonly UIElement[]): StepExpect {
  const appear = (expect.appear ?? []).filter((a) => !appears(a, now, baseline))
  const gone = (expect.gone ?? []).filter((a) => isPresent(now, a))
  return { ...(appear.length > 0 ? { appear } : {}), ...(gone.length > 0 ? { gone } : {}) }
}

/** Whether the screen before a touch leaves anything for it to do: one anchor not yet there, or one still to go. One
 *  that ignores numbers always does: what it waits for is a label the screen before did not show, by definition. So a
 *  step holding one never fails as `already`, even when its exact anchors were all there before the touch; it fails as
 *  not-shown on the loose one instead (review of #1148 B1: telling the two apart would make a toast still showing from
 *  the step before read as `already`). */
export function effectPending(expect: StepExpect, baseline: readonly UIElement[]): boolean {
  return (expect.appear ?? []).some((a) => a.ignoreNumbers === true || !isPresent(baseline, a)) || (expect.gone ?? []).some((a) => isPresent(baseline, a))
}

/**
 * Watches a run of touches as one sequence: what each brought is remembered until it is seen gone, so a toast that
 * outlives a step or two is not by itself a later touch's effect. Verify's engine and Match's replay each keep one.
 */
export class EffectWatch {
  private brought: EffectAnchor[] = []
  /** The last screen a touch was watched on: what appeared between it and the next touch, a step that is not watched
   *  brought (a toast after `imeAction` — review of #1125), and its leaving is no touch's doing either. */
  private lastSeen: readonly UIElement[] | undefined

  /** The last screen a touch was watched on. */
  get lastScreen(): readonly UIElement[] | undefined { return this.lastSeen }

  observe(
    before: readonly UIElement[], after: readonly UIElement[], confirm: readonly UIElement[],
    opts: { hidden?: readonly string[]; touched?: UIElement; earlier?: readonly UIElement[] } = {},
  ): StepExpect | null {
    if (this.lastSeen) {
      const keys = new Set(this.brought.map((a) => JSON.stringify(a)))
      for (const a of observeEffect(this.lastSeen, before, before, { previous: { appear: this.brought } })?.appear ?? []) {
        if (!keys.has(JSON.stringify(a))) this.brought.push(a)
      }
    }
    this.lastSeen = confirm
    const seen = observeEffect(before, after, confirm, { ...opts, previous: { appear: this.brought } })
    if (seen) {
      const went = new Set((seen.gone ?? []).map((a) => JSON.stringify(a)))
      const kept = this.brought.filter((a) => !went.has(JSON.stringify(a)))
      const keys = new Set(kept.map((a) => JSON.stringify(a)))
      this.brought = [...kept, ...(seen.appear ?? []).filter((a) => !keys.has(JSON.stringify(a)))]
    }
    return seen
  }
}

/** An anchor as two looks compare it when numbers are ignored: its text by shape, and in one key order. */
const shapeKey = (a: EffectAnchor): string => JSON.stringify([a.id, a.text === undefined ? undefined : looseShape(a.text), a.role, a.checked, a.selected])

/**
 * What two looks at one touch agree it did: the anchors both saw, minutes apart (Match's replay and Verify's run). A
 * number that changes by itself slower than one look's confirming read usually differs between the two, which no
 * pattern can tell (research for #1125: e2e cannot either, and Diffy's noise filter is this, run twice). `null` when
 * they share nothing — a touch whose effect is not seen the same way twice is not one a run can hold it to.
 */
// Each side was cut to its top anchors before they meet, so one that both saw can be left out when either side ranked
// others above it (Match's read has no confirming read to drop a spinner): fewer anchors, never a false pass.
//
// An anchor of `b` that ignores numbers (Edit set it on Match's look, #1148 B1) agrees with one of `a` of the same shape,
// and is the one kept: Verify saw "Cart 6" where Match saw "Cart 5", and what the file must hold is the check with its
// key, not Verify's number without it.
export function agreedEffect(a: StepExpect | null, b: StepExpect | null): StepExpect | null {
  if (!a || !b) return null
  const both = (x: EffectAnchor[] = [], y: EffectAnchor[] = []) => {
    const keys = new Set(y.map((v) => JSON.stringify(v)))
    const loose = new Map(y.filter((v) => v.ignoreNumbers).map((v) => [shapeKey(v), v]))
    const out: EffectAnchor[] = []
    const seen = new Set<string>()
    for (const v of x) {
      const kept = keys.has(JSON.stringify(v)) ? v : loose.get(shapeKey(v))
      if (kept === undefined || seen.has(JSON.stringify(kept))) continue
      seen.add(JSON.stringify(kept))
      out.push(kept)
    }
    return out
  }
  const appear = both(a.appear, b.appear)
  const gone = both(a.gone, b.gone)
  const out: StepExpect = {}
  if (appear.length > 0) out.appear = appear
  if (gone.length > 0) out.gone = gone
  return appear.length > 0 || gone.length > 0 ? out : null
}
