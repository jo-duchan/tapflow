import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FieldReadReason, FocusedField, KeyboardState, ObservedElement, TouchObservation } from '@tapflowio/protocol'
import { fromFramePoint } from '@tapflowio/protocol/screen'
import { toFocusedField, toKeyboardState } from './XCUITreeReader.js'

/**
 * The app observer's host side: asks the code inside the app under test (`src/app-observer.m`, linked into the nethook
 * dylib) for the soft keyboard and the focused field, which Flow Capture reads after a person's inputs (#1135).
 *
 * The XCUITest runner used to answer these, and an attached runner made a busy SwiftUI app visibly lag with no query
 * running; the observer reads the same things with no accessibility client at all. It answers in the runner's own
 * shapes, so `toKeyboardState` and `toFocusedField` read both. The rules are in AGENTS.md, "App observer".
 *
 * A request is a nonce and the bundle asked about, on two lines, written by rename to `request` in
 * `/tmp/tapflow-observe-<udid>` (0700): the host's /tmp is the simulator's, so the app sees it with no process started
 * on either side (3-4 ms measured, against 441 ms for a `simctl spawn` per request). Every app observed since the boot
 * watches the same directory, and one behind the app now asked about can still answer for a few seconds (measured on
 * iOS 27.0), so only the app named answers. The answer is `<nonce>.json` (0600) in the same directory, read and removed
 * here; one whose nonce or bundle is not the one asked is dropped.
 */
export type ObserverRead =
  /** `insert`: this observer types on request (#1404), as `insert` does. Absent from one injected before it could. */
  | { kind: 'answer'; keyboard: unknown; field: unknown; insert?: boolean }
  /** The app left the foreground (its background marker) or has no process: the runner's "not in front". */
  | { kind: 'away' }
  /** The app is running and did not answer: not judged. */
  | { kind: 'silent' }

export type ObserverTreeRead =
  /** `reach`: this observer answers `reach` requests (#1505 PR C). Absent from one injected before it could. */
  | { kind: 'answer'; nodes: unknown; orientation: unknown; pid: number; reach?: true }
  | { kind: 'declined'; why: string; pid: number }
  | { kind: 'away' }
  /** The app was asked and did not answer by the deadline. */
  | { kind: 'silent' }
  /** Not asked (a read waited in line past the relay's patience, or the request could not be written), or answered with
   *  something that is not a tree: says nothing about whether the app answers. */
  | { kind: 'unanswered' }

/** Where touches meant for the targets land, as the app judged them (`tfo_reach_answer`): one entry per target, each
 *  a `ReachResult` or `{state: 'runner'}` for one the runner must answer; or the whole request declined. */
export type ObserverReachRead =
  | { kind: 'answer'; results: unknown[]; pid: number }
  | { kind: 'declined'; why: string; pid: number }
  | { kind: 'away' }
  | { kind: 'silent' }
  | { kind: 'unanswered' }

export interface ObserverHost {
  /** Whether the app has a process on the device (`launchctl list`). Asked only when no answer came at once. */
  appRunning(udid: string, bundleId: string): Promise<boolean>
  /** The pid of the app's process now, or null. Without it, no process is taken as the one a launch recorded. */
  appPid?(udid: string, bundleId: string): Promise<number | null>
}

