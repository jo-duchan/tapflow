import type { CaptureLanded, CaptureMissed, CaptureTouched, TouchObservation } from '@tapflowio/protocol'
import { performance } from 'perf_hooks'
import { createLogger } from '@tapflowio/agent-core'
import { AFTER_NS, judgeTouch, landingOf, parseFramestats, parseHit, seenAt } from './touchObservation.js'

export interface TouchWatchDeps {
  /** The field server's `hit` at a point (fractions of the screen as drawn); `writtenAt` on `now`'s clock. */
  hit: (serial: string, x: number, y: number) => Promise<{ answer: string; writtenAt: number } | null>
  framestats: (serial: string, pkg: string) => Promise<string>
  ping: (serial: string) => Promise<void>
  /** Keep the field server's UiAutomation connection while this watch lives, or let it go. */
  hold: (serial: string, on: boolean) => Promise<void>
  send: (msg: CaptureTouched) => void
  /** Where each touch went down (#1214), for a relay that takes `capture:landed`; absent, none is sent. `home` is the
   *  launcher's package, or `null` when it cannot be read. */
  landings?: { send: (msg: CaptureLanded) => void; home: (serial: string) => Promise<string | null> }
  /** A tap whose hit was not read in time, for a relay that takes `capture:missed`; absent, none is sent. */
  missed?: (msg: CaptureMissed) => void
  /** Monotonic milliseconds, the clock `hit`'s `writtenAt` is on. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  keepAliveMs?: number
}

const logger = createLogger('android-agent:touch-watch')
const MS = 1_000_000
/** A hit read after the up reached the app, or after a long press could have fired (ViewConfiguration's 400 ms), may
 *  have read the screen the touch changed (design review, Revision 1 §5): such a touch gets no report. Through a held
 *  connection a hit is read in p50 14 ms, p90 16 ms (measured 2026-11-18). */
const LONG_PRESS_MS = 400
/** Past this distance (a fraction of the screen) a touch moved: a swipe or a drag. ~ViewConfiguration's touch slop. */
const TAP_SLOP = 0.02
/** A tap this soon after a tap at about the same spot is its repeat (ViewConfiguration's double-tap timeout). */
const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_SLOP = 0.1
/** A release faster than this (fractions of the screen a second, over its last 100 ms) is a fling, which can leave a
 *  list gliding: ViewConfiguration's minimum fling velocity, 50 dp/s, about 0.12 of a phone's width a second (411 dp).
 *  A person's swipe in the dashboard slows before the lift (0.23–0.33 measured on three that left the Compose list
 *  gliding), so a stricter bar missed every one. A spinner after a pull to refresh is told apart by the frames instead
 *  (`judgeTouch`). */
const FLING_SPEED = 0.12
const FLING_WINDOW_MS = 100
const OFFSET_SAMPLES = 16
/** Under the field server's 60 s idle exit. */
const KEEP_ALIVE_MS = 30_000
/** After the verdict window, before the frames are read: a frame completing at its edge is in the dump. */
const SETTLE_MS = 50
/** How long a machine's tap's up may wait for its down's hit (`heldUp`), from the down: well under the 400 ms long-press
 *  timeout, so a tap held on a slow device stays a tap. A bound, not an ordering: within it the hit is read first. */
const HOLD_UP_MAX_MS = 250

interface Gesture {
  downAt: number
  upAt?: number
  /** As drawn (what the hit takes and the slop is measured in), and in the device's portrait space (the report's). */
  x: number
  y: number
  point: { x: number; y: number }
  moved: number
  /** The down and the latest moves, for the release's speed. */
  moves: Array<{ x: number; y: number; at: number }>
  hit: Promise<{ answer: string; writtenAt: number } | null>
  /** Set when the up was held for the hit (`heldUp`): settles once the up is let go, and `upAt` is set then. */
  released?: Promise<void>
  /** The clock offset this gesture is judged by, fixed as its hit came in (`noteOffset`): the report and the landing
   *  read the same one. */
  offsetNs?: number
  tapCount: number
  /** The app under test when the finger went down: a launch while its report waits does not make it another app's. */
  pkg: string | undefined
  previousTapUpAt?: number
  swipeEndAt?: number
}

/**
 * One recorded device's touches, observed from outside the app (Flow Capture P4): each touch-down asks what it hit just
 * after it was sent, and once the app has had its 0.8 s to answer, one framestats read says whether a list was still
 * gliding under it and whether the app drew in answer. Sent as one `capture:touched` per gesture — iOS sends the
 * verdict as a second one; here it is known no earlier than the rest. Only touches on the app under test are reported
 * (the topmost window there is its own), so the launcher's and a permission dialog's are not, as on iOS.
 */
export class TouchWatch {
  private current: Gesture | null = null
  private last: { tap: boolean; fling: boolean; upAt: number; x: number; y: number; tapCount: number } | null = null
  /** Device CLOCK_MONOTONIC ns minus `now`'s ns, the smallest of the last few: the one-way delay at its least. Recent
   *  ones only, so a device clock that drifts ahead of the host's (a real device's crystal, 20–50 ppm) is followed. */
  private readonly offsets: number[] = []
  private pid: number | undefined
  private seq = 0
  /** A touch in the app may have gone uncounted (its hit late, its frames unread): `seq` is unknown until a new process.
   *  iOS counts every touch-down, reported or not, and a first tap counted as second reads as the one that opened the
   *  app (`openedTheApp`). */
  private lost = false
  private seqUnknown = false
  private tail: Promise<void> = Promise.resolve()
  private stopped = false
  private readonly keepAlive: ReturnType<typeof setInterval>
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly deps: TouchWatchDeps,
    private readonly serial: string,
    /** The app under test's package, as the agent last installed or launched it; none means no reports. */
    private readonly appPackage: () => string | undefined,
  ) {
    this.now = deps.now ?? (() => performance.now())
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    void deps.hold(serial, true).catch(() => {})
    // periodic: android-touch-keepalive
    this.keepAlive = setInterval(() => { void deps.ping(serial).catch(() => {}) }, deps.keepAliveMs ?? KEEP_ALIVE_MS)
    this.keepAlive.unref?.()
  }

