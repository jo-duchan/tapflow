import { createLogger } from '@tapflowio/agent-core'
import type { CaptureLanded, CaptureTouched, TouchLanding } from '@tapflowio/protocol'
import type { AppObserver, AppTouch, AppTouchEnd, AppTouchReport } from './AppObserver.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { DispatchLog } from './DispatchLog.js'
import { landingOf, MAX_DISPATCH_LAG_MS, KEYBOARD_INHERIT_MS, pickDispatch, SPRINGBOARD, springBoardSurface, type GestureSpan } from './touchLanding.js'

const logger = createLogger('ios-agent')

// Pairing the app's touch-down reports with the gestures sent (record-time observation). Waited for from the touch's end,
// which comes 80 ms or more after its start. A report usually lands within a frame of the touch (one turn of the app's
// main queue, measured), but **the first touch in an app process is late**: it installs the observer's hooks and runs the
// screen's first hit test, and on iOS 27.0 (Mac mini, load 12–14) the app wrote it 762 ms after the down, 4 of 4 (#1296).
// At 500 ms that report was always missed and the step lost its observed name. 1.5 s, measured from the lift, is the
// same span as `TOUCH_REPORT_SKEW_MS`, which is measured from the down. Nothing waits on it: the input is acked before, and a
// late observation is applied where it arrives. Its cost is reads every `TOUCH_REPORT_POLL_MS` for a touch that never
// gets a report (one outside the app).
const TOUCH_REPORT_WAIT_MS = 1_500
// The app's verdict (`acted`) is written a second after the lift (app-observer.m `TFO_ACT_GRACE_MS`), later on a busy
// main queue: past this it is not waited for, and the gesture keeps the report it already has.
const TOUCH_END_WAIT_MS = 3_000
// Verdicts no pairing came for (a gesture whose down report was never paired) are not kept past this many.
const TOUCH_END_KEEP = 16

/** One touch across app processes: a seq restarts with each, so a verdict is kept and found by all three (CodeRabbit, #1168). */
const touchKey = (t: { bundle: string; seq: number; at: number }): string => `${t.bundle}:${t.seq}:${t.at}`
const TOUCH_REPORT_POLL_MS = 50
const TOUCH_REPORT_KEEP_MS = 5_000
const TOUCH_REPORT_SKEW_MS = 1_500
const TOUCH_REPORT_NEAR = 0.03
// How near a report's `down` is to a gesture's own to be that gesture's, whatever the app's delay: within 5 ms measured,
// so a misread clock that falls this near an old gesture by chance is rare (it then goes unpaired, not misnamed).
const TOUCH_DOWN_AGREE_MS = 30
// A recorded device whose dispatch log, once it has spoken, places none of this many gestures in a row has likely met an
// iOS that words the line differently: said once, since landings then simply stop, which is what they were before.
const LANDING_SILENT_WARN = 10
const TOUCH_STARTS_KEEP = 32

/** A touch or a pinch sent to a recorded device: its down, and its up once written; `paired` once a report was paired
 *  with it. */
export type Gesture = { x: number; y: number; paired?: boolean } & GestureSpan

/** A device whose touches are watched while a person is recorded (record-time observation). */
interface TouchWatch {
  since: number
  /** The gestures sent there, newest last. */
  starts: Gesture[]
  /** The app's touch-down reports not yet paired with a gesture, and its verdicts by touch. */
  reports: AppTouch[]
  ends: Map<string, AppTouchEnd>
  /** UIKit's dispatch log, for a relay that takes `capture:landed` (#1214); stopped with the watch. */
  landings: DispatchLog | null
  /** The last SpringBoard landing that was not its keyboard: the surface a SpringBoard field's keys type on. */
  lastSpringBoard?: { landed: TouchLanding; at: number }
  /** Gestures in a row the log placed nothing for, once it had spoken. */
  misses: number
}

export interface TouchRecorderDeps {
  app: Pick<AppUnderTest, 'current'>
  appObserver: Pick<AppObserver, 'isAway' | 'stopTouches' | 'takeTouches' | 'watchTouches'>
  /** UIKit's dispatch log for a device, one stream per watch; null reads nothing. */
  dispatchLog(udid: string): DispatchLog | null
  relayTakesLandings(): boolean
  /** What a pairing waits by. The caller notes a gesture's down and up by the same one. */
  clock(): number
  sleep(ms: number): Promise<void>
  send(message: CaptureLanded | CaptureTouched): void
}

