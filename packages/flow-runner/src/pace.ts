import type { UIElement } from '@tapflowio/agent-core'
import type { EngineClock, FlowDriver } from './engine.js'
import type { StepLoad } from './stepLoad.js'

/**
 * The least a condition is re-checked after (#1505 E). Under it, a check reads the screen faster than a person sees it
 * change, and each read is work on the app (iOS answers its tree from the app's main thread, Android's dump makes the
 * app answer accessibility requests).
 */
export const CHECK_FLOOR_MS = 100

/**
 * How long after the screen last changed a touch on an element waits (#1505). iOS drops a touch the app receives while a
 * pushed screen slides in, and its tree gives the final frames from the moment the push starts, so neither the tree nor
 * a reach can see it: on Ice Cubes (iOS 26.5, a fresh install) a switch tapped 445–530 ms after the tap that pushed its
 * screen was received and ignored, and one tapped 531–661 ms after it flipped. Counted from when the action returned, so
 * about 450 ms there; Callstack's e2e waits 500 ms for the same reason ("iOS reports the final frame the moment a
 * transition starts, Android the frame in flight"). The switch now changes whenever the app answers the hold (iOS agent),
 * but a navigation bar's back button still needs the wait: a tap within 100 ms of the push is dropped, and in an app
 * held to background priority one landed 0 times in 4 after 450 ms, once after 600 ms and all 4 times after 1000 ms (Ice
 * Cubes, iOS 26.5, 2026-12-24).
 */
export const TRANSITION_MS = 600

/** Where everything is, to a thousandth of the screen: labels left out, so a clock or a count does not read as moving. */
export function positions(tree: UIElement[]): string {
  const k = (n: number) => Math.round(n * 1000)
  return JSON.stringify(tree.map((e) => [e.role, e.identifier ?? '', k(e.frame.x), k(e.frame.y), k(e.frame.width), k(e.frame.height)]))
}

/** The whole screen, labels included: two pages laid out alike that say different things are different screens. */
function screenOf(tree: UIElement[]): string {
  const k = (n: number) => Math.round(n * 1000)
  return JSON.stringify(tree.map((e) => [e.role, e.identifier ?? '', e.label, k(e.frame.x), k(e.frame.y), k(e.frame.width), k(e.frame.height)]))
}

/**
 * The last action a run sent the device, carried to the next run on the same session (#1524): when it returned, the
 * screen read before it (absent when no read preceded it, or the input came from outside a flow run, such as an MCP
 * point tap), and when a read last saw the screen move.
 */
export interface LastAction {
  at: number
  screen?: UIElement[]
  movedAt?: number
}

/** `open`: the reads not answered yet. More than one when a step gave up on a read and made another. */
interface StepReads { count: number; slowestMs: number; open: Set<{ at: number }> }

/**
 * How long a run waits before it checks a condition again: twice the last read of the screen that succeeded, between
 * `CHECK_FLOOR_MS` and the run's `pollIntervalMs`, which stays the most it waits (#1505 E). A fixed 500 ms was sized
 * for reads of 0.2–0.7 s (iOS's XCUITest runner) and ~2.5 s (Android's one-shot dump); read from inside the app in
 * 40–150 ms, the sleep was most of every assert that missed once (5.2 s of an eight-step Ice Cubes flow's 22 s).
 *
 * Twice the read keeps the reads to at most a third of the time spent waiting. A read that failed puts the wait back to
 * the cap: a transient error can come back in milliseconds (a relay answering 502 while the agent reconnects), and timed
 * by it a check would ask ten times a second.
 *
 * Only for a check whose answer does not depend on when it was asked — an element shown or gone, a field's value, an
 * effect. A wait that compares two reads to learn the screen held still (`settleMatch`, two agreeing reaches, the read
 * after a scroll's gesture) keeps `cap`: there the time between the reads is the evidence, and at 100 ms the end of a
 * fling reads as still.
 */
export class Pace {
  private lastReadMs: number | undefined
  private lastPositions: string | undefined
  /** The last tree read that succeeded, from any step. */
  private lastTree: UIElement[] | undefined
  /** When the read before the last one that found something moved came back: the change came after it. */
  private movedAt: number | undefined
  private lastReadAt: number | undefined
  /**
   * When the last read that found something moved came back itself. `movedAt` is a whole gap and read earlier: near
   * enough for a touch, but a page that came up at the end of them would have its switches believed as it showed.
   */
  private shown: number | undefined
  /** The last step that sent the device something: when it returned, and the last screen read before it returned. */
  private action: { at: number; screen: UIElement[] | undefined } | undefined
  /** Whether a read succeeded since the last action: without one, the last tree is the screen before an earlier action. */
  private readSinceAction = false

  /** The reads of the step running now. A read keeps the object it started in, so one that outlives its step is not
   *  counted in the next. */
  private reads: StepReads = { count: 0, slowestMs: 0, open: new Set() }

  constructor(readonly cap: number, readonly clock: EngineClock) {}

  stepStarted(): void {
    this.reads = { count: 0, slowestMs: 0, open: new Set() }
  }

