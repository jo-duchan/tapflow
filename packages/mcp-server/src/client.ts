import { randomUUID } from 'node:crypto'
import type {
  AgentResources,
  NetworkStatePayload,
  BootRefusalReason, BrowserToRelay, CaptureObservation, ChromePayload, DeviceSummary, RunResetReport, PosturesPayload, InputErrorReason, LaunchApplied, LaunchOptions, ReachResult, ReachTarget, SessionTerminatedReason, UIElement,
  CapturePhase,
} from '@tapflowio/protocol'
import { AdmissionRefusedError, DeviceLacksError, EnvironmentStepError, NetworkUnsupportedError, TransientQueryError, formatError, markEnvironmentFailure, authHeader, fetchWithToken, fixedToken, lookupBuild, reachRequest, readReachResults, readFieldBody, type FieldRead, tokenRefusal, keyModifierBits, holdStill, MAX_HOLD_MS, isBackOnline, isNetworkState, NETWORK_ANSWER_MS, type BuildLookup, type KeyModifier, type TokenSource, type LastAction } from '@tapflowio/flow-runner'

// Protocol owns the wire shape; this file used to declare an identical copy under a name the
// relay uses for a *different* shape. Kept exported as `DeviceInfo` because that is this
// package's public name for it.
export type { DeviceSummary as DeviceInfo }
import { WebSocket } from 'ws'
import { hasLaunchValues } from '@tapflowio/protocol/launch'
import { chromeOrientation, interfaceTurnOf, type InterfaceTurn } from '@tapflowio/protocol/screen'

export interface AgentSession {
  agentName?: string
  platform?: string
  resources?: AgentResources
  devices: DeviceSummary[]
}

export interface BuildInfo {
  id: number
  versionName: string
  buildNumber: string
  platform: string
  /** The build's own bundle ID: the one a flow's `appId` must match on this build's platform. */
  bundleId: string | null
  statusLabel: string | null
  createdAt: string
}

export interface AppInfo {
  id: number
  name: string
  /** The iOS ID when the app has different ones per platform (#1086); `bundleIds` has both. */
  bundleId: string
  bundleIds: { ios: string | null; android: string | null }
  platform: string
  builds: BuildInfo[]
}

/**
 * A run record as `list_runs` gives it (B3): enough to pick the run to read, nothing the dashboard alone uses. The
 * relay's own shape is `GET /api/v1/runs` in relay `api/runs.ts`.
 */
export interface RunInfo {
  id: string
  status: string
  failureKind: string | null
  errorMessage: string | null
  exitCode: number | null
  build: string | null
  buildId: number | null
  ci: { branch: string | null; commit: string | null; jobUrl: string | null } | null
  /** `skipped` is the flows the run chose not to replay (another app's, or filtered out by tag). `flaky` counts those of
   *  `passed` that failed first and passed on a retry; absent when none did. */
  flows: { passed: number; flaky?: number; failed: number; skipped: number; total: number }
  createdAt: string
  finishedAt: string | null
  /** The run's dashboard page, for the person the agent works for. */
  url: string
}

export interface RunFlowInfo {
  idx: number
  name: string
  file: string | null
  status: string
  failureKind?: string | null
  failureMessage?: string | null
  durationMs?: number
  device?: { name: string | null; platform: string | null } | null
  steps?: unknown[]
  hasScreenshot?: boolean
  /** Why a flow has no screenshot: `too-large`, `not-image`, `storage-full` (the relay refused it) or `not-taken`. */
  screenshotNote?: string | null
  /** It failed, then passed when run again. Its steps, message and screenshot are the failed attempt's. */
  flaky?: true
  /** The attempts after the first one failed. */
  retries?: unknown[]
}

export interface RunDetailInfo extends Omit<RunInfo, 'flows'> {
  flows: RunFlowInfo[]
}

export interface RunFilter {
  status?: string
  buildId?: number
  flow?: string
  ci?: boolean
  limit?: number
  /** `nextCursor` from an earlier page: the runs older than it. */
  before?: string
}

const RUNS_LIMIT_MAX = 50

/** `GET /api/v1/runs` items and `/runs/:id`, as far as these read them. */
interface RawRun {
  id: string
  status: string
  failureKind: string | null
  errorMessage: string | null
  exitCode: number | null
  ci: { branch: string | null; commit: string | null; jobUrl: string | null } | null
  build: { id: number; appName: string | null; versionName: string | null; buildNumber: string | null } | null
  flowsTotal: number
  flowsPassed?: number
  flowsFailed?: number
  flowsFlaky?: number
  flowsSkipped?: number
  createdAt: string
  finishedAt: string | null
}

// One node of `ui:tree:response`. This used to be a hand-written mirror of `agent-core`'s `UIElement`,
// with a comment saying so — the drift `@tapflowio/protocol` exists to remove. L4a moved the type into
// protocol (a leaf both this package and the agents can reach) and this re-export is what is left.
export type { UIElement } from '@tapflowio/protocol'

type RelayMsg = Record<string, unknown>
const UI_ROLES = new Set(['button', 'text', 'input', 'image', 'checkbox', 'switch', 'slider', 'list', 'cell', 'tab', 'other'])
/** An error body worth quoting: a short text, not a proxy's page. */
const shortText = (text: string): string | undefined => {
  const line = text.trim()
  return line && line.length <= 200 && !line.startsWith('<') ? line : undefined
}
const PERMANENT_QUERY_STATUSES = new Set([400, 401, 403, 404, 409])
const MAX_TIMER_MS = 2_147_483_647
// Same cap as a flow's `durationMs`: a hold or a pinch keeps a pointer down for its whole length, and nothing lifts one
// a client left open.
const MAX_GESTURE_MS = 60_000

function isUIElement(value: unknown): value is UIElement {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const frame = record.frame
  if (typeof frame !== 'object' || frame === null || Array.isArray(frame)) return false
  const rect = frame as Record<string, unknown>
  if (typeof record.role !== 'string' || !UI_ROLES.has(record.role) || typeof record.label !== 'string' || typeof record.enabled !== 'boolean') return false
  if (record.identifier !== undefined && typeof record.identifier !== 'string') return false
  if (record.rawRole !== undefined && typeof record.rawRole !== 'string') return false
  if (record.placeholder !== undefined && typeof record.placeholder !== 'string') return false
  if (record.rowLabel !== undefined && typeof record.rowLabel !== 'string') return false
  if (record.secure !== undefined && typeof record.secure !== 'boolean') return false
  if (record.focused !== undefined && typeof record.focused !== 'boolean') return false
  const x = rect.x
  const y = rect.y
  const width = rect.width
  const height = rect.height
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return false
  return (x as number) >= 0 && (y as number) >= 0 && (width as number) >= 0 && (height as number) >= 0
    && (x as number) + (width as number) <= 1 && (y as number) + (height as number) <= 1
}

/**
 * Matches a reply whose correlator is **optional** — the lifecycle pair only. An absent `requestId` means
 * "this frame answers no request", and the two ways that reaches *this* client are worth telling apart:
 * `device:boot-error` has a producer that never has a request behind it (Android reporting a stream that
 * died mid-session), so that half is permanent; an id-less `device:ready` here can only be an agent
 * predating the echo, so that half is compatibility slack. Both are accepted and logged rather than
 * dropped. What does **not** arrive here is the relay's replayed `device:ready`: it carries no `sessionId`,
 * so the comparison ahead of this call excludes it — see the "not satisfied by the replay" test. A present
 * one must match, and what that buys is narrower than it looks — worth stating exactly, because the
 * obvious claim ("it tells two concurrent boots apart") used to be false. The agents answered a
 * **superseded** boot not at all: `bootSeq` made every checkpoint after a newer boot return silently, so of
 * two overlapping boots only the winner ever replied and one waiter timed out either way — what the
 * correlator changed was *which*. Since #526 both agents answer the abandoned boot as well, addressed to its
 * own request, so the claim is now true and the loser fails with a reason instead of running to its
 * deadline. The correlator is what makes that reply reach the waiter it belongs to.
 * `dispatch` resolves the first waiter whose predicate matches and stops, so on `sessionId` + type alone
 * that single reply went to the boot registered **first** — the superseded one — and the boot that
 * actually happened timed out. The correlator sends it to the request it answers.
 *
 * Deliberately **not** used for the app commands or clipboard. Their correlator is required, and
 * lending them this fallback would restore the ambiguity that work removed — see
 * 「No fallback, and one policy at the door」 in protocol/AGENTS.md.
 */
function correlatesWith(msg: RelayMsg, requestId: string): boolean {
  const id = msg['requestId']
  if (id === undefined) {
    console.error(`[tapflow] ${String(msg['type'])} carried no requestId — matched on sessionId instead`)
    return true
  }
  return id === requestId
}

interface Waiter {
  predicate: (msg: RelayMsg) => boolean
  resolve: (msg: RelayMsg) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
  /** Which session this waiter belongs to, so a `session:terminated` settles **that** session's waiters and
   *  no others. This class is a long-lived stdio process and an LLM can hold several sessions at once, so
   *  rejecting the whole array would fail commands on devices that are perfectly healthy — which is the
   *  cross-session confusion #512's first finding removed from the join. Absent on `agents:list`, which
   *  carries no session on the wire.
   *
   *  The field is new, and the reason it had to be is recorded a few lines down on `addressSkewLogged`: the
   *  session id lives inside `predicate` as a closure variable and cannot be read back out. That note says
   *  keying per session "is not available"; it is available now, by putting the id on the record rather than
   *  by guessing it. */
  sessionId?: string
  /** The socket the request went out on: a socket's close settles its own waiters, not those of the socket that
   *  replaced it, whose answers can still arrive (CodeRabbit on #1190). Null when none was open. */
  socket: WebSocket | null
}

/** What a refused boot tells the calling agent, per `BootRefusalReason`: a reason added to the union is a compile
 *  error here until it has words. */
const BOOT_REFUSALS: Record<BootRefusalReason, string> = {
  'host-booting': 'another device is still booting on this Mac. Call boot_device again in about 30 seconds.',
  'host-memory-critical': 'this Mac is critically short of memory. Call boot_device again in about a minute, or stop a device you no longer need.',
  'host-at-capacity': 'this Mac already runs as many automation devices as it allows, and all are in use. Call boot_device again once one is released, or use a device that is already up.',
}

/**
 * The caller left this session while a request was still in flight (#514).
 *
 * **Not `SessionEndedError`, and not a subclass of it.** That one's content is *the relay ended this and
 * that much is certain*, carried in a `reason` this case has no value for — nobody terminated anything,
 * the caller walked away from a session that is still there. The next move differs too: that one says
 * call `list_devices` and `connect_device` for a live session, this one says re-join if you still want
 * this one.
 *
 * **The prose carries the uncertainty itself**, and that is load-bearing rather than stylistic.
 * `awaitInputAck` branches on class: a class it does not know falls through `if (!timedOut &&
 * !disconnected) throw e` and its `Could not confirm … do not repeat` wording never runs. Wrapping this
 * error instead would bury the cause. Both are needed, so the message states both — the same shape
 * `SessionEndedError` has, and the reason its guard is a bare rethrow.
 */

export class SessionLeftError extends Error {}

function leftError(sessionId: string): SessionLeftError {
  return new SessionLeftError(
    `This client left session ${sessionId} while the request was in flight. Whether it reached the ` +
    'device is unknown, so check device state rather than assuming it did nothing, and do not repeat ' +
    'the request blindly. Call connect_device again if you still want this session.',
  )
}

/**
 * The relay said this session ended while a request was still in flight (#512, finding 4).
 *
 * Its own class because it carries a certainty a timeout does not. `Request timed out` says no reply
 * arrived in time; this says the session a reply would have been addressed to **no longer exists** — the
 * relay removes it in the same breath as sending the message. What stays unknown is what every
 * unconfirmed reply leaves unknown, and the prose keeps the two apart rather than reporting a clean
 * failure the caller could act on as if the device were untouched.
 */
export class SessionEndedError extends Error {
  constructor(message: string, readonly reason: SessionTerminatedReason | 'unknown') {
    super(message)
  }
}

/**
 * A waiter that reached its deadline, and one that lost the socket.
 *
 * Classes rather than the two sentinel strings `awaitInputAck` used to compare against
 * (`e.message === 'Request timed out'`, `=== 'WebSocket closed'`). The comparison was exact, and the
 * moment a deadline started carrying *why* it expired, both branches would have silently stopped
 * matching — including the one that decides whether an unanswered input is reported at all. A message is
 * prose for whoever reads it; the kind is what the code is allowed to branch on.
 */
class RequestTimeoutError extends Error {}
class RelayClosedError extends Error {
  constructor(message: string, readonly closeDetail: string) {
    super(message)
  }
}

/**
 * What the relay has told us about a session, for the three messages this client used to drop.
 *
 * **Only `terminated` settles waiters here.** `agent-away` and `rebound` are held as state, and
 * holding them is precisely why they settle nothing beyond that:
 *
 * - `agent-away` means the relay is *holding* the session for `TAPFLOW_AGENT_GRACE_MS` (15s by default) so
 *   a reconnecting agent keeps it. Rejecting here kills the case the grace exists for.
 * - `rebound` settles nothing client-side (#885). The relay answers the boots the rebind stranded
 *   with a correlated `device:boot-error` itself — it is the only layer that knows which agent
 *   socket each boot went to — while every other request type keeps waiting. Both agents reconnect
 *   without restarting the process, so the request is still running and its reply goes out through
 *   `sendMsg`, which reads the socket at *completion* time: finish after the reconnect and the reply
 *   lands and matches on `requestId`; finish during the backoff and `this.ws` is null and `?.`
 *   swallows it. For a non-boot request a rebound is therefore not evidence that no answer can come
 *   (#573 stays separate). Settling a boot here instead would fail a recovery boot the new agent was
 *   already handling, which is the defect #885 removes.
 *
 * What they are good for is the **deadline**. Three of this file's ten waiters are shorter than the grace
 * — `awaitInputAck` is 2s against 15s — and three more sit exactly on it, so for those no outcome message
 * can arrive in time, and this state is the only thing that knows why the wait ended.
 */
interface SessionLifecycle {
  /** `session:agent-away` seen with no outcome yet. Cleared by either outcome. */
  away: boolean
  /** `session:rebound` seen. The agent is back, but `_scheduleReconnect` cleared its `deviceStates`, so the
   *  session's device binding is gone until something boots it again. The simulator and the app are **not**
   *  gone — the agent keeps `AppUnderTest` outside that map so the app keeps running — which is why the
   *  advice here is "boot again", never "the device reset". */
  needsReboot: boolean
  /** `session:terminated`'s reason, or `null` while the session is alive. Terminal: ids are not reused. */
  terminated: SessionTerminatedReason | 'unknown' | null
}