  /** `sent`: the down's own dispatch, where the channel queues it (gRPC); the hit is asked once it has gone, so it reads
   *  the screen the down lands on even behind a held up. A channel that writes at once passes none. */
  down(x: number, y: number, point: { x: number; y: number }, sent?: Promise<unknown>): void {
    if (this.stopped) return
    const downAt = this.now()
    const last = this.last
    const repeat = last?.tap && downAt - last.upAt <= DOUBLE_TAP_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_TAP_SLOP
    const g: Gesture = {
      downAt, x, y, point, moved: 0, moves: [{ x, y, at: downAt }],
      // Asked after the down was sent, never on its path; queued with the device's other UiAutomation requests. A failed
      // dispatch still asks: the report's own rules judge what the hit says.
      hit: (sent ? sent.then(() => {}, () => {}).then(() => this.deps.hit(this.serial, x, y)) : this.deps.hit(this.serial, x, y))
        .catch(() => null).then((res) => { this.noteOffset(g, res); return res }),
      tapCount: repeat ? last.tapCount + 1 : 1,
      pkg: this.appPackage(),
      ...(last?.tap ? { previousTapUpAt: last.upAt } : {}),
      ...(last?.fling ? { swipeEndAt: last.upAt } : {}),
    }
    this.current = g
  }

  /**
   * A hit's clock sample, kept as it arrives rather than when its report's turn comes: a report waits 0.85 s for the
   * app's frames, and a landing judged meanwhile without that sample would judge by a looser clock than the report
   * (CodeRabbit on #1232). The gesture keeps the offset of that moment, which both read.
   */
  private noteOffset(g: Gesture, res: { answer: string; writtenAt: number } | null): void {
    const hit = parseHit(res?.answer)
    if (!res || !hit) return
    this.offsets.push(hit.rx - res.writtenAt * MS)
    if (this.offsets.length > OFFSET_SAMPLES) this.offsets.shift()
    g.offsetNs = Math.min(...this.offsets)
  }

  move(x: number, y: number): void {
    const g = this.current
    if (!g) return
    g.moved = Math.max(g.moved, Math.hypot(x - g.x, y - g.y))
    const at = this.now()
    g.moves.push({ x, y, at })
    while (g.moves.length > 2 && g.moves[1]!.at <= at - FLING_WINDOW_MS) g.moves.shift()
  }