  /** What the step's reads came to so far, for a failure to tell. */
  get load(): StepLoad {
    const { count, slowestMs, open } = this.reads
    if (count === 0) return { screenReads: 0 }
    const now = this.clock.now()
    return { screenReads: count, slowestReadMs: Math.round(Math.max(slowestMs, ...[...open].map((r) => now - r.at))) }
  }

  /**
   * Picks up where an earlier run on the same session left off (#1524): an MCP `tap` is a run of its own, and a tap made
   * right after another tool call opened a screen would otherwise have no action to wait from. On `clock`'s base.
   */
  seed(last: LastAction): void {
    this.action = { at: last.at, screen: last.screen }
    if (last.movedAt !== undefined) this.movedAt = last.movedAt
  }

  /** What a later run on the session picks up: the last action, and the last move a read saw. */
  get last(): LastAction | undefined {
    if (!this.action && this.movedAt === undefined) return undefined
    return {
      at: this.action?.at ?? this.movedAt!,
      ...(this.action?.screen ? { screen: this.action.screen } : {}),
      ...(this.movedAt !== undefined ? { movedAt: this.movedAt } : {}),
    }
  }

  /** When a read last showed a screen that had moved, in this run: what a switch's state is believed from (`SettledState`). */
  get shownAt(): number | undefined {
    return this.shown
  }

  /** How long the last read of the screen that succeeded took; 0 before one, or after one that failed. */
  get readMs(): number {
    return this.lastReadMs ?? 0
  }

  /** The wait before a condition is checked again. */
  get gap(): number {
    if (this.lastReadMs === undefined) return this.cap
    return Math.min(this.cap, Math.max(CHECK_FLOOR_MS, 2 * this.lastReadMs))
  }

  /**
   * A step that sent the device something has returned. The screen kept is the last read before now: for a touch, a key
   * or a swipe the one before it was sent; for `launchApp` and `scroll { until }` the read each proved still after it,
   * so the touch after them does not wait for a change they already waited out. Never called for an assert: its read is
   * of the screen after the action, which iOS already shows at its final frames while it slides in.
   */
  acted(): void {
    // A step that reads nothing (a back press, a key, an open URL) leaves the tree an earlier step read: the screen
    // before *that* action. A pop back to it would then read as unchanged while it slides, so its screen is unknown.
    this.action = { at: this.clock.now(), screen: this.readSinceAction ? this.lastTree : undefined }
    this.readSinceAction = false
  }

  /**
   * When a touch on an element found in `screen` may be sent, or `undefined` for now: `TRANSITION_MS` after the later of
   * the last action, when `screen` is not the one read before it (the screen as a whole, since iOS drops every touch
   * while a push runs, a tab bar's included), and the read before the last one that found something moved (a push that
   * began after the action: a sign-in's answer, a screen an assert waited for). No action in this run, no wait for one: a
   * one-step run (Flow Capture's Match) waits only when a read in it saw the screen move (an element that showed up after
   * a poll). An MCP tap is given the session's last action (`seed`, #1524).
   */
  touchAt(screen: UIElement[] | undefined): number | undefined {
    let since: number | undefined
    const a = this.action
    if (a && (!a.screen || !screen || screenOf(a.screen) !== screenOf(screen))) since = a.at
    if (this.movedAt !== undefined && (since === undefined || this.movedAt > since)) since = this.movedAt
    return since === undefined ? undefined : since + TRANSITION_MS
  }

  /**
   * Times every tree read `driver` makes: one that succeeds sets the gap, one that fails puts it back to `cap`. Each read
   * that succeeds is also kept for `acted`, and compared with the one before it for `touchAt`.
   */
  watch(driver: FlowDriver): FlowDriver {
    return new Proxy(driver, {
      get: (target, prop, receiver) => {
        if (prop === 'queryUITree') {
          return async (signal?: AbortSignal) => {
            const at = this.clock.now()
            const reads = this.reads
            reads.count++
            const read = { at }
            reads.open.add(read)
            try {
              const tree = await target.queryUITree(signal)
              const now = this.clock.now()
              this.lastReadMs = now - at
              const shape = positions(tree)
              // From the read before, not this one: the change is somewhere between them, and a read right after an action
              // that saw it would otherwise start the window a whole read late (measured on Ice Cubes, 2.3 s over 24 steps).
              if (this.lastPositions !== undefined) {
                if (shape !== this.lastPositions) {
                  this.movedAt = this.lastReadAt
                  this.shown = now
                }
              } else if (this.action && !(this.action.screen && positions(this.action.screen) === shape)) {
                // A run's first read, and not laid out as the screen before the last action: the page can have come up in
                // it, or just before it in an earlier run. However old the action is, since a slow page outlasts its
                // window; a page long open costs each such run's first check of a switch one window and one more read.
                this.shown = now
              }
              this.lastReadAt = now
              this.lastPositions = shape
              this.lastTree = tree
              this.readSinceAction = true
              return tree
            } catch (e) {
              this.lastReadMs = undefined
              throw e
            } finally {
              reads.slowestMs = Math.max(reads.slowestMs, this.clock.now() - at)
              reads.open.delete(read)
            }
          }
        }
        const v: unknown = Reflect.get(target, prop, receiver)
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })
  }
}
