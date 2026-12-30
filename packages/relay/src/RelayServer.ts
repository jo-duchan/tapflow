import http from 'http'
import https from 'https'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import type { Duplex } from 'stream'
import { WebSocketServer, WebSocket } from 'ws'
import { SessionManager, isAiClientKind } from './SessionManager.js'
import type { AgentIdentity, InstalledBuild, Session } from './SessionManager.js'
import type { AgentResources } from './types.js'
import type { DeviceDetails, UIElement } from './types.js'
import type { ReachResult, ReachTarget, RelayedTouchEnd, TouchLanding, TouchObservation, UiFieldRead } from '@tapflowio/protocol'
import type { AdmissionRefusal, BootRefusalReason, ChromePayload, LeaseRefusalReason, InputErrorReason, KeyboardState, MacAdmission, RelayOutbound, PosturesPayload, WatchActionKind, WatchRefusal } from '@tapflowio/protocol'
import { gestureAction, keyForWatchers, pinchAction } from './lib/watchActions.js'
import { HostBootGate, GATE_DEFAULTS, type BooterClass, type Effect, type GateEvent, type GateTiming } from './admission/HostBootGate.js'
import { defaultCap, idleToFree, planCapacity, type CapacityDevice, type CapacityPlan } from './admission/capacity.js'
import { classifyBoot } from './admission/classifyBoot.js'
import { hostKeyOf } from './admission/hostKey.js'
import { chooseLease, type LeaseCandidate, type LeaseHost } from './admission/leaseChoice.js'
import { directionOf, parseInbound, readyFacts } from '@tapflowio/protocol/validate'
import { compactLaunchOptions, launchOptionsProblem } from '@tapflowio/protocol/launch'
import type { ParsedInbound, ParseFailure, ParseResult } from '@tapflowio/protocol/validate'
import { Router, json, readBodyLimited } from './router.js'
import { readReachTargets, REACH_BODY_MAX_BYTES, REACH_MS_PER_TARGET } from './lib/reach.js'
import { requireViewAuth, requireAuth, getAuth, verifyPat, touchPat, findPat, findUser } from './middleware/auth.js'
import { AGENT_SCOPE, VIEW_SCOPE, WS_ACCESS_CHANGED_REASON, WS_AGENT_OWNER_REASON, WS_ORIGIN_REASON, WS_SCOPE_REASON, classifyConnection, isAffectedBy, revalidatePrincipal, type AuthChange, type SocketPrincipal } from './lib/connectionAuth.js'
import { isTunnelIngress, markTunnelIngress, proxiedWithoutForwardedFor, resolveClientAddress, resolveRequestClient } from './lib/clientAddress.js'
import { BuildTicketStore } from './lib/buildTickets.js'
import { resolveBuildFile } from './lib/buildFiles.js'
import { resolveCorsHeaders } from './lib/cors.js'
import { isCsrfBlocked, isCrossSiteWebSocket, isLoopbackAddressed } from './lib/csrf.js'
import { pickLanAddress, runningInContainer } from './lib/lanAddress.js'
import { containerWithoutAgentUrlWarning, containerWithoutPublicUrlWarning } from './lib/proxyConfig.js'
import { config, getJwtSecret, type LaunchDefaults } from './lib/config.js'
import { mergeLaunch, unmatchedLaunchKeys } from './lib/launchDefaults.js'
import { forTeammates, resolveAgentRelayUrl, resolvePublicBaseUrl, type TunnelRuntime } from './lib/publicUrl.js'
import { createTrailingRequester, systemTimerScheduler, type TrailingRequester } from './lib/trailingRequester.js'
import { getDb } from './db.js'
import { handleLogin, handleLogout, handleMe, handleChangePassword, handleInit, handleAuthStatus } from './api/auth.js'
import { handleVerify, handleAccept } from './api/invitations.js'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import { acquireLoopStallWatch } from '@tapflowio/agent-core/utils'
import {
  createKeyframeAwareSender,
  createRateLimitedDropWarn,
  sendAudioYieldingToVideo,
  DEFAULT_BACKPRESSURE_BYTES,
  hasEnvelope,
  patchRelayedAt,
  readEnvelopeFlags,
  CODEC_JPEG,
  CODEC_AUDIO,
} from '@tapflowio/agent-core/utils'
import type { KeyframeAwareSender } from '@tapflowio/agent-core/utils'

const logger = createLogger('relay')
export const APP_LOG_BACKPRESSURE_BYTES = 512 * 1024
const APP_LOG_DROP_WARN_INTERVAL_MS = 1_000
/** How many of an armed MCP holder's latest touches may still get an observation (L6a): far more than arrive while one is
 *  on its way (iOS's `acted` within a second of the lift). */
const OBSERVE_SENT_KEEP = 64

/** A `device:boot` or `device:shutdown` that names a device other than its session's. */
export const DEVICE_NOT_SESSIONS = "This session is for another device: boot and shut down a device through its own session (list_devices gives each device's session id)."

/** The `client` id a connection claims in its upgrade URL's query. Read from the query alone, because `new URL` throws on a
 *  request target such as `//` (it parses as an empty host), and a throw in the `connection` handler ends the relay. */
export function clientClaimOf(url: string | undefined): string | null {
  const q = url === undefined ? -1 : url.indexOf('?')
  return q === -1 || url === undefined ? null : new URLSearchParams(url.slice(q + 1)).get('client')
}

function createAppLogDropWarn(sessionId: string): () => void {
  let lastWarnAt = Number.NEGATIVE_INFINITY
  let dropped = 0
  return () => {
    dropped++
    const now = Date.now()
    if (now - lastWarnAt < APP_LOG_DROP_WARN_INTERVAL_MS) return
    logger.warn(`ws backpressure: ${dropped} app log chunk(s) dropped [${sessionId}]`)
    lastWarnAt = now
    dropped = 0
  }
}

// True when a remote IP is public — i.e. not loopback, private LAN, or link-local. Used to pick the
// downscale tier (external viewers are bandwidth-constrained). Behind a reverse proxy the relay sees
// the proxy's address, so set TAPFLOW_MAX_SIZE_EXTERNAL=0 / a global override for those deployments.
export function isExternalAddress(addr: string): boolean {
  if (!addr) return false
  const a = addr.replace(/^::ffff:/, '') // unwrap IPv4-mapped IPv6
  if (a === '127.0.0.1' || a === '::1' || a === 'localhost') return false
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return false
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(a)) return false
  if (/^(f[cd]|fe80)/i.test(a)) return false // IPv6 ULA / link-local
  return true
}
// Min gap between IDR requests per session — one IDR resyncs the stream, so avoid
// spamming the agent in the frames between request and the IDR arriving.
/** Exported for the re-join test, which pins both edges of this window rather than hardcoding 500 —
 *  a test carrying its own copy of the number passes when the constant moves, which is the drift the
 *  wire-contract work keeps finding. Not re-exported from the package index. */
export const IDR_REQUEST_THROTTLE_MS = 500
/** The same window for `network:request-state`, and a **separate constant on purpose**: the two share
 *  a number today and not a policy. IDR drops inside the window; this one coalesces onto its trailing
 *  edge (see `networkStateRequester`). Sharing the constant would mean tuning one tunes the other. */
export const NETWORK_STATE_REQUEST_THROTTLE_MS = 500

// Ping every socket each interval; a missed pong window (~2× this) terminates the dead socket.
const HEARTBEAT_MS = 30_000
// How long a session outlives its agent's socket, waiting for that agent to come back (#426).
// An agent registers ~1s after its process starts, so this covers an automatic respawn several
// times over and about half of a hand-typed restart. What bounds it is the other direction: the
// device stays claimed by a session nobody can use until the window closes.
const DEFAULT_AGENT_GRACE_MS = 15_000

/**
 * What a buffer actually is, from its magic bytes, or `null` for anything else.
 *
 * Duplicated in `mcp-server` rather than shared: `protocol`'s entry must erase under `import type`
 * so it cannot hold a runtime value, and `mcp-server` does not depend on `agent-core`. The same
 * situation as `correlatesWith` across the two clients, and the same answer — each copy has tests.
 * These two signatures have not changed since 1992 and 1996, so there is little for them to drift to.
 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function sniffImageFormat(buf: Buffer): 'png' | 'jpeg' | null {
  // All eight signature bytes — see the note on the `mcp-server` copy for why the trailing four earn
  // their place. Here a false `png` would report a mismatch that is not one.
  if (buf.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => buf[i] === b)) return 'png'
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  return null
}
import { handleVerifyReset, handleDoReset, handleSendMemberReset } from './api/passwordReset.js'
import { EMAIL_KEY_SQL } from './lib/email.js'
import { handleListBuilds, handleGetBuild, handleUpdateBuild, handleUploadBuild, handleScheduleBuildDeletion, handleCancelBuildDeletion, handleDeleteBuild, purgeExpiredBuilds } from './api/builds.js'
import type { BuildFileDirs } from './lib/buildDeletion.js'
import { handleListApps, handleCreateApp, handleUpdateApp, handleDeleteApp, handleMergeApp, handleSplitApp } from './api/apps.js'
import { handleDeviceFavourite, handlePutDevicePrefs, withDevicePrefs } from './api/devicePrefs.js'
import { handleListWebhooks, handleCreateWebhook, handleUpdateWebhook, handleDeleteWebhook } from './api/webhooks.js'
import { handleListComments, handleCreateComment, handleDeleteComment, sweepOrphanCommentAttachments } from './api/comments.js'
import { handleListMembers, handleInvite, handleUpdateMember, handleDeleteMember } from './api/team.js'
import { handleListTokens, handleCreateToken, handleRevokeToken } from './api/tokens.js'
import { handleGetSettings, handleUpdateSettings } from './api/settings.js'
import { handleUpdateProfile } from './api/profile.js'
import { handleUploadRecording, handleListRecordings, handleDownloadRecording, purgeExpiredRecordings } from './api/recordings.js'
import { handleEndVideo, handleOpenVideo, handleVideoChunk, handleVideoData, handleVideoIndex, purgeRunVideos, releaseStaleVideoReservations, runVideosDirFor, videoSummaries } from './api/runVideos.js'
import { abandonRunsOf, forgetStartedFlowsOfStoppedRuns, handleCreateRun, handleFinishRun, handleReportDevice, handleStartFlow, handleGetFlowScreenshot, handleGetRun, handleListRuns, handleReportFlow, handleUploadFlowScreenshot, purgeExpiredRuns, runScreenshotsDirFor, type RunHolders } from './api/runs.js'
import { handleListAgents, handleGetAgentResources } from './api/agents.js'
import { handleDropSnapshot, handleGetSnapshot, handleGetThumbnail, handlePause, handlePutThumbnail, handleTakeSnapshot, handleUpdatePreferences } from './api/captures.js'
import { CaptureStore, FIELD_READ_TIMEOUT_MS, type FieldRead, type Holder } from './capture/CaptureStore.js'
import { FlowCapturePreference } from './capture/preference.js'

/**
 * Async regular-file check for the static and upload paths.
 *
 * These paths previously used `fs.existsSync` — once for the file and twice more when
 * precompressed siblings were probed — blocking the event loop while other requests waited.
 *
 * Only regular files (`stats.isFile()`) count as servable: a directory path (e.g. `/assets/`
 * or `/uploads/builds`) would otherwise pass the check, write HTTP 200, and fail `EISDIR`
 * when `createReadStream` opens it — skipping `serveStatic`'s `<dir>/index.html` and SPA
 * fallback and destroying `serveUpload`'s socket instead of returning 404.
 */
