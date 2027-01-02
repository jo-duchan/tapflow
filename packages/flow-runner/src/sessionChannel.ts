import { holdStill, MAX_HOLD_MS } from './hold.js'
import type {
  NetworkStatePayload,
  BrowserToRelay, ChromePayload, InputErrorReason, LaunchApplied, LaunchOptions, PosturesPayload, SessionTerminatedReason,
} from '@tapflowio/protocol'
import { PlatformError } from '@tapflowio/agent-core/errors'
import { hasLaunchValues } from '@tapflowio/protocol/launch'
import { chromeOrientation } from '@tapflowio/protocol/screen'
import type { PinchFingers } from './engine.js'
import { DeviceLacksError, NetworkUnsupportedError, markEnvironmentFailure, TransientQueryError } from './errors.js'
import { isBackOnline, isNetworkState, NETWORK_ANSWER_MS } from './network.js'
import { keyModifierBits, type KeyModifier } from './schema.js'
import {
  InputRefusedError, InputUnconfirmedError, RelayClosedError, RelayHttpError, RequestTimeoutError, SessionEndedError,
  SessionLeftError, SessionUnavailableError,
} from './sessionErrors.js'
import { PERMANENT_QUERY_STATUSES } from './uiTreeRead.js'

/** How `setKeyboard` ended: set, or why it was left. */
export type KeyboardSetOutcome = 'done' | 'unsupported' | 'keyboard-hidden' | 'failed'

// An input ack is a local round trip — the agent answers from its own dispatch, not from the device, which
// HID is fire-and-forget about. Generous next to `typeText`'s 15s because that one drives a paste handshake
// on the device; this one only has to cross the relay.
const INPUT_ACK_TIMEOUT_MS = 10_000

/**
 * What the relay has told us about a session, for the three messages this client used to drop.
 *
 * **Only `terminated` settles waiters here.** `agent-away` and `rebound` are held as state, and
 * that asymmetry is the whole reason this is state rather than a handler that settles waiters:
 *
 * - `agent-away` means the relay is *holding* the session for `TAPFLOW_AGENT_GRACE_MS` (15s by default),
 *   precisely so a reconnecting agent keeps it. Rejecting here would kill the case the grace exists for.
 * - `rebound` settles nothing client-side (#885). The relay answers the boots the rebind stranded
 *   with a correlated `device:boot-error` itself — it is the only layer that knows which agent
 *   socket each boot went to — while every other request type keeps waiting: both agents reconnect
 *   without restarting the process, so the request is still executing and its reply closure goes
 *   out through `sendMsg`, which reads `this.ws` at *completion* time. Finish after the reconnect
 *   and the reply lands on the new socket, the relay forwards it to the same session, and the
 *   waiter below matches it on `requestId` and resolves. Finish during the backoff and `this.ws`
 *   is null, so `?.` swallows it. So for a non-boot request a rebound is not evidence that no
 *   answer can come, and rejecting on it would fail requests that succeed today (#573 stays
 *   separate). Settling a boot here instead would fail a recovery boot the new agent was already
 *   handling, which is the defect #885 removes.
 *
 * What the un-settled states *are* good for is the **timeout** branch: when a waiter does give up, this is what
 * turns "timed out" into a cause. That is the half `agent-away` was costing us — see `awaitInputAck`.
 * Three of this file's nine deadlines are shorter than the relay's 15s grace and two more sit exactly on
 * it, so for those the outcome message cannot arrive in time to settle anything.
 */
interface SessionLifecycle {
  /** `session:agent-away` seen with no outcome yet. Cleared by either outcome. */
  away: boolean
  /** `session:rebound` seen. The agent is back but `_scheduleReconnect` cleared its `deviceStates`, so the
   *  session's device binding is gone until something boots it again. The simulator and the app are not —
   *  saying "the device reset" here would be false and would invite a reinstall nothing needs. */
  needsReboot: boolean
  /** `session:terminated`'s reason, or `null` while the session is alive. Terminal: ids are not reused. */
  terminated: SessionTerminatedReason | 'unknown' | null
}

/**
 * The same mirror for `InputErrorReason`, and it exists because the comment below it was describing
 * behaviour this file did not have.
 *
 * That comment said absence **and a member this build does not know** both read as
 * `channel-unavailable`, the conservative reading protocol/AGENTS.md made the contract then. The code
 * tested `typeof === 'string'` and passed anything else straight through, so a reason added to the
 * union after this build shipped reached the step's message verbatim and any caller branching on it
 * got a value it could not act on. `mcp-server` had it right — `Object.hasOwn(REASON_ADVICE, …)`.
 *
 * Since #1398 the two are apart: absent is `channel-unavailable` (an agent predating the field, or a failure it
 * gives no reason for, where nothing was delivered), and a reason this build does not know is `unconfirmed` — a newer
 * producer said something this build cannot name, so the input may have landed and must not be sent again.
 *
 * `Record<InputErrorReason, true>` rather than a `string[]`, for the reason stated on the twin above:
 * the array form degrades silently when the union grows, and this makes that a compile error here.
 */
const INPUT_ERROR_REASONS: Record<InputErrorReason, true> = {
  'not-booted': true,
  'channel-unavailable': true,
  'channel-starting': true,
  'dispatch-failed': true,
  unsupported: true,
  malformed: true,
  'no-gesture': true,
  'not-session-owner': true,
  unconfirmed: true,
  'device-lacks': true,
  'field-refused': true,
  'input-rejected': true,
}

/** Present means a non-empty string, in every consumer alike (protocol's rule): `null` or `''` is absent. */
function asInputErrorReason(v: unknown): InputErrorReason {
  if (typeof v !== 'string' || v === '') return 'channel-unavailable'
  return Object.hasOwn(INPUT_ERROR_REASONS, v) ? (v as InputErrorReason) : 'unconfirmed'
}

/** Names a reason this build does not know, so a log says the agent is newer than the runner. */
function unknownReasonNote(v: unknown): string {
  return typeof v === 'string' && v !== '' && !Object.hasOwn(INPUT_ERROR_REASONS, v) ? ` (unrecognised reason "${v}")` : ''
}

/** What arrives **from** the relay. Deliberately still loose, and that is a deferral rather than a decision —
 *  see #512. Narrowing it to `BrowserInbound` would check the reply predicates below (and would reject a live
 *  one: `error` is matched on a `sessionId` that member does not have), but it also makes `message: string`,
 *  which turns this file's `?? 'failed'` fallbacks into unreachable code. Deleting those while nothing
 *  validates inbound JSON removes a real defence, so the validators (#444) come first.
 *
 *  Outbound is `BrowserToRelay` — see `send` below. */
export type RelayMsg = Record<string, unknown>