  /**
   * A machine's tap's up waits for this before it is sent (the relay marks the end, `RelayedTouchEnd`): its down's hit
   * answered, or `HOLD_UP_MAX_MS` from the down. An instant tap's up otherwise always beats its hit, and a hit read after
   * the up may be of the screen the tap made, so its report was always dropped. Undefined — no wait — for a gesture
   * that moved (holding a flick's up reads as the finger stopping, and the fling is lost), or with no gesture open.
   * Never rejects. Pass it to `up` so the report judges by when the up was let go.
   */
  heldUp(): Promise<void> | undefined {
    const g = this.current
    if (!g || this.stopped || g.moved > TAP_SLOP) return undefined
    const left = HOLD_UP_MAX_MS - (this.now() - g.downAt)
    if (left <= 0) return undefined
    return Promise.race([g.hit.then(() => {}, () => {}), this.sleep(left)])
  }

  up(sessionId: string, requestId: string, held?: Promise<void>): void {
    const g = this.current
    this.current = null
    if (!g || this.stopped) return
    g.upAt = this.now()
    const tap = g.moved <= TAP_SLOP
    const first = g.moves[0], end = g.moves.at(-1)
    const span = first && end ? Math.max(g.upAt - first.at, 1) : 0
    const fling = !tap && span > 0 && Math.hypot(end!.x - first!.x, end!.y - first!.y) / (span / 1000) >= FLING_SPEED
    const last = { tap, fling, upAt: g.upAt, x: g.x, y: g.y, tapCount: tap ? g.tapCount : 0 }
    this.last = last
    // The up reached the app when it was let go, not when the end arrived: the report and the landing judge the hit,
    // and the frames, by that (design review of the held up: judged by the arrival, every held tap was still dropped).
    if (held) g.released = held.then(() => { g.upAt = this.now(); last.upAt = g.upAt })
    // One at a time, in the order the touches ended: a touch's `seq` is its place among them.
    this.tail = this.tail.then(() => this.report(sessionId, requestId, g, !tap)).catch(() => {})
    // Not behind that line: a landing needs only the hit, and the report before it can wait 0.85 s for frames.
    if (this.deps.landings) void this.land(this.deps.landings, sessionId, requestId, g).catch(() => {})
  }

  /**
   * Where the touch went down (#1214), sent as soon as its hit is in. By the report's rules for a hit: one read after
   * the up reached the app, or past a long press, may be of the screen the touch made (the icon's tap read as the app it
   * opened), so it places nothing. Nor does a touch with no app under test or no launcher known: an app touch would read
   * as another app's, a home one as another app's too, and a leading `other` is how Capture finds the app.
   */
  private async land(landings: NonNullable<TouchWatchDeps['landings']>, sessionId: string, requestId: string, g: Gesture): Promise<void> {
    const [res, home] = await Promise.all([g.hit, landings.home(this.serial).catch(() => null), g.released])
    const hit = parseHit(res?.answer)
    if (this.stopped || !res || !hit || !g.pkg || !home || g.offsetNs === undefined) return
    // The report's own offset for this gesture, so a hit it would drop as late places nothing either.
    const offsetNs = g.offsetNs
    const device = (ms: number) => Math.round(ms * MS + offsetNs)
    if (hit.done === undefined || hit.done > Math.min(device(g.downAt) + LONG_PRESS_MS * MS, device(g.upAt!))) return
    const landed = landingOf(hit, g.pkg, home)
    if (landed) landings.send({ type: 'capture:landed', sessionId, requestId, landed })
  }

  /** A gesture the client abandoned (#1115): no report, but the app saw its down, which iOS counts (`seq`). */
  cancel(): void {
    // In turn with the reports before it, whose counts it must not touch; and only for a down the app saw, not one on
    // the launcher before the app was opened.
    const g = this.current
    this.current = null
    if (!g) return
    this.tail = this.tail.then(async () => {
      const hit = parseHit((await g.hit)?.answer)
      const seen = hit && g.pkg ? seenAt(hit, g.pkg) : null
      if (seen?.kind !== 'elsewhere') this.lost = true
    })
  }

  stop(): void {
    this.stopped = true
    this.current = null
    clearInterval(this.keepAlive)
    void this.deps.hold(this.serial, false).catch(() => {})
  }