async function fileExists(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile()
  } catch {
    return false
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

const _parsedThreshold = parseInt(process.env['TAPFLOW_RESOURCE_THRESHOLD_PERCENT'] ?? '80', 10)
const RESOURCE_THRESHOLD = Number.isFinite(_parsedThreshold) ? _parsedThreshold : 80

/** How long a device the relay shut down to make room stays out of the automation count without word from its
 *  agent. A shutdown takes seconds; past this, assume it did not happen and count the device again. */
const EVICTION_GRACE_MS = 60_000

/** The prose on a refused boot. Clients act on `reason`; this is for the person reading a log. */
const BOOT_REFUSAL_MESSAGES: Record<BootRefusalReason, string> = {
  'host-booting': 'Another device is still booting on this Mac. Try again once it has settled.',
  'host-memory-critical': 'This Mac is critically short of memory. Try again once it has recovered.',
  'host-at-capacity': 'This Mac already runs as many automation devices as it allows, and all of them are in use.',
}

// Messages that only agents are allowed to send. Authenticated browser sockets
// that send any of these are disconnected immediately.
// Terminal input messages the MCP client awaits an ack for — if the agent is offline
// the relay replies input:error so the client fails truthfully (non-terminal moves/starts
// expect no ack and are dropped silently).
/** How long a refused socket may stay open, unread, after its close frame and FIN, before it is destroyed. */
const REFUSED_LINGER_MS = 1_000

/**
 * Refuses a socket at the handshake and reads it no further than one socket buffer. `close()` alone keeps reading
 * until the peer answers or 30 s pass, buffering a message up to `maxPayload` (100 MiB) meanwhile — so a peer with
 * no credential that never answered could make the relay hold that much per connection.
 *
 * Paused, the peer's close reply goes unread too, so the peer would wait for ws's 30 s timer to learn the
 * connection is over. The FIN after the close frame tells it at once: MCP's startup waits only 1 s for the close
 * code before calling a refusal a slow relay. The timer destroys a socket whose peer never closes its side.
 *
 * Only for a socket refused before it was served: one closed later (`closeForAuth`) could send messages of that
 * size while it was open, and keeps the ordinary close.
 */
function refuseUnread(ws: WebSocket, socket: Duplex, reason: string): void {
  ws.close(1008, reason)
  ws.pause()
  socket.end()
  setTimeout(() => ws.terminate(), REFUSED_LINGER_MS).unref()
}

/** Why a session is not this socket's to command. One reason, two prose strings — the treatment `#492`
 *  settled for `agent offline` / `Session not found`: telling a caller the session is in use when it is
 *  idle steers it off a device it could have had. Shared so the two never drift. */
function ownershipRefusal(session: Session): string {
  return session.browserSocket ? 'session held by another client' : 'session not joined'
}

function sameBuild(a: InstalledBuild, b: InstalledBuild): boolean {
  return a.buildId === b.buildId && a.filePath === b.filePath
}

/**
 * The owner key a connection speaks for, from the authenticated user and the client id it claimed.
 *
 * **Both halves, and a pure function so both can be tested.** The user id is what keeps a leaked client id
 * useless to anyone else — without it this would be the relay's first ownership claim a caller can forge,
 * where socket identity could not be. It comes from the cookie *or* the PAT: reading only the cookie would
 * have made every agent and every non-browser client `anon:`, which is the population most likely to have
 * its handshake URL end up in a reverse proxy's access log. The mint is what removes the fallback branch: a connection that
 * claims nothing gets an identity of its own, which is per-socket, which is the behaviour ownership had
 * before it moved off the socket.
 *
 * Exported for the test that holds the pairing. Inline in the handler it was unreachable without standing
 * up an authenticated handshake, and a mutation dropping the user id survived the whole suite.
 */
export function ownerKeyFor(
  userId: number | string | undefined,
  claimed: string | null,
): { key: string; user: string; minted: boolean } {
  const user = String(userId ?? 'anon')
  // **Mintedness is a separate field, not a marker inside the key.** A first version prefixed the mint
  // with `minted-` and had `mayShutDown` recover the fact with `includes(':minted-')` — which the client
  // controls, because `claimed` comes straight off the handshake query and is never validated. Connecting
  // as `?client=minted-1` produced `anon:minted-1` and silently disabled the shutdown gate for that
  // holder; `?client=x:minted-y` did it while keeping a real user id, so a *different* user could then
  // power the device off. Encoding a security-relevant fact in a caller-supplied string is the forgery
  // this whole key was introduced to avoid, reintroduced one layer down.
  return { key: `${user}:${claimed || randomUUID()}`, user, minted: !claimed }
}

/** Who drives a session, as Flow Capture judges it: the kind the client declared and the person behind it. */
function captureHolder(session: Session): Holder {
  return { kind: session.holderKind, user: session.ownerUser }
}

/** Every reason this build knows: exhaustive, so a new one is a compile error here rather than an unknown one. */
const INPUT_ERROR_REASONS: Record<InputErrorReason, true> = {
  'not-booted': true, 'channel-unavailable': true, 'channel-starting': true, 'dispatch-failed': true,
  unsupported: true, malformed: true, 'no-gesture': true, 'not-session-owner': true, unconfirmed: true,
  // Nothing was sent (#1126), so it never may have landed: an ack is recorded and Match leaves the input out.
  'device-lacks': true,
  // Nothing was sent either (F8): the field refuses paste, and iOS did not send the chord.
  'field-refused': true,
  // Nothing typed either (#1404): the app's own input rules refused the text.
  'input-rejected': true,
}

/** An input error that says the input may have reached the device: `unconfirmed`, or a present reason this build does
 *  not know, which protocol's rule reads as `unconfirmed`. Present means a non-empty string; absent is a refusal. */
function mayHaveLanded(reason: unknown): boolean {
  if (typeof reason !== 'string' || reason === '') return false
  return reason === 'unconfirmed' || !Object.hasOwn(INPUT_ERROR_REASONS, reason)
}

/** One line per rejecting socket per second, at most. See `RelayServer.logInboundRejection`. */
const REJECT_LOG_INTERVAL_MS = 1_000

/** One line per refused credential per minute. See `RelayServer.logConnectionRejection`. */
const CONNECTION_REJECT_LOG_INTERVAL_MS = 60_000

export const LOGS_FORBIDDEN_MESSAGE = 'Logs are only available on the relay host. Run `tapflow logs` there.'

/**
 * `?lines=` for `/api/v1/logs`: an integer in [1, 500], 100 when absent or not a number. A bare
 * `Number()` let `abc` through as NaN, and `slice(-NaN)` returns the whole buffer; `-5` became
 * `slice(5)`, everything but the oldest five.
 */
export function parseLogLines(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 100
  const n = Number(raw)
  if (!Number.isFinite(n)) return 100
  return Math.min(500, Math.max(1, Math.trunc(n)))
}

/** What the door refused, as one line. The throttling that decides whether to write it is the
 *  caller's, because it is per socket and this function has no state. */
function describeRejection(failure: ParseFailure, suppressed: number): string | null {
  if (failure.reason === 'not-an-object') return null
  const also = suppressed > 0 ? ` (+${suppressed} more from this socket in the last second)` : ''
  if (failure.reason === 'unknown-type') {
    return `[tapflow] inbound frame of unknown type ${failure.type} — dropped${also}`
  }
  const outcome = failure.reason === 'bad-payload' ? 'refused, and the sender told' : 'dropped'
  return `[tapflow] inbound ${failure.type} does not match the contract — ${outcome}${also}:\n${failure.detail}`
}
/** One member of the parse product, by literal. `route` narrows to these; a handler that takes one
 *  gets exactly what the door proved for that type and nothing else. */
type Inbound<T extends ParsedInbound['type']> = Extract<ParsedInbound, { type: T }>

/** A boot as the boot gate holds it: the frame it will forward and the socket that asked, which any answer goes to. */
type HeldBoot = { ws: WebSocket; msg: Inbound<'device:boot'>; cost: 'cold' | 'warm'; booterClass: BooterClass }

/** The five inputs an ack answers, and the six it does not. Written as unions of `Inbound<…>` rather
 *  than as `& { requestId: string }` intersections: the correlator is now declared on the members
 *  themselves, so an intersection would re-state a fact the union already carries — and would keep
 *  compiling if one of them lost the field. */
type Acked = Inbound<'input:touch:end' | 'input:pinch:end' | 'input:key' | 'input:button' | 'input:type'>
type Unacked = Inbound<
  'input:touch:start' | 'input:touch:move' | 'input:touch:cancel' | 'input:pinch:start' | 'input:pinch:move'
  | 'input:rotate' | 'input:posture' | 'input:keyboard:toggle'
>

/** Just past `mcp-server`'s 30s shutdown deadline, so an entry outlives every caller still waiting on it. */
const SHUTDOWN_REQUESTER_TTL_MS = 35_000
/**
 * How long a tracked boot lives without an answer. The same horizon as both clients'
 * `BOOT_DEADLINE_MS`: past it the caller has already timed out, so the entry is pure
 * bookkeeping. Expiry forgets silently — it sends no failure, because the client timeout
 * owns that case. This bounds the map, not the boot: it changes nothing about how long a
 * boot may take, which is #588's question, not this one's.
 */
const PENDING_BOOT_TTL_MS = 180_000
/** The requests a rebind strands and the relay answers (#885, #1139): each with the reply its waiter reads. */
type PendingErrorType = 'device:boot-error' | 'device:keyboard-set-error' | 'device:run-reset-error'
/** Said when a session ends with a shutdown unanswered — which is not the same as the shutdown failing. */
const SHUTDOWN_OUTCOME_LOST =
  'The session ended before its agent confirmed the shutdown, so whether the device shut down is unknown.'
const shutdownRequesterKey = (sessionId: string, requestId: string): string => `${sessionId}\n${requestId}`

export class RelayServer {
  private httpServer: http.Server | https.Server
  /**
   * **The port tunnel clients are pointed at, and the only thing that tells their traffic apart.**
   * rathole's client and `tailscale serve` run on this machine and connect from loopback on behalf of
   * someone on the internet or the tailnet; rathole forwards raw TCP, so no header marks it either. On
   * the main port such a socket is indistinguishable from `tapflow start`'s own agent, which is
   * unauthenticated by design — so every tunnel visitor was too. Everything accepted here is remote
   * (`resolveClientAddress`'s `viaTunnel`), whatever its address.
   *
   * Loopback-only, because only a tunnel client on this machine has any business here; a remote client
   * belongs on the main port, where it is classified by address as before. Same handler, same
   * `WebSocketServer`, same TLS material — rathole carried a TLS relay's own handshake through before
   * this existed, and still does.
   */
  private tunnelServer: http.Server | https.Server | null = null
  private wss: WebSocketServer
  private sessions: SessionManager
  private publicDir: string
  private uploadsDir: string
  private router: Router
  private resourceBuffers = new Map<string, { cpu: number[]; mem: number[] }>()
  private logBuffer: string[] = []
  private recordingsDir: string = ''
  private runScreenshotsDir: string = ''
  private runVideosDir: string = ''
  private purgeRecordingsTimer: ReturnType<typeof setInterval> | null = null
  private purgeOldResourcesTimer: ReturnType<typeof setInterval> | null = null
  private purgeBuildsTimer: ReturnType<typeof setInterval> | null = null
  private flushResourcesTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  /** When the last heartbeat sweep ran, by the same clock `isAlive` judges with. */
  private lastSweepAt = 0
  /** Names agents give at registration, kept apart from the session map so an agent with no sessions
   *  can still be named when its socket goes. */
  private agentNames = new WeakMap<WebSocket, string>()
  /** What each agent socket said about itself when it registered. `agent:devices` carries only devices, and an agent
   *  that registered with none has no session to read its identity off — yet its first device needs one (#1085). A
   *  socket missing here never registered, so its `agent:devices` is not taken: a stream socket cannot add devices. */
  private agentIdentities = new WeakMap<WebSocket, AgentIdentity>()
  /** The socket that registered last for each agent identity and platform. A re-register evicts the sockets it finds
   *  through their sessions, so one that registered with no devices is not found and lingers until the heartbeat; its
   *  `agent:devices` would make a second session for a device the new socket already has. Only the latest is taken. */
  private latestAgentSocket = new Map<string, WebSocket>()
  private releaseStallWatch: (() => void) | null = null
  /** Agent sockets whose close was already explained — ended by a sweep, or replaced by the same agent
   *  registering again — so the close handler does not log them as a fresh drop. */
  private explainedCloses = new WeakMap<WebSocket, 'terminated' | 'replaced'>()
  /**
   * When each socket last answered a ping. WeakMap → no manual cleanup on close (GC handles it).
   *
   * **A timestamp, not the swept boolean it replaced.** That flag was set `false` for *every* socket at the
   * start of each sweep and back to `true` only when the pong returned, so a perfectly healthy socket read
   * as dead for the whole round trip — a normal state on a 30s cycle rather than an edge case. And the
   * window is longest for exactly the socket that matters: video goes out on `browserSocket`, and the ping
   * is written behind whatever is already queued there, so an external viewer's pong can take a second or
   * two.
   *
   * That was invisible while the flag only decided termination, because a sweep that finds `false` has by
   * definition already waited a full interval. Reading it to answer *"is this holder alive right now"* is
   * what exposes it: occupancy would hand a live tester's session away, and `busy` would flash a device as
   * free every 30 seconds — the dashboard polls every 5s and `disabled={isBusy}`, so the UI would open the
   * button rather than a race being needed.
   */
  private lastPongAt = new WeakMap<WebSocket, number>()
  /**
   * Who each socket speaks for — `<userId>:<clientId>`, the key a session's ownership is compared against.
   *
   * **Two parts, and both are load-bearing.** The client id is supplied by the caller (`?client=`), so on
   * its own it is the relay's first *forgeable* ownership claim: today's ownership is socket identity,
   * which nothing can spoof. Binding it to the authenticated user — which `getAuth` already resolves at
   * the handshake — keeps a leaked id useless to anyone else's account.
   *
   * **A connection that supplies no client id is given one**, rather than falling back to socket identity.
   * There is deliberately no fallback branch: one model, and a client that does not identify itself gets an
   * identity that happens to be per-socket, which is exactly today's behaviour.
   */
  private ownerKey = new WeakMap<WebSocket, { key: string; user: string; minted: boolean }>()
  private dropHandlers = new Map<string, () => void>()
  // Per-session throttled drop-warn for audio (kept separate so audio drops don't mask video drops in logs).
  private audioDropHandlers = new Map<string, () => void>()
  /** The holder request that owns each current app log stream, plus its drop warning budget. */
  private readonly appLogLaunches = new Map<string, { requestId: string; holder: WebSocket; onDrop: () => void }>()
  /** Each session's app log watch, for an agent naming `app-log-watch`: which app, under which id. Forwarded output
   *  naming another id is dropped. */
  private readonly appLogWatches = new Map<string, { watchId: string; bundleId: string; onDrop: () => void }>()
  // Per-session keyframe-aware sender: drops to the next keyframe under backpressure (no H.264 P-frame tearing).
  private droppers = new Map<string, KeyframeAwareSender>()
  // Per-session throttled "request an IDR from the agent" callbacks (drop recovery).
  private idrRequesters = new Map<string, () => void>()
  /**
   * **One keyframe-aware sender per watcher, never the session's.** The sender's `dropping` state lives in
   * its closure, so sharing the holder's would let a slow watcher put the holder into drop-to-keyframe
   * too — every P-frame to the holder discarded until the next IDR because someone else's link is slow.
   * Keyed by socket, then session, because one socket can watch several sessions.
   */
  private watcherDroppers = new Map<WebSocket, Map<string, KeyframeAwareSender>>()
  /**
   * Whether this connection may watch: a cookie, or a remote PAT with `view` — decided once at the
   * handshake, from the credential. **Not** an unauthenticated loopback socket: a page in any browser on
   * the relay's Mac reaches loopback without a credential, and watching shows a device's screen.
   */
  private mayWatch = new WeakMap<WebSocket, boolean>()
  /** Unlike `idrRequesters` these hold a timer, which is why the value is not a bare closure — see
   *  `forgetSessionState`. */
  private networkStateRequesters = new Map<string, TrailingRequester>()
  private wsRoles = new Map<WebSocket, 'agent' | 'browser' | 'stream'>()
  /** Per-socket throttle state for `logInboundRejection`. A `WeakMap` so a closed socket's entry goes
   *  with the socket — there is no cleanup to forget, unlike the maps keyed by session id nearby. */
  private readonly rejectionLog = new WeakMap<WebSocket, { at: number; suppressed: number }>()
  /**
   * The credential each remote socket was accepted with, re-checked by `revalidateSockets` on every
   * heartbeat and after every write that can take access away (`onAuthChanged`). Local sockets have
   * no entry and are never re-checked: they needed no credential.
   */
  private readonly principals = new WeakMap<WebSocket, SocketPrincipal>()
  /** For a `first-message` socket: what its first frame may make of it. Absent means anything (local). */
  private readonly firstMessageGrants = new WeakMap<WebSocket, { mayBrowse: boolean; mayRegisterAgent: boolean }>()
  /**
   * Sockets the relay closed because their credential stopped being valid. Their frames are dropped
   * from the moment of the close rather than from the peer's close reply, and an agent socket among
   * them skips the reconnect grace: the agent will be refused when it comes back, so holding its
   * sessions for 15 s would only postpone the same end.
   */
  private readonly revokedSockets = new WeakSet<WebSocket>()
  /** Per-credential throttle for `logConnectionRejection`: agents retry forever on a refusal. */
  private readonly connectionRejectLog = new Map<string, { at: number; suppressed: number }>()
  // Agent sockets whose sessions are being held open, and the timer that gives up on each.
  // Keyed by the dead socket, never by session id: a rebind moves sessions off that socket, so an
  // expiry that fires late has nothing left to evict. That is the invariant — releasing the hold
  // on the way back is hygiene on top of it, not a second thing holding the property up. The late
  // expiry is not a complete no-op either: it still drops the socket's resource entry.
  private agentHolds = new Map<WebSocket, ReturnType<typeof setTimeout>>()
  // Set by `stop()`. Its own `terminate()` loop fires a close for every socket, and a hold armed
  // from there would outlive the server it belongs to — the exact hazard the clearing above it is
  // for, arriving a few lines later.
  private stopping = false
  // True when the connection's remote IP is public (not loopback / private LAN) — the agent uses
  // this to downscale harder for bandwidth on external viewers.
  private wsExternal = new Map<WebSocket, boolean>()
  private readonly backpressureBytes: number
  private readonly screenshotTimeoutMs: number
  private readonly agentGraceMs: number
  /** How long a tracked boot lives without an answer. An option so tests can shrink the
   *  180s horizon; production always takes the default. */
  private readonly pendingBootTtlMs: number
  /** One cold boot at a time per Mac (`admission/HostBootGate.ts`). */
  private readonly bootGate: HostBootGate<HeldBoot>
  /** `TAPFLOW_MAX_AUTOMATED_DEVICES`, when it is usable; otherwise each Mac's cap comes from its memory. */
  private readonly automatedCapOverride: number | null
  private readonly evictionGraceMs: number
  private bootGateTimer: ReturnType<typeof setTimeout> | null = null
  private readonly corsAllowed: Set<string>
  // One-shot warning when XFF arrives on a loopback socket but TAPFLOW_TRUSTED_PROXIES is unset.
  private warnedProxyMisconfig = false
  private warnedTrustedProxyWithoutXff = false
  /** Agent identities already warned about a missing `build-download`. See `warnLegacyInstaller`. */
  private readonly warnedLegacyInstaller = new Set<string>()
  /** `<bundle id>:<what was left out>` already warned about. Bounded by the config's keys, two reasons each. */
  private readonly warnedDroppedDefaults = new Set<string>()
  private readonly buildTickets = new BuildTicketStore()
  /** Flow Capture (#1125): each person's setting, and the steps kept for them in memory. */
  private readonly flowCapturePref = new FlowCapturePreference()
  private readonly captures = new CaptureStore({
    isEnabled: (user) => this.flowCapturePref.isEnabled(user),
    chromeOf: (sessionId) => this.sessions.get(sessionId)?.chromeData,
    offlineOf: (sessionId) => this.sessions.get(sessionId)?.networkOffline,
    readField: (sessionId) => this.readField(sessionId),
    readKeyboard: (sessionId) => this.readKeyboard(sessionId),
  })
  /** Flow Capture's reads of a focused field (#1135), by request id. Answered only by the session's own agent. */
  private pendingFieldReads = new Map<string, { agentSocket: WebSocket; resolve: (read: FieldRead) => void }>()
  private pendingKeyboardReads = new Map<string, { agentSocket: WebSocket; resolve: (keyboard: KeyboardState) => void }>()
  private pendingScreenshots = new Map<string, {
    sessionId: string
    resolve: (buf: Buffer, format: 'png' | 'jpeg') => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private readonly uiTreeTimeoutMs: number
  private pendingUITrees = new Map<string, {
    sessionId: string
    resolve: (tree: { elements: UIElement[]; interfaceTurn?: 0 | 90 | 180 | 270; aspect?: number }) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  /** `ui:reach:request`s waiting on their agent (#1125): answered only from the socket they were sent to. */
  private pendingReaches = new Map<string, {
    sessionId: string
    agentSocket: WebSocket
    resolve: (results: ReachResult[]) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  /**
   * Who asked for each correlated `device:shutdown` still waiting on its agent (#567). The agent's answer
   * goes to the session's `browserSocket`, and a caller that never joined — an MCP client shutting down a
   * session nobody holds, which `mayShutDown` permits — has no socket there, so it waited out its 30s for a
   * shutdown that had happened. Keyed by session **and** id, because the id is chosen by the client and
   * would alone let one session's answer reach another session's caller.
   *
   * **Settled when the session is removed, never when the agent socket drops — the opposite of a boot.**
   * Both agents reconnect without restarting, and a shutdown that finishes after the reconnect is answered
   * on the new socket, so an agent going away or being rebound is not evidence that the answer is lost.
   * For a boot it is (#885): the binding a boot creates is exactly what a rebind loses. Folding the two
   * into one rule would tell a caller its shutdown failed for a device that then powered off.
   */
  private readonly shutdownRequesters = new Map<string, {
    sessionId: string
    requestId: string
    ws: WebSocket
    timer: ReturnType<typeof setTimeout>
  }>()

  /**
   * In-flight `device:boot` requests, keyed by session and correlator (#885).
   *
   * The relay is the only layer that knows which agent socket each boot was actually dispatched
   * to, so it owns settling the ones a rebind strands. The client cannot tell "issued before the
   * rebound" from "delivered to the old agent", which is why the previous client-side settle on
   * `session:rebound` answered boots the new agent was already handling. Entries record the
   * concrete agent socket from the `device:boot` dispatch, so a rebind invalidates only the boots
   * tied to the replaced socket and leaves a boot dispatched to the new socket alone.
   *
   * Cleared when a correlated `device:ready` or `device:boot-error` arrives, when the boot is
   * invalidated at rebind, when its session is forgotten or evicted — and by its own expiry
   * (`PENDING_BOOT_TTL_MS`) when none of those happen first, so a live agent that never answers
   * cannot pin the entry past every caller that could have waited on it. An absent `requestId`
   * answers no request (protocol/AGENTS.md 「Lifecycle correlation」), so id-less replies clear
   * nothing. A leftover entry is harmless: its id names no waiter, so both clients and the
   * dashboard drop the synthetic error it would produce.
   */
  private readonly pendingBoots = new Map<string, {
    sessionId: string
    requestId: string
    agentSocket: WebSocket
    timer: ReturnType<typeof setTimeout>
    /** What answers it at a rebind. Not only boots (#1139): a replay's `device:keyboard-set` and `device:run-reset`
     *  are stranded the same way, and the run reset's waiter is minutes long. */
    errorType: PendingErrorType
  }>()

  /**
   * Every `app:install` dispatched to an agent that has not yet reached a terminal reply, keyed by
   * `sessionId + NUL + requestId`. Kept separately from `session.pendingInstall` because a newer install
   * supersedes `pendingInstall` while the previous install is still running on the agent. Released on
   * dispatch failure, terminal reply and session removal. An agent that drops keeps its entries while its sessions are
   * held, and a rebind moves them to the new socket: the agent may still finish the install and reply there.
   */
  private readonly installsInFlight = new Map<string, {
    sessionId: string
    agentSocket: WebSocket
    requester: WebSocket
    requestId: string
    buildId: number
    /** Set by force delete after answering the requester so a late terminal reply is dropped. */
    deleted?: true
    /** What a success records as installed when an agent drop took the session's `pendingInstall` for this install.
     *  Cleared by anything that would have dropped that record since: another install, a shutdown, a reset, a cold ready. */
    landsAs?: InstalledBuild
  }>()

  constructor(private readonly options: { port: number; listenHost?: string; publicDir?: string; uploadsDir?: string; idleTimeoutMs?: number; wsBackpressureBytes?: number; screenshotTimeoutMs?: number; uiTreeTimeoutMs?: number; trustedProxies?: string[]; corsOrigins?: string[]; tls?: { cert: string; key: string }; agentGraceMs?: number; pendingBootTtlMs?: number; bootGate?: Partial<GateTiming>; evictionGraceMs?: number; tunnel?: TunnelRuntime; tunnelPort?: number; launchDefaults?: LaunchDefaults }) {
    // 0 on both sides is two ephemeral ports, which is what the tests ask for.
    if (options.tunnelPort !== undefined && options.tunnelPort !== 0 && options.tunnelPort === options.port) {
      throw new Error(`The tunnel port (${options.tunnelPort}) must differ from the relay port. Set TAPFLOW_TUNNEL_PORT to another port.`)
    }
    this.backpressureBytes = options.wsBackpressureBytes ?? DEFAULT_BACKPRESSURE_BYTES
    this.screenshotTimeoutMs = options.screenshotTimeoutMs ?? 10_000
    // Longer than the screenshot default: the Android agent's device-side dump
    // itself may take up to 10s before it errors out.
    this.uiTreeTimeoutMs = options.uiTreeTimeoutMs ?? 15_000
    this.corsAllowed = new Set(options.corsOrigins ?? [])
    // Constructor option first, then env. The tests that need a different window here run in the
    // same process as the default, so they pass the option rather than changing the env.
    // Validated, not just parsed, and blank treated as unset rather than as a number. Three ways
    // this silently switches the feature off if read naively: `parseInt('15s')` is 15 — and the
    // documented default reads "15000 (15 s)", so that is the typo the docs invite; a non-numeric
    // value is NaN, which `setTimeout` rounds to ~1ms; and `Number('')` is 0, not NaN, so an empty
    // `.env` line would pass a `>= 0` check and give a zero-length window.
    const graceRaw = process.env['TAPFLOW_AGENT_GRACE_MS']?.trim()
    const graceEnv = graceRaw ? Number(graceRaw) : NaN
    const graceUsable = Number.isFinite(graceEnv) && graceEnv >= 0
    this.agentGraceMs = options.agentGraceMs ?? (graceUsable ? graceEnv : DEFAULT_AGENT_GRACE_MS)
    this.pendingBootTtlMs = options.pendingBootTtlMs ?? PENDING_BOOT_TTL_MS
    this.evictionGraceMs = options.evictionGraceMs ?? EVICTION_GRACE_MS
    this.bootGate = new HostBootGate<HeldBoot>(() => Date.now(), { ...GATE_DEFAULTS, ...options.bootGate })
    // Say so rather than only documenting it. Both times this parsing was wrong the symptom was
    // the same — the hold switched off and nothing mentioned it — and somebody who types `15s` is
    // reading their terminal, not the configuration table.
    if (options.agentGraceMs === undefined && graceRaw && !graceUsable) {
      logger.warn(`TAPFLOW_AGENT_GRACE_MS="${graceRaw}" is not a usable number of milliseconds — using ${DEFAULT_AGENT_GRACE_MS}`)
    }
    // Same reason: a cap someone set and mistyped would quietly become the automatic one, which may allow more.
    const capRaw = process.env['TAPFLOW_MAX_AUTOMATED_DEVICES']?.trim()
    const capEnv = capRaw ? Number(capRaw) : NaN
    this.automatedCapOverride = Number.isInteger(capEnv) && capEnv > 0 ? capEnv : null
    if (capRaw && this.automatedCapOverride === null) {
      logger.warn(`TAPFLOW_MAX_AUTOMATED_DEVICES="${capRaw}" is not a positive whole number — using half each Mac's memory in GB`)
    }
    this.sessions = new SessionManager({
      idleTimeoutMs: options.idleTimeoutMs,
      // Before the sockets are forgotten, so each one is told why its picture stopped.
      onWatchersEvicted: (sessionId, sockets, reason) => {
        for (const w of sockets) {
          this.forgetWatcherDropper(w, sessionId)
          this.sendTo(w, { type: 'watch:ended', sessionId, reason })
        }
      },
    })
    this.publicDir = options.publicDir ?? path.join(import.meta.dirname, '../public')
    this.uploadsDir = options.uploadsDir ?? path.join(import.meta.dirname, '../uploads')
    this.router = new Router()
    this.registerRoutes()
    // WebCodecs는 secure context(HTTPS)에서만 동작 — tls가 주어지면 https로 종단하고 WSS가 자동 승계한다.
    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => this.handleRequest(req, res)
    this.httpServer = options.tls
      ? https.createServer({ cert: options.tls.cert, key: options.tls.key }, handler)
      : http.createServer(handler)
    // Disable Nagle on every accepted socket (browsers + agents): small writes (touch, frame tails)
    // must not be held waiting for an ACK. Negligible on localhost, but ~40ms stalls on LAN.
    this.httpServer.on('connection', (socket) => socket.setNoDelay(true))
    this.wss = new WebSocketServer({ server: this.httpServer })
    this.wss.on('connection', (ws, request) => this.handleConnection(ws, request))
    this.wss.on('error', () => { /* propagated from httpServer */ })

    if (options.tunnelPort !== undefined) {
      // Marked before anything reads it: the router hands this same request object to `handleInit`, and
      // `handleUpgrade` passes it on to the `connection` event.
      const tunnelHandler = (req: http.IncomingMessage, res: http.ServerResponse) => {
        markTunnelIngress(req)
        return handler(req, res)
      }
      const tunnelServer = options.tls
        ? https.createServer({ cert: options.tls.cert, key: options.tls.key }, tunnelHandler)
        : http.createServer(tunnelHandler)
      tunnelServer.on('connection', (socket) => socket.setNoDelay(true))
      // `handleUpgrade` adds the socket to `wss.clients`, so the heartbeat and `stop()` cover it.
      tunnelServer.on('upgrade', (req: http.IncomingMessage, socket, head: Buffer) => {
        markTunnelIngress(req)
        this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req))
      })
      this.tunnelServer = tunnelServer
    }
  }

  private registerRoutes(): void {
    const u = this.uploadsDir

    // auth
    this.router.get('/api/v1/auth/status', (req, res) => handleAuthStatus(req, res, this.options.trustedProxies ?? []))
    this.router.post('/api/v1/auth/init', (req, res) => handleInit(req, res, this.options.trustedProxies ?? []))
    this.router.get('/api/v1/auth/me', handleMe)
    this.router.post('/api/v1/auth/login', (req, res) => handleLogin(req, res, this.options.trustedProxies ?? []))
    this.router.post('/api/v1/auth/logout', handleLogout)
    this.router.post('/api/v1/auth/change-password', (req, res) => handleChangePassword(req, res, this.onAuthChanged))
    this.router.get('/api/v1/auth/reset-password/verify', handleVerifyReset)
    this.router.post('/api/v1/auth/reset-password', (req, res) => handleDoReset(req, res, this.onAuthChanged))

    // invitations
    this.router.get('/api/v1/invitations/verify', handleVerify)
    this.router.post('/api/v1/invitations/accept', (req, res) => handleAccept(req, res, u))

    // apps
    this.router.get('/api/v1/apps', handleListApps)
    this.router.post('/api/v1/apps', handleCreateApp)
    this.router.patch('/api/v1/apps/:id', handleUpdateApp)
    this.router.post('/api/v1/apps/:id/merge', handleMergeApp)
    this.router.post('/api/v1/apps/:id/split', handleSplitApp)
    this.router.put('/api/v1/device-prefs', handlePutDevicePrefs)
    this.router.put('/api/v1/device-favourites', handleDeviceFavourite)
    this.router.delete('/api/v1/device-favourites', handleDeviceFavourite)
    this.router.delete('/api/v1/apps/:id', (req, res, params) => handleDeleteApp(req, res, params, this.buildFileDirs()))

    // builds
    this.router.get('/api/v1/builds', handleListBuilds)
    this.router.get('/api/v1/builds/:id', handleGetBuild)
    this.router.patch('/api/v1/builds/:id', handleUpdateBuild)
    this.router.delete('/api/v1/builds/:id', (req, res, params) => handleDeleteBuild(req, res, params, {
      dirs: this.buildFileDirs(),
      runHolders: this.runHolders,
      usageContext: () => ({
        sessions: this.sessions.all(),
        watchersOf: (sessionId) => this.sessions.watchersOf(sessionId),
        hasInFlightInstall: (buildId) => this.hasInFlightInstall(buildId),
      }),
      onDeleted: (buildId, info) => {
        this.cancelInstallsForDeletedBuild(buildId)
        forgetStartedFlowsOfStoppedRuns()
        const codes = info.blockers.map((b) => b.reason).join(',') || 'none'
        logger.info(`build deleted: buildId=${buildId} actorId=${info.actorId} force=${info.force} blockers=${codes}`)
      },
    }))
    this.router.post('/api/v1/builds/:id/schedule-deletion', handleScheduleBuildDeletion)
    this.router.delete('/api/v1/builds/:id/schedule-deletion', handleCancelBuildDeletion)
    this.router.post('/api/v1/builds', (req, res) => handleUploadBuild(req, res, u))
    // **Deliberately not under `/api/v1/builds/`.** `:id` compiles to `([^/]+)` and the router
    // returns on the first registered match, so `/api/v1/builds/download` is captured by
    // `/api/v1/builds/:id` as `id="download"` — `requireBuildAuth` then answers 401 to a ticketed
    // agent carrying no PAT. Registration order could avoid it, which is exactly the objection:
    // that makes the order load-bearing with nothing to say so.
    this.router.get('/api/v1/build-download', (req, res) => this.handleBuildDownload(req, res))

    // webhooks (outbound build-status notifications)
    this.router.get('/api/v1/webhooks', handleListWebhooks)
    this.router.post('/api/v1/webhooks', handleCreateWebhook)
    this.router.patch('/api/v1/webhooks/:id', handleUpdateWebhook)
    this.router.delete('/api/v1/webhooks/:id', handleDeleteWebhook)

    // comments
    this.router.get('/api/v1/comments', handleListComments)
    this.router.post('/api/v1/comments', (req, res) => handleCreateComment(req, res, u))
    this.router.delete('/api/v1/comments/:id', (req, res, params) => handleDeleteComment(req, res, params, u))

    // team
    this.router.get('/api/v1/team/members', handleListMembers)
    this.router.post('/api/v1/team/invite', (req, res) => handleInvite(req, res, this.options.tunnel))
    this.router.patch('/api/v1/team/members/:id', (req, res, params) => handleUpdateMember(req, res, params, this.onAuthChanged))
    this.router.delete('/api/v1/team/members/:id', (req, res, params) => handleDeleteMember(req, res, params, (change) => {
      this.onAuthChanged(change)
      // A removed member's typing goes with them, not when their device's countdown runs out.
      if (change) { this.captures.sealUser(String(change.userId)); this.flowCapturePref.forget(String(change.userId)) }
    }))
    this.router.post('/api/v1/team/members/:id/send-reset', (req, res, params) => handleSendMemberReset(req, res, params, this.options.tunnel))

    // tokens
    this.router.get('/api/v1/tokens', handleListTokens)
    this.router.post('/api/v1/tokens', handleCreateToken)
    this.router.delete('/api/v1/tokens/:id', (req, res, params) => handleRevokeToken(req, res, params, this.onAuthChanged))

    // settings
    this.router.get('/api/v1/settings', (req, res) => handleGetSettings(req, res, this.runVideosDir))
    this.router.patch('/api/v1/settings', (req, res) => handleUpdateSettings(req, res, u))
    this.router.patch('/api/v1/profile', (req, res) => handleUpdateProfile(req, res, u))
    this.router.patch('/api/v1/me/preferences', (req, res) => handleUpdatePreferences(req, res, this.captures, this.flowCapturePref))
    this.router.post('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleTakeSnapshot(req, res, params, this.captures))
    this.router.get('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleGetSnapshot(req, res, params, this.captures))
    this.router.delete('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleDropSnapshot(req, res, params, this.captures))
    this.router.put('/api/v1/sessions/:sessionId/capture/thumbnails/:requestId', (req, res, params) => handlePutThumbnail(req, res, params, this.captures))
    this.router.get('/api/v1/sessions/:sessionId/capture/snapshot/thumbnails/:requestId', (req, res, params) => handleGetThumbnail(req, res, params, this.captures))
    this.router.put('/api/v1/sessions/:sessionId/capture/pause', (req, res, params) => handlePause(req, res, params, this.captures))
    this.router.delete('/api/v1/sessions/:sessionId/capture/pause', (req, res, params) => handlePause(req, res, params, this.captures))

    // recordings
    this.recordingsDir = path.join(u, '../recordings')
    this.router.post('/api/v1/recordings/upload', (req, res) => handleUploadRecording(req, res, this.recordingsDir))
    this.router.get('/api/v1/recordings', (req, res) => handleListRecordings(req, res))
    this.router.get('/api/v1/recordings/:filename', (req, res) => handleDownloadRecording(req, res, this.recordingsDir))

    // flow run records — written by `tapflow flow run`, read by the runs page
    this.runScreenshotsDir = runScreenshotsDirFor(u)
    this.router.post('/api/v1/runs', handleCreateRun)
    this.router.get('/api/v1/runs', (req, res) => handleListRuns(req, res, this.runHolders))
    this.router.get('/api/v1/runs/:id', (req, res, params) => handleGetRun(req, res, params, this.runHolders, videoSummaries))
    this.router.post('/api/v1/runs/:id/device', handleReportDevice)
    this.router.post('/api/v1/runs/:id/finish', handleFinishRun)
    this.router.post('/api/v1/runs/:id/flows/:idx', handleReportFlow)
    this.router.post('/api/v1/runs/:id/flows/:idx/start', handleStartFlow)
    this.router.post('/api/v1/runs/:id/flows/:idx/screenshot', (req, res, params) => handleUploadFlowScreenshot(req, res, params, this.runScreenshotsDir))
    this.router.get('/api/v1/runs/:id/flows/:idx/screenshot', (req, res, params) => handleGetFlowScreenshot(req, res, params, this.runScreenshotsDir))
    // a flow's video (A4) — uploaded by the runner while the flow runs, kept by the retention policy
    this.runVideosDir = runVideosDirFor(u)
    this.router.post('/api/v1/runs/:id/flows/:idx/video/open', (req, res, params) => handleOpenVideo(req, res, params, this.runVideosDir))
    this.router.post('/api/v1/runs/:id/flows/:idx/video/chunks/:seq', (req, res, params) => handleVideoChunk(req, res, params, this.runVideosDir, this.runHolders))
    this.router.post('/api/v1/runs/:id/flows/:idx/video/end', handleEndVideo)
    this.router.get('/api/v1/runs/:id/flows/:idx/video/index', (req, res, params) => handleVideoIndex(req, res, params, this.runHolders))
    this.router.get('/api/v1/runs/:id/flows/:idx/video', (req, res, params) => handleVideoData(req, res, params, this.runHolders, this.runVideosDir))

    // logs — the relay host only. The buffer holds the addresses of refused connections, nothing
    // remote reads it (`tapflow logs` is its only consumer), and every line is also in the relay's own
    // output. Same locality rule and proxy list as `auth/init` and the WebSocket handshake, so the tunnel
    // listener is remote here too.
    this.router.get('/api/v1/logs', (req, res) => {
      if (!resolveRequestClient(req, this.options.trustedProxies ?? []).isLocal || !isLoopbackAddressed(req.headers)) {
        return json(res, 403, { error: LOGS_FORBIDDEN_MESSAGE })
      }
      const url = new URL(req.url ?? '/', `http://localhost`)
      const lines = parseLogLines(url.searchParams.get('lines'))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(this.logBuffer.slice(-lines)))
    })

    // What the dashboard needs to build an address for someone else (#271, #788): a link base for a
    // teammate's browser and an agent address, reported separately because they come from different
    // settings (see lib/publicUrl.ts). Config comes from the singleton, as in the team handlers; whether a
    // tunnel actually came up is known only to the entry point that started it, hence the `tunnel` option.
    this.router.get('/api/v1/relay/host', (req, res) => {
      if (!requireAuth(req, res)) return
      const addr = this.httpServer.address()
      const port = typeof addr === 'object' && addr !== null ? addr.port : this.options.port
      const inContainer = runningInContainer()
      const warning = containerWithoutPublicUrlWarning(config, inContainer, this.options.tunnel)
      const agentWarning = containerWithoutAgentUrlWarning(config, inContainer)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        lanHost: inContainer ? null : pickLanAddress(os.networkInterfaces()),
        port,
        publicBaseUrl: forTeammates(resolvePublicBaseUrl(config, this.options.tunnel)),
        agentRelayUrl: forTeammates(resolveAgentRelayUrl(config)),
        ...(warning !== null ? { publicUrlWarning: 'container-without-public-url' } : {}),
        ...(agentWarning !== null ? { agentUrlWarning: 'container-without-relay-url' } : {}),
      }))
    })

    // agent resources
    this.router.get('/api/v1/agents', handleListAgents)
    this.router.get('/api/v1/agents/:name/resources', handleGetAgentResources)

    // screenshot
    this.router.get('/api/v1/sessions/:sessionId/screenshot',
      (req, res, params) => this.handleGetScreenshot(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/ui-tree',
      (req, res, params) => this.handleGetUITree(req, res, params))
    this.router.post('/api/v1/sessions/:sessionId/reach',
      (req, res, params) => this.handleReach(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/field',
      (req, res, params) => this.handleGetField(req, res, params))
  }

  pushLog(msg: string): void {
    const line = `[${new Date().toISOString()}] ${msg}`
    this.logBuffer.push(line)
    if (this.logBuffer.length > 500) this.logBuffer.shift()
    logger.info(msg)
  }

  start(): Promise<void> {
    // Creates this install's JWT secret if it has none. Here rather than at import, so commands
    // that never run a relay stop leaving one behind — and a write failure is still a boot failure.
    getJwtSecret()
    this.warnOrphanedAgentTokens()
    this.warnDuplicateEmails()
    this.warnUnmatchedLaunchDefaults()
    purgeExpiredRecordings(this.recordingsDir)
    // periodic: relay-purge
    this.purgeRecordingsTimer = setInterval(() => purgeExpiredRecordings(this.recordingsDir), 24 * 60 * 60 * 1000)
    this.purgeRecordingsTimer.unref()

    const purgeOldResources = () => {
      getDb().prepare(`DELETE FROM agent_resources WHERE recorded_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')`).run()
    }
    purgeOldResources()
    // periodic: relay-purge
    this.purgeOldResourcesTimer = setInterval(purgeOldResources, 24 * 60 * 60 * 1000)
    this.purgeOldResourcesTimer.unref()

    // Runs ride the builds' daily tick rather than a timer of their own: a build's runs go with it, and the
    // runs left over (no build) expire on the same clock.
    const purgeBuildsAndRuns = () => {
      purgeExpiredBuilds(this.buildFileDirs())
      purgeExpiredRuns(this.runScreenshotsDir, this.runVideosDir, this.runHolders)
      purgeRunVideos(this.runVideosDir, this.runHolders)
    }
    // Before the first purge or write: no write in flight survived the last process.
    releaseStaleVideoReservations()
    // Here and never on the daily tick: a comment's file is written before its row (see the function).
    sweepOrphanCommentAttachments(this.uploadsDir)
    purgeBuildsAndRuns()
    // periodic: relay-purge
    this.purgeBuildsTimer = setInterval(purgeBuildsAndRuns, 24 * 60 * 60 * 1000)
    this.purgeBuildsTimer.unref()

    // periodic: relay-flush-resources
    this.flushResourcesTimer = setInterval(() => this.flushResourceBuffers(), 60_000)
    this.flushResourcesTimer.unref()

    this.lastSweepAt = Date.now()
    // periodic: relay-heartbeat
    this.heartbeatTimer = setInterval(() => { this.noteLateSweep(); this.runHeartbeat() }, HEARTBEAT_MS)
    this.heartbeatTimer.unref()
    this.releaseStallWatch ??= acquireLoopStallWatch()
    // The rule a proxy has to follow, said once to whoever set the list: the case it covers (a proxy that
    // sends no forwarding header at all) is one no request-time check can see.
    const trustedProxies = this.options.trustedProxies ?? []
    if (trustedProxies.length > 0) {
      logger.info(
        `Trusted proxies: ${trustedProxies.join(', ')}. A request from one of these without ` +
        'X-Forwarded-For is treated as coming from that address itself, so the proxy must send X-Forwarded-For.'
      )
    }

    return new Promise<void>((resolve, reject) => {
      this.httpServer.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          reject(new Error(`Port ${this.options.port} is already in use. Stop the existing process and try again.`))
        } else {
          reject(err)
        }
      })
      // Bind dual-stack (IPv4 + IPv6). A bare listen(port) binds IPv6-only on some
      // macOS/node setups, so LAN agents connecting over IPv4 (ws://<ipv4>:port) time out.
      // `listenHost` is for tests: on macOS another process may still bind 127.0.0.1 on a port held
      // dual-stack, and then takes every connection to 127.0.0.1 (a stray 404 from someone else's server).
      // A relay bound to 127.0.0.1 itself makes that second bind fail with EADDRINUSE.
      const { listenHost } = this.options
      this.httpServer.listen(
        listenHost ? { port: this.options.port, host: listenHost } : { port: this.options.port, host: '::', ipv6Only: false },
        () => resolve(),
      )
    }).then(() => this.listenTunnel())
  }

  private listenTunnel(): Promise<void> {
    const tunnelServer = this.tunnelServer
    if (!tunnelServer) return Promise.resolve()
    const port = this.options.tunnelPort ?? 0
    return new Promise<void>((resolve, reject) => {
      tunnelServer.once('error', (err: NodeJS.ErrnoException) => reject(
        err.code === 'EADDRINUSE'
          ? new Error(`Tunnel port ${port} is already in use. Stop the process holding it, or set TAPFLOW_TUNNEL_PORT to a free port.`)
          : err,
      ))
      // 127.0.0.1, not `localhost`: rathole's client dials that address literally, and `tailscale serve
      // <port>` proxies to it.
      tunnelServer.listen({ port, host: '127.0.0.1' }, () => {
        // The main server's later errors reach `wss`, which swallows them; nothing forwards this one's.
        tunnelServer.on('error', (err) => logger.error(`tunnel listener error: ${String(err)}`))
        resolve()
      })
    }).catch(async (err: unknown) => {
      // A relay whose tunnel port failed must not keep serving on the main one: the caller treats this
      // as a failed start and moves on, and the port would stay held by a server nobody stops.
      await this.stop().catch(() => {})
      throw err
    })
  }

  stop(): Promise<void> {
    if (this.purgeRecordingsTimer) { clearInterval(this.purgeRecordingsTimer); this.purgeRecordingsTimer = null }
    if (this.purgeOldResourcesTimer) { clearInterval(this.purgeOldResourcesTimer); this.purgeOldResourcesTimer = null }
    if (this.purgeBuildsTimer) { clearInterval(this.purgeBuildsTimer); this.purgeBuildsTimer = null }
    if (this.flushResourcesTimer) { clearInterval(this.flushResourcesTimer); this.flushResourcesTimer = null }
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null }
    this.releaseStallWatch?.(); this.releaseStallWatch = null
    // `unref()` would not do: the test runner's process outlives the server, so an un-cleared hold
    // still fires — against a server that has already stopped.
    this.stopping = true
    for (const timer of this.agentHolds.values()) clearTimeout(timer)
    this.agentHolds.clear()
    // Same argument one line up. **Not** because the send would land — `sendTo` drops a socket that is
    // not OPEN, which is why `fire` carries no check of its own — but because `unref()` only excuses a
    // timer from keeping the process alive, and the test runner's process outlives the server anyway.
    // An armed edge therefore still runs, holding a closure over the session map of a relay that has
    // already stopped.
    for (const requester of this.networkStateRequesters.values()) requester.dispose()
    this.networkStateRequesters.clear()
    for (const entry of this.shutdownRequesters.values()) clearTimeout(entry.timer)
    this.shutdownRequesters.clear()
    // Same argument as the holds above: an expiry firing after `stop()` would run against a dead
    // server, and an unref'd 180s timer still outlives the test runner's process.
    for (const key of this.pendingBoots.keys()) this.forgetBoot(key)
    this.installsInFlight.clear()
    if (this.bootGateTimer) { clearTimeout(this.bootGateTimer); this.bootGateTimer = null }
    const closeTunnel = new Promise<void>((resolve, reject) => {
      // Not listening means `start()` never reached it, or its listen failed; `close()` would reject.
      if (!this.tunnelServer?.listening) return resolve()
      this.tunnelServer.close((err) => (err ? reject(err) : resolve()))
    })
    const closeMain = new Promise<void>((resolve, reject) => {
      this.wss.clients.forEach((ws) => ws.terminate())
      this.wss.close(() => {
        this.httpServer.close((err) => (err ? reject(err) : resolve()))
      })
    })
    return Promise.all([closeMain, closeTunnel]).then(() => undefined)
  }

  address() {
    return this.httpServer.address()
  }

  /** The tunnel listener's address, or null when this relay was given no `tunnelPort`. */
  tunnelAddress() {
    return this.tunnelServer?.address() ?? null
  }

  // Once per app and reason: an app shared by iOS and Android with an env default would otherwise warn on every
  // Android launch.
  private warnDroppedDefaults(bundleId: string, dropped: 'all' | 'env'): void {
    const key = `${bundleId}:${dropped}`
    if (this.warnedDroppedDefaults.has(key)) return
    this.warnedDroppedDefaults.add(key)
    logger.warn(dropped === 'all'
      ? `${bundleId}: launched without its launch defaults — the device's tapflow agent is too old to pass them`
      : `${bundleId}: launched without its env defaults — the device's tapflow agent cannot set an app's environment (Android, or an older agent)`)
  }

  private warnUnmatchedLaunchDefaults(): void {
    const keys = this.options.launchDefaults?.keys()
    if (!keys) return
    const uploaded = (getDb().prepare('SELECT DISTINCT bundle_id FROM builds WHERE bundle_id IS NOT NULL').all() as { bundle_id: string }[]).map((r) => r.bundle_id)
    for (const warning of unmatchedLaunchKeys(keys, uploaded)) logger.warn(warning)
  }

  /**
   * Migration 014 normalizes stored addresses but leaves alone any two that normalize to the same one —
   * rewriting them would break `UNIQUE(email)` and the migration with it. Each still signs in by its
   * exact address; name them so an Admin can remove the duplicate.
   */
  private warnDuplicateEmails(): void {
    const groups = getDb().prepare(`
      SELECT ${EMAIL_KEY_SQL} AS email, GROUP_CONCAT(id) AS ids FROM users
      GROUP BY ${EMAIL_KEY_SQL} HAVING COUNT(*) > 1
    `).all() as { email: string; ids: string }[]
    for (const g of groups) {
      logger.warn(`Accounts ${g.ids} differ only in letter case or spaces (${g.email}). Each signs in only with its exact address; remove the duplicate in Dashboard → Settings → Team.`)
    }
  }

  /**
   * An install upgrading to a relay that checks an agent token's owner stops connecting agents whose
   * token belongs to a since-demoted Admin. Say how many at boot, with the fix, rather than leaving the
   * operator to read 1008s off each agent.
   */
  private warnOrphanedAgentTokens(): void {
    const row = getDb().prepare(`
      SELECT COUNT(*) AS n FROM personal_access_tokens pat JOIN users u ON u.id = pat.user_id
      WHERE u.role <> 'Admin'
        AND (',' || REPLACE(pat.scope, ' ', '') || ',') LIKE '%,${AGENT_SCOPE},%'
        AND (pat.expires_at IS NULL OR datetime(pat.expires_at) > datetime('now'))
    `).get() as { n: number }
    if (row.n > 0) {
      logger.warn(`${row.n} agent token(s) belong to a member who is no longer an Admin and will be refused. An Admin must issue a new agent token (Dashboard → Settings → Tokens) for each agent that uses one.`)
    }
  }

  // Terminate sockets that missed the previous pong; ping the rest. Covers all roles via wss.clients.
  // Every socket's credential is re-checked on the same sweep: this is the guarantee that a removed
  // member, a revoked or expired token, or an expired session cookie loses an open socket within one
  // interval, whatever path the change took. `onAuthChanged` is the same check run early.
  private runHeartbeat(clients: Iterable<WebSocket> = this.wss.clients): void {
    this.revalidateSockets(clients)
    // Agents one line each; everything else summed, because a relay waking from sleep finds every socket
    // stale at once and one line per browser tab would push the agent lines out of the log buffer.
    const others = new Map<string, number>()
    for (const ws of clients) {
      if (!this.isAlive(ws)) {
        const role = this.wsRoles.get(ws)
        if (role === 'agent') {
          this.pushLog(`heartbeat terminated agent ${this.agentNames.get(ws) ?? 'unknown'} — last pong ${this.pongAgeSeconds(ws)}s ago`)
          this.explainedCloses.set(ws, 'terminated')
        } else {
          const key = role ?? 'unregistered'
          others.set(key, (others.get(key) ?? 0) + 1)
        }
        ws.terminate()
        continue
      }
      if (ws.readyState === WebSocket.OPEN) ws.ping()
    }
    if (others.size > 0) {
      this.pushLog(`heartbeat terminated ${[...others].map(([role, n]) => `${n} ${role}`).join(', ')} socket(s)`)
    }
    this.sweepGoneDevices()
  }

  /** A sweep that runs late means this process was held, or the machine slept: the pongs it judges were
   *  never read, so its terminations say nothing about the clients. Same clock as `isAlive`. */
  private noteLateSweep(now: number = Date.now()): void {
    const late = now - this.lastSweepAt - HEARTBEAT_MS
    if (late > HEARTBEAT_MS / 2) {
      this.pushLog(`heartbeat sweep ran ${Math.round(late / 1000)}s late — the relay was stalled or the system slept; this sweep may end sockets that were alive`)
    }
    this.lastSweepAt = now
  }

  private pongAgeSeconds(ws: WebSocket): number | string {
    const at = this.lastPongAt.get(ws)
    return at === undefined ? '?' : Math.round((Date.now() - at) / 1000)
  }

  /**
   * Injected into the handlers whose write can take access away — member update and removal, token
   * revocation, a password reset or change — and called after the write commits. The sweep re-derives
   * every socket's standing from the database, so when the database answers, no handler has to know which
   * sockets its change affects.
   *
   * `affected` names the credential the write just reduced (`AuthChange`), and matters only when a lookup
   * fails: the sockets resting on that credential are closed anyway (fail closed), because the one thing
   * known for certain is that it just went down. Scoped to what the write touched, so revoking an unused
   * CI token cannot take down the owner's agents and every session running on them. Every other socket is
   * left alone as before.
   */
  private readonly onAuthChanged = (affected?: AuthChange): void => {
    this.revalidateSockets(this.wss.clients, affected)
  }

  private revalidateSockets(clients: Iterable<WebSocket>, affected?: AuthChange): void {
    const now = Math.floor(Date.now() / 1000)
    let fault: unknown = null
    for (const ws of clients) {
      const principal = this.principals.get(ws)
      if (!principal || this.revokedSockets.has(ws) || ws.readyState !== WebSocket.OPEN) continue
      let reason: string | null
      try {
        const pat = principal.via === 'pat' ? findPat(principal.patId) : null
        const role = this.wsRoles.get(ws)
        reason = revalidatePrincipal(principal, role, {
          userPasswordVersion: principal.via === 'cookie' ? findUser(principal.userId)?.pwv ?? null : null,
          pat,
        }, now)
        // A socket that has not introduced itself yet takes what a fresh handshake would give it now.
        if (reason === null && role === undefined && pat) {
          const again = classifyConnection({ isLocal: false, fromBrowser: false, hasCookieAuth: false, patScopes: pat.scopes, patOwnerRole: pat.ownerRole })
          if (again.action === 'accept') {
            this.firstMessageGrants.set(ws, again.role === 'browser'
              ? { mayBrowse: true, mayRegisterAgent: false }
              : { mayBrowse: again.mayBrowse, mayRegisterAgent: again.mayRegisterAgent })
          }
        }
      } catch (err) {
        // A database fault is not a revocation: closing every socket on a transient `SQLITE_BUSY` would
        // disconnect the whole team, so the others wait for the next sweep. The exception is the member
        // whose access this sweep was run for: a write just took it away, and letting their socket keep
        // sending until the database recovers is the hole this closes. Keep going rather than stopping at
        // the first fault, or a socket of that member later in the set would never be reached.
        fault ??= err
        if (affected && isAffectedBy(principal, affected)) this.closeForAuth(ws, WS_ACCESS_CHANGED_REASON)
        continue
      }
      if (reason !== null) this.closeForAuth(ws, reason)
    }
    if (fault !== null) logger.error('socket re-validation failed:', fault)
  }

  private closeForAuth(ws: WebSocket, reason: string): void {
    this.revokedSockets.add(ws)
    this.pushLog(`WS connection closed — ${reason}`)
    ws.close(1008, reason)
  }

  /**
   * One line per refused credential per interval. Agents retry forever on a refusal, so logging each
   * attempt would fill the 500-line buffer with one agent's reconnects. Keyed by PAT id when there is
   * one and by address otherwise; the first refusal of each is always written.
   */
  private logConnectionRejection(addr: string, reason: string, patId: number | undefined): void {
    const key = patId !== undefined ? `pat:${patId}` : `addr:${addr}`
    const now = Date.now()
    const state = this.connectionRejectLog.get(key)
    if (state && now - state.at < CONNECTION_REJECT_LOG_INTERVAL_MS) {
      state.suppressed++
      return
    }
    if (this.connectionRejectLog.size > 1000) {
      for (const [k, v] of this.connectionRejectLog) {
        if (now - v.at >= CONNECTION_REJECT_LOG_INTERVAL_MS) this.connectionRejectLog.delete(k)
      }
    }
    const also = state && state.suppressed > 0 ? ` (+${state.suppressed} more in the last minute)` : ''
    this.connectionRejectLog.set(key, { at: now, suppressed: 0 })
    this.pushLog(`WS connection rejected from ${addr} — ${reason}${also}`)
  }

  /**
   * Has this socket answered recently enough to be treated as present?
   *
   * `1.5` intervals rather than one: a pong that arrives *during* a sweep must not be read as late, and a
   * socket pinged at the end of one interval has until halfway through the next. The cost is that a
   * genuinely dead socket is recognised in up to 45s instead of 30 — **and 45 seconds with no false
   * negative beats 30 with one every cycle**, because a false negative here does not merely delay: it
   * hands a live tester's session to whoever asked next.
   */
  private buildFileDirs(): BuildFileDirs {
    return { uploadsDir: this.uploadsDir, recordingsDir: this.recordingsDir, runScreenshotsDir: this.runScreenshotsDir, runVideosDir: this.runVideosDir }
  }

  /** Open sockets speaking for any of these owner keys. */
  private openSocketsOf(keys: string[]): WebSocket[] {
    return [...this.wss.clients].filter((ws) => ws.readyState === WebSocket.OPEN && keys.includes(this.ownerKey.get(ws)?.key ?? ''))
  }

  private readonly runHolders: RunHolders = {
    connectedKeys: () => {
      const keys = new Set<string>()
      for (const ws of this.wss.clients) {
        const key = ws.readyState === WebSocket.OPEN ? this.ownerKey.get(ws)?.key : undefined
        if (key) keys.add(key)
      }
      return keys
    },
    heldSessions: (keys) => this.openSocketsOf(keys).flatMap((ws) => this.sessions.getByBrowserSocket(ws).map((s) => s.id)),
  }

  private isAlive(ws: WebSocket): boolean {
    const at = this.lastPongAt.get(ws)
    // **No entry means just connected, not dead.** `handleConnection` seeds one, but a socket is in
    // `wss.clients` from the upgrade, so there is a tick where a sweep could see it first — and the flag
    // this replaced was explicitly safe there ("alive until proven otherwise"). Reading absence as dead
    // would terminate a connection that had done nothing wrong, and occupancy would read the same absence
    // as a free session.
    if (at === undefined) return true
    return Date.now() - at <= HEARTBEAT_MS * 1.5
  }

  // 갱신된 cert를 재시작 없이 핫스왑한다(https 종단일 때만 의미 있음).
  updateTlsContext(material: { cert: string; key: string }): void {
    for (const server of [this.httpServer, this.tunnelServer]) {
      if (server instanceof https.Server) {
        server.setSecureContext({ cert: material.cert, key: material.key })
      }
    }
  }

  /**
   * Drop every per-session stream record keyed by this id.
   *
   * **Four maps that have to move together, called from four places that did not.** They were deleted
   * inline in `session:end` and `session:leave` and nowhere else, so a session ending any other way —
   * the agent going away, the idle timer, a device disappearing from a re-register — left all four
   * behind for the life of the process.
   *
   * Pre-existing, and this slice is what makes it worth fixing here rather than filing: `idrRequesters`
   * used to be populated only by the binary drop path, i.e. only under backpressure, and a re-join now
   * creates an entry for any streaming session (#515). The leak went from rare to ordinary.
   *
   * **Now five maps, and the fifth is not dropped the same way.** `networkStateRequesters` holds a
   * *coalescing* requester, so its closure owns a pending `setTimeout` — and deleting a map entry does
   * not cancel a timer. Leaving it armed is not a leak but a double send: `session:leave` followed by a
   * re-join inside the window fires the orphaned trailing edge *and* the new requester's leading edge,
   * which is the second budget for one session that this map exists to prevent. Hence `dispose()`
   * rather than `delete` alone. It was named `forgetSessionStreamState` while all four were stream
   * records; the network requester is not one, so the name lost the word rather than the entry
   * lost the function.
   */
  /** A session is gone for good: from the manager, from the per-session state, and from the boot gate. */
  private removeSession(sessionId: string): void {
    const removing = this.sessions.get(sessionId)
    if (removing) this.disarmObserve(removing)
    // Here and not in `forgetSessionState`, which `session:leave` also runs: an MCP client that borrowed the device and
    // leaves must not take the person's capture with it (a borrow has sealed it already, at the join).
    this.captures.seal(sessionId)
    // Before the removal, which takes the agent socket the unwatch goes out on.
    this.endAppLogWatch(sessionId)
    this.sessions.remove(sessionId)
    this.forgetInstallsForSessions(new Set([sessionId]))
    this.forgetSessionState(sessionId)
    this.gateEvent({ kind: 'session-removed', sessionId })
  }

  private forgetSessionState(sessionId: string): void {
    this.dropHandlers.delete(sessionId)
    this.dropHandlers.delete(`${sessionId} watchers`)
    this.audioDropHandlers.delete(sessionId)
    this.appLogLaunches.delete(sessionId)
    this.endAppLogWatch(sessionId)
    this.droppers.delete(sessionId)
    this.idrRequesters.delete(sessionId)
    this.networkStateRequesters.get(sessionId)?.dispose()
    this.networkStateRequesters.delete(sessionId)
    // Tracked boots die with the session too (#885 review). These paths — `session:end`,
    // `session:leave`, the cross-identity removal — bypass `evictAgentSocket`, so without this
    // the entry outlives the session it names. Harmless but unbounded: a late correlated reply
    // still clears via `settleBoot`, and `invalidateBootsFor` sends nothing for a gone session,
    // so this only bounds the map. Scoped by session, never by socket, so a rebound session's
    // entry — which lives on under the same id — is untouched.
    this.forgetEvictedBoots(new Set([sessionId]))
  }

  /**
   * Throttled callback asking the session's agent for an on-demand IDR (fast drop recovery); ignored by
   * agents that don't support it.
   *
   * **One per session, and the construction is folded in here on purpose.** The throttle is `lastAt` in
   * the closure, so a second requester for the same session is a second budget — which is what the
   * `idrRequesters` map exists to prevent, and it prevented it only as long as every caller remembered
   * to look the session up first. There are two callers now (the drop path and the re-join in
   * `handleSessionStart`), and a separate `makeIdrRequester` was a factory either of them could reach
   * past the map. Measured: calling it directly from one caller left every test green.
   */
  private idrRequester(sessionId: string): () => void {
    const existing = this.idrRequesters.get(sessionId)
    if (existing) return existing
    let lastAt = 0
    const requester = () => {
      const now = Date.now()
      if (now - lastAt < IDR_REQUEST_THROTTLE_MS) return
      lastAt = now
      const session = this.sessions.get(sessionId)
      if (session?.agentSocket.readyState === WebSocket.OPEN) {
        this.sendTo(session.agentSocket, { type: 'stream:request-idr', sessionId })
      }
    }
    this.idrRequesters.set(sessionId, requester)
    return requester
  }

  /**
   * Throttled callback asking the session's agent to re-read and report the device's network
   * condition (#614); ignored by agents that don't support it.
   *
   * **Coalescing, where `idrRequester` above drops — and the difference is not a preference.** A
   * dropped IDR request costs nothing: the next periodic keyframe repairs it. Nothing re-produces a
   * `network:state`, so a request dropped inside the window leaves that viewer rendering "unknown"
   * for the life of the session. The trailing edge fires after the last join in a burst, and the
   * relay addresses the reply to whichever socket holds the session *when it arrives* — so the
   * viewer that ends up watching is the one served, which a leading edge cannot promise.
   *
   * The burst this is for is the dirty blip, not two people: `join()` refuses a live holder, and a
   * clean `session:leave` runs `forgetSessionState` and builds a fresh requester. A browser socket
   * that dies in its close handler does neither, so `lastAt` survives into the re-join — which is
   * the very path this slice exists to serve.
   *
   * One per session, constructed here, for the reason written on `idrRequester`: the throttle lives
   * in the closure, so a second requester is a second budget.
   */
  private networkStateRequester(sessionId: string): TrailingRequester {
    const existing = this.networkStateRequesters.get(sessionId)
    if (existing) return existing
    const requester = createTrailingRequester({
      scheduler: systemTimerScheduler,
      windowMs: NETWORK_STATE_REQUEST_THROTTLE_MS,
      fire: () => {
        const session = this.sessions.get(sessionId)
        // `sendTo` already drops a socket that is not OPEN, so a closed agent needs no check here —
        // an earlier draft duplicated it and no mutation could tell the copy from the original.
        //
        // The lookup is the guard that remains, and it should be unreachable: **every path that removes
        // a session runs `forgetSessionState`, which disposes this timer.** It is kept as the cheap half
        // of that pair rather than as a live case — a trailing edge is the one call here that outlives
        // the statement scheduling it, so the invariant holding is worth not assuming.
        if (session) this.sendTo(session.agentSocket, { type: 'network:request-state', sessionId })
      },
    })
    this.networkStateRequesters.set(sessionId, requester)
    return requester
  }

  // Extracted so tests can simulate non-loopback origins (all test traffic is loopback).
  private remoteAddressOf(request: http.IncomingMessage): string {
    return request.socket.remoteAddress ?? ''
  }

  /**
   * Called on both doors — the WebSocket upgrade and every HTTP request — since `auth/init` and the logs
   * route decide locality on the HTTP side. Not on the tunnel listener, where every request is remote
   * whatever it carries.
   */
  private warnTrustedProxyWithoutXffOnce(request: http.IncomingMessage): void {
    if (this.warnedTrustedProxyWithoutXff || isTunnelIngress(request)) return
    const header = proxiedWithoutForwardedFor(this.remoteAddressOf(request), request.headers, this.options.trustedProxies ?? [])
    if (!header) return
    logger.warn(
      `A request from a trusted proxy (TAPFLOW_TRUSTED_PROXIES) carried ${header} but no X-Forwarded-For. ` +
      'Without that header the relay cannot see the real client, so it treats the request as coming from the ' +
      'proxy itself: local, and so unauthenticated, when that address is loopback. Configure the proxy to ' +
      'send X-Forwarded-For. A proxy on this host can instead use the tunnel port, which is open only when a ' +
      'tunnel is configured or TAPFLOW_TUNNEL_PORT names a port.'
    )
    this.warnedTrustedProxyWithoutXff = true
  }

  private warnProxyMisconfigOnce(socketAddr: string, forwardedFor: string | undefined): void {
    if (this.warnedProxyMisconfig) return
    if ((this.options.trustedProxies?.length ?? 0) > 0 || !forwardedFor) return
    const a = socketAddr.replace(/^::ffff:/, '')
    if (a === '::1' || a.startsWith('127.')) {
      logger.warn(
        'Received X-Forwarded-For from a loopback connection but TAPFLOW_TRUSTED_PROXIES is unset. ' +
        'If a same-host reverse proxy or `tailscale serve` forwards to this port, every client it forwards is ' +
        'treated as localhost (unauthenticated). Point it at the tunnel port instead (open only when a tunnel ' +
        'is configured or TAPFLOW_TUNNEL_PORT names a port), or set TAPFLOW_TRUSTED_PROXIES so the real ' +
        'client IP is used.'
      )
      this.warnedProxyMisconfig = true
    }
  }

  private handleConnection(ws: WebSocket, request: http.IncomingMessage): void {
    // **First, before anything can return.** A frame that breaks the protocol makes `ws` emit `'error'` on
    // this socket (a reset it handles itself), and an EventEmitter with no `'error'` listener throws: from
    // inside `ws`'s receiver, with nothing above it to catch. One client could end the relay for everyone,
    // signed in or not. `ws` closes the socket itself after emitting, so the `'close'` handler below still runs.
    // Debug, not warn: any client can produce this at will, and the close is already logged where it matters.
    ws.on('error', (err) => logger.debug(`WebSocket error: ${err.message}`))
    const socketAddr = this.remoteAddressOf(request)
    const xff = request.headers['x-forwarded-for']
    const forwardedFor = Array.isArray(xff) ? xff[0] : xff
    const viaTunnel = isTunnelIngress(request)
    // A proxy in front of the tunnel port adds the header too, and there it changes nothing about auth.
    if (!viaTunnel) this.warnProxyMisconfigOnce(socketAddr, forwardedFor)
    this.warnTrustedProxyWithoutXffOnce(request)
    const { addr, isLocal } = resolveClientAddress({
      socketAddr,
      forwardedFor,
      trustedProxies: this.options.trustedProxies ?? [],
      viaTunnel,
    })
    // Before any credential is read. `isCrossSiteWebSocket` has the rule.
    if (isCrossSiteWebSocket(request.headers, this.corsAllowed)) {
      this.logConnectionRejection(addr, WS_ORIGIN_REASON, undefined)
      refuseUnread(ws, request.socket, WS_ORIGIN_REASON)
      return
    }

    // **Everything that reads the database is inside this try.** `getAuth` and `verifyPat` both query,
    // and this handler runs synchronously in the `connection` event: a throw here is uncaught and takes
    // the relay process down with every session on it. A fault closes this one socket instead (1011),
    // and is never read as "no credentials".
    let decision: ReturnType<typeof classifyConnection>
    let userId: number | undefined
    try {
      // Resolved once: `hasCookieAuth`, the owner key and the principal all read this one answer. Two
      // calls were two queries, with a window where they could disagree.
      const cookie = getAuth(request)
      // DB lookup — only when the connection can't be classified without it (remote, no cookie).
      const pat = !isLocal && !cookie ? verifyPat(request) : null
      decision = classifyConnection({
        isLocal,
        fromBrowser: request.headers.origin !== undefined,
        hasCookieAuth: cookie !== null,
        patScopes: pat?.scopes ?? null,
        patOwnerRole: pat?.ownerRole ?? null,
      })
      if (decision.action === 'reject') {
        this.logConnectionRejection(addr, decision.reason, pat?.patId)
        refuseUnread(ws, request.socket, decision.reason)
        return
      }
      // Only an accepted token was used; a refused one keeps its "last used".
      if (pat) touchPat(pat.patId)
      userId = cookie?.userId ?? pat?.userId
      this.mayWatch.set(ws, cookie !== null || (!isLocal && pat !== null && pat.scopes.includes(VIEW_SCOPE)))
      // A cookie is re-judged on loopback too: a browser there gets no loopback trust (`fromBrowser`), so its
      // sign-in is all it stands on, and a removed member or an expired session ends its socket as it would
      // remotely. A local tool with no credential has nothing to re-judge.
      if (cookie) this.principals.set(ws, { via: 'cookie', userId: cookie.userId, jwtExp: cookie.exp, pwv: cookie.pwv })
      else if (!isLocal && pat) this.principals.set(ws, { via: 'pat', userId: pat.userId, patId: pat.patId })
      if (decision.role === 'first-message') {
        this.firstMessageGrants.set(ws, { mayBrowse: decision.mayBrowse, mayRegisterAgent: decision.mayRegisterAgent })
      } else if (pat?.scopes.includes(AGENT_SCOPE)) {
        // A `view,agent` token whose owner is no longer an Admin: browsing only, and a handshake is told why.
        this.firstMessageGrants.set(ws, { mayBrowse: true, mayRegisterAgent: false })
      }
    } catch (err) {
      logger.error(`WebSocket handshake failed for ${addr}:`, err)
      ws.close(1011, 'Internal error')
      return
    }
    this.wsExternal.set(ws, isExternalAddress(addr))
    // Read from the upgrade URL because a browser cannot set WebSocket headers, and because it has to be
    // known **per connection** rather than per join: the dashboard socket that sends the unmount teardown
    // never joins anything.
    const claimed = clientClaimOf(request.url)
    // **The PAT counts as a principal, and a first version dropped it.** `getAuth` reads the cookie only,
    // so every agent, `mcp-server` and `flow-runner` connection would have been `anon:` — and the whole
    // point of pairing the claim with a user is that a leaked client id is useless to anyone else. Two
    // processes on the same PAT are the same principal, which is right; two on different PATs are not,
    // which is what this restores.
    this.ownerKey.set(ws, ownerKeyFor(userId, claimed))

    // Heartbeat liveness: a fresh socket counts as having just answered, and each pong renews it.
    this.lastPongAt.set(ws, Date.now())
    ws.on('pong', () => this.lastPongAt.set(ws, Date.now()))
    if (decision.role === 'browser') this.wsRoles.set(ws, 'browser')
    // 'first-message' → role is determined by the first message (agent:register / stream:register)

    ws.on('message', (data, isBinary) => {
      // Closed for a credential that stopped being valid: nothing it sends after that counts, even
      // before its close reply arrives.
      if (this.revokedSockets.has(ws)) return
      if (isBinary) {
        // Binary frames arrive on the dedicated stream WS, route to the session's browser and watchers.
        const session = this.sessions.getByStreamSocket(ws)
        if (!session) return
        // **Not gated on the holder.** Watchers keep receiving frames while the holder is away inside its
        // reconnect grace, which is when `browserSocket` is null.
        const watchers = this.sessions.watchersOf(session.id)
        // A holder that said it does not read the stream (`stream: false`) is sent nothing: the MCP server and a
        // runner that is not recording discard every frame, and an iOS session is ~34 Mbit/s of JPEG to do it with.
        const holder = session.holderStream ? session.browserSocket : null
        if (!holder && watchers.length === 0) return
        const frameBuf = data as Buffer
        // Audio rides the same socket (codec-tagged). Route it through a sender that YIELDS to
        // video — it drops audio unless the socket is near-empty, so audio never inflates
        // bufferedAmount enough to trip the video backpressure path. Must branch before the
        // video dropper, which would (wrongly) treat audio as a droppable P-frame.
        //
        // **The holder's alone.** A watch page has no audio control, and audio a teammate did not ask
        // to hear should not start playing in their tab.
        if (hasEnvelope(frameBuf) && readEnvelopeFlags(frameBuf).codec === CODEC_AUDIO) {
          if (!holder) return
          patchRelayedAt(frameBuf, Date.now())
          let onAudioDrop = this.audioDropHandlers.get(session.id)
          if (!onAudioDrop) {
            onAudioDrop = createRateLimitedDropWarn(logger, `${session.id} audio`)
            this.audioDropHandlers.set(session.id, onAudioDrop)
          }
          sendAudioYieldingToVideo(holder, frameBuf, onAudioDrop)
          return
        }
        let onDrop = this.dropHandlers.get(session.id)
        if (!onDrop) {
          onDrop = createRateLimitedDropWarn(logger, session.id)
          this.dropHandlers.set(session.id, onDrop)
        }
        const requestIdr = this.idrRequester(session.id)
        // JPEG and H.264 IDRs are resync points; only P-frames must wait for a keyframe after a drop.
        // Patched once: every recipient is sent the same buffer, so it carries one relay timestamp.
        let isKeyframe = true
        if (hasEnvelope(frameBuf)) {
          patchRelayedAt(frameBuf, Date.now())
          const flags = readEnvelopeFlags(frameBuf)
          isKeyframe = flags.codec === CODEC_JPEG || flags.keyframe
        }
        if (holder) {
          let dropper = this.droppers.get(session.id)
          if (!dropper) {
            dropper = createKeyframeAwareSender()
            this.droppers.set(session.id, dropper)
          }
          dropper.send(holder, frameBuf, this.backpressureBytes, isKeyframe, onDrop, requestIdr)
        }
        // **No IDR request on a watcher's drop**, and its own drop warning. An IDR changes the encoder's
        // output for everyone, so a watcher on a slow link asking for one on every drain would cost the
        // holder up to two forced keyframes a second — the slow-watcher-hurts-holder case the separate
        // sender exists to prevent, by another route. A watcher resyncs on the next periodic keyframe.
        if (watchers.length > 0) {
          let onWatcherDrop = this.dropHandlers.get(`${session.id} watchers`)
          if (!onWatcherDrop) {
            onWatcherDrop = createRateLimitedDropWarn(logger, `${session.id} watchers`)
            this.dropHandlers.set(`${session.id} watchers`, onWatcherDrop)
          }
          for (const w of watchers) {
            this.watcherDropper(w, session.id).send(w, frameBuf, this.backpressureBytes, isKeyframe, onWatcherDrop)
          }
        }
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(data.toString())
      } catch {
        return // genuinely malformed — there is no type to answer on
      }
      // **The frame becomes a union here, and not by a cast.** `#550` asked for `RelayMessage` — a flat
      // interface where `type` is the only required member — to become a discriminated union, and doing
      // that with an `as` at this line would have been a downgrade: the visible cast at the
      // `session:chrome` handler would have turned into an invisible `msg.payload`, with the compiler
      // vouching for JSON that arrived over a socket. So the union is the *product* of a parse (#444),
      // and what the parse could not prove is not in the type. Non-objects, unknown types and shape
      // failures are all refused in there — including the bare `null` / number / string that
      // `JSON.parse` returns without throwing.
      const inbound = parseInbound(parsed)
      // **Role and direction are settled before the shape is, and the order is load-bearing.** A first
      // draft rejected a malformed frame and returned, which silently dropped an agent-only type a
      // browser socket had spoofed *badly* — the 1008 that closes such a socket never fired, so the
      // spoofer kept its connection. The direction is a fact about the `type` alone, and the type is
      // known on a shape failure too, so nothing about that check needs the payload to be valid.
      // **Logged before the gate, not after it.** A first draft called `settleRole` first and logged in
      // the `!ok` branch below it — which never ran for two of the three failure reasons, because
      // `settleRole` returns `false` for them. The case that mattered was a malformed handshake on a
      // role-less socket: dropped in silence, which is precisely the agent-registration skew this log
      // exists to make visible.
      if (!inbound.ok) this.logInboundRejection(ws, inbound)
      if (!this.settleRole(ws, inbound)) return
      if (!inbound.ok) {
        // **After the role gate, never before it**, so a browser spoofing an agent-only type gets 1008
        // and no reply. That is the whole of the claim: an agent- or stream-role socket whose token also
        // carries `view` (or a local one) sending a malformed browser request passes the gate and *is*
        // answered — without `view` it was already closed above. Harmless, and worth stating rather than implying
        // otherwise — such a socket already gets an answer on the well-formed path (`refuseInput` tells
        // it `not-session-owner`), and this reply says strictly less than that one.
        if (inbound.reason === 'bad-payload') this.refuseMalformed(ws, inbound)
        return
      }
      try {
        this.route(ws, inbound.msg, inbound.raw)
      } catch (e) {
        // A throw inside a handler used to land in the same catch as a parse failure and vanish.
        // Anything reaching here is a bug in routing, not a bad message, and the caller is left
        // waiting either way — so at least say so once instead of dropping it silently.
        logger.error(`route failed for ${inbound.msg.type}:`, e)
      }
    })

    ws.on('close', (code: number, reason: Buffer) => {
      // Not while stopping: the relay ending every socket itself says nothing about the agents.
      if (this.wsRoles.get(ws) === 'agent' && !this.stopping) {
        const name = this.agentNames.get(ws) ?? 'unknown'
        const explained = this.explainedCloses.get(ws)
        if (explained === 'replaced') {
          this.pushLog(`agent socket replaced: ${name} registered again on a new connection`)
        } else if (!explained) {
          const why = reason.length > 0 ? ` ${reason.toString()}` : ''
          this.pushLog(`agent socket closed: ${name} (code ${code}${why}, last pong ${this.pongAgeSeconds(ws)}s ago)`)
        }
      }
      this.wsRoles.delete(ws)
      this.wsExternal.delete(ws)
      this.forgetShutdownRequesters(ws)
      // Agent main socket disconnected → hold its sessions open for a moment in case the agent is
      // coming back (#426), rather than ending them where they stand.
      if (this.holdAgentSocket(ws)) return

      // Stream socket disconnected → clear the streamSocket reference.
      //
      // **No `return`.** One socket can be both: the role gate refuses a `browser`-role socket sending a
      // non-browser type, and says nothing about a `stream`-role one sending `session:start` — so a
      // socket that registered a stream first can go on to hold sessions. Returning here skipped the
      // release below for exactly those, which is the state the loop exists to end.
      const streamSession = this.sessions.getByStreamSocket(ws)
      if (streamSession) this.sessions.clearStreamSocket(streamSession.id)

      // A watcher leaving changes nothing for the session it watched — no release, no timer, no IDR.
      this.sessions.removeWatcherSocket(ws)
      this.watcherDroppers.delete(ws)

      // Browser socket disconnected → release **every** session it held, each with its own idle timer.
      //
      // `getByBrowserSocket` used to answer with one session because the index held one, and a socket
      // holding several is not exotic: `mcp-server` runs one socket for the whole process and joins a
      // session per device. So closing it released the last join and left the rest bound to a dead
      // socket — `busy: true` forever, no timer, and their devices booted with nobody watching (#507).
      //
      // The `stopping` guard is `holdAgentSocket`'s, for its stated reason: `stop()` terminates every
      // client, and a timer armed on the way out survives the promise `stop()` resolves. That was one
      // stray timer per relay before this loop and is one per held session after it.
      if (this.stopping) return
      for (const held of this.sessions.getByBrowserSocket(ws)) {
        this.disarmObserve(held)
        this.sessions.clearBrowser(held.id, () => this.idleShutdown(held.id))
        // Spent, as on a leave: the countdown just started is the one it would have handed back.
        held.idleResumeOnLeave = false
        this.tellWatchers(held.id, { type: 'watch:holder-left', sessionId: held.id })
        this.gateEvent({ kind: 'browser-closed', sessionId: held.id })
      }
      // A run is its runner's socket: the flow runner does not reconnect, so the last socket with its key
      // closing is the end of that run, finished or not. Not done while stopping (above) — a relay going
      // down has not seen the runner go, and the runner may still finish the run against the next one.
      //
      // Caught because this is an event listener: a database fault here (a full disk) would be uncaught and end
      // the relay — the rule `handleConnection` states for its own reads. A run missed here is closed by
      // `settleOrphanedRuns` on the next read.
      try {
        abandonRunsOf(this.ownerOf(ws), this.runHolders)
      } catch (e) {
        logger.error('could not close the runs of a disconnected runner:', e)
      }
    })
  }

  /**
   * @param msg  what the door proved — see `parseInbound`. An Envelope-tier member arrives carrying
   *             `type` and its correlators and nothing else, so a payload the parser did not check
   *             cannot be read off it.
   * @param raw  the frame as it arrived. Agent-origin messages are **forwarded as this**, so a field
   *             a newer agent added survives a relay that does not know it — `z.object` strips, and
   *             stripping is wrong in the one direction where the sender is the more recently
   *             updated side. Browser-origin messages are forwarded as `msg` instead, so a key an attacker
   *             appended does not survive. It is also where the two stored Envelope payloads come
   *             from, which is the point: a value read off `raw` is one the parser did not vouch for.
   */
  /**
   * Assign this socket's role if it does not have one, then refuse a message its role may not send.
   *
   * @returns `false` when the caller must stop — the socket was closed, or the frame is a failed
   *          handshake that must not confer a role.
   */
  private settleRole(ws: WebSocket, inbound: ParseResult): boolean {
    // Every reason that carries a type, which is all of them but the two that have none to carry.
    // Missing `bad-payload` here returned `false` before the caller could answer, so the thirteen
    // answerable requests were classified correctly and then dropped anyway — the regression this
    // whole path exists to prevent, reintroduced one line above it.
    const type = inbound.ok ? inbound.msg.type
      : inbound.reason === 'bad-shape' || inbound.reason === 'bad-payload' ? inbound.type
      : undefined
    if (type === undefined) return false

    // **The role comes from the two handshake literals, deliberately not from `directionOf`.** Reading
    // it from the message's own direction is the obvious simplification now that one exists, and it
    // inverts the check below: a socket whose first frame is `screenshot:done` would be handed the
    // `agent` role and then waved through the gate that exists to refuse exactly that.
    const handshake = type === 'agent:register' || type === 'stream:register'
    // What the credentials allow the first frame to make of this socket (`classifyConnection`). No entry
    // is a socket that may become anything: a local one.
    const grants = this.firstMessageGrants.get(ws)
    if (!this.wsRoles.has(ws)) {
      // A handshake that did not parse confers nothing. Returning here rather than falling through to
      // `browser` is what keeps an agent whose register is malformed from being closed with
      // `Forbidden` — the caller has already logged it, and the next frame still gets to introduce it.
      if (handshake && !inbound.ok) return false
      if (handshake && grants && !grants.mayRegisterAgent) {
        ws.close(1008, WS_AGENT_OWNER_REASON)
        return false
      }
      if (type === 'agent:register') this.wsRoles.set(ws, 'agent')
      else if (type === 'stream:register') this.wsRoles.set(ws, 'stream')
      // A first message that is not an agent/stream handshake makes the socket a browser (e.g. the
      // dashboard opened on the same machine) — but only when its credentials could have opened a
      // browser socket directly. An `agent`-only token used to land here as a browser too.
      else if (grants && !grants.mayBrowse) {
        ws.close(1008, WS_SCOPE_REASON)
        return false
      }
      // This fallback is what puts such a socket under the gate below.
      else this.wsRoles.set(ws, 'browser')
    }
    // A `view,agent` token whose owner lost Admin was accepted as a browser; its handshake is told why
    // it cannot register rather than a bare `Forbidden`.
    if (handshake && this.wsRoles.get(ws) === 'browser' && grants && !grants.mayRegisterAgent) {
      ws.close(1008, WS_AGENT_OWNER_REASON)
      return false
    }

    // Browser sockets must not spoof agent control messages.
    //
    // This was a hand-copied array of 29 literals with two type assertions holding it against the
    // protocol. `directionOf` derives the same set from the schema map — verified member for member
    // against the array it replaces, no literal added and none lost.
    if (this.wsRoles.get(ws) === 'browser' && directionOf(type) !== 'browser') {
      ws.close(1008, 'Forbidden')
      return false
    }
    // The other direction of the same rule. An agent or stream socket on a token without `view` may
    // not act as a browser after its handshake either — `session:start`, `input:*`, `device:*` — or an
    // `agent`-only token would drive devices just by registering first. No agent needs this: their
    // text frames go through `sendMsg`/`sendOn`, typed `AgentToRelay | AgentToBrowser`, and the stream
    // socket sends only `stream:register`; none of those types is browser-direction (checked against
    // `BrowserToRelay` when this was added). Local agents carry no grants and are not gated.
    const role = this.wsRoles.get(ws)
    if ((role === 'agent' || role === 'stream') && grants && !grants.mayBrowse && directionOf(type) === 'browser') {
      ws.close(1008, WS_SCOPE_REASON)
      return false
    }
    return true
  }

  /**
   * What the door refused, said once and in a form an operator can act on.
   *
   * This is where `isAddressed` and `isCorrelated` ended up. Both were predicates whose whole
   * observable output was a `console.warn` — an id-less request resolved no session and was dropped by
   * the miss anyway — and the schemas now reject the same frames earlier, including the empty-string
   * case a bare `z.string()` would have let through. What is new is that the log names the *field*:
   * "requestId: Too small" instead of "dropped, cannot correlate a reply".
   *
   * Worth logging at all for the reason `isCorrelated` gave: the three places a bad frame can be
   * dropped are otherwise silent, and an operator who upgrades the relay but not an independently
   * installed `mcp-server` would watch commands do nothing with no trace.
   *
   * **Throttled per socket, and the "per socket" is the whole design.** A first draft wrote one line
   * per rejected frame, on the direction a viewer with devtools controls and at the rate a gesture
   * produces — the unbounded, attacker-driven log volume this file already refuses at
   * `forwardUnacked`, with the reason written beside it. A single module-level timestamp would fix the
   * volume and break the diagnostic: one noisy socket would silence the *other* socket's first bad
   * frame, which is the skewed-client case the log exists for. So the state is keyed by socket, in a
   * `WeakMap` that needs no cleanup, and **the first rejection from any socket is always written** —
   * the one that names the skew is never the hundredth. What is dropped is only repetition, and the
   * next line says how much.
   *
   * `unknown-type` stays at debug: eleven relay-produced literals land here whenever a client echoes
   * one back, and none of them is a defect. It shares the throttle so turning debug on cannot
   * reintroduce the volume.
   */
  private logInboundRejection(ws: WebSocket, failure: ParseFailure): void {
    const now = Date.now()
    const state = this.rejectionLog.get(ws)
    if (state && now - state.at < REJECT_LOG_INTERVAL_MS) {
      state.suppressed++
      return
    }
    const line = describeRejection(failure, state?.suppressed ?? 0)
    // Recorded even when there is nothing to write, so a burst of `not-an-object` frames cannot reset
    // the window for the reasons that do write.
    this.rejectionLog.set(ws, { at: now, suppressed: 0 })
    if (line === null) return
    if (failure.reason === 'unknown-type') logger.debug(line)
    else logger.warn(line)
  }

  private route(ws: WebSocket, msg: ParsedInbound, raw: Readonly<Record<string, unknown>>): void {

    switch (msg.type) {
      // ── Agent → Relay ─────────────────────────────────────────────────────
      case 'agent:resources':    this.handleAgentResources(ws, msg); break
      case 'agent:register':     this.handleAgentRegister(ws, msg); break
      case 'agent:devices':      this.handleAgentDevices(ws, msg); break
      case 'screenshot:done':    this.handleScreenshotDone(msg); break
      case 'screenshot:error':   this.handleScreenshotError(msg); break
      case 'ui:tree:response':   this.handleUITreeResponse(msg); break
      case 'ui:tree:error':      this.handleUITreeError(msg); break
      case 'ui:reach:response':  this.handleUIReachResponse(ws, msg); break
      case 'ui:field:response':  this.handleUIFieldResponse(ws, msg); break
      case 'ui:keyboard:response': this.handleUIKeyboardResponse(ws, msg); break
      case 'capture:touched':    this.handleCaptureTouched(ws, msg); break
      case 'capture:landed':     this.handleCaptureLanded(ws, msg); break
      case 'capture:missed':     this.handleCaptureMissed(ws, msg); break
      case 'agents:list': {
        this.sendTo(ws, {
          type: 'agents:listed',
          sessions: withDevicePrefs(
            this.sessions.list(this.ownerOf(ws), (holder) => this.isAlive(holder), (group) => this.macAdmission(group), this.userOf(ws)),
            this.userOf(ws),
          ),
          features: ['device-lease', 'launch-options', 'launch-restart', 'capture-observe', 'session-stream'],
        })
        break
      }

      // ── Session / Stream lifecycle ─────────────────────────────────────────
      case 'session:start':    this.handleSessionStart(ws, msg); break
      case 'session:activity': {
        // A holder's name for what it is about to do (A2), for its watchers only. Unanswered either way, so an
        // unowned one is simply dropped; the schema already capped its length. **Its content is trusted, not
        // checked**: the rule that it carries nothing typed binds the sender (`activityLabel` is the only producer),
        // and a holder that broke it could show no more than it already can on the screen its watchers see.
        const session = this.sessions.get(msg.sessionId)
        const label = msg.label.trim()
        if (session && label && this.ownsSession(ws, session)) this.tellWatchersAction(session.id, { kind: 'label', label })
        break
      }
      case 'session:capture-phase': {
        // An MCP Verify's start and end (#1400), for watchers only, and stored nowhere. Only from a holder that joined
        // as `mcp`: a passed end offers a YAML as replayed, and a dashboard or flow-runner holder never replays one.
        // Like a label, its content is the sender's word; the YAML is logged nowhere.
        const session = this.sessions.get(msg.sessionId)
        if (session && session.holderKind === 'mcp' && this.ownsSession(ws, session)) {
          this.tellWatchers(session.id, { type: 'watch:capture-phase', sessionId: session.id, at: Date.now(), phase: msg.phase })
        }
        break
      }
      case 'watch:start':      this.handleWatchStart(ws, msg); break
      // Unanswered, like `session:leave`: nobody waits on it, and closing the socket does the same.
      case 'watch:stop': {
        if (this.sessions.removeWatcher(msg.sessionId, ws)) this.forgetWatcherDropper(ws, msg.sessionId)
        break
      }
      // ── the two session commands, gated but not answered ───────────────────────────────────────
      //
      // Both destroy state a viewer depends on, and until L5c both acted on the strength of the session
      // existing. `session:leave` is the sharper of the two: it nulls `browserSocket`, so an unguarded one
      // strips ownership out from under a mounted viewer — and then that tester's own input is refused,
      // which is why `not-session-owner` needed real copy in the dashboard rather than the `null` a first
      // draft gave it.
      //
      // No address check here at all any more: the schema declares `sessionId` with `.min(1)`, so an absent
      // id, an empty one and a non-string are all refused before this case is reached. It used to be a bare
      // `msg.sessionId &&` rather than the `isAddressed` predicate, because a falsy check already covered
      // both halves and the predicate would have added only its log.
      //
      // **Dropped rather than refused, and that is the contract**: neither has a reply, so there is no
      // waiter to tell. The same asymmetry as the input frames nothing acks. Inventing a
      // `session:leave-error` would grow the wire for a message no consumer reads — and `session:end` has
      // no in-repo sender at all, so it would be a reply to nobody.
      case 'session:end': {
        const ended = this.sessions.get(msg.sessionId)
        if (this.ownsSession(ws, ended)) {
          // Silently: the holder ended it, and the shutdown may still complete on the device — saying it
          // failed would be a guess. The caller keeps its own deadline, as it did before #567.
          if (ended) this.settleShutdownRequesters(ended, null)
          this.removeSession(msg.sessionId)
        }
        break
      }
      case 'session:leave': {
        const leaving = this.sessions.get(msg.sessionId)
        if (this.ownsSession(ws, leaving)) {
          // An automation client that stopped a person's idle countdown by joining starts it again by leaving;
          // otherwise a leave keeps the device up, as it always has (a CI job reuses the device it left).
          const resume = leaving?.idleResumeOnLeave === true
          if (leaving) this.disarmObserve(leaving)
          // Cleared after, not before: `clearBrowser` reads it to record whose countdown this is.
          this.sessions.clearBrowser(msg.sessionId, resume ? () => this.idleShutdown(msg.sessionId) : undefined)
          if (leaving) leaving.idleResumeOnLeave = false
          this.forgetSessionState(msg.sessionId)
          this.gateEvent({ kind: 'browser-closed', sessionId: msg.sessionId })
          // **A leave is the end, not a blip.** The holder said it is done — a flow run finishing, an MCP
          // `disconnect_device` — so the watch ends. `watch:holder-left` is for a socket that dropped, which
          // may come back; sent here it left a watcher of every finished CI run waiting forever.
          this.sessions.endWatches(msg.sessionId, 'session-ended')
        }
        break
      }
      case 'stream:register': {
        const session = this.sessions.get(msg.sessionId)
        if (session) {
          this.sessions.setStreamSocket(session.id, ws)
          this.sendTo(ws, { type: 'stream:registered' })
        }
        break
      }

      // ── Agent → Browser ────────────────────────────────────────────────────
      case 'session:chrome': {
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        // A turn or a fold: the points before and after it are in different frames.
        this.captures.recordChrome(session.id, captureHolder(session), raw['payload'])
        // **Off `raw`, and still a cast — deliberately both.**
        //
        // `session:chrome` is Envelope tier, so the parser proved `type` and `sessionId` and nothing
        // about this value; reading it from `raw` is what makes that visible at the line rather than
        // in a header. The old comment here promised a validator would replace the cast. It did not,
        // and the reason is worth having instead of the promise: `ChromePayload` is a **closed
        // two-member union** while `AgentRegister.platform` is `string`, open so that a third-party
        // platform can register through `AgentRegistry.register()` (root AGENTS.md, OCP). Validating
        // this would refuse a platform the repo promises to support — and refusing costs more than a
        // dropped frame: skipping `setChromeData` also
        // empties what the re-join replay reads. It is no longer true that this arrives once per boot,
        // either — a foldable re-sends it when the screen changes under the session — so the cost of
        // a refusal is a viewer stuck with the previous screen's bezel rather than one frame.
        // The relay never looks inside; the viewer does, and it is where the variants are already
        // told apart.
        this.sessions.setChromeData(session.id, raw['payload'] as ChromePayload)
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.forwardToWatchers(session.id, raw)
        break
      }
      case 'device:postures': {
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        // Cached for the same reason `session:chrome` is: a viewer that re-joins (a tab reload, a
        // socket blip) gets the session's state replayed, and without this the posture control would
        // simply be missing until the device was rebooted — with the picture still fine, which is
        // the hardest kind of gap to diagnose.
        this.sessions.setPostures(session.id, raw['payload'] as PosturesPayload)
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.forwardToWatchers(session.id, raw)
        break
      }
      case 'session:deviceInfo': {
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        // See `session:chrome` above for why this one is a cast off `raw` too.
        this.sessions.setDeviceInfo(session.id, raw['payload'] as DeviceDetails)
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.forwardToWatchers(session.id, raw)
        break
      }
      case 'device:booting': {
        // clear cached device data so reconnecting browser doesn't get stale chrome
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        this.sessions.clearDeviceCache(session.id)
        this.sessions.setDeviceServiceTier(session.id, undefined)
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.forwardToWatchers(session.id, raw)
        break
      }
      case 'device:boot-error': {
        // A correlated reply answers a tracked boot, whatever else it does — so the entry goes
        // even when nobody is left to forward to. An id-less frame answers no request, so it
        // clears nothing.
        this.settleBoot(msg.sessionId, msg.requestId)
        this.gateEvent({ kind: 'boot-error', sessionId: msg.sessionId, requestId: msg.requestId })
        const session = this.sessions.get(msg.sessionId)
        if (session) this.undoLastBoot(session, msg.requestId)
        // An uncorrelated one is a stream that died mid-session and could not be restarted (Android, #426): the stream
        // is gone, and left raised this would keep the relay from taking a listed status for the device (#1410). A
        // correlated one is left alone: it may answer a boot that a newer, ready one replaced.
        if (session && msg.requestId === undefined) this.sessions.setReadySent(session.id, false)
        if (session?.browserSocket?.readyState === WebSocket.OPEN) {
          // `reason` is the relay's word that the Mac is busy, and clients wait out any frame carrying one. An agent's
          // boot failure is a failure, so a `reason` an agent put on it does not reach them.
          const { reason: _agentReason, ...fromAgent } = raw
          session.browserSocket.send(JSON.stringify(fromAgent))
        }
        break
      }
      case 'device:shutdown-done': {
        this.gateEvent({ kind: 'shutdown-done', sessionId: msg.sessionId })
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        this.sessions.updateDeviceStatus(session.id, 'shutdown')
        this.sessions.setReadySent(session.id, false)
        this.sessions.setDeviceServiceTier(session.id, undefined)
        this.forgetInstall(session, 'The device shut down')
        this.sessions.settleShutdown(session.id)
        // Unless a boot went out after the shutdown this answers: the shutdown carries no correlator, and a device
        // the relay shut down to make room can be picked up and started again before the agent reports back.
        if (session.lastBootPending === undefined) session.lastBoot = undefined
        session.lastBootExpired = undefined
        session.evictingAt = undefined
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.answerShutdownRequester(session, msg.requestId, raw)
        break
      }
      case 'device:shutdown-error': {
        // The agent's half of the pair (#455). Device status is left alone: the shutdown was attempted
        // and not confirmed, so the device may well still be running.
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        // An eviction the agent could not carry out: the device may still be up, so it is up again as far as the cap
        // and the next boot's classification are concerned.
        if (session.evictingAt !== undefined) {
          session.evictingAt = undefined
          this.sessions.updateDeviceStatus(session.id, 'booted')
        }
        this.sessions.undoShutdown(session.id)
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.answerShutdownRequester(session, msg.requestId, raw)
        break
      }
      case 'device:ready': {
        // The one inbound member whose `sessionId` is declared optional, and it is a reasoned deferral
        // rather than an oversight — see `DeviceReady`. So this is a real guard, not a dropped `!`:
        // an agent that omits it resolves no session here, exactly as before.
        if (msg.sessionId === undefined) break
        // Correlated only: a replay or an old agent's id-less ready answers no tracked boot.
        this.settleBoot(msg.sessionId, msg.requestId)
        const session = this.sessions.get(msg.sessionId)
        if (!session) break
        const facts = readyFacts(raw)
        // Anything other than a warm ready: the device came up from off, possibly after something outside tapflow shut
        // it down (Simulator.app, DeviceHub, a crash), and iOS's zombie recovery erases on the way. An agent that does
        // not say is counted as cold, which costs a reinstall and nothing worse. Handled before the ready is forwarded,
        // so the install the viewer sends in answer to it already meets no record.
        // `pendingInstall` is left: every client installs after a ready, so none is in flight across a cold boot, and one
        // that were would settle itself with its own done or error.
        if (facts.cold !== false) {
          session.installed = undefined
          // An install an agent drop left unanswered went to the device before it was off: its success no longer says
          // the app is there.
          this.forgetLandingInstalls(session.id)
        }
        // The steps were taken on a device that has since been off; replaying them would start somewhere else.
        if (facts.cold !== false) this.captures.seal(session.id)
        if (facts.serviceTier !== undefined) this.sessions.setDeviceServiceTier(session.id, facts.serviceTier)
        this.settleLastBoot(session, msg.requestId, facts.cold)
        this.gateEvent({ kind: 'ready', hostKey: hostKeyOf(session), sessionId: session.id, cold: facts.cold })
        this.sessions.updateDeviceStatus(session.id, 'booted')
        this.sessions.setReadySent(session.id, true)
        // Again on every ready: an agent that restarted has lost the watch, and one that did not changes nothing.
        this.syncAppLogWatch(session, { resend: true })
        // A boot sets observation by what it was sent, after any `capture:observe` that reached the agent while it ran: an
        // `off` from a holder that left mid-boot, an `on` sent after the boot. Put right once, to the last of those (pre-PR
        // review). Only that boot's own ready reads its snapshot, and only an MCP holder's word moves it: a person's
        // observation is the boot's decision, and a Verify's pause would otherwise turn it off with nothing to turn it
        // back on (CodeRabbit, #1243).
        const atBoot = session.bootArmed && session.bootArmed.requestId === msg.requestId ? session.bootArmed : undefined
        if (atBoot?.said !== undefined && atBoot.said !== atBoot.sent && hasCapability(session.agentCapabilities, 'capture-observe')) {
          this.sendTo(session.agentSocket, { type: 'capture:observe', sessionId: session.id, requestId: randomUUID(), payload: { on: atBoot.said } })
        }
        if (atBoot) session.bootArmed = undefined
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        this.forwardToWatchers(session.id, raw)
        break
      }
      case 'app:log:run':
      case 'app:log': {
        if (msg.watchId !== undefined) {
          const session = this.sessions.get(msg.sessionId)
          const watch = this.appLogWatches.get(msg.sessionId)
          if (session?.agentSocket !== ws || watch?.watchId !== msg.watchId || isAiClientKind(session.holderKind)) break
          const browserSocket = session.browserSocket
          if (browserSocket?.readyState !== WebSocket.OPEN) break
          // A run boundary is tens of bytes and never dropped: losing an `exited` would join two runs into one.
          if (msg.type === 'app:log' && browserSocket.bufferedAmount >= APP_LOG_BACKPRESSURE_BYTES) {
            watch.onDrop()
            break
          }
          browserSocket.send(JSON.stringify(raw))
          break
        }
        if (msg.type !== 'app:log') break
        const session = this.sessions.get(msg.sessionId)
        const launch = this.appLogLaunches.get(msg.sessionId)
        if (session?.agentSocket !== ws || !launch || launch.requestId !== msg.launchId || launch.holder !== session.browserSocket) break
        const browserSocket = session.browserSocket
        if (browserSocket?.readyState !== WebSocket.OPEN) break
        if (browserSocket.bufferedAmount >= APP_LOG_BACKPRESSURE_BYTES) {
          launch.onDrop()
          break
        }
        browserSocket.send(JSON.stringify(raw))
        break
      }
      case 'app:install-done':
      case 'app:install-error':
      case 'app:launch-done':
      case 'app:launch-error':
      case 'open-url:done':
      case 'open-url:error':
      case 'app:clear-state-done':
      case 'app:clear-state-error':
      case 'device:keyboard-set-done':
      case 'device:keyboard-set-error':
      case 'device:run-reset-done':
      case 'device:run-reset-error':
      case 'input:type-done':
      case 'input:type-error':
      case 'input:done':
      case 'input:error':
      case 'keyboard:toggled': {
        let landsAs: InstalledBuild | undefined
        if (msg.type === 'app:install-done' || msg.type === 'app:install-error') {
          const tracked = this.releaseInFlightInstall(msg.sessionId, msg.requestId, ws)
          // Only the session's own agent answers an install: another socket's reply would reach the requester as its outcome.
          if (!tracked && this.sessions.get(msg.sessionId)?.agentSocket !== ws) break
          landsAs = tracked?.landsAs
          if (tracked?.deleted) {
            // The requester was answered at the delete. A capture still learns the install ended: iOS removed the old
            // app first, so the screen is no longer the one the install started on.
            const deletedFor = this.sessions.get(msg.sessionId)
            if (deletedFor) this.captures.noteAppDone(deletedFor.id, captureHolder(deletedFor), msg.requestId)
            break
          }
        }
        const session = this.sessions.get(msg.sessionId)
        // An error is a refusal unless it says the input may have landed: `unconfirmed`, or a reason this relay does not
        // know, which protocol's rule reads the same way (a newer agent). That one records no ack, so its outcome stays
        // unknown and Match replays it rather than skipping it as refused (#1398's follow-up).
        if (session && (msg.type === 'input:done' || msg.type === 'input:error' || msg.type === 'input:type-done' || msg.type === 'input:type-error')
          && !(msg.type.endsWith('error') && mayHaveLanded(raw['reason']))) {
          this.captures.recordAck(session.id, captureHolder(session), msg.requestId, msg.type.endsWith('-done') || msg.type === 'input:done')
        }
        // A failed install counts too: iOS removes the old app first, so the screen it leaves is the home screen.
        if (session && (msg.type === 'app:install-done' || msg.type === 'app:install-error' || msg.type === 'app:launch-done' || msg.type === 'app:clear-state-done')) {
          this.captures.noteAppDone(session.id, captureHolder(session), msg.requestId)
        }
        if (session && (msg.type === 'app:install-done' || msg.type === 'app:install-error')) {
          const reason = typeof raw['message'] === 'string' ? raw['message'] : undefined
          this.settleInstall(session, msg.requestId, msg.type === 'app:install-done', reason, landsAs)
        }
        // Answered, so a rebind has nothing left to answer for it.
        if (msg.type === 'device:keyboard-set-done' || msg.type === 'device:keyboard-set-error' || msg.type === 'device:run-reset-done' || msg.type === 'device:run-reset-error') {
          this.settleBoot(msg.sessionId, msg.requestId)
        }
        if (session?.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        break
      }
      // Bound to the session's own agent socket, unlike the replies above: this payload
      // lands on the viewer's host OS clipboard, so a second agent (another Mac on the
      // same relay) must not be able to address someone else's session.
      // Bound to the session's own agent socket for the same reason clipboard is: this reply says
      // whether a **specific tester's** device is on the network, and a second agent must not be
      // able to tell that tester's viewer something about it.
      case 'network:state':
      case 'network:error':
      case 'clipboard:data':
      case 'clipboard:write-done':
      case 'clipboard:error': {
        const session = this.sessions.get(msg.sessionId)
        if (session?.agentSocket !== ws) break
        if (msg.type === 'network:state') {
          // Only the envelope of an agent frame is checked, so the payload is read as anything.
          const said = (raw['payload'] ?? {}) as { offline?: unknown; reason?: unknown }
          // A state the agent could not confirm places nothing: the offline it carries may be the one asked for.
          const offline = typeof said.offline === 'boolean' && said.reason !== 'state-unconfirmed' ? said.offline : undefined
          if (offline !== undefined) session.networkOffline = offline
          this.captures.recordNetwork(session.id, captureHolder(session), offline, msg.requestId)
        }
        // A `network:error` records no ack: the switch may have half landed, so the step replays (`mayHaveLanded`).
        if (session.browserSocket?.readyState === WebSocket.OPEN) {
          session.browserSocket.send(JSON.stringify(raw))
        }
        break
      }

      // ── Browser → Agent ────────────────────────────────────────────────────
      //
      // These two shared one fall-through clause. Separated because the sharing is the trap for
      // whoever adds the door gate: a correlator check written into a shared body would gate
      // `device:shutdown` too, and the relay originates that message with no id — so the dashboard's
      // three id-less senders and the relay's own idle timer would stop reaching the agent, silently, in the
      // one direction no reply reports. That gate is a schema now and cannot be written into a case at
      // all, which is what makes the trap unreachable rather than merely avoided.
      case 'device:boot': {
        // The door gate that stood here is now the schema: `device:boot` declares `sessionId` and
        // `requestId` required, and the parser rejects an absent **or empty** one before this case is
        // reached. The policy it enforced is unchanged and its reason still holds — both things the
        // relay could do with an id-less boot are downstream of here (forward it, or answer it with a
        // `device:boot-error`), so gating only one of them would leave the guarantee resting on
        // whichever branch was not gated.
        //
        // A boot the agent never receives leaves the viewer on "Waiting for first frame…" with nothing
        // said, and the reasons it might not arrive are worth telling apart: `bootDevice` is the first
        // call an MCP caller makes, so reporting a stale session id as a dead Mac sends the reader after
        // the wrong problem. `dispatchTarget` decides which of the four it is.
        //
        // **The relay is a producer of this reply, so it echoes the correlator itself.** An MCP caller
        // that receives this diagnosis uncorrelated reads it as unsolicited and waits out its deadline —
        // the diagnosis arrives and is discarded. That defect shipped twice from agent code
        // (`open-url:error`, then `clipboard:error`); here the producer is the relay, where
        // `correlatedRequestsGated` cannot see it because the field is optional.
        this.handleBoot(ws, msg)
        break
      }
      case 'device:lease': {
        this.handleLease(ws, msg)
        break
      }
      case 'device:shutdown': {
        // Deliberately **un**correlated: the relay sends this itself from the idle timer, with no browser and
        // no id behind it, so a correlator cannot be required and an absent one is not an error.
        //
        // Addressing used to have no gate either, on the grounds that an unaddressed shutdown resolves no
        // session and is dropped by the miss, so a gate would buy only its log. That reasoning is now moot
        // rather than wrong: the schema declares `sessionId` required, so the parser refuses the frame and
        // the log it would have bought is the one `logInboundRejection` writes.
        //
        // **`reachableTargetWithoutOwnership`, not `dispatchTarget`** — that clause is #527, and its blocker is in
        // the dashboard, not here. What this fixes is the other half: until #542 this case resolved the
        // session inline and dropped the frame when it could not, making it the only browser-originated
        // command the relay never answers. `mcp-server`'s `shutdownDevice` waits 30s on `device:shutdown-done`
        // and then reports `Request timed out` with no cause, which is the silence, not a diagnosis.
        const session = this.sessions.get(msg.sessionId)
        // A watcher's gate comes first: `mayShutDown` passes anyone while the session is unheld, and the
        // holder's reconnect grace is exactly that — so a watch page closing at that moment would power
        // off the device an agent is in the middle of testing.
        if (session && this.sessions.isWatching(ws, session.id)) {
          this.sendTo(ws, {
            type: 'device:shutdown-error',
            sessionId: msg.sessionId,
            ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
            message: 'This connection is watching the session and cannot shut its device down.',
          })
          break
        }
        if (session && !this.mayShutDown(ws, session)) {
          this.sendTo(ws, {
            type: 'device:shutdown-error',
            sessionId: msg.sessionId,
            ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
            message: ownershipRefusal(session),
          })
          break
        }
        const target = this.reachableTargetWithoutOwnership(msg.sessionId)
        if (!target.ok) {
          // Echoed, and the relay is the producer — the same obligation `device:boot-error` carries and for
          // the same reason: an MCP caller that receives a diagnosis uncorrelated reads it as unsolicited
          // and waits out the deadline anyway, so the answer arrives and is discarded. `requestId` is
          // optional on both sides here, so an absent one stays absent rather than being invented.
          this.sendTo(ws, {
            type: 'device:shutdown-error',
            sessionId: msg.sessionId,
            ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
            message: target.message,
          })
          break
        }
        // **The device is the session's, never the frame's.** The gates above judge `sessionId` alone, and the agent
        // acts on `payload.deviceId`: a caller allowed to shut down its own session could otherwise name another
        // device on the same agent, held by someone else, and power it off.
        if (msg.payload.deviceId !== target.session.deviceId) {
          this.sendTo(ws, {
            type: 'device:shutdown-error',
            sessionId: msg.sessionId,
            ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
            message: DEVICE_NOT_SESSIONS,
          })
          break
        }
        this.rememberShutdownRequester(ws, target.session.id, msg.requestId)
        // Here and not at the top: a refused shutdown ends nobody's wait (#1087).
        this.sessions.noteShutdown(target.session.id, { user: this.userOf(ws), label: this.holderLabel(ws), name: this.personName(ws) })
        // The dashboard shuts the device down on Back and when it unmounts, and that cancels the countdown the wait would
        // have ended on — so the capture ends here, not only when the countdown runs out.
        this.captures.seal(target.session.id)
        this.appLogLaunches.delete(target.session.id)
        target.session.agentSocket.send(JSON.stringify(msg))
        break
      }
      // Door checks, one policy per request: an uncorrelatable request is not forwarded, not rebuilt and
      // not answered, because every reply these produce declares `requestId` as required.
      case 'app:install': this.handleBrowserAppInstall(ws, msg); break
      case 'app:launch':  this.handleBrowserAppLaunch(ws, msg); break
      case 'open-url': {
        // **At the door, before either branch.** A correlator is required on this request, and the
        // relay has two things it could do with one that lacks it — forward it, or answer it — so
        // putting the check inside one branch means having two policies. A first draft did exactly
        // that: it refused to *answer* without an id while still *forwarding* without one, which
        // leaves the whole guarantee resting on the receiving agent. Both in-repo agents drop it, but
        // an agent that predates this field would execute the request and reply uncorrelated, and
        // then nothing downstream can attribute the reply.
        //
        // **The check is the validator now**, and the argument for it is unchanged. It read "here rather
        // than in a validator because this is one required field on one message"; #444 built the
        // validator, and the schema for `open-url` demands the correlator before this case is reached.
        //
        // Dropping is still the only honest answer: `open-url:error` requires the correlator too, so
        // answering would mean shipping a frame that violates its own declaration — `JSON.stringify`
        // erases the absent key, every correlating consumer discards the result, and "agent offline"
        // becomes a caller waiting out its full deadline. That was the first draft's other half,
        // `requestId: msg.requestId!` — an assertion in an *outbound* frame, unlike the inbound
        // `sessionId!` this file used to carry, which fed a read whose miss still produced a visible
        // error. Neither exists any more.
        const target = this.dispatchTarget(ws, msg.sessionId)
        if (target.ok) {
          target.session.agentSocket.send(JSON.stringify(msg))
          this.captures.recordInput(target.session.id, captureHolder(target.session), msg)
          // No URL: a deep link can carry a token, and watchers are the whole team.
          this.tellWatchersAction(msg.sessionId, { kind: 'open-url' })
        } else {
          this.sendTo(ws, {
            type: 'open-url:error',
            sessionId: msg.sessionId,
            requestId: msg.requestId,
            message: target.message,
          })
        }
        break
      }
      case 'app:clear-state': {
        // Verbatim forward like `open-url`, so the correlator rides for free; the door check and the echo
        // are the same two lines.
        const target = this.dispatchTarget(ws, msg.sessionId)
        if (target.ok) {
          this.appLogLaunches.delete(target.session.id)
          target.session.agentSocket.send(JSON.stringify(msg))
          this.captures.recordInput(target.session.id, captureHolder(target.session), msg)
          this.tellWatchersAction(msg.sessionId, { kind: 'clear-state' })
        } else {
          this.sendTo(ws, {
            type: 'app:clear-state-error',
            sessionId: msg.sessionId,
            requestId: msg.requestId,
            message: target.message,
          })
        }
        break
      }
      case 'device:keyboard-set': {
        // Forwarded like `app:clear-state`. Not a person's input, so neither the capture nor a watcher hears of it: a
        // replay sets it before it starts, and a watcher sees the app launch that follows.
        const target = this.dispatchTarget(ws, msg.sessionId)
        if (target.ok && hasCapability(target.session.agentCapabilities, 'keyboard-set')) {
          this.rememberBoot(msg.sessionId, msg.requestId, target.session.agentSocket, 'device:keyboard-set-error')
          target.session.agentSocket.send(JSON.stringify(msg))
        } else {
          this.sendTo(ws, {
            type: 'device:keyboard-set-error',
            sessionId: msg.sessionId,
            requestId: msg.requestId,
            message: target.ok ? 'This device\'s agent cannot set its keyboard language' : target.message,
            ...(target.ok ? { reason: 'unsupported' as const } : {}),
          })
        }
        break
      }
      case 'device:run-reset': {
        // Forwarded like `device:keyboard-set` (#1139). Only the holder: it wipes device-wide state — the keychain and
        // every app's privacy grants — which `dispatchTarget`'s ownership check already limits to them. Not recorded in
        // the capture (a replay holds it paused), and shown to watchers as the app being cleared when it names one.
        const target = this.dispatchTarget(ws, msg.sessionId)
        if (target.ok && hasCapability(target.session.agentCapabilities, 'run-reset')) {
          this.rememberBoot(msg.sessionId, msg.requestId, target.session.agentSocket, 'device:run-reset-error')
          // iOS uninstalls the apps and installs them again, and an install that fails leaves none: the record must
          // not answer the next install as already done, as a run reset's boot does not (pre-PR review of #1139).
          if (msg.payload.apps.length > 0) this.forgetInstall(target.session, 'The device is being reset')
          target.session.agentSocket.send(JSON.stringify(msg))
          if (msg.payload.apps.length > 0) this.tellWatchersAction(msg.sessionId, { kind: 'clear-state' })
        } else {
          this.sendTo(ws, {
            type: 'device:run-reset-error',
            sessionId: msg.sessionId,
            requestId: msg.requestId,
            message: target.ok ? 'This device\'s agent cannot reset it the way a run does' : target.message,
            ...(target.ok ? { reason: 'unsupported' as const } : {}),
          })
        }
        break
      }
      case 'session:stream': {
        // Video recording through MCP (#1065): the holder turns its own stream frames on while it
        // records and off after, instead of the join-time `stream: false` deciding for the whole
        // session. Relay-local, so ownership is the whole gate: an agent that is away has nothing
        // to refuse, and the setting stands for when it comes back. Watchers are unaffected.
        const session = this.sessions.get(msg.sessionId)
        if (!session || !this.ownsSession(ws, session)) {
          this.sendTo(ws, {
            type: 'session:stream-error', sessionId: msg.sessionId, requestId: msg.requestId,
            message: session ? ownershipRefusal(session) : 'Session not found',
          })
          break
        }
        const changed = this.sessions.setHolderStream(msg.sessionId, msg.payload.on)
        // A turn-on asks for an IDR, as a re-join does, so the holder's first frames include one a
        // decoder (or a recording) can start from. Only on a change, and only while a stream is
        // announced: a repeat `on` would spend the throttle window a watcher's request needs.
        if (changed && msg.payload.on && session.readySent) this.idrRequester(session.id)()
        this.sendTo(ws, { type: 'session:stream-done', sessionId: msg.sessionId, requestId: msg.requestId, on: session.holderStream })
        break
      }
      case 'capture:observe': {
        // MCP Flow Capture (L6a): an MCP holder arms record-time observation for its own touches, with no boot (a
        // device it picks up may be running already). Only the holder, and only an MCP one: a person's dashboard is
        // armed by the boot's `observed`, and a flow run is never observed. The relay keeps no observation: it passes
        // each one for a touch this holder sent back to it (`handleCaptureTouched`).
        const target = this.dispatchTarget(ws, msg.sessionId)
        // An `off` from the holder is kept even while its agent is away: the agent coming back must not be armed again
        // for a capture its client ended (pre-PR review).
        const held = this.sessions.get(msg.sessionId)
        if (!target.ok && !msg.payload.on && held?.observe && this.ownsSession(ws, held)) this.setObserve(held, undefined)
        if (!target.ok || target.session.holderKind !== 'mcp' || target.session.owner === null) {
          this.sendTo(ws, {
            type: 'capture:observe-error', sessionId: msg.sessionId, requestId: msg.requestId,
            message: target.ok ? 'Only an MCP client can observe its own touches' : target.message,
          })
          break
        }
        const session = target.session
        const owner = target.session.owner
        const observing = hasCapability(session.agentCapabilities, 'capture-observe')
        if (msg.payload.on && observing) {
          // Armed again by the same holder keeps the touches it sent: their observations may still be on the way. Not
          // armed for an agent that cannot take it: its boots would then observe after `observing: false` said they
          // would not, and nothing would turn it off (pre-PR review).
          if (session.observe?.owner !== owner) this.setObserve(session, { owner, sent: [] })
        } else {
          this.setObserve(session, undefined)
        }
        if (observing) {
          session.agentSocket.send(JSON.stringify(msg))
          if (session.bootArmed) session.bootArmed.said = msg.payload.on
        }
        this.sendTo(ws, { type: 'capture:observe-done', sessionId: msg.sessionId, requestId: msg.requestId, observing })
        break
      }
      // ── input, split by whether an ack answers it ──────────────────────────────────────────────
      //
      // These eleven shared one clause until L5c, and the sharing was the trap. Only five of them are
      // answered — the four terminal frames plus `input:type` — so only those five carry a
      // required `requestId`, and a gate written into a shared body would have dropped every opening
      // and move frame with it: no swipe, no pinch, no rotation, and nothing said. Splitting the clause
      // is what makes the gate unable to reach them. `correlatedRequestsGated` resolves fall-through by
      // sharing the next non-empty body, so it would have read one gate as covering all eleven.
      case 'input:touch:start':
      case 'input:touch:move':
      // A terminal frame, but unanswered: the client sending it is leaving the session (#1115).
      case 'input:touch:cancel':
      case 'input:pinch:start':
      case 'input:pinch:move':
      case 'input:rotate':
      case 'input:posture':
      case 'input:keyboard:toggle': {
        // No ack, so no correlator to check and nothing to answer. An unowned frame is dropped rather
        // than refused for the same reason: there is no waiter to tell.
        //
        // These carry no correlator by declaration, so nothing was ever gated on one here — and the
        // address is now the schema's business rather than this clause's. What the split still buys is
        // unchanged and is the reason it exists: a correlator gate written into a shared body would have
        // reached these eight as well, dropping every opening and move frame with the answered five.
        this.forwardUnacked(ws, msg)
        break
      }
      case 'input:touch:end':
      case 'input:pinch:end':
      case 'input:key':
      case 'input:button':
      case 'input:type': {
        // One policy at the door, as for the app commands: an uncorrelatable request is not forwarded and
        // not answered, because every reply it could produce declares `requestId` required.
        this.handleAckedInput(ws, msg)
        break
      }
      // Kept out of the input:* chain above: these need their own error type, and the caller
      // is waiting on a bounded deadline, so an undeliverable request fails now rather than
      // hanging until the browser gives up.
      case 'clipboard:read':
      case 'clipboard:write': {
        // Not part of this layer's pair set — clipboard has carried a required `requestId` since it was
        // written — but it had the identical defect, and leaving it would make this layer's claim of one
        // policy at the door false the moment it landed. It answered with `requestId: msg.requestId!`,
        // which is a **write into an outbound frame**: `JSON.stringify` erases the absent key and ships a
        // `clipboard:error` whose required correlator is missing, which `useClipboardBridge` discards on
        // `if (!msg.requestId) return` — so "agent offline" became the caller waiting out its budget.
        // Removed once already in `e98abd4`, for `open-url`, and still here.
        // Ownership matters most here of all of them: a `clipboard:write` from a socket that does not hold
        // the session pastes its text into someone else's device, and a `clipboard:read` presses the copy
        // or cut chord on it — and the reply routes to the session's own browser, so the payload lands on
        // **that** tester's host OS clipboard. The agent-side mirror of this check has been here since the
        // bridge was written, with the reason beside it; the browser side had none.
        const clip = this.dispatchTarget(ws, msg.sessionId)
        if (clip.ok) {
          clip.session.agentSocket.send(JSON.stringify(msg))
          this.captures.recordInput(clip.session.id, captureHolder(clip.session), msg)
        } else if (ws.readyState === WebSocket.OPEN) {
          this.sendTo(ws, {
            type: 'clipboard:error', sessionId: msg.sessionId, requestId: msg.requestId, message: clip.message,
          })
        }
        break
      }
      // Ownership is not decoration here: taking a device off the network is the most disruptive
      // thing a non-holder could do to someone else's session short of shutting it down, and unlike
      // a shutdown it leaves the device *looking* fine. `dispatchTarget` rather than the weaker
      // `reachableTarget` `device:shutdown` uses — there is no teardown race to accommodate.
      case 'network:set': {
        const net = this.dispatchTarget(ws, msg.sessionId)
        // An agent without it drops the frame, and the asker waits its whole deadline and then has to take the device as
        // possibly switched.
        if (net.ok && !hasCapability(net.session.agentCapabilities, 'network-control')) {
          this.sendTo(ws, {
            type: 'network:error', sessionId: msg.sessionId, requestId: msg.requestId, reason: 'unsupported',
            message: 'The agent on this device\'s Mac cannot switch the network. Update tapflow there.',
          })
        } else if (net.ok) {
          net.session.agentSocket.send(JSON.stringify(msg))
          this.captures.recordInput(net.session.id, captureHolder(net.session), msg)
        } else if (ws.readyState === WebSocket.OPEN) {
          this.sendTo(ws, {
            type: 'network:error', sessionId: msg.sessionId, requestId: msg.requestId, message: net.message,
          })
        }
        break
      }
    }
  }

  private handleAgentResources(ws: WebSocket, msg: Inbound<'agent:resources'>): void {
    this.sessions.setResources(ws, msg.resources)
    const first = this.sessions.getAllByAgentSocket(ws)[0]
    if (first) {
      this.gateEvent({ kind: 'sample', hostKey: hostKeyOf(first), cpuPercent: msg.resources.cpuPercent })
      // No reading is not "normal": an agent that cannot read pressure, beside one that can, would clear it every 5 s.
      const pressure = msg.resources.memoryPressure
      if (pressure !== undefined) this.gateEvent({ kind: 'pressure', hostKey: hostKeyOf(first), critical: pressure === 'critical' })
    }
    const agentName = first?.agentName
    if (agentName) {
      const buf = this.resourceBuffers.get(agentName) ?? { cpu: [], mem: [] }
      buf.cpu.push(msg.resources.cpuPercent)
      buf.mem.push((msg.resources.memUsedMB / msg.resources.memTotalMB) * 100)
      this.resourceBuffers.set(agentName, buf)
    }
  }

  // Removes an agent socket's sessions + resources and rejects its in-flight
  // screenshot / ui-tree requests. Shared by socket close and re-register
  // eviction. Returns true if `ws` had agent sessions.
  /**
   * Every message the relay *originates* goes through here. The union checks the shape where the
   * literal is written — a mistyped `type`, a missing field or one that does not belong are all
   * compile errors — and the readyState guard replaces the check that was repeated (and sometimes
   * omitted) at each call site.
   *
   * Messages the relay merely *forwards* do not use this: they are re-serialised unchanged, so
   * they keep their inbound type and there is nothing new to check.
   */
  private rememberShutdownRequester(ws: WebSocket, sessionId: string, requestId: string | undefined): void {
    // The idle timer's shutdown and the dashboard's teardown carry no id, and nobody waits on either.
    if (requestId === undefined) return
    const key = shutdownRequesterKey(sessionId, requestId)
    const prior = this.shutdownRequesters.get(key)
    if (prior) clearTimeout(prior.timer)
    // Bounds an entry an older agent will never answer — it has no failure reply to send.
    const timer = setTimeout(() => this.shutdownRequesters.delete(key), SHUTDOWN_REQUESTER_TTL_MS)
    this.shutdownRequesters.set(key, { sessionId, requestId, ws, timer })
  }

  /** Hands the agent's answer to whoever asked for it, when that is not the holder — who already has it. */
  private answerShutdownRequester(session: Session, requestId: string | undefined, raw: Readonly<Record<string, unknown>>): void {
    if (requestId === undefined) return
    const key = shutdownRequesterKey(session.id, requestId)
    const entry = this.shutdownRequesters.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    this.shutdownRequesters.delete(key)
    // Compared now rather than at dispatch: a caller that has joined since holds the session, and was sent
    // this a line ago.
    if (entry.ws === session.browserSocket) return
    if (entry.ws.readyState === WebSocket.OPEN) entry.ws.send(JSON.stringify(raw))
  }

  /**
   * The session is being removed, so an answer from its agent — if one ever comes — is dropped at
   * `sessions.get`. `message` null settles in silence; otherwise a caller that never joined is told.
   */
  private settleShutdownRequesters(session: Session, message: string | null): void {
    for (const [key, entry] of this.shutdownRequesters) {
      if (entry.sessionId !== session.id) continue
      clearTimeout(entry.timer)
      this.shutdownRequesters.delete(key)
      if (message === null || entry.ws === session.browserSocket) continue
      this.sendTo(entry.ws, { type: 'device:shutdown-error', sessionId: session.id, requestId: entry.requestId, message })
    }
  }

  private forgetShutdownRequesters(ws: WebSocket): void {
    for (const [key, entry] of this.shutdownRequesters) {
      if (entry.ws !== ws) continue
      clearTimeout(entry.timer)
      this.shutdownRequesters.delete(key)
    }
  }

  private sendTo(socket: WebSocket, msg: RelayOutbound): void {
    if (socket.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify(msg))
  }

  private trySendTo(socket: WebSocket, msg: RelayOutbound): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false
    this.sendTo(socket, msg)
    return true
  }

  /**
   * Settle every in-flight screenshot / UI-tree request belonging to these sessions. Both callers
   * are moments where the agent that was going to answer them no longer exists — it disconnected,
   * or it restarted and its session moved to the new process. Left alone these reject on their own
   * timeout, minutes later, having told the caller nothing in between.
   */
  private rejectPending(sessionIds: Set<string>, reason: string): void {
    // An install in flight goes too, and here rather than at one caller: a restart that replaces the socket rebinds
    // without passing through the hold. `installed` stays — the app is still on the device. Its `installsInFlight`
    // entry stays as well: the agent may still finish it, and the entry ends with its reply or the session.
    for (const id of sessionIds) {
      const session = this.sessions.get(id)
      if (!session) continue
      // The agent may still finish it, and its success should still record what is on the device.
      const pending = session.pendingInstall
      const entry = pending && this.installsInFlight.get(this.installKey(id, pending.requestId))
      if (pending && entry && !entry.deleted) entry.landsAs = { buildId: pending.buildId, filePath: pending.filePath }
      this.dropPendingInstall(session, reason)
    }
    for (const pendings of [this.pendingScreenshots, this.pendingUITrees, this.pendingReaches]) {
      for (const [reqId, pending] of pendings.entries()) {
        if (!sessionIds.has(pending.sessionId)) continue
        clearTimeout(pending.timer)
        pendings.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
  }

  /**
   * The `session:start` resource gate's reading of a session's Mac, before the per-join memory exemption.
   * One reading for the gate and the device listing, so the dashboard's Mac card shows what a join would meet
   * rather than a threshold of its own (the card used to recompute 80 % and block on it, which disagreed with the
   * relay as soon as the relay grew exceptions). Null when the agent has sent no sample, or is away — its last
   * sample is the dead socket's, and an overloaded Mac is a common reason to restart an agent: fail open.
   *
   * While a boot holds this Mac's slot the CPU is that boot's, and the boot gate already decides when the next one
   * may start. A join is not a boot: refusing it would lock a person out of a device that is already up for the
   * 30–90 s the boot takes to settle.
   */
  private resourceLoad(session: Session): { cpuOver: boolean; memOver: boolean; over: boolean } | null {
    if (session.agentSocket.readyState !== WebSocket.OPEN) return null
    const resources = this.sessions.getResources(session.agentSocket)
    if (!resources) return null
    const cpuOver = resources.cpuPercent > RESOURCE_THRESHOLD && !this.bootGate.isBooting(hostKeyOf(session))
    const memOver = (resources.memUsedMB / resources.memTotalMB) * 100 > RESOURCE_THRESHOLD
    return { cpuOver, memOver, over: cpuOver || memOver }
  }

  /**
   * What a person picking one of this agent's devices would meet, summarised for the Mac card. The same reading
   * `handleSessionStart` applies, with its memory exemption: a person rejoining a device the relay has up
   * (`readySent`) is not held to memory, so memory alone blocks the Mac only when there is no such device.
   */
  private macAdmission(group: Session[]): MacAdmission {
    const load = this.resourceLoad(group[0]!)
    const memOver = load?.memOver ?? false
    return {
      booting: this.bootGate.isBooting(hostKeyOf(group[0]!)),
      overloaded: (load?.cpuOver ?? false) || (memOver && !group.some((s) => s.readySent)),
      memoryRefuses: memOver ? group.filter((s) => !s.readySent).map((s) => s.deviceId) : [],
    }
  }

  private gateEvent(ev: GateEvent): void {
    this.applyGate(this.bootGate.onEvent(ev))
  }

  /** Carry out what the boot gate decided, then wake it at its next deadline. */
  private applyGate(effects: Effect<HeldBoot>[]): void {
    for (const fx of effects) {
      switch (fx.kind) {
        case 'deliver':
          this.forwardBoot(fx.message)
          break
        case 'refuse':
          this.sendTo(fx.message.ws, {
            type: 'device:boot-error', sessionId: fx.sessionId, requestId: fx.requestId, reason: fx.reason,
            message: BOOT_REFUSAL_MESSAGES[fx.reason],
          })
          break
        case 'waiting':
          this.sendTo(fx.message.ws, { type: 'device:boot-waiting', sessionId: fx.sessionId, requestId: fx.requestId, until: fx.until, reason: fx.reason })
          break
        case 'withdraw':
          this.sendTo(fx.message.ws, {
            type: 'device:boot-error', sessionId: fx.sessionId, requestId: fx.requestId,
            message: fx.why === 'replaced'
              ? 'Replaced by a newer boot request for this session'
              : 'The viewer left while this boot was waiting its turn on this Mac',
          })
          break
        case 'log':
          logger.info(`boot gate: ${fx.event} on ${fx.hostKey}${fx.sessionId ? ` (session ${fx.sessionId})` : ''}`)
          break
        default: {
          const never: never = fx
          throw new Error(`unhandled boot gate effect ${JSON.stringify(never)}`)
        }
      }
    }
    if (this.bootGateTimer) { clearTimeout(this.bootGateTimer); this.bootGateTimer = null }
    const next = this.bootGate.nextDeadline()
    if (next !== null && !this.stopping) {
      this.bootGateTimer = setTimeout(() => {
        this.bootGateTimer = null
        this.applyGate(this.bootGate.tick())
      }, Math.max(0, next - Date.now()))
    }
  }

  /**
   * Send a boot the gate let through. **Resolved again here** even when the gate answered at once: a held boot can
   * have outlived its holder's ownership or its agent, and one path for both keeps the two from drifting. A boot
   * that can no longer go is answered, and the gate is told so the slot it was given is not held for nothing.
   */
  private forwardBoot({ ws, msg, cost, booterClass }: HeldBoot): void {
    const boot = this.dispatchTarget(ws, msg.sessionId)
    if (!boot.ok) {
      this.sendTo(ws, { type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId, message: boot.message })
      this.gateEvent({ kind: 'boot-error', sessionId: msg.sessionId, requestId: msg.requestId })
      return
    }
    if (cost === 'cold') {
      const s = boot.session
      // A boot still out keeps the value from before it: `prev` may itself be absent, which is the answer, not a gap.
      s.lastBootPending = { requestId: msg.requestId, prev: s.lastBootPending ? s.lastBootPending.prev : s.lastBoot }
      s.lastBoot = { booterClass, at: Date.now() }
    }
    // Tracked by the socket it actually goes to (#885): a rebind invalidates only the boots
    // tied to the replaced socket, so a boot dispatched after the rebind stays answerable.
    this.rememberBoot(msg.sessionId, msg.requestId, boot.session.agentSocket)
    this.sessions.noteBootSent(msg.sessionId)
    // `=== 'full-erase'`, never truthy: the dashboard sends `app-only` on every boot, which erases nothing.
    if (msg.payload.resetMode === 'full-erase' || msg.payload.runReset) this.forgetInstall(boot.session, 'The device is being reset')
    // A person's boot that waited at the gate goes to whoever holds the device now: an MCP holder that took it meanwhile
    // decides by its own arming, not by the recording the boot was received under (CodeRabbit, #1243).
    if (boot.session.holderKind === 'mcp') (msg.payload as Record<string, unknown>)['observed'] = this.mcpArmed(boot.session)
    // What this boot will set — the `observed` it carries, a person's recording included — so its own ready, by
    // `requestId` and not an earlier boot's late one, can put right an MCP arming that changed while it ran
    // (`device:ready`). Here, where the boot goes: one refused never reaches the agent and must not replace the snapshot
    // of one that did (CodeRabbit, #1243).
    boot.session.bootArmed = { requestId: msg.requestId, sent: (msg.payload as Record<string, unknown>)['observed'] === true }
    // The parse product, so a key a viewer appended from devtools is gone before the agent sees it.
    boot.session.agentSocket.send(JSON.stringify(msg))
  }

  private bootKey(sessionId: string, requestId: string): string {
    return `${sessionId} ${requestId}`
  }

  /** Record a boot, or another request a rebind strands, against the agent socket it was dispatched to. The door
   *  guarantees both ids. */
  private rememberBoot(sessionId: string, requestId: string, agentSocket: WebSocket, errorType: PendingErrorType = 'device:boot-error'): void {
    const key = this.bootKey(sessionId, requestId)
    // Replacing, not doubling: a client never reuses a correlator, but forgetting the old timer
    // here is what keeps a replaced entry from firing after its successor was settled.
    this.forgetBoot(key)
    const timer = setTimeout(() => this.forgetBoot(key), this.pendingBootTtlMs)
    this.pendingBoots.set(key, { sessionId, requestId, agentSocket, timer, errorType })
  }

  /** The one way an entry leaves: every removal path funnels through here so no timer survives it. */
  private forgetBoot(key: string): void {
    const pending = this.pendingBoots.get(key)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pendingBoots.delete(key)
  }

  /**
   * Drop the tracked boot a correlated reply answers. The key needs no live session: an agent
   * answering after its session was removed still answers that request. An absent `requestId`
   * is not the answer to anything, so it drops nothing.
   */
  private settleBoot(sessionId: string | undefined, requestId: string | undefined): void {
    if (typeof sessionId !== 'string' || typeof requestId !== 'string') return
    this.forgetBoot(this.bootKey(sessionId, requestId))
  }

  /**
   * Answer the tracked boots tied to a replaced agent socket (#885). Called after the
   * `session:rebound` frames are sent, so the client records `needsReboot` first and the error
   * below is classified with the cause attached. Boots dispatched to any other socket — in
   * particular to the new agent after the rebind — are left pending.
   */
  private invalidateBootsFor(oldSockets: Set<WebSocket>): void {
    if (oldSockets.size === 0) return
    for (const [key, pending] of this.pendingBoots.entries()) {
      if (!oldSockets.has(pending.agentSocket)) continue
      this.forgetBoot(key)
      const session = this.sessions.get(pending.sessionId)
      const boot = pending.errorType === 'device:boot-error'
      // The agent that would have answered is gone, so nothing else will settle the record this boot made.
      if (session && boot) this.undoLastBoot(session, pending.requestId)
      // `sendTo` skips a socket that is not OPEN, and a session nobody has joined has no
      // `browserSocket` at all — either way the entry is still gone, so nothing later answers
      // a request nobody holds.
      if (!session?.browserSocket) continue
      this.sendTo(session.browserSocket, {
        type: pending.errorType,
        sessionId: pending.sessionId,
        requestId: pending.requestId,
        message: `session ${pending.sessionId} rebounded to a new agent while this ${boot ? 'boot' : 'request'} was in flight, ` +
          'and that agent never saw this request',
      })
    }
  }

  /**
   * Silently drop the tracked boots of sessions that no longer exist. Their callers were already
   * settled with the better diagnosis (`session:terminated`), so answering as well would send a
   * second failure for the same request. Scoped to the evicted sessions rather than the socket:
   * rebound sessions have already moved off it, and their entries are `invalidateBootsFor`'s to
   * answer, not this one's to drop.
   */
  private forgetEvictedBoots(sessionIds: Set<string>): void {
    for (const [key, pending] of this.pendingBoots.entries()) {
      if (sessionIds.has(pending.sessionId)) this.forgetBoot(key)
    }
  }

  /**
   * The agent's socket went away. Keep its sessions and wait for that agent to come back, instead
   * of ending them here — a restarting agent registers about a second later, and until #426 stage 3
   * the close always won that race, so a restart cost the tester their place.
   *
   * The sessions stay exactly where they are. They are NOT moved to a holding structure of their
   * own: `getAgentSocketsByIdentity` finds the returning agent's previous socket by walking
   * `sessions` and reading `agentSocket`, so a session parked anywhere else is a session that can
   * never be reclaimed.
   *
   * @returns whether this was an agent socket, matching `evictAgentSocket`'s contract — the close
   *   handler uses it to decide whether to keep looking.
   */
  private holdAgentSocket(ws: WebSocket): boolean {
    // Shutting down: nothing is coming back, and arming a timer here would leave it running after
    // `stop()` resolved. Closed by the relay for a credential that is no longer valid: the agent will be
    // refused when it returns, so a hold would only postpone the same end.
    if (this.stopping) return this.evictAgentSocket(ws)
    if (this.revokedSockets.has(ws)) {
      const evicted = this.evictAgentSocket(ws)
      // `evictAgentSocket` keeps the resource entry when there were no sessions to end.
      if (!evicted) this.sessions.removeResources(ws)
      return evicted
    }
    const sessions = this.sessions.getAllByAgentSocket(ws)
    if (sessions.length === 0) {
      // No sessions to hold, but the socket may still own a resource entry — `evictAgentSocket`
      // returns before dropping it in exactly this case.
      this.forgetInstallsForAgent(ws)
      this.sessions.removeResources(ws)
      return false
    }
    // Not held for the window: these were addressed to a process that is gone, and a returning
    // agent is a new one that never saw them. Waiting would only delay the same failure.
    // Their installs stay tracked: an agent that comes back within the window may still finish one, and until then a
    // delete has to see the build as in use.
    this.rejectPending(new Set(sessions.map((s) => s.id)), 'Agent disconnected')

    for (const s of sessions) {
      if (s.browserSocket) this.sendTo(s.browserSocket, { type: 'session:agent-away', sessionId: s.id })
      this.tellWatchers(s.id, { type: 'session:agent-away', sessionId: s.id })
    }
    const timer = setTimeout(() => {
      this.agentHolds.delete(ws)
      // Whatever is still on this socket never got reclaimed. A rebind moves sessions off it, so
      // after a successful one this evicts nothing.
      if (this.evictAgentSocket(ws)) logger.info(`agent did not come back within ${this.agentGraceMs}ms — session(s) ended`)
      // Not inside that branch: `evictAgentSocket` returns before dropping resources when the
      // socket has no sessions left, and the sessions can leave by routes other than a rebind —
      // `session:end` among them. This is the last moment anything holds a reference to the dead
      // socket, so it is the last chance to drop its entry.
      this.sessions.removeResources(ws)
    }, this.agentGraceMs)
    this.agentHolds.set(ws, timer)
    logger.info(`agent socket lost — holding ${sessions.length} session(s) for ${this.agentGraceMs}ms`)
    return true
  }

  /** Stop waiting on a socket, whether or not anything was reclaimed from it. */
  private releaseHold(ws: WebSocket): void {
    const timer = this.agentHolds.get(ws)
    if (!timer) return
    clearTimeout(timer)
    this.agentHolds.delete(ws)
  }

  /**
   * @param cause  `'disconnect'` — the socket closed. `'replaced'` — the same agent re-registered
   *   and this is its previous socket. Only affects the log line: a restart otherwise reads as a
   *   crash followed by a recovery, which is not what happened.
   */
  private evictAgentSocket(ws: WebSocket, cause: 'disconnect' | 'replaced' = 'disconnect'): boolean {
    this.forgetInstallsForAgent(ws)
    const agentSessions = this.sessions.getAllByAgentSocket(ws)
    if (agentSessions.length === 0) return false
    this.rejectPending(new Set(agentSessions.map((s) => s.id)), 'Agent disconnected')
    // Their tracked boots go with them, silently: the `session:terminated` below settles those
    // callers with the better diagnosis. Rebound sessions are not in this set — they moved off
    // this socket — so their boots survive for `invalidateBootsFor` to answer.
    this.forgetEvictedBoots(new Set(agentSessions.map((s) => s.id)))
    // Tell whoever is attached before the session stops existing — after `remove()` the socket
    // reference is gone. Without this the browser keeps a live socket addressed to a sessionId the
    // relay no longer knows, so everything it sends is dropped as unknown and nothing streams back:
    // the tab sits on "Waiting for first frame..." with no explanation (#426).
    //
    // `sendTo` skips a socket that is not OPEN, and a session nobody has joined has no
    // `browserSocket` at all. An attached MCP client does have one and will receive this — and as of
    // #512 it **acts** on it, settling that session's pending requests instead of waiting them out. The
    // clause here used to say the client drops it as unmatched, which was true and was the problem.
    for (const s of agentSessions) {
      if (s.browserSocket) {
        this.sendTo(s.browserSocket, {
          type: 'session:terminated', sessionId: s.id, reason: 'agent-disconnected',
        })
      }
    }
    // After `session:terminated`, so a caller that holds the session is settled by that — it carries the
    // better diagnosis — and only a caller that never joined hears from `settleShutdownRequesters`.
    for (const s of agentSessions) {
      this.settleShutdownRequesters(s, SHUTDOWN_OUTCOME_LOST)
      this.removeSession(s.id)
    }
    this.sessions.removeResources(ws)
    logger.info(cause === 'replaced'
      ? `agent re-registered — ${agentSessions.length} previous session(s) replaced`
      : `agent disconnected — ${agentSessions.length} session(s) ended`)
    return true
  }

  private handleAgentRegister(ws: WebSocket, msg: Inbound<'agent:register'>): void {
    // Re-register from the same Mac (machine id + platform): the old socket's close may not have
    // fired yet after an unclean drop (Wi-Fi loss, sleep) — its TCP teardown lags — which would
    // leave a duplicate, eventually-"Stale" card. Evict the stale agent's sessions and terminate
    // its socket before creating the new ones. Identity is agentId (unique per Mac) when present,
    // else agentName. (Heartbeat backstop for never-reconnecting agents: #313.)
    const identity = msg.agentId ?? msg.agentName
    this.warnLegacyInstaller(identity, msg.capabilities ?? [])
    // Deduplicate first. Everything below is keyed by device id, so a payload naming one device
    // twice would collapse to a single entry in `registeredSessions` while `create()` had already
    // made two sessions — leaving one the agent is never told about. That is the same orphan the
    // rebind exists to prevent, arriving by a different door.
    const devices = [...new Map((msg.devices ?? []).map((d) => [d.id, d])).values()]
    const agent = {
      agentId: msg.agentId, agentName: msg.agentName,
      agentPlatform: msg.platform, agentCapabilities: msg.capabilities,
    }
    this.agentIdentities.set(ws, agent)
    if (identity) this.latestAgentSocket.set(`${identity}\u0000${msg.platform}`, ws)
    // deviceId → the session id kept across the restart. Also the guard that a device is rebound at
    // most once (#426): before rebinding existed, `create()` ran after every old session had been
    // evicted, so one device could not be behind two sessions. It can now, and `list()` does not
    // deduplicate — the second card would name a session the agent has never heard of, which is the
    // symptom this whole change is fixing.
    const rebound = new Map<string, string>()
    // Sockets a rebind actually moved a session off of. Only boots tied to one of these are
    // stranded: a boot dispatched after the rebind below rides the new socket, and the eviction
    // further down must not sweep the entries this set protects (see `forgetEvictedBoots`).
    const reboundOldSockets = new Set<WebSocket>()
    if (identity) {
      for (const old of this.sessions.getAgentSocketsByIdentity(identity, msg.platform)) {
        if (old === ws) continue
        // Before any decision about what to rebind: the eviction below settles this socket either
        // way, so the timer has nothing left to do. Releasing here rather than after a successful
        // rebind also covers the case where nothing is rebound at all — a restart that reports a
        // completely different device list still leaves a timer keyed to a dead socket.
        this.releaseHold(old)
        for (const s of this.sessions.getAllByAgentSocket(old)) {
          if (rebound.has(s.deviceId)) continue
          const device = devices.find((d) => d.id === s.deviceId)
          // The device is gone from this agent's list — unplugged, deleted, renamed away. Leave it
          // for the eviction below, which tells the browser the session ended.
          if (!device) continue
          this.sessions.rebind(s.id, ws, device, agent)
          this.moveInstallsToSocket(s.id, ws)
          this.gateEvent({ kind: 'rebound', sessionId: s.id })
          rebound.set(s.deviceId, s.id)
          reboundOldSockets.add(old)
        }
        // Evict before terminate: the old socket's close fires async, by which point its sessions are
        // gone and its in-flight screenshots would be undiscoverable — reject them here instead.
        // The rebound sessions have already moved off `old`, so this no longer covers them.
        this.evictAgentSocket(old, 'replaced')
        this.explainedCloses.set(old, 'replaced')
        old.terminate()
      }
    }
    // Their in-flight requests are addressed to a process that is gone, and the eviction above can
    // no longer see them. Nothing else would ever settle these.
    // Shutdowns are deliberately not settled here — see `shutdownRequesters` for why they follow the session.
    if (rebound.size > 0) this.rejectPending(new Set(rebound.values()), 'Agent restarted')

    // A device can be back under an agent this session cannot be rebound to — identity is
    // `agentId ?? agentName`, and the upgrade that prompted the restart is often the one that
    // starts sending an agentId. The device is demonstrably present, so holding its old session
    // any longer strands that viewer while someone else picks the very same simulator. End it now
    // and say so, which is what would have happened before the hold existed.
    for (const d of devices) {
      if (rebound.has(d.id)) continue
      for (const s of this.sessions.getAllByDeviceId(d.id)) {
        if (s.agentSocket.readyState === WebSocket.OPEN) continue
        if (s.browserSocket) {
          this.sendTo(s.browserSocket, { type: 'session:terminated', sessionId: s.id, reason: 'agent-disconnected' })
        }
        this.settleShutdownRequesters(s, SHUTDOWN_OUTCOME_LOST)
        this.removeSession(s.id)
      }
    }

    // Only devices without a surviving session get a new one. Passing all of them here is what
    // would produce the duplicate card described above.
    const fresh = devices.filter((d) => !rebound.has(d.id))
    const freshIds = this.sessions.create(ws, fresh, msg.agentName, msg.platform, msg.agentId, msg.capabilities)
    const byDeviceId = new Map(rebound)
    fresh.forEach((d, i) => byDeviceId.set(d.id, freshIds[i]!))
    // Keyed by deviceId, not by position. The old form paired `msg.devices[i]` with `sessionIds[i]`,
    // which only held while every device got a session — now that some are rebound, the arrays have
    // different lengths and index alignment would hand the agent someone else's session id.
    const registeredSessions = devices.map((d) => ({ deviceId: d.id, sessionId: byDeviceId.get(d.id)! }))
    this.sendTo(ws, { type: 'agent:registered', registeredSessions, features: ['device-updates', 'touch-landings', 'touch-missed', 'app-logs', 'app-log-watch'] })

    // After the state is final: the browser answers this with `device:boot` on the same session id.
    for (const sessionId of rebound.values()) {
      const s = this.sessions.get(sessionId)
      // An agent that came back forgot what was armed on its device; the holder that armed it is still here.
      if (s && this.mcpArmed(s) && hasCapability(s.agentCapabilities, 'capture-observe')) {
        this.sendTo(ws, { type: 'capture:observe', sessionId, requestId: randomUUID(), payload: { on: true } })
      }
      if (s?.browserSocket) {
        this.sendTo(s.browserSocket, { type: 'session:rebound', sessionId, capabilities: msg.capabilities ?? [] })
      }
      this.tellWatchers(sessionId, { type: 'session:rebound', sessionId, capabilities: msg.capabilities ?? [] })
    }
    // After the rebound frames, so the client records `needsReboot` before the error below
    // arrives and classifies it with the cause attached. Only boots tied to the replaced
    // sockets: a boot sent after the rebind above was dispatched to the new agent, which boots
    // the device and answers — settling it here would fail a boot that succeeds (#885).
    this.invalidateBootsFor(reboundOldSockets)
    if (rebound.size > 0) logger.info(`agent restarted — ${rebound.size} session(s) kept across the restart`)
    // The startup banner prints "Waiting for agents..." once and then the relay says nothing either
    // way, so a terminal gives no signal about whether an agent is attached. One line per
    // transition, matching the disconnect line in evictAgentSocket.
    // `||`, not `??`: the schema defaults both of these to `''` for an agent that omits them, so `??`
    // would print an empty name and an empty platform where this used to print `unknown`.
    this.agentNames.set(ws, msg.agentName || msg.agentId || 'unknown')
    // Through `pushLog` too, so `tapflow logs` shows an agent coming back after the line about it leaving.
    this.pushLog(`agent connected: ${msg.agentName || msg.agentId || 'unknown'} (${msg.platform || 'unknown'}) — ${registeredSessions.length} device(s)`)
  }

  /**
   * A listed status, for a device started or quit outside tapflow (#1410): otherwise `deviceStatus` stays what the
   * register said, so a quit device's boot was charged warm and a started one was offered to a lease. Taken only while
   * the relay is not tracking the device itself — no boot it is waiting on, no stream, no eviction within its grace —
   * since a read taken just before one of those would undo it. A dropped status is not lost: the agent sends the list
   * again every few minutes (`DeviceListWatcher`). `unknown` (iOS booting or shutting down, an Android read that
   * could not place every emulator) is never taken.
   *
   * A quit device forgets what the relay knew of it, as `device:shutdown-done` does: its last boot (kept, a device that
   * automation booted, quit outside tapflow and then started by a person would read as automation's and be leased), an
   * eviction that never answered, its tier, the install (the device may be erased before it is started again), and a
   * person's idle countdown, which has nothing left to shut down. Also when the status already reads `shutdown`: an
   * eviction and `device:booting` both write that before the device has gone, and a warm boot that failed leaves it.
   */
  private applyListedStatus(s: Session, listed: string, now: number): void {
    if (listed !== 'booted' && listed !== 'shutdown') return
    if (listed === 'booted' && s.deviceStatus === 'booted') return
    if (s.lastBootPending !== undefined || s.readySent) return
    if (s.evictingAt !== undefined && now - s.evictingAt < this.evictionGraceMs) return
    this.sessions.updateDeviceStatus(s.id, listed)
    if (listed === 'shutdown') {
      s.lastBoot = undefined
      s.lastBootExpired = undefined
      s.evictingAt = undefined
      this.sessions.setDeviceServiceTier(s.id, undefined)
      this.forgetInstall(s, 'The device shut down')
      this.sessions.settleShutdown(s.id)
    }
  }

  /**
   * A registered agent's device list, sent when it changed (#1085). Diffed against this socket's sessions: a new
   * device gets a session, a listed one has its name, form factor and version refreshed, and one that left is removed
   * — unless someone is on it, in which case it is kept and marked, and the heartbeat removes it once nobody is
   * (`sweepGoneDevices`). Ending a tester's session because a list read said so would cost them their screen for
   * what may be a simulator deleted by mistake or a runtime briefly unavailable.
   *
   * The answer goes out before anything else can be sent on this socket, so the agent has the new session's state
   * before any boot for it arrives: no `await` belongs in here.
   */
  private handleAgentDevices(ws: WebSocket, msg: Inbound<'agent:devices'>): void {
    const agent = this.agentIdentities.get(ws)
    if (!agent) {
      logger.debug('[tapflow] agent:devices from a socket that never registered — dropped')
      return
    }
    const identity = agent.agentId ?? agent.agentName
    if (identity && this.latestAgentSocket.get(`${identity}\u0000${agent.agentPlatform}`) !== ws) {
      logger.debug('[tapflow] agent:devices from a socket its agent has since replaced — dropped')
      return
    }
    const devices = new Map(msg.devices.map((d) => [d.id, d]))
    const current = this.sessions.getAllByAgentSocket(ws)
    const removed: Array<{ deviceId: string; sessionId: string }> = []
    let kept = 0
    const now = Date.now()
    for (const s of current) {
      const report = devices.get(s.deviceId)
      if (report) {
        this.sessions.refreshDevice(s.id, report)
        this.applyListedStatus(s, report.status, now)
        continue
      }
      s.deviceGone = true
      if (this.sessions.goneAndVacant(s)) {
        removed.push({ deviceId: s.deviceId, sessionId: s.id })
        this.settleShutdownRequesters(s, SHUTDOWN_OUTCOME_LOST)
        this.removeSession(s.id)
      } else {
        kept++
      }
    }
    const known = new Set(current.map((s) => s.deviceId))
    const fresh = [...devices.values()].filter((d) => !known.has(d.id))
    const ids = this.sessions.create(ws, fresh, agent.agentName, agent.agentPlatform, agent.agentId, agent.agentCapabilities)
    const added = fresh.map((d, i) => ({ deviceId: d.id, sessionId: ids[i]! }))
    this.sendTo(ws, { type: 'agent:devices-applied', added, removed })
    if (added.length > 0 || removed.length > 0 || kept > 0) {
      this.pushLog(`devices updated: ${agent.agentName || agent.agentId || 'unknown'} — +${added.length} −${removed.length}` +
        (kept > 0 ? `, ${kept} gone but still in use` : ''))
    }
  }

  /** Removes the sessions `handleAgentDevices` kept for a device that left, once nobody holds them, and tells their
   *  agent the same way it was told at the time. Run from the heartbeat, because the ways a session stops being held
   *  (a tab closing, an idle shutdown, a watcher leaving) have no one place to hook. */
  private sweepGoneDevices(): void {
    const byAgent = new Map<WebSocket, Array<{ deviceId: string; sessionId: string }>>()
    for (const s of this.sessions.all()) {
      if (!this.sessions.goneAndVacant(s)) continue
      const list = byAgent.get(s.agentSocket) ?? []
      list.push({ deviceId: s.deviceId, sessionId: s.id })
      byAgent.set(s.agentSocket, list)
      this.settleShutdownRequesters(s, SHUTDOWN_OUTCOME_LOST)
      this.removeSession(s.id)
    }
    for (const [ws, removed] of byAgent) {
      if (ws.readyState === WebSocket.OPEN) this.sendTo(ws, { type: 'agent:devices-applied', added: [], removed })
    }
  }

  /** `device:boot`, and the boot a lease sends for the device it chose. */
  private handleBoot(ws: WebSocket, msg: Inbound<'device:boot'>): void {
    const boot = this.dispatchTarget(ws, msg.sessionId)
    if (!boot.ok) {
      this.sendTo(ws, {
        type: 'device:boot-error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: boot.message,
      })
      return
    }
    // The device is the session's, never the frame's: `dispatchTarget` judges `sessionId` alone and the agent boots, or
    // with `full-erase` wipes, the `payload.deviceId` it receives. Same rule as `device:shutdown`.
    if (msg.payload.deviceId !== boot.session.deviceId) {
      this.sendTo(ws, { type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId, message: DEVICE_NOT_SESSIONS })
      return
    }
    // Tag the boot with whether the viewer is external (public IP) so the agent can pick the
    // downscale tier. The browser already reports secureContext in the payload.
    //
    // **Mutating the parse product, not the frame that arrived**, which is what makes this safe as
    // well as correct: `payload` is a fresh object the parser built, so `raw` is untouched. The
    // presence check the old line carried is gone because the schema requires the payload — and
    // `external` is deliberately not declared on `DeviceBoot`, since the browser never sends it.
    (msg.payload as Record<string, unknown>)['external'] = this.wsExternal.get(ws) ?? false
    // Whether an automation client (flow runner, MCP) is booting, so the iOS agent can start its UI-tree runner
    // now instead of inside the first selector step's timeout. Only the holder can boot (`dispatchTarget`), so the
    // holder's kind is the booter's. A person's boot warms nothing: their keyboard and field reads come from inside the
    // app (ios-agent AGENTS.md, "App observer"), and an attached runner made a busy app lag.
    ;(msg.payload as Record<string, unknown>)['automation'] = isAiClientKind(boot.session.holderKind)
    // This relay keeps what an agent observes a recorded touch hit (`capture:touched`): an agent sends them only when
    // told so, since an older relay logs every message type it does not know.
    ;(msg.payload as Record<string, unknown>)['touchObservations'] = true
    // Whether Flow Capture records the person: the iOS agent turns record-time observation and app accessibility on by
    // it. Ungated by memory: neither starts anything on the Mac (app accessibility measured at 13–21 MB an app), and a
    // gate here turned every touch observation off for a boot on a busy Mac.
    ;(msg.payload as Record<string, unknown>)['observed'] = this.captures.isRecording(boot.session.id, captureHolder(boot.session))
      // An MCP holder that armed observation keeps it across its own boots: without this, the `boot_device` an MCP
      // client sends after arming would turn it off on both agents (design review 2 of L6a).
      || this.mcpArmed(boot.session)
    if (boot.session.keyboardResetOwed && hasCapability(boot.session.agentCapabilities, 'keyboard-reset')) {
      // Ahead of the boot, which the agent then finishes before it resets (it waits for the boot's keyboard sync).
      this.sendTo(boot.session.agentSocket, { type: 'device:keyboard-reset', sessionId: boot.session.id })
      boot.session.keyboardResetOwed = false
    }
    const cost = classifyBoot(boot.session.deviceStatus, msg.payload, boot.session.deviceServiceTier)
    const booterClass: BooterClass = isAiClientKind(boot.session.holderKind) ? 'automated' : 'interactive'
    // The automation cap is decided before the gate and acted on after it: an idle device is shut down to make
    // room only if this boot actually goes, so a boot the gate refuses costs nobody their device.
    const capacity = cost === 'cold' && booterClass === 'automated' ? this.planCapacityFor(boot.session) : { ok: true as const, evict: [] }
    if (!capacity.ok) {
      this.sendTo(ws, {
        type: 'device:boot-error', sessionId: msg.sessionId, requestId: msg.requestId,
        reason: 'host-at-capacity', message: BOOT_REFUSAL_MESSAGES['host-at-capacity'],
      })
      return
    }
    // The boot gate decides whether this goes now, waits (a person), or is refused (automation).
    const effects = this.bootGate.admit({
      hostKey: hostKeyOf(boot.session),
      sessionId: msg.sessionId,
      requestId: msg.requestId,
      cost,
      booterClass,
      message: { ws, msg, cost, booterClass },
    })
    const goes = effects.some((fx) => fx.kind === 'deliver' && fx.requestId === msg.requestId)
    const critical = effects.some((fx) => fx.kind === 'refuse' && fx.requestId === msg.requestId && fx.reason === 'host-memory-critical')
    this.applyGate(effects)
    if (goes) for (const id of capacity.evict) this.evictForCapacity(id)
    // Idle automation devices are what fills a Mac this way, and while it is critical no boot gets far enough to
    // shut one down for the cap. So the refusal itself frees one — the oldest idle, never one in use, and not
    // while an earlier one on this Mac is still shutting down.
    else if (critical) this.freeOneForMemory(boot.session)
  }

  /**
   * `device:lease`: choose a device, make this client its holder and boot it, in this one call. Nothing here is
   * awaited, so no other message can take the device between the choice and the join — that is what makes the lease
   * atomic, and why the two steps are not two messages.
   *
   * Every check the join and the boot will make is asked first, without recording anything (`wouldRefuseAutomated`,
   * `planCapacityFor`, `resourceLoad`), so the device chosen is one both will let through and nothing is undone on a
   * Mac passed over. Then the ordinary join and the ordinary boot run, so a lease is held to exactly what a client
   * naming the device would be.
   */
  private handleLease(ws: WebSocket, msg: Inbound<'device:lease'>): void {
    const { requestId } = msg
    const refuse = (reason: LeaseRefusalReason, message: string) => this.sendTo(ws, {
      type: 'device:lease-refused', requestId, reason, message, retryable: reason !== 'no-device' && reason !== 'bad-request',
    })
    const { payload } = msg
    let platform = payload.platform
    if (payload.buildId !== undefined) {
      const build = getDb().prepare('SELECT platform FROM builds WHERE id = ?').get(payload.buildId) as { platform: string | null } | undefined
      if (!build) return refuse('bad-request', `build ${payload.buildId} not found`)
      if (build.platform === 'ios' || build.platform === 'android') platform = build.platform
    }
    if (!platform) return refuse('bad-request', 'no platform: name one, or a build this relay has')

    const excluded = new Set(payload.exclude ?? [])
    const now = Date.now()
    const ofPlatform = this.sessions.all().filter((s) => s.devicePlatform === platform && !excluded.has(s.id))
    if (ofPlatform.length === 0) return refuse('no-device', `no ${platform} device on this relay`)

    // Boot records nobody answered expire where the cap reads them (`capacityDevices`), which a lease meeting only
    // devices already up would never reach; an expired one would otherwise hide its device from every lease.
    for (const key of new Set(ofPlatform.map(hostKeyOf))) this.capacityDevices(this.sessions.getAllOnHost(key, hostKeyOf))
    const tier = payload.serviceTier ? { serviceTier: payload.serviceTier } : {}
    const candidates: LeaseCandidate[] = []
    const sessionOf = new Map<string, Session>()
    for (const s of ofPlatform) {
      if (s.agentSocket.readyState !== WebSocket.OPEN) continue
      if (s.deviceGone) continue
      if (s.owner !== null || this.sessions.watchersOf(s.id).length > 0) continue
      if (s.evictingAt !== undefined && now - s.evictingAt < this.evictionGraceMs) continue
      if (s.lastBootPending !== undefined) continue
      // A person's idle countdown: theirs to come back to. Leasing it would wipe it with the run's reset.
      if (s.idleTimer !== null && !s.lastHolderWasAi) continue
      // Off, or up because automation brought it up through this relay. A simulator opened by hand, or one up before
      // a relay restart, has no `lastBoot`, and one booting or shutting down reads `unknown`: any of them may be
      // someone's, so none is ours to reset. Not `readySent`: one of ours whose agent reconnected has lost it, and
      // the lease's boot binds it again.
      const ours = s.deviceStatus === 'booted' && s.lastBoot?.booterClass === 'automated'
      if (s.deviceStatus !== 'shutdown' && !ours) continue
      // The boot's own judgement, so the lease cannot disagree with it: one of ours on another tier is restarted onto
      // the one asked for, which is a cold boot like any other and goes through the same checks.
      const pool = ours && classifyBoot(s.deviceStatus, tier, s.deviceServiceTier) === 'warm'
      sessionOf.set(s.id, s)
      candidates.push({ sessionId: s.id, hostKey: hostKeyOf(s), pool, bootedAt: s.lastBoot?.at ?? 0, refusal: this.leaseRefusal(s, pool) })
    }
    if (candidates.length === 0) return refuse('all-held', `every ${platform} device is in use`)

    const choice = chooseLease(candidates, this.leaseHosts(candidates))
    if (!choice.ok) {
      const onCritical = choice.criticalHost !== undefined ? candidates.find((c) => c.hostKey === choice.criticalHost) : undefined
      if (onCritical) this.freeOneForMemory(sessionOf.get(onCritical.sessionId)!)
      return refuse(choice.reason, choice.reason === 'agent-resources-exhausted' ? 'Agent resources exhausted' : BOOT_REFUSAL_MESSAGES[choice.reason])
    }
    const session = sessionOf.get(choice.sessionId)!
    this.sendTo(ws, {
      type: 'device:leased', requestId, sessionId: session.id, deviceId: session.deviceId, deviceName: session.deviceName,
      platform, source: candidates.find((c) => c.sessionId === session.id)!.pool ? 'pool' : 'boot',
    })
    this.handleSessionStart(ws, { type: 'session:start', sessionId: session.id, clientKind: 'flow-runner', ...(payload.stream === false ? { stream: false } : {}) })
    // The checks above are the join's own, so this holds; if it ever does not, the join has answered the client.
    if (!this.ownsSession(ws, session)) return
    this.handleBoot(ws, {
      type: 'device:boot', sessionId: session.id, requestId,
      payload: {
        deviceId: session.deviceId,
        ...(payload.acceptH264 ? { acceptH264: true } : {}),
        ...(payload.serviceTier ? { serviceTier: payload.serviceTier } : {}),
        ...(payload.runReset ? { runReset: payload.runReset } : {}),
      },
    })
  }

  /** What the join and the boot would refuse an AI client taking this device for, asked without recording anything.
   *  The join's CPU and memory checks, then for a cold boot the automation cap and the boot gate, in their order. */
  private leaseRefusal(s: Session, pool: boolean): AdmissionRefusal | null {
    const load = this.resourceLoad(s)
    if (load && (load.cpuOver || load.memOver)) return 'agent-resources-exhausted'
    if (pool) return null
    if (!this.planCapacityFor(s).ok) return 'host-at-capacity'
    return this.bootGate.wouldRefuseAutomated(hostKeyOf(s))
  }

  /** Each candidate Mac's room, from its agents' latest report. Not corrected for a boot the report does not show
   *  yet: a boot in flight holds its Mac's slot, so it already keeps every further boot off that Mac, and memory is
   *  only ever compared between Macs that could take one. */
  private leaseHosts(candidates: readonly LeaseCandidate[]): Map<string, LeaseHost> {
    const hosts = new Map<string, LeaseHost>()
    for (const key of new Set(candidates.map((c) => c.hostKey))) {
      const onHost = this.sessions.getAllOnHost(key, hostKeyOf)
      const reports = [...new Set(onHost.map((s) => s.agentSocket))].map((a) => this.sessions.getResources(a)).filter((r): r is AgentResources => r !== undefined)
      const latest = reports.sort((x, y) => y.reportedAt - x.reportedAt)[0]
      const automated = this.capacityDevices(onHost).filter((d) => d.automated).length
      hosts.set(key, latest
        ? { freeMB: latest.memTotalMB - latest.memUsedMB, cpuPercent: latest.cpuPercent, automated }
        : { freeMB: null, cpuPercent: null, automated })
    }
    return hosts
  }

  /** The only producer of `error` — all five exits below, and nothing else in the repo sends that message.
   *
   *  That is what makes the address possible rather than aspirational: `msg.sessionId` is narrowed to a
   *  non-empty `string` by the door — the inbound schema, `isAddressed` before it — so every refusal can
   *  name the join it refuses. Before
   *  L5d they carried none, and the clients' join waiters matched `sessionId === undefined || sessionId ===
   *  mine` — with no such key the left half was always true, so any refusal resolved any pending join. */
  private handleSessionStart(ws: WebSocket, msg: Inbound<'session:start'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session) {
      this.sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session not found', reason: 'session-not-found' })
      return
    }
    // **A watcher may not take the session it watches.** Inside the holder's reconnect grace the session
    // is unheld, so without this a watch page that re-sent `session:start` — a reused viewer path, a
    // reconnect — would become the holder, and the agent's own re-join would then be refused as busy.
    // `session-busy` because that is what the caller must act on: someone else's session, in use.
    if (this.sessions.isWatching(ws, session.id)) {
      this.sendTo(ws, {
        type: 'error', sessionId: msg.sessionId, reason: 'session-busy',
        message: 'This connection is watching the session. Stop watching to join it.',
      })
      return
    }
    // Occupancy first, because it is the more specific answer and both can be true at once. A tester
    // joining a device someone else has open on a loaded Mac was being told "this Mac is overloaded,
    // pick another" — advice for a problem they cannot act on, while the actual reason went unreported.
    // It is a map read the relay has already done, so ordering it first costs nothing.
    //
    // `owner !== ownerOf(ws)` because a client re-joining a session it already holds is not contending
    // with anyone: the viewer re-sends `session:start` each time its socket reconnects, and `mcp-server`
    // and `flow-runner` keep one `clientId` per process, so their explicit re-join is the same client.
    // The same three conditions `join()` applies, and they have to agree: this one answers the caller and
    // that one performs the bind, so a disagreement is a refusal for a session the bind would have allowed.
    if (
      session.browserSocket &&
      session.owner !== null &&
      session.owner !== this.ownerOf(ws) &&
      session.browserSocket.readyState === WebSocket.OPEN &&
      this.isAlive(session.browserSocket)
    ) {
      this.sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session busy', reason: 'session-busy' })
      return
    }
    // Read before the resource gate, and answered before it too. The gate would otherwise read the
    // dead socket's last sample — and an overloaded Mac is a common reason to restart an agent, so
    // the tester would be told the Mac is exhausted at the exact moment it is recovering.
    //
    // A person rejoining a device this relay has up is not held to the memory half. The dashboard re-sends
    // `session:start` on every socket reconnect and the close already cleared the owner, so the tester coming
    // back reads as a newcomer — and once other devices had pushed memory over the line, a Wi-Fi blink lost
    // them the device they were using. Booting is what spends the memory, and this one is up.
    //
    // `readySent`, not `deviceStatus`: a simulator booted before the agent registered says `booted` without
    // this relay ever bringing it up (#440), so the viewer's next `device:boot` would be a full boot let in on
    // a full Mac. An AI client keeps the memory half: its boot warms the UI-tree runner, which does cost
    // memory on a device already up. The CPU half applies to every join — a join usually starts a stream, and a
    // stream's encoding is the load #107 is about.
    const agentAway = session.agentSocket.readyState !== WebSocket.OPEN
    const load = this.resourceLoad(session)
    if (load) {
      const memSpent = session.readySent && !isAiClientKind(msg.clientKind)
      if (load.cpuOver || (load.memOver && !memSpent)) {
        this.sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Agent resources exhausted', reason: 'agent-resources-exhausted' })
        return
      }
    }
    try {
      const joined = this.sessions.join(
        msg.sessionId, ws, this.ownerRecord(ws), (h) => this.isAlive(h),
        // Recorded by the join itself, so it holds before the agent-away return below and across a rebind.
        { kind: msg.clientKind, label: this.holderLabel(ws), name: this.personName(ws), ...(msg.stream === false ? { stream: false } : {}) },
      )
      if (!joined.ok) {
        // Both of these are answered above, so arriving here means the state moved between that check and
        // this call. They are **values now rather than throws** (#515), and that is what fixes the defect:
        // the most common way into the old `catch` was a socket re-joining the session it already holds —
        // exempted by the `!== ws` check above, then refused by `join()`, then reported as
        // `session-not-found` for a live session the caller was holding.
        const reason = joined.failure === 'held-by-another' ? 'session-busy' : 'session-not-found'
        const message = joined.failure === 'held-by-another' ? 'Session busy' : 'Session not found'
        this.sendTo(ws, { type: 'error', sessionId: msg.sessionId, message, reason })
        return
      }
      this.captures.noteJoin(msg.sessionId, captureHolder(session))
      // A holder whose socket stopped answering can be replaced by a join before its close is seen, and the close then
      // finds no session to disarm: the newcomer's device must not stay observed for it (pre-PR review).
      // The same person coming back as a dashboard or a flow runner is not the MCP holder that armed it (CodeRabbit, #1243).
      if (session.observe && (session.observe.owner !== session.owner || session.holderKind !== 'mcp')) this.disarmObserve(session)
      // Another person's keyboard language would type this person's keys (#1134). Owed until their boot reaches the
      // agent: sent here, an agent away for the moment would never hear it, and the next join is the same person.
      if (joined.personChanged) session.keyboardResetOwed = true
    } catch (e) {
      // Only a bug reaches here now — the two expected failures return above instead of throwing, which is
      // what stops this arm from having to guess. It still answers rather than dropping: both clients await
      // `session:joined | error` on this request, so silence costs them a full deadline.
      //
      // `session-not-found` is chosen for **the action it names**, not as a diagnosis. Its own declaration
      // says "nothing else is ever coming for it", and that half is true of any failed join — no
      // `session:joined` will follow. `session-busy` would be the wrong action: it tells a viewer the
      // session is alive and someone else has it. The prose carries what is actually known.
      logger.error(`session:start could not join ${msg.sessionId}:`, e)
      this.sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session could not be joined', reason: 'session-not-found' })
      return
    }
    // Include the agent's capabilities so the viewer knows up front what is implemented on
    // the other end — an agent that predates a feature omits it, and the dashboard degrades
    // deliberately instead of inferring anything from a timeout.
    this.sendTo(ws, {
      type: 'session:joined', sessionId: msg.sessionId, capabilities: session.agentCapabilities ?? [],
      // `readySent` is the stream's own readiness (#440), and an agent that went away took its stream with it even
      // while that flag waits for the rebind to lower it.
      ...(isAiClientKind(msg.clientKind) ? { ...this.watchUrlField(msg.sessionId), streaming: session.readySent && !agentAway } : {}),
    })
    // Who holds it decides whether the app is watched at all (`syncAppLogWatch`).
    this.syncAppLogWatch(session)
    if (agentAway) {
      // Joining into a held session. Refusing instead would be worse than it sounds: the viewer
      // sends `session:start` exactly once per reconnect and ignores a plain `error`, so a browser
      // blip inside the window would leave a tab that no later `session:rebound` can reach — it is
      // addressed to `browserSocket`, which the refusal never set. Saying what is happening keeps
      // the tab inside the contract instead.
      //
      // Everything below describes the agent that went away, so it stops here. The viewer will get
      // it all again from the boot it sends on `session:rebound`.
      this.sendTo(ws, { type: 'session:agent-away', sessionId: msg.sessionId })
      return
    }
    // These three replay a session's cached state to a re-joining viewer. They carry `sessionId`
    // because both agents stamp it on every copy they send, and the relay was the only producer that
    // did not — so the shared declaration had to be `sessionId?` to stay honest about the two of us.
    // Stamping it here is what let that be tightened to required.
    if (session.chromeData) {
      this.sendTo(ws, { type: 'session:chrome', sessionId: session.id, payload: session.chromeData })
    }
    if (session.deviceInfo) {
      this.sendTo(ws, { type: 'session:deviceInfo', sessionId: session.id, payload: session.deviceInfo })
    }
    if (session.postures) {
      this.sendTo(ws, { type: 'device:postures', sessionId: session.id, payload: session.postures })
    }
    // Replay device:ready only if this session actually announced one (browser WS blip reconnect).
    // Not `deviceStatus`: that starts from the agent's `simctl list` snapshot, so a session for a
    // simulator that was already running would fire this before the agent had done anything —
    // telling the viewer a stream exists when none does (#440).
    if (session.readySent) {
      this.sendTo(ws, { type: 'device:ready', payload: { deviceId: session.deviceId } })
      // (Re)joining a live stream: ask the agent for an IDR so this viewer gets a decodable
      // keyframe immediately, instead of waiting for the next periodic one — and so it isn't
      // left blank when the encoder is static-skipping an unchanged screen. Agents that don't
      // support on-demand IDR ignore the message.
      //
      // **Through the session's throttled requester, not a bare `sendTo`.** This was unreachable for a
      // socket that already held the session — `join()` threw and the handler answered above this line —
      // and #515 made a re-join run the whole body. A client re-sending `session:start` therefore drives
      // one forced keyframe per frame it sends, and a 1080p IDR is two orders of magnitude larger than
      // the P-frames around it, so the amplification lands on the tester who is actually watching. The
      // backpressure path already throttles this exact message per session; sharing that requester is
      // what keeps the two callers from having two policies.
      // Not for a holder that takes no frames: the keyframe would go to watchers alone, and it would spend the
      // throttle window a watcher's own `watch:start` request needs.
      if (session.holderStream) this.idrRequester(session.id)()
      // And ask what the device's network is doing (#614). `NetworkState` is agent-produced and is not
      // among the three replayed above, so without this a viewer that reconnects has no way to learn
      // whether the device is offline and its control renders in a guessed position.
      //
      // **Gated on the capability, unlike the IDR request beside it.** That one is safe to send blind
      // because an agent without it loses nothing — the next periodic keyframe arrives anyway. This one
      // has no such repair, so an agent that never answers is indistinguishable from one that failed to
      // read; a viewer arming a deadline would then render "could not read" on every re-join, for an
      // agent that already said it cannot do this at all. iOS is exactly that agent until #607's last
      // slice. Fifty lines up, `session:joined` carries these capabilities for the stated reason that a
      // consumer must not infer support from a timeout — asking anyway would make the relay do it.
      //
      // **Inside `readySent` too, and there as an optimisation rather than a correctness condition.**
      // `readySent` is the *stream's* readiness: `clearStreamSocket` lowers it while `deviceStatus`
      // stays `'booted'`, so a booted, genuinely offline device with a dead stream socket is not asked
      // about here — and the agent would have answered, since it still holds that serial. What makes
      // skipping safe is not the agent's silence but the viewer's: with `readySent` false the
      // `device:ready` above is not replayed either, so nothing is rendering a live device to be wrong
      // about. `deviceStatus` is not the fix — the comment on `device:ready` says why (#440).
      if (hasCapability(session.agentCapabilities, 'network-control')) this.networkStateRequester(session.id)()
    }
  }

  /**
   * Admit `ws` as a read-only watcher, or say why not. The order of the refusals is the order a viewer
   * can act on them: a connection that may never watch is told so before it learns anything about the
   * session.
   */
  private handleWatchStart(ws: WebSocket, msg: Inbound<'watch:start'>): void {
    const refuse = (reason: WatchRefusal, message: string) =>
      this.sendTo(ws, { type: 'watch:refused', sessionId: msg.sessionId, reason, message })
    if (!this.mayWatch.get(ws)) return refuse('not-permitted', 'Sign in to watch a session.')
    const session = this.sessions.get(msg.sessionId)
    if (!session) return refuse('session-not-found', 'Session not found')
    if (session.owner === null || !isAiClientKind(session.holderKind)) {
      return refuse('not-watchable', 'Only a session an AI client is driving can be watched.')
    }
    // The holder already receives everything. Watching too would deliver each frame twice to one socket,
    // and the watcher gates would then refuse the holder's own shutdown and re-join.
    if (this.ownsSession(ws, session)) return refuse('not-watchable', 'This connection already holds the session.')
    if (this.sessions.addWatcher(session.id, ws, session.owner) === 'full') {
      return refuse('watchers-full', 'This session already has as many watchers as it allows.')
    }
    this.sendTo(ws, { type: 'watch:started', sessionId: session.id, capturing: session.observe !== undefined })
    // The same replay a re-joining viewer gets, for the same reason: a watch can begin mid-session.
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      this.sendTo(ws, { type: 'session:agent-away', sessionId: session.id })
      return
    }
    if (session.chromeData) this.sendTo(ws, { type: 'session:chrome', sessionId: session.id, payload: session.chromeData })
    if (session.deviceInfo) this.sendTo(ws, { type: 'session:deviceInfo', sessionId: session.id, payload: session.deviceInfo })
    if (session.postures) this.sendTo(ws, { type: 'device:postures', sessionId: session.id, payload: session.postures })
    if (session.readySent) {
      this.sendTo(ws, { type: 'device:ready', payload: { deviceId: session.deviceId } })
      // Through the session's throttled requester, as the re-join does: a watcher arriving mid-GOP needs
      // a keyframe, and a socket starting watches repeatedly must not turn into a stream of IDRs.
      this.idrRequester(session.id)()
    }
  }

  /** The keyframe-aware sender for one watcher of one session — see `watcherDroppers`. */
  private watcherDropper(ws: WebSocket, sessionId: string): KeyframeAwareSender {
    let bySession = this.watcherDroppers.get(ws)
    if (!bySession) { bySession = new Map(); this.watcherDroppers.set(ws, bySession) }
    let dropper = bySession.get(sessionId)
    if (!dropper) { dropper = createKeyframeAwareSender(); bySession.set(sessionId, dropper) }
    return dropper
  }

  private forgetWatcherDropper(ws: WebSocket, sessionId: string): void {
    const bySession = this.watcherDroppers.get(ws)
    bySession?.delete(sessionId)
    if (bySession?.size === 0) this.watcherDroppers.delete(ws)
  }

  /**
   * Forward an agent's frame to the session's watchers. **Only the messages that describe the device**
   * call this — chrome, device info, postures, booting, ready — never a reply to something the holder
   * asked. An ack, a clipboard payload or a network state is the holder's, and a watcher shown one would
   * learn what the agent is doing on a channel it was never admitted to.
   */
  private forwardToWatchers(sessionId: string, raw: Readonly<Record<string, unknown>>): void {
    const watchers = this.sessions.watchersOf(sessionId)
    if (watchers.length === 0) return
    const frame = JSON.stringify(raw)
    for (const w of watchers) if (w.readyState === WebSocket.OPEN) w.send(frame)
  }

  /**
   * What the holder just did, as its watchers are told it (A2): only for an input the relay passed on to the agent,
   * so a refused one is never shown. **Built, never forwarded**: the raw `input:type` carries the text typed, and a
   * watcher gets a count.
   */
  private tellWatchersInput(session: Session, msg: Acked): void {
    let action: WatchActionKind | null = null
    switch (msg.type) {
      case 'input:touch:end': {
        const g = session.gesture
        session.gesture = null
        // The end a leaving client sends after its cancel. An agent that announced `touch-cancel` lifted the touch
        // on the cancel and injects nothing for this end, so there is nothing to show; one that did not completes
        // the gesture with this end, and the watcher is told the tap it was. The capability is per agent, not per
        // device: where that agent can only lift with an up (a Duo's guest helper, iOS's mouse path, an Android 10
        // or older image), the cancel was a tap the watcher is not shown — the device does what it did before.
        if (session.touchCancelled) { session.touchCancelled = false; break }
        action = gestureAction(g?.start ?? null, msg.payload ?? g?.last ?? null, g ? { ms: Date.now() - g.at, space: g.space } : {})
        break
      }
      case 'input:pinch:end': {
        const p = session.pinch
        session.pinch = null
        action = pinchAction(p, Date.now())
        break
      }
      case 'input:key': action = { kind: 'key', key: keyForWatchers(msg.payload.code) }; break
      // One press is a down and an up from a client that sends both; told once, on the up.
      case 'input:button': action = msg.payload.phase === 'down' ? null : { kind: 'button', button: msg.payload.name }; break
      case 'input:type': action = { kind: 'type', chars: [...msg.payload.text].length }; break
    }
    if (action) this.tellWatchersAction(session.id, action)
  }

  private tellWatchersAction(sessionId: string, action: WatchActionKind): void {
    const watchers = this.sessions.watchersOf(sessionId)
    if (watchers.length === 0) return
    for (const w of watchers) this.sendTo(w, { type: 'watch:action', sessionId, at: Date.now(), action })
  }

  /** The relay-originated half of what watchers hear: holder left, agent away, agent rebound. */
  private tellWatchers(sessionId: string, msg: RelayOutbound): void {
    for (const w of this.sessions.watchersOf(sessionId)) this.sendTo(w, msg)
  }

  /** What to call a person to their teammates (#1087): their display name, else the part of the email before `@` —
   *  the rule `/auth/me` uses. `local` for a loopback client with no credential, as `holderLabel`. */
  private personName(ws: WebSocket): string {
    const id = Number(this.userOf(ws))
    if (!Number.isInteger(id)) return 'local'
    try {
      const row = getDb().prepare('SELECT email, display_name FROM users WHERE id = ?').get(id) as { email: string; display_name: string | null } | undefined
      if (!row) return 'unknown'
      return row.display_name ?? row.email.split('@')[0]!
    } catch {
      return 'unknown'
    }
  }

  /** Who to show behind a holder: the signed-in user's email, or `local` for a loopback client with no
   *  credential. A label for people only — nothing reads it back. */
  private holderLabel(ws: WebSocket): string {
    const user = this.userOf(ws)
    const id = Number(user)
    if (!Number.isInteger(id)) return 'local'
    try {
      const row = getDb().prepare('SELECT email FROM users WHERE id = ?').get(id) as { email: string } | undefined
      return row?.email ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  /**
   * The dashboard page that watches a session — **only at an address a teammate's browser can open**, the
   * gate invite links take (`forTeammates`). With no tunnel and no `relay.url` the only base this relay has
   * is localhost, which is wrong for a client on another machine; the field is left out and the client
   * builds the link from the address it dialled, which the person running it can always open.
   */
  private watchUrlField(sessionId: string): { watchUrl?: string } {
    const base = forTeammates(resolvePublicBaseUrl(config, this.options.tunnel))
    return base === null ? {} : { watchUrl: `${base}/automation/sessions/${encodeURIComponent(sessionId)}` }
  }

  /** Shut the device down because nobody is watching it any more. The idle timer's payload, hoisted out
   *  of the close handler so the release loop there reads as one line per session. */
  private idleShutdown(sessionId: string): void {
    // The person did not come back in time: before the early return, since a capture outlives an agent that is away.
    this.captures.seal(sessionId)
    const session = this.sessions.get(sessionId)
    if (session?.agentSocket.readyState !== WebSocket.OPEN) return
    this.sessions.noteShutdownSent(session.id)
    this.sendTo(session.agentSocket, {
      type: 'device:shutdown',
      sessionId: session.id,
      payload: { deviceId: session.deviceId },
    })
  }

  /**
   * Put `lastBoot` right once the agent says what the boot was. A boot charged cold that found the device running
   * started nothing, so the record goes back; a boot let through warm that had to start the device after all is
   * the holder's.
   */
  private settleLastBoot(session: Session, requestId: string | undefined, cold: boolean | undefined): void {
    const pending = session.lastBootPending
    if (pending && pending.requestId === requestId) {
      if (cold === false) session.lastBoot = pending.prev
      session.lastBootPending = undefined
    } else if (cold === true) {
      const expired = session.lastBootExpired?.requestId === requestId ? session.lastBootExpired : undefined
      const booterClass = expired?.booterClass ?? (isAiClientKind(session.holderKind) ? 'automated' : 'interactive')
      session.lastBoot = { booterClass, at: Date.now() }
      // An earlier boot of this session brought the device up while a newer one is still out: that newer one
      // turning out warm must fall back to this, not to before either.
      if (pending) pending.prev = session.lastBoot
    }
  }

  /** A boot that did not bring the device up (failed, or stranded by a rebind) says nothing about who started it. */
  private undoLastBoot(session: Session, requestId: string | undefined): void {
    if (session.lastBootPending && session.lastBootPending.requestId === requestId) {
      session.lastBoot = session.lastBootPending.prev
      session.lastBootPending = undefined
    }
  }

  /** How many automation devices this Mac may keep up: `TAPFLOW_MAX_AUTOMATED_DEVICES`, else from its memory, else
   *  no cap while no agent there has reported any. */
  private automatedCap(onHost: Session[]): number {
    if (this.automatedCapOverride !== null) return this.automatedCapOverride
    let latest: AgentResources | undefined
    for (const s of onHost) {
      const r = this.sessions.getResources(s.agentSocket)
      if (r && (!latest || r.reportedAt > latest.reportedAt)) latest = r
    }
    return latest ? defaultCap(latest.memTotalMB) : Number.POSITIVE_INFINITY
  }

  private planCapacityFor(requester: Session): CapacityPlan {
    const onHost = this.sessions.getAllOnHost(hostKeyOf(requester), hostKeyOf)
    return planCapacity(this.capacityDevices(onHost), { sessionId: requester.id, platform: requester.devicePlatform }, this.automatedCap(onHost))
  }

  private capacityDevices(onHost: Session[]): CapacityDevice[] {
    const now = Date.now()
    // A boot nobody has answered within the correlator's TTL is taken as not having happened. Checked here rather
    // than on that timer, which a leave or an end clears with the session's other state while the record stays;
    // a late ready still records the boot again (`settleLastBoot` on `cold: true`).
    for (const s of onHost) {
      if (s.lastBootPending && s.lastBoot && now - s.lastBoot.at >= this.pendingBootTtlMs) {
        s.lastBootExpired = { requestId: s.lastBootPending.requestId, booterClass: s.lastBoot.booterClass }
        this.undoLastBoot(s, s.lastBootPending.requestId)
      }
    }
    return onHost
      // A device being shut down to make room is neither up nor available, until the agent says otherwise.
      .filter((s) => s.evictingAt === undefined || now - s.evictingAt >= this.evictionGraceMs)
      .map((s) => ({
        sessionId: s.id,
        platform: s.devicePlatform,
        // Up, or being started by automation now: `deviceStatus` reads `shutdown` while a boot runs, so the
        // boot in flight is known by its pending record instead. An eviction past its grace with no answer from
        // the agent (filtered above while within it) is taken as not having happened: still up, and idle.
        automated: s.lastBoot?.booterClass === 'automated' && (s.deviceStatus === 'booted' || s.evictingAt !== undefined || s.lastBootPending !== undefined),
        booted: (s.deviceStatus === 'booted' || s.evictingAt !== undefined) && s.lastBootPending === undefined,
        // A device waiting for a person to come back is theirs too, as the lease treats a person's countdown (#1087).
        inUse: s.owner !== null || s.waitingOwner !== undefined || this.sessions.watchersOf(s.id).length > 0,
        reachable: s.agentSocket.readyState === WebSocket.OPEN,
        bootedAt: s.lastBoot?.at ?? 0,
      }))
  }

  private freeOneForMemory(requester: Session): void {
    const onHost = this.sessions.getAllOnHost(hostKeyOf(requester), hostKeyOf)
    const now = Date.now()
    if (onHost.some((s) => s.evictingAt !== undefined && now - s.evictingAt < this.evictionGraceMs)) return
    const victim = idleToFree(this.capacityDevices(onHost), requester.id)
    if (victim) this.evictForCapacity(victim)
  }

  /** Shut down an idle automation device to make room. Marked first, so nothing replays it as up or picks it again
   *  while the agent works; the mark lifts on `shutdown-done`, `shutdown-error` or after `evictionGraceMs`. */
  private evictForCapacity(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (session?.agentSocket.readyState !== WebSocket.OPEN) return
    session.evictingAt = Date.now()
    this.sessions.updateDeviceStatus(session.id, 'shutdown')
    this.sessions.setReadySent(session.id, false)
    logger.info(`boot gate: shutting down idle automation device ${session.deviceName} on ${hostKeyOf(session)} to make room`)
    this.sessions.noteShutdownSent(session.id)
    this.sendTo(session.agentSocket, { type: 'device:shutdown', sessionId: session.id, payload: { deviceId: session.deviceId } })
  }

  /** Where a browser-role command can be dispatched, or what its sender needs to be told instead.
   *
   *  Three refusals used to be spread across seven `case` bodies as two conditions each, and the ownership
   *  one was in none of them. Collapsed here so the set is decided once: a command reaches an agent only if
   *  the session exists, **this socket holds it**, and the agent is connected. Anything else has prose the
   *  caller can act on, and each case wraps that prose in the reply type its own waiter reads.
   *
   *  The two ownership strings are one reason with different prose, the treatment `#492` settled: telling a
   *  caller the session is in use when it is idle steers it off a device it could have had.
   */
  private dispatchTarget(
    ws: WebSocket,
    sessionId: string,
  ): { ok: true; session: Session } | { ok: false; message: string } {
    // Ownership first and liveness second, which is the order the refusals were written in and worth
    // keeping: a non-owner is told it does not hold the session rather than being handed the agent's
    // state. Composed rather than inlined so `device:shutdown` can take the other two checks alone.
    const session = this.sessions.get(sessionId)
    if (session && !this.ownsSession(ws, session)) return { ok: false, message: ownershipRefusal(session) }
    return this.reachableTargetWithoutOwnership(sessionId)
  }

  /** `dispatchTarget` without the ownership clause: is there a session here, and is its agent listening?
   *
   *  **The name carries the omission because a doc block does not reach an autocomplete.** This is the
   *  resolver a future handler must not pick by accident — it is the general-looking one and the unsafe
   *  one at the same time, which is the pairing worth spelling out.
   *
   *  **Still here after #527, and this paragraph used to say it would not be.** It predicted that
   *  answering "who may shut a device down" would move `device:shutdown` up to `dispatchTarget`. The
   *  answer turned out to be a *different* gate rather than that one: `mayShutDown` refuses a session
   *  another client holds and permits an unheld one, because the dashboard's unmount teardown races its
   *  own viewer socket's close and an owns-it gate refuses the teardown whenever the close lands first —
   *  leaving the device booted until the idle timer, which is the cost #527 was filed to avoid.
   *
   *  So the two are ordered rather than merged: `mayShutDown` decides *who*, this decides *whether it can
   *  be delivered at all*, and without the second a shutdown addressed to a missing session or a closed
   *  agent socket is dropped in silence and `mcp-server`'s caller burns a 30s deadline (#542).
   *
   *  The disclosure it was written to record stands: a caller that is not the holder still learns whether
   *  a session id exists and whether its agent is up.
   */
  private reachableTargetWithoutOwnership(
    sessionId: string,
  ): { ok: true; session: Session } | { ok: false; message: string } {
    const session = this.sessions.get(sessionId)
    if (!session) return { ok: false, message: 'Session not found' }
    if (session.agentSocket.readyState !== WebSocket.OPEN) return { ok: false, message: 'agent offline' }
    return { ok: true, session }
  }

  /** Is `ws` the socket this session is bound to?
   *
   *  Until L5c the input path resolved the session and forwarded without asking. `clipboard:data` asks the
   *  mirror-image question one branch up (`session?.agentSocket !== ws`) with the reason written beside it —
   *  a second agent on the same relay must not address someone else's session — and the browser direction
   *  had no equivalent. So any authenticated client that knew a session id could drive a device another
   *  tester was looking at, and the agent's ack went to the session holder rather than to whoever asked.
   *
   *  An **unheld** session (no `browserSocket`, or one that has gone) is also not owned by the sender. That
   *  is deliberate rather than incidental: it makes an input arriving inside the reconnect grace fail fast
   *  instead of being applied to a device with nobody watching the result. */
  private ownsSession(ws: WebSocket, session: Session | undefined): boolean {
    return session?.owner !== null && session?.owner === this.ownerOf(ws)
  }

  /** Which owner this socket speaks for. Every connection has one — supplied or minted — so this never
   *  answers `undefined` and two anonymous sockets can never match by both lacking an identity. */
  private ownerOf(ws: WebSocket): string {
    return this.ownerRecord(ws).key
  }

  /** The principal behind a socket — a user id, or `anon` for a connection carrying no cookie and no PAT. */
  private userOf(ws: WebSocket): string {
    return this.ownerRecord(ws).user
  }

  /** Everything the bind needs to record about who is joining.
   *
   *  **A socket with no record gets one of its own rather than a shared sentinel.** `handleConnection`
   *  seeds every accepted connection before a message can arrive, so the fallback is unreachable today —
   *  but a literal would make any two unseeded sockets *equal*, and equal keys pass `ownsSession` while
   *  equal users pass `mayShutDown`'s same-principal exemption. That rests the whole ownership invariant
   *  on one call site staying total, which is the shape of dependency the sentinel is supposed to remove.
   *  Minting keeps the answer "this socket and no other"; storing it keeps repeat calls consistent, since
   *  a fresh value each time would fail to recognise the very socket that bound the session. `minted` is
   *  `false` deliberately — the legacy exemption exists for a client that identified itself with nothing,
   *  not for one the relay failed to record. */
  private ownerRecord(ws: WebSocket): { key: string; user: string; minted: boolean } {
    const known = this.ownerKey.get(ws)
    if (known) return known
    const unseeded = `unidentified:${randomUUID()}`
    const record = { key: unseeded, user: unseeded, minted: false }
    this.ownerKey.set(ws, record)
    return record
  }

  /**
   * May this socket shut the session's device down?
   *
   * **"Not someone else's" rather than "mine", and the difference is the reason #527 stayed open.** The
   * dashboard's unmount teardown sends `device:shutdown` from one socket while another socket's `close`
   * races it to the relay — two connections, no ordering — and if the close lands first the session is
   * unheld. An owns-it gate refuses the teardown there, and the device stays booted until the five-minute
   * idle timer: the path #527 named as the reason a gate could not be added at all.
   *
   * An unheld session therefore stays shutdownable by anyone authenticated, which is unchanged from today
   * — this command has never had a gate — and is written down rather than implied. What changes is the
   * case the issue is about: a device another tester is *holding* can no longer be powered off.
   */
  private mayShutDown(ws: WebSocket, session: Session | undefined): boolean {
    if (session?.owner == null) return true
    if (session.owner === this.ownerOf(ws)) return true
    // **A holder that never identified itself is not gated**, because it cannot pass a gate: every one of
    // its sockets was minted a separate identity, so its own teardown socket is a stranger to the socket
    // holding the session — deterministically, not as a race. An older dashboard bundle re-attaching to an
    // upgraded relay is exactly that, and refusing it would leave a device booted until the idle timer on
    // every Back press: the cost #527 was filed to avoid, reintroduced by #527's fix.
    //
    // **Scoped to the same principal, though.** The exemption exists so a legacy client's own teardown
    // works, and its own teardown is by definition the same signed-in user — so extending it across users
    // buys nothing and would leave one tester able to power off another's device for as long as anyone is
    // running an older build. That is unchanged from before this gate existed, but "unchanged" is not a
    // reason to carry it forward when the narrower rule costs one comparison.
    return session.ownerMinted && session.ownerUser === this.userOf(ws)
  }

  /** Input that no ack answers: opening and move frames, rotation, the keyboard-forwarding toggle.
   *
   *  Dropped rather than refused when unowned, and that asymmetry with `handleAckedInput` is the whole
   *  reason these have their own clause: refusing means answering, and there is no waiter here to answer.
   *  `clipboard:data`'s silent `break` is the precedent that fits — a frame nobody is waiting on. */
  private forwardUnacked(ws: WebSocket, msg: Unacked): void {
    const session = this.sessions.get(msg.sessionId)
    if (session && !this.ownsSession(ws, session)) {
      // **Deliberately silent.** A first draft logged here, which is one line per `input:touch:move` — the
      // dashboard sends those per `pointermove`, so ~60/s for as long as a finger is down, unbounded and
      // outside `logger`. It says nothing new either: a gesture's terminal frame goes through
      // `handleAckedInput`, which answers, so a non-owner attempting real input is already visible there.
      return
    }
    if (session?.agentSocket.readyState === WebSocket.OPEN) {
      session.agentSocket.send(JSON.stringify(msg))
      this.captures.recordInput(session.id, captureHolder(session), msg)
      // Where a touch began and last was, for its end to be told to watchers (A2). Moves are not sent on: one
      // action per gesture, at its end.
      if (msg.type === 'input:touch:start') {
        session.gesture = { start: msg.payload, last: msg.payload, at: Date.now(), ...(msg.payload.space ? { space: msg.payload.space } : {}) }
        session.touchCancelled = false
      } else if (msg.type === 'input:touch:move' && session.gesture) session.gesture.last = msg.payload
      else if (msg.type === 'input:pinch:start') {
        const { f0, f1, space } = msg.payload
        session.pinch = { start: [f0, f1], last: [f0, f1], at: Date.now(), ...(space ? { space } : {}) }
      } else if (msg.type === 'input:pinch:move' && session.pinch) session.pinch.last = [msg.payload.f0, msg.payload.f1]
      else if (msg.type === 'input:touch:cancel') {
        // An agent without the capability ignores the cancel and completes the touch with the end that follows, so
        // the gesture is kept for that end to describe.
        session.touchCancelled = hasCapability(session.agentCapabilities, 'touch-cancel')
        if (session.touchCancelled) session.gesture = null
      }
    }
  }

  /** The five inputs an ack answers, so the five that carry a required correlator.
   *
   *  Every exit answers the sender. That is the rule this method exists to hold: a request with a waiter on
   *  a 2s deadline must not be dropped silently, because the caller's fallback reports silence from a
   *  session that has never acked as **success** (#457) — so a silent drop here would report an input that
   *  never left the relay as landed, which is worse than the misrouting it replaced. */
  private handleAckedInput(ws: WebSocket, msg: Acked): void {
    // No `!`: the parameter is narrowed by the door, which is the parse now rather than a predicate.
    const session = this.sessions.get(msg.sessionId)

    if (session && !this.ownsSession(ws, session)) {
      // `not-session-owner` rather than `channel-unavailable`, on that set's own rule — a reason exists per
      // thing a consumer must do differently. That one means reconnect or re-join *this* session; this one
      // means the caller does not hold it, so the move is to join first. It is also the only reason that can
      // promise nothing reached the device, because the refusal happens here, before any agent saw the frame.
      //
      // **Two situations, one reason, different prose** — the treatment `#492` settled for the pair below.
      // Someone else holding the session and nobody holding it want the same *action* (join, and if that is
      // refused pick another device), so splitting the reason would grow the vocabulary for nothing. But one
      // string cannot be true of both: telling a caller the session is in use when it is idle steers it off
      // a device it could have had.
      this.refuseInput(ws, msg, ownershipRefusal(session), 'not-session-owner')
      return
    }

    if (session?.agentSocket.readyState === WebSocket.OPEN) {
      // A machine's tap is marked for the agent, after the parse that strips the field from what a browser sent: an
      // Android agent observing touches holds such a tap's up until its down was read (`RelayedTouchEnd`).
      const out: Acked | RelayedTouchEnd = msg.type === 'input:touch:end' && isAiClientKind(session.holderKind) ? { ...msg, machine: true } : msg
      session.agentSocket.send(JSON.stringify(out))
      this.captures.recordInput(session.id, captureHolder(session), msg)
      this.tellWatchersInput(session, msg)
      if ((msg.type === 'input:touch:end' || msg.type === 'input:pinch:end') && session.observe && session.observe.owner === session.owner) {
        session.observe.sent.push(msg.requestId)
        // An observation comes within seconds of its touch (iOS's late `acted` included): older ones are not waited for.
        if (session.observe.sent.length > OBSERVE_SENT_KEEP) session.observe.sent.shift()
      }
      return
    }

    // A request that cannot be dispatched. Two situations reach here and only one is the agent's fault:
    // the session may be held with a socket that is no longer open, or there may be no such session —
    // evicted after the reconnect grace, or never valid. In the second the agent can be perfectly healthy,
    // so `agent offline` is a wrong diagnosis, and it is the same pair `device:boot` tells apart above for
    // the same reason. Same two strings as there.
    //
    // The reason is `channel-unavailable` either way, and that is the point rather than an approximation:
    // the set is derived from what a consumer must do differently, and both of these want a reconnect or a
    // re-join. The machine field was right for both while the prose was wrong for one (#492).
    this.refuseInput(ws, msg, session ? 'agent offline' : 'Session not found', 'channel-unavailable')
  }

  /**
   * Tells the sender its payload was refused, in the shape that request's own waiter reads.
   *
   * **This is what keeps the door from turning an answered failure into silence.** Before it, a
   * malformed `open-url` reached the agent and the agent's own guard answered `open-url:error`;
   * `IOSAgent.ts` says so beside that guard, and names this validation as what would take it over.
   * Taking the responsibility without taking the answer would have been a regression — worst on the
   * inputs, and not obviously: `awaitInputAck` reports silence from a session that has never acked as
   * **success** (#457), so a dropped `input:key` reads to an MCP caller as an input that landed.
   *
   * The address and the correlator come from the envelope, which `parseInbound` judges separately from
   * the payload for exactly this reason — a frame with a good envelope carries everything a reply
   * needs. `reason: 'malformed'` is not a new member; the input vocabulary already had it, and until
   * now only agents produced it.
   *
   * No ownership check, deliberately: the reply goes to the socket that sent the frame and says only
   * that its own message was malformed, so it discloses nothing about the session. Every other refusal
   * in this file answers a question about the session's state and is gated for that reason.
   */
  private refuseMalformed(ws: WebSocket, f: Extract<ParseFailure, { reason: 'bad-payload' }>): void {
    if (ws.readyState !== WebSocket.OPEN) return
    const { type, sessionId, requestId } = f
    const message = `malformed ${type} payload`
    switch (type) {
      case 'device:boot':     this.sendTo(ws, { type: 'device:boot-error', sessionId, requestId, message }); break
      case 'device:shutdown':
        this.sendTo(ws, { type: 'device:shutdown-error', sessionId, ...(requestId === undefined ? {} : { requestId }), message }); break
      case 'app:install':     this.sendTo(ws, { type: 'app:install-error', sessionId, requestId, message }); break
      case 'app:launch':      this.sendTo(ws, { type: 'app:launch-error', sessionId, requestId, message }); break
      case 'app:clear-state': this.sendTo(ws, { type: 'app:clear-state-error', sessionId, requestId, message }); break
      case 'device:keyboard-set': this.sendTo(ws, { type: 'device:keyboard-set-error', sessionId, requestId, message }); break
      case 'device:run-reset': this.sendTo(ws, { type: 'device:run-reset-error', sessionId, requestId, message }); break
      case 'capture:observe': this.sendTo(ws, { type: 'capture:observe-error', sessionId, requestId, message }); break
      case 'session:stream': this.sendTo(ws, { type: 'session:stream-error', sessionId, requestId, message }); break
      case 'open-url':        this.sendTo(ws, { type: 'open-url:error', sessionId, requestId, message }); break
      // Its waiters key on the `input:type-*` pair and ignore an `input:error` entirely — the same
      // reason `refuseInput` below splits these two.
      case 'input:type':
        this.sendTo(ws, { type: 'input:type-error', sessionId, requestId, message, reason: 'malformed' }); break
      case 'clipboard:read':
      case 'clipboard:write': this.sendTo(ws, { type: 'clipboard:error', sessionId, requestId, message }); break
      case 'network:set':     this.sendTo(ws, { type: 'network:error', sessionId, requestId, message }); break
      // The four remaining acked inputs. A `default` rather than four labels because the union is
      // closed and exhaustive: adding a fourteenth answerable request without a case here would land
      // it on `input:error`, which `answerableRequestsAnswered` is what stops.
      default:
        this.sendTo(ws, { type: 'input:error', sessionId, requestId, message, reason: 'malformed' })
    }
  }

  /** Answers the sender in the shape its waiter is keyed on.
   *
   *  `input:type` needs `input:type-error`, not `input:error` — its waiters in `mcp-server` and
   *  `flow-runner` match on the `input:type-*` pair and ignore an `input:error` entirely. That is why
   *  adding `input:type` to the terminal set was never the fix for it, and answering it properly here is
   *  closes the gap `relay/AGENTS.md` recorded: before L5c an `input:type` on an offline agent got nothing
   *  and burned its caller's full deadline. */
  private refuseInput(
    ws: WebSocket,
    msg: Acked,
    message: string,
    reason: InputErrorReason,
  ): void {
    if (ws.readyState !== WebSocket.OPEN) return
    const { sessionId, requestId } = { sessionId: msg.sessionId, requestId: msg.requestId }
    this.sendTo(ws, msg.type === 'input:type'
      ? { type: 'input:type-error', sessionId, requestId, message, reason }
      : { type: 'input:error', sessionId, requestId, message, reason })
  }

  /** Relay looks up file_path from DB and enriches it for the agent.
   *
   *  Every exit carries the request's `sessionId`, including the failures. A dashboard viewer holds
   *  one session per socket, so an uncorrelated error still lands somewhere sensible — but an MCP
   *  caller waits for the reply matching its own sessionId, so anything else is indistinguishable
   *  from silence and it waits out the deadline (#445). `Session not found` is app-specific for the
   *  same reason: a generic `error` cannot be correlated by construction. */
  private handleBrowserAppInstall(ws: WebSocket, msg: Inbound<'app:install'>): void {
    const sessionId = msg.sessionId
    const { requestId } = msg
    // Closing over the narrowed correlator covers all four failure exits at once. It does **not** cover a
    // fifth: a throw out of `getDb().prepare(…).get(…)` — SQLITE_BUSY, a closed db, I/O — unwinds to the
    // message-loop catch and answers nothing at all. Pre-existing and unchanged here, but "every exit
    // carries the request's id" would be false.
    const fail = (message: string) => this.sendTo(ws, { type: 'app:install-error', sessionId, requestId, message })

    const session = this.sessions.get(sessionId)
    if (!session) return fail('Session not found')
    // Ownership only, and **not** `dispatchTarget`: that resolver also decides agent liveness, and using it
    // here would move the `agent offline` check ahead of the build lookup below — changing which of two
    // simultaneous problems the caller is told about. Until L5c this branch asked whether the session
    // existed and not who was asking, so a socket that never joined could install a build onto a device
    // someone else was testing, with the reply going to that session's browser rather than to it.
    if (!this.ownsSession(ws, session)) return fail(ownershipRefusal(session))

    // The schema already refused a non-integer `buildId`, so this is now belt-and-braces rather than
    // the only guard. Kept because it is also the *answer*: the parser drops a bad frame silently and
    // No `Number.isInteger` guard here any more: `buildId` is `z.number().int()` at the door, and a bad
    // one is answered there by `refuseMalformed` with a diagnosis this branch could not give — "not
    // found" describes a lookup, and for a malformed id no lookup ran. The guard existed because
    // better-sqlite3 binds a missing value as NULL but **throws** on an object or array, and that
    // exception was swallowed by the message-loop catch; the door makes both unreachable.
    const build = getDb()
      .prepare('SELECT file_path, bundle_id FROM builds WHERE id = ?')
      .get(msg.buildId) as { file_path: string; bundle_id: string | null } | undefined
    if (!build) return fail('Build not found')

    // Answer now rather than letting the caller time out — the same shape as `open-url` above.
    if (session.agentSocket.readyState !== WebSocket.OPEN) return fail('agent offline')

    // The stored path, not the resolved one: it is what identifies the upload, and it does not move when the data
    // directory does.
    const thisBuild = { buildId: msg.buildId, filePath: build.file_path }
    if (msg.keepIfInstalled) {
      // Joined rather than sent again. A second install would uninstall the first one's app mid-install on iOS.
      const pending = session.pendingInstall
      if (pending && sameBuild(pending, thisBuild)) {
        pending.waiters.push(requestId)
        return
      }
      if (!pending && session.installed && sameBuild(session.installed, thisBuild)) {
        this.sendTo(ws, { type: 'app:install-done', sessionId, requestId })
        return
      }
    }

    // The correlator rides across the rebuild. `open-url` got this for free — the relay re-serialises
    // that message whole — but this is a *different* message from the one the browser sent, and the
    // agent's reply is forwarded back generically without the relay looking at it. So if the id does not
    // reach the agent, nothing downstream can attribute the reply. Nothing type-checks that the value is
    // the *request's*: a brand cannot express provenance, so a test carries it.
    // **`statSync`, and this handler stays synchronous.** Its caller does not await it
    // (`case 'app:install'` above), and the message loop's `catch` is synchronous — so making this
    // `async` would turn the `getDb()` throw named in the comment at the top of this function
    // (SQLITE_BUSY, a closed db, I/O) from "logged, one request hangs" into an unhandled rejection,
    // and the CLI exits the process on those. The relay would die with every session on it.
    //
    // A missing file is answered rather than thrown for the same reason the lookup above is: the
    // build row outlives its file whenever a bind mount goes away or a purge half-ran, and an
    // unanswered install is a spinner that never stops and a caller that times out with no cause.
    //
    // Resolved rather than read verbatim: the stored path names wherever the data directory was at
    // upload time, and a migrated, moved or restored install keeps the file under a different one.
    const filePath = resolveBuildFile(build.file_path, this.uploadsDir)
    let bytes: number
    try {
      if (filePath === null) throw new Error('not found')
      bytes = fs.statSync(filePath).size
    } catch {
      return fail('The relay cannot read this build file. It may have been deleted — re-upload the build.')
    }

    // One entry per request id: a second install under an id still running would replace the first's entry, and a
    // delete would then see the first build as unused while the agent is still installing it.
    // A force-deleted id counts too, until its agent replies: that reply would be taken for this install's.
    const installId = this.installKey(sessionId, requestId)
    if (this.installsInFlight.has(installId)) {
      return fail('This install request id is already in use')
    }
    // Whatever was on the device is uninstalled first, so the record goes now rather than when this one lands.
    this.forgetInstall(session, 'Replaced by another install on this device')
    session.pendingInstall = { ...thisBuild, requestId, waiters: [] }
    this.appLogLaunches.delete(sessionId)
    const key = this.installKey(sessionId, requestId)
    this.installsInFlight.set(key, {
      sessionId,
      agentSocket: session.agentSocket,
      requester: ws,
      requestId,
      buildId: msg.buildId,
    })
    let sent = false
    try {
      sent = this.trySendTo(session.agentSocket, {
        type: 'app:install',
        sessionId,
        requestId,
        payload: {
          // Still sent, and sent first: an agent that predates `build-download` reads only this.
          filePath,
          bundleId: build.bundle_id,
          buildTicket: this.buildTickets.mint(msg.buildId, filePath),
          buildName: path.basename(filePath),
          buildBytes: bytes,
        },
      })
    } catch {
      sent = false
    }
    if (!sent) {
      this.installsInFlight.delete(key)
      if (session.pendingInstall?.requestId === requestId) session.pendingInstall = undefined
      return fail('agent offline')
    }
    // What the person asked for, not what the relay made of it: the build id is what a flow can name.
    this.captures.recordInput(sessionId, captureHolder(session), msg)
    this.tellWatchersAction(sessionId, { kind: 'install' })
  }

  /**
   * Starts, moves or ends the session's app log watch to match what is installed and who holds the device. Watched
   * only for a person: an MCP or flow-runner holder gets no watch, so a CI session streams nothing and an AI client
   * borrowing someone's device is not sent their app's output. The agent keeps the watch itself across boots,
   * installs and run resets; `resend` sends it again unchanged for an agent that may have restarted.
   * `bundleId` names the app an install or a Launch chose; nothing else changes which app is watched.
   */
  private syncAppLogWatch(session: Session, options: { resend?: boolean; bundleId?: string } = {}): void {
    const current = this.appLogWatches.get(session.id)
    let bundleId: string | null = null
    // A person holds it: no holder (one who left, before an install they started finished) is nobody to watch for.
    if (hasCapability(session.agentCapabilities, 'app-log-watch') && session.holderKind !== null && !isAiClientKind(session.holderKind)) {
      // The app an install or a launch names, else the one already watched, else the one installed. Only those two choose
      // the app: a re-join or a ready keeps it, and a cold boot clearing the install record is no reason to end it.
      bundleId = options.bundleId ?? current?.bundleId ?? this.bundleOfBuild(session.installed) ?? null
    }
    if (bundleId === null) {
      this.endAppLogWatch(session.id)
      return
    }
    if (current?.bundleId === bundleId) {
      if (options.resend) this.sendTo(session.agentSocket, { type: 'app:logs:watch', sessionId: session.id, watchId: current.watchId, bundleId })
      return
    }
    const watch = { watchId: randomUUID(), bundleId, onDrop: createAppLogDropWarn(session.id) }
    this.appLogWatches.set(session.id, watch)
    this.sendTo(session.agentSocket, { type: 'app:logs:watch', sessionId: session.id, watchId: watch.watchId, bundleId })
  }

  /** By id **and** stored path, as `InstalledBuild` keeps both: a deleted build's id is handed to the next upload, which
   *  is not the app on the device. */
  private bundleOfBuild(build: InstalledBuild | undefined): string | null {
    if (!build) return null
    const row = getDb().prepare('SELECT bundle_id FROM builds WHERE id = ? AND file_path = ?').get(build.buildId, build.filePath) as { bundle_id: string | null } | undefined
    return row?.bundle_id ?? null
  }

  private endAppLogWatch(sessionId: string): void {
    const watch = this.appLogWatches.get(sessionId)
    if (!watch) return
    this.appLogWatches.delete(sessionId)
    const agentSocket = this.sessions.get(sessionId)?.agentSocket
    if (agentSocket?.readyState === WebSocket.OPEN) {
      this.sendTo(agentSocket, { type: 'app:logs:unwatch', sessionId, watchId: watch.watchId })
    }
  }

  /**
   * An agent answered an install. Only the latest one sent says what is on the device: a reply to one it replaced is
   * forwarded as before and changes no record. Read whether or not a browser holds the session — an install that
   * finishes while the tester is reconnecting is exactly the one they are coming back to.
   */
  private settleInstall(session: Session, requestId: string, done: boolean, reason?: string, landsAs?: InstalledBuild): void {
    const pending = session.pendingInstall
    if (!pending || pending.requestId !== requestId) {
      // An agent drop took the record for this install, and nothing has replaced it since.
      if (!pending && landsAs) this.recordInstalled(session, done ? landsAs : undefined)
      return
    }
    session.pendingInstall = undefined
    this.recordInstalled(session, done ? { buildId: pending.buildId, filePath: pending.filePath } : undefined)
    for (const waiter of pending.waiters) {
      // The agent's own reason. Its reply goes out under the original id, which a reconnected viewer has let go of.
      this.answerInstallWaiter(session, waiter, done ? null : (reason ?? 'The install this was waiting on failed'))
    }
  }

  private recordInstalled(session: Session, installed: InstalledBuild | undefined): void {
    session.installed = installed
    const installedBundle = installed ? this.bundleOfBuild(installed) : null
    this.syncAppLogWatch(session, installedBundle ? { bundleId: installedBundle } : {})
  }

  /** The device may no longer have the app the record names. */
  private forgetInstall(session: Session, reason: string): void {
    session.installed = undefined
    this.dropPendingInstall(session, reason)
    this.forgetLandingInstalls(session.id)
  }

  private forgetLandingInstalls(sessionId: string): void {
    for (const entry of this.installsInFlight.values()) {
      if (entry.sessionId === sessionId) entry.landsAs = undefined
    }
  }

  /** The install in flight will not land as recorded. Its waiters are answered: each holds a viewer's install
   *  spinner, and nothing else would stop it. */
  private dropPendingInstall(session: Session, reason: string): void {
    const pending = session.pendingInstall
    if (!pending) return
    session.pendingInstall = undefined
    for (const waiter of pending.waiters) this.answerInstallWaiter(session, waiter, reason)
  }

  /** To whoever holds the session now, as the agent's own reply is: a waiter joined from a socket that held it. */
  private answerInstallWaiter(session: Session, requestId: string, failure: string | null): void {
    const holder = session.browserSocket
    if (!holder) return
    this.sendTo(holder, failure === null
      ? { type: 'app:install-done', sessionId: session.id, requestId }
      : { type: 'app:install-error', sessionId: session.id, requestId, message: failure })
  }

  private installKey(sessionId: string, requestId: string): string {
    return `${sessionId}\0${requestId}`
  }

  private hasInFlightInstall(buildId: number): boolean {
    for (const entry of this.installsInFlight.values()) {
      if (entry.buildId === buildId && !entry.deleted) return true
    }
    return false
  }

  private releaseInFlightInstall(sessionId: string, requestId: string, agentSocket: WebSocket) {
    const key = this.installKey(sessionId, requestId)
    const entry = this.installsInFlight.get(key)
    if (!entry || entry.agentSocket !== agentSocket) return undefined
    this.installsInFlight.delete(key)
    return entry
  }

  private forgetInstallsForSessions(sessionIds: Set<string>): void {
    for (const [key, entry] of this.installsInFlight.entries()) {
      if (sessionIds.has(entry.sessionId)) this.installsInFlight.delete(key)
    }
  }

  /** A rebound session's installs answer on the new socket, which is the only one `releaseInFlightInstall` accepts. */
  private moveInstallsToSocket(sessionId: string, agentSocket: WebSocket): void {
    for (const entry of this.installsInFlight.values()) {
      if (entry.sessionId === sessionId) entry.agentSocket = agentSocket
    }
  }

  private forgetInstallsForAgent(agentSocket: WebSocket): void {
    for (const [key, entry] of this.installsInFlight.entries()) {
      if (entry.agentSocket === agentSocket) this.installsInFlight.delete(key)
    }
  }

  private cancelInstallsForDeletedBuild(buildId: number): void {
    const answered = new Set<string>()
    for (const entry of this.installsInFlight.values()) {
      if (entry.buildId !== buildId || entry.deleted) continue
      entry.deleted = true
      const msg: RelayOutbound = {
        type: 'app:install-error',
        sessionId: entry.sessionId,
        requestId: entry.requestId,
        message: 'Build was deleted',
      }
      if (!this.trySendTo(entry.requester, msg)) {
        const session = this.sessions.get(entry.sessionId)
        if (session?.pendingInstall?.requestId === entry.requestId && session.browserSocket) {
          this.sendTo(session.browserSocket, msg)
        }
      }
      answered.add(this.installKey(entry.sessionId, entry.requestId))
    }
    for (const session of this.sessions.all()) {
      if (session.installed?.buildId === buildId) {
        session.installed = undefined
      }
      const pending = session.pendingInstall
      if (pending?.buildId === buildId) {
        session.pendingInstall = undefined
        const key = this.installKey(session.id, pending.requestId)
        if (!answered.has(key)) {
          this.answerInstallWaiter(session, pending.requestId, 'Build was deleted')
        }
        for (const waiter of pending.waiters) {
          this.answerInstallWaiter(session, waiter, 'Build was deleted')
        }
      }
    }
  }

  /**
   * Says once, per agent, that this agent cannot fetch builds over HTTP.
   *
   * **The wording is conditional on purpose.** Such an agent installs perfectly well when it shares
   * the relay's filesystem, which is every `tapflow start`, so "installs will fail" would be false
   * for most of the people who see it. What it cannot do is install from a relay that is somewhere
   * else — and the relay cannot tell which case this is: the dashboard hands agents a **LAN**
   * address even for the same machine (`pickLanAddress`), so the socket's own address answers a
   * different question than the one that matters.
   *
   * Once per identity, because `agent:register` runs again on every reconnect — a Wi-Fi blip or a
   * laptop waking up would otherwise repeat this indefinitely. Same shape as `warnedProxyMisconfig`.
   */
  private warnLegacyInstaller(identity: string, capabilities: string[]): void {
    if (hasCapability(capabilities, 'build-download') || this.warnedLegacyInstaller.has(identity)) return
    this.warnedLegacyInstaller.add(identity)
    logger.warn(
      `[relay] agent ${identity} predates build downloading. If it is not on the same machine as ` +
      'this relay, installing a build will fail — update the agent to match the relay.',
    )
  }

  /** Relay looks up bundle_id from DB. Same correlation rules as `handleBrowserAppInstall`. */
  private handleBrowserAppLaunch(ws: WebSocket, msg: Inbound<'app:launch'>): void {
    const sessionId = msg.sessionId
    const { requestId } = msg
    // Closing over the narrowed correlator covers all four failure exits at once. It does **not** cover a
    // fifth: a throw out of `getDb().prepare(…).get(…)` — SQLITE_BUSY, a closed db, I/O — unwinds to the
    // message-loop catch and answers nothing at all. Pre-existing and unchanged here, but "every exit
    // carries the request's id" would be false.
    const fail = (message: string, reason?: 'agent-outdated') =>
      this.sendTo(ws, { type: 'app:launch-error', sessionId, requestId, message, ...(reason ? { reason } : {}) })

    const session = this.sessions.get(sessionId)
    if (!session) return fail('Session not found')
    // Ownership only, and **not** `dispatchTarget`: that resolver also decides agent liveness, and using it
    // here would move the `agent offline` check ahead of the build lookup below — changing which of two
    // simultaneous problems the caller is told about. Until L5c this branch asked whether the session
    // existed and not who was asking, so a socket that never joined could install a build onto a device
    // someone else was testing, with the reply going to that session's browser rather than to it.
    if (!this.ownsSession(ws, session)) return fail(ownershipRefusal(session))

    // See `handleBrowserAppInstall` — the door refuses a malformed id and answers it.
    const build = getDb()
      .prepare('SELECT bundle_id FROM builds WHERE id = ?')
      .get(msg.buildId) as { bundle_id: string | null } | undefined
    if (!build?.bundle_id) return fail('Bundle ID not available for this build')

    if (session.agentSocket.readyState !== WebSocket.OPEN) return fail('agent offline')

    // The door checked the shape; this is the same rule every producer applies, answered with the key and the reason.
    const problem = launchOptionsProblem({ arguments: msg.arguments, env: msg.env })
    if (problem) return fail(problem)
    const caller = compactLaunchOptions({ arguments: msg.arguments, env: msg.env })
    // An agent that predates the options ignores both fields and launches without them, then answers done.
    if (caller && !hasCapability(session.agentCapabilities, 'launch-options')) {
      return fail('This device\'s tapflow agent is too old to pass launch arguments. Update tapflow on the Mac running it', 'agent-outdated')
    }
    if (msg.restart && !hasCapability(session.agentCapabilities, 'launch-restart')) {
      return fail('This device\'s tapflow agent is too old to restart the app. Update tapflow on the Mac running it', 'agent-outdated')
    }
    // `Object.hasOwn` is not needed: a Map holds only what the config named, whatever the uploaded id is called.
    const merged = mergeLaunch(this.options.launchDefaults?.get(build.bundle_id), caller, {
      options: hasCapability(session.agentCapabilities, 'launch-options'),
      env: hasCapability(session.agentCapabilities, 'launch-env'),
    })
    if (merged.dropped) this.warnDroppedDefaults(build.bundle_id, merged.dropped)
    // Each side passed on its own; together they can exceed the limits.
    const together = merged.options && caller ? launchOptionsProblem(merged.options) : null
    if (together) return fail(`${together}, counting this app's launch defaults in tapflow.config.json`)
    const options = merged.options

    // See `handleBrowserAppInstall` — the correlator rides across the rebuild, and only a test says the
    // value is the request's.
    // Before the launch, so the app's first lines have a watch to land in. Normally there is one already, from the
    // install; this covers an app installed before the relay last started.
    const watched = hasCapability(session.agentCapabilities, 'app-log-watch')
    if (watched) this.syncAppLogWatch(session, { bundleId: build.bundle_id })
    this.sendTo(session.agentSocket, {
      type: 'app:launch',
      sessionId,
      requestId,
      // `restart` is kept out of the merge: it is the caller's, but the defaults beside it are still only defaults, which
      // the agent may leave out.
      payload: {
        bundleId: build.bundle_id, ...options, ...(msg.restart ? { restart: true } : {}),
        ...(merged.defaultsOnly ? { defaultsOnly: true } : {}),
      },
    })
    if (!watched) {
      this.appLogLaunches.set(sessionId, {
        requestId,
        holder: ws,
        onDrop: createAppLogDropWarn(sessionId),
      })
    }
    this.captures.recordInput(sessionId, captureHolder(session), msg)
    this.tellWatchersAction(sessionId, { kind: 'launch' })
  }

  private async handleGetScreenshot(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    params: Record<string, string>,
  ): Promise<void> {
    if (!requireViewAuth(req, res)) return

    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) {
      json(res, 404, { error: 'Session not found' })
      return
    }
    if (session.deviceStatus === 'shutdown') {
      json(res, 409, { error: 'Device is not booted' })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      json(res, 502, { error: 'Agent offline' })
      return
    }

    const urlObj = new URL(req.url ?? '/', 'http://x')
    const format: 'png' | 'jpeg' = urlObj.searchParams.get('format') === 'jpeg' ? 'jpeg' : 'png'
    const requestId = randomUUID()

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingScreenshots.delete(requestId)
        json(res, 504, { error: 'Screenshot timed out' })
        resolve()
      }, this.screenshotTimeoutMs)

      this.pendingScreenshots.set(requestId, {
        sessionId,
        resolve: (buf, fmt) => {
          clearTimeout(timer)
          this.pendingScreenshots.delete(requestId)
          const contentType = fmt === 'jpeg' ? 'image/jpeg' : 'image/png'
          res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': String(buf.length) })
          res.end(buf)
          resolve()
        },
        reject: (err) => {
          clearTimeout(timer)
          this.pendingScreenshots.delete(requestId)
          json(res, 502, { error: err.message })
          resolve()
        },
        timer,
      })

      this.sendTo(session.agentSocket, { type: 'screenshot:request', sessionId, requestId, format })
    })
  }

  private async handleGetUITree(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    params: Record<string, string>,
  ): Promise<void> {
    if (!requireViewAuth(req, res)) return

    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) {
      json(res, 404, { error: 'Session not found' })
      return
    }
    if (session.deviceStatus === 'shutdown') {
      json(res, 409, { error: 'Device is not booted' })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      json(res, 502, { error: 'Agent offline' })
      return
    }

    const requestId = randomUUID()

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingUITrees.delete(requestId)
        // Read again, never "update the agent" (#1399): every agent has answered `ui:tree:request` since #133
        // (2026-07). What runs past this deadline is an iOS tree runner still starting (3 s cold, 8-9 s right after a
        // boot, longer on a loaded Mac, far longer on its first build; it waits up to 90 s after that), alone or with
        // an app that never settles. A ready reader on an unsettled screen answers inside it, with an error (502).
        json(res, 504, { error: `UI tree query got no answer within ${this.uiTreeTimeoutMs / 1000} s. Right after a boot or a launch the agent's tree reader can still be starting, and an app that never settles delays it too, so read again in a few seconds.` })
        resolve()
      }, this.uiTreeTimeoutMs)

      this.pendingUITrees.set(requestId, {
        sessionId,
        resolve: ({ elements, interfaceTurn, aspect }) => {
          clearTimeout(timer)
          this.pendingUITrees.delete(requestId)
          // The app's turn rides beside the tree only when the agent sent one: absent is "no information", and a
          // client turns nothing then (`UiTreeResponse.interfaceTurn`).
          json(res, 200, { elements, ...(interfaceTurn !== undefined ? { interfaceTurn } : {}), ...(aspect !== undefined ? { aspect } : {}) })
          resolve()
        },
        reject: (err) => {
          clearTimeout(timer)
          this.pendingUITrees.delete(requestId)
          json(res, 502, { error: err.message })
          resolve()
        },
        timer,
      })

      this.sendTo(session.agentSocket, { type: 'ui:tree:request', sessionId, requestId })
    })
  }

  /**
   * Ask the session's agent for its keyboard-focused text field, for Flow Capture. `null` when the agent cannot answer
   * (no `field-value`, not connected): the capture then holds no read, which reads as "not read", never as a value.
   * The answer is the field's whole contents (an app's or AutoFill's text included), and goes into the capture only —
   * never forwarded, never logged.
   */
  private readField(sessionId: string): Promise<FieldRead> | null {
    const session = this.sessions.get(sessionId)
    if (!session || !hasCapability(session.agentCapabilities, 'field-value') || session.agentSocket.readyState !== WebSocket.OPEN) return null
    // Not gated by the Mac's memory: no agent that names `field-value` starts anything on the Mac to answer. iOS reads
    // from inside the app (plus one short `simctl spawn` for the keyboard language), Android through a server on the
    // device. The gate was drawn for a runner-backed iOS read that never shipped.
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pendingFieldReads.delete(requestId); resolve({ field: null, reason: 'failed' }) }, FIELD_READ_TIMEOUT_MS)
      this.pendingFieldReads.set(requestId, {
        agentSocket,
        resolve: (read) => { clearTimeout(timer); this.pendingFieldReads.delete(requestId); resolve(read) },
      })
      this.sendTo(agentSocket, { type: 'ui:field:request', sessionId, requestId })
    })
  }

  private handleUIFieldResponse(ws: WebSocket, msg: Inbound<'ui:field:response'>): void {
    const pending = this.pendingFieldReads.get(msg.requestId)
    // The session's own agent only: another agent naming this id must not write into a person's capture.
    if (!pending || pending.agentSocket !== ws) return
    // A secure field's value is dropped here too, whatever an agent sent: the protocol promises it is never kept.
    const field = msg.field?.secure ? (({ value: _v, ...rest }) => rest)(msg.field) : msg.field
    pending.resolve({
      field,
      ...(msg.reason !== undefined ? { reason: msg.reason } : {}),
      ...(msg.keyboard !== undefined ? { keyboard: msg.keyboard } : {}),
      ...(msg.language !== undefined ? { language: msg.language } : {}),
    })
  }

  /**
   * Ask the session's agent where the soft keyboard is, for Flow Capture to tell a tap on it from a tap on the app.
   * `null` when the agent cannot answer; `{ shown: null }` (unknown) when it does not in time.
   */
  private readKeyboard(sessionId: string): Promise<KeyboardState> | null {
    const session = this.sessions.get(sessionId)
    if (!session || !hasCapability(session.agentCapabilities, 'keyboard-state') || session.agentSocket.readyState !== WebSocket.OPEN) return null
    // Not gated by the Mac's memory, for the reason `readField` gives.
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pendingKeyboardReads.delete(requestId); resolve({ shown: null }) }, FIELD_READ_TIMEOUT_MS)
      this.pendingKeyboardReads.set(requestId, {
        agentSocket,
        resolve: (keyboard) => { clearTimeout(timer); this.pendingKeyboardReads.delete(requestId); resolve(keyboard) },
      })
      this.sendTo(agentSocket, { type: 'ui:keyboard:request', sessionId, requestId })
    })
  }

  /** What a recorded touch hit, from inside the app (record-time observation). Only the session's own agent says so. */
  private handleCaptureTouched(ws: WebSocket, msg: Inbound<'capture:touched'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordTouched(session.id, captureHolder(session), msg.requestId, msg.observation)
    this.passObservation(session, msg.requestId, { touched: msg.observation })
  }

  /** Where a recorded touch went down (#1214). Only the session's own agent says so, as with `capture:touched`. */
  private handleCaptureLanded(ws: WebSocket, msg: Inbound<'capture:landed'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordLanded(session.id, captureHolder(session), msg.requestId, msg.landed)
    this.passObservation(session, msg.requestId, { landed: msg.landed })
  }

  /** What a recorded tap hit was not read in time. Only the session's own agent says so. Not passed to an MCP holder,
   *  whose record already names such a tap from the tree it read before it. */
  private handleCaptureMissed(ws: WebSocket, msg: Inbound<'capture:missed'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordMissed(session.id, captureHolder(session), msg.requestId)
  }

  /** Whether the session's holder is the MCP client that armed observation (L6a). */
  private mcpArmed(session: Session): boolean {
    return session.observe !== undefined && session.observe.owner === session.owner && session.holderKind === 'mcp'
  }

  /** An observation of a touch the armed MCP holder sent, to that holder only (L6a). Kept nowhere: a touch another
   *  holder sent, or one this holder sent before it armed or while it was away, is not passed on. */
  private passObservation(session: Session, requestId: string, what: { touched: TouchObservation } | { landed: TouchLanding }): void {
    const armed = session.observe
    if (!armed || !this.mcpArmed(session) || !session.browserSocket || !armed.sent.includes(requestId)) return
    this.sendTo(session.browserSocket, { type: 'capture:observation', sessionId: session.id, requestId, ...what })
  }

  /** Arms or disarms observation, and tells the session's watchers when that opens or closes a capture (#1400): their
   *  page sets the holder's actions apart as Test only while one is open. Nothing is kept for them; a watch that starts
   *  later reads `session.observe` in `watch:started`. */
  private setObserve(session: Session, observe: Session['observe']): void {
    const was = session.observe !== undefined
    session.observe = observe
    if (was !== (observe !== undefined)) {
      this.tellWatchers(session.id, { type: 'watch:capturing', sessionId: session.id, capturing: observe !== undefined })
    }
  }

  /** The armed MCP holder is gone (it left, its socket closed, someone else joined, the session went): observation is
   *  turned off on the device, since app accessibility stays on otherwise, and nothing more is passed on (L6a). */
  private disarmObserve(session: Session): void {
    if (!session.observe) return
    this.setObserve(session, undefined)
    if (hasCapability(session.agentCapabilities, 'capture-observe') && session.agentSocket.readyState === WebSocket.OPEN) {
      this.sendTo(session.agentSocket, { type: 'capture:observe', sessionId: session.id, requestId: randomUUID(), payload: { on: false } })
      if (session.bootArmed) session.bootArmed.said = false
    }
  }

  private handleUIKeyboardResponse(ws: WebSocket, msg: Inbound<'ui:keyboard:response'>): void {
    const pending = this.pendingKeyboardReads.get(msg.requestId)
    if (!pending || pending.agentSocket !== ws) return
    pending.resolve(msg.keyboard)
  }

  private handleUITreeResponse(msg: Inbound<'ui:tree:response'>): void {
    const pending = this.pendingUITrees.get(msg.requestId)
    if (!pending) return
    pending.resolve({
      elements: msg.elements,
      ...(msg.interfaceTurn !== undefined ? { interfaceTurn: msg.interfaceTurn } : {}),
      ...(msg.aspect !== undefined ? { aspect: msg.aspect } : {}),
    })
  }

  private handleUIReachResponse(ws: WebSocket, msg: Inbound<'ui:reach:response'>): void {
    const pending = this.pendingReaches.get(msg.requestId)
    // The session's own agent only: another agent naming this id must not say where this device's touch lands.
    if (!pending || pending.agentSocket !== ws) return
    pending.resolve(msg.results)
  }

  /**
   * Where touches meant for elements land on the session's device, as its agent judges them (#1125): the flow engine
   * taps there rather than at a frame's centre, which a tab bar or a scrim can cover. One result per target, in order.
   * An agent without `reach`, or one that answers the wrong number, gets every target `unknown`: the caller then taps
   * knowing the tap is unchecked, rather than failing a flow over an older Mac.
   */
  /**
   * The focused field, for a flow's `assertField` (#1486). Its value can be what nothing on screen shows (a hidden field
   * behind a PIN's boxes), so it is answered only to the session's holder, never to any other client with `view` the
   * tree and screenshot are open to. Never logged; a secure field's value is dropped by `handleUIFieldResponse`.
   */
  private async handleGetField(req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>): Promise<void> {
    const auth = requireViewAuth(req, res)
    if (!auth) return
    const session = this.sessions.get(params.sessionId)
    if (!session) { json(res, 404, { error: 'Session not found' }); return }
    const viaCookie = getAuth(req) !== null
    // A tool on the relay's own Mac holds its sessions as `anon` (the handshake reads no PAT on loopback), so the holder
    // there is told apart by being local, as the handshake tells it: not through the tunnel, and not a browser. A browser
    // sends no Origin on a same-origin GET, so a page is told by its cookie and its Sec-Fetch headers, as the handshake
    // gives a browser on loopback no trust of its own.
    const localTool = session.ownerUser === 'anon' && !viaCookie && req.headers.origin === undefined
      && req.headers['sec-fetch-site'] === undefined && resolveRequestClient(req, this.options.trustedProxies ?? []).isLocal
    // A person's session is read by their browser only, as their capture is: their `view` PAT is what their MCP server
    // and CI hold, and the field holds what they typed.
    const personWithoutCookie = !isAiClientKind(session.holderKind) && !viaCookie
    if (session.ownerUser === null || personWithoutCookie || (session.ownerUser !== String(auth.userId) && !localTool)) {
      json(res, 403, { error: 'Only the client holding this session can read its focused field' })
      return
    }
    if (session.deviceStatus === 'shutdown') { json(res, 409, { error: 'Device is not booted' }); return }
    if (!hasCapability(session.agentCapabilities, 'field-value')) {
      json(res, 200, { field: null, reason: 'unsupported' } satisfies UiFieldRead)
      return
    }
    const holder = session.owner
    const read = this.readField(session.id)
    if (!read) { json(res, 502, { error: 'Agent offline' }); return }
    const { field, reason } = await read
    // The agent answers up to FIELD_READ_TIMEOUT_MS later (iOS reads when the app takes the request), and the field may
    // by then hold what the next holder typed: answered only while the client that asked still holds the session.
    if (this.sessions.get(params.sessionId)?.owner !== holder) {
      json(res, 403, { error: 'Only the client holding this session can read its focused field' })
      return
    }
    const body: UiFieldRead = {
      field: field
        ? { identifier: field.identifier, placeholder: field.placeholder, secure: field.secure, ...(field.value !== undefined && !field.secure ? { value: field.value } : {}) }
        : null,
      ...(reason !== undefined ? { reason } : {}),
    }
    json(res, 200, body)
  }

  private async handleReach(req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>): Promise<void> {
    if (!requireViewAuth(req, res)) return
    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) { json(res, 404, { error: 'Session not found' }); return }
    if (session.deviceStatus === 'shutdown') { json(res, 409, { error: 'Device is not booted' }); return }
    const buf = await readBodyLimited(req, REACH_BODY_MAX_BYTES)
    if (buf === null) { json(res, 413, { error: 'Body too large' }); return }
    let targets: ReachTarget[]
    try {
      targets = readReachTargets(JSON.parse(buf.toString('utf-8')))
    } catch (e) {
      json(res, 400, { error: (e as Error).message })
      return
    }
    const unknown = (reason: string): ReachResult[] => targets.map(() => ({ state: 'unknown', reason }))
    if (!hasCapability(session.agentCapabilities, 'reach')) {
      json(res, 200, { results: unknown('This device\'s tapflow agent cannot judge where a touch lands') })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) { json(res, 502, { error: 'Agent offline' }); return }
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); this.pendingReaches.delete(requestId); resolve() }
      // Per target on top of the tree's deadline: the agent judges each element in turn (~130 ms each on iOS, whose own
      // budget is 5 s + 0.3 s a target), so a flat 15 s gave up on a 64-element batch the agent was still answering.
      const timer = setTimeout(() => { done(); json(res, 504, { error: 'Reach query timed out' }) }, this.uiTreeTimeoutMs + REACH_MS_PER_TARGET * targets.length)
      this.pendingReaches.set(requestId, {
        sessionId, agentSocket, timer,
        resolve: (results) => {
          done()
          json(res, 200, { results: results.length === targets.length ? results : unknown('The agent answered for a different number of elements') })
        },
        reject: (err) => { done(); json(res, 502, { error: err.message }) },
      })
      this.sendTo(agentSocket, { type: 'ui:reach:request', sessionId, requestId, targets })
    })
  }

  private handleUITreeError(msg: Inbound<'ui:tree:error'>): void {
    const pending = this.pendingUITrees.get(msg.requestId)
    if (!pending) return
    // `||`, not `??`: the schema defaults an absent message to `''` rather than leaving it undefined,
    // so the fallback has to treat empty as absent or an older agent's error would read as blank.
    pending.reject(new Error(msg.message || 'UI tree query failed'))
  }

  private handleScreenshotDone(msg: Inbound<'screenshot:done'>): void {
    const pending = this.pendingScreenshots.get(msg.requestId)
    if (!pending) return
    // The `?? ''` / `?? 'png'` these two used to carry are now `.default()`s in the schema, where a
    // reader can see that the tolerance is for an older agent rather than for any absent field.
    const buf = Buffer.from(msg.data, 'base64')
    const claimed = msg.format
    // Logged, **not** overwritten. The field means what the agent says it produced, and correcting it
    // here would make the relay the authority on something only the agent can know — a contract
    // change, where this is a drift detector. It costs four bytes of an already-decoded buffer.
    //
    // Worth having because the consumer-side fix for #508 sniffs the bytes and would otherwise hide a
    // lying agent forever: #508 was found by a person noticing, and nothing would have reported it.
    const actual = sniffImageFormat(buf)
    if (actual !== null && actual !== claimed) {
      logger.warn(
        `[relay] screenshot from session ${msg.sessionId ?? '?'} is ${actual} but the agent called it ` +
        `${claimed} — the Content-Type will be wrong. Upgrade the agent (#508).`,
      )
    }
    pending.resolve(buf, claimed)
  }

  private handleScreenshotError(msg: Inbound<'screenshot:error'>): void {
    const pending = this.pendingScreenshots.get(msg.requestId)
    if (!pending) return
    // `||` for the reason `handleUITreeError` gives.
    pending.reject(new Error(msg.message || 'Screenshot failed'))
  }

  private flushResourceBuffers(): void {
    if (this.resourceBuffers.size === 0) return
    const db = getDb()
    const insert = db.prepare('INSERT INTO agent_resources (agent_name, cpu_percent, mem_percent) VALUES (?, ?, ?)')
    db.transaction(() => {
      for (const [agentName, buf] of this.resourceBuffers.entries()) {
        if (buf.cpu.length === 0) continue
        const avgCpu = buf.cpu.reduce((a, b) => a + b, 0) / buf.cpu.length
        const avgMem = buf.mem.reduce((a, b) => a + b, 0) / buf.mem.length
        insert.run(agentName, avgCpu, avgMem)
      }
    })()
    this.resourceBuffers.clear()
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.warnTrustedProxyWithoutXffOnce(req)
    const corsHeaders = resolveCorsHeaders(req.headers.origin, this.corsAllowed)
    if (corsHeaders) {
      for (const [k, v] of Object.entries(corsHeaders)) res.setHeader(k, v)
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    // uploads — serve uploaded files
    const url = req.url ?? '/'

    if (url.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store')
      if (isCsrfBlocked(req.method, req.headers, this.corsAllowed)) {
        json(res, 403, { error: 'Cross-origin state-changing request blocked (CSRF protection)' })
        return
      }
    }
    if (url.startsWith('/uploads/')) {
      // Outside the router, so outside its catch: the auth check reads the database, and a throw here
      // would be an unhandled rejection that ends the process.
      try {
        if (!requireViewAuth(req, res)) return
      } catch (err) {
        logger.error('upload auth failed:', err)
        if (!res.headersSent) json(res, 500, { error: 'Internal server error' })
        return
      }
      await this.serveUpload(req, res)
      return
    }

    // API routes
    const handled = await this.router.handle(req, res)
    if (handled) return

    // An unmatched /api/ request is a client mistake, not a page. The SPA fallback below answers with the
    // dashboard's index.html and a 200, so a script calling a misspelled or removed endpoint sees success and
    // an HTML body instead of a 404 (#1363). A path that exists with another method lands here too: the router
    // only matches a route by method, so this answers it 404 rather than 405.
    if (url === '/api' || url.startsWith('/api/')) {
      json(res, 404, { error: 'Not found' })
      return
    }

    // SPA static fallback
    await this.serveStatic(req, res)
  }

  /**
   * Serves one build to the agent that was just told to install it.
   *
   * **The ticket is the whole credential, and it travels in a header.** No PAT is asked for —
   * requiring one would break `tapflow start`, whose agent connects on loopback with no token at
   * all. In a URL the ticket would reach the request log the first time this handler threw
   * (`router.ts` logs `${method} ${url}`, and its redaction only knows PAT and JWT shapes) and every
   * reverse proxy's access log besides.
   *
   * The three failures are answered separately because a user does something different about each:
   * a ticket nobody minted, a ticket that sat too long, and a file that went away between the mint
   * and the fetch. Collapsing them is the defect this change exists to stop repeating.
   */
  private handleBuildDownload(req: http.IncomingMessage, res: http.ServerResponse): void {
    const ticket = req.headers['x-tapflow-build-ticket']
    if (typeof ticket !== 'string' || ticket === '') {
      return json(res, 401, { error: 'Missing X-Tapflow-Build-Ticket' })
    }
    const found = this.buildTickets.redeem(ticket)
    if (found === 'unknown') {
      return json(res, 404, { error: 'This build ticket is not valid. It may already have been used.' })
    }
    if (found === 'expired') {
      return json(res, 410, { error: 'This build ticket expired before it was used.' })
    }
    if (!getDb().prepare('SELECT 1 FROM builds WHERE id = ?').get(found.buildId)) {
      return json(res, 404, { error: 'Build not found' })
    }

    let size: number
    try {
      size = fs.statSync(found.filePath).size
    } catch {
      return json(res, 404, { error: 'The build file is no longer on the relay.' })
    }

    // Set even though the agent compares against `buildBytes` instead: a correct header costs
    // nothing and helps anything else that looks. It is not the check — a proxy may drop it.
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size })
    // **`pipe` does not destroy its source when the destination goes away** — it only unpipes — so an
    // aborted download leaves the read stream and its file descriptor open for the life of the
    // process. Measured: after a client abort, `rs.destroyed` is still false and the fd still stats.
    // On this route an abort is the *ordinary* failure, not an edge case: the agent's own idle
    // timeout destroys the request, and so does an agent that exits or a link that drops. Enough of
    // them and the relay hits its descriptor limit and stops accepting connections at all.
    const rs = fs.createReadStream(found.filePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }

  private async serveUpload(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '/').split('?')[0]
    const filePath = path.join(this.uploadsDir, urlPath.replace('/uploads/', ''))
    const resolved = path.resolve(filePath)
    if (!resolved.startsWith(path.resolve(this.uploadsDir) + path.sep)) {
      res.writeHead(403); res.end('Forbidden'); return
    }
    if (!await fileExists(filePath)) {
      res.writeHead(404); res.end('Not found'); return
    }
    // **The client may already be gone.** The `res.on('close', ...)` listener below is what keeps
    // the read stream from holding its descriptor open when the connection goes — but a connection
    // that closed *during* the `await` above has already fired its `close` event, so a listener
    // registered afterwards never runs. The read stream is then the only thing left holding the
    // file, which is exactly what that listener exists to prevent. The response is gone either
    // way, so there is nothing left to stream to: stop before the stream is opened.
    if (res.destroyed) return
    const contentType = MIME_TYPES[path.extname(filePath)] ?? 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': contentType })
    // Same leak as `handleBuildDownload` above, and the same one line closes it.
    const rs = fs.createReadStream(filePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }

  private async serveStatic(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '/').split('?')[0]
    let filePath = path.join(this.publicDir, urlPath === '/' ? '/index.html' : urlPath)

    // **Contained before anything is read or probed.** `req.url` is the raw request target and Node does
    // not normalise it, so `/../../etc/passwd` reached `path.join` intact and the join walked out of
    // `publicDir` — unauthenticated, and the relay's environment and database were one request away.
    // `serveUpload` has had this check since #173. Checked on the joined path because the index lookup and
    // the `.br`/`.gz` siblings below are all derived from it; the separator keeps a sibling directory
    // whose name starts with `publicDir`'s outside.
    if (!path.resolve(filePath).startsWith(path.resolve(this.publicDir) + path.sep)) {
      res.writeHead(404); res.end('Not found'); return
    }

    // Try exact file, then <path>/index.html, then SPA fallback → index.html
    let exists = await fileExists(filePath)
    if (!exists) {
      const withIndex = path.join(filePath, 'index.html')
      if (await fileExists(withIndex)) {
        filePath = withIndex
        exists = true
      } else {
        // SPA fallback → index.html
        filePath = path.join(this.publicDir, 'index.html')
        exists = await fileExists(filePath)
      }
    }

    if (!exists) {
      res.writeHead(404); res.end('Not found'); return
    }

    const contentType = MIME_TYPES[path.extname(filePath)] ?? 'text/html'
    const headers: Record<string, string> = { 'Content-Type': contentType }

    // HTML entry points (including SPA fallbacks for missing or directory paths under /assets/)
    // must revalidate on every load so updates are picked up immediately.
    // Content-hashed build assets never change → cache them forever.
    if (filePath.endsWith('index.html')) {
      headers['Cache-Control'] = 'no-cache'
    } else if (urlPath.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable'
    }

    // Serve precompressed siblings (.br or .gz) when accepted (precompressed → no runtime CPU on the stream path).
    const acceptHeader = req.headers['accept-encoding']
    const accept = Array.isArray(acceptHeader) ? acceptHeader.join(',') : acceptHeader ?? ''

    // **An explicit coding outranks `*`, rather than being maxed with it.** RFC 9110 §12.5.3 gives
    // the more specific match precedence, and taking the maximum across both meant
    // `Accept-Encoding: br;q=0, *` answered 1 for `br` — serving brotli to a client that named it
    // and refused it. The two are tracked apart and the wildcard is consulted only when the coding
    // was never named.
    const parseQuality = (codingName: string): number => {
      let named = -1
      let wildcard = -1
      for (const token of accept.split(',')) {
        const [name, ...params] = token.trim().split(';')
        const coding = name.trim().toLowerCase()
        if (coding !== codingName && coding !== '*') continue
        // Lowercased because RFC 9110 §5.6.6 makes parameter names case-insensitive: `br;Q=0` was
        // missed, fell through to the default weight of 1, and served brotli to a client that had
        // refused it. The qvalue itself is numeric, so folding the whole token is safe.
        const qParam = params.map((p) => p.trim().toLowerCase()).find((p) => p.startsWith('q='))
        const q = qParam ? Number(qParam.slice(2)) : 1
        if (Number.isNaN(q)) continue
        if (coding === '*') wildcard = Math.max(wildcard, q)
        else named = Math.max(named, q)
      }
      return named >= 0 ? named : wildcard
    }

    const brQ = parseQuality('br')
    const gzQ = Math.max(parseQuality('gzip'), parseQuality('x-gzip'))

    // **`Vary` unconditionally, and that is what lets the probes below be skipped.** It declares a
    // cache key rather than describing this response: a shared cache that stored the uncompressed
    // body without it would hand that body to the next client, which may accept brotli. Deriving it
    // from "does a sibling exist" is what forced a `stat` on every static request even when the
    // client asked for no encoding at all — a syscall per asset per request, on the path this exists
    // to make cheaper. Set it always, and ask the filesystem only about codings that could be served.
    headers['Vary'] = 'Accept-Encoding'

    // Both siblings are asked at once: they are independent filesystem calls, and one round trip
    // is cheaper than two in sequence on the path that serves every asset.
    const [hasBr, hasGz] = await Promise.all([
      brQ > 0 ? fileExists(filePath + '.br') : false,
      gzQ > 0 ? fileExists(filePath + '.gz') : false,
    ])

    // **The client may already be gone.** The last `await` above is the last point at which the
    // connection can go quiet, and a connection that closed during it has already fired its
    // `close` event. The `res.on('close', ...)` listener registered further down would therefore
    // never run, and the read stream would be the only thing left holding the file — which is
    // exactly what that listener exists to prevent. The response is gone either way, so there is
    // nothing left to stream to: stop before the stream is opened.
    if (res.destroyed) return

    let servePath = filePath
    if (brQ > 0 && hasBr && (gzQ <= 0 || !hasGz || brQ >= gzQ)) {
      servePath = filePath + '.br'
      headers['Content-Encoding'] = 'br'
    } else if (gzQ > 0 && hasGz) {
      servePath = filePath + '.gz'
      headers['Content-Encoding'] = 'gzip'
    }

    res.writeHead(200, headers)
    // Same leak as `handleBuildDownload` above, and the same one line closes it.
    const rs = fs.createReadStream(servePath)
    res.on('close', () => { rs.destroy() })
    rs.on('error', () => { res.destroy() })
    rs.pipe(res)
  }
}