/**
 * What each touch hit and where it landed, while a device is recorded: the gestures sent there, paired with the app's
 * own touch reports and with UIKit's dispatch log.
 *
 * **One per agent, keyed by device.** A watch begins with a recorded boot or an arm. It ends when turned off, by a
 * boot nobody records, and with the session, the device or the relay connection.
 */
export class TouchRecorder {
  private readonly watches = new Map<string, TouchWatch>()

  constructor(private readonly deps: TouchRecorderDeps) {}

  /**
   * Watch a device's touches, or stop: the watch, its landings and the app observer's reports. `keepWatch` keeps a watch
   * already on. `false` when it was turning on and `isStale` turned true midway: the watch is ended, unless a newer one
   * has replaced it.
   */
  async watch(deviceId: string, on: boolean, isStale: () => boolean, keepWatch: boolean): Promise<boolean> {
    // Where each touch lands, for a relay that takes it: read from outside the device, so a device already up (picked up
    // as it was, or from DeviceHub) is read the same as one a boot started.
    // A relay from before #1214 logs every `capture:landed` as unknown: read only for one that said it takes them.
    // A boot starts a new watch. Arming again (`keepWatch`) keeps one already on: it must not drop the downs a landing
    // is still being paired with.
    const current = keepWatch ? this.watches.get(deviceId) : undefined
    const landings = on && !current && this.deps.relayTakesLandings() ? this.deps.dispatchLog(deviceId) : null
    const watched: TouchWatch | null = !on ? null
      : current ?? { since: Date.now(), starts: [], reports: [], ends: new Map(), landings, misses: 0 }
    if (watched && watched !== current) this.replace(deviceId, watched)
    else if (!watched) this.end(deviceId)
    void landings?.start()
    await this.deps.appObserver.watchTouches(deviceId, on).catch((e: unknown) => {
      logger.warn('could not set the app observer\'s touch reports:', (e as Error).message)
    })
    // A teardown inside that write ran its stop first, and the late flag would leave the app reporting with nobody to
    // read it.
    if (on && isStale()) {
      // Its own stream, unless a newer boot has replaced the watch already.
      if (watched && this.watches.get(deviceId) === watched) this.end(deviceId)
      // The flag is the device's, not this request's: a newer boot's watch wrote it for itself and keeps it (CodeRabbit,
      // #1243 — a queued `capture:observe` is not ordered against a boot).
      if (!this.watches.get(deviceId)) await this.deps.appObserver.stopTouches(deviceId).catch(() => {})
      return false
    }
    return true
  }

  /** No more watch, and the app's reports off with what is on disk removed. Leaves a device not watched alone. */
  stop(deviceId: string): void {
    if (this.end(deviceId)) this.sweep(deviceId)
  }

  /** `stop`, with the reports turned off even where nothing was watched. */
  stopAndSweep(deviceId: string): void {
    this.end(deviceId)
    this.sweep(deviceId)
  }

  stopAll(): void {
    for (const deviceId of [...this.watches.keys()]) this.stop(deviceId)
  }

  /** The gesture that started last on a watched device. */
  lastGesture(deviceId: string): Gesture | undefined {
    return this.watches.get(deviceId)?.starts.at(-1)
  }

  /** Sends what the gesture `requestId` ended hit, and where it landed, as each becomes known. */
  record(sessionId: string, deviceId: string, requestId: string, gesture: Gesture): void {
    void this.pair(sessionId, deviceId, requestId, gesture)
    void this.place(sessionId, deviceId, requestId, gesture).catch((e: unknown) => {
      logger.warn('could not place a touch:', (e as Error).message)
    })
  }

  // What fails to stop is swept at the next boot's prepare.
  private sweep(deviceId: string): void {
    void this.deps.appObserver.stopTouches(deviceId).catch(() => {})
  }