interface Waiter {
  predicate: (msg: RelayMsg) => boolean
  resolve: (msg: RelayMsg) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
  /** Which session this waiter belongs to, so a `session:terminated` can settle **that** session's waiters
   *  and no others. The session id lives inside `predicate` as a closure variable and cannot be read back
   *  out — `mcp-server`'s twin records the same constraint where it hit it from the other direction. Absent
   *  on `agents:list`, which carries no session on the wire and is unaffected by one ending. */
  sessionId?: string
  /** The operation's name, for the rejection's prose. `waitFor` already took it for the timeout message;
   *  keeping it on the record is what lets a message the *dispatcher* builds name the request too. */
  what: string
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** `delay`, cut short when `signal` aborts; the caller looks at the signal after it. */
function abortableDelay(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return delay(ms)
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', done); resolve() }, ms)
    const done = () => { clearTimeout(timer); resolve() }
    signal.addEventListener('abort', done, { once: true })
  })
}

function isPostures(v: unknown): v is PosturesPayload {
  return typeof v === 'object' && v !== null && Array.isArray((v as PosturesPayload).postures)
}

/** A gesture this client has begun and not ended — what a leave closes on the device's behalf. */
type OpenGesture = { kind: 'touch'; at: { x: number; y: number } } | { kind: 'pinch' } | { kind: 'button'; name: string }

/** The input messages a capture replays as they were sent — the gestures, a held button, keys, a turn, a fold. */
export type ReplayInput = Extract<BrowserToRelay, { type:
  | 'input:touch:start' | 'input:touch:move' | 'input:touch:end' | 'input:touch:cancel'
  | 'input:pinch:start' | 'input:pinch:move' | 'input:pinch:end'
  | 'input:key' | 'input:button' | 'input:rotate' | 'input:posture' | 'input:keyboard:toggle'
}>

/** The relay's cap on a `session:activity` label; a longer one is dropped whole, so it is cut here first. */
const ACTIVITY_MAX = 200

/**
 * A request's correlator. **Not `crypto.randomUUID`**, which is secure-context only: a dashboard served over LAN http
 * has none (`dashboard/lib/requestId.ts` for the same reason). `getRandomValues` has no such restriction.
 */