export interface AppObserverOptions {
  root?: string
  /** How long to wait for an answer. The observer itself waits up to 1 s for an app still coming up to be active. */
  deadlineMs?: number
  /** The same, for the first tree of a process the agent launched and whose observer loaded (`tree`). */
  launchDeadlineMs?: number
  /** How often an app awaited that long is checked to be still there. */
  launchRecheckMs?: number
  pollMs?: number
  /** How long after giving up an answer that lands late is removed. */
  lateAnswerMs?: number
  /** How long a read may wait behind others before it is answered unknown without asking. */
  staleQueueMs?: number
  /** How long an answer is waited for before the device is also asked whether the app has a process at all. */
  processCheckMs?: number
  /** How often `awaitAnswer` looks for its answer. */
  awaitPollMs?: number
  nonce?: () => bigint
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * How long the first tree after a launch is awaited once the app's observer has loaded, which says the app will answer
 * when it is up. The XCUITest runner reads the same app and waits for it too. Ice Cubes on a MacBook (iOS 26.5)
 * answers 2.0-2.6 s after it was asked, and giving up at 1.5 s for the runner took 3.4 s and more. On a Mac mini (iOS
 * 27.0, the sample apps) the first tree took 3.7 s on average at 1.5 s, 3.2 s at this and 3.1 s at 8 s. With the process
 * check that follows a silence (about 0.33 s) it stays under `STALE_QUEUE_MS`, past which the reads behind it go unasked.
 */
const LAUNCH_DEADLINE_MS = 3_600
/** How often an app awaited that long is checked to be still running and in front. */
const LAUNCH_RECHECK_MS = 1_000

/** An answer this old has no reader: its request was taken back. Holds a non-secure value, so it does not stay. */
const STRAY_ANSWER_MS = 5_000
/** The longest an answer can trail its request: a request under 2 s old answered at start, after up to 1 s of waiting,
 *  then a web view's page asked for at least 100 ms more (app-observer.m `TFO_WEB_ANSWER_MIN_MS`). */
const LATE_ANSWER_MS = 3_500
/** A read queued longer than this is one the relay (`FIELD_READ_TIMEOUT_MS`, 5 s) has given up on. */
const STALE_QUEUE_MS = 4_000
/**
 * An app in front answers in 3-4 ms (measured), so one silent this long may have no process: an app installed and not yet
 * opened, while the person is on the home screen. Asked then rather than after the deadline, since `launchctl list` takes
 * 0.29-0.36 s (measured, iOS 26.5) and the deadline 1.5 s: a read on the home screen took ~2 s, longer than a person takes
 * between two taps there, and Capture's default range, which needs a read asked after each step ends to place the next
 * on the home screen, kept the home-screen taps before the icon tap.
 */
const PROCESS_CHECK_MS = 50
/** Nothing waits on `awaitAnswer`, so it looks less often than a read does. */
const AWAIT_POLL_MS = 50
/** `awaitAnswer`'s request is written again this often: a process that starts meanwhile answers one only while it is
 *  under 2 s old (app-observer.m, `tfo_install`). A process that has answered it already drops the repeat. */
const AWAIT_REWRITE_MS = 1_000

/** An insert request or claim this old was given up on by an agent that went away: it holds the text, so it goes. */
const STRAY_INSERT_MS = 30_000

/** How long a finger on a switch is kept down for the app to take hold of it. An app on the efficiency cores alone took
 *  0.05-0.22 s, and up to 0.78 s while it was also opening a screen (iOS 26.5). */
const SWITCH_EXPIRY_MS = 2_000
/** How long after the finger went down the app has to say it got the touch. Counted from the down, since a person's
 *  contact is already part of it: past 0.5 s a touch on anything but a switch is a long press. */
const LIFT_ANSWER_BY_MS = 400
/** An app is left unasked after a silence only when it had this long to answer. */
const LIFT_SILENT_MS = 200
/** The app's time for a touch-down is worked out from the event's time since boot: it can read a little before ours. */
const SWITCH_DOWN_SLACK_MS = 10

/** What `insert` came to. `answered`: the app's word. `not-taken`: taken back before the app claimed it, so nothing was
 *  typed. `claimed`: the app took it and did not answer in time, so it may still be typed — never sent again. */
export type InsertOutcome =
  | { kind: 'answered'; result: 'inserted' | 'refused' | 'unsupported'; landed?: 'exact' | 'changed' | 'unchanged' }
  | { kind: 'not-taken' }
  | { kind: 'claimed' }
  /** Never sent: the request could not be written, or its marker key could not follow it. Nothing reached the app. */
  | { kind: 'not-sent' }

const INSERT_RESULTS = new Set(['inserted', 'refused', 'unsupported'])
const INSERT_LANDED = new Set(['exact', 'changed', 'unchanged'])

const randomNonce = (): bigint => (randomBytes(8).readBigUInt64BE() >> 1n) + 1n

export class AppObserver {
  private readonly root: string
  private readonly deadlineMs: number
  private readonly launchDeadlineMs: number
  private readonly launchRecheckMs: number
  private readonly pollMs: number
  private readonly lateAnswerMs: number
  private readonly staleQueueMs: number
  private readonly processCheckMs: number
  private readonly awaitPollMs: number
  private readonly nonce: () => bigint
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  // One request at a time per device: the observer answers the request it reads, and a second written before the
  // first is answered would replace it — a keyboard probe and a field read are often asked together.
  private readonly queues = new Map<string, Promise<unknown>>()
  /** The processes per device whose first tree is behind them, answered or given up on, since its boot. All of them, not
   *  the last: launching an app that still runs brings the same process forward (CodeRabbit, #1546). */
  private readonly firstTreeDone = new Map<string, Set<number>>()
  /** The app per device that answers `lift`, as its last tree said. */
  private readonly answersLift = new Map<string, string>()
  private readonly touchTakes = new Map<string, Promise<AppTouchReport[]>>()