  /**
   * Pair the app's report of a touch-down with the gesture `requestId` ended, and give it to the relay's capture. The
   * agent pairs them, not the relay: it sent the touch and the app reported it on this Mac's clock, where the relay may
   * run on another. Matched by the point (the same portrait space) and the time; waited for briefly, since the app
   * writes its report on the next turn of its main queue. A gesture with no report gets nothing, and Capture judges it
   * as before.
   */
  private async pair(sessionId: string, deviceId: string, requestId: string, start: Gesture): Promise<void> {
    const watch = this.watches.get(deviceId)
    if (!watch) return
    const bundle = this.deps.app.current(deviceId)
    const until = this.deps.clock() + TOUCH_REPORT_WAIT_MS
    for (;;) {
      // Taken before it is added: a concurrent pairing replaces nothing under it (the list is changed in place only).
      const taken = await this.deps.appObserver.takeTouches(deviceId).catch(() => [] as AppTouchReport[])
      // A boot that replaced the watch during the take owns what came off disk; this gesture's report went with the old.
      const current = this.watches.get(deviceId)
      if (current !== watch) { if (current) this.keep(current, taken); return }
      this.keep(watch, taken)
      // A report is kept while it is recent, or as old as this gesture: a long press's ends past the keep window.
      for (let k = watch.reports.length - 1; k >= 0; k--) {
        const r = watch.reports[k]!
        const stale = this.deps.clock() - r.at >= TOUCH_REPORT_KEEP_MS && r.at < start.down - TOUCH_REPORT_SKEW_MS
        if (stale || (bundle && r.bundle !== bundle)) watch.reports.splice(k, 1)
      }
      // The report nearest in time among those at the point: two quick taps at one spot must not trade reports. Timed by
      // when the touch happened (`down`), not when the app got it (`at`): a process's first touch reaches the app
      // hundreds of milliseconds late (#1296), past the down of a quick second tap at the same spot. A report goes only to
      // the gesture whose down is nearest that time, so with `down` this wait, long enough to overlap the next tap, never
      // takes the next tap's report, and the next tap never takes this one's. A report with no `down` (an app process
      // started with an older observer) is timed by `at`, and so is one whose `down` is after its `at`, or long before it and
      // no gesture's (a clock the observer misread): trusted, it would leave the report unpaired rather than paired by `at`.
      const near = (r: AppTouch, p: { x: number; y: number }) =>
        Math.abs(r.observation.point.x - p.x) < TOUCH_REPORT_NEAR && Math.abs(r.observation.point.y - p.y) < TOUCH_REPORT_NEAR
      // A misread clock is told from a late delivery by whether `down` is a gesture's (CodeRabbit, #1312): an app stalled
      // past the skew still got a `down` that agrees with the one the agent noted, which a misread does not.
      const timed = (r: AppTouch): r is AppTouch & { down: number } => r.down !== undefined && r.at - r.down >= 0
        && (r.at - r.down < TOUCH_REPORT_SKEW_MS || watch.starts.some((s) => near(r, s) && Math.abs(r.down! - s.down) < TOUCH_DOWN_AGREE_MS))
      const when = (r: AppTouch) => timed(r) ? r.down : r.at
      let i = -1
      // A gesture that began after the app got a report did not cause it (CodeRabbit, #1312): it neither takes the report
      // nor keeps it from the gesture that did. A start is noted as its down is written to the helper, so a report the
      // gesture caused always reaches the app after it (1.1–204 ms, measured).
      const began = (down: number, r: AppTouch) => down <= r.at
      // Timed by `at` alone, a report two unpaired gestures at its point began before is ambiguous: a first touch's report
      // received after the second tap's down is nearer the second by `at` (CodeRabbit, #1312). It goes to neither — an
      // unnamed step falls back to the tree or its point, a misnamed one is a wrong flow. One whose gesture before was
      // already paired, or alone at its point, still pairs by `at`.
      // Dropped once, and its rivals settled with it: left unpaired, they would make every later report at that point
      // ambiguous too, and a burst of taps there would name nothing (review of #1312).
      // Judged oldest first, as received: a report with one possible gesture claims it, so a later report in the same take
      // is not doubted over a gesture whose own report is already in hand.
      const claimed = new Set<object>()
      const rivals = (r: AppTouch) => watch.starts.filter((s) => !s.paired && !claimed.has(s) && began(s.down, r) && r.at - s.down < TOUCH_REPORT_SKEW_MS && near(r, s))
      for (const r of watch.reports.filter((r) => !timed(r)).sort((p, q) => p.at - q.at)) {
        const those = rivals(r)
        if (those.length === 1) claimed.add(those[0]!)
        if (those.length < 2) continue
        // All but the newest: its own report may still be on its way, past a later tap's down, and settled it would leave
        // that report to the later tap (re-review of #1312).
        const newest = those.reduce((a, b) => (b.down > a.down ? b : a))
        for (const s of those) if (s !== newest) s.paired = true
        watch.reports.splice(watch.reports.indexOf(r), 1)
      }
      watch.reports.forEach((r, k) => {
        if (!near(r, start) || !began(start.down, r)) return
        const d = Math.abs(when(r) - start.down)
        if (d >= TOUCH_REPORT_SKEW_MS) return
        // Strictly nearer: this gesture's own start is at `d` exactly, so it never excludes itself.
        if (watch.starts.some((s) => began(s.down, r) && near(r, s) && Math.abs(when(r) - s.down) < d)) return
        if (i < 0 || d < Math.abs(when(watch.reports[i]!) - start.down)) i = k
      })
      if (i >= 0) {
        start.paired = true
        const [report] = watch.reports.splice(i, 1)
        this.deps.send({ type: 'capture:touched', sessionId, requestId, observation: { ...report!.observation, seq: report!.seq } })
        await this.sendVerdict(sessionId, deviceId, requestId, report!)
        return
      }
      if (this.deps.clock() >= until || this.watches.get(deviceId) !== watch) return
      await this.deps.sleep(TOUCH_REPORT_POLL_MS)
      if (this.watches.get(deviceId) !== watch) return
    }
  }

