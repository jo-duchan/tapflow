import {
  defaultRange, dropRetried, EffectWatch, focusTap, retryCandidates, matchStep, rangeStartKeyboard, rangeStartOrientation, rangeStartTurn, reachQuestions, reachTargetOf, recordedSelector,
  recordedTurns, replaced, sameScreenShape, turnsBetween, type Direction,
  reportedTap, toScreen, replayStep, runFlow, scrollDirectionOf, segment, tapSelector, exactUntil, SocketFlowDriver, statusBarRect,
  diffAreas, SCREEN_DIFF_THRESHOLD, withoutAreas, type ScreenCells,
  namedAsRecorded, switchAt, switchTurns, withTurn, type FragileReason, type TurnStep,
  cutsShort, cutShort, FlowNetwork, type NetworkPosition,
  toFlowSteps, waitForStableScreen, madeMidTransition, type CapturedStep, type Flow, type FlowResult, type KeyModifier, type MatchContext,
  type PinchFingers, type RawStep, type ScreenRect, type ScrollDirection, type Selector, type Step, type StepExpect, type StepRange,
} from '@tapflowio/flow-runner/browser'
import { chromeOrientation, type InterfaceTurn } from '@tapflowio/protocol/screen'
import type { AndroidChrome, ChromePayload, UIElement } from '@tapflowio/protocol'
import type { CaptureSnapshot } from '@tapflowio/protocol/capture'
import { copy } from './copy'
import { markOf, type StepMark } from './marks'
import type { StepMark as FlowStepMark } from './machine'
import type { DashboardSessionChannel, HeldResetReport } from './channel'
import type { CaptureTap } from './tap'
import { recordedAlike } from './screenCompare'
import type { Carried } from './remembered'

const base = (tap: CaptureTap) => `/api/v1/sessions/${tap.sessionId}/capture`
const SETTLE_TIMEOUT_MS = 15_000
/** What a flow's start is made of: a turn the range was held in goes after them (`matchRange`). */
const STARTS_A_FLOW = new Set<RawStep['kind']>(['clearState', 'install', 'launch'])
/** What says nothing of where the app is: a launch after only these starts it (the engine's `BEFORE_LAUNCH`). */
const BEFORE_THE_APP = new Set<RawStep['kind']>(['clearState', 'install', 'network', 'rotate', 'posture'])
/** Renewed at a third of the relay's 30 s lease, so one late timer does not lose it. */
const RENEW_EVERY_MS = 10_000
/** Neither may hang: the next dialog waits for this one's pause to end (`endReplay`). */
const PAUSE_REQUEST_MS = 10_000

export class CaptureGone extends Error {}

/** Dialogs closed under a replay and still putting the network back, by session. One opened meanwhile would take where the
 *  replay left the network for where the person had it, and be switched and unpaused under its own replay. */
const endings = new Map<string, Promise<void>>()

/** End a dialog's channel and pause, in that order. */
export function endReplay(sessionId: string, channel: Pick<DashboardSessionChannel, 'close'>, lease: Pick<PauseLease, 'stop'>): void {
  const putBack = channel.close()
  if (!putBack) { void lease.stop(); return }
  const ending: Promise<void> = Promise.all([putBack, endings.get(sessionId)]).then(() => lease.stop()).finally(() => {
    if (endings.get(sessionId) === ending) endings.delete(sessionId)
  })
  endings.set(sessionId, ending)
}

/** The person's steps so far, frozen for the dialog. `null` when nothing was captured on this device. */
/** The snapshot as the dialog reads it, with the taps found to be retried (P2c) by index into `stepsOf`'s steps. */
export type LoadedSnapshot = CaptureSnapshot & { retried?: number[] }