  constructor(private readonly host: ObserverHost, opts: AppObserverOptions = {}) {
    this.root = opts.root ?? '/tmp'
    this.deadlineMs = opts.deadlineMs ?? 1_500
    this.launchDeadlineMs = opts.launchDeadlineMs ?? LAUNCH_DEADLINE_MS
    this.launchRecheckMs = opts.launchRecheckMs ?? LAUNCH_RECHECK_MS
    this.pollMs = opts.pollMs ?? 5
    this.lateAnswerMs = opts.lateAnswerMs ?? LATE_ANSWER_MS
    this.staleQueueMs = opts.staleQueueMs ?? STALE_QUEUE_MS
    this.processCheckMs = opts.processCheckMs ?? PROCESS_CHECK_MS
    this.awaitPollMs = opts.awaitPollMs ?? AWAIT_POLL_MS
    this.nonce = opts.nonce ?? randomNonce
    this.now = opts.now ?? Date.now
    // Unref'd: only `awaitAnswer` and `awaitSwitch` sleep with it, and an agent that is done does not stay up for them.
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => { setTimeout(r, ms).unref() }))
  }

  dir(udid: string): string {
    return join(this.root, `tapflow-observe-${udid}`)
  }

  /**
   * The directory, made 0700 and emptied of answers and requests: at each boot, before the app can be launched, so
   * nothing a previous boot or process left is read as this one's. The background marker stays: a device picked up again
   * may hold the app suspended behind the home screen, which cannot answer, and the marker is what says so. A new app
   * process clears the marker itself, and it is matched against the bundle asked about. A path that is not a plain
   * directory (a symlink) is removed rather than followed.
   */
  async prepare(udid: string): Promise<void> {
    this.firstTreeDone.delete(udid)
    this.answersLift.delete(udid)
    const dir = this.dir(udid)
    const st = await lstat(dir).catch(() => undefined)
    if (st && (!st.isDirectory() || st.isSymbolicLink())) await rm(dir, { force: true, recursive: true })
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // `mkdir` leaves one that already exists as it was: one a previous run left 0755 would stay readable by anyone.
    await chmod(dir, 0o700)
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (name !== 'background') await rm(join(dir, name), { force: true })
    }
  }

  /** Whether the app reports each touch-down (record-time observation): the `touches` file app-observer.m looks for. */
  async watchTouches(udid: string, on: boolean): Promise<void> {
    const flag = join(this.dir(udid), 'touches')
    if (on) await writeFile(flag, '', { mode: 0o600 })
    else await rm(flag, { force: true })
  }

  /**
   * Touch reports off and any left on disk removed: for a device the agent no longer records, or one an earlier agent
   * left reporting (it stopped while the device ran). The reports name what a person touched; nothing else sweeps them.
   */
  async stopTouches(udid: string): Promise<void> {
    const dir = this.dir(udid)
    await rm(join(dir, 'touches'), { force: true })
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (TOUCH_FILE.test(name) || /^touch-\d+(-end)?\.json\.tmp$/.test(name)) await rm(join(dir, name), { force: true })
    }
  }

  /**
   * Resolves when the finger that went down at `downAt` may lift. `UISwitch` flips only when its own recogniser began
   * before the lift, and a busy app begins it after `MIN_CONTACT_MS`: the tap was then delivered and ignored (#1537).
   *
   * The app is asked whether it got the touch, since one that busy may not have; not in line with the reads, which would
   * keep the finger down for a tree. Any touch but one on a switch lifts on that answer (`none`), a system alert's too.
   * Asked only of an app whose last tree said it answers this, until it lets one pass (gone, or stuck): `unseen`.
   */
  async awaitSwitch(
    udid: string, bundleId: string, downAt: number, stillDown: () => boolean = () => true,
  ): Promise<'none' | 'held' | 'expired' | 'unseen'> {
    const dir = this.dir(udid)
    if (this.answersLift.get(udid) !== bundleId || await this.markedAway(dir, bundleId)) return 'none'
    const nonce = this.nonce().toString()
    const request = `${nonce}\n${bundleId}\n${downAt}`
    const answer = join(dir, `${nonce}.json`)
    const asked = this.now()
    try {
      await writeFile(join(dir, 'lift.tmp'), request, { mode: 0o600 })
      await rename(join(dir, 'lift.tmp'), join(dir, 'lift'))
      // periodic: ios-lift-wait
      for (;;) {
        // The answer first: the app writes `switch` before it answers, so none by then is no switch.
        const answered = await lstat(answer).then(() => true, () => false)
        const on = parse(await readFile(join(dir, 'switch'), 'utf8').catch(() => ''))
        // Lifted meanwhile (the next touch, a cancel): the app's silence says nothing, as the next ask replaced this one.
        if (!stillDown()) return 'none'
        const waited = this.now() - asked
        if (typeof on?.['down'] === 'number' && on['down'] >= downAt - SWITCH_DOWN_SLACK_MS) {
          if (on['held'] === true) return 'held'
          if (waited >= SWITCH_EXPIRY_MS) return 'expired'
        } else if (answered) {
          return 'none'
        } else if (this.now() - downAt >= LIFT_ANSWER_BY_MS) {
          if (waited >= LIFT_SILENT_MS) this.answersLift.delete(udid)
          return 'unseen'
        }
        await this.sleep(this.pollMs)
      }
    } catch {
      return 'none'   // no directory: the device was not prepared
    } finally {
      // Taken back, or a process started later answers it. An answer still on its way is swept by a later read.
      void readFile(join(dir, 'lift'), 'utf8').then((now) => { if (now === request) return unlink(join(dir, 'lift')) }).catch(() => undefined)
      void unlink(answer).catch(() => undefined)
    }
  }

  /**
   * The touch-downs the app reported since the last call, oldest first. Each file is read once and removed; one that
   * cannot be read is dropped. Stray ones a reader never came for are swept with the answers (5 s), as they name what
   * a person touched.
   */
  takeTouches(udid: string): Promise<AppTouchReport[]> {
    // One take at a time per device: each gesture's pairing takes on its own, and two takes in flight together both
    // read a report before either removed it, so one touch could be paired with two gestures (CodeRabbit, #1166).
    const next = (this.touchTakes.get(udid) ?? Promise.resolve()).catch(() => undefined).then(() => this.takeTouchFiles(udid))
    this.touchTakes.set(udid, next)
    void next.finally(() => { if (this.touchTakes.get(udid) === next) this.touchTakes.delete(udid) }).catch(() => undefined)
    return next
  }

  private async takeTouchFiles(udid: string): Promise<AppTouchReport[]> {
    const dir = this.dir(udid)
    const out: AppTouchReport[] = []
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const m = TOUCH_FILE.exec(name)
      if (!m) continue
      const text = await readFile(join(dir, name), 'utf8').catch(() => undefined)
      await unlink(join(dir, name)).catch(() => undefined)
      const body = text === undefined ? undefined : parse(text)
      const touch = m[1] ? touchEndOf(body) : touchOf(body)
      if (touch) out.push(touch)
    }
    // A touch's down report before its verdict, whatever order the directory lists them in.
    return out.sort((a, b) => a.seq - b.seq || Number('end' in a) - Number('end' in b))
  }

  read(udid: string, bundleId: string): Promise<ObserverRead> {
    const before = this.queues.get(udid) ?? Promise.resolve()
    const queuedAt = Date.now()
    // Behind reads on an app that stopped answering, a read can wait longer than the relay does (5 s): asked then, its
    // answer has no reader and only holds up the reads behind it, which the app may answer again.
    const next = before.catch(() => undefined)
      .then(() => (Date.now() - queuedAt > this.staleQueueMs ? { kind: 'silent' as const } : this.ask(udid, bundleId)))
    this.queues.set(udid, next)
    void next.finally(() => { if (this.queues.get(udid) === next) this.queues.delete(udid) }).catch(() => undefined)
    return next
  }

  /**
   * The app's UI tree, from XCUITest's own snapshot taken inside the app (#1505), in line with the reads on this device.
   * `answer` carries the nodes, the scene's orientation and the answering pid; `declined` is the app saying this read is
   * the runner's (inactive under a system alert, no snapshot, content in another process), with its reason.
   *
   * `launchedPid`: the process the agent launched. Its first tree is awaited longer when its observer loaded.
   */
  tree(udid: string, bundleId: string, launchedPid?: number): Promise<ObserverTreeRead> {
    const before = this.queues.get(udid) ?? Promise.resolve()
    const queuedAt = Date.now()
    const next = before.catch(() => undefined).then(async (): Promise<ObserverTreeRead> => {
      if (Date.now() - queuedAt > this.staleQueueMs) return { kind: 'unanswered' }
      // Judged here, behind the reads in line: one of them may have been the first.
      const first = launchedPid !== undefined && !this.firstTreeDone.get(udid)?.has(launchedPid) ? launchedPid : undefined
      const got = await this.exchange(udid, bundleId, 'tree:', undefined, first)
      if (first !== undefined && (got.kind === 'body' || got.kind === 'silent')) {
        this.firstTreeDone.set(udid, (this.firstTreeDone.get(udid) ?? new Set()).add(first))
      }
      if (got.kind === 'unsent' || got.kind === 'foreign') return { kind: 'unanswered' }
      if (got.kind !== 'body') return got
      const pid = got.body['pid']
      const tree = got.body['tree'] as Record<string, unknown> | undefined
      if (typeof pid !== 'number' || typeof tree !== 'object' || tree === null) return { kind: 'unanswered' }
      if (got.body['lift'] === 1) this.answersLift.set(udid, bundleId)
      if (typeof tree['why'] === 'string') return { kind: 'declined', why: tree['why'], pid }
      return { kind: 'answer', nodes: tree['nodes'], orientation: tree['orientation'], pid, ...(got.body['reach'] === 1 ? { reach: true as const } : {}) }
    })
    this.queues.set(udid, next)
    void next.finally(() => { if (this.queues.get(udid) === next) this.queues.delete(udid) }).catch(() => undefined)
    return next
  }

  /**
   * Wait for an app that let a tree request pass in silence to answer one, for up to `expiryMs`, while its reads go
   * elsewhere. A busy app answers the request it finds once its main thread is free, so its answer is what says it can be
   * asked again: no guess at how long it needs (after a launch with app accessibility on, 1.6–2.2 s on iOS 27.0 against
   * 0.5–1.0 s on 26.5, measured idle). The answer itself is dropped: the screen has moved on.
   *
   * It holds up no other read. Those are written over its request, so it writes the request again behind them, in line.
   */
  async awaitAnswer(udid: string, bundleId: string, signal: AbortSignal, expiryMs: number): Promise<'answered' | 'expired' | 'stopped'> {
    const dir = this.dir(udid)
    const nonce = this.nonce().toString()
    const request = `tree:${nonce}\n${bundleId}`
    const answer = join(dir, `${nonce}.json`)
    const until = this.now() + expiryMs
    let wroteAt = -Infinity
    try {
      // periodic: ios-tree-answer-wait
      while (!signal.aborted) {
        const text = await readFile(answer, 'utf8').catch(() => undefined)
        const body = text === undefined ? undefined : parse(text)
        if (body && body['nonce'] === nonce && body['bundle'] === bundleId) return 'answered'
        if (this.now() >= until) return 'expired'
        if (this.now() - wroteAt >= AWAIT_REWRITE_MS || (await readFile(join(dir, 'request'), 'utf8').catch(() => undefined)) !== request) {
          await this.inLine(udid, async () => {
            // Answered while this waited in line: written again now, it would cost the app a second snapshot.
            if (signal.aborted || await lstat(answer).catch(() => undefined)) return
            wroteAt = this.now()
            await writeFile(join(dir, 'request.tmp'), request, { mode: 0o600 })
            await rename(join(dir, 'request.tmp'), join(dir, 'request'))
          }).catch(() => undefined)   // no directory: nothing can answer, and it expires
        }
        await this.sleep(this.awaitPollMs)
      }
      return 'stopped'
    } finally {
      // In line, so a read's request is not taken for this one's between its write and its answer.
      await this.inLine(udid, () => this.takeBack(dir, request)).catch(() => undefined)
      await unlink(answer).catch(() => undefined)
      setTimeout(() => { void unlink(answer).catch(() => undefined) }, this.lateAnswerMs).unref()
    }
  }

  /** `work` behind the requests already in line on this device, and ahead of the ones that come after. */
  private inLine<T>(udid: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(udid) ?? Promise.resolve()).catch(() => undefined).then(work)
    this.queues.set(udid, next)
    void next.finally(() => { if (this.queues.get(udid) === next) this.queues.delete(udid) }).catch(() => undefined)
    return next
  }

  /**
   * Where touches meant for `targets` land, judged inside the app (#1505 PR C), in line with the reads on this device.
   * The targets go in `reach.<nonce>.json` (0600) beside the request, written before it, since a request is two lines;
   * they hold labels, so the file goes whatever the outcome — the app removes it when it reads it, and this when the
   * answer comes or the request is given up on.
   */
  reach(udid: string, bundleId: string, targets: readonly unknown[]): Promise<ObserverReachRead> {
    const before = this.queues.get(udid) ?? Promise.resolve()
    const queuedAt = Date.now()
    const next = before.catch(() => undefined).then(async (): Promise<ObserverReachRead> => {
      if (Date.now() - queuedAt > this.staleQueueMs) return { kind: 'unanswered' }
      const body = JSON.stringify(targets)
      const got = await this.exchange(udid, bundleId, 'reach:', (nonce) => ({ name: `reach.${nonce}.json`, body }))
      if (got.kind === 'unsent' || got.kind === 'foreign') return { kind: 'unanswered' }
      if (got.kind !== 'body') return got
      const pid = got.body['pid']
      const reach = got.body['reach'] as Record<string, unknown> | undefined
      if (typeof pid !== 'number' || typeof reach !== 'object' || reach === null) return { kind: 'unanswered' }
      if (typeof reach['why'] === 'string') return { kind: 'declined', why: reach['why'], pid }
      const results = reach['results']
      if (!Array.isArray(results)) return { kind: 'unanswered' }
      return { kind: 'answer', results, pid }
    })
    this.queues.set(udid, next)
    void next.finally(() => { if (this.queues.get(udid) === next) this.queues.delete(udid) }).catch(() => undefined)
    return next
  }

  private async ask(udid: string, bundleId: string): Promise<ObserverRead> {
    const got = await this.exchange(udid, bundleId, '')
    if (got.kind === 'unsent' || got.kind === 'foreign') return { kind: 'silent' }
    if (got.kind !== 'body') return got
    const body = got.body
    return { kind: 'answer', keyboard: body['keyboard'], field: body['field'], ...(body['insert'] === 1 ? { insert: true } : {}) }
  }

  /**
   * One request, `<prefix><nonce>` and the bundle, and its answer: the body when its nonce and bundle are the ones asked.
   * `silent` only when the app was asked and the deadline passed; `unsent` when nothing was asked, `foreign` when what
   * came back was not this request's answer.
   */
  private async exchange(
    udid: string, bundleId: string, prefix: string, attach?: (nonce: string) => { name: string; body: string }, launchedPid?: number,
  ): Promise<{ kind: 'body'; body: Record<string, unknown> } | { kind: 'away' } | { kind: 'silent' } | { kind: 'unsent' } | { kind: 'foreign' }> {
    if (!attach) return this.exchangeOnce(udid, bundleId, prefix, undefined, launchedPid)
    let attached: string | undefined
    try {
      return await this.exchangeOnce(udid, bundleId, prefix, (nonce) => {
        const a = attach(nonce)
        attached = join(this.dir(udid), a.name)
        return a
      })
    } finally {
      if (attached) {
        await rm(attached, { force: true })
        await rm(`${attached}.tmp`, { force: true })
      }
    }
  }

  private async exchangeOnce(
    udid: string, bundleId: string, prefix: string, attach: ((nonce: string) => { name: string; body: string }) | undefined,
    launchedPid?: number,
  ): Promise<{ kind: 'body'; body: Record<string, unknown> } | { kind: 'away' } | { kind: 'silent' } | { kind: 'unsent' } | { kind: 'foreign' }> {
    if (!bundleId) return { kind: 'unsent' }
    const dir = this.dir(udid)
    // Behind the home screen or another app: a suspended app cannot answer, and waiting out the deadline would only
    // make every read there slow.
    if (await this.markedAway(dir, bundleId)) return { kind: 'away' }
    // An answer that came after its asker gave up has no reader; it holds a value, so it does not wait for the next
    // timeout to be cleared.
    await this.takeBack(dir, '')
    const nonce = this.nonce().toString()
    const request = `${prefix}${nonce}\n${bundleId}`
    const answer = join(dir, `${nonce}.json`)
    try {
      if (attach) {
        const a = attach(nonce)
        await writeFile(join(dir, `${a.name}.tmp`), a.body, { mode: 0o600 })
        await rename(join(dir, `${a.name}.tmp`), join(dir, a.name))
      }
      await writeFile(join(dir, 'request.tmp'), request, { mode: 0o600 })
      await rename(join(dir, 'request.tmp'), join(dir, 'request'))
    } catch {
      return { kind: 'unsent' }   // no directory: the device was not prepared (an older boot path)
    }
    const asked = Date.now()
    let deadline = asked + this.deadlineMs
    let recheckAt = Infinity
    let rechecking = false
    // Whether the app has a process, asked once an answer is late; a failed ask counts as running, so it is not judged away.
    let running: Promise<boolean> | undefined
    let runningNow: boolean | undefined
    for (;;) {
      const text = await readFile(answer, 'utf8').catch(() => undefined)
      if (text !== undefined) {
        await unlink(answer).catch(() => undefined)
        // The request too: one left behind is answered again by a process started within 2 s, into a file nobody reads.
        await this.takeBack(dir, request)
        const body = parse(text)
        if (body && body['nonce'] === nonce && body['bundle'] === bundleId) return { kind: 'body', body }
        return { kind: 'foreign' }
      }
      if (runningNow === false) break
      if (Date.now() >= deadline) {
        if (recheckAt !== Infinity || launchedPid === undefined || !(await this.observerIn(dir, bundleId, launchedPid))) break
        deadline = asked + this.launchDeadlineMs
        recheckAt = Date.now()
      }
      // An app that crashes as it comes up, or is sent away, is not worth the longer wait. Nor is another process of it
      // (reopened from its icon): the `started` file speaks for the launched one only (CodeRabbit, #1546).
      if (Date.now() >= recheckAt) {
        recheckAt = Date.now() + this.launchRecheckMs
        if (await this.markedAway(dir, bundleId)) { runningNow = false; break }
        // One at a time: a lookup can outlast the interval on a busy host (CodeRabbit, #1546).
        if (!rechecking) {
          rechecking = true
          void this.host.appPid?.(udid, bundleId).then((pid) => {
            rechecking = false
            if (pid === null) runningNow = false
            else if (pid !== launchedPid) deadline = 0
          }, () => { rechecking = false /* not known: waited for as before */ })
        }
      }
      if (!running && Date.now() - asked >= this.processCheckMs) {
        // An app sent to the background since the check before the request: its marker is as good as no process.
        if (await this.markedAway(dir, bundleId)) { runningNow = false; break }
        running = this.host.appRunning(udid, bundleId).catch(() => true)
        void running.then((r) => { runningNow = r })
      }
      // periodic: ios-first-tree-wait
      await new Promise((r) => setTimeout(r, this.pollMs))
    }
    // Given up on: the request is taken back, so an app that starts later does not answer it into a file nobody reads,
    // and an answer already on its way (an app that read the nonce and waited to become active, up to 1 s) is removed
    // when it lands.
    await this.takeBack(dir, request)
    setTimeout(() => { void unlink(answer).catch(() => undefined) }, this.lateAnswerMs).unref()
    if (runningNow === false) return { kind: 'away' }
    if (await this.markedAway(dir, bundleId)) return { kind: 'away' }
    // Asked again rather than reusing the early check's yes: the app may have quit since, without a background marker
    // (CodeRabbit on #1182). Only a no is kept from it, and that one ended the wait above.
    return (await this.host.appRunning(udid, bundleId).catch(() => true)) ? { kind: 'silent' } : { kind: 'away' }
  }

  /**
   * Ask the app to insert `text` into its focused field (#1404), in line with the reads on this device. The request is
   * `insert.<bundle>.<nonce>`; app-observer.m claims it by renaming it before doing anything, so a take-back here (an
   * unlink of the same name) and the claim cannot both succeed: given up on, the request was either never applied
   * (`not-taken`) or is the app's (`claimed`). The text is on disk until the claim, 0600 in the 0700 directory.
   *
   * The app applies it when `signal` reaches it — the agent's marker key, sent after the request is written, so it is
   * handled after every key sent before it. `signal` answering false (no channel) takes the request back at once.
   */
  insert(udid: string, bundleId: string, text: string, replace: boolean, deadlineMs: number, signal: () => boolean): Promise<InsertOutcome> {
    const before = this.queues.get(udid) ?? Promise.resolve()
    const next = before.catch(() => undefined).then(() => this.askInsert(udid, bundleId, text, replace, deadlineMs, signal))
    this.queues.set(udid, next)
    void next.finally(() => { if (this.queues.get(udid) === next) this.queues.delete(udid) }).catch(() => undefined)
    return next
  }

  private async askInsert(udid: string, bundleId: string, text: string, replace: boolean, deadlineMs: number, signal: () => boolean): Promise<InsertOutcome> {
    // A bundle id names the file: one that could leave the directory is not asked.
    if (!bundleId || /[/\\\0]/.test(bundleId)) return { kind: 'not-sent' }
    const dir = this.dir(udid)
    await this.takeBack(dir, '')
    const nonce = this.nonce().toString()
    const name = join(dir, `insert.${bundleId}.${nonce}`)
    const answer = join(dir, `${nonce}.json`)
    try {
      await writeFile(`${name}.tmp`, JSON.stringify({ text, replace }), { mode: 0o600 })
      await rename(`${name}.tmp`, name)
    } catch {
      await rm(`${name}.tmp`, { force: true })
      return { kind: 'not-sent' }
    }
    if (!signal()) {
      await unlink(name).catch(() => undefined)
      return { kind: 'not-sent' }
    }
    const deadline = Date.now() + deadlineMs
    const read = async (): Promise<InsertOutcome | undefined> => {
      const body = parse((await readFile(answer, 'utf8').catch(() => undefined)) ?? '')
      if (!body) return undefined
      await unlink(answer).catch(() => undefined)
      const outcome = body['insert'] as Record<string, unknown> | undefined
      if (body['nonce'] !== nonce || body['bundle'] !== bundleId || typeof outcome !== 'object' || outcome === null) return undefined
      const result = outcome['result'], landed = outcome['landed']
      if (typeof result !== 'string' || !INSERT_RESULTS.has(result)) return undefined
      return {
        kind: 'answered', result: result as 'inserted' | 'refused' | 'unsupported',
        ...(typeof landed === 'string' && INSERT_LANDED.has(landed) ? { landed: landed as 'exact' | 'changed' | 'unchanged' } : {}),
      }
    }
    while (Date.now() < deadline) {
      const got = await read()
      if (got) return got
      await new Promise((r) => setTimeout(r, this.pollMs))
    }
    // Taken back: the unlink wins only if the app has not claimed it.
    const takenBack = await unlink(name).then(() => true, () => false)
    if (takenBack) return { kind: 'not-taken' }
    // Claimed: an answer that came just now still counts; one later has no reader and is removed.
    const late = await read()
    if (late) return late
    setTimeout(() => { void unlink(answer).catch(() => undefined) }, this.lateAnswerMs).unref()
    return { kind: 'claimed' }
  }

  /** Remove `request` if it is still ours, and any answer older than a few seconds that nobody came for. */
  private async takeBack(dir: string, ours: string): Promise<void> {
    const request = join(dir, 'request')
    if ((await readFile(request, 'utf8').catch(() => undefined)) === ours) await unlink(request).catch(() => undefined)
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      // An insert request in flight is never swept here: only one an agent left behind long ago, since it holds text.
      const insert = /^(insert|claimed)\./.test(name)
      if (!insert && !/\.json(\.tmp)?$/.test(name)) continue
      const st = await lstat(join(dir, name)).catch(() => undefined)
      if (st && Date.now() - st.mtimeMs > (insert ? STRAY_INSERT_MS : STRAY_ANSWER_MS)) await unlink(join(dir, name)).catch(() => undefined)
    }
  }

  /**
   * Whether the app is off the screen — its background marker, or no process — asked directly, not behind the reads in
   * line: a touch's landing waits on it. With `at`, as it was then: a marker written after it (Home pressed since) says
   * the app was still in front. A check that fails throws, and the caller decides what doubt means.
   */
  async isAway(udid: string, bundleId: string, at?: number): Promise<boolean> {
    const marker = join(this.dir(udid), 'background')
    if (await this.markedAway(this.dir(udid), bundleId)) {
      if (at === undefined) return true
      const st = await lstat(marker).catch(() => undefined)
      return !st || st.mtimeMs <= at
    }
    return !(await this.host.appRunning(udid, bundleId))
  }

  /**
   * Whether the app's process now is `pid` and it started with this bundle's observer in it: the `started.<pid>` file
   * app-observer.m writes from its constructor, a plain file naming the bundle. The pid now, because the file only says
   * the pid once had an observer: a launch that failed after an earlier one leaves the earlier record, and the app
   * reopened from its icon then runs as another process (CodeRabbit). `prepare` empties the directory at each boot, so
   * an app still running from before a boot of a device already up goes to the paste — the safe side; keeping the files
   * would trust what a previous boot left (adversarial review).
   */
  async startedIn(udid: string, bundleId: string, pid: number): Promise<boolean> {
    const now = await this.host.appPid?.(udid, bundleId).catch(() => null)
    if (now !== pid) return false
    return this.observerIn(this.dir(udid), bundleId, pid)
  }

  /** Whether process `pid` loaded this bundle's observer, by its `started.<pid>` file. */
  private async observerIn(dir: string, bundleId: string, pid: number): Promise<boolean> {
    const file = join(dir, `started.${pid}`)
    const st = await lstat(file).catch(() => undefined)
    if (!st?.isFile()) return false
    return (await readFile(file, 'utf8').catch(() => undefined)) === bundleId
  }

  private async markedAway(dir: string, bundleId: string): Promise<boolean> {
    const marker = await readFile(join(dir, 'background'), 'utf8').catch(() => undefined)
    return marker === bundleId
  }
}