  /**
   * A recorded gesture's down, in the timeline its report and its landing are paired by. Kept well past what a landing
   * waits for: a tap every 100 ms for `MAX_DISPATCH_LAG_MS` is 30, and one dropped from here is never placed.
   */
  noteDown(deviceId: string, x: number, y: number, down: number): void {
    const watch = this.watches.get(deviceId)
    if (!watch) return
    watch.starts.push({ x, y, down })
    if (watch.starts.length > TOUCH_STARTS_KEEP) watch.starts.shift()
  }

  /** A gesture the log could not place though it should have: said once at `LANDING_SILENT_WARN` in a row. */
  private missLanding(deviceId: string, watch: TouchWatch): void {
    if (++watch.misses === LANDING_SILENT_WARN) {
      logger.warn(`the dispatch log for ${deviceId} placed none of the last ${LANDING_SILENT_WARN} touches: its format or window names may have changed on this iOS`)
    }
  }

  /** The watch a boot sets, stopping the stream of the one it replaces: a device picked up again must not read twice. */
  private replace(deviceId: string, watch: TouchWatch): void {
    const old = this.watches.get(deviceId)
    if (old !== watch) old?.landings?.stop()
    this.watches.set(deviceId, watch)
  }

  /** No watch for the device any more, and its stream stopped. Whether there was one. */
  private end(deviceId: string): boolean {
    const old = this.watches.get(deviceId)
    if (!old) return false
    this.watches.delete(deviceId)
    old.landings?.stop()
    return true
  }