export async function loadSnapshot(
  tap: CaptureTap, alike: (a: string, b: string, masks: ScreenRect[]) => Promise<boolean> = recordedAlike,
): Promise<LoadedSnapshot | null> {
  await endings.get(tap.sessionId)
  // The pictures of the last steps go up after the steps themselves: wait for them, or the newest tiles are blank.
  await tap.flushThumbnails?.()
  const res = await fetch(`${base(tap)}/snapshot`, { method: 'POST', credentials: 'include' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Could not read the captured steps (${res.status})`)
  const snapshot = await res.json() as CaptureSnapshot
  return { ...snapshot, retried: await retriedTaps(tap, snapshot, alike) }
}

/**
 * The taps made again on the same element whose recorded screen did not change between the two (P2c): the first did
 * nothing, and replayed it would act where the recording's did not. Judged before Range, so the range and its strip
 * show them out. The clock in the status bar is not compared. No pictures, no verdict: the tap stays.
 */
async function retriedTaps(tap: CaptureTap, snapshot: CaptureSnapshot, alike: (a: string, b: string, masks: ScreenRect[]) => Promise<boolean>): Promise<number[]> {
  const steps = segment(snapshot.entries)
  const pictured = new Set(snapshot.thumbnails ?? [])
  const url = (s: RawStep) => (s.thumbnailKey && pictured.has(s.thumbnailKey) ? `${base(tap)}/snapshot/thumbnails/${encodeURIComponent(s.thumbnailKey)}` : null)
  const masks = [statusBarRect(tap.platform, 0)].filter((m): m is ScreenRect => m !== undefined)
  const out: number[] = []
  // The status bar is masked where it is on an upright screen: a turned one is not judged, and the tap stays.
  const chromes = snapshot.entries.filter((e) => e.kind === 'chrome')
  const upright = (at: number) => {
    const last = chromes.filter((e) => e.at <= at).at(-1)
    return last !== undefined && chromeOrientation((last as { chrome: unknown }).chrome as never) === 'portrait'
  }
  for (const [first, again] of retryCandidates(steps)) {
    if (!upright(steps[first]!.at) || !upright(steps[again]!.at)) continue
    const a = url(steps[first]!), b = url(steps[again]!)
    if (a && b && await alike(a, b, masks).catch(() => false)) out.push(first)
  }
  return out
}

export function stepsOf(snapshot: LoadedSnapshot): { steps: RawStep[]; range: StepRange } {
  const steps = dropRetried(segment(snapshot.entries), snapshot.retried ?? [])
  return { steps, range: defaultRange(steps) }
}

/** The keyboard language the range was recorded from, for the replay to start in (#1135). */
export function keyboardOf(snapshot: CaptureSnapshot, steps: readonly RawStep[], range: StepRange): string | undefined {
  const first = steps[range.start]
  return first ? rangeStartKeyboard(snapshot.entries, first.at) : undefined
}

/** Where the person had the device's network when the snapshot was taken, for every replay to leave it. */
export function networkOf(snapshot: CaptureSnapshot): NetworkPosition {
  const refused = new Set(snapshot.entries.flatMap((e) => (e.kind === 'ack' && !e.ok ? [e.requestId] : [])))
  // A switch not answered yet, or answered with a state the device could not confirm, is where the person wanted it.
  const last = snapshot.entries.findLast((e) => e.kind === 'network' || (e.kind === 'input' && e.msg.type === 'network:set' && !refused.has(e.msg.requestId)))
  const offline = last?.kind === 'network' ? last.offline : last?.kind === 'input' && last.msg.type === 'network:set' && last.msg.payload.offline
  return offline ? 'offline' : 'online'
}

/** Whether the person typed on the on-screen keyboard in the range, for the dialog's advice to type on their own. */
export function typedOnScreenKeyboard(steps: readonly RawStep[], range: StepRange): boolean {
  return steps.slice(range.start, range.end).some((s) => s.kind === 'keyboardKey' || ('keyboard' in s && s.keyboard === 'unknown'))
}

/**
 * Put the device's keyboard in the replay's starting language, now or once it can be (#1135). iOS sets it at once, and
 * takes it at the app's next launch, which the replay does after this. Android can switch only a keyboard that is up,
 * so it is set before the first step that types — the field tapped before it brought the keyboard up.
 */
class KeyboardAlignment {
  private pending = true

  constructor(private readonly channel: DashboardSessionChannel, private readonly sessionId: string, private readonly keyboard: string | undefined) {}

  /** Asks again only while the answer was that the keyboard is down; any other answer is final. */
  async align(): Promise<void> {
    if (!this.pending) return
    this.pending = (await this.channel.setKeyboard(this.sessionId, this.keyboard)) === 'keyboard-hidden'
  }
}

/** The steps a keyboard's language changes: what types, and the keys on it. */
const TYPES_ON_KEYBOARD = new Set<RawStep['kind']>(['text', 'type', 'paste', 'key', 'keyboardKey', 'imeAction'])

/**
 * The relay's pause on recording, held while the dialog replays or verifies: what reaches the device then is not the
 * person, and recorded it would be mixed into their capture. A 30 s lease the relay drops on its own, so a tab that
 * dies does not leave the person unrecorded. Renewed on a timer and before every step; `ensure` refuses to go on once
 * it may have lapsed, because a hidden tab's timers can run a minute late.
 */
export class PauseLease {
  private timer: ReturnType<typeof setInterval> | null = null
  private lastOk = 0
  private ttlMs = 30_000
  private held = false
  /** Stopped for good: the dialog ended. Nothing renews after it, so a late timer cannot pause recording again. */
  private stopped = false
  private readonly inflight = new Set<Promise<boolean>>()

  constructor(private readonly tap: CaptureTap) {}

  private renew(): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false)
    const p = this.put().finally(() => this.inflight.delete(p))
    this.inflight.add(p)
    return p
  }

  private async put(): Promise<boolean> {
    const res = await fetch(`${base(this.tap)}/pause`, { method: 'PUT', credentials: 'include', signal: AbortSignal.timeout(PAUSE_REQUEST_MS) }).catch(() => null)
    if (!res?.ok) return false
    const body = await res.json().catch(() => ({})) as { ttlMs?: number }
    if (typeof body.ttlMs === 'number') this.ttlMs = body.ttlMs
    this.lastOk = Date.now()
    return true
  }

  async start(): Promise<void> {
    if (this.stopped) throw new CaptureGone(copy.errors.captureEnded)
    this.held = true
    const ok = await this.renew()
    // Stopped while the first renewal was out: no timer, or it would pause recording for a dialog that is gone.
    if (!ok || this.stopped) throw new CaptureGone(copy.errors.captureEnded)
    this.timer ??= setInterval(() => { void this.renew() }, RENEW_EVERY_MS)
  }

  /** Before each step: renewed now, and refused if the last renewal is older than the lease. */
  async ensure(): Promise<void> {
    const ok = await this.renew()
    if (this.stopped) throw new CaptureGone(copy.errors.captureEnded)
    if (!ok && Date.now() - this.lastOk > this.ttlMs) throw new CaptureGone(copy.errors.pauseLost)
  }

  /** Renewed without waiting, for a run that has no step to wait in (verification's start marks). */
  touch(): void { void this.renew() }

  /**
   * For good. Gives the pause back only if this lease asked for it (another tab of the same person may hold it), and
   * only after every renewal already sent has landed, so none of them pauses recording again after the release.
   */
  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await Promise.all(this.inflight)
    if (!this.held) return
    this.held = false
    await fetch(`${base(this.tap)}/pause`, { method: 'DELETE', credentials: 'include', signal: AbortSignal.timeout(PAUSE_REQUEST_MS) }).catch(() => {})
  }
}

/** The chrome the channel holds now: it follows the relay, unlike the viewer's snapshot. */
async function chromeNow(channel: DashboardSessionChannel, tap: CaptureTap): Promise<ChromePayload | null> {
  return channel.chrome(tap.sessionId, 1)
}

/** How long Match waits for the chrome to show a replayed rotate: Android re-sends it once the display settles, which
 *  takes 0.6–3.6 s after the turn (`AndroidAgent`, `input:rotate`) — twice that when a turn queues behind the last one's
 *  pass, as two rotates in a row do (review). */
export const ROTATE_SETTLE_MS = 8_000
const ROTATE_POLL_MS = 200
/** How long Match waits, after the device turned, for the app to draw itself turned before it touches it (#1428). */
export const APP_TURN_WAIT_MS = 2_000

/** The time a wait is counted on, given so a test can run an 8 s wait without spending it (AGENTS.md "Test Hygiene"). */
export interface Clock {
  now: () => number
  sleep: (ms: number) => Promise<void>
}
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }

/** The turn a chrome says the device is held at — iOS's `streamRotation`, Android's `bodyRotation` — by value, since a
 *  turn from one landscape to the other changes no orientation's name. */
function heldTurn(chrome: ChromePayload | null): number | undefined {
  if (!chrome) return undefined
  return 'framePng' in chrome ? chrome.streamRotation : (chrome as AndroidChrome).bodyRotation
}

/** What a recorded rotate asked for: a quarter turn, as both agents turn it — clockwise adds 90 (Android's
 *  `DeviceRotation`, iOS's `PhysicalOrientation.turned`) — or an older viewer's target orientation. */
type Turn = { direction: 'clockwise' | 'counterclockwise' } | { orientation: 'portrait' | 'landscape' }
function turnAskedFor(raw: RawStep): Turn | undefined {
  return raw.kind === 'rotate' && raw.to ? raw.to : undefined
}

/**
 * The chrome once it shows the turn a rotate made, or `null` if it never does in `ROTATE_SETTLE_MS`. A recorded rotate
 * is a quarter turn, not a target, so its orientation is read after it — and read at once, it was the one before it,
 * on every turn of an Android emulator. Waited for is the turn it should reach from `from`, not any other: a chrome the
 * reset sent late (standing the device up) differs from a stale `from` too, and taken it named the wrong orientation
 * (review). A target is waited for as itself, so a device already holding it is not waited on (CodeRabbit on #1221);
 * with nothing asked, any turn away from `from`; with no `from` (an agent that sends no turn), the chrome as it is.
 */
async function chromeAfterTurn(
  channel: DashboardSessionChannel, tap: CaptureTap, from: number | undefined, asked: Turn | undefined, signal: AbortSignal,
  clock: Clock,
): Promise<ChromePayload | null> {
  if (from === undefined) return chromeNow(channel, tap)
  const want = asked && 'direction' in asked ? (from + (asked.direction === 'clockwise' ? 90 : 270)) % 360 : undefined
  const target = asked && 'orientation' in asked ? asked.orientation : undefined
  const until = clock.now() + ROTATE_SETTLE_MS
  for (;;) {
    signal.throwIfAborted()
    const now = await chromeNow(channel, tap)
    const turn = heldTurn(now)
    // A target on a chrome that cannot say which way it is held (a multi-panel iOS device, #1116) is not waited for: the
    // step is named by its target whatever the chrome says (CodeRabbit on #1221).
    const shown = target !== undefined ? !!now && (chromeOrientation(now) === undefined || chromeOrientation(now) === target)
      : turn !== undefined && (want === undefined ? turn !== from : turn === want)
    if (shown) return now
    if (clock.now() >= until) return null
    await clock.sleep(ROTATE_POLL_MS)
  }
}

/**
 * Until the chrome shows the device upright, for up to `ROTATE_SETTLE_MS`. The reset stands it up and reports done
 * before Android's chrome says so (0.6–3.6 s), and every turn after it is read against that chrome: the start
 * orientation's `setOrientation`, which returns at once when the chrome already says the target, and a replayed
 * rotate, whose turn is counted from it (review). A chrome that cannot say which way it is held is not waited for.
 */
async function chromeUpright(channel: DashboardSessionChannel, sessionId: string, signal: AbortSignal | undefined, clock: Clock): Promise<void> {
  const until = clock.now() + ROTATE_SETTLE_MS
  for (;;) {
    signal?.throwIfAborted()
    const chrome = await channel.chrome(sessionId, 1)
    const o = chrome ? chromeOrientation(chrome) : undefined
    if (o === undefined || o === 'portrait' || clock.now() >= until) return
    await clock.sleep(ROTATE_POLL_MS)
  }
}

function frameTurnOf(chrome: ChromePayload | null): 0 | 90 | 180 | 270 | undefined {
  // Android body mode sends points in the frame's space; its `streamRotation` is the turn from that frame to the screen.
  if (!chrome || 'framePng' in chrome) return undefined
  return (chrome as AndroidChrome).streamRotation
}

/** How long Match waits before judging that a replayed tap did nothing (`tapDidNothing`). */
export const RETRY_LOOK_AGAIN_MS = 1_500

/**
 * How long a screen that does not look like the recording's is looked at again before Match stops on it, and how often.
 * The screen can still be on its way: a login's answer drawn after its spinner, a splash before the first screen (wdio
 * native-demo-app, iOS 26.5: the first frame looked at after a stop already matched, within ~1 s, at every such stop).
 * Polled: the viewer draws into a canvas and says nothing when a frame lands, and a screen that has settled sends none.
 * Matched against the recording rather than waited until still, which would stop on a splash that holds still.
 */
export const LOOK_AGAIN = { forMs: 3_000, everyMs: 150 }

/** The step as recorded, not as `replaced` carried it: Edit and its review find a step in the recording by identity
 *  (`reviewTaps`, put-back), and putting it back puts back what the person did. */
function asTheRecording(step: CapturedStep, recorded: RawStep): CapturedStep {
  return step.raw === recorded ? step : { ...step, raw: recorded }
}

const TYPING = new Set<RawStep['kind']>(['text', 'type', 'paste', 'key'])
/** Steps placed by a recorded point, which a turn can carry somewhere else. */
const TURNED_POINTS = new Set<RawStep['kind']>(['tap', 'longPress', 'swipe', 'holdDrag', 'pinch'])
/** Steps whose picture is the screen they left: what typing or a keyboard's action did is the point of looking, and the
 *  screen before it shows a field still empty. A tap keeps the screen before, which shows what it is about to touch. */
const SHOWN_AFTER = new Set<RawStep['kind']>([...TYPING, 'imeAction'])

export interface MatchHooks {
  /** The device's network could not be put back to where the person had it. */
  onNetworkLeft?: (why: string) => void
  /** What the rotate waits count on; the real clock when absent. */
  clock?: Clock
  /** `inserted`: a step the replay added (a tap on the field typed into), not one of the range's, so not counted. */
  onStep: (step: CapturedStep, screenshot?: string, inserted?: boolean) => void
  /** Where a step is about to touch, for drawing on the device as it does (the MCP watch view's marks). */
  onTouch?: (mark: StepMark) => void
  /** What the device reset did before the replay, or `null` when its agent could not reset it (`resetDevice`). */
  onReset?: (report: HeldResetReport | null) => void
  /** The screen a step is about to act on against the one it was recorded on (1b-3b), `masks` left out of both: what it
   *  measured when they differ, `null` when they look alike. Rejects when they cannot be compared: no reason to stop at
   *  the first look, and no match when looking again. */
  compare?: (step: RawStep, masks: ScreenRect[]) => Promise<ScreenDivergence | null>
  /** The screen a touch left, by its index into the matched steps (1b-3c): Edit's "after this tap". Not on the steps,
   *  which have gone to the dialog by then, and which Edit what matched takes as they are. */
  onAfter?: (index: number, after: AfterTouch) => void
  /** What a touch was seen to do, by its index into the matched steps, as soon as it is known. */
  onObserved?: (index: number, observed: StepExpect | null) => void
  /** What an earlier Continue anyway says about the step at `index` into the steps (`Remembered`): asked only once it
   *  differs, and applied only to whether Match stops there. `turn` places its touch in the picture. */
  carried?: (index: number, step: RawStep, masks: ScreenRect[], turn: InterfaceTurn | undefined) => Promise<Carried>
  /** They differ, at `index` into the steps: resolves when the person goes on, rejects when the run is stopped. */
  onDiverged?: (index: number, divergence: ScreenDivergence) => Promise<void>
  /**
   * Whether the tap `prev` did nothing on the replay where it did something when recorded (P2c): the replay's screen
   * before it (`shotBefore`) and now (`shotNow`) not a cell different, and the recording's before it and before `next`
   * different. Asked only when the step after it looks different; `true` replays the tap once more before stopping. An
   * app now and then lets a tap go by (a Food Truck menu item, sessions af948002 and ff5d3d3c), as it did the person's
   * once. A second press is made only where the first changed nothing on the screen a moment later
   * (`RETRY_LOOK_AGAIN_MS`) and nothing in the tree Match watched (`observed`): an effect neither shows — a request
   * whose answer the screen never draws — could still be made twice, the price of not stopping on a tap that slipped.
   */
  tapDidNothing?: (prev: RawStep, next: RawStep, shotBefore: Uint8Array, shotNow: Uint8Array, masks: ScreenRect[], signal: AbortSignal) => Promise<boolean>
  /** `LOOK_AGAIN`, shortened by tests. */
  lookAgain?: { forMs: number; everyMs: number }
  /** Indices into the steps the person put back after they were left out (#1170): replayed whatever the recording says
   *  the app did with them, since putting one back is asking for exactly that. */
  putBack?: ReadonlySet<number>
  signal: AbortSignal
}

/** The screen right after a touch: its tree (as the app draws it, turned by `interfaceTurn` from the picture) and its
 *  picture, an object URL. */
export interface AfterTouch {
  tree: UIElement[]
  interfaceTurn?: InterfaceTurn
  screenshot?: string
}

/** What the comparison measured, and the picture it measured: shown beside the recording's. */
export interface ScreenDivergence {
  diff: number
  /** The device's frame as it was compared, an object URL. */
  nowUrl: string
  masks: ScreenRect[]
  /** Where they differ (`diffAreas`), as fractions of the picture: drawn as boxes. */
  areas: ScreenRect[]
  /** Most of the screen differs (`MOSTLY_DIFFERENT`): said as one, not boxed place by place. Measured before any carried
   *  area is set aside, which would shrink what it is measured over. */
  mostly: boolean
  /** The grid it was measured on: judged again without carried areas. Not for the dialog's state. */
  cells: ScreenCells
  /** Areas an earlier Continue anyway set aside here: how many, and the step (into `steps`) first accepted from. */
  carried?: { count: number; from: number }
}

/** Steps that act on the screen in front of them: each is compared with its recording before it is replayed. A command
 *  (launch, URL, network), a turn and a button make their own screen — except Back, which goes wherever the screen it
 *  is pressed on leads; a key on the soft keyboard is never replayed. */
const COMPARED = new Set<RawStep['kind']>(['tap', 'longPress', 'swipe', 'holdDrag', 'pinch', 'imeAction', 'text', 'key', 'paste', 'type'])
export const compared = (raw: RawStep): boolean => !raw.dropped && (COMPARED.has(raw.kind) || (raw.kind === 'button' && raw.name === 'back'))

/**
 * A tap the app named when it was recorded (record-time observation), as Match replays it: on that element, through the
 * engine's own `tapOn` — and, when the screen does not show it, after `scroll { until }` the way the swipes before it
 * went. `target` is the element on the screen now, or `null` when it has to be scrolled to.
 */
/** `tap` is the one step that touches it, in the search, the record and a retry alike: a Toggle's carries `at`, and a
 *  copy rebuilt from the selector alone would tap the row's centre, which does nothing (#1525). */
/** `judged` when the tree it was named on held the reported element, so whether a control inside it takes the touch is
 *  known (`reportedTap`); a search for one it did not hold judges the tap again once the row is on (#1527). */
/** `moved`: found by an id rows can share and not where it was, so the screen is compared all the same.
 *  `titled`: searched for by its row's title, which other text can read as well: tapped only once its row is on. */
interface NamedTap { selector: Selector; tap: Step; unnamed: Step; target: UIElement | null; direction?: ScrollDirection; until: Selector; judged: boolean; moved?: true; titled?: true }

const pictureUrl = (shot: Uint8Array | null | undefined): string | undefined =>
  shot ? URL.createObjectURL(new Blob([shot as BlobPart], { type: 'image/jpeg' })) : undefined

/** The picture of the screen a step's elements are from: none, rather than another screen's, when it could not be taken. */
const pictureOf = (turned: Turned | undefined, shot: Uint8Array | null): Uint8Array | null => (turned?.shot === undefined ? shot : turned.shot)

/** A switch's tap as Match made it (`turnSwitch`): the screen it was pressed on, and the step it is when it was seen to
 *  turn. `shot` is there, `null` when it could not be taken, only when `before` is not the screen read before the tap. */
interface Turned { before: UIElement[]; touched: UIElement; shot?: Uint8Array | null; turn?: TurnStep; restored?: TurnStep; fragile?: FragileReason; byState?: boolean; restoredByState?: boolean }

const OPPOSITE: Record<ScrollDirection, ScrollDirection> = { up: 'down', down: 'up', left: 'right', right: 'left' }

/**
 * `undefined` when the tap is replayed at its point as before: no report named it, the app is drawn turned (the
 * tree's frames are not the touch's), the element cannot be named alone, or it is off the screen with no swipe before
 * it to say which way it lies.
 */
function namedTap(raw: RawStep, tree: UIElement[], previous: RawStep | undefined, turns: Pick<MatchContext, 'interfaceTurn' | 'frameTurn' | 'screenAspect'>): NamedTap | undefined {
  if (raw.kind !== 'tap' || raw.dropped || raw.outcome === 'refused' || turns.interfaceTurn) return undefined
  const direction = (previous ? scrollDirectionOf(previous, turns) : null) ?? undefined
  // An iOS tree keeps rows a list has scrolled past: one whose centre is off the screen is searched for, as one the
  // tree does not hold is — `tapOn` alone would only fail it as off screen.
  // A row around the control the touch went down on (a Toggle's switch) is tapped with `at`, as `matchStep` names it,
  // since the row's centre does nothing (E2E 12-21, iOS 26.5); placed where the touch lay in the row, so a fling that
  // left the list elsewhere does not put another row's switch under it (#1525). The point as `matchStep` reads it: an
  // Android report's is portrait.
  const at = toScreen(raw.point, raw.space, turns)
  const reported = reportedTap(tree, at, raw.touched)
  // The point form `matchStep` keeps on every named tap, for `withoutSecretNames` to fall back to when the name holds a
  // value typed as a secret (CodeRabbit on #1528).
  const unnamed: Step = { type: 'tapPoint', at }
  if (reported === 'point') return undefined
  // Off the screen with no `at`, the report's own name is searched for, as before #1525: `selectorFor` counts the whole
  // tree, rows scrolled past included, and an index over it would steer the search and be exported (review of #1525).
  if (reported && (onScreen(reported.element) || reported.inElement)) {
    const selector = tapSelector(tree, reported.element)
    if (!selector) return undefined
    const moved = reported.moved ? { moved: true as const } : {}
    const tap: Step = { type: 'tapOn', selector, ...(reported.inElement ? { inElement: reported.inElement } : {}) }
    // The search for it is by what the export's `scroll { until }` writes (`exactUntil`), so Match and Verify stop alike.
    const until = exactUntil(selector, tree)
    if (onScreen(reported.element)) return { selector, tap, unnamed, judged: true, target: reported.element, until, ...moved, ...(direction ? { direction } : {}) }
    return direction ? { selector, tap, unnamed, judged: true, target: null, until, direction, ...moved } : undefined
  }
  // A report's name is exact already where it is a label (`recordedSelector`).
  const selector = recordedSelector(raw.touched)
  return selector && direction ? { selector, tap: { type: 'tapOn', selector }, unnamed, judged: reported !== null, target: null, until: selector, direction, ...(raw.touched?.rowLabel ? { titled: true as const } : {}) } : undefined
}

const onScreen = (e: UIElement): boolean => {
  const x = e.frame.x + e.frame.width / 2
  const y = e.frame.y + e.frame.height / 2
  return x >= 0 && x <= 1 && y >= 0 && y <= 1
}

/** The touch a replay is about to send, to draw over the mirror: none for a step `replayStep` sends nothing for — one the
 *  device refused when it was recorded, one left out, or a soft-keyboard key, typed by its `text` step (CodeRabbit on
 *  #1216). */
function replayedMark(raw: RawStep): StepMark | null {
  if (raw.outcome === 'refused' || raw.dropped || raw.kind === 'keyboardKey') return null
  return markOf(raw, 'frame')
}

/** The step the replay sends before `slice[offset]`, past those left out (`dropped`). */
function previousSent(slice: RawStep[], offset: number): RawStep | undefined {
  for (let i = offset - 1; i >= 0; i--) if (!slice[i]!.dropped) return slice[i]
  return undefined
}

/** Whether `slice[offset]` is a swipe whose next sent step is a tap the app named: that tap is found by its element,
 *  so how far this swipe carried the list is not compared — a fling's length differs between any two runs. */
function swipeBeforeNamedTap(slice: RawStep[], offset: number, frameTurn?: 0 | 90 | 180 | 270, screenAspect?: number): boolean {
  // One `scroll` cannot make (off the middle, or as far across as along) leaves a tap whose element is not on the screen to its point
  // (`namedTap`), with no search to stand in for the picture.
  // On the screen, as `namedTap` reads it: an Android body mode swipe is in the frame's space (`frameTurnOf`).
  if (slice[offset]?.kind !== 'swipe' || scrollDirectionOf(slice[offset]!, {
    ...(frameTurn !== undefined ? { frameTurn } : {}), ...(screenAspect !== undefined ? { screenAspect } : {}),
  }) === null) return false
  for (let i = offset + 1; i < slice.length; i++) {
    const s = slice[i]!
    if (s.dropped) continue
    return s.kind === 'tap' && recordedSelector(s.touched) !== null
  }
  return false
}

/**
 * The start `tapflow flow run` gives a flow, on the device the session holds (#1139): the app as freshly installed, the
 * keychain, privacy grants, clipboard and simulated location reset, the network back online and the device upright.
 * An agent that cannot do it gets the app's data cleared, as before, and `null` says the rest was not.
 */
export async function resetDevice(
  channel: DashboardSessionChannel, sessionId: string, bundleId: string | null, signal?: AbortSignal, clock: Clock = realClock,
): Promise<HeldResetReport | null> {
  const report = await channel.runReset(sessionId, bundleId ? [bundleId] : [])
  if (report !== undefined) {
    if (report?.done.includes('orientation')) await chromeUpright(channel, sessionId, signal, clock)
    return report
  }
  if (bundleId) await channel.clearState(sessionId, bundleId)
  return null
}

/**
 * Replay `range` of `steps` on the device from a clean start and match each against the screen it was replayed on.
 * The start is the flow's own: the device reset as a run's is (`resetDevice`), turned the way it was held, the app
 * launched when the range does not begin with a launch. Each step waits for the screen to settle and is matched against that read.
 * An install in the range is not replayed (below).
 */
export function matchRange(
  tap: CaptureTap, channel: DashboardSessionChannel, lease: PauseLease,
  steps: RawStep[], range: StepRange, bundleId: string | null, hooks: MatchHooks, keyboard?: string, after: NetworkPosition = 'online',
): Promise<CapturedStep[]> {
  return leavingNetwork(tap, channel, after, hooks.clock ?? realClock, hooks.onNetworkLeft, (network) =>
    replayRange(tap, channel, lease, steps, range, bundleId, hooks, keyboard, network))
}

/** The last replay on each channel. One waits for the one before it, stopped or not: that one's last act is to put the
 *  network back, and sent into the next replay it would take the device offline there. */
const replays = new WeakMap<DashboardSessionChannel, Promise<unknown>>()

/**
 * A replay on the person's own device, with its network left as they had it (`after`) however the replay ends. The reset
 * every replay begins with brings the device online, so there is something to put back though no step switched it.
 */
async function leavingNetwork<T>(
  tap: CaptureTap, channel: DashboardSessionChannel, after: NetworkPosition, clock: Clock,
  onNetworkLeft: ((why: string) => void) | undefined, replay: (network: FlowNetwork) => Promise<T>,
): Promise<T> {
  const before = replays.get(channel)
  const run = (async () => {
    if (before) await before.catch(() => {})
    const network = new FlowNetwork(new SocketFlowDriver(channel, tap.sessionId, tap.buildId), clock, after)
    network.foundOnline()
    channel.networkAfter = after
    try {
      return await replay(network)
    } finally {
      const { notRestored } = await network.restore()
      channel.networkAfter = undefined
      if (notRestored) onNetworkLeft?.(notRestored)
    }
  })()
  replays.set(channel, run)
  return run
}

/** After the reset: an agent that could not bring the network back leaves the device as the person had it. */
async function startOnline(channel: DashboardSessionChannel, network: FlowNetwork, reset: HeldResetReport | null): Promise<void> {
  if (channel.networkAfter === 'offline' && !reset?.done.includes('network')) await network.set('online', true)
}

async function replayRange(
  tap: CaptureTap, channel: DashboardSessionChannel, lease: PauseLease,
  steps: RawStep[], range: StepRange, bundleId: string | null, hooks: MatchHooks, keyboard: string | undefined, network: FlowNetwork,
): Promise<CapturedStep[]> {
  const sessionId = tap.sessionId
  const slice = steps.slice(range.start, range.end)
  await lease.start()
  hooks.signal.throwIfAborted()
  // Apart from the report: `onReset?.(await …)` skips the reset itself when nobody listens.
  const clock = hooks.clock ?? realClock
  const reset = await resetDevice(channel, sessionId, bundleId, hooks.signal, clock)
  hooks.onReset?.(reset)
  await startOnline(channel, network, reset)
  hooks.signal.throwIfAborted()
  // Where the device is held, unknown: the reset stood it up and the chrome has yet to say so (`resetDevice` waited), or
  // a turn never showed in time (below). A turn counted from such a base can take an earlier turn's late chrome for its
  // own and name it wrongly, so while it is unknown a rotate is left out rather than measured (reviews).
  const afterReset = reset?.done.includes('orientation') ? heldTurn(await chromeNow(channel, tap)) : undefined
  let heldUnknown = afterReset !== undefined && afterReset !== 0
  let turnLeftOut = false
  const alignment = new KeyboardAlignment(channel, sessionId, keyboard)
  await alignment.align()
  const orientation = rangeStartOrientation(steps, range)
  // Held exactly as the range began, not only the same way (#1428): a recorded iOS point is in the portrait framebuffer,
  // and `toScreen` reads it at the turn the replay's tree says. Recorded with the notch to one side and replayed with it to
  // the other, every point was 180° across. A quarter turn at a time, each seen in the chrome, from where the reset left
  // it; where that is not known, or a turn is not seen, the way it was held as before.
  const appTurns = recordedTurns(steps)
  const startTurn = rangeStartTurn(steps, range)
  // An app that does not turn upside down stays in the landscape it came through, and only an app that is running does:
  // the last quarter to upside down waits until the app is up and turned to the person's landscape (design review).
  let lastQuarter: Direction | undefined
  const turnBy = async (quarters: readonly Direction[]): Promise<boolean> => {
    for (const direction of quarters) {
      const from = heldTurn(await chromeNow(channel, tap))
      await channel.replayInputs(sessionId, [{ at: 0, msg: { type: 'input:rotate', sessionId, payload: { direction } } }], hooks.signal)
      if (!(await chromeAfterTurn(channel, tap, from, { direction }, hooks.signal, clock))) { heldUnknown = true; return false }
    }
    return true
  }
  // The app's turn before the range's first turn, if it said one: past that turn it is another turn's (review).
  const firstTurn = steps.slice(range.start, range.end).findIndex((s) => s.kind === 'rotate' && s.outcome !== 'refused')
  const startAppTurn = appTurns.slice(range.start, firstTurn < 0 ? range.end : range.start + firstTurn).find((t) => t !== undefined)
  const heldNow = heldUnknown ? undefined : heldTurn(await chromeNow(channel, tap))
  let restored = false
  if (startTurn !== undefined && (heldNow === 0 || heldNow === 90 || heldNow === 180 || heldNow === 270)) {
    const quarters = turnsBetween(heldNow, startTurn, startAppTurn)
    if (startTurn === 180 && quarters.length === 2) lastQuarter = quarters.pop()
    restored = await turnBy(quarters)
    if (!restored) lastQuarter = undefined
  }
  if (!restored && orientation) await channel.setOrientation(sessionId, orientation, 10_000)
  // Turned since the last touch: the next one waits for the app to draw itself turned, as the person did (#1428).
  let turnedSince = restored
  // Not for a range that goes offline and then launches: the app would be up, and online, before it.
  let appUp = slice.find((s) => s.kind !== 'network')?.kind !== 'launch'
  if (appUp) await channel.launchApp(sessionId, tap.buildId)

  const read = (signal: AbortSignal) => channel.queryUITreeWithTurn(sessionId, signal)
  // Read again until the app's turn is `want`, or, not knowing it, until two reads agree, for up to `APP_TURN_WAIT_MS`.
  // A tree that says no turn (Android, a multi-panel iPhone) has nothing to wait for.
  const appTurned = async <T extends { interfaceTurn?: InterfaceTurn }>(first: T, want: InterfaceTurn | undefined): Promise<T> => {
    if (first.interfaceTurn === undefined) return first
    const until = clock.now() + APP_TURN_WAIT_MS
    let now = first
    let previous: InterfaceTurn | undefined
    while (want !== undefined ? now.interfaceTurn !== want : now.interfaceTurn !== previous) {
      if (clock.now() >= until) break
      previous = now.interfaceTurn
      await clock.sleep(ROTATE_POLL_MS)
      hooks.signal.throwIfAborted()
      const again = (await read(hooks.signal).catch(() => null)) as T | null
      // A read that failed agrees with nothing: two reads that came back must (CodeRabbit on #1433).
      if (!again) previous = undefined
      now = again ?? now
    }
    return now
  }
  // The last thing sent to the device, for a switch found in the state asked for: believed once the screen has had time to
  // change (`EngineOptions.lastAction`), and each step here is a run of its own.
  let sentAt: number | undefined
  const acted = () => { sentAt = clock.now() }
  if (appUp) acted()
  // The engine Verify runs, for the taps the app named: found and tapped as `flow run` would.
  const driver = new AligningDriver(channel, sessionId, tap.buildId, alignment, hooks.onTouch, hooks.signal)
  // Whether the element was tapped, and whether a search ran — taken as having moved the screen away from the read
  // before it, since the engine does not say whether it swiped: a search that found it in place costs that tap's
  // after-screen, never a wrong one.
  const attempt = async (steps: Step[]): Promise<boolean> => {
    const result = await runFlow({ name: 'match', steps }, driver, { platform: tap.platform })
    acted()
    hooks.signal.throwIfAborted()
    // A session that ended is the run's to report, not a tap to fall back from.
    if (result.status === 'failed' && result.failureKind === 'environment') throw new Error(result.failureMessage ?? 'The session ended.')
    return result.status === 'passed'
  }
  const runTurn = async (turn: TurnStep): Promise<{ did: 'already' | 'turned' | 'pressed' | 'not-pressed'; selector?: Selector; byState?: boolean }> => {
    const result = await runFlow({ name: 'match', steps: [turn] }, driver, {
      platform: tap.platform, clock, nameTouches: true, ...(sentAt !== undefined ? { lastAction: { at: sentAt } } : {}),
    })
    const ran = result.steps[0]
    const pressed = ran?.pressed === true
    if (pressed) acted()
    hooks.signal.throwIfAborted()
    if (result.status === 'passed') return { did: pressed ? 'turned' : 'already', ...(ran?.named ? { selector: ran.named, byState: ran.namedByState === true } : {}) }
    // Before the session's failure: the press was made, and the next read reports a session that ended.
    if (pressed) return { did: 'pressed' }
    if (result.failureKind === 'environment') throw new Error(result.failureMessage ?? 'The session ended.')
    return { did: 'not-pressed' }
  }
  /**
   * A tap that turned a switch when it was recorded (`switchTurns`), replayed as the `turnOn` / `turnOff` it was, to
   * `want`. `undefined` when nothing was pressed and the tap is still to be made. Otherwise it is not made after this,
   * whatever came of it: a second press undoes a slow first, or closes the dialog it opened, and one that could not be
   * reached once the switch was put back on (a question came up over it) would go to what covers it.
   *
   * Turned off only when a press was seen to do it. A list item already chosen reads as a switch that is on does
   * (Compose `selectable`), tapping it leaves it chosen, and a `turnOff` would find it off after a reset and pass. So a
   * switch that is off by now (a setting a server kept) is first put back on, as the person had it, and then pressed: a
   * switch goes off, a list item stays, and both are left as the recording left them; one whose only name went with the state is left on, marked. When it does not go off, the step
   * that put it back goes into the flow (`restored`), or its tap would start from the other state there.
   */
  let alreadyThere = false
  const turnSwitch = async (want: boolean, tree: UIElement[], at: [number, number], touched: Extract<RawStep, { kind: 'tap' }>['touched']): Promise<Turned | undefined> => {
    const on = switchAt(tree, at, touched)
    // Left to the ordinary tap from here on, one found where the recorded tap left it goes the other way: marked (`asTurned`).
    alreadyThere = on?.control.checked === want
    if (!on?.selector) return undefined
    let selector = on.selector
    let byState = false
    const step = (to: boolean): TurnStep => ({ type: to ? 'turnOn' : 'turnOff', selector })
    // Named again by what the press showed: a name that says the state is not there to find it by once it has turned.
    const press = async (to: boolean) => {
      const ran = await runTurn(step(to))
      if (ran.selector) { selector = ran.selector; byState = ran.byState === true }
      return ran.did
    }
    const seen = { before: tree, touched: on.control }
    if (want) {
      const did = await press(true)
      const named = did === 'already' ? namedAsRecorded(tree, on.control, touched) : null
      if (named) { selector = named.selector; byState = named.byState === true }
      return did === 'not-pressed' ? undefined : did === 'pressed' ? seen : { ...seen, turn: step(true), byState }
    }
    const did = on.control.checked ? await press(false) : 'already'
    if (did === 'not-pressed') return undefined
    if (did !== 'already') return did === 'turned' ? { ...seen, turn: step(false), byState } : seen
    const back = await press(true)
    const restored = step(true)
    const restoredByState = byState
    if (back === 'not-pressed') return undefined
    if (back === 'pressed') return { ...seen, fragile: 'switch-state' }
    const now = await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
    hooks.signal.throwIfAborted()
    const shot = await channel.screenshot(sessionId, hooks.signal).catch(() => null)
    hooks.signal.throwIfAborted()
    // The picture of the screen its elements are from: without those, both are the ones from before.
    const then = now ? { before: now.elements, touched: on.control, shot } : seen
    const put = back === 'turned' ? { restored, restoredByState } : {}
    // Its name went with the state, and nothing else finds it: left on, not looked for. Whatever stands in its place, or
    // reads as it might by now, can be another row's switch, which the press would turn off.
    if (byState) return { ...then, ...put, fragile: 'switch-state' }
    const off = await press(false)
    if (off === 'turned') return { ...then, turn: step(false), byState }
    return { ...then, ...put, ...(off === 'pressed' ? {} : { fragile: 'switch-state' as const }) }
  }
  /** `again` judges the tap once more on the screen a search brought the element onto (#1527): a row the tree did not
   *  hold, or held off the screen, cannot say before then whether its switch takes the touch, and is tapped with `at`
   *  when it does. Only a tap with `at` replaces the one the search began with, so an ordinary tap is what it was. */
  type Again = () => Promise<{ tap: Step; tree: UIElement[]; shot: Uint8Array | null } | undefined>
  const runNamed = async (
    named: NamedTap, tree: UIElement[], again: Again, turn?: (tree: UIElement[]) => Promise<Turned | undefined>,
  ): Promise<{ tapped: boolean; scrolled: boolean; tap: Step; tree?: UIElement[]; shot?: Uint8Array | null; turned?: Turned }> => {
    const tapIt = named.tap
    if (named.target && turn) {
      const turned = await turn(tree)
      if (turned) return { tapped: true, scrolled: false, tap: tapIt, turned }
    }
    if (named.target && await attempt([tapIt])) return { tapped: true, scrolled: false, tap: tapIt }
    // On the screen but not reached (a tab bar over the row): with a swipe before it to say which way, the search
    // brings it out from under what covers it rather than falling back to the point. An element the device never
    // reaches however the list moves would be searched to both ends of the list first; none is known, and Stop ends it.
    if (!named.direction) return { tapped: false, scrolled: false, tap: tapIt }
    // Back the other way only here: this replay sent the recorded swipe, and a fling longer than the recording's
    // carries the element past. The exported flow needs no such retry: where `toFlowSteps` turns the swipe into
    // `scroll { until }`, the scroll takes the swipe's place and starts where the swipe started, where the person's
    // direction is right; where it does not, the swipe and the tap are exported as they are. Verify runs that flow
    // before Export either way, so a wrong direction fails visibly there.
    for (const direction of [named.direction!, OPPOSITE[named.direction!]]) {
      // Judged already: the search and the tap in one run, as before #1527 — a settled read more per search costs 2–5 s on
      // an emulator (review of #1527).
      // A switch is looked at between them: what its tap does depends on the state it is found in.
      if (named.judged && !turn) {
        if (await attempt([{ type: 'scroll', direction, until: named.until }, tapIt])) return { tapped: true, scrolled: true, tap: tapIt }
        continue
      }
      if (!(await attempt([{ type: 'scroll', direction, until: named.until }]))) continue
      const judged = await again()
      // Stopped at a heading with the title's text: the row was not found, and a tap on that would pass and do nothing.
      if (!judged && named.titled) continue
      // A label two rows carry may come back with an index over the rows now on screen (review of #1527); no sample app
      // reaches it, and the index then names the row nearest where the touch was recorded.
      const tap = judged && 'inElement' in judged.tap ? judged.tap : tapIt
      const turned = judged && await turn?.(judged.tree)
      if (turned) return { tapped: true, scrolled: true, tap, tree: judged.tree, shot: judged.shot, turned }
      if (await attempt([tap])) return { tapped: true, scrolled: true, tap, ...(tap === tapIt ? {} : { tree: judged!.tree, shot: judged!.shot }) }
    }
    return { tapped: false, scrolled: true, tap: tapIt }
  }
  const matched: CapturedStep[] = []
  const wants = switchTurns(slice)
  /** Puts what a switch's tap came to on its step, after the step that put the switch back, when the flow needs it. */
  const asTurned = (step: CapturedStep, turned: Turned | undefined, shot: Uint8Array | null): CapturedStep => {
    const wrongWay = !turned && alreadyThere
    alreadyThere = false
    // Over a name it lacks: that the flow may leave the switch the other way is what the person has to know.
    if (!turned) return wrongWay && (!step.fragile || step.fragile === 'no-selector') ? { ...step, fragile: 'switch-state' } : step
    if (turned.restored) {
      // A recording of its own: Edit and the review find the tap's step by its `raw`. On the screen from before it, as
      // every step's tree and picture are.
      const { at, endAt, outcome, messages } = step.raw
      const back: CapturedStep = {
        raw: { at, endAt, outcome, messages, kind: 'tap', point: 'point' in step.raw ? step.raw.point : [0, 0] }, step: turned.restored,
        ...(step.tree ? { tree: step.tree } : {}), ...(turned.restoredByState ? { fragile: 'state-name' as const } : {}),
      }
      matched.push(back)
      hooks.onStep(back, pictureUrl(shot), true)
    }
    const on = { ...step, tree: turned.before }
    if (turned.turn) return withTurn(on, turned.turn, turned.byState)
    return turned.fragile && !on.fragile ? { ...on, fragile: turned.fragile } : on
  }
  // What each touch did, seen from the screen before it to the screen the next step is read on (#1125). Kept beside the
  // steps rather than on them, since those went to the dialog already; Export writes only what Verify sees too.
  const effects = new EffectWatch()
  const observed = new Map<CapturedStep, StepExpect | null>()
  let watching: { step: CapturedStep; index: number; before: UIElement[]; touched?: UIElement } | undefined
  // The watch closed last, kept so a tap pressed again can be watched again.
  let lastClosed: typeof watching
  // The screen the touch left, read before anything else happens on it: what Edit shows as "after this tap", where the
  // person picks what the touch should bring (1b-3c). The next step's own picture is not it — a typing step's is the
  // screen after the typing — so it is taken here, once, with the tree it is read with.
  const closeWatch = async (after: { elements: UIElement[]; interfaceTurn?: InterfaceTurn } | null | undefined) => {
    const closing = watching
    watching = undefined
    lastClosed = closing
    if (!closing || !after) return
    const seen = effects.observe(closing.before, after.elements, after.elements, closing.touched ? { touched: closing.touched } : {})
    observed.set(closing.step, seen)
    // Told now, not only with the steps the run returns: Edit what matched after a stop takes the steps as they came, and
    // its review must not offer a tap Match saw change the screen (review of P2c).
    hooks.onObserved?.(closing.index, seen)
    if (!hooks.onAfter) return
    const shot = await channel.screenshot(sessionId, hooks.signal).catch(() => null)
    hooks.onAfter(closing.index, {
      tree: after.elements,
      ...(after.interfaceTurn !== undefined ? { interfaceTurn: after.interfaceTurn } : {}),
      ...(shot ? { screenshot: URL.createObjectURL(new Blob([shot as BlobPart], { type: 'image/jpeg' })) } : {}),
    })
  }
  // The turn goes into the flow too: the reset, Verify and a run all start upright, so a range held sideways would
  // replay its first steps on a screen laid out the other way (design review of #1139). After the clear and launch the
  // range may open with, so the flow does not read as starting without a launch and get a second one.
  // Upside down is no orientation a flow can name: its run starts upright.
  // An app that does not turn upside down was drawn in the landscape it came through, and the run must start there too.
  let turnPending = startTurn !== undefined && restored
    ? startTurn === 90 || startTurn === 270 || (startTurn === 180 && (startAppTurn === 90 || startAppTurn === 270))
    : orientation === 'landscape'
  // The range began offline (the switch was before it), so the flow and the replay do too: ahead of the range's own launch,
  // since the app was started offline, or after the launch the flow adds.
  let offlinePending = steps[range.start]?.whileOffline === true
  const appStartsNext = (from: number) => slice.slice(from).find((s) => !BEFORE_THE_APP.has(s.kind))?.kind === 'launch'
  // The step after a turn the replay put in, or after an install it left out, begins on a screen the recording did not:
  // not compared.
  let unlike = false
  // The tap just replayed, with the screen it was replayed on: tapped once more when the next step looks different and
  // it did nothing (`tapDidNothing`). Once per tap.
  // `closed`: its watch, kept when a tap left unsent came between, whose own iteration closed nothing (CodeRabbit, #1176).
  let lastTap: { raw: RawStep; step: CapturedStep; named?: NamedTap; shot: Uint8Array; closed?: typeof watching } | undefined
  for (const [offset, asRecorded] of slice.entries()) {
    hooks.signal.throwIfAborted()
    let raw = asRecorded
    let skipCompare = unlike
    unlike = false
    if (offlinePending && raw.kind !== 'clearState' && raw.kind !== 'install') {
      offlinePending = false
      skipCompare = true
      // The range's own first switch says it.
      if (raw.kind !== 'network' || !raw.offline || raw.outcome === 'refused') {
        // As the flow's launch does before its next step: an app cut off while it starts is not the one the person had.
        if (appUp && !appStartsNext(offset)) await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
        hooks.signal.throwIfAborted()
        await network.set('offline', appStartsNext(offset))
        acted()
        const step = matchStep({ at: raw.at, endAt: raw.at, outcome: 'landed', messages: [], kind: 'network', offline: true }, { tree: [] })
        matched.push(step)
        hooks.onStep(step, undefined, true)
      }
    }
    // Nor before a switch ahead of the launch: the flow would read as starting without one, and start the app online first.
    if (turnPending && !STARTS_A_FLOW.has(raw.kind) && !(raw.kind === 'network' && appStartsNext(offset))) {
      turnPending = false
      skipCompare = true
      const turn: RawStep = { at: raw.at, endAt: raw.at, outcome: 'landed', messages: [], kind: 'rotate', to: { orientation: 'landscape' } }
      const step = matchStep(turn, { tree: [], postures: tap.postures().postures, platform: tap.platform })
      matched.push(step)
      hooks.onStep(step, undefined, true)
    }
    // Not sent again: the flow has no install (its run installs and resets), so a replay of one would uninstall the app
    // just launched and match every step after it on a home screen the flow never sees. Matched as it is, it is skipped.
    if (raw.kind === 'install') {
      const step = matchStep(raw, { tree: [], postures: tap.postures().postures, platform: tap.platform })
      matched.push(step)
      hooks.onStep(step)
      unlike = true
      continue
    }
    network.assertHeld()
    await lease.ensure()
    if (raw.kind === 'network') {
      const quick = cutsShort(previousSent(slice, offset), raw)
      if (quick && watching) {
        // What the touch brought is not read: the read would wait for it, and it is what the switch is there to cut.
        observed.set(watching.step, null)
        hooks.onObserved?.(watching.index, null)
        watching = undefined
        // An app about to be started is stopped, or left as it is: a read of it goes unanswered for its whole deadline.
      } else if (!quick && appUp && (watching || !appStartsNext(offset + 1))) {
        await closeWatch(await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS }))
      }
      // Pressed again after this, a tap that did nothing would be another tap: it is offline now.
      lastTap = undefined
      hooks.signal.throwIfAborted()
      const picture = appUp ? channel.screenshot(sessionId, hooks.signal).catch(() => null) : null
      if (raw.outcome !== 'refused') {
        const since = quick && sentAt !== undefined ? clock.now() - sentAt : undefined
        const wait = since === undefined ? 0 : raw.at - previousSent(slice, offset)!.endAt - since
        if (wait > 0) await clock.sleep(wait)
        hooks.signal.throwIfAborted()
        await network.set(raw.offline ? 'offline' : 'online', appStartsNext(offset + 1))
        acted()
      }
      const step = matchStep(raw, { tree: [] })
      matched.push(step)
      hooks.onStep(step, pictureUrl(await picture))
      continue
    }
    // A launch makes its own screen, so nothing on the one before it is acted on or compared: it is read only when a
    // touch is waiting for the screen it left. After the reset the app is not running, and that read went unanswered
    // until its 15 s deadline, every Match (measured, Sample SwiftUI on iOS 26.5).
    let before = raw.kind === 'launch' && !watching ? undefined : await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
    // The person touched once the app had turned, and so does the replay: a tree read as the device turned can still be the
    // app the old way, and is as still as the new one (a landscape is laid out alike at either side).
    const recordedTurn = appTurns[range.start + offset]
    if (turnedSince && (before || lastQuarter) && raw.kind !== 'launch') {
      turnedSince = false
      // Before the last quarter to upside down the device is a quarter short of it, and an app that follows it is there
      // too (CodeRabbit on #1433); one that does not turn upside down is in that landscape already, the person's.
      const short = lastQuarter && recordedTurn === 180 ? (lastQuarter === 'clockwise' ? 90 : 270) : recordedTurn
      if (before) before = await appTurned(before, short)
      // Sent with no tree too: it reads the chrome, and a recorded turn replayed before it would start from the wrong
      // turn (CodeRabbit on #1433).
      if (lastQuarter) {
        const quarter = lastQuarter
        lastQuarter = undefined
        if (await turnBy([quarter])) {
          const again = await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
          if (again) before = await appTurned(again, recordedTurn)
        }
      }
    }
    // Still turned another way than the person's (an app that does not follow the device): the step's points carried to
    // the same place in the app, so it touches and is matched on what the person touched. Every use below takes it.
    raw = replaced(raw, recordedTurn, before?.interfaceTurn)
    const turnedAwayIn = (turn: InterfaceTurn | undefined): boolean => recordedTurn !== undefined && turn !== undefined && !sameScreenShape(recordedTurn, turn)
    let turnedAway = turnedAwayIn(before?.interfaceTurn)
    // Every read of the screen after this one takes the point with it: the app may have turned since, and the point is
    // carried from the recording to the turn it now shows (CodeRabbit on #1433, three reads that each missed it).
    const readAgain = async (): Promise<void> => {
      before = (await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })) ?? before
      raw = replaced(asRecorded, recordedTurn, before?.interfaceTurn)
      turnedAway = turnedAwayIn(before?.interfaceTurn)
    }
    await closeWatch(before)
    const closedAtTop = lastClosed
    // Typing into a field the person focused before the range began: tapped first, and the tap goes into the flow.
    // The tree's frames are the app as drawn, which an iOS tap is not when the app is turned: then it is left as it was.
    const focusFirst = async (): Promise<RawStep | undefined> => {
      const tapIt = before && !before.interfaceTurn ? focusTap(raw, before.elements) : undefined
      if (!tapIt) return undefined
      const focusShot = await channel.screenshot(sessionId, hooks.signal).catch(() => null)
      const focusMark = replayedMark(tapIt)
      if (focusMark) hooks.onTouch?.(focusMark)
      await replayStep(channel, sessionId, tapIt, hooks.signal)
      acted()
      const tapped = matchStep(tapIt, { tree: before!.elements, postures: tap.postures().postures, platform: tap.platform })
      matched.push(tapped)
      hooks.onStep(tapped, focusShot ? URL.createObjectURL(new Blob([focusShot as BlobPart], { type: 'image/jpeg' })) : undefined, true)
      before = await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
      return tapIt
    }
    let focus = await focusFirst()
    // The swipe before a named tap says which way to scroll for it: an iOS point is in the app's turn, an Android body
    // mode one in the frame's (`frameTurnOf`), which went unread until Android reported touches (P4).
    // The chrome the channel holds, not the viewer's last render: a turn reported since is not drawn yet (CodeRabbit).
    const namedTurns = async (b: NonNullable<typeof before>) => {
      const previous = previousSent(slice, offset)
      // The tap's own point too, which `namedTap` places as `matchStep` does.
      const frameSpace = (previous?.kind === 'swipe' && previous.space === 'frame') || (raw.kind === 'tap' && raw.space === 'frame')
      const frameTurn = frameSpace ? frameTurnOf(await chromeNow(channel, tap)) : undefined
      // The tap's read stands for the swipe's screen: `previousSent` is the step just before, and a turn between them
      // would be that step, not a swipe (#1218).
      return { ...(b.interfaceTurn !== undefined ? { interfaceTurn: b.interfaceTurn } : {}), ...(frameTurn !== undefined ? { frameTurn } : {}),
        ...(b.aspect !== undefined ? { screenAspect: b.aspect } : {}) }
    }
    let named = before ? namedTap(raw, before.elements, previousSent(slice, offset), await namedTurns(before)) : undefined
    // After the focus tap and its settle: a typed step's picture was taken at its first key, with the field focused.
    // A tap the app named is judged by finding that element, not by the picture: the list under it may sit elsewhere.
    // A focus tap went in since: pressed again now, the tap would take the field's focus away.
    const prevTap = focus ? undefined : lastTap
    lastTap = undefined
    // The screen came to match only after it was looked at again: what was read of it before is of a screen since gone.
    let cameLate = false
    // The tap before it was pressed again, so the screen `named` was chosen on is gone (CodeRabbit on #1572).
    let pressedBefore = false
    // A tap made while the screen the tap before it brought was still coming (`madeMidTransition`), looking unlike its
    // recording: its picture is of the screen before that tap acted, which the replay never sees. Not a stop.
    let midTransition = false
    // Its screen was let go without comparing, at the person's word (#1178): Edit says so.
    let notCompared = false
    // The app did nothing with it when it was recorded: not sent, as nothing came of it then — sent now it would land
    // on the screen the tap before it brought. Matched all the same, so the review of taps the app ignored offers it
    // (`noResponseTaps`), left out by default.
    const actedWhenRecorded = 'touched' in raw ? raw.touched?.acted : undefined
    // Not before typing: the review never offers a tap right before typing (`noResponseTaps`), so one left unsent there
    // would stay in the flow for Verify to send where Match did not. Sent, and marked, like one nothing says about.
    const leftUnsent = async (): Promise<boolean> => {
      if (actedWhenRecorded !== false || hooks.putBack?.has(range.start + offset)) return false
      // Past a keyboard toggle, which has no step: the review looks past it too (`noResponseTaps`; CodeRabbit, #1176).
      const next = slice.slice(offset + 1).find((s) => !s.dropped && s.kind !== 'keyboardToggle')
      if (next && (TYPING.has(next.kind) || next.kind === 'keyboardKey')) return false
      const step = asTheRecording(matchStep(raw, { tree: before?.elements ?? [], postures: tap.postures().postures, platform: tap.platform }), asRecorded)
      matched.push(step)
      hooks.onStep(step)
      // The tap before it is still the one the next step may press again (`retriedTap`): nothing was sent between.
      lastTap = prevTap && { ...prevTap, closed: prevTap.closed ?? (closedAtTop?.step === prevTap.step ? closedAtTop : undefined) }
      return true
    }
    // Read again once a late screen has come. The touch before this step was watched to the screen read while it was
    // late (a spinner where an alert came): watched again to the one that came, so Edit's "after this tap" and what the
    // tap should bring are the alert. Not past a focus tap, which acted on the screen since.
    const rereadLate = async (): Promise<void> => {
      cameLate = false
      await readAgain()
      if (closedAtTop && !focus) {
        watching = closedAtTop
        await closeWatch(before)
      }
    }
    const compareNow = async (): Promise<void> => {
      if (!hooks.compare || !hooks.onDiverged) return
      const turn = before?.interfaceTurn ?? frameTurnOf(tap.chrome())
      const masks = [statusBarRect(tap.platform, turn), raw.keyboardRect].filter((m): m is ScreenRect => m !== undefined)
      // A picture that cannot be read is no reason to stop: the step is replayed as before the comparison existed.
      const first = await hooks.compare(raw, masks).catch(() => null)
      hooks.signal.throwIfAborted()
      if (!first) return
      if (madeMidTransition(raw, previousSent(slice, offset))) {
        URL.revokeObjectURL(first.nowUrl)
        midTransition = true
        return
      }
      // What Continue anyway set aside, applied after the mid-transition rule above, which judges the screen as compared
      // (design review of (c)). A step it lets go on is not looked at again and its tap before is not pressed again: the
      // person said those areas do not matter. Asked once per step. An iOS touch is in the portrait framebuffer, the
      // picture's own space; any other is turned into it as the status bar is.
      let carry: Carried | undefined
      const judged = async (d: ScreenDivergence | null): Promise<ScreenDivergence | null> => {
        if (!d || !hooks.carried) return d
        try {
          if (carry === undefined) carry = await hooks.carried(range.start + offset, raw, masks, tap.platform === 'ios' ? undefined : turn).catch(() => null)
          hooks.signal.throwIfAborted()
        } catch (e) {
          URL.revokeObjectURL(d.nowUrl)
          throw e
        }
        // A screen mostly different now is not the one the person accepted areas of (pre-PR review of (c)).
        if (!carry || (d.mostly && carry !== 'skip')) return d
        const rest = carry === 'skip' ? null : withoutAreas(d.cells, carry.areas)
        if (carry === 'skip' || !rest || rest.share <= SCREEN_DIFF_THRESHOLD) {
          URL.revokeObjectURL(d.nowUrl)
          if (carry === 'skip') notCompared = true
          return null
        }
        return { ...d, cells: rest, areas: diffAreas(rest), masks: [...d.masks, ...carry.areas], carried: { count: carry.areas.length, from: carry.from } }
      }
      let differs = await judged(first)
      if (!differs) return
      const look = hooks.lookAgain ?? LOOK_AGAIN
      const until = Date.now() + look.forMs
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, look.everyMs))
        // A look that fails is not a match: one failed fetch among twenty would otherwise end a real stop.
        const looked = await hooks.compare(raw, masks).catch(() => undefined)
        if (hooks.signal.aborted) {
          URL.revokeObjectURL(differs.nowUrl)
          if (looked) URL.revokeObjectURL(looked.nowUrl)
          hooks.signal.throwIfAborted()
        }
        if (looked === undefined) continue
        URL.revokeObjectURL(differs.nowUrl)
        const again = await judged(looked)
        if (!again) { cameLate = true; return }
        differs = again
      }
      const retry = prevTap ? await retriedTap(prevTap, masks, look.forMs > 0) : 'not-asked'
      // Waited for a late effect without pressing again: the screen may have come right in the meantime.
      if (retry === 'waited') {
        const now = await judged(await hooks.compare(raw, masks).catch(() => null))
        hooks.signal.throwIfAborted()
        URL.revokeObjectURL(differs.nowUrl)
        if (now) await stopAt(now)
        else cameLate = true
        return
      }
      if (retry === 'pressed' && prevTap) {
        URL.revokeObjectURL(differs.nowUrl)
        await readAgain()
        // What the tap did is what the second press did: watched again, so Edit's "after this tap" and the expectations
        // a flow gets are the screen it made. A named step is named again below, on the screen now there.
        pressedBefore = true
        const reopen = lastClosed?.step === prevTap.step ? lastClosed : prevTap.closed
        if (reopen) {
          watching = reopen
          await closeWatch(before)
        }
        const still = await judged(await hooks.compare(raw, masks).catch(() => null))
        hooks.signal.throwIfAborted()
        if (still) await stopAt(still)
        return
      }
      await stopAt(differs)
    }
    // Waits for the person. Going on from a screen mostly different lets the step go uncompared: no place was set aside
    // that the rest of it was compared around, as Continue anyway on one different in places does.
    const stopAt = async (d: ScreenDivergence): Promise<void> => {
      await hooks.onDiverged!(range.start + offset, d)
      if (d.mostly) notCompared = true
    }
    // The tap before this step, replayed once more when it did nothing on the replay and something when recorded.
    // `pressed`: tapped again; `waited`: looked again a moment later and did not; `not-asked`: neither.
    const retriedTap = async (prev: NonNullable<typeof lastTap>, masks: ScreenRect[], looked: boolean): Promise<'pressed' | 'waited' | 'not-asked'> => {
      if (!hooks.tapDidNothing) return 'not-asked'
      // The tree saw it do something (Match's own watch of it): an effect the picture may not show, never pressed again.
      const seen = observed.get(prev.step)
      if (seen && ((seen.appear?.length ?? 0) > 0 || (seen.gone?.length ?? 0) > 0)) return 'not-asked'
      // An effect can come late (a request's answer drawn after the screen read as settled): judged on a picture taken
      // a moment later, so a tap that did act is not pressed twice. Measured: the open-menu screen holds 0 cells apart
      // for 5 s, so the wait costs nothing in the case this is for. Not again after `LOOK_AGAIN`, which already waited.
      if (!looked) await new Promise((resolve) => setTimeout(resolve, RETRY_LOOK_AGAIN_MS))
      hooks.signal.throwIfAborted()
      const now = await channel.screenshot(sessionId, hooks.signal).catch(() => null)
      if (!now || !(await hooks.tapDidNothing(prev.raw, raw, prev.shot, now, masks, hooks.signal).catch(() => false))) {
        hooks.signal.throwIfAborted()
        return 'waited'
      }
      hooks.signal.throwIfAborted()
      // Named: on its element again, or not at all — the point is what a named tap is there not to trust.
      if (prev.named) return (await attempt([prev.named.tap])) ? 'pressed' : 'waited'
      const mark = replayedMark(prev.raw)
      if (mark) hooks.onTouch?.(mark)
      await replayStep(channel, sessionId, prev.raw, hooks.signal)
      acted()
      return 'pressed'
    }
    // A turned app replays its taps at their points (`namedTap`), so the swipe before one is compared as any other.
    const swipeTurn = raw.kind === 'swipe' && raw.space === 'frame' ? frameTurnOf(await chromeNow(channel, tap)) : undefined
    // Said before the name is chosen again: on the screen that came, the same tap can be found in its place.
    const comparedFirst = !named || named.moved === true
    if (compared(raw) && !skipCompare && comparedFirst && (!!before?.interfaceTurn || !swipeBeforeNamedTap(slice, offset, swipeTurn, before?.aspect))) await compareNow()
    // Read while the screen was late, the tree may not hold what the person tapped (an alert's OK under a spinner): read
    // again, and named from that, the tap goes to its element rather than to a point on a screen that has moved.
    if (midTransition && await leftUnsent()) continue
    if (cameLate) {
      await rereadLate()
      // A field read while the screen was late (a splash before the form) may only now be there to focus.
      focus ??= await focusFirst()
      named = before ? namedTap(raw, before.elements, previousSent(slice, offset), await namedTurns(before)) : undefined
    } else if (pressedBefore && named) {
      named = before ? namedTap(raw, before.elements, previousSent(slice, offset), await namedTurns(before)) : undefined
    }
    const shoot = () => channel.screenshot(sessionId, hooks.signal).catch(() => null)
    // A password is pictured before it is typed: after, Android shows its last character for a moment.
    // Cut short by the switch after it, it is not waited out either.
    const next = slice.slice(offset + 1).find((s) => !s.dropped)
    const cut = next !== undefined && cutsShort(raw, next)
    const after = SHOWN_AFTER.has(raw.kind) && !cut && !(raw.kind === 'text' && (raw.fieldRead === 'secure' || raw.askValue))
    let shot = after ? null : await shoot()
    const chrome = await chromeNow(channel, tap)
    // Read off `before` each time: a screen read again once it came late may show the app turned since, and the point
    // carried with it (CodeRabbit on #1433).
    const turnsNow = () => ({
      ...(before?.interfaceTurn !== undefined ? { interfaceTurn: before.interfaceTurn } : {}),
      ...(frameTurnOf(chrome) !== undefined ? { frameTurn: frameTurnOf(chrome) } : {}),
    })
    // Asked of the screen the step is about to act on, which is the one it is matched against (#1125). A device that
    // cannot answer leaves the step to the tree's frames, as before reach; the next read reports a session that ended.
    // A tap the app named is placed by the engine on its element, not at the recorded point.
    const ask = async (on: UIElement[]) => {
      const qs = reachQuestions(raw, { tree: on, ...turnsNow() })
      const answers = qs.length > 0 ? await channel.reach(sessionId, qs.map(reachTargetOf), hooks.signal).catch(() => undefined) : undefined
      return { questions: qs, reach: answers }
    }
    let { questions, reach } = named ? { questions: [] as UIElement[], reach: undefined } : await ask(before?.elements ?? [])
    // A touch the reads could not place may be a key, typed by the keyboard's language like the others.
    if (TYPES_ON_KEYBOARD.has(raw.kind) || ('keyboard' in raw && raw.keyboard === 'unknown')) await alignment.align()
    // Nothing to type into, and no field to tap: say what to do about it rather than what the device refused.
    const unfocused = raw.kind === 'text' && !focus && !!before && !before.elements.some((e) => e.focused)
    if (named) {
      const searched = raw
      const want = turnedAway ? undefined : wants.get(offset)
      const turn = want === undefined || searched.kind !== 'tap' ? undefined : async (on: UIElement[]) =>
        turnSwitch(want, on, toScreen(searched.point, searched.space, turnsNow()), searched.touched)
      const { tapped, scrolled, tap, tree, shot: judgedShot, turned } = await runNamed(named, before!.elements, async () => {
        const now = await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS }).catch(() => null)
        // Stop during the read sends no tap after it (review of #1527).
        hooks.signal.throwIfAborted()
        const judged = now ? namedTap(searched, now.elements, undefined, await namedTurns(now)) : undefined
        // Its picture with it: Edit draws the step's elements on the step's picture (review of #1527).
        return judged && now ? { tap: judged.tap, tree: now.elements, shot: await shoot() } : undefined
      }, turn)
      if (tree) shot = judgedShot ?? null
      if (tapped) {
        // `notCompared` only where the screen was compared though the tap was named (`moved`).
        // Named on the screen it was tapped on when the search judged it again there.
        const step = asTurned(asTheRecording({ raw, step: tap, unnamed: named.unnamed, tree: tree ?? before!.elements, ...(notCompared ? { notCompared: true as const } : {}) }, asRecorded), turned, shot)
        matched.push(step)
        // What it did is read against the screen it was tapped on, which a scroll before it has moved from `before`.
        // A switch is not pressed again (`lastTap`): the engine read what its press did.
        if (turned) watching = { step, index: matched.length - 1, before: turned.before, touched: turned.touched }
        else if (!scrolled) watching = { step, index: matched.length - 1, before: before!.elements, touched: named.target! }
        // Not after a search: the screen it was tapped on is not the one pictured before the search.
        if (!scrolled && shot && !turned) lastTap = { raw, step, named, shot }
        hooks.onStep(step, pictureUrl(pictureOf(turned, shot)))
        continue
      }
      // Not found either way: the picture is what is left to judge by, and the point is replayed as recorded — on the
      // screen the search left, read again, and asked of the device as any other tap is.
      // A read that fails keeps the screen from before the search: an older tree is still a tree to match against.
      if (scrolled) {
        await readAgain()
        shot = await shoot()
      }
      // Once per screen: a `moved` tap's was compared before it was tried.
      pressedBefore = false
      if (!skipCompare && (scrolled || !comparedFirst)) await compareNow()
      if (midTransition && await leftUnsent()) continue
      // The picture is of the screen the step is matched on: taken again once that one has gone.
      const changed = cameLate || pressedBefore
      if (cameLate) await rereadLate()
      if (changed && !after) shot = await shoot()
      ;({ questions, reach } = await ask(before?.elements ?? []))
    }
    // Not one made on a screen still coming, or laid out another way: what lies at its point is not known to be its switch.
    const want = midTransition || turnedAway ? undefined : wants.get(offset)
    const turned = want !== undefined && raw.kind === 'tap' && before
      ? await turnSwitch(want, before.elements, toScreen(raw.point, raw.space, turnsNow()), raw.touched) : undefined
    if (!turned) {
      const mark = replayedMark(raw)
      if (mark) hooks.onTouch?.(mark)
      await replayStep(channel, sessionId, raw, hooks.signal).catch((e: unknown) => {
        throw unfocused ? new Error(copy.typedBeforeRange, { cause: e }) : e
      })
      acted()
      if (raw.kind === 'launch' && raw.outcome !== 'refused' && !raw.dropped) {
        appUp = true
        await network.launched()
      }
    }
    const ctx: MatchContext = {
      tree: before?.elements ?? [],
      ...turnsNow(),
      // From the read the tree came in, so the two cannot be of different screens (#1196).
      ...(before?.aspect !== undefined ? { screenAspect: before.aspect } : {}),
      ...(reach ? { reach } : {}),
      postures: tap.postures().postures,
      platform: tap.platform,
    }
    if (SHOWN_AFTER.has(raw.kind) && !cut) {
      const settled = await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS })
      if (settled && TYPING.has(raw.kind)) ctx.treeAfter = settled.elements
      if (after) shot = await shoot()
    }
    // Known again only by the reset's upright, and only before any turn has gone unmeasured: after one, a base read
    // upright may predate where it landed, and its late chrome would read as the next turn's (CodeRabbit on #1221). The
    // rest of the run's turns are left out instead.
    if (heldUnknown && !turnLeftOut && heldTurn(chrome) === 0) heldUnknown = false
    // Not sent again (refused when recorded, or left out of the replay): no turn comes to wait for.
    const turnSent = raw.kind === 'rotate' && raw.outcome !== 'refused' && !raw.dropped
    if (turnSent && heldUnknown) turnLeftOut = true
    if (turnSent && !heldUnknown) {
      // `chrome` was read before the turn was sent: the turn it held.
      const turned = await chromeAfterTurn(channel, tap, heldTurn(chrome), turnAskedFor(raw), hooks.signal, clock)
      // Never shown in time: where it landed is unknown, as after a reset not yet seen upright (CodeRabbit on #1221).
      if (!turned) { heldUnknown = true; turnLeftOut = true }
      else turnedSince = true
      const o = turned ? chromeOrientation(turned) : undefined
      if (o) ctx.orientationAfter = o
    }
    const matchedStep = asTheRecording(matchStep(raw, ctx), asRecorded)
    // What it did when it was recorded is not known: kept, and marked for the person to judge in Edit.
    const marked: CapturedStep = midTransition && actedWhenRecorded !== true && !matchedStep.fragile
      ? { ...matchedStep, fragile: 'mid-transition' }
      // Upright where the person had it sideways, or the other way: laid out again, no point in one is the same element
      // in the other, and only the person can say which they meant.
      : turnedAway && TURNED_POINTS.has(raw.kind) && !matchedStep.fragile ? { ...matchedStep, fragile: 'turned' }
      : matchedStep
    const step = asTurned(notCompared ? { ...marked, notCompared: true } : marked, turned, shot)
    matched.push(step)
    if (turned) watching = { step, index: matched.length - 1, before: turned.before, touched: turned.touched }
    else if ((raw.kind === 'tap' || raw.kind === 'longPress') && before) {
      watching = { step, index: matched.length - 1, before: before.elements, ...(questions[0] ? { touched: questions[0] } : {}) }
    }
    if (raw.kind === 'tap' && shot && !turned) lastTap = { raw, step, shot }
    hooks.onStep(step, pictureUrl(pictureOf(turned, shot)))
  }
  // The last touch has no next step to read after it.
  if (watching) await closeWatch(await waitForStableScreen(read, { timeoutMs: SETTLE_TIMEOUT_MS }))
  network.assertHeld()
  // A Stop pressed during those last reads, which do not watch the signal, is a stop, not a run that finished.
  hooks.signal.throwIfAborted()
  return matched.map((m) => (observed.has(m) ? { ...m, observed: observed.get(m)! } : m))
}

export { toFlowSteps }

/** Run the edited flow on the device with the engine `tapflow flow run` uses. No run record: a check, not a run. */
export function verifyFlow(
  tap: CaptureTap, channel: DashboardSessionChannel, lease: PauseLease, flow: Omit<Flow, 'file'>,
  secrets: Record<string, string>, onStep: (mark: FlowStepMark) => void, keyboard?: string, onTouch?: (mark: StepMark) => void,
  onReset?: (report: HeldResetReport | null) => void,
  opts: { after?: NetworkPosition; captured?: readonly CapturedStep[]; onNetworkLeft?: (why: string) => void } = {},
): Promise<FlowResult> {
  // The engine puts the network back online when the flow ends; the person's own position is put back after it.
  return leavingNetwork(tap, channel, opts.after ?? 'online', realClock, opts.onNetworkLeft, async (network) => {
    const result = await runVerify(network, tap, channel, lease, flow, secrets, onStep, keyboard, onTouch, onReset, opts.captured)
    // Left offline by the engine, and online is where it goes: nothing is sent after it. Offline is asked for again.
    if (result.networkNotRestored && opts.after !== 'offline') opts.onNetworkLeft?.(result.networkNotRestored)
    return result
  })
}

async function runVerify(
  network: FlowNetwork, tap: CaptureTap, channel: DashboardSessionChannel, lease: PauseLease, flow: Omit<Flow, 'file'>,
  secrets: Record<string, string>, onStep: (mark: FlowStepMark) => void, keyboard?: string, onTouch?: (mark: StepMark) => void,
  onReset?: (report: HeldResetReport | null) => void, captured: readonly CapturedStep[] = [],
): Promise<FlowResult> {
  await lease.start()
  // From where a run starts, as Match did: the flow's own `clearState` cannot reach the keychain or the turn (#1139).
  const reset = await resetDevice(channel, tap.sessionId, flow.appId ?? null)
  onReset?.(reset)
  await startOnline(channel, network, reset)
  const alignment = new KeyboardAlignment(channel, tap.sessionId, keyboard)
  await alignment.align()
  const driver = new AligningDriver(channel, tap.sessionId, tap.buildId, alignment, onTouch)
  return runFlow(flow, driver, {
    secrets,
    platform: tap.platform,
    // What each touch does, for Export to write beside it (#1125): a run then fails when the touch stops doing it.
    observeEffects: true,
    // By identity: `flowSteps` hands the captured steps' own on.
    notObserved: cutShort(captured),
    // What Match saw appear with a number in it, looked for with any: a check whose number differs here can then be
    // offered (#1460), and one set to ignore its numbers is kept whatever its number has become.
    judgeByShape: new Map(captured.flatMap((s) => {
      const numbered = (s.observed?.appear ?? []).filter((a) => a.text !== undefined && /\d/.test(a.text))
      return s.step && numbered.length > 0 ? [[s.step, numbered] as const] : []
    })),
    onStep: (mark) => {
      if (mark.phase === 'start') lease.touch()
      onStep({ index: mark.index, name: mark.name, phase: mark.phase, ...(mark.status ? { status: mark.status } : {}) })
    },
  })
}

/** The engine's driver with the keyboard aligned before the first step that types, as `matchRange` does. */
class AligningDriver extends SocketFlowDriver {
  constructor(
    channel: DashboardSessionChannel, sessionId: string, buildId: number, private readonly alignment: KeyboardAlignment,
    private readonly onTouch?: (mark: StepMark) => void,
    /** Match's Stop. The engine takes no signal, but it reads and touches through here on every poll, so a run stops at
     *  its next one rather than when a 30 s scroll search gives up (review of P2b). */
    private readonly signal?: AbortSignal,
  ) {
    super(channel, sessionId, buildId)
  }

  override queryUITree(signal?: AbortSignal) {
    this.signal?.throwIfAborted()
    return super.queryUITree(this.either(signal))
  }

  override reach(targets: UIElement[], signal?: AbortSignal) {
    this.signal?.throwIfAborted()
    return super.reach(targets, this.either(signal))
  }

  // No captured flow holds an `assertField` (#1486) today, so nothing reaches this; kept so a Stop reaches the read
  // if one ever does, as it reaches every other read.
  override readField(signal?: AbortSignal) {
    this.signal?.throwIfAborted()
    return super.readField(this.either(signal))
  }

  // The failure picture the engine takes after a stopped step, too.
  override screenshot(signal?: AbortSignal) {
    this.signal?.throwIfAborted()
    return super.screenshot(this.either(signal))
  }

  /** A read in flight ends at Stop as well as at the engine's own deadline. */
  private either(signal: AbortSignal | undefined): AbortSignal | undefined {
    if (!this.signal || !signal) return signal ?? this.signal
    return AbortSignal.any([signal, this.signal])
  }

  // The flow's own points, before the driver turns them for the device: the mirror shows the device upright.
  override tap(x: number, y: number): Promise<void> {
    this.signal?.throwIfAborted()
    this.onTouch?.({ kind: 'tap', point: { x, y } })
    return super.tap(x, y)
  }

  override longPress(x: number, y: number, durationMs: number): Promise<void> {
    this.onTouch?.({ kind: 'tap', point: { x, y } })
    return super.longPress(x, y, durationMs)
  }

  // `holdMs` passed on: `scroll { until }`'s search drags through here in Match and Verify, and a swipe that dropped it
  // flung the list past the element as before.
  override swipe(from: [number, number], to: [number, number], durationMs: number, holdMs?: number) {
    this.signal?.throwIfAborted()
    this.onTouch?.({ kind: 'swipe', from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] }, durationMs })
    return super.swipe(from, to, durationMs, holdMs)
  }

  override pinch(start: PinchFingers, end: PinchFingers, durationMs: number) {
    this.signal?.throwIfAborted()
    const pt = ([x, y]: [number, number]) => ({ x, y })
    this.onTouch?.({ kind: 'pinch', from: [pt(start[0]), pt(start[1])], to: [pt(end[0]), pt(end[1])], durationMs })
    return super.pinch(start, end, durationMs)
  }

  // `replace` passed on (#1404): dropped, a captured `replace: true` would be typed after what a field that refuses
  // select-all holds.
  override async inputText(text: string, replace?: boolean): Promise<void> {
    await this.alignment.align()
    return super.inputText(text, replace)
  }

  override async pressKey(code: string, modifiers?: KeyModifier[]): Promise<void> {
    await this.alignment.align()
    return modifiers ? super.pressKey(code, modifiers) : super.pressKey(code)
  }
}

/**
 * What one opening of the dialog holds that is not React state: the run in progress, and the screenshot URLs it made.
 * A class, so the dialog and its session share it by reference without mutating a prop.
 */
export class DialogRun {
  private controller: AbortController | null = null
  private readonly urls = new Set<string>()

  /** A new run, stopping any before it. */
  begin(): AbortSignal {
    this.controller?.abort()
    this.controller = new AbortController()
    return this.controller.signal
  }

  abort(): void { this.controller?.abort() }

  /** Whether `signal` is this run's, not one a later `begin` stopped: an answer from a stopped run is not this one's. */
  isCurrent(signal: AbortSignal): boolean { return this.controller?.signal === signal }

  private decision: (() => void) | null = null

  /** Wait for the person to go on past a step that looked different (1b-3b). Rejects when the run is stopped, which is
   *  what Back to Range and Edit what matched do: the replay must not stay parked behind a screen nobody is on. */
  decide(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason as Error); return }
      const stopped = () => { this.decision = null; reject(signal.reason as Error) }
      signal.addEventListener('abort', stopped, { once: true })
      this.decision = () => { signal.removeEventListener('abort', stopped); this.decision = null; resolve() }
    })
  }

  /** Continue anyway. */
  goOn(): void { this.decision?.() }

  keep(url: string): void { this.urls.add(url) }

  release(): void {
    for (const url of this.urls) URL.revokeObjectURL(url)
    this.urls.clear()
  }
}