/** One touch-down as app-observer.m reports it: the observation, and when (the Mac's clock, ms) and in which app. */
export interface AppTouch {
  seq: number
  at: number
  /** When the touch happened, on `at`'s clock (the HID event's time, `UITouch.timestamp`); `at` is when the app got it,
   *  which for a process's first touch is hundreds of milliseconds later (#1296). Absent from an older observer. */
  down?: number
  bundle: string
  observation: TouchObservation
}

/** The app's verdict on touch `seq`, written once it lifted and the app had time to act (`touch-<seq>-end.json`). */
export interface AppTouchEnd {
  seq: number
  /** The touch-down's `at`, as its report says it: with the seq, what names one touch across app relaunches. */
  at: number
  bundle: string
  end: true
  acted?: boolean
}

export type AppTouchReport = AppTouch | AppTouchEnd

/** A touch-down's report, or (`-end`) the verdict that follows it. */
const TOUCH_FILE = /^touch-\d+(-end)?\.json$/

/** The longest identifier or label a touch report keeps. */
const OBSERVED_TEXT_MAX = 256

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Only the fields the protocol carries, of the types it carries: the app's file is not trusted to be anything else. */
function touchOf(body: Record<string, unknown> | undefined): AppTouch | undefined {
  if (!body) return undefined
  const point = body['point'] as Record<string, unknown> | undefined
  if (!num(body['seq']) || !num(body['at']) || typeof body['bundle'] !== 'string' || !point || !num(point['x']) || !num(point['y'])) return undefined
  const observation: TouchObservation = { point: { x: point['x'], y: point['y'] }, moving: body['moving'] === true }
  const tapCount = body['tapCount']
  if (typeof tapCount === 'number' && Number.isInteger(tapCount) && tapCount > 0) observation.tapCount = tapCount
  const turn = turnOf(observation.point, body['windowPoint'])
  if (turn !== undefined) observation.interfaceTurn = turn
  const surface = body['surface']
  if (surface === 'keyboard' || surface === 'web' || surface === 'flutter') {
    observation.surface = surface
  } else {
    const element = elementOf(body['element'])
    const button = elementOf(body['button'])
    if (element) observation.element = element
    if (button) observation.button = button
    if (typeof body['on'] === 'boolean') observation.checked = body['on']
  }
  return { seq: body['seq'], at: body['at'], ...(num(body['down']) && body['down'] > 0 ? { down: body['down'] } : {}), bundle: body['bundle'], observation }
}