  /**
   * Where the gesture `requestId` ended went down (#1214), from UIKit's dispatch log: the first event delivered for it,
   * named by the process and the window that took it (`pickDispatch`, `landingOf`). Waited for up to the longest lag
   * measured, sent as soon as it is known, and not at all when it is not — a step without a landing is judged as before.
   */
  private async place(sessionId: string, deviceId: string, requestId: string, span: Gesture): Promise<void> {
    const watch = this.watches.get(deviceId)
    const log = watch?.landings
    if (!watch || !log) return
    const until = span.down + MAX_DISPATCH_LAG_MS
    for (;;) {
      if (this.watches.get(deviceId) !== watch) return
      const i = watch.starts.indexOf(span)
      if (i < 0) return
      const pick = pickDispatch(log.lines(), watch.starts, i)
      if (pick.kind === 'found') {
        span.first = pick.line.at
        const bundle = await log.bundleOf(pick.line.image)
        if (!bundle) { this.missLanding(deviceId, watch); return }
        const target = this.deps.app.current(deviceId)
        const surface = bundle === SPRINGBOARD ? springBoardSurface(pick.line.window) : null
        // Asked only where it decides something, and directly: a read through the observer can wait behind others.
        // As the app was when the touch was delivered, not when this asks: Home pressed meanwhile is not the alert's.
        const away = surface === 'alert' || surface === 'keyboard'
          ? (target ? await this.deps.appObserver.isAway(deviceId, target, pick.line.at).catch(() => false) : true)
          : false
        // The landing before this one in time, whichever gesture finished placing first.
        const last = watch.lastSpringBoard
        const age = last ? pick.line.at - last.at : -1
        const previous = last && age >= 0 && age <= KEYBOARD_INHERIT_MS ? last.landed : undefined
        const landed = landingOf(bundle, pick.line.window, { ...(target ? { target } : {}), away, ...(previous ? { previous } : {}) })
        if (landed && bundle === SPRINGBOARD && surface !== 'keyboard' && !(last && last.at > pick.line.at)) {
          watch.lastSpringBoard = { landed, at: pick.line.at }
        }
        // A SpringBoard window not in the table is what a renamed one looks like; one placed nowhere on purpose (its
        // keyboard over the app, an app with no target known) is not.
        if (landed) watch.misses = 0
        else if (bundle === SPRINGBOARD && surface === null) this.missLanding(deviceId, watch)
        if (landed && this.watches.get(deviceId) === watch) this.deps.send({ type: 'capture:landed', sessionId, requestId, landed })
        return
      }
      if (Date.now() >= until) {
        if (pick.kind === 'none' && log.attached) this.missLanding(deviceId, watch)
        return
      }
      await this.deps.sleep(TOUCH_REPORT_POLL_MS)
    }
  }

  /**
   * Down reports into the list the pairings read, verdicts by seq; verdicts nobody came for are kept to a few. A down
   * report from before the watch began is a gesture of the boot it replaced, taken off disk across it: kept, a gesture
   * of the new boot at the same spot could pair with it before its own report lands (CodeRabbit, #1168).
   */
  private keep(watch: TouchWatch, taken: AppTouchReport[]): void {
    for (const r of taken) {
      if ('end' in r) watch.ends.set(touchKey(r), r)
      else if (r.at >= watch.since) watch.reports.push(r)
    }
    for (const seq of watch.ends.keys()) {
      if (watch.ends.size <= TOUCH_END_KEEP) break
      watch.ends.delete(seq)
    }
  }

  /**
   * The app's verdict on the paired touch, matched by its seq (not by point and time: two quick taps at one spot are
   * told apart exactly), sent as the same report with `acted` — the relay keeps the later. A verdict that says nothing
   * (unknown) or never comes sends nothing more.
   */
  private async sendVerdict(sessionId: string, deviceId: string, requestId: string, report: AppTouch): Promise<void> {
    const until = Date.now() + TOUCH_END_WAIT_MS
    for (;;) {
      const watch = this.watches.get(deviceId)
      if (!watch) return
      // A seq starts again with each app process: the bundle and the down's time are what tell this touch from another.
      const end = watch.ends.get(touchKey(report))
      if (end) {
        watch.ends.delete(touchKey(report))
        if (end.acted !== undefined) this.deps.send({ type: 'capture:touched', sessionId, requestId, observation: { ...report.observation, seq: report.seq, acted: end.acted } })
        return
      }
      if (Date.now() >= until) return
      await this.deps.sleep(TOUCH_REPORT_POLL_MS)
      // Ended during the wait (a disconnect, a shutdown): nothing is left to read reports for, and a take now would drain
      // them from under whoever watches the device next.
      if (!this.watches.get(deviceId)) return
      const taken = await this.deps.appObserver.takeTouches(deviceId).catch(() => [] as AppTouchReport[])
      // Into the watch current now: a boot during the wait replaced it, and what was taken off disk is the new one's
      // (CodeRabbit, #1168). With none left, they go as they would at teardown.
      const current = this.watches.get(deviceId)
      if (current) this.keep(current, taken)
    }
  }
}