export function newRequestId(): string {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

/**
 * One relay socket's sessions, as a browser-role client sees them: what a request is waiting for, what the relay has
 * said about each session, and what an input means on the wire — a swipe's eight moves, the gesture a leave closes,
 * the ack an input waits for. **No transport**: a host supplies `send` and feeds every inbound message to `dispatch`,
 * so the same semantics run over `ws` in Node (`RelayClient`) and over the dashboard's socket in a browser. Nothing
 * here may reach Node; `scripts/__tests__/flowRunnerBrowserGraph.test.mjs` holds that.
 */
export abstract class SessionChannel {
  /** Serialize `msg` onto the socket, or throw when there is none. */
  protected abstract send(msg: BrowserToRelay): void

  /** `send` for a host's first requests; `RelayClient` lets one through while its socket is still closing. */
  protected sendFirstRequest(msg: BrowserToRelay): void {
    this.send(msg)
  }

  protected waiters: Waiter[] = []

  private addressSkewLogged = false
  private readonly inputSilenceLogged = new Set<string>()

  /**
   * Says out loud that an input went unanswered, once per session.
   *
   * Two causes and the client cannot tell them apart, which is exactly why it has to name both: an agent
   * predating input correlation answers with no `requestId`, so its ack matches nothing here and every input
   * in the run burns the deadline; or a current agent is simply slow, in which case the input landed. The
   * step's own failure says neither, and this file already logs the equivalent skew for the join
   * (`addressSkewLogged`) and for id-less lifecycle replies — the input path was the only one failing hard
   * and silently.
   *
   * **Two causes it does not cover**, and the caller withholds it for both. A closed socket says nothing
   * about whether the agent acks, and a session the relay has reported `session:agent-away` for has an agent
   * that is not there to ack. Naming either of those an agent-version problem would send an operator to
   * check installs while the actual cause is on the wire.
   *
   * Per **session**, unlike the join's per-client flag: one flow can address several, and a slow first input
   * after a boot is a per-session event.
   */
  private warnInputAckSilence(sessionId: string): void {
    if (this.inputSilenceLogged.has(sessionId)) return
    this.inputSilenceLogged.add(sessionId)
    console.error(
      `[tapflow] an input on session ${sessionId} went unanswered for ${INPUT_ACK_TIMEOUT_MS}ms. Either the ` +
      'agent predates input correlation (its acks carry no requestId and will never match), or it is slow — ' +
      'in which case the input did land. Upgrade the agent to tell the two apart.',
    )
  }

  /** The relay's word on a session, keyed by id. Grows one entry per session this client joins, which is
   *  one per device per agent registration — slow enough that a run cannot outlive its usefulness, unlike
   *  a ledger keyed on request ids. A flow run holds one client for one run. */
  protected readonly lifecycle = new Map<string, SessionLifecycle>()
  /** The latest chrome the relay sent for each session — the device's buttons, which a `pressButton` is checked
   *  against before a flow runs. Same lifetime as `lifecycle`. */
  private readonly chromes = new Map<string, ChromePayload>()
  /** The latest postures the relay sent for each session — what `setPosture` picks an id from. Same lifetime. */
  private readonly postures = new Map<string, PosturesPayload>()
  /** How many times each session's device was reported back online by itself: told unasked, so kept. Same lifetime. */
  private readonly networkLosses = new Map<string, number>()
  /** Sessions whose device this client asked to go offline and has not seen online since, by the last such request: what `leaveSession` undoes. */
  private readonly tookOffline = new Map<string, string>()
  /** A gesture this client opened and has not ended, per session — what `leaveSession` closes before it goes. */
  private readonly openGestures = new Map<string, OpenGesture>()

  private lifecycleOf(sessionId: string): SessionLifecycle {
    let s = this.lifecycle.get(sessionId)
    if (!s) {
      s = { away: false, needsReboot: false, terminated: null }
      this.lifecycle.set(sessionId, s)
    }
    return s
  }

  /**
   * What is currently wrong with this session, as a clause to append to a failure — or `undefined` when
   * the answer is "nothing we were told about".
   *
   * Ordered by **what stops the caller first**, which is not the same as most recent. `needsReboot` is
   * cleared only by a successful boot, so a flapping agent — away, back, away again — has both it and
   * `away` set at once, and only `away` is current. Reporting the rebound there would advise a boot that
   * nothing can carry out.
   */
  private sessionNote(sessionId: string): string | undefined {
    const s = this.lifecycle.get(sessionId)
    if (!s) return undefined
    if (s.terminated) return `the relay ended this session (${s.terminated})`
    if (s.away) return "the agent's connection to the relay went away, so nothing is reaching the device"
    if (s.needsReboot) {
      // Deliberately not "the device reset". `_scheduleReconnect` clears the agent's `deviceStates`, so the
      // session's binding is gone — but the simulator stays booted and the app stays on screen, which the
      // agent keeps `AppUnderTest` outside that map to preserve. Telling a runner the device reset would
      // point it at a reinstall it does not need.
      return 'the agent reconnected and cleared its device binding, so this session needs booting again ' +
        '(the app itself is still running)'
    }
    return undefined
  }

  /**
   * A step failure carrying whatever the relay has said about this session.
   *
   * The refusals these decorate already say *what* went wrong — an agent answers a command on a rebound
   * session with `No booted device`, which is true and gives a runner nowhere to go. The note is what
   * turns it into a cause: the device is not booted **because** the agent reconnected.
   */
  protected failed(sessionId: string, message: string): PlatformError {
    const note = this.sessionNote(sessionId)
    return note ? new SessionUnavailableError(`${message} — ${note}`) : new PlatformError(message)
  }

  /** Settle every waiter tagged with this session, backwards so the splice cannot skip one.
   *
   *  `make` takes the **waiter**, not just the id: the terminate message below names the request
   *  (`${w.what} failed: …`) and that field lives nowhere else. A version of this taking only `sessionId`
   *  would have quietly dropped the request's name from every terminate rejection, which is the whole of
   *  what `runFlow` puts in front of an operator. */
  protected settleSessionWaiters(sessionId: string, make: (w: Waiter) => Error): void {
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i]
      if (w.sessionId !== sessionId) continue
      this.waiters.splice(i, 1)
      clearTimeout(w.timer)
      w.reject(make(w))
    }
  }

  /** Settle the waiters of a session the relay has just removed. */
  private rejectSession(sessionId: string, reason: SessionTerminatedReason | 'unknown'): void {
    this.settleSessionWaiters(sessionId, (w) => new SessionEndedError(
      `${w.what} failed: the relay ended session ${sessionId} (${reason}) while it was in flight. That the ` +
      'session is gone is certain; whether the request reached the device is not, so do not repeat it blindly',
      reason,
    ))
  }

  protected dispatch(msg: RelayMsg): void {
    // Read before the waiter loop, and read whether or not anything is waiting. `terminated` settles every
    // waiter for its session; `rebound` settles nothing — the relay answers the stranded boots itself
    // (#885) — and the frame that arrives with nothing pending is exactly the one that has to be
    // remembered, because it is the next request that will be confused without it.
    const sessionId = msg['sessionId']
    if (typeof sessionId === 'string') {
      switch (msg['type']) {
        case 'session:agent-away':
          this.lifecycleOf(sessionId).away = true
          console.error(
            `[tapflow] the agent behind session ${sessionId} went away. The relay holds the session briefly ` +
            'for it to come back, so a request waiting on this socket is not cancelled here — one that ' +
            'finishes after the reconnect still answers. An in-flight screenshot or ui-tree query is a ' +
            'different matter: the relay fails those itself when it starts holding.',
          )
          break
        case 'session:rebound': {
          // Records the binding loss and nothing else (#885). The boots this rebind stranded are
          // answered by the relay with a correlated `device:boot-error` — settling them here as
          // well would fail a boot the new agent was already handling. `needsReboot` stays: it is
          // what the next failure carries as its cause, until a boot answers it.
          const s = this.lifecycleOf(sessionId)
          s.away = false
          s.needsReboot = true
          break
        }
        case 'session:terminated': {
          const reason = msg['reason']
          // `SessionTerminatedReason` is a one-member union today, so an unrecognised value means a relay
          // newer than this client rather than a malformed frame. Recorded as `unknown` instead of being
          // coerced: the caller reads this to explain a failure, and inventing `agent-disconnected` for a
          // reason we cannot name would be a specific claim on an unknown cause.
          const named: SessionTerminatedReason | 'unknown' = reason === 'agent-disconnected' ? reason : 'unknown'
          const s = this.lifecycleOf(sessionId)
          s.away = false
          s.terminated = named
          this.rejectSession(sessionId, named)
          break
        }
        case 'session:joined': {
          // **`away` only.** A first draft deleted the whole entry, which silently undid `needsReboot` — and
          // the comment on `bootDevice` says a boot is the one thing that clears it, because a boot is the
          // one thing that answers it. A join is not a boot: it says the relay accepted us onto a live
          // session and nothing at all about whether the device is bound.
          //
          // `away` genuinely does belong here. A browser socket that drops inside the hold window misses
          // whichever outcome arrives while it is gone, so a re-join has to start from "not away" and let
          // the relay restate it — which it does, sending `session:joined` and then `session:agent-away`
          // when the session is being held. `terminated` is left alone and is unreachable either way: the
          // relay removes a terminated session, so a join naming that id is refused rather than joined.
          const s = this.lifecycle.get(sessionId)
          if (s) s.away = false
          break
        }
        default:
          break
      }
    }
    // Kept whether or not anything waits: the relay sends a session's chrome once, at join or boot, and the flow that
    // needs it — a `pressButton` checked against the device — asks afterwards.
    if (msg['type'] === 'session:chrome' && typeof msg['sessionId'] === 'string' && typeof msg['payload'] === 'object' && msg['payload'] !== null) {
      this.chromes.set(msg['sessionId'], msg['payload'] as ChromePayload)
    }
    if (msg['type'] === 'device:postures' && typeof msg['sessionId'] === 'string' && isPostures(msg['payload'])) {
      this.postures.set(msg['sessionId'], msg['payload'])
    }
    if (msg['type'] === 'network:state' && typeof msg['sessionId'] === 'string' && isNetworkState(msg['payload'])) {
      if (msg['payload'].available === false && msg['payload'].reason === 'enforcement-lost') {
        this.networkLosses.set(msg['sessionId'], this.networkLost(msg['sessionId']) + 1)
      }
    }
    if (msg['type'] === 'error' && typeof msg['sessionId'] !== 'string' && !this.addressSkewLogged) {
      // A relay older than L5d. The refusal matches no waiter, so the join times out with no reason — this is
      // the only trace. One flow run holds one client, so once is once.
      this.addressSkewLogged = true
      console.error(
        '[tapflow] a session:start refusal carried no sessionId — this relay predates addressed errors, so a ' +
        'refused join times out rather than reporting why. Upgrade the relay.',
      )
    }
    for (let i = 0; i < this.waiters.length; i++) {
      if (this.waiters[i].predicate(msg)) {
        const [w] = this.waiters.splice(i, 1)
        clearTimeout(w.timer)
        w.resolve(msg)
        return
      }
    }
  }

  /**
   * The connection under this channel is gone: every waiter is settled, since no reply can reach it now. The other
   * place a waiter is settled without an answer, so the other place the note belongs. A relay that dropped while its
   * agent was already away has two things to say and only one of them is about the relay.
   */
  protected connectionLost(closed: string): void {
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer)
      const note = w.sessionId ? this.sessionNote(w.sessionId) : undefined
      w.reject(new RelayClosedError(note ? `${closed} — ${note}` : closed))
    }
  }

  protected waitFor(
    predicate: (msg: RelayMsg) => boolean,
    timeoutMs: number,
    what: string,
    sessionId?: string,
  ): Promise<RelayMsg> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve)
        if (idx !== -1) this.waiters.splice(idx, 1)
        // Read **at the deadline**, not when the waiter was created. That is the value of holding the
        // lifecycle as state at all: the waiters that cannot outlive the relay's 15s grace never hear the
        // outcome message, so this is the only moment anything can say why the wait ended.
        const note = sessionId ? this.sessionNote(sessionId) : undefined
        reject(new RequestTimeoutError(note ? `${what} timed out — ${note}` : `${what} timed out`))
      }, timeoutMs)
      this.waiters.push({ predicate, resolve, reject, timer, sessionId, what })
    })
  }

  /**
   * Tells the session's watchers what this client is about to do (A2) — a step's `activityLabel`, never anything
   * typed. Fire and forget: unanswered by any relay, dropped by an older one, and never worth failing a run over.
   */
  activity(sessionId: string, label: string): void {
    const cut = [...label.trim()].slice(0, ACTIVITY_MAX).join('')
    if (!cut) return
    try { this.send({ type: 'session:activity', sessionId, label: cut }) } catch { /* not connected: nothing to tell */ }
  }

  /**
   * Leave the session, and settle anything still waiting on it.
   *
   * **After the send, not before.** `send` throws when the socket is not open, and a leave that never left
   * must not take the waiters with it. Not because they are already gone — `disconnect()` nulls the socket
   * synchronously while the `close` event is still queued, so at that instant they are all still there —
   * but because the socket dying is not a leave, and `RelayClosedError` is the truthful diagnosis for it.
   *
   * Nothing arrives to settle them otherwise: `session:leave` has no reply by design, and the relay nulls
   * the session's `browserSocket` as it processes one, so every later reply for that session is dropped
   * before it reaches the wire. Without this the request simply runs to its deadline (#514).
   */
  leaveSession(sessionId: string): void {
    // A gesture still open would stay pressed on the device: nothing on the relay or the agent lifts a pointer its
    // client left down, and a long press or a pinch is open for its whole length — a cancel lands inside one. Closed
    // first, unanswered: the leave below settles whatever was waiting on it.
    //
    // **A touch is cancelled, then ended** (#1115). The cancel lifts it without completing it, so the app sees no tap
    // and no long press; an agent that knows the cancel then has nothing for the end to complete. The end is for one
    // that does not, or a relay that drops the cancel: it completes the gesture as before, which beats a pointer left
    // down. No pairing is worse than today, so this needs no capability check. A pinch is only ended: its moves have
    // already applied it, and the wire has no pinch cancel.
    this.liftOpenGesture(sessionId)
    // Nor does anything put the network back: a leave keeps the device up as it is, offline until its next boot. A
    // cancelled run ends here, before the engine can. Unanswered, like the gesture; the relay routes it before the leave.
    if (this.tookOffline.delete(sessionId)) {
      this.send({ type: 'network:set', sessionId, requestId: newRequestId(), payload: { offline: false } })
    }
    this.send({ type: 'session:leave', sessionId })
    this.settleSessionWaiters(sessionId, (w) => new SessionLeftError(
      `${w.what} failed: this client left session ${sessionId} while the request was in flight. Whether it ` +
      'reached the device is unknown, so do not repeat it blindly — re-join the session if you still want it',
    ))
  }

  /**
   * Fill in what the relay sends once, at the join and the boot, for a channel that starts listening later — the
   * dashboard's Flow Capture dialog opens on a session its viewer joined long before (#1125). Without it a turn waits out
   * its deadline for a chrome that will not come again, and a posture has no list to pick from.
   */
  protected seed(sessionId: string, chrome: ChromePayload | null | undefined, postures: PosturesPayload | null | undefined): void {
    if (chrome && !this.chromes.has(sessionId)) this.chromes.set(sessionId, chrome)
    if (postures && !this.postures.has(sessionId)) this.postures.set(sessionId, postures)
  }

  /**
   * How the connection this channel sends on was lost for good, or `undefined` while it is open or can come back. A host
   * that never reconnects says so here, and a read that fails after it ends its step (#1250).
   */
  protected lostForGood(): string | undefined { return undefined }

  /**
   * What a failed ui-tree read means, for a host that read it over its own transport. **Judged by what this client
   * knows about the session before the HTTP status**: a `terminated` session can never answer again and a rebound one
   * cannot answer *this run* — nothing in a flow boots — so those fail now and name the cause, while a retryable status
   * becomes a `TransientQueryError` the runner polls past, unless the connection is `lostForGood`. Permanent failures
   * keep their type.
   */
  protected treeQueryFailure(sessionId: string, e: unknown): unknown {
    const s = this.lifecycle.get(sessionId)
    if (s && (s.terminated || s.needsReboot)) {
      // **The note is built from the field this branched on, not from `sessionNote`.** The two disagree on
      // one state and it is reachable: a flapping agent — away, back, away again — carries `needsReboot`
      // *and* `away` at once, because only a boot clears the first and nothing in a flow boots.
      // `sessionNote` ranks `away` above `needsReboot`, deliberately, since for a caller that can still
      // act the away-ness is what is current. Here the caller cannot act — the step is being failed — so
      // taking that precedence would report a permanent failure in the sentence for a transient one, and
      // never mention the binding. That is #573's mis-blame, one layer up.
      const why = s.terminated
        ? `the relay ended this session (${s.terminated})`
        : 'the agent reconnected and cleared its device binding, so this session needs booting again ' +
          'and nothing in a flow can (the app itself is still running)'
      return new SessionUnavailableError(`ui-tree query failed — ${why}`, { cause: e })
    }
    if (e instanceof RelayHttpError && !e.permanent && !PERMANENT_QUERY_STATUSES.has(e.status)) {
      // Only a read worth asking again: a refusal already names its fix, a token's above all.
      const lost = this.lostForGood()
      if (lost !== undefined) return new SessionUnavailableError(`${e.message} — ${lost}`, { cause: e })
      return new TransientQueryError(e.message, { cause: e })
    }
    return e
  }

  /** Close the gesture this client left open on the session, unanswered — see `leaveSession`. A held button is let go. */
  protected liftOpenGesture(sessionId: string): void {
    const open = this.openGestures.get(sessionId)
    if (!open) return
    this.openGestures.delete(sessionId)
    const requestId = newRequestId()
    if (open.kind === 'touch') {
      this.send({ type: 'input:touch:cancel', sessionId })
      this.send({ type: 'input:touch:end', sessionId, requestId, payload: open.at })
    } else if (open.kind === 'pinch') this.send({ type: 'input:pinch:end', sessionId, requestId })
    else this.send({ type: 'input:button', sessionId, requestId, payload: { name: open.name, phase: 'up' } })
  }

  /**
   * Send recorded input messages again, at the pace they were recorded (Flow Capture's replay, #1125): a gesture's
   * moves are what an app's recogniser reads, so their spacing is kept, not respread. Each gets this session's id and,
   * where it carries one, a new correlator; each acked one is awaited before the next is sent. A gesture or a held
   * button left open by an abort, or by the session being left, is closed as `leaveSession` closes one.
   *
   * `at` is any clock: only the differences are read.
   */
  async replayInputs(sessionId: string, messages: ReadonlyArray<{ at: number; msg: ReplayInput }>, signal?: AbortSignal): Promise<void> {
    if (messages.length === 0) return
    const t0 = messages[0]!.at
    const started = Date.now()
    let opened: { gesture: OpenGesture; at: number } | null = null
    for (const { at, msg } of messages) {
      const wait = at - t0 - (Date.now() - started)
      // A recorded pause can be a 60 s hold: a cancel ends it now, not when it would have ended.
      if (wait > 0) await abortableDelay(wait, signal)
      if (opened && this.openGestures.get(sessionId) !== opened.gesture) return this.leftMidGesture(sessionId, 'replay')
      if (signal?.aborted) {
        this.liftOpenGesture(sessionId)
        throw new SessionLeftError(this.failed(sessionId, 'replay stopped: it was cancelled, and the gesture in progress was ended where it was').message)
      }
      const requestId = 'requestId' in msg ? newRequestId() : undefined
      const out = { ...msg, sessionId, ...(requestId ? { requestId } : {}) } as ReplayInput
      if (out.type === 'input:touch:start' || out.type === 'input:pinch:start'
        || (out.type === 'input:button' && out.payload.phase === 'down')) {
        const gesture: OpenGesture = out.type === 'input:touch:start' ? { kind: 'touch', at: { x: out.payload.x, y: out.payload.y } }
          : out.type === 'input:pinch:start' ? { kind: 'pinch' } : { kind: 'button', name: (out as Extract<ReplayInput, { type: 'input:button' }>).payload.name }
        this.openGestures.set(sessionId, gesture)
        opened = { gesture, at }
      } else if (out.type === 'input:touch:move' && opened?.gesture.kind === 'touch') {
        opened.gesture.at = { x: out.payload.x, y: out.payload.y }
      }
      const closes = out.type === 'input:touch:end' || out.type === 'input:touch:cancel' || out.type === 'input:pinch:end'
        || (out.type === 'input:button' && out.payload.phase === 'up')
      const held = closes && opened ? at - opened.at : 0
      if (closes && opened) { this.closeGesture(sessionId, opened.gesture); opened = null }
      this.send(out)
      // Android's adb path replays a held touch after its end arrives, so that ack comes the hold's length later.
      if (requestId) await this.awaitInputAck(sessionId, requestId, `replay ${out.type}`, held)
    }
  }

  /** Paste `text` into the focused field, as the dashboard's paste does: written to the device's clipboard, then
   *  pasted. A replayed paste, never a flow step — `inputText` types through the agent's own handshake. */
  async pasteText(sessionId: string, text: string): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'clipboard:write', sessionId, requestId, payload: { text, pasteAfter: true } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'clipboard:write-done' || m['type'] === 'clipboard:error')
        && m['sessionId'] === sessionId && m['requestId'] === requestId,
      15_000,
      'paste',
      sessionId,
    )
    if (msg['type'] === 'clipboard:error') {
      throw this.failed(sessionId, `paste was refused by the device: ${(msg['message'] as string) ?? 'no detail'}`)
    }
  }

  /** What the relay says it understands beyond the base protocol. An older relay omits the list. */
  protected async relayFeatures(): Promise<string[]> {
    this.sendFirstRequest({ type: 'agents:list' })
    const msg = await this.waitFor((m) => m['type'] === 'agents:listed', 5_000, 'agents:list')
    const features = msg['features']
    return Array.isArray(features) ? features.filter((f): f is string => typeof f === 'string') : []
  }

  async installApp(sessionId: string, buildId: number): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'app:install', sessionId, requestId, buildId })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'app:install-done' || m['type'] === 'app:install-error') && m['requestId'] === requestId,
      120_000,
      'app install',
      sessionId,
    )
    if (msg['type'] === 'app:install-error') throw this.failed(sessionId, (msg['message'] as string) ?? 'install failed')
  }

  /** The names the agent applied, which can include the relay's per-app defaults; undefined from an older agent. */
  async launchApp(sessionId: string, buildId: number, options?: LaunchOptions): Promise<LaunchApplied | undefined> {
    // An older relay's validator strips both fields and the launch still answers done, so a flow that asked for
    // arguments would pass having launched without them.
    if (options) {
      const features = await this.relayFeatures()
      if (hasLaunchValues(options) && !features.includes('launch-options')) {
        throw markEnvironmentFailure(this.failed(sessionId, 'This tapflow relay is too old to pass launch arguments — update the relay'))
      }
      if (options.restart && !features.includes('launch-restart')) {
        throw markEnvironmentFailure(this.failed(sessionId, 'This tapflow relay is too old to restart the app — update the relay'))
      }
    }
    const requestId = newRequestId()
    this.send({ type: 'app:launch', sessionId, requestId, buildId, ...options })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'app:launch-done' || m['type'] === 'app:launch-error') && m['requestId'] === requestId,
      30_000,
      'app launch',
      sessionId,
    )
    if (msg['type'] === 'app:launch-error') {
      const err = this.failed(sessionId, (msg['message'] as string) ?? 'launch failed')
      // A version mismatch, not the app failing: exit 2, like the two checks around it.
      throw msg['reason'] === 'agent-outdated' ? markEnvironmentFailure(err) : err
    }
    // The agent names the keys it applied. Sent with keys and answered without them means something on the way
    // dropped them, which the feature check above cannot see past the relay.
    if (hasLaunchValues(options) && msg['applied'] === undefined) {
      throw markEnvironmentFailure(this.failed(sessionId, 'The device\'s tapflow agent launched the app without the launch arguments — update tapflow on that Mac'))
    }
    const applied = msg['applied']
    // Its own answer, since the app coming forward as it was is what a launch without it does.
    if (options?.restart && (applied as Partial<LaunchApplied> | null | undefined)?.restart !== true) {
      throw markEnvironmentFailure(this.failed(sessionId, 'The device\'s tapflow agent did not say it restarted the app — update tapflow on that Mac'))
    }
    if (applied === undefined) return undefined
    // Read off an agent's reply, which nothing on the way validates; a malformed one would throw later, after the
    // app is up, and be counted as the app failing.
    if (!isLaunchApplied(applied)) {
      throw markEnvironmentFailure(this.failed(sessionId, 'The device\'s tapflow agent answered the launch with a malformed list of applied options — update tapflow on that Mac'))
    }
    return applied
  }

  async clearState(sessionId: string, bundleId: string): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'app:clear-state', sessionId, requestId, payload: { bundleId } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'app:clear-state-done' || m['type'] === 'app:clear-state-error') && m['requestId'] === requestId,
      30_000,
      'clear state',
      sessionId,
    )
    if (msg['type'] === 'app:clear-state-error') throw this.failed(sessionId, (msg['message'] as string) ?? 'clear state failed')
  }

  /**
   * Put the device's keyboard in a replay's starting language (#1135): `keyboard`, or the device's first when absent.
   * Answers why it was not set rather than throwing, since none of the reasons stops a replay: an agent that cannot
   * set it (`unsupported`) leaves the device as it is, and an Android keyboard that is down (`keyboard-hidden`) is set
   * when it comes up. A refusal of the request itself (not this session's, gone) throws like any other.
   */
  async setKeyboard(sessionId: string, keyboard?: string): Promise<KeyboardSetOutcome> {
    const requestId = newRequestId()
    this.send({ type: 'device:keyboard-set', sessionId, requestId, payload: keyboard === undefined ? {} : { keyboard } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'device:keyboard-set-done' || m['type'] === 'device:keyboard-set-error') && m['requestId'] === requestId,
      30_000,
      'set keyboard',
      sessionId,
    )
    if (msg['type'] === 'device:keyboard-set-done') return 'done'
    const reason = msg['reason']
    if (reason === 'unsupported' || reason === 'keyboard-hidden' || reason === 'failed') return reason
    throw this.failed(sessionId, (msg['message'] as string) ?? 'set keyboard failed')
  }

  // The correlator these mint is now read. It always was on the wire — the terminal frame declares it
  // required because the relay gates on it and every ack echoes it — and this waiter is what it was minted
  // for (#512, finding 3).
  //
  // The **opening and move frames carry none**, and that is the contract rather than an omission: nothing
  // acks them, so an id there would name a waiter that does not exist.
  async tap(sessionId: string, x: number, y: number): Promise<void> {
    const payload = { x, y }
    const requestId = newRequestId()
    this.send({ type: 'input:touch:start', sessionId, payload })
    this.send({ type: 'input:touch:end', sessionId, requestId, payload })
    await this.awaitInputAck(sessionId, requestId, 'tap')
  }

  /**
   * `holdMs` keeps the finger still at `to` before it lifts, so the release has no speed and the content stops where
   * the finger left it: a drag rather than a fling (`scroll { until }`, which a fling's glide carried past its element).
   */
  async swipe(sessionId: string, from: [number, number], to: [number, number], durationMs: number, holdMs = 0): Promise<void> {
    // No local RangeError: schema.ts is the gate (it rejects non-finite,
    // non-positive and over-limit durations, including fractional 250.5 which
    // stays valid for 0.23.0 compatibility), and a construction here breaks
    // the sessionNoteCoverage gate with no session note in reach.
    // Eight moves, the last on `to`, then the lift one interval later, nine intervals in all. The moves used to
    // stop at 7/8 of the way, and every agent lifts where the last move was, so every swipe ended an eighth short — a
    // drag-and-drop piece Verify dropped short of its slot (wdio demo app on
    // Android: short of the end it failed at 300, 900 and 2000 ms; on the end it passed at 300 and 900).
    const STEPS = 8
    const interval = durationMs / (STEPS + 1)
    // Clamped rather than refused, for the reason above: no hold for a value that is not a time, at most a minute.
    const hold = Number.isFinite(holdMs) && holdMs > 0 ? Math.min(holdMs, MAX_HOLD_MS) : 0
    const requestId = newRequestId()
    this.send({ type: 'input:touch:start', sessionId, payload: { x: from[0], y: from[1] } })
    const gesture: OpenGesture = { kind: 'touch', at: { x: from[0], y: from[1] } }
    this.openGestures.set(sessionId, gesture)
    for (let i = 1; i <= STEPS; i++) {
      await delay(interval)
      if (this.openGestures.get(sessionId) !== gesture) return this.leftMidGesture(sessionId, 'swipe')
      const t = i / STEPS
      this.send({
        type: 'input:touch:move',
        sessionId,
        // The last is `to` itself, not 1 × the path, which floating point can leave a hair off.
        payload: i === STEPS ? { x: to[0], y: to[1] } : { x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t },
      })
    }
    await delay(interval)
    const moveTo = (payload: { x: number; y: number }) => this.send({ type: 'input:touch:move', sessionId, payload })
    if (hold > 0 && !(await holdStill(to, hold, moveTo, () => this.openGestures.get(sessionId) === gesture))) {
      return this.leftMidGesture(sessionId, 'swipe')
    }
    if (!this.closeGesture(sessionId, gesture)) return this.leftMidGesture(sessionId, 'swipe')
    this.send({ type: 'input:touch:end', sessionId, requestId, payload: { x: to[0], y: to[1] } })
    // A swipe that stays put is a hold to Android's adb path, which replays it after the end arrives — as a long press.
    await this.awaitInputAck(sessionId, requestId, 'swipe', durationMs + hold)
  }

  /** `replace`: the text takes the field's contents' place (#1404). Sent only when true, so the wire is as before. */
  async typeText(sessionId: string, text: string, replace?: boolean): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'input:type', sessionId, requestId, payload: { text, ...(replace ? { replace: true } : {}) } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'input:type-done' || m['type'] === 'input:type-error')
        && m['sessionId'] === sessionId && m['requestId'] === requestId,
      15_000,
      'type text',
      sessionId,
    )
    if (msg['type'] === 'input:type-error') {
      const reason = asInputErrorReason(msg['reason'])
      const detail = `${(msg['message'] as string) ?? 'no detail'}${unknownReasonNote(msg['reason'])}`
      // Not a refusal: the text may still land (#1398), so a capture replay must not type it again as keys, which it
      // does for an `InputRefusedError`.
      if (reason === 'unconfirmed') {
        const failure = this.failed(sessionId, `type text was not confirmed: ${detail} — it may have reached the device, so do not repeat it blindly`)
        throw new InputUnconfirmedError(failure.message, { cause: failure })
      }
      throw new InputRefusedError(reason, this.failed(sessionId, `type text was refused by the device (${reason}): ${detail}`))
    }
  }

  async pressKey(sessionId: string, code: string, modifiers?: readonly KeyModifier[]): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'input:key', sessionId, requestId, payload: { code, modifiers: keyModifierBits(modifiers) } })
    await this.awaitInputAck(sessionId, requestId, `pressKey ${code}`)
  }

  async pressButton(sessionId: string, name: string): Promise<void> {
    const requestId = newRequestId()
    this.send({ type: 'input:button', sessionId, requestId, payload: { name } })
    await this.awaitInputAck(sessionId, requestId, `pressButton ${name}`)
  }

  /**
   * A touch held still for `durationMs`. No move frames: a long press is recognised by the app's own timer, so a
   * pointer that stays down is the whole gesture on every backend. The ack may come up to `durationMs` later than a
   * tap's, because Android's adb path replays the hold after the end arrives.
   */
  async longPress(sessionId: string, x: number, y: number, durationMs: number): Promise<void> {
    const payload = { x, y }
    const requestId = newRequestId()
    this.send({ type: 'input:touch:start', sessionId, payload })
    const gesture: OpenGesture = { kind: 'touch', at: payload }
    this.openGestures.set(sessionId, gesture)
    await delay(durationMs)
    if (!this.closeGesture(sessionId, gesture)) return this.leftMidGesture(sessionId, 'longPress')
    this.send({ type: 'input:touch:end', sessionId, requestId, payload })
    await this.awaitInputAck(sessionId, requestId, 'longPress', durationMs)
  }

  /**
   * Two fingers from `start` to `end` over `durationMs`. Both agents inject each move the moment it arrives, so the
   * pace is set here: the moves are spread over the duration as `swipe`'s are, and sent at once a recogniser would
   * read them as a jump. The last move is the end position — `input:pinch:end` carries none.
   */
  async pinch(sessionId: string, start: PinchFingers, end: PinchFingers, durationMs: number): Promise<void> {
    const STEPS = 8
    const interval = durationMs / STEPS
    const at = (t: number) => ({
      f0: { x: start[0][0] + (end[0][0] - start[0][0]) * t, y: start[0][1] + (end[0][1] - start[0][1]) * t },
      f1: { x: start[1][0] + (end[1][0] - start[1][0]) * t, y: start[1][1] + (end[1][1] - start[1][1]) * t },
    })
    this.send({ type: 'input:pinch:start', sessionId, payload: at(0) })
    const gesture: OpenGesture = { kind: 'pinch' }
    this.openGestures.set(sessionId, gesture)
    for (let i = 1; i <= STEPS; i++) {
      await delay(interval)
      if (this.openGestures.get(sessionId) !== gesture) return this.leftMidGesture(sessionId, 'pinch')
      this.send({ type: 'input:pinch:move', sessionId, payload: at(i / STEPS) })
    }
    this.closeGesture(sessionId, gesture)
    const requestId = newRequestId()
    this.send({ type: 'input:pinch:end', sessionId, requestId })
    await this.awaitInputAck(sessionId, requestId, 'pinch')
  }

  /** Whether `gesture` was still this session's open one, forgetting it if so. Compared by identity, not by session:
   *  a gesture opened after a leave and a re-join must not be closed, or moved, by one the leave already ended. */
  private closeGesture(sessionId: string, gesture: OpenGesture): boolean {
    if (this.openGestures.get(sessionId) !== gesture) return false
    this.openGestures.delete(sessionId)
    return true
  }

  /**
   * Turn the device to `orientation`, resolving once a chrome says it is held that way. Sends nothing when the latest
   * chrome already does. Waits for **the chrome that names the target**, not the first one: an Android body coming
   * upright sends two to four on the way (measured). The waiter is registered before the turn is sent, so a fast
   * answer is not missed. Not the app's orientation — a portrait-locked app stays portrait, and that is right: the
   * step turns the device, as the dashboard's Rotate does.
   */
  async setOrientation(sessionId: string, orientation: 'portrait' | 'landscape', timeoutMs: number): Promise<void> {
    const chrome = await this.chrome(sessionId, timeoutMs)
    if (!chrome) throw markEnvironmentFailure(this.failed(sessionId, `setOrientation: the device sent no chrome within ${timeoutMs / 1000}s, so which way it is held is unknown`))
    const now = chromeOrientation(chrome)
    if (now === undefined) {
      const which = 'framePng' in chrome ? 'a multi-panel iOS device, whose turn includes its panel\'s own (#1116)' : 'an Android backend without a body turn (scrcpy)'
      throw new DeviceLacksError(this.failed(sessionId, `setOrientation: this is ${which}, which does not report which way it is held, so a turn could not be confirmed`).message)
    }
    if (now === orientation) return
    const turned = this.waitFor(
      (m) => m['type'] === 'session:chrome' && m['sessionId'] === sessionId && typeof m['payload'] === 'object' && m['payload'] !== null
        && chromeOrientation(m['payload'] as ChromePayload) === orientation,
      timeoutMs, `turn to ${orientation}`, sessionId,
    )
    try {
      this.send({ type: 'input:rotate', sessionId, payload: { orientation } })
    } catch (e) {
      // Nobody is left to hear it: a rejection nothing handles ends the process.
      turned.catch(() => {})
      throw e
    }
    try {
      await turned
    } catch (e) {
      if (e instanceof RequestTimeoutError) throw markEnvironmentFailure(this.failed(sessionId, `setOrientation: the device did not report ${orientation} within ${timeoutMs / 1000}s`))
      throw e
    }
  }

  /**
   * Put the device in its most closed (`folded`) or most open (`unfolded`) posture, resolving once it reports that
   * posture as current. **An empty list is not an answer**: iOS sends one before the device is ready and one in the
   * middle of a fold (measured), so this waits for a list with postures in it, and only a deadline with none says the
   * device does not fold. A list of other than two refuses: which end is "open" is then not certain (protocol
   * `DevicePosture`; a rear-display posture would sort last).
   */
  async setPosture(sessionId: string, posture: 'folded' | 'unfolded', timeoutMs: number): Promise<void> {
    let list = this.postures.get(sessionId)
    if (!list || list.postures.length === 0) {
      try {
        const msg = await this.waitFor(
          (m) => m['type'] === 'device:postures' && m['sessionId'] === sessionId && isPostures(m['payload']) && m['payload'].postures.length > 0,
          timeoutMs, 'device postures', sessionId,
        )
        list = msg['payload'] as PosturesPayload
      } catch (e) {
        if (e instanceof RequestTimeoutError) {
          throw new DeviceLacksError(this.failed(sessionId, `setPosture: this device reported no postures within ${timeoutMs / 1000}s — it does not fold`).message)
        }
        throw e
      }
    }
    if (list.postures.length !== 2) {
      throw markEnvironmentFailure(this.failed(sessionId, `setPosture: the device offers ${list.postures.length} postures, so which is ${posture} is not certain (expected two)`))
    }
    const target = (posture === 'folded' ? list.postures[0] : list.postures[1])!.id
    if (list.currentId === target) return
    const arrived = this.waitFor(
      (m) => m['type'] === 'device:postures' && m['sessionId'] === sessionId && isPostures(m['payload']) && m['payload'].currentId === target,
      timeoutMs, `posture ${posture}`, sessionId,
    )
    try {
      this.send({ type: 'input:posture', sessionId, payload: { postureId: target } })
    } catch (e) {
      arrived.catch(() => {})
      throw e
    }
    try {
      await arrived
    } catch (e) {
      if (e instanceof RequestTimeoutError) throw markEnvironmentFailure(this.failed(sessionId, `setPosture: the device did not report ${posture} within ${timeoutMs / 1000}s`))
      throw e
    }
  }

  /**
   * Take the device offline or bring it back, resolving to what it answers, `available: false` included: the engine
   * judges it (`FlowNetwork`). Rejects when nothing answered or the switch never reached a device.
   */
  async setNetwork(sessionId: string, offline: boolean): Promise<NetworkStatePayload> {
    const requestId = newRequestId()
    const what = `network ${offline ? 'offline' : 'online'}`
    const answered = this.waitFor(
      (m) => (m['type'] === 'network:state' || m['type'] === 'network:error') && m['sessionId'] === sessionId && m['requestId'] === requestId,
      NETWORK_ANSWER_MS, what, sessionId,
    )
    // Before the send: an answer that never comes may still have landed.
    const owed = this.tookOffline.get(sessionId)
    if (offline) this.tookOffline.set(sessionId, requestId)
    const undoes = this.tookOffline.get(sessionId)
    try {
      this.send({ type: 'network:set', sessionId, requestId, payload: { offline } })
    } catch (e) {
      answered.catch(() => {})
      throw e
    }
    const msg = await answered
    if (msg['type'] === 'network:error' && msg['reason'] === 'unsupported') {
      // This one changed nothing; an earlier one the device took is still to undo.
      if (this.tookOffline.get(sessionId) === requestId) {
        if (owed === undefined) this.tookOffline.delete(sessionId)
        else this.tookOffline.set(sessionId, owed)
      }
      throw new NetworkUnsupportedError(this.failed(sessionId, `${what} failed: ${String(msg['message'])}`).message)
    }
    if (msg['type'] === 'network:error' || !isNetworkState(msg['payload'])) {
      throw markEnvironmentFailure(this.failed(sessionId, `${what} failed: ${typeof msg['message'] === 'string' ? msg['message'] : 'the answer could not be read'}`))
    }
    // Not an offline sent after this one: its answer is still to come.
    if (isBackOnline(msg['payload']) && this.tookOffline.get(sessionId) === undoes) this.tookOffline.delete(sessionId)
    return msg['payload']
  }

  /** How many times this session's device was reported back online by itself (`enforcement-lost`). */
  networkLost(sessionId: string): number {
    return this.networkLosses.get(sessionId) ?? 0
  }

  /** A gesture `leaveSession` closed while its sender was still pacing it: the leave is why, and it says so. */
  private leftMidGesture(sessionId: string, what: string): never {
    throw new SessionLeftError(`${what} failed: this client left session ${sessionId} while the gesture was in progress — it was ended where it was`)
  }

  /**
   * The session's chrome, or the next one to arrive within `timeoutMs`; `null` when none did. The relay sends it at
   * join and boot, so by the time a flow starts it is normally here already.
   */
  async chrome(sessionId: string, timeoutMs: number): Promise<ChromePayload | null> {
    const known = this.chromes.get(sessionId)
    if (known) return known
    try {
      const msg = await this.waitFor((m) => m['type'] === 'session:chrome' && m['sessionId'] === sessionId, timeoutMs, 'device chrome', sessionId)
      return msg['payload'] as ChromePayload
    } catch (e) {
      if (e instanceof RequestTimeoutError) return null
      throw e
    }
  }

  /**
   * Waits for the terminal input's ack and turns a refusal into the step's failure, with the reason on it.
   *
   * Without this a refused input was reported as a **UI** problem: the tap landed nowhere, the next
   * `assertVisible` polled until its own deadline, and the flow failed with "selector not found". For a test
   * runner that is the worst place to lose a cause.
   *
   * The typed reason now also reaches the flow result. `runFlow` catches every throw from a step as
   * `status: 'failed'`, so `RelayDriver` marks environmental refusals and the CLI can return exit 2
   * without parsing this message. Product reasons remain ordinary flow failures and return exit 1.
   *
   * **No automatic retry, deliberately.** `channel-starting` is the reason that would succeed 200ms later, and
   * retrying it here would be one line — but the retry belongs to whoever owns the step's timeout, not to a
   * transport method that cannot see it. `RelayDriver` is where a policy would go. Naming the reason is what
   * makes that decision possible at all; today it is not even visible.
   *
   * **Silence fails the step, but it is never reported as a drop.** A draft said silence "means an agent older
   * than the ack contract"; that is false and the repo already records why. `SessionInput.ackInput` awaits an
   * `isBooted` verify — an untimed `simctl list` — on the first input after a boot or reconnect, on the same
   * Mac the relay gates at 80% CPU, so **an ack past this window can belong to an input that did land.**
   * `mcp-server` answers that with "could not confirm" and never with "dropped" (#457), and the reasoning
   * transfers: a flow cannot continue on an unconfirmed input the way an LLM can re-observe the screen, so
   * the step fails — but "tap timed out" reads as *the tap did not happen*, which is the same false certainty
   * this change exists to remove with the sign flipped.
   */
  private async awaitInputAck(sessionId: string, requestId: string, what: string, extraMs = 0): Promise<void> {
    let msg: RelayMsg
    try {
      msg = await this.waitFor(
        (m) => (m['type'] === 'input:done' || m['type'] === 'input:error')
          && m['sessionId'] === sessionId && m['requestId'] === requestId,
        INPUT_ACK_TIMEOUT_MS + extraMs,
        what,
        sessionId,
      )
    } catch (e) {
      // Already the most specific thing anyone can say about this input: the session it was addressed to is
      // gone, and by name. Re-wrapping would bury that a `cause` deeper and add nothing.
      //
      // `SessionLeftError` joins it for the same reason and **only because its prose already carries the
      // warning below**. Wrapping it would say the request was "not confirmed" without saying the caller
      // is what ended it; rethrowing a message that did not mention the device would drop "may have
      // reached the device". The class is rethrown here because the message does both jobs, not because
      // the cause outranks the warning.
      if (e instanceof SessionEndedError || e instanceof SessionLeftError) throw e
      // The step fails either way and for the same reason — the reply is unconfirmed — but only a
      // deadline is evidence about the *agent*. A closed relay says nothing about whether it acks,
      // so accusing it of being old or slow there would be a false diagnosis in the one place an
      // operator goes looking.
      //
      // An agent the relay has told us is **away** is the same false accusation with a second source: the
      // ack cannot arrive because the agent is not there, and this warning would send whoever reads it to
      // check agent versions. Narrowed to `away` rather than to any note — a rebound session is answering
      // again, so silence on it is once more the agent's to explain.
      if (e instanceof RequestTimeoutError && !this.lifecycle.get(sessionId)?.away) {
        this.warnInputAckSilence(sessionId)
      }
      // **No note appended here.** Both rejection sources already carry it — `waitFor` at the deadline and
      // the close handler on a dropped socket — so adding one produced the clause twice in the same
      // sentence. One source, and the wrapper says only what the wrapper knows.
      throw new InputUnconfirmedError(
        `${what} was not confirmed (${(e as Error).message}) — it may have reached the device, so do not ` +
        'repeat it blindly',
        { cause: e },
      )
    }
    if (msg['type'] !== 'input:error') return
    // **`reason` is required on the wire as of #491, and this branch stays.** That is not an oversight: this
    // client reads inbound as `Record<string, unknown>` on purpose (see `RelayMsg` above), so the declaration
    // obliges producers and buys this call site nothing. What can still arrive without one is an agent
    // outside this repo that predates the field — the population the required declaration exists to correct
    // and cannot retroactively fix. Absent reads as `channel-unavailable`; a member this build does not know as
    // `unconfirmed` (protocol/AGENTS.md), which no in-repo agent sends on `input:error` today.
    const reason = asInputErrorReason(msg['reason'])
    const detail = `${(msg['message'] as string) ?? 'no detail'}${unknownReasonNote(msg['reason'])}`
    if (reason === 'unconfirmed') {
      const failure = this.failed(sessionId, `${what} was not confirmed: ${detail} — it may have reached the device, so do not repeat it blindly`)
      throw new InputUnconfirmedError(failure.message, { cause: failure })
    }
    throw new InputRefusedError(reason, this.failed(sessionId, `${what} was refused by the device (${reason}): ${detail}`))
  }

  async openUrl(sessionId: string, url: string): Promise<void> {
    // Correlated by `requestId`, not by `sessionId` + type. Two `open-url` calls on one session are
    // sequential today (the engine awaits each step), so this changes nothing observable here — it is
    // the pattern the remaining pairs follow, and the input acks are where it stops being cosmetic.
    const requestId = newRequestId()
    this.send({ type: 'open-url', sessionId, requestId, payload: { url } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'open-url:done' || m['type'] === 'open-url:error') && m['requestId'] === requestId,
      15_000,
      'open url',
      sessionId,
    )
    if (msg['type'] === 'open-url:error') throw this.failed(sessionId, (msg['message'] as string) ?? 'open url failed')
  }
}

function isLaunchApplied(v: unknown): v is LaunchApplied {
  const names = (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === 'string')
  return typeof v === 'object' && v !== null && names((v as Record<string, unknown>)['arguments']) && names((v as Record<string, unknown>)['env'])
}