/** How long to wait for a boot before giving up on it.
 *
 * **Larger than either agent's own boot ceiling, and that is the whole point.** iOS polls for up to 90s
 * (`SimctlWrapper.BOOT_READY_TIMEOUT_MS`) and Android for up to 120s
 * (`EmulatorLauncher.BOOT_READY_TIMEOUT_MS`) before answering `device:boot-error` themselves. A client
 * that gives up first replaces a reason with a bare timeout — `mcp-server` sat at 30s, inside both (#549).
 *
 * The margin over 120s is not decoration: those constants bound **one stage** of a boot — the wait for the
 * device to report itself up — and not the request. (Narrower still on iOS, where `BOOT_POLL_READ_TIMEOUT_MS`
 * is what bounds a single reading inside that wait.) A boot also runs `listDevices`, possibly `shutdown` and
 * `erase`, the boot itself, then opens a stream, none of which has a named ceiling. The margin is the
 * allowance for those, and `scripts/__tests__/bootDeadlineOutlivesAgent.test.mjs` requires it to be there
 * rather than checking a bare inequality, which today's flow-runner (120s against Android's 120s) would
 * have passed. **A margin is not the same as a ceiling** — nothing enforces a total, which is #588.
 *
 * This is **not** the backstop for a dead agent, which is the thing it looks like. The relay declares an
 * agent away and terminates the session after its grace window, and `session:terminated` settles every
 * waiter here — in ~15s when the agent process dies and its socket sends a FIN, and in ~60s when the
 * connection is merely lost, since the relay then has to notice through the heartbeat first (30s interval,
 * 1.5 of them to declare it dead) before the 15s grace starts. Both clear this deadline with room. What it
  * actually covers is a request no live relay will ever answer — whatever is not yet known. A boot
  * stranded by a rebind used to be that request (a new agent never saw the boot, #583), but the relay
  * now answers it with a correlated `device:boot-error` instead of leaving it to burn this deadline
  * (#885). Against a relay older than that, the client-side settle is gone and the boot waits out
  * the deadline again, as it did before #865 — a slow answer, not a wrong one.
 *
 * **The cost is real and belongs here rather than in a changelog.** A wedged relay now blocks a caller for
 * three minutes where it used to fail in 30 seconds, and an MCP host with its own 60s tool timeout will cut
 * in first with a message that says nothing about tapflow. That trade is deliberate — the alternative is
 * the one #549 is about, where a boot that is simply slow reports a failure that never happened — but a
 * host timeout below this number turns the diagnosis back into silence.
 */
const BOOT_DEADLINE_MS = 180_000

/**
 * How long to wait for an install to answer.
 *
 * **Raised from an inline 60_000 because installing now includes a download.** A relay on another
 * host hands the agent a ticket and the agent fetches the build over HTTP, so bytes on the wire sit
 * inside this budget where before it was a local extract. 29MB measured over a slow tunnel is most
 * of a minute on its own.
 *
 * Below the relay's 180s ticket TTL on purpose, so a ticket never expires under a request still
 * being awaited.
 *
 * **Nothing enforces that ordering.** `bootDeadlineOutlivesAgent.test.mjs` is the shape that would —
 * it reads named constants out of two packages and compares them — and naming this one is the first
 * of the three things such a guard would need. The other two are missing: `flow-runner`'s matching
 * deadline is still an inline `120_000` (`RelayClient.ts`), and no check reads `TICKET_TTL_MS` at
 * all. Said plainly rather than implied, because a comment that sounds like it describes a guard is
 * how a guard stops being written.
 */
const INSTALL_DEADLINE_MS = 120_000
/**
 * How long `launch_app` waits for the agent. The same as flow-runner's (`sessionChannel.ts`): on iOS 27 the first
 * `simctl launch` after a boot alone took 8.6–12.0 s (3/3, Mac mini), and with the agent's own work on top a 15 s wait
 * refused launches that went on to succeed (seen 3 times in an afternoon of MCP Flow Capture runs).
 */
const LAUNCH_DEADLINE_MS = 30_000