  /** For tests: resolves once every report begun so far is sent or given up. */
  settled(): Promise<void> {
    return this.tail
  }

  private async report(sessionId: string, requestId: string, g: Gesture, moved: boolean): Promise<void> {
    await g.released
    const res = await g.hit
    const hit = parseHit(res?.answer)
    if (this.stopped) return
    // Said, not only dropped: the person can check a step named without it. Not of a touch with no app under test, whose
    // report would not have come either.
    const missed = () => {
      this.lost = true
      if (!moved && g.pkg) this.deps.missed?.({ type: 'capture:missed', sessionId, requestId })
    }
    if (!res || !hit || g.offsetNs === undefined) return missed()
    const offsetNs = g.offsetNs
    const device = (ms: number) => Math.round(ms * MS + offsetNs)
    const downNs = device(g.downAt), upNs = device(g.upAt!)
    if (hit.done === undefined || hit.done > Math.min(downNs + LONG_PRESS_MS * MS, upNs)) return missed()
    const pkg = g.pkg
    if (!pkg) return
    const seen = seenAt(hit, pkg)
    // Known to be elsewhere (the launcher, another app): not the app's touch, so nothing is lost by it.
    if (seen?.kind === 'elsewhere') return
    if (!seen) return missed()
    const wait = g.upAt! + AFTER_NS / MS + SETTLE_MS - this.now()
    if (wait > 0) await this.sleep(wait)
    if (this.stopped) return
    const read = parseFramestats(await this.deps.framestats(this.serial, pkg).catch(() => ''))
    // Up to 3 s for the read: a reboot or a relay loss in it stopped this watch.
    if (this.stopped) return
    // A process that drew nothing before the down started after it: the touch was the one before's (the app restarted
    // in between), so its frames, its verdicts and its count are not this touch's (CodeRabbit on #1187). Nothing drawn
    // at all is that too. A full ring cannot say, since its oldest frame is not the process's first: the count is lost.
    const startedAfter = read !== null && this.pid !== undefined && read.pid !== this.pid && (read.completed[0] ?? Infinity) > downNs
    const replaced = startedAfter && read.since === 0
    if (startedAfter && !replaced) this.lost = true
    const frames = startedAfter ? null : read
    const { moving, acted } = judgeTouch({
      frames, downNs, upNs, moved, seen,
      ...(g.swipeEndAt !== undefined ? { swipeEndNs: device(g.swipeEndAt) } : {}),
      ...(g.previousTapUpAt !== undefined ? { previousTapUpNs: device(g.previousTapUpAt) } : {}),
    })
    // `TAPFLOW_TOUCH_DEBUG=1`: what each verdict was read from, in ms around the down, never what was touched.
    if (process.env.TAPFLOW_TOUCH_DEBUG === '1' && frames) {
      const rel = frames.completed.map((t) => Math.round((t - downNs) / MS)).filter((t) => t > -400 && t < 1_500)
      logger.info(`touch ${requestId}: moving=${moving} acted=${acted} moved=${moved} scrollable=${seen.scrollable} takes=${seen.takes}`
        + ` sinceFling=${g.swipeEndAt !== undefined ? Math.round(g.downAt - g.swipeEndAt) : '-'}ms held=${Math.round(g.upAt! - g.downAt)}ms`
        + ` ring=${Math.round((frames.since - downNs) / MS)}ms frames=${rel.join(',')}`)
    }
    // Counted in the app's process, as iOS counts: a new process starts again at 1.
    let seq: number | undefined
    if (startedAfter) { /* neither process's count */ }
    else if (!frames) this.lost = true
    else {
      // A touch lost before this one may have been this process's first: its count starts unknown.
      if (frames.pid !== this.pid) { this.pid = frames.pid; this.seq = 0; this.seqUnknown = this.lost }
      else if (this.lost) this.seqUnknown = true
      this.lost = false
      this.seq++
      if (!this.seqUnknown) seq = this.seq
    }
    const observation: TouchObservation = {
      point: g.point,
      moving,
      ...seen.observation,
      ...(moved ? {} : { tapCount: g.tapCount }),
      ...(seq !== undefined ? { seq } : {}),
      ...(acted !== undefined ? { acted } : {}),
    }
    this.deps.send({ type: 'capture:touched', sessionId, requestId, observation })
  }
}