// Two points a hundredth and a half apart are one: both are the same touch, normalised by bounds in whole points.
const TURN_TOLERANCE = 0.015

/**
 * The app's turn at a touch (#1428): the one quarter turn that carries the touch in the portrait framebuffer (`point`)
 * to the same touch in the app's window (`windowPoint`), as `UiTreeResponse.interfaceTurn` says it. None when no turn
 * does, as for a window that does not fill the screen, or more than one does, as near the middle of the screen.
 */
function turnOf(point: { x: number; y: number }, inWindow: unknown): TouchObservation['interfaceTurn'] {
  const w = inWindow as Record<string, unknown> | undefined
  if (typeof w !== 'object' || w === null || !num(w['x']) || !num(w['y'])) return undefined
  const fits = ([0, 90, 180, 270] as const).filter((t) => {
    const [x, y] = fromFramePoint(t, [point.x, point.y])
    return Math.abs(x - (w['x'] as number)) < TURN_TOLERANCE && Math.abs(y - (w['y'] as number)) < TURN_TOLERANCE
  })
  return fits.length === 1 ? fits[0] : undefined
}

function touchEndOf(body: Record<string, unknown> | undefined): AppTouchEnd | undefined {
  if (!body || !num(body['seq']) || !num(body['at']) || typeof body['bundle'] !== 'string') return undefined
  const acted = body['acted']
  return { seq: body['seq'], at: body['at'], bundle: body['bundle'], end: true, ...(typeof acted === 'boolean' ? { acted } : {}) }
}