/** A run reset's wait: the agent's own budget (60 s) and a reinstall's longest step, as the dashboard's dialog waits. */
const RUN_RESET_DEADLINE_MS = 150_000

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * What the caller should do about a refused input, keyed by the wire reason.
 *
 * The caller here is a language model, so this is advice rather than a machine action — and that is
 * the decision, not a limitation. An automatic retry inside this client would hide a duplicate-input
 * hazard from the only party able to judge it: `no-gesture` in particular can mean either "nothing
 * reached the device" or "the opening frames already landed and only the last was refused", and the
 * wire cannot tell them apart (see the note on tapflow#491). A client that retried would sometimes
 * apply a drag twice with nobody able to see that it had. `TapflowClient` also drives `run_flow`, so
 * a retry here would make deterministic replay non-deterministic.
 */
export const REASON_ADVICE: Record<InputErrorReason, string> = {
  'not-booted': 'The device is not running. Call boot_device for this session before sending input.',
  'channel-unavailable': 'The input channel is gone. Reconnect the session before sending more input; repeating this input will not help.',
  'channel-starting': 'The input channel is still coming up. The same input is safe to send again in a moment.',
  // Deliberately stricter than the protocol table, which says "may retry once". The only producer is
  // Android's pointer dispatch, and `android-agent/AGENTS.md` records what the call deadline does and
  // does not buy: it cancels our call, not a request the emulator already applied, so the case it
  // actually fires in is a connected-but-unresponsive emulator where "did it land" is unknowable and
  // "a caller that retries on the error can double it". That analysis postdates and corrects the
  // source comment on `dispatchTo`, which still reads "safe to retry". Which of the two the protocol
  // table should follow is open (tapflow#491); until it is settled the advice a model acts on takes
  // the side that cannot double an input.
  'dispatch-failed': 'The device rejected the input, and whether it landed is not knowable. Do not repeat it.',
  unsupported: 'This input is not supported on the active connection to the device. Do not retry it.',
  malformed: 'The message did not carry what the input needs. This is a bug in tapflow rather than something to retry.',
  'no-gesture': 'The gesture this input was completing is gone. Part of it may already have been applied to the device, so repeating it may duplicate what landed.',
  // The only entry in this table that can promise nothing landed, and the promise is what makes it
  // actionable: the relay refused the frame at its door, before any agent saw it. Every other reason
  // leaves partial delivery open, which is why none of them says "retry" without a hedge.
  'not-session-owner': 'You do not hold this session, so the input was refused and nothing reached the device. Call connect_device for it first, then send the input again — the accompanying message says whether the session is idle or held by someone else. If the join is refused it is in use; pick another device.',
  // Also every reason this build does not know (`resolveReason`): a newer agent said something this one cannot name.
  unconfirmed: 'Check the device state (screenshot or ui_tree) before sending it again: it may already have happened, or happen late, and sending it twice may do it twice.',
  // Nothing was sent (#1126): an Android device below 13 cannot hold keys together.
  'device-lacks': 'This device cannot press that key or key combination, and nothing was sent. Do not retry it here: do without the combination, or use another device (Android 13 or later holds key combinations).',
  // F8: where iOS still types by pasting (#1404), this field refuses paste, so the chord was not sent. A capture's press_key takes only
  // edit and navigation keys (CAPTURE_KEYS), so keys are offered outside one only.
  'field-refused': 'The focused field refuses pasted text, and nothing was typed. Outside a Flow Capture, type its digits one key at a time with press_key (Digit0-Digit9). KeyA-KeyZ type lowercase letters only, and as the device keyboard layout makes them; other characters cannot be typed this way. During a capture there is no other way to type into this field: report it.',
  // #1404: the app's own input rules (a length limit, a character filter) refused the text, as they would a paste.
  'input-rejected': 'The app refused this text by its own input rules (a length limit or a character filter), and nothing was typed. Do not retry it or type it another way: the app would refuse it again, or take only part of it.',
}

/** How a failure this client could not confirm begins. `tools.ts` classifies a message by it (an environment failure,
 *  and a capture's "may not have landed"), so every such message starts with it: the ack that never came, and an agent
 *  answering `unconfirmed` or a reason this build does not know. */
export const UNCONFIRMED_INPUT_PREFIX = 'Could not confirm the input reached the device'

/** A reason as this build reads it: present means a non-empty string; absent is `channel-unavailable` (an agent predating
 *  the field, or a failure it gives no reason for), and one this build does not know is `unconfirmed` (protocol's rule).
 *  `Object.hasOwn`, not `in`: a reason of `toString` would otherwise read as known. */
export function resolveReason(reason: unknown): { key: InputErrorReason; unknown?: string } {
  if (typeof reason !== 'string' || reason === '') return { key: 'channel-unavailable' }
  return Object.hasOwn(REASON_ADVICE, reason) ? { key: reason as InputErrorReason } : { key: 'unconfirmed', unknown: reason }
}

/** Advice for a reason, including the one this build cannot name.
 *
 *  **`undefined` stays in the signature although `reason` is required on the wire as of #491.** This client
 *  reads inbound as `Record<string, unknown>`, so the declaration obliges producers and proves nothing here;
 *  an agent outside this repo predating the field still sends none, and that population is what the required
 *  declaration exists to correct rather than something it can retroactively fix. */
export function reasonAdvice(reason: string | undefined): string {
  return REASON_ADVICE[resolveReason(reason).key]
}


/** How long a join waits to hear where the device's network is. An agent reads it in well under a second. */
const JOINED_NETWORK_MS = 1_000
/** How long the end of the process waits for devices to come back online. */
const CLOSE_WAIT_MS = 1_500

export class TapflowClient {
  private ws: WebSocket | null = null
  private lastClose: { code: number; reason: string } | null = null
  /** Why the last reconnect after a close failed, named by a tool that then finds no socket; cleared on connect. */
  private reconnectFailure: string | null = null
  /** One identity per process, so a reconnect re-joins its own sessions instead of contending with the
   *  socket it replaces. Minted here rather than supplied: nothing outside this process shares it. */
  private readonly clientId = randomUUID()
  private waiters: Waiter[] = []
  /** Sessions that have answered at least one input **in a form this client's waiter can match**.
   *
   *  A correlated `input:done` only, and the qualifier is the whole content of the rule. `strict` licenses
   *  exactly one inference — *silence here is an anomaly, not an agent that does not ack* — and for an agent
   *  that never carries a correlator, silence at the waiter is **structural**: its acks can never match, so
   *  the inference is false for it and this set must not record it. It is not a provenance question; an
   *  id-less `input:done` is still the agent's word, since nothing else produces that message. What it
   *  lacks is attribution, and attribution is the waiter's question rather than this one's.
   *
   *  Deliberately **not** "an id this client issued". Recognising that after the fact needs a set of issued
   *  ids outliving their waiters — the late ack is precisely the one worth recording (see `dispatch`) and
   *  nothing ever says an id will not be answered, so the set would never shrink in a long-lived stdio
   *  process. And it would answer the wrong question: a correlated ack for someone else's input still
   *  demonstrates that this agent echoes correlators, which is what this set is for. */
  private ackedSessions = new Set<string>()

  /** Sessions seen answering with an **uncorrelated** ack, so an agent older than the correlator.
   *
   *  Kept apart from `ackedSessions` because it must carry no strictness: judging this session strictly is
   *  the thing the rule above rules out. It exists because there is **no protocol or agent version
   *  handshake anywhere** in this system — an id-less ack is the only skew signal there is, and dropping it
   *  silently returns the session to optimistic reporting, which from an operator's seat is
   *  indistinguishable from the defect #457 fixed. Logging is not matching, so this does not reintroduce a
   *  second correlation strategy. */
  private skewedSessions = new Set<string>()

  /** Whether an **unaddressed** `error` has been seen, so a relay older than L5d. Once per client.
   *
   *  Same reasoning as the ack skew set above and a **different cardinality**, which is the part worth
   *  stating: an agent is per session, so its skew is recorded per session — different devices answer from
   *  different agents, and one old agent says nothing about the next. A relay is per *client*. This class
   *  holds one socket to one relay for the life of the process, so "this relay predates addressed errors" is
   *  answered once and cannot change under us.
   *
   *  Keying it per session is still not available, and the reason narrowed when `Waiter` gained a
   *  `sessionId`. It **used** to be two reasons — the frame carries no session, and the join in flight was
   *  unreadable because the id lived only inside the predicate's closure. The second one is gone: the id is
   *  on the record now, put there so `session:terminated` can settle one session's waiters. The first one
   *  decides it on its own. A refusal that names no session cannot be attributed to one of several pending
   *  joins, so reaching for the record would mean naming a session on a guess — the defect this slice
   *  removes. The line names the relay, which is what the operator has to act on. */
  private addressSkewLogged = false

  private noteAddressSkew(): void {
    if (this.addressSkewLogged) return
    this.addressSkewLogged = true
    console.error(
      '[tapflow] a session:start refusal carried no sessionId — this relay predates addressed errors, so ' +
      'joins will time out rather than report why they were refused. Upgrade the relay.',
    )
  }

  private noteAckSkew(sessionId: string): void {
    if (this.skewedSessions.has(sessionId)) return
    this.skewedSessions.add(sessionId)
    console.error(
      `[tapflow] input:done for ${sessionId} carried no requestId — this agent predates input correlation, ` +
      'so an unanswered input on this session is reported optimistically rather than as a failure. ' +
      'Upgrade the agent to get truthful input acks.',
    )
  }

  /** Where the token comes from: a string is used as given; a `TokenSource` is re-read when the relay refuses it. */
  readonly tokens: TokenSource
  /** The token the current (or last) socket was opened with, so a rotation can be told from the same token again. */
  private connectedWith: string | null = null
  private reconnecting: Promise<void> | null = null
  /** Sessions joined on this socket. */
  private readonly held = new Set<string>()
  /** Sessions held on a socket a reconnect replaced, each with how that reconnect came about: the relay released
   *  them when that socket closed. */
  private readonly released = new Map<string, string>()
  /** Leaves per session, so an input still sending (a swipe's hold) can tell that its session was left mid-way. */
  private readonly leaves = new Map<string, number>()
  /** Where a swipe this client opened has its finger now, so a leave can lift it instead of leaving it down. Each
   *  swipe owns its record and clears only that one, so a swipe left behind by a replaced socket cannot clear the
   *  record of a newer swipe on the same session (CodeRabbit on #1190). */
  private readonly openTouches = new Map<string, { x: number; y: number }>()
  /**
   * When each session's last input or app command was answered, landed or not (#1524): an MCP `tap` is a flow run of
   * its own, and a touch right after another tool call opened a screen waits from this, as one in the same run waits
   * from the step before it. Kept here because every input this process sends passes through this client, so no tool
   * list has to be kept beside it; the answer, not the send, since flow-runner times its window from when an action
   * returned. A failed input counts too: one that could not be confirmed may have landed.
   */
  private readonly answeredAt = new Map<string, number>()
  private readonly runsLeft = new Map<string, LastAction>()
  private readonly now: () => number

  /** How long an opening handshake may take. Without it a relay host that accepts the connection and never answers
   *  (asleep, a dropped route) would hold the tool call that reconnects for as long as the OS keeps the socket. */
  private readonly handshakeTimeoutMs: number

  constructor(
    private readonly relayUrl: string,
    token: string | TokenSource,
    opts: { handshakeTimeoutMs?: number; now?: () => number } = {},
  ) {
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? 10_000
    this.now = opts.now ?? Date.now
    this.tokens = typeof token === 'string' ? fixedToken(token, relayUrl) : token
  }

  /**
   * After the relay closed this socket — it restarted, crashed or slept, the network dropped, the heartbeat ended it,
   * or it revoked the token — reconnect once, on the next tool call (#1213). Not in the background: a tool call is
   * the only thing that needs the socket, and the relay releases a browser-role socket's sessions as it closes — there
   * is no reconnect grace for them — so an early socket would restore nothing. They are not re-joined silently
   * either; a tool on one says to call connect_device again.
   *
   * A credential close (1008) reconnects only once the token changed, re-read here rather than at the close: a
   * rotation is "the relay closes, then the person writes the file", so at close time the file still holds the old
   * one, and the old one would only be refused again. A close this client asked for (`disconnect()`) is not
   * recorded, so it is not undone here.
   *
   * The call that failed on the close is not re-sent by anyone: its input may already have reached the device.
   */
  async reconnectIfClosed(): Promise<void> {
    const close = this.lastClose
    if (this.ws || !close) return
    this.reconnecting ??= (async () => {
      // Re-read for every close, not only a credential one: a token written while the connection was down is the one
      // the relay will accept.
      this.tokens.refresh()
      let how: string
      if (close.code === 1008) {
        if (this.tokens.token === this.connectedWith) return
        how = 'with the new token'
      } else {
        how = `after the connection closed (relay closed ${close.code}${close.reason ? `: ${close.reason}` : ''})`
      }
      try {
        await this.connect()
      } catch (e) {
        this.reconnectFailure = formatError(e)
        throw e
      }
      for (const id of this.held) this.released.set(id, how)
      this.held.clear()
    })().finally(() => { this.reconnecting = null })
    await this.reconnecting
  }

  /** Resolves once a socket that is closing has closed, so `lastCloseCode` can be read — at most `ms`. */
  async closeSettled(ms = 1_000): Promise<void> {
    const ws = this.ws
    if (!ws || ws.readyState === WebSocket.OPEN) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      ws.once('close', () => { clearTimeout(timer); resolve() })
    })
  }

  /** How the relay last closed this client's socket, or null while it is open or was closed by this client. */
  get lastCloseCode(): number | null {
    return this.lastClose?.code ?? null
  }

  /** Why a session this client held is not held any more, when a reconnect is the reason. */
  releasedByReconnect(sessionId: string): string | undefined {
    const how = this.released.get(sessionId)
    return how === undefined
      ? undefined
      : `reconnected to the relay ${how}, and session ${sessionId} went with the old connection: the relay releases a closed connection's sessions — call connect_device again`
  }

  /**
   * Whether this session's stream ownership is over without a leave: the relay ended the
   * session, a reconnect released it, or the socket that held it is no longer open. A session
   * this client left, or never joined, is not lost by this measure: nothing here ended it.
   */
  sessionLost(sessionId: string): boolean {
    return this.released.has(sessionId)
      || this.lifecycle.get(sessionId)?.terminated != null
      || (this.held.has(sessionId) && this.ws?.readyState !== WebSocket.OPEN)
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      // No token needed for the socket on the relay's own loopback port; anywhere else the relay closes it (1008)
      // unless the token has `view`. REST needs the token everywhere, loopback included.
      const auth = authHeader(this.tokens)
      const headers = auth.Authorization ? auth : undefined
      // Recorded once the socket opens: a try that never reached the relay says nothing about the token, so a 1008
      // close followed by a failed reconnect with the new token tries it again (CodeRabbit on #1222).
      const token = this.tokens.token
      // One identity for the process, so a reconnect re-joins its own sessions rather than contending
      // with the socket it is replacing. The relay mints one per connection when this is absent, which is
      // the same behaviour a socket had before ownership moved off it.
      //
      // On loopback the relay ignores the token, so the owner key stays `anon:<clientId>`;
      // remotely it is paired with the token's user (see `ownerKeyFor` in the relay).
      const url = new URL(this.relayUrl)
      url.searchParams.set('client', this.clientId)
      const ws = new WebSocket(url.toString(), { headers, handshakeTimeout: this.handshakeTimeoutMs })
      ws.once('open', () => {
        this.ws = ws
        this.connectedWith = token
        this.lastClose = null
        this.reconnectFailure = null
        resolve()
      })
      ws.once('error', (e) => {
        reject(e instanceof Error && e.message.trim().length > 0 ? e : new Error(formatError(e), { cause: e }))
      })
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          // Stream frames, for a recording in progress (#1065). The envelope names no session, so
          // the listener is the one recording this process allows itself; every other session it
          // holds joined with `stream: false` and is sent none.
          for (const listener of this.frameListeners) listener(data as Buffer)
          return
        }
        try {
          const msg = JSON.parse((data as Buffer).toString()) as RelayMsg
          this.dispatch(msg)
        } catch { /* ignore malformed */ }
      })
      ws.on('close', (code: number, reason: Buffer) => {
        // `disconnect()` lets go of the socket first, so a close this client asked for is not recorded.
        if (this.ws === ws) this.lastClose = { code, reason: reason.toString() }
        // An old socket's close can land after a reconnect opened its replacement: it must not let go of that one.
        const current = this.ws === ws
        if (current) this.ws = null
        // The relay releases this socket's sessions as it closes, so each held session is lost
        // now, at the close, not whenever a later tool reconnects and finds out. A recording
        // freezes here; told later, its last frame would hold through the whole gap.
        if (current) for (const id of this.held) this.notifySessionLost(id)
        const detail = this.closeDetail()
        const closed = `WebSocket closed${detail}`
        const pending = this.waiters.filter((w) => w.socket === ws || w.socket === null)
        this.waiters = this.waiters.filter((w) => !pending.includes(w))
        for (const w of pending) {
          clearTimeout(w.timer)
          // The other place a waiter is settled without an answer, so the other place the note belongs. A
          // relay that dropped while its agent was already away has two things to say and only one of them
          // is about the relay.
          const note = w.sessionId ? this.sessionNote(w.sessionId) : undefined
          w.reject(new RelayClosedError(note ? `${closed} — ${note}` : closed, detail))
        }
      })
    })
  }

  disconnect(): void {
    const ws = this.ws
    this.ws = null
    if (!ws) return
    try {
      ws.close()
    } catch {
      // ignore close errors on half-open socket
    }
    try {
      if ((ws as unknown as { readyState: number }).readyState !== WebSocket.CLOSED) ws.terminate()
    } catch {
      // ignore terminate errors
    }
  }

  /** The relay's word on a session, keyed by id. One entry per session this process joins, which is one per
   *  device per agent registration — slow enough that this does not become the never-shrinking set the ack
   *  ledger above rules out, because that one would have grown per *request*. */
  private readonly lifecycle = new Map<string, SessionLifecycle>()
  /** The latest chrome the relay sent for each session — the device's buttons, which `run_flow` checks a
   *  `pressButton` against before replaying. Same lifetime as `lifecycle`. */
  private readonly chromes = new Map<string, ChromePayload>()
  /** The latest network state heard for each session, asked for or not. `run_flow` puts the network back to it. */
  private readonly networkListeners = new Set<(sessionId: string, state: NetworkStatePayload) => void>()
  private readonly networks = new Map<string, NetworkStatePayload>()
  /** How many times each session's device was reported back online by itself. */
  private readonly networkLosses = new Map<string, number>()
  /** Sessions whose device this client asked to go offline and has not seen online since, by the last such request: what a leave undoes. */
  private readonly tookOffline = new Map<string, string>()
  /** Sessions whose device was offline as this client joined: left so, whatever a flow switched and put back in between. */
  private readonly foundOffline = new Set<string>()
  private closing = false
  /** The latest postures the relay sent for each session — what `run_flow`'s `setPosture` picks an id from. */
  private readonly postures = new Map<string, PosturesPayload>()

  private lifecycleOf(sessionId: string): SessionLifecycle {
    let s = this.lifecycle.get(sessionId)
    if (!s) {
      s = { away: false, needsReboot: false, terminated: null }
      this.lifecycle.set(sessionId, s)
    }
    return s
  }

  /**
   * What is currently wrong with this session, as a clause to append to a failure — or `undefined` when the
   * answer is "nothing we were told about".
   *
   * Written for a model to act on, which is the one thing this file's prose diverges from `flow-runner`'s
   * for: same facts, and advice naming the tool to call next.
   *
   * Ordered by **what stops the caller first**, which is not the same as most recent. `needsReboot` is
   * cleared only by a successful boot, so a flapping agent — away, back, away again — has both it and
   * `away` set at once, and only `away` is current. Advising `boot_device` there names a call the relay
   * will refuse with `agent offline`.
   */
  private sessionNote(sessionId: string): string | undefined {
    const s = this.lifecycle.get(sessionId)
    if (!s) return undefined
    if (s.terminated) {
      return `the relay ended this session (${s.terminated}) — call list_devices and connect_device to get a ` +
        'live one before doing anything else'
    }
    if (s.away) {
      return "the agent's connection to the relay went away, so nothing is reaching the device right now"
    }
    if (s.needsReboot) {
      // **Not "the device reset".** The agent's reconnect clears its own `deviceStates`, so the session's
      // binding is gone — but the simulator stays booted and the app stays on screen. Telling a model the
      // device reset sends it to reinstall an app that is running, and a reinstall is not free.
      return 'the agent reconnected and cleared its device binding, so this session needs boot_device again ' +
        '(the app itself is still running, so it does not need reinstalling)'
    }
    return undefined
  }

  /**
   * A failure carrying whatever the relay has said about this session.
   *
   * The refusals this decorates already say *what* went wrong and give a model nowhere to go: an agent
   * answers a command on a rebound session with `No booted device`, which is true, and which a model will
   * try to fix by booting a device it believes is off. The note is what turns it into a cause — the binding
   * is gone because the agent reconnected — and names the tool that repairs it.
   */
  private failed(sessionId: string, message: string, note = this.sessionNote(sessionId)): Error {
    return new Error(note ? `${message} — ${note}` : message)
  }

  /** An input the agent answered and could not confirm (#1398): begins with `UNCONFIRMED_INPUT_PREFIX`, quotes the
   *  agent, and names a reason this build does not know, so a log says the agent is newer than this server. */
  private unconfirmed(sessionId: string, prose: string, unknown: string | undefined): Error {
    const said = unknown === undefined ? '' : ` with a reason this build does not know ("${unknown}")`
    return this.failed(sessionId, `${UNCONFIRMED_INPUT_PREFIX}: the agent answered${said}: ${prose}. ${REASON_ADVICE.unconfirmed}`)
  }

  /** Settle every waiter tagged with this session, backwards so the splice cannot skip one.
   *
   *  `make` takes the **waiter** rather than just the id, which this package does not need today and its
   *  twin does: `flow-runner`'s rejection names the request from `Waiter.what`. One signature across both
   *  is what keeps a change to either from having to be made twice and remembered once. */
  private settleSessionWaiters(sessionId: string, make: (w: Waiter) => Error): void {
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
    this.settleSessionWaiters(sessionId, () => (
      new SessionEndedError(
        `The relay ended session ${sessionId} (${reason}) while this request was in flight. That the session ` +
        'is gone is certain; whether the request reached the device is not, so check device state rather ' +
        'than assuming it did nothing. Call list_devices and connect_device to get a live session.',
        reason,
      )
    ))
  }

  private dispatch(msg: RelayMsg): void {
    // Kept whether or not anything waits: the relay sends a session's chrome once, at join or boot, and `run_flow`
    // asks afterwards.
    if (msg['type'] === 'session:chrome' && typeof msg['sessionId'] === 'string' && typeof msg['payload'] === 'object' && msg['payload'] !== null) {
      this.chromes.set(msg['sessionId'], msg['payload'] as ChromePayload)
    }
    if (msg['type'] === 'device:postures' && typeof msg['sessionId'] === 'string' && isPostures(msg['payload'])) {
      this.postures.set(msg['sessionId'], msg['payload'])
    }
    if (msg['type'] === 'network:state' && typeof msg['sessionId'] === 'string' && isNetworkState(msg['payload'])) {
      this.networks.set(msg['sessionId'], msg['payload'])
      // Online by a reset, a boot or the device: what is taken offline from here on is this client's.
      if (msg['requestId'] === undefined && isBackOnline(msg['payload'])) this.foundOffline.delete(msg['sessionId'])
      for (const l of this.networkListeners) l(msg['sessionId'], msg['payload'])
      if (msg['payload'].available === false && msg['payload'].reason === 'enforcement-lost') {
        this.networkLosses.set(msg['sessionId'], this.networkLost(msg['sessionId']) + 1)
      }
    }
    // Read before the waiter loop, and read whether or not anything is waiting — the same rule the ack
    // ledger below is written to, for the same reason. `terminated` settles every waiter for its session;
    // `rebound` settles nothing — the relay answers the stranded boots itself (#885) — and the copy that
    // arrives with nothing pending is precisely the one that has to be kept, because it is the *next*
    // request that would otherwise be unexplainable.
    const lifecycleSession = msg['sessionId']
    if (typeof lifecycleSession === 'string') {
      switch (msg['type']) {
        case 'session:agent-away':
          this.lifecycleOf(lifecycleSession).away = true
          console.error(
            `[tapflow] the agent behind session ${lifecycleSession} went away. The relay holds the session ` +
            'briefly in case it comes back, so a request waiting on this socket is deliberately not ' +
            'cancelled — one that finishes after the reconnect still answers. An in-flight screenshot or ' +
            'ui-tree query is a different matter: the relay fails those itself when it starts holding.',
          )
          break
        case 'session:rebound': {
          // Records the binding loss and nothing else (#885). The boots this rebind stranded are
          // answered by the relay with a correlated `device:boot-error` — settling them here as
          // well would fail a boot the new agent was already handling. `needsReboot` stays: it is
          // what the next failure carries as its cause, until a boot answers it.
          const s = this.lifecycleOf(lifecycleSession)
          s.away = false
          s.needsReboot = true
          break
        }
        case 'session:terminated': {
          // `SessionTerminatedReason` has one member today, so a value this build does not know means a
          // relay newer than this client rather than a malformed frame. Recorded as `unknown` rather than
          // coerced: a caller reads this to explain a failure, and inventing `agent-disconnected` for a
          // cause we cannot name is the specific-claim-on-an-unknown-cause the `reason` field exists to stop.
          const raw = msg['reason']
          const reason: SessionTerminatedReason | 'unknown' = raw === 'agent-disconnected' ? raw : 'unknown'
          const s = this.lifecycleOf(lifecycleSession)
          s.away = false
          s.terminated = reason
          this.rejectSession(lifecycleSession, reason)
          this.notifySessionLost(lifecycleSession)
          break
        }
        case 'session:joined': {
          // **`away` only.** A first draft deleted the whole entry, which silently undid `needsReboot` — and
          // `bootDevice` says a boot is the one thing that clears it, because a boot is the one thing that
          // answers it. A join is not a boot. `connect_device` is a tool a model calls freely, and the relay
          // lets a socket re-join the session it already holds, so the draft lost the reason for every later
          // failure on a rebound session: `No booted device` with nothing to say why.
          //
          // `away` does belong here. A socket that drops inside the hold window misses whichever outcome
          // arrives while it is gone, so a re-join starts from "not away" and lets the relay restate it —
          // which it does, sending `session:joined` and then `session:agent-away` for a held session.
          // `terminated` is left alone and is unreachable either way: the relay removes a terminated
          // session, so a join naming that id is refused rather than joined.
          const s = this.lifecycle.get(lifecycleSession)
          if (s) s.away = false
          break
        }
        default:
          break
      }
    }
    // `input:done` only, and that is load-bearing: the **relay** originates `input:error` to this very
    // socket for a terminal input it cannot dispatch (`RelayServer.ts`, `'agent offline'` /
    // `'Session not found'`, both `channel-unavailable`). Counting those would let one agent-offline
    // blip — or an input for a session this client never joined — mark a session as acking when its
    // agent may never have answered anything, and every later input would then be reported as
    // unconfirmed on the strength of evidence the agent did not produce. Nothing in the relay
    // originates an `input:done`, so that one is the agent's word and no one else's.
    //
    // Recorded here rather than where the ack is awaited, because the ack that teaches us the most is
    // the one that arrives *late*: it missed its window, was reported optimistically, and still proves
    // this agent acks — so the next input can be judged strictly. A ledger kept at the waiter would
    // never see it.
    // An unaddressed refusal matches no waiter now, so without this it is dropped in silence and the join
    // that it answers reports a timeout. Recorded here rather than at the waiter for the same reason the ack
    // ledger is: the frame arrives whether or not anything is still waiting for it — and the refusal that
    // arrives *after* its join gave up is the one an operator most needs explained, because that caller has
    // already been told "timed out" with no cause. A `waiters.length > 0` guard here would drop exactly that
    // one, which is why a test holds its absence.
    if (msg['type'] === 'error' && typeof msg['sessionId'] !== 'string') this.noteAddressSkew()
    if (msg['type'] === 'capture:observation' && typeof msg['sessionId'] === 'string' && typeof msg['requestId'] === 'string') {
      for (const listener of this.observationListeners) listener(msg as unknown as CaptureObservation)
    }
    if (msg['type'] === 'input:done') {
      const sid = msg['sessionId']
      const id = msg['requestId']
      if (typeof sid !== 'string') { /* nothing to key on */ }
      else if (typeof id === 'string' && id !== '') this.ackedSessions.add(sid)
      else this.noteAckSkew(sid)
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

  private send(msg: BrowserToRelay): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Not connected to relay${this.closeDetail()}`)
    }
    this.ws.send(JSON.stringify(msg))
    for (const listener of this.sendListeners) listener(msg)
  }

  private readonly sendListeners = new Set<(msg: BrowserToRelay) => void>()
  private readonly observationListeners = new Set<(msg: CaptureObservation) => void>()
  private readonly frameListeners = new Set<(frame: Buffer) => void>()
  private readonly sessionLostListeners = new Set<(sessionId: string) => void>()

  private notifySessionLost(sessionId: string): void {
    for (const listener of this.sessionLostListeners) listener(sessionId)
  }

  /**
   * Told of every message as it leaves, after it left: how MCP Flow Capture (L6a) learns the `requestId` of a touch an
   * element tap or its own Verify sent, which `tap` and the engine keep inside. A listener must not throw or send.
   */
  onSend(listener: (msg: BrowserToRelay) => void): () => void {
    this.sendListeners.add(listener)
    return () => { this.sendListeners.delete(listener) }
  }

  /** Told of each `network:state`, asked for or not: where a session's device is. */
  onNetworkState(listener: (sessionId: string, state: NetworkStatePayload) => void): () => void {
    this.networkListeners.add(listener)
    return () => { this.networkListeners.delete(listener) }
  }

  /** Told of each binary stream frame the relay sends this holder: a recording's input (#1065).
   *  Attached only while one runs, so a server that never records pays nothing per frame. */
  onFrame(listener: (frame: Buffer) => void): () => void {
    this.frameListeners.add(listener)
    return () => { this.frameListeners.delete(listener) }
  }

  /** Told of each `capture:observation` the relay passes on: what the agent saw of a touch this client sent. */
  onObservation(listener: (msg: CaptureObservation) => void): () => void {
    this.observationListeners.add(listener)
    return () => { this.observationListeners.delete(listener) }
  }

  /**
   * Told when a session is lost without a leave: the relay ended it (`session:terminated`), or
   * the socket holding it closed and the relay released it. Told at the loss, so a recording
   * on the session can freeze there instead of at whenever a later tool finds out. An agent
   * away is not a loss: the relay holds the session for its return. A listener must not throw.
   */
  onSessionLost(listener: (sessionId: string) => void): () => void {
    this.sessionLostListeners.add(listener)
    return () => { this.sessionLostListeners.delete(listener) }
  }

  /**
   * Turn record-time touch observation on or off for the session's device (`capture:observe`, L6a). Resolves whether
   * the device's agent takes it; `false` too for a relay that predates it, which would drop the request unanswered.
   */
  async observe(sessionId: string, on: boolean): Promise<boolean> {
    if (!(await this.relayFeatures()).includes('capture-observe')) return false
    const requestId = randomUUID()
    this.send({ type: 'capture:observe', sessionId, requestId, payload: { on } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'capture:observe-done' || m['type'] === 'capture:observe-error') && m['requestId'] === requestId,
      5_000,
      sessionId,
    )
    if (msg['type'] === 'capture:observe-error') throw this.failed(sessionId, (msg['message'] as string) ?? 'Observation was refused')
    return msg['observing'] === true
  }

  /**
   * Turn this holder's stream frames on or off mid-session (`session:stream`, #1065), for a video
   * recording. Resolves the setting the relay now holds. A relay that predates it drops the
   * request unanswered, so the feature list is asked first and its absence is the refusal.
   */
  async setSessionStream(sessionId: string, on: boolean): Promise<boolean> {
    // The discovery wait is tagged with the session, so a leave, a termination or a socket
    // close settles it before anything is sent. Untagged, it could answer after the session
    // was left and rejoined, and this call would then turn a stream on for a recording that
    // no longer owns it, with its frames reaching whatever listener is attached by then.
    if (!(await this.relayFeatures(sessionId)).includes('session-stream')) {
      throw this.failed(sessionId, 'this relay predates session:stream, so it cannot send this client the stream to record: update the relay')
    }
    // Asked again with no await before the send: a session lost while discovery ran, in a
    // way that settled no waiter, must not have its stream turned on behind its new holder.
    if (!this.holds(sessionId)) throw this.notHeld(sessionId)
    const requestId = randomUUID()
    this.send({ type: 'session:stream', sessionId, requestId, payload: { on } })
    const msg = await this.waitFor(
      (m) => (m['type'] === 'session:stream-done' || m['type'] === 'session:stream-error') && m['requestId'] === requestId,
      5_000,
      sessionId,
    )
    if (msg['type'] === 'session:stream-error') {
      throw this.failed(sessionId, (msg['message'] as string) ?? 'The relay refused to change the stream')
    }
    return msg['on'] === true
  }

  /**
   * Upload a finished recording to the relay's recordings store and return the link a person
   * opens. The token goes with it: the route takes a `view` API token as well as the dashboard
   * cookie (#1065), which is what this client holds. The link is built from the address this
   * client dialled, as a watch link's fallback is.
   */
  async uploadRecording(sessionId: string, mp4: Buffer): Promise<string> {
    const url = new URL('/api/v1/recordings/upload', this.httpBase())
    url.searchParams.set('sessionId', sessionId)
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(mp4)], { type: 'video/mp4' }), 'recording.mp4')
    let res: Response
    try {
      res = await fetchWithToken(this.tokens, url.toString(), { method: 'POST', body: form })
    } catch (e) {
      throw this.failed(sessionId, `recording upload failed: ${this.fetchDetail(e)}`)
    }
    const text = await res.text().catch(() => '')
    let body: { url?: unknown; error?: unknown } = {}
    try { body = JSON.parse(text) as { url?: unknown; error?: unknown } } catch { /* not JSON: a proxy's page */ }
    if (!res.ok || typeof body.url !== 'string') {
      const detail = res.status === 401 ? tokenRefusal(this.tokens)
        : typeof body.error === 'string' && body.error ? body.error
        : shortText(text) ?? String(res.status)
      throw this.failed(sessionId, `recording upload failed: ${detail}`)
    }
    return new URL(body.url, this.httpBase()).toString()
  }

  /**
   * Reset the session's device as `tapflow flow run` resets one before a run (#1139): `apps` as freshly installed, then
   * the device-wide items, the network and the turn. `undefined` when the agent does not take it.
   */
  async runReset(sessionId: string, apps: string[]): Promise<RunResetReport | undefined> {
    const requestId = randomUUID()
    this.send({ type: 'device:run-reset', sessionId, requestId, payload: { apps } })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) => (m['type'] === 'device:run-reset-done' || m['type'] === 'device:run-reset-error') && m['requestId'] === requestId,
      RUN_RESET_DEADLINE_MS,
      sessionId,
    ))
    if (msg['type'] === 'device:run-reset-done') return msg['report'] as RunResetReport
    if (msg['reason'] === 'unsupported') return undefined
    throw this.failed(sessionId, (msg['message'] as string) ?? 'The device could not be reset')
  }

  /** True once the socket open now has closed or been replaced: a gesture that waits between frames must not send the
   *  rest of them on a socket another tool call reconnected meanwhile (#1213), where its session is not held. */
  private socketWatch(): () => boolean {
    const ws = this.ws
    return () => this.ws !== ws || ws?.readyState !== WebSocket.OPEN
  }

  private droppedDuring(sessionId: string, gesture: string): Error {
    return this.failed(sessionId,
      `Could not confirm the input reached the device: the relay connection dropped during the ${gesture}${this.closeDetail()}. ` +
        'Do not repeat the input — part of it may have landed. Check the device state (screenshot or ui_tree) before deciding what to do next.')
  }

  private closeDetail(): string {
    const c = this.lastClose
    if (!c) return ''
    const failed = this.reconnectFailure ? `; reconnecting failed: ${this.reconnectFailure}` : ''
    return c.reason ? ` (relay closed ${c.code}: ${c.reason}${failed})` : ` (relay closed ${c.code}${failed})`
  }

  private waitFor(
    predicate: (msg: RelayMsg) => boolean,
    timeoutMs: number,
    sessionId?: string,
  ): Promise<RelayMsg> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve)
        if (idx !== -1) this.waiters.splice(idx, 1)
        // Read **at the deadline**, not when the waiter was registered. That is what holding the lifecycle
        // as state buys: the waiters that cannot outlive the relay's 15s grace never hear the outcome
        // message, so this is the only moment anything can say why the wait ended.
        const note = sessionId ? this.sessionNote(sessionId) : undefined
        reject(new RequestTimeoutError(note ? `Request timed out — ${note}` : 'Request timed out'))
      }, timeoutMs)
      this.waiters.push({ predicate, resolve, reject, timer, sessionId, socket: this.ws })
    })
  }

  /**
   * What the relay says it understands beyond the base protocol. An older relay omits the list.
   * `sessionId` tags the wait with the session the answer will act on, when there is one, so
   * leaving or losing that session settles the wait instead of letting it act afterwards.
   */
  private async relayFeatures(sessionId?: string): Promise<string[]> {
    this.send({ type: 'agents:list' })
    const msg = await this.waitFor((m) => m['type'] === 'agents:listed', 5_000, sessionId)
    const features = msg['features']
    return Array.isArray(features) ? features.filter((f): f is string => typeof f === 'string') : []
  }

  async listDevices(timeoutMs = 5_000): Promise<AgentSession[]> {
    this.send({ type: 'agents:list' })
    const msg = await this.waitFor((m) => m['type'] === 'agents:listed', timeoutMs)
    return (msg['sessions'] as AgentSession[]) ?? []
  }

  /** @returns where a person can watch this session in the dashboard — see `watchUrlFor`. */
  /** `streaming` is the relay's word on whether the device's screen is streaming now: absent from an older relay. */
  async connectDevice(sessionId: string): Promise<{ watchUrl: string; streaming?: boolean }> {
    const heard = this.networks.get(sessionId)
    // Nothing here reads the stream outside a recording (screenshots are REST), so the relay sends none
    // until `setSessionStream` turns it on for one (#1065).
    this.send({ type: 'session:start', sessionId, clientKind: 'mcp', stream: false })
    const msg = await this.waitFor(
      (m) =>
        (m['type'] === 'session:joined' && m['sessionId'] === sessionId) ||
        // **No `=== undefined` escape.** `error` carries an address as of L5d, and the escape is what #512's
        // first finding was: with no such key the left half was always true, so *any* refusal resolved *any*
        // pending join. Two concurrent joins and the first refusal woke the wrong one — reported as a failure
        // the other session never had, while the one that did fail waited out its deadline, because
        // `dispatch` resolves only the first matching waiter.
        //
        // The cost is version skew, and it is taken deliberately rather than hedged: a client newer than its
        // relay sees unaddressed refusals, which now match nothing, so the join runs to its deadline instead
        // of throwing `'Session busy'` — advice the caller could have acted on. There is no version handshake
        // anywhere in this protocol, so the alternative was a fallback, and a fallback here is exactly the
        // ambiguity this work removes. `noteAddressSkew` logs it instead, once per client: the same shape as
        // the input-ack skew record, on the same reasoning that logging is not matching.
        (m['type'] === 'error' && m['sessionId'] === sessionId),
      5_000,
      sessionId,
    )
    if (msg['type'] !== 'error') {
      this.held.add(sessionId)
      this.released.delete(sessionId)
    }
    if (msg['type'] === 'error') {
      // **The reason, not just the prose** — the same shape `typeText` uses below, and for the same reason:
      // `SessionStartFailure` is closed and says what to do, while `message` is the relay's wording. A
      // caller told only "Session busy" cannot tell it apart from a Mac over its resource ceiling.
      //
      // The note, but **only for a terminated session.** `sessionNote` is the one thing that can say *this
      // id was terminated in this process* — a cause the relay's reply cannot carry, since by the time it
      // answers the session is gone. Its other two answers must not be appended here: they can only be
      // reached on a re-join, and a re-join is refused precisely when this client no longer holds the
      // session, so `away` and `needsReboot` stopped being updated at the leave. Appending one produced
      // `Session busy (session-busy) — … needs boot_device again`: the relay saying another client has it,
      // and this client advising a call on a session it does not hold, from a record frozen minutes ago.
      const reason = msg['reason'] as string | undefined
      const prose = (msg['message'] as string) ?? 'Connect failed'
      const ended = this.lifecycle.get(sessionId)?.terminated
      const detail = reason ? `${prose} (${reason})` : prose
      throw new Error(ended ? `${detail} — the relay ended this session (${ended})` : detail)
    }
    const streaming = msg['streaming']
    // The relay asks a running device where its network is as someone joins, and the answer comes on its own. Waited for so
    // the join can say the device is offline; one that does not come (Android could not read it) says nothing.
    const capabilities = msg['capabilities']
    if (streaming === true && Array.isArray(capabilities) && capabilities.includes('network-control') && this.networks.get(sessionId) === heard) {
      await this.waitFor((m) => m['type'] === 'network:state' && m['sessionId'] === sessionId && m['requestId'] === undefined, JOINED_NETWORK_MS, sessionId)
        .catch((e: unknown) => { if (!(e instanceof RequestTimeoutError)) throw e })
    }
    if (this.isOffline(sessionId) && !this.tookOffline.has(sessionId)) this.foundOffline.add(sessionId)
    return { watchUrl: this.watchUrlFor(sessionId, msg['watchUrl']), ...(typeof streaming === 'boolean' ? { streaming } : {}) }
  }

  /**
   * The dashboard page that watches a session, for the person who asked the agent to test.
   *
   * **The relay's link when it gives one, else one built from the address this client dialled.** The relay
   * sends a link only when it knows an address teammates can open (a tunnel, `relay.url`) — the rule its
   * invite links follow. Without one, the person handed the link is the one running this server, and the
   * address it reached the relay at is one they can open: `localhost` on the relay's own Mac, the relay's
   * LAN address from a laptop. An older relay sends nothing either, and this path covers it the same way.
   */
  private watchUrlFor(sessionId: string, fromRelay: unknown): string {
    if (typeof fromRelay === 'string' && fromRelay.length > 0) return fromRelay
    const httpBase = this.relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http'))
    return new URL(`/automation/sessions/${encodeURIComponent(sessionId)}`, httpBase).toString()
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
   * before it reaches the wire. Without this a `boot_device` in flight simply runs to its full deadline and
   * reports a timeout for a session the caller itself abandoned (#514). The MCP SDK dispatches each tool
   * call detached, so a model holding both calls open at once is ordinary rather than exotic.
   */
  disconnectDevice(sessionId: string): void {
    // A finger this client put down is lifted before it leaves, as flow-runner's channel does: the relay stops routing
    // this session's frames as it processes the leave, so the swipe itself can no longer end it (CodeRabbit on #1190).
    const touch = this.openTouches.get(sessionId)
    if (touch) {
      this.send({ type: 'input:touch:cancel', sessionId })
      this.send({ type: 'input:touch:end', sessionId, requestId: randomUUID(), payload: touch })
      this.openTouches.delete(sessionId)
    }
    // A leave keeps the device up as it is, and `connect_device` does not boot a device that is up: left offline, it
    // would stay so for whoever takes it next.
    if (this.tookOffline.delete(sessionId)) {
      this.send({ type: 'network:set', sessionId, requestId: randomUUID(), payload: { offline: false } })
    }
    this.networks.delete(sessionId)
    this.foundOffline.delete(sessionId)
    this.send({ type: 'session:leave', sessionId })
    this.leaves.set(sessionId, (this.leaves.get(sessionId) ?? 0) + 1)
    this.held.delete(sessionId)
    this.released.delete(sessionId)
    this.answeredAt.delete(sessionId)
    this.runsLeft.delete(sessionId)
    this.settleSessionWaiters(sessionId, () => leftError(sessionId))
  }

  /** Whether this client holds the session now: joined, not left, not ended by the relay, and on a socket still open.
   *  Neither `held` nor a termination is cleared until the next reconnect or join, so both are asked about directly. */
  holds(sessionId: string): boolean {
    return this.held.has(sessionId) && !this.lifecycle.get(sessionId)?.terminated
      && this.ws?.readyState === WebSocket.OPEN
  }

  /** Why `holds` is false, as the error to fail with: the relay's own reason when it ended the session. */
  notHeld(sessionId: string): Error {
    const terminated = this.lifecycle.get(sessionId)?.terminated
    if (terminated) {
      return new SessionEndedError(
        `The relay ended session ${sessionId} (${terminated}). Call list_devices to see which sessions are live.`,
        terminated,
      )
    }
    return this.failed(sessionId, `This client no longer holds session ${sessionId}: call connect_device again.`)
  }

  // Correlated by `requestId` when the reply carries one, and by `sessionId` + type when it does not.
  // The fallback is not compatibility slack, it is the contract: `device:ready` and `device:boot-error`
  // have producers that answer no request at all — the relay replays a cached ready to a re-joining
  // viewer, and an Android stream that dies mid-session reports it as a boot error. A strict match
  // would be the wrong shape for those, and dropping them is not free either: this waiter is the only
  // thing between `boot_device` and its full deadline. See 「Lifecycle correlation」 in protocol/AGENTS.md.
  async bootDevice(sessionId: string, deviceId: string, opts: { acceptH264?: boolean } = {}): Promise<void> {
    const requestId = randomUUID()
    this.send({ type: 'device:boot', sessionId, requestId, payload: { deviceId, ...(opts.acceptH264 ? { acceptH264: true } : {}) } })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) =>
        (m['type'] === 'device:ready' || m['type'] === 'device:boot-error') &&
        m['sessionId'] === sessionId &&
        correlatesWith(m, requestId),
      BOOT_DEADLINE_MS,
      sessionId,
    ))
    // A stranded boot arrives here as the relay's correlated `device:boot-error` (#885), after the
    // `session:rebound` that set `needsReboot` — so `failed()` carries the rebound cause and the
    // tools guard reads it as environmental. Against an older relay nothing answers it and the
    // deadline runs, which is slow rather than wrong.
    if (msg['type'] === 'device:boot-error') {
      // The relay's boot gate: the Mac is busy, not broken. Said so plainly, with what to do, because the caller
      // is an agent that will otherwise read a failure and give up on the device.
      const reason = msg['reason']
      // Any reason, not only the ones this build knows: only the gate sets one, and a reason a newer relay added is
      // still a busy Mac.
      if (typeof reason === 'string') {
        const known = Object.hasOwn(BOOT_REFUSALS, reason) ? reason as BootRefusalReason : null
        throw new AdmissionRefusedError(
          `boot refused (${reason}): ${known ? BOOT_REFUSALS[known] : 'this Mac is not taking boots right now. Call boot_device again in about a minute.'}`,
          known ?? 'unrecognised-refusal',
        )
      }
      throw this.failed(sessionId, (msg['message'] as string) ?? 'Boot failed')
    }
    // The one thing that clears `needsReboot`, because it is the one thing that answers it: what a rebound
    // costs the session is the agent-side binding a boot creates. Clearing it anywhere else would let the
    // advice go quiet while the condition it describes is still true.
    const s = this.lifecycle.get(sessionId)
    if (s) s.needsReboot = false
  }

  // Powers the session's booted device down (agent runs simctl/adb shutdown, replies device:shutdown-done).
  // payload carries deviceId, matching the agent handler and the relay's own shutdown path. Both halves have
  // two producers: the relay answers a shutdown it cannot deliver (#542) or whose session ended first, and the
  // agents answer one they could not confirm (#455) — see `DeviceShutdownError` for the four outcomes. An agent older than that still answers a failure with
  // nothing, which is what the deadline below is for.
  async shutdownDevice(sessionId: string, deviceId: string): Promise<void> {
    // Kept after #542, with a different job. The relay answers an undispatchable shutdown now, so this is no
    // longer the difference between a diagnosis and 30s of nothing — it saves a round trip and says more
    // than the relay can: the relay's answer for a session it has dropped is `Session not found`, while this
    // names *why* it was dropped. The sentence that used to justify it — that no `device:shutdown-error`
    // exists on the wire — is what this change made false.
    const terminated = this.lifecycle.get(sessionId)?.terminated
    if (terminated) {
      throw new SessionEndedError(
        `The relay ended session ${sessionId} (${terminated}), so a shutdown addressed to it cannot reach a ` +
        'device. Call list_devices to see which sessions are live.',
        terminated,
      )
    }
    const requestId = randomUUID()
    this.send({ type: 'device:shutdown', sessionId, requestId, payload: { deviceId } })
    // **Both members of the pair, or the fix does not reach this caller.** The relay gaining an error reply
    // changes nothing here on its own: this predicate would ignore it and the deadline would run exactly as
    // before. Nothing would report that either — inbound is `Record<string, unknown>` (#512), so no compiler
    // sees the omission, and the symptom is identical to the bug being fixed.
    const reply = await this.waitFor(
      (m) =>
        (m['type'] === 'device:shutdown-done' || m['type'] === 'device:shutdown-error') &&
        m['sessionId'] === sessionId &&
        correlatesWith(m, requestId),
      30_000,
      sessionId,
    )
    if (reply['type'] === 'device:shutdown-error') {
      throw this.failed(sessionId, (reply['message'] as string | undefined) ?? 'Shutdown failed')
    }
  }

  /** When this session's last input or app command was answered, on this client's clock (`now`). */
  lastAnsweredAt(sessionId: string): number | undefined {
    return this.answeredAt.get(sessionId)
  }

  /** How many times this client left the session: taken before a flow run and handed back to `noteRun` with its result. */
  leaveCount(sessionId: string): number {
    return this.leaves.get(sessionId) ?? 0
  }

  /**
   * What a flow run on the session left for the next one (`FlowResult.lastAction`): the later action of two, and the
   * later move of either, since runs on one session can overlap. Dropped when the session was left during the run
   * (`leaves` is `leaveCount` from before it), so a rejoin does not wait on what the abandoned run did (CodeRabbit on #1530).
   */
  noteRun(sessionId: string, last: LastAction, leaves: number): void {
    if (this.leaveCount(sessionId) !== leaves) return
    const prev = this.runsLeft.get(sessionId)
    const kept = !prev || last.at >= prev.at ? last : prev
    const movedAt = Math.max(last.movedAt ?? -Infinity, prev?.movedAt ?? -Infinity)
    this.runsLeft.set(sessionId, movedAt === -Infinity ? kept : { ...kept, movedAt })
  }

  /**
   * The last action on the session, for the next flow run to wait from (`EngineOptions.lastAction`, #1524): the last
   * run's, screen and all, unless an input answered after it (a point tap, a typed text, a launch, or a run's own touch
   * that failed after it left), whose screen before it nobody read. The move a run saw is carried either way.
   */
  lastAction(sessionId: string): LastAction | undefined {
    const run = this.runsLeft.get(sessionId)
    const answered = this.answeredAt.get(sessionId)
    if (answered === undefined || (run && run.at >= answered)) return run
    return { at: answered, ...(run?.movedAt !== undefined ? { movedAt: run.movedAt } : {}) }
  }

  /** `answer`, after which the session counts as just acted on, whether it settled or failed; not when the session was
   *  left meanwhile, whose leave rejects it and must not have the stamp it cleared written back (CodeRabbit on #1530). */
  private async answered<T>(sessionId: string, answer: Promise<T>): Promise<T> {
    const leaves = this.leaveCount(sessionId)
    try {
      return await answer
    } finally {
      if (this.leaveCount(sessionId) === leaves) this.answeredAt.set(sessionId, this.now())
    }
  }

  /**
   * Awaits the agent's terminal-input ack, sent on the gesture's last message.
   *
   * Silence used to be reported as **success**: the fallback existed for agents predating the ack
   * protocol, and it outlived them, so a tap that never reached the device was reported as landed to a
   * model that then moved on (#457).
   *
   * Two things make the fix honest.
   *
   * **Silence is answered with "could not confirm", never with "dropped".** `ackInput` awaits a
   * `simctl list` / `adb` device verify on the first input after a boot or reconnect, on the same Mac
   * the relay gates at 80% CPU — so an ack past the window can belong to an input that *did* land.
   * Calling that a drop invites a retry, and a retry of a landed input duplicates it.
   *
   * **Whether silence is fatal is decided by what this session has already done**, not by a
   * negotiated flag. If it has answered an input before, the agent demonstrably acks and later silence
   * is a real anomaly. If it never has, this is an agent that does not ack at all and the optimistic
   * path is correct for it. That degrades in the safe direction and needs nothing on the wire — where
   * a capability flag would have to be advertised, kept in step across both agents, and then live
   * forever as an inert field once every install has it.
   *
   * The residual gap is any session that has never had an answer — usually just its first input, but
   * **not bounded to one**: an agent whose acks never arrive at all keeps the optimistic path
   * indefinitely, and #457 is unchanged for it. What the gate buys is that the moment a session answers
   * once, silence after that is reported. Closing the rest needs something that distinguishes "does not
   * ack" from "did not ack this time", which per-input acks cannot express on their own.
   *
   * That gap is **closed** (#499), and this paragraph recorded it as open for a slice after it was not.
   * The ack carried no correlator, so this predicate matched any ack for the session and one arriving after
   * its own input had timed out was consumed by the next input's waiter — which then reported the previous
   * input's outcome. The predicate below now requires the id, with no fallback for an absent one.
   */
  private async awaitInputAck(sessionId: string, requestId: string, extraMs = 0): Promise<void> {
    const strict = this.ackedSessions.has(sessionId)
    let msg: RelayMsg
    try {
      msg = await this.answered(sessionId, this.waitFor(
        // **No fallback for an absent id.** #499 is what `sessionId` + type alone cost: an ack that missed
        // its own deadline was consumed by the next input's waiter, which then reported the previous input's
        // outcome — including reporting an unanswered input as landed. Accepting an id-less ack here would
        // keep exactly that. An old agent's acks therefore never match, and the ledger above is what makes
        // that degrade to the optimistic path instead of to a false failure.
        (m) =>
          (m['type'] === 'input:done' || m['type'] === 'input:error') &&
          m['sessionId'] === sessionId && m['requestId'] === requestId,
        2_000 + extraMs,
        sessionId,
      ))
    } catch (e) {
      if (!(e instanceof Error)) throw e
      // Already the most specific thing anyone can say about this input, and it names the session. Wrapping
      // it in "could not confirm" would bury the certain half under the uncertain one.
      //
      // **`SessionLeftError` deliberately has no entry here**, and it was written with one until mutation
      // testing showed the line was dead: the fall-through below (`if (!timedOut && !disconnected) throw e`)
      // already rethrows an unknown class untouched, so adding this one changed nothing an assertion could
      // see. `flow-runner`'s twin is the opposite — it *wraps* everything that is not `SessionEndedError`,
      // so there the entry is load-bearing and it has one. The asymmetry is in the two methods, and mirroring
      // a no-op here to hide it would be a guard whose comment claims a protection it does not provide.
      //
      // What actually keeps the warning on a leave is the error's own prose, in both clients: it says the
      // request may have reached the device. That is why this rethrow is safe for either class, and it is
      // the thing a test can hold. If the fall-through below ever wraps instead of rethrowing, this line
      // becomes the protection and needs the entry back.
      if (e instanceof SessionEndedError) throw e
      const timedOut = e instanceof RequestTimeoutError
      // A dropped connection is *also* unconfirmed, not undispatched. Every caller sends its input
      // before awaiting the ack — `tap` sends both frames, `swipe` all ten — so by the time the socket
      // closes the input has left this process and the relay may already have forwarded it. This branch
      // used to claim the opposite, which is the same false certainty the rest of this method exists to
      // remove. It is unconfirmed regardless of the ledger: a close says nothing about whether the agent
      // acks, only that we stopped being able to hear it.
      const disconnected = e instanceof RelayClosedError
      // **The relay has already told us why this is silent, and the optimistic path must not run.**
      //
      // Without this clause the branch below returns *success* for an input whose agent the relay has
      // reported gone: `agent-away` is not sent until the agent's socket is closed, and the relay only
      // refuses inputs sent *after* that, so one already in flight gets nothing at all. That is #457's
      // defect exactly — a tap reported as landed to a model that then moves on — reached through a door
      // this client can now see through and was choosing not to look at.
      //
      // It is not a rare corner. The exemption below is for a session that has never acked, which is the
      // *first input after a boot*; `agent-away` is precisely when its ack cannot come. And this waiter is
      // 2s against the relay's 15s grace, so the outcome message that would settle the question is still
      // 13 seconds away when this decision gets made.
      const away = this.lifecycle.get(sessionId)?.away === true
      // The one case the optimistic path is still for: silence from a session that has never answered
      // an input at all is an agent that does not answer them.
      if (timedOut && !strict && !away) return
      if (!timedOut && !disconnected) throw e
      // The note first, when there is one. This branch rebuilds its own prose rather than wrapping
      // `e.message`, so it was the one path in either client where what the relay said about the session
      // did not reach the caller — a model whose input timed out on a rebound session was told the ack
      // went unanswered and not that the session needs booting again.
      const note = this.sessionNote(sessionId)
      const cause = disconnected
        ? (note ? `${note}; ` : '') + `the relay connection dropped before the acknowledgement arrived${e.closeDetail}`
        : (note ?? 'this session has acknowledged input before, and this one went unanswered')
      throw new Error(
        `Could not confirm the input reached the device: ${cause}. Do not repeat the input — it may ` +
        'have landed. Check the device state (screenshot or ui_tree) before deciding what to do next.',
        // The prose is rebuilt, so this is the only thing carrying the original rejection's stack.
        { cause: e },
      )
    }
    if (msg['type'] === 'input:error') {
      const reason = msg['reason'] as string | undefined
      const prose = (msg['message'] as string) ?? 'Input failed'
      const { key, unknown } = resolveReason(reason)
      if (key === 'unconfirmed') throw this.unconfirmed(sessionId, prose, unknown)
      throw this.failed(sessionId, `${prose}${reason ? ` (${reason})` : ''} — ${REASON_ADVICE[key]}`)
    }
  }

  async tap(sessionId: string, x: number, y: number): Promise<void> {
    const payload = { x, y }
    this.send({ type: 'input:touch:start', sessionId, payload })
    const requestId = randomUUID()
    this.send({ type: 'input:touch:end', sessionId, requestId, payload })
    await this.awaitInputAck(sessionId, requestId)
  }

  async swipe(
    sessionId: string,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    durationMs = 300,
    holdMs = 0,
  ): Promise<void> {
    // Fractional durations (e.g. 250.5) stay valid for 0.23.0 compatibility;
    // routed through failed() so a session-scoped failure carries the session note.
    if (!Number.isFinite(durationMs) || !(durationMs > 0) || durationMs > MAX_TIMER_MS) {
      throw this.failed(sessionId, `swipe duration must be a positive finite number no greater than ${MAX_TIMER_MS}ms`)
    }
    if (!Number.isFinite(holdMs) || holdMs < 0 || holdMs > MAX_HOLD_MS) {
      throw this.failed(sessionId, `swipe hold must be a finite number from 0 to ${MAX_HOLD_MS}ms`)
    }
    // Eight moves, the last on `to`, then the lift one interval later, nine intervals in all. The moves used to
    // stop at 7/8 of the way, and every agent lifts where the last move was, so every swipe ended an eighth short — a
    // drag-and-drop piece a replay dropped short of its slot (wdio demo app on
    // Android: short of the end it failed at 300, 900 and 2000 ms; on the end it passed at 300 and 900).
    const STEPS = 8
    const interval = durationMs / (STEPS + 1)
    const leaves = this.leaves.get(sessionId) ?? 0
    const ws = this.ws
    // A leave ends the swipe as left (disconnectDevice lifted the finger); a dropped or replaced socket ends it as
    // unconfirmed, since frames already sent may have reached the device (CodeRabbit on #1190).
    const touch = { x: startX, y: startY }
    const release = () => { if (this.openTouches.get(sessionId) === touch) this.openTouches.delete(sessionId) }
    const left = () => (this.leaves.get(sessionId) ?? 0) !== leaves
    const lost = () => this.ws !== ws || ws?.readyState !== WebSocket.OPEN
    const stop = (): Error => {
      if (left()) return leftError(sessionId)
      release()
      return this.droppedDuring(sessionId, 'swipe')
    }
    const at = (point: { x: number; y: number }) => {
      if (left() || lost()) throw stop()
      this.send({ type: 'input:touch:move', sessionId, payload: point })
      touch.x = point.x
      touch.y = point.y
    }

    this.send({ type: 'input:touch:start', sessionId, payload: { x: startX, y: startY } })
    this.openTouches.set(sessionId, touch)
    for (let i = 1; i <= STEPS; i++) {
      await delay(interval)
      const t = i / STEPS
      // coordinates here are normalized 0-1 — rounding would snap every
      // intermediate move to a screen edge
      // The last is the end itself, not 1 × the path, which floating point can leave a hair off.
      at(i === STEPS ? { x: endX, y: endY } : { x: startX + (endX - startX) * t, y: startY + (endY - startY) * t })
    }
    await delay(interval)
    // A drag held still before the lift, as flow-runner's channel does it (`scroll { until }` through `run_flow`).
    if (holdMs > 0 && !(await holdStill([endX, endY], holdMs, at, () => !left() && !lost()))) throw stop()
    if (left() || lost()) throw stop()
    release()
    const requestId = randomUUID()
    this.send({ type: 'input:touch:end', sessionId, requestId, payload: { x: endX, y: endY } })
    // A swipe that stays put is a hold to Android's adb path, which replays it after the end arrives — as a long press.
    await this.awaitInputAck(sessionId, requestId, durationMs + holdMs)
  }

  // Awaits the agent's ack so a following input (e.g. pressKey Enter) is sent
  // only after the text has landed — the paste/adb write runs async agent-side.
  /** `replace` from a flow's `inputText` under run_flow only; `type_text` takes no such argument (#1404). */
  async typeText(sessionId: string, text: string, replace?: boolean): Promise<void> {
    const requestId = randomUUID()
    this.send({ type: 'input:type', sessionId, requestId, payload: { text, ...(replace ? { replace: true } : {}) } })
    let msg: Record<string, unknown>
    try {
      msg = await this.answered(sessionId, this.waitFor(
        (m) =>
          (m['type'] === 'input:type-done' || m['type'] === 'input:type-error') &&
          m['sessionId'] === sessionId && m['requestId'] === requestId,
        15_000,
        sessionId,
      ))
    } catch (e) {
      // The text left before the answer was lost, so it may have landed: unconfirmed, as `awaitInputAck` says of the
      // other inputs, so `run_flow` and a capture read it the way they read the agent's own `unconfirmed` (CodeRabbit,
      // #1413). Rebuilt as `awaitInputAck` rebuilds it, the note first when there is one.
      if (e instanceof RequestTimeoutError || e instanceof RelayClosedError) {
        const note = this.sessionNote(sessionId)
        const cause = e instanceof RelayClosedError
          ? (note ? `${note}; ` : '') + `the relay connection dropped before the answer arrived${e.closeDetail}`
          : (note ?? 'the typing went unanswered for 15 s')
        throw new Error(`${UNCONFIRMED_INPUT_PREFIX}: ${cause}. ${REASON_ADVICE.unconfirmed}`, { cause: e })
      }
      throw e
    }
    if (msg['type'] === 'input:type-error') {
      // The reason is read here for the same purpose as on `input:error`: the prose is the producer's and
      // says what happened, the reason is the contract and says what to do. Agents mostly send none — their
      // failures are a rejected `adb` or pasteboard write — so this stays prose-only for them. The relay
      // sets it, and without reading it here `not-session-owner` was unreachable for one of the five
      // requests it can refuse: the only reason that promises nothing reached the device, delivered as a
      // string the caller would have had to branch on (#492). The iOS agent sends `unconfirmed` for a paste it
      // could not see land (#1398), which reads as the ack that never came: the same prefix, so `tools.ts`
      // classifies it as the environment's and a capture counts it among the inputs it could not confirm.
      const reason = msg['reason'] as string | undefined
      const prose = (msg['message'] as string) ?? 'Type text failed'
      const { key, unknown } = resolveReason(reason)
      if (key === 'unconfirmed') throw this.unconfirmed(sessionId, prose, unknown)
      throw this.failed(sessionId, reason ? `${prose} (${reason}) — ${REASON_ADVICE[key]}` : prose)
    }
  }

  // Agents consume KeyboardEvent.code names ({ code, modifiers }) on input:key.
  // 'Return' is accepted as an alias — neither platform maps it, 'Enter' is the code.
  async pressKey(sessionId: string, key: string, modifiers?: readonly KeyModifier[]): Promise<void> {
    const code = key === 'Return' ? 'Enter' : key
    const requestId = randomUUID()
    this.send({ type: 'input:key', sessionId, requestId, payload: { code, modifiers: keyModifierBits(modifiers) } })
    await this.awaitInputAck(sessionId, requestId)
  }

  // Agents consume { name, phase? } on input:button; a phase-less message is a
  // single press on both platforms (iOS 'home' is legacy-pressed once, chrome
  // buttons and Android BUTTON_KEY_MAP names resolve by name).
  async pressButton(sessionId: string, button: string): Promise<void> {
    const requestId = randomUUID()
    this.send({ type: 'input:button', sessionId, requestId, payload: { name: button } })
    await this.awaitInputAck(sessionId, requestId)
  }

  /**
   * A touch held still for `durationMs` — no moves: the app's own timer is what sees a long press. The ack may come up
   * to `durationMs` later than a tap's, because Android's adb path replays the hold after the end arrives.
   *
   * Unlike flow-runner's `RelayClient`, a leave does not close a gesture this method left open: a tool call is
   * awaited before the next, so nothing here leaves a session mid-hold. A client that killed the process mid-hold
   * would leave the pointer down until the next touch, as a killed swipe always has.
   */
  async longPress(sessionId: string, x: number, y: number, durationMs: number): Promise<void> {
    if (!Number.isFinite(durationMs) || !(durationMs > 0) || durationMs > MAX_GESTURE_MS) {
      throw this.failed(sessionId, `long press duration must be a positive finite number no greater than ${MAX_GESTURE_MS}ms`)
    }
    const payload = { x, y }
    const lost = this.socketWatch()
    this.send({ type: 'input:touch:start', sessionId, payload })
    await delay(durationMs)
    if (lost()) throw this.droppedDuring(sessionId, 'long press')
    const requestId = randomUUID()
    this.send({ type: 'input:touch:end', sessionId, requestId, payload })
    await this.awaitInputAck(sessionId, requestId, durationMs)
  }

  /**
   * Two fingers from `start` to `end` over `durationMs`, each `[x, y]` normalized. Both agents inject a move the
   * moment it arrives, so the pace is set here; the last move is the end position, since `input:pinch:end` carries
   * none.
   */
  async pinch(
    sessionId: string,
    start: [[number, number], [number, number]],
    end: [[number, number], [number, number]],
    durationMs: number,
  ): Promise<void> {
    if (!Number.isFinite(durationMs) || !(durationMs > 0) || durationMs > MAX_GESTURE_MS) {
      throw this.failed(sessionId, `pinch duration must be a positive finite number no greater than ${MAX_GESTURE_MS}ms`)
    }
    const STEPS = 8
    const interval = durationMs / STEPS
    const at = (t: number) => ({
      f0: { x: start[0][0] + (end[0][0] - start[0][0]) * t, y: start[0][1] + (end[0][1] - start[0][1]) * t },
      f1: { x: start[1][0] + (end[1][0] - start[1][0]) * t, y: start[1][1] + (end[1][1] - start[1][1]) * t },
    })
    const lost = this.socketWatch()
    this.send({ type: 'input:pinch:start', sessionId, payload: at(0) })
    for (let i = 1; i <= STEPS; i++) {
      await delay(interval)
      if (lost()) throw this.droppedDuring(sessionId, 'pinch')
      this.send({ type: 'input:pinch:move', sessionId, payload: at(i / STEPS) })
    }
    const requestId = randomUUID()
    this.send({ type: 'input:pinch:end', sessionId, requestId })
    await this.awaitInputAck(sessionId, requestId)
  }

  /**
   * Turn the device to `orientation`, resolving once a chrome names it; nothing is sent when the latest already does.
   * The same rules as flow-runner's `RelayClient.setOrientation`, which documents why (this client is a deliberate copy).
   */
  async setOrientation(sessionId: string, orientation: 'portrait' | 'landscape', timeoutMs: number): Promise<void> {
    const chrome = await this.chrome(sessionId, timeoutMs)
    if (!chrome) throw new EnvironmentStepError(this.failed(sessionId, `setOrientation: the device sent no chrome within ${timeoutMs / 1000}s, so which way it is held is unknown`).message)
    const now = chromeOrientation(chrome)
    if (now === undefined) {
      const which = 'framePng' in chrome ? 'a multi-panel iOS device, whose turn includes its panel\'s own (#1116)' : 'an Android backend without a body turn (scrcpy)'
      throw new DeviceLacksError(this.failed(sessionId, `setOrientation: this is ${which}, which does not report which way it is held, so a turn could not be confirmed`).message)
    }
    if (now === orientation) return
    const turned = this.waitFor(
      (m) => m['type'] === 'session:chrome' && m['sessionId'] === sessionId && typeof m['payload'] === 'object' && m['payload'] !== null
        && chromeOrientation(m['payload'] as ChromePayload) === orientation,
      timeoutMs, sessionId,
    )
    this.send({ type: 'input:rotate', sessionId, payload: { orientation } })
    try {
      await this.answered(sessionId, turned)
    } catch (e) {
      if (e instanceof RequestTimeoutError) throw new EnvironmentStepError(this.failed(sessionId, `setOrientation: the device did not report ${orientation} within ${timeoutMs / 1000}s`).message)
      throw e
    }
  }

  /** Fold or unfold to the end of the device's posture list. Same rules as flow-runner's `RelayClient.setPosture`. */
  async setPosture(sessionId: string, posture: 'folded' | 'unfolded', timeoutMs: number): Promise<void> {
    let list = this.postures.get(sessionId)
    if (!list || list.postures.length === 0) {
      try {
        const msg = await this.waitFor(
          (m) => m['type'] === 'device:postures' && m['sessionId'] === sessionId && isPostures(m['payload']) && m['payload'].postures.length > 0,
          timeoutMs, sessionId,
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
      throw new EnvironmentStepError(this.failed(sessionId, `setPosture: the device offers ${list.postures.length} postures, so which is ${posture} is not certain (expected two)`).message)
    }
    const target = (posture === 'folded' ? list.postures[0] : list.postures[1])!.id
    if (list.currentId === target) return
    const arrived = this.waitFor(
      (m) => m['type'] === 'device:postures' && m['sessionId'] === sessionId && isPostures(m['payload']) && m['payload'].currentId === target,
      timeoutMs, sessionId,
    )
    this.send({ type: 'input:posture', sessionId, payload: { postureId: target } })
    try {
      await this.answered(sessionId, arrived)
    } catch (e) {
      if (e instanceof RequestTimeoutError) throw new EnvironmentStepError(this.failed(sessionId, `setPosture: the device did not report ${posture} within ${timeoutMs / 1000}s`).message)
      throw e
    }
  }

  /** Take the device offline or bring it back. Same rules as flow-runner's `SessionChannel.setNetwork`. */
  async setNetwork(sessionId: string, offline: boolean): Promise<NetworkStatePayload> {
    // A tool still running as the process ends would leave the device offline behind the restore `close` just sent.
    // One found offline is owed none, and a flow putting it back there leaves it as it was.
    if (offline && this.closing && !this.foundOffline.has(sessionId)) throw new EnvironmentStepError(this.failed(sessionId, 'network offline: the MCP server is stopping').message)
    const requestId = randomUUID()
    const what = `network ${offline ? 'offline' : 'online'}`
    const reply = this.waitFor(
      (m) => (m['type'] === 'network:state' || m['type'] === 'network:error') && m['sessionId'] === sessionId && m['requestId'] === requestId,
      NETWORK_ANSWER_MS, sessionId,
    )
    const owed = this.tookOffline.get(sessionId)
    if (offline && !this.foundOffline.has(sessionId)) this.tookOffline.set(sessionId, requestId)
    const undoes = this.tookOffline.get(sessionId)
    try {
      this.send({ type: 'network:set', sessionId, requestId, payload: { offline } })
    } catch (e) {
      reply.catch(() => {})
      throw e
    }
    let msg: RelayMsg
    try {
      msg = await this.answered(sessionId, reply)
    } catch (e) {
      if (e instanceof RequestTimeoutError) throw new EnvironmentStepError(this.failed(sessionId, `${what}: the device did not answer within ${NETWORK_ANSWER_MS / 1000}s`).message)
      throw e
    }
    if (msg['type'] === 'network:error' && msg['reason'] === 'unsupported') {
      // This one changed nothing; an earlier one the device took is still to undo.
      if (this.tookOffline.get(sessionId) === requestId) {
        if (owed === undefined) this.tookOffline.delete(sessionId)
        else this.tookOffline.set(sessionId, owed)
      }
      throw new NetworkUnsupportedError(this.failed(sessionId, `${what} failed: ${String(msg['message'])}`).message)
    }
    if (msg['type'] === 'network:error' || !isNetworkState(msg['payload'])) {
      throw new EnvironmentStepError(this.failed(sessionId, `${what} failed: ${typeof msg['message'] === 'string' ? msg['message'] : 'the answer could not be read'}`).message)
    }
    // Not an offline sent after this one: its answer is still to come.
    if (isBackOnline(msg['payload']) && this.tookOffline.get(sessionId) === undoes) this.tookOffline.delete(sessionId)
    return msg['payload']
  }

  /** The agent brought the device online itself: what it takes offline after that is its own to undo. Not in `setNetwork`,
   *  which a flow's own switches go through too. */
  forgetFoundOffline(sessionId: string): void {
    this.foundOffline.delete(sessionId)
  }

  /** Whether this client has the device offline, and so owes it online when it leaves. */
  tookItOffline(sessionId: string): boolean {
    return this.tookOffline.has(sessionId)
  }

  /**
   * Leave as the process ends: bring online every device this client took offline, then close. A dropped socket leaves a
   * device as it is, and the next `connect_device` does not boot one that is up. Bounded, since the MCP client kills a
   * server that is slow to go (the TypeScript SDK 2 s after its SIGTERM).
   */
  async close(waitMs = CLOSE_WAIT_MS): Promise<void> {
    this.closing = true
    const owed = [...this.tookOffline.keys()].map((id) => this.setNetwork(id, false).catch(() => undefined))
    if (owed.length) {
      let timer: NodeJS.Timeout | undefined
      await Promise.race([Promise.all(owed), new Promise((r) => { timer = setTimeout(r, waitMs) })])
      clearTimeout(timer)
    }
    this.disconnect()
  }

  /** How many times this session's device was reported back online by itself (`enforcement-lost`). */
  networkLost(sessionId: string): number {
    return this.networkLosses.get(sessionId) ?? 0
  }

  /** What the device last said of its network. */
  networkState(sessionId: string): NetworkStatePayload | undefined {
    return this.networks.get(sessionId)
  }

  /** Whether the device was last heard to be offline: `undefined` when it never said, or could not confirm being
   *  online. An offline it could not confirm still counts: somebody asked for it, and a flow should leave it so. */
  isOffline(sessionId: string): boolean | undefined {
    const said = this.networks.get(sessionId)
    if (said === undefined) return undefined
    return isBackOnline(said) ? false : said.offline === true ? true : undefined
  }

  /** The session's chrome, or the next to arrive within `timeoutMs`; `null` when none did. */
  async chrome(sessionId: string, timeoutMs: number): Promise<ChromePayload | null> {
    const known = this.chromes.get(sessionId)
    if (known) return known
    try {
      const msg = await this.waitFor((m) => m['type'] === 'session:chrome' && m['sessionId'] === sessionId, timeoutMs, sessionId)
      return msg['payload'] as ChromePayload
    } catch (e) {
      if (e instanceof RequestTimeoutError) return null
      throw e
    }
  }

  async openUrl(sessionId: string, url: string): Promise<void> {
    // Correlated by `requestId`. The MCP SDK dispatches tool calls detached, so two `open_url`s can be
    // in flight on one session — and matching on `sessionId` + type hands the first waiter whichever
    // reply lands first, which is the class #499 is about.
    const requestId = randomUUID()
    this.send({ type: 'open-url', sessionId, requestId, payload: { url } })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) =>
        (m['type'] === 'open-url:done' || m['type'] === 'open-url:error') &&
        m['requestId'] === requestId,
      15_000,
      sessionId,
    ))
    if (msg['type'] === 'open-url:error') {
      throw this.failed(sessionId, (msg['message'] as string) ?? 'Open URL failed')
    }
  }

  async clearState(sessionId: string, bundleId: string): Promise<void> {
    const requestId = randomUUID()
    this.send({ type: 'app:clear-state', sessionId, requestId, payload: { bundleId } })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) =>
        (m['type'] === 'app:clear-state-done' || m['type'] === 'app:clear-state-error') &&
        m['requestId'] === requestId,
      30_000,
      sessionId,
    ))
    if (msg['type'] === 'app:clear-state-error') {
      throw this.failed(sessionId, (msg['message'] as string) ?? 'Clear state failed')
    }
  }

  async installApp(sessionId: string, buildId: number): Promise<void> {
    const requestId = randomUUID()
    this.send({ type: 'app:install', sessionId, requestId, buildId })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) =>
        (m['type'] === 'app:install-done' || m['type'] === 'app:install-error') &&
        m['requestId'] === requestId,
      INSTALL_DEADLINE_MS,
      sessionId,
    ))
    if (msg['type'] === 'app:install-error') {
      throw this.failed(sessionId, (msg['message'] as string) ?? 'Install failed')
    }
  }

  async launchApp(sessionId: string, buildId: number, options?: LaunchOptions): Promise<LaunchApplied | undefined> {
    // An older relay's validator strips both fields and still answers done. Same check as flow-runner's client.
    if (options) {
      const features = await this.relayFeatures()
      if (hasLaunchValues(options) && !features.includes('launch-options')) {
        throw markEnvironmentFailure(this.failed(sessionId, 'This tapflow relay is too old to pass launch arguments — update the relay'))
      }
      if (options.restart && !features.includes('launch-restart')) {
        throw markEnvironmentFailure(this.failed(sessionId, 'This tapflow relay is too old to restart the app — update the relay'))
      }
    }
    const requestId = randomUUID()
    this.send({ type: 'app:launch', sessionId, requestId, buildId, ...options })
    const msg = await this.answered(sessionId, this.waitFor(
      (m) =>
        (m['type'] === 'app:launch-done' || m['type'] === 'app:launch-error') &&
        m['requestId'] === requestId,
      LAUNCH_DEADLINE_MS,
      sessionId,
    ))
    if (msg['type'] === 'app:launch-error') {
      const err = this.failed(sessionId, (msg['message'] as string) ?? 'Launch failed')
      throw msg['reason'] === 'agent-outdated' ? markEnvironmentFailure(err) : err
    }
    // The agent names the keys it applied; an agent that predates them launched without them.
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

  /**
   * What a failed read of the screen (screenshot, UI tree, reach, focused field) means, by one rule (#1250): a
   * `TransientQueryError` when asking again can help, an `EnvironmentStepError` when it cannot. **What this client knows
   * about the session comes before the HTTP status**, which is the same before and after the thing that settles it.
   *
   * 1. The relay ended the session: ids are not reused.
   * 2. The relay's connection closed, and the session went with it. `run_flow` does not reconnect, so waiting out the
   *    step would end in "no element matched" and blame the app.
   * 3. A session held here needs a boot, which nothing in a flow does.
   * 4. Otherwise `permanent` decides. An agent that is only away is transient here, for a caller that polls; `run_flow`
   *    ends its step on the away note instead (`toEnvironmentError`), since an agent that comes back needs a boot anyway.
   *
   * 3 and the away note count only while the session is held: leaving one keeps its lifecycle entry, advice included.
   */
  private readFailure(sessionId: string, message: string, permanent: boolean, cause?: unknown): Error {
    const s = this.lifecycle.get(sessionId)
    const held = this.held.has(sessionId)
    const options = cause === undefined ? undefined : { cause }
    let note: string | undefined
    let ended = true
    if (s?.terminated) {
      note = this.sessionNote(sessionId)
    } else if (this.releasedNote(sessionId) !== undefined) {
      note = this.releasedNote(sessionId)
    } else {
      note = held ? this.sessionNote(sessionId) : undefined
      ended = held && s?.needsReboot === true
      // `sessionNote` names only what is current, and waiting for the agent is not all this session needs.
      if (ended && s?.away) note = `${note}; once it is back, this session needs boot_device again`
    }
    const text = `${message}${this.closeDetail()}`
    if (ended || permanent) return new EnvironmentStepError(note ? `${text} — ${note}` : text, options)
    return new TransientQueryError(note ? `${text} — ${note}` : text, options)
  }

  /** Why the relay let go of a session this client held: its connection closed, whether or not another one is open by now. */
  private releasedNote(sessionId: string): string | undefined {
    return this.releasedByReconnect(sessionId)
      ?? (this.held.has(sessionId) && this.lastClose ? 'the relay released this session when its connection closed; call connect_device again' : undefined)
  }

  /**
   * The error a flow's step ends with when the relay let go of its session, though the screen was read: reads go over
   * HTTP, which can outlive the socket, and the screen may by then be one another client is driving.
   */
  releasedError(sessionId: string): EnvironmentStepError | undefined {
    const note = this.releasedNote(sessionId)
    return note === undefined ? undefined : new EnvironmentStepError(this.failed(sessionId, `the relay connection was lost${this.closeDetail()}`, note).message)
  }

  /** The words of a request that got no answer: node's own reason when `fetch` carries one, since its own is only `fetch failed`. */
  private fetchDetail(e: unknown): string {
    const cause = e instanceof Error && e.cause instanceof Error ? e.cause : undefined
    const causeDetail = cause ? formatError(cause) : undefined
    // `formatError` falls back to `err.name` (e.g. `Error`) or `Unknown error` when an error carries no detail;
    // in that case fall back to the outer fetch error instead of hiding it behind a bare cause name.
    const hasCauseDetail = cause !== undefined && causeDetail !== undefined && causeDetail !== cause.name && causeDetail !== 'Unknown error'
    return hasCauseDetail ? causeDetail : formatError(e)
  }

  /**
   * GET or POST one of the session's screen reads and return its whole body. A request that failed, and an answer cut
   * off while it arrived, throw as `readFailure` says. An error status throws too, unless `predates` recognises an older
   * relay's answer in it, which returns null; `predates` gets the body's `error`, and only once the body arrived whole.
   */
  private async readScreen(
    sessionId: string, url: URL, what: string, init: Parameters<typeof fetchWithToken>[2], predates?: (status: number, error: unknown) => boolean,
  ): Promise<Buffer | null> {
    let res: Response
    try {
      res = await fetchWithToken(this.tokens, url.toString(), init)
    } catch (e) {
      throw this.readFailure(sessionId, `${what} failed: ${this.fetchDetail(e)}`, false, e)
    }
    let body: Buffer
    try {
      body = Buffer.from(await res.arrayBuffer())
    } catch (e) {
      // A refusal is one without its body. A 404 is not where an older relay lacks the route: which of the two is missing is
      // in the body.
      const refused = !res.ok && PERMANENT_QUERY_STATUSES.has(res.status) && (res.status !== 404 || predates === undefined)
      const detail = refused ? (res.status === 401 ? tokenRefusal(this.tokens) : String(res.status)) : this.fetchDetail(e)
      throw this.readFailure(sessionId, `${what} failed: ${detail}`, refused, e)
    }
    if (res.ok) return body
    const text = body.toString('utf8')
    let error: unknown
    try { error = (JSON.parse(text) as { error?: unknown } | null)?.error } catch { /* not JSON: a proxy's page */ }
    if (predates?.(res.status, error)) return null
    // "Unauthorized" names neither the relay nor the fix.
    const detail = res.status === 401 ? tokenRefusal(this.tokens) : typeof error === 'string' && error ? error : shortText(text) ?? String(res.status)
    throw this.readFailure(sessionId, `${what} failed: ${detail}`, PERMANENT_QUERY_STATUSES.has(res.status))
  }

  private sessionUrl(sessionId: string, route: string): URL {
    const httpBase = this.relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http'))
    return new URL(`/api/v1/sessions/${sessionId}/${route}`, httpBase)
  }

  async screenshot(sessionId: string, format: 'png' | 'jpeg' = 'png', signal?: AbortSignal): Promise<Buffer> {
    const url = this.sessionUrl(sessionId, 'screenshot')
    if (format === 'jpeg') url.searchParams.set('format', 'jpeg')
    try {
      return (await this.readScreen(sessionId, url, 'Screenshot request', signal ? { signal } : {}))!
    } catch (e) {
      if (signal?.aborted && e instanceof Error && e.cause !== undefined) throw e.cause
      throw e
    }
  }

  /**
   * Where touches meant for `targets` land, as the device's agent judges them (#1125), for `run_flow`'s taps. A blip is
   * retried until the step's deadline rather than taken as a tap nobody checked; a relay that predates the route (404)
   * answers every target `unknown`, and the flow taps the centre unchecked.
   */
  async reach(sessionId: string, targets: ReachTarget[], signal?: AbortSignal): Promise<ReachResult[]> {
    // The route's 404, not the session's: a relay with the route answers an unknown session `Session not found`.
    const body = await this.readScreen(sessionId, this.sessionUrl(sessionId, 'reach'), 'reach query', reachRequest(targets, signal),
      (status, error) => status === 404 && error !== 'Session not found')
    if (body === null) return targets.map(() => ({ state: 'unknown', reason: 'this relay predates reach' }))
    let answer: unknown = null
    try { answer = JSON.parse(body.toString('utf8')) } catch { /* read as an unreadable answer */ }
    return readReachResults(answer, targets.length)
  }

  /**
   * The focused field, for `run_flow`'s `assertField` (#1486). A relay that predates the route answers `relay-predates`:
   * its 404 is not `Session not found`, or, older still, it answers the dashboard's page, which is not JSON.
   */
  async readField(sessionId: string, signal?: AbortSignal): Promise<FieldRead> {
    const body = await this.readScreen(sessionId, this.sessionUrl(sessionId, 'field'), 'field query', signal ? { signal } : {},
      (status, error) => status === 404 && error !== 'Session not found')
    if (body === null) return { field: null, reason: 'relay-predates' }
    let answer: unknown
    try { answer = JSON.parse(body.toString('utf8')) } catch { return { field: null, reason: 'relay-predates' } }
    return readFieldBody(answer)
  }

  async queryUITree(sessionId: string, signal?: AbortSignal): Promise<UIElement[]> {
    return (await this.queryUITreeWithTurn(sessionId, signal)).elements
  }

  /** The tree with the app's interface turn beside it, when the agent sent one (`UiTreeResponse.interfaceTurn`). */
  async queryUITreeWithTurn(sessionId: string, signal?: AbortSignal): Promise<{ elements: UIElement[]; interfaceTurn?: InterfaceTurn; aspect?: number }> {
    const answer = (await this.readScreen(sessionId, this.sessionUrl(sessionId, 'ui-tree'), 'UI tree query', signal ? { signal } : {}))!
    let body: unknown
    try {
      body = JSON.parse(answer.toString('utf8'))
    } catch (e) {
      throw this.readFailure(sessionId, `UI tree query failed: the relay returned invalid JSON: ${(e as Error).message}`, true, e)
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body) || !('elements' in body) || !Array.isArray(body.elements) || !body.elements.every(isUIElement)) {
      throw this.readFailure(sessionId, 'UI tree query failed: the relay returned an invalid response shape', true)
    }
    const interfaceTurn = interfaceTurnOf((body as { interfaceTurn?: unknown }).interfaceTurn)
    // The screen's height ÷ width the tree was read on (#1210), for Flow Capture's scroll rule.
    const aspect = (body as { aspect?: unknown }).aspect
    return {
      elements: body.elements,
      ...(interfaceTurn !== undefined ? { interfaceTurn } : {}),
      ...(typeof aspect === 'number' && Number.isFinite(aspect) && aspect > 0 ? { aspect } : {}),
    }
  }

  /**
   * Tells the session's watchers what is about to happen (A2): a `run_flow` step's `activityLabel`, never anything
   * typed. Fire and forget — no relay answers it and an older one drops it.
   */
  activity(sessionId: string, label: string): void {
    const cut = [...label.trim()].slice(0, 200).join('')
    if (!cut) return
    try { this.send({ type: 'session:activity', sessionId, label: cut }) } catch { /* not connected: nothing to tell */ }
  }

  /** Tells the session's watchers where a capture's Verify is (#1400). Fire and forget, as `activity`. */
  capturePhase(sessionId: string, phase: CapturePhase): void {
    // Cut to the relay's bounds, which drops the whole frame past them: a step label can quote a 600-character text,
    // and a lost end would leave the Verify running on every watcher's page.
    const cut = (s: string, n: number) => [...s].slice(0, n).join('')
    const on = phase.on !== undefined ? { on: cut(phase.on, 200) } : {}
    const p: CapturePhase = phase.kind === 'verify-start'
      ? { ...phase, ...on, name: cut(phase.name, 200) }
      : { ...phase, ...on, ...(phase.reason !== undefined ? { reason: cut(phase.reason, 500) } : {}) }
    try { this.send({ type: 'session:capture-phase', sessionId, phase: p }) } catch { /* not connected: nothing to tell */ }
  }

  /** Run records `tapflow flow run` left on the relay, newest first (B3). Read-only. */
  async listRuns(filter: RunFilter): Promise<{ runs: RunInfo[]; nextCursor: string | null }> {
    const url = new URL('/api/v1/runs', this.httpBase())
    if (filter.status) url.searchParams.set('status', filter.status)
    if (filter.buildId !== undefined) url.searchParams.set('build', String(filter.buildId))
    if (filter.flow) url.searchParams.set('flow', filter.flow)
    if (filter.ci !== undefined) url.searchParams.set('ci', filter.ci ? '1' : '0')
    url.searchParams.set('limit', String(Math.min(Math.max(1, Math.floor(filter.limit ?? 10)), RUNS_LIMIT_MAX)))
    if (filter.before) url.searchParams.set('before', filter.before)
    const res = await fetchWithToken(this.tokens, url.toString(), {})
    if (!res.ok) throw this.restRefusal('runs', res.status)
    const body = (await res.json()) as { items?: RawRun[]; nextCursor?: string | null }
    // The cursor goes back out: without it an agent can reach only the newest page of what matches.
    const runs = (body.items ?? []).map((r) => ({
      ...this.runHead(r),
      flows: { passed: r.flowsPassed ?? 0, ...(r.flowsFlaky ? { flaky: r.flowsFlaky } : {}), failed: r.flowsFailed ?? 0, skipped: r.flowsSkipped ?? 0, total: r.flowsTotal },
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    }))
    return { runs, nextCursor: body.nextCursor ?? null }
  }

  /** One run record with each flow's steps and failure, without the fields only the dashboard reads (B3). */
  async getRun(runId: string): Promise<RunDetailInfo> {
    const res = await fetchWithToken(this.tokens, this.runPath(runId), {})
    if (res.status === 404) throw new Error(`no run with id "${runId}" on this relay`)
    if (!res.ok) throw this.restRefusal('the run', res.status)
    const r = (await res.json()) as RawRun & { flows?: Array<Record<string, unknown>> }
    return {
      ...this.runHead(r),
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      // Listed field by field: the relay's flow also carries `video`, and the run `watchSessionId`, which mean
      // nothing to an agent reading what happened.
      flows: (r.flows ?? []).map((f) => {
        const device = f['device'] as { name?: string | null; platform?: string | null } | null | undefined
        return {
          idx: f['idx'] as number,
          name: f['name'] as string,
          file: (f['file'] as string | null) ?? null,
          status: f['status'] as string,
          ...('failureKind' in f ? { failureKind: f['failureKind'] as string | null } : {}),
          ...('failureMessage' in f ? { failureMessage: f['failureMessage'] as string | null } : {}),
          ...('durationMs' in f ? { durationMs: f['durationMs'] as number } : {}),
          ...('device' in f ? { device: device ? { name: device.name ?? null, platform: device.platform ?? null } : null } : {}),
          ...('steps' in f ? { steps: f['steps'] as unknown[] } : {}),
          ...('hasScreenshot' in f ? { hasScreenshot: f['hasScreenshot'] as boolean } : {}),
          ...(f['flaky'] === true ? { flaky: true as const } : {}),
          ...('retries' in f ? { retries: f['retries'] as unknown[] } : {}),
          ...('screenshotNote' in f ? { screenshotNote: f['screenshotNote'] as string | null } : {}),
        }
      }),
    }
  }

  /** The screen a flow of a run was on when it failed or ended, or null when the relay has none (never sent, removed). */
  async runScreenshot(runId: string, idx: number): Promise<{ data: Buffer; mimeType: string } | null> {
    const res = await fetchWithToken(this.tokens, `${this.runPath(runId)}/flows/${idx}/screenshot`, {})
    if (res.status === 404) return null
    if (!res.ok) throw this.restRefusal('the screenshot', res.status)
    return { data: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get('content-type') ?? 'image/png' }
  }

  private httpBase(): string {
    return this.relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http'))
  }

  private runPath(runId: string): string {
    return new URL(`/api/v1/runs/${encodeURIComponent(runId)}`, this.httpBase()).toString()
  }

  private restRefusal(what: string, status: number): Error {
    return new Error(status === 401 ? `Failed to fetch ${what}: ${tokenRefusal(this.tokens)}` : `Failed to fetch ${what}: ${status}`)
  }

  private runHead(r: RawRun): Omit<RunInfo, 'flows' | 'createdAt' | 'finishedAt'> {
    const b = r.build
    return {
      id: r.id,
      status: r.status,
      failureKind: r.failureKind,
      errorMessage: r.errorMessage,
      exitCode: r.exitCode,
      build: b ? [b.appName, b.versionName, b.buildNumber ? `(${b.buildNumber})` : null].filter(Boolean).join(' ') || `build ${b.id}` : null,
      buildId: b?.id ?? null,
      ci: r.ci ? { branch: r.ci.branch, commit: r.ci.commit, jobUrl: r.ci.jobUrl } : null,
      // Built from the address this server dialled, as `watchUrlFor` falls back to: the person handed it runs this server.
      // Unlike a watch link, there is no public address from the relay to prefer — the runs API carries none — so a
      // server that reaches the relay by an internal name (`ws://relay:4000` in a compose network) hands out a link only
      // that network opens. The docs say so.
      url: new URL(`/automation/runs/${encodeURIComponent(r.id)}`, this.httpBase()).toString(),
    }
  }

  /** The build's bundle id for `run_flow`'s app check. Only a 404 is an answer; see flow-runner's `lookupBuild`. */
  lookupBuild(buildId: number): Promise<BuildLookup> {
    return lookupBuild(this.relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http')), this.tokens, buildId)
  }

  async listBuilds(): Promise<AppInfo[]> {
    const httpBase = this.relayUrl.replace(/^wss?/, (p) => (p === 'wss' ? 'https' : 'http'))
    const get = (url: string) => fetchWithToken(this.tokens, url, {})
    const refused = (what: string, status: number) =>
      new Error(status === 401 ? `Failed to fetch ${what}: ${tokenRefusal(this.tokens)}` : `Failed to fetch ${what}: ${status}`)

    const appsRes = await get(new URL('/api/v1/apps', httpBase).toString())
    if (!appsRes.ok) throw refused('apps', appsRes.status)
    // GET /apps → { items } (unpaginated). `bundle_ids` is per platform; `bundle_id_key` is its iOS-first summary, and
    // a relay from before #1086 sends only that.
    const apps = ((await appsRes.json()) as { items?: Array<{ id: number; name: string; bundle_id_key: string; bundle_ids?: { ios: string | null; android: string | null }; platform: string }> }).items ?? []

    // GET /builds is paginated (limit ≤ 100, default 20) — page through `total`
    // so list_builds returns every build, not just the newest page.
    type RawBuild = {
      id: number
      app_id: number
      version_name: string
      build_number: string
      platform: string
      bundle_id: string | null
      status_label: string | null
      uploaded_at: string
    }
    const builds: RawBuild[] = []
    for (let page = 0; ; page++) {
      const url = new URL('/api/v1/builds', httpBase)
      url.searchParams.set('limit', '100')
      url.searchParams.set('page', String(page))
      const res = await get(url.toString())
      if (!res.ok) throw refused('builds', res.status)
      const body = (await res.json()) as { items?: RawBuild[]; total?: number }
      const items = body.items ?? []
      builds.push(...items)
      if (items.length === 0 || builds.length >= (body.total ?? builds.length)) break
    }

    return apps.map((app) => ({
      id: app.id,
      name: app.name,
      bundleId: app.bundle_id_key,
      bundleIds: app.bundle_ids ?? { ios: null, android: null },
      platform: app.platform,
      builds: builds
        .filter((b) => b.app_id === app.id)
        .map((b) => ({
          id: b.id,
          versionName: b.version_name,
          buildNumber: b.build_number,
          platform: b.platform,
          bundleId: b.bundle_id ?? null,
          statusLabel: b.status_label,
          createdAt: b.uploaded_at,
        })),
    }))
  }
}

function isLaunchApplied(v: unknown): v is LaunchApplied {
  const names = (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === 'string')
  return typeof v === 'object' && v !== null && names((v as Record<string, unknown>)['arguments']) && names((v as Record<string, unknown>)['env'])
}

function isPostures(v: unknown): v is PosturesPayload {
  return typeof v === 'object' && v !== null && Array.isArray((v as PosturesPayload).postures)
}