function elementOf(v: unknown): ObservedElement | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const e = v as Record<string, unknown>
  if (!num(e['traits'])) return undefined
  const out: ObservedElement = { traits: e['traits'] }
  if (typeof e['identifier'] === 'string') out.identifier = e['identifier'].slice(0, OBSERVED_TEXT_MAX)
  if (e['input'] === true) out.input = true
  // A text input is named by its identifier only, whatever the file says: its label can be what was typed. A label is
  // cut, too: a cell's combined label can be a whole article, on every tap, inside the capture's budget.
  else if (typeof e['label'] === 'string') out.label = e['label'].slice(0, OBSERVED_TEXT_MAX)
  const f = e['frame'] as Record<string, unknown> | undefined
  if (f && num(f['x']) && num(f['y']) && num(f['width']) && num(f['height'])) out.frame = { x: f['x'], y: f['y'], width: f['width'], height: f['height'] }
  return out
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(text) as unknown
    return typeof v === 'object' && v !== null ? v as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** `UIApplicationState`: active 0, inactive 1, background 2. */
const INACTIVE = 1
const BACKGROUND = 2

/**
 * A read as the keyboard Flow Capture records. Away — or an answer from an app in the background, which keeps running
 * for a while after it leaves the foreground (measured on iOS 27) — is the runner's "not in front" (the home screen, or
 * another app). An inactive app's keyboard is unknown when it is up: Home was just pressed and the app has not reached
 * the background yet (0.5–2 s, measured), and a touch on the home screen there must not be judged against a keyboard
 * that is no longer in front. Down, it is read as down: an alert over the app, the common case, leaves no keyboard.
 */
export function keyboardOf(read: ObserverRead): KeyboardState {
  if (read.kind === 'away') return { shown: null, onHome: true }
  if (read.kind === 'silent') return { shown: null }
  const state = (read.keyboard as { state?: unknown } | null)?.state
  if (state === BACKGROUND) return { shown: null, onHome: true }
  const keyboard = toKeyboardState(read.keyboard)
  return state === INACTIVE && keyboard.shown === true ? { shown: null } : keyboard
}

/** A read as the focused field: away is `no-app`, as the runner answered an app not in front; silent is `failed`. */
export function fieldOf(read: ObserverRead): { field: FocusedField | null; reason?: FieldReadReason; keyboard?: KeyboardState } {
  if (read.kind === 'away') return { field: null, reason: 'no-app' }
  if (read.kind === 'silent') return { field: null, reason: 'failed' }
  if ((read.keyboard as { state?: unknown } | null)?.state === BACKGROUND) return { field: null, reason: 'no-app' }
  const keyboard = keyboardOf({ kind: 'answer', keyboard: (read.field as { keyboard?: unknown } | null)?.keyboard, field: read.field })
  return { ...toFocusedField(read.field), ...(keyboard.shown !== null ? { keyboard } : {}) }
}
