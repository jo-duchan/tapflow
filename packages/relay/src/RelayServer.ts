import http from 'http'
import https from 'https'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import { WebSocketServer, WebSocket } from 'ws'
import { SessionManager } from './SessionManager.js'
import type { Session } from './SessionManager.js'
import type { GateTiming } from './admission/HostBootGate.js'
import { BootAdmission } from './admission/BootAdmission.js'
import { automatedCapOverride, DeviceCapacity } from './admission/DeviceCapacity.js'
import { DeviceLease } from './admission/DeviceLease.js'
import { directionOf, parseInbound } from '@tapflowio/protocol/validate'
import type { ParsedInbound, ParseResult } from '@tapflowio/protocol/validate'
import { Router, json } from './router.js'
import { requireViewAuth, requireAuth } from './middleware/auth.js'
import { WS_AGENT_OWNER_REASON, WS_SCOPE_REASON, type AuthChange } from './lib/connectionAuth.js'
import { isExternalAddress, isTunnelIngress, markTunnelIngress, resolveClientAddress } from './lib/clientAddress.js'
import { resolveCorsHeaders } from './lib/cors.js'
import { isCsrfBlocked } from './lib/csrf.js'
import { pickLanAddress, runningInContainer } from './lib/lanAddress.js'
import { containerWithoutAgentUrlWarning, containerWithoutPublicUrlWarning } from './lib/proxyConfig.js'
import { config, getJwtSecret, type LaunchDefaults } from './lib/config.js'
import { forTeammates, resolveAgentRelayUrl, resolvePublicBaseUrl, type TunnelRuntime } from './lib/publicUrl.js'
import { getDb } from './db.js'
import { handleLogin, handleLogout, handleMe, handleChangePassword, handleInit, handleAuthStatus } from './api/auth.js'
import { handleVerify, handleAccept } from './api/invitations.js'
import { createLogger } from '@tapflowio/agent-core'
import { acquireLoopStallWatch, DEFAULT_BACKPRESSURE_BYTES } from '@tapflowio/agent-core/utils'

const logger = createLogger('relay')

/** The `client` id a connection claims in its upgrade URL's query. Read from the query alone, because `new URL` throws on a
 *  request target such as `//` (it parses as an empty host), and a throw in the `connection` handler ends the relay. */
export function clientClaimOf(url: string | undefined): string | null {
  const q = url === undefined ? -1 : url.indexOf('?')
  return q === -1 || url === undefined ? null : new URLSearchParams(url.slice(q + 1)).get('client')
}


import { handleVerifyReset, handleDoReset, handleSendMemberReset } from './api/passwordReset.js'
import { handleListBuilds, handleGetBuild, handleUpdateBuild, handleUploadBuild, handleScheduleBuildDeletion, handleCancelBuildDeletion, handleDeleteBuild, purgeExpiredBuilds } from './api/builds.js'
import type { BuildFileDirs } from './lib/buildDeletion.js'
import { handleListApps, handleCreateApp, handleUpdateApp, handleDeleteApp, handleMergeApp, handleSplitApp } from './api/apps.js'
import { handleDeviceFavourite, handlePutDevicePrefs } from './api/devicePrefs.js'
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
import { CaptureStore } from './capture/CaptureStore.js'
import { CaptureRelay } from './capture/CaptureRelay.js'
import { FlowCapturePreference } from './capture/preference.js'
import { DeviceReads } from './DeviceReads.js'
import { FieldReads } from './FieldReads.js'
import { InboundRejections } from './InboundRejections.js'
import { ShutdownRequesters } from './ShutdownRequesters.js'
import { StreamRelay } from './StreamRelay.js'
import { NetworkStateRequests } from './NetworkStateRequests.js'
import { Watchers } from './Watchers.js'
import { AppLogRelay } from './AppLogRelay.js'
import { bundleOfBuild, Installs } from './Installs.js'
import { AgentDeviceLists } from './AgentDeviceLists.js'
import { agentGraceMs, AgentSockets } from './AgentSockets.js'
import { DeviceDescription } from './DeviceDescription.js'
import { DeviceLifecycle } from './DeviceLifecycle.js'
import { DeviceListing } from './DeviceListing.js'
import { SessionSeats } from './SessionSeats.js'
import { DeviceRequests } from './DeviceRequests.js'
import { InputRelay } from './InputRelay.js'
import { Launches } from './Launches.js'
import { PENDING_BOOT_TTL_MS, PendingBoots } from './PendingBoots.js'
import { ProxyWarnings } from './ProxyWarnings.js'
import { RelayLog } from './RelayLog.js'
import { ResourceHistory } from './ResourceHistory.js'
import { ownershipRefusal, refuseMalformed } from './refusals.js'
import { SocketCredentials } from './SocketCredentials.js'
import { HEARTBEAT_MS, SocketLiveness } from './SocketLiveness.js'
import { runStartupChecks } from './startupChecks.js'
import { StaticFiles } from './StaticFiles.js'
import { UploadedFiles } from './UploadedFiles.js'
import { sendTo, type Inbound } from './wire.js'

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
  private readonly staticFiles: StaticFiles
  private uploadsDir: string
  private router: Router
  private readonly resourceHistory = new ResourceHistory()
  private readonly log: RelayLog
  private recordingsDir: string = ''
  private runScreenshotsDir: string = ''
  private runVideosDir: string = ''
  private purgeRecordingsTimer: ReturnType<typeof setInterval> | null = null
  private purgeBuildsTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  /** When the last heartbeat sweep ran, by the same clock `SocketLiveness` judges with. */
  private lastSweepAt = 0
  private releaseStallWatch: (() => void) | null = null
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
  private wsRoles = new Map<WebSocket, 'agent' | 'browser' | 'stream'>()
  private readonly rejections = new InboundRejections()
  private readonly credentials: SocketCredentials
  private readonly liveness = new SocketLiveness()
  private readonly proxyWarnings: ProxyWarnings
  // Set by `stop()`. Its own `terminate()` loop fires a close for every socket, and a hold armed
  // from there would outlive the server it belongs to — the exact hazard the clearing above it is
  // for, arriving a few lines later.
  private stopping = false
  // True when the connection's remote IP is public (not loopback / private LAN) — the agent uses
  // this to downscale harder for bandwidth on external viewers.
  private wsExternal = new Map<WebSocket, boolean>()
  /** How long a tracked boot lives without an answer. An option so tests can shrink the
   *  180s horizon; production always takes the default. */
  private readonly pendingBootTtlMs: number
  private readonly boots: BootAdmission
  private readonly description: DeviceDescription
  private readonly lifecycle: DeviceLifecycle
  private readonly seats: SessionSeats
  private readonly lease: DeviceLease
  private readonly listing: DeviceListing
  private readonly agents: AgentSockets
  private readonly deviceLists: AgentDeviceLists
  private readonly capacity: DeviceCapacity
  private readonly corsAllowed: Set<string>
  private readonly uploadedFiles: UploadedFiles
  private readonly deviceReads: DeviceReads
  private readonly fieldReads: FieldReads
  private readonly streams: StreamRelay
  private readonly networkStates: NetworkStateRequests
  private readonly watchers: Watchers
  private readonly captureRelay: CaptureRelay
  private readonly appLogs: AppLogRelay
  private readonly installs: Installs
  private readonly launches: Launches
  private readonly inputs: InputRelay
  private readonly requests: DeviceRequests
  private readonly pendingBoots: PendingBoots
  private readonly shutdownRequesters = new ShutdownRequesters()
  /** Flow Capture (#1125): each person's setting, and the steps kept for them in memory. */
  private readonly flowCapturePref = new FlowCapturePreference()
  private readonly captures = new CaptureStore({
    isEnabled: (user) => this.flowCapturePref.isEnabled(user),
    chromeOf: (sessionId) => this.sessions.get(sessionId)?.chromeData,
    offlineOf: (sessionId) => this.sessions.get(sessionId)?.networkOffline,
    readField: (sessionId) => this.fieldReads.readField(sessionId),
    readKeyboard: (sessionId) => this.fieldReads.readKeyboard(sessionId),
  })

  constructor(private readonly options: { port: number; listenHost?: string; publicDir?: string; uploadsDir?: string; idleTimeoutMs?: number; wsBackpressureBytes?: number; screenshotTimeoutMs?: number; uiTreeTimeoutMs?: number; trustedProxies?: string[]; corsOrigins?: string[]; tls?: { cert: string; key: string }; agentGraceMs?: number; pendingBootTtlMs?: number; bootGate?: Partial<GateTiming>; evictionGraceMs?: number; tunnel?: TunnelRuntime; tunnelPort?: number; launchDefaults?: LaunchDefaults }) {
    // 0 on both sides is two ephemeral ports, which is what the tests ask for.
    if (options.tunnelPort !== undefined && options.tunnelPort !== 0 && options.tunnelPort === options.port) {
      throw new Error(`The tunnel port (${options.tunnelPort}) must differ from the relay port. Set TAPFLOW_TUNNEL_PORT to another port.`)
    }
    this.proxyWarnings = new ProxyWarnings(options.trustedProxies ?? [])
    this.log = new RelayLog(options.trustedProxies ?? [])
    this.corsAllowed = new Set(options.corsOrigins ?? [])
    const graceMs = agentGraceMs(options.agentGraceMs)
    this.pendingBootTtlMs = options.pendingBootTtlMs ?? PENDING_BOOT_TTL_MS
    this.sessions = new SessionManager({
      idleTimeoutMs: options.idleTimeoutMs,
      // Before the sockets are forgotten, so each one is told why its picture stopped.
      onWatchersEvicted: (sessionId, sockets, reason) => this.watchers.evicted(sessionId, sockets, reason),
    })
    this.capacity = new DeviceCapacity(this.sessions, {
      capOverride: automatedCapOverride(),
      bootTtlMs: this.pendingBootTtlMs,
      evictionGraceMs: options.evictionGraceMs,
    })
    this.deviceReads = new DeviceReads(this.sessions, options)
    this.fieldReads = new FieldReads(this.sessions, options.trustedProxies ?? [])
    this.streams = new StreamRelay(this.sessions, options.wsBackpressureBytes ?? DEFAULT_BACKPRESSURE_BYTES)
    this.networkStates = new NetworkStateRequests(this.sessions)
    this.watchers = new Watchers(this.sessions, this.streams, (ws, session) => this.ownsSession(ws, session))
    this.credentials = new SocketCredentials(this.corsAllowed, this.watchers, this.log, (ws) => this.wsRoles.get(ws))
    this.captureRelay = new CaptureRelay(this.sessions, this.captures, this.watchers, {
      dispatchTarget: (ws, sessionId) => this.dispatchTarget(ws, sessionId),
      ownsSession: (ws, session) => this.ownsSession(ws, session),
    })
    this.appLogs = new AppLogRelay(this.sessions, bundleOfBuild)
    this.inputs = new InputRelay(this.sessions, this.captures, this.watchers, this.captureRelay, (ws, session) => this.ownsSession(ws, session))
    this.launches = new Launches({
      sessions: this.sessions,
      launchDefaults: options.launchDefaults,
      appLogs: this.appLogs,
      captures: this.captures,
      watchers: this.watchers,
      ownsSession: (ws, session) => this.ownsSession(ws, session),
    })
    this.pendingBoots = new PendingBoots(this.sessions, this.pendingBootTtlMs)
    this.staticFiles = new StaticFiles(options.publicDir ?? path.join(import.meta.dirname, '../public'))
    this.uploadsDir = options.uploadsDir ?? path.join(import.meta.dirname, '../uploads')
    this.uploadedFiles = new UploadedFiles(this.uploadsDir)
    this.installs = new Installs({
      sessions: this.sessions,
      uploadsDir: this.uploadsDir,
      uploadedFiles: this.uploadedFiles,
      appLogs: this.appLogs,
      captures: this.captures,
      watchers: this.watchers,
      ownsSession: (ws, session) => this.ownsSession(ws, session),
    })
    this.requests = new DeviceRequests({
      sessions: this.sessions,
      captures: this.captures,
      watchers: this.watchers,
      appLogs: this.appLogs,
      installs: this.installs,
      pendingBoots: this.pendingBoots,
      dispatchTarget: (ws, sessionId) => this.dispatchTarget(ws, sessionId),
    })
    this.boots = new BootAdmission({
      sessions: this.sessions,
      capacity: this.capacity,
      pendingBoots: this.pendingBoots,
      installs: this.installs,
      captures: this.captures,
      captureRelay: this.captureRelay,
      dispatchTarget: (ws, sessionId) => this.dispatchTarget(ws, sessionId),
      isExternal: (ws) => this.wsExternal.get(ws) ?? false,
    }, options.bootGate)
    this.description = new DeviceDescription(this.sessions, this.captures, this.watchers)
    this.lifecycle = new DeviceLifecycle({
      sessions: this.sessions,
      boots: this.boots,
      pendingBoots: this.pendingBoots,
      installs: this.installs,
      captures: this.captures,
      captureRelay: this.captureRelay,
      appLogs: this.appLogs,
      watchers: this.watchers,
      shutdownRequesters: this.shutdownRequesters,
      mayShutDown: (ws, session) => this.mayShutDown(ws, session),
      reachableTargetWithoutOwnership: (sessionId) => this.reachableTargetWithoutOwnership(sessionId),
      whoIs: (ws) => ({ user: this.userOf(ws), label: this.holderLabel(ws), name: this.personName(ws) }),
    })
    this.seats = new SessionSeats({
      sessions: this.sessions,
      boots: this.boots,
      lifecycle: this.lifecycle,
      captures: this.captures,
      captureRelay: this.captureRelay,
      appLogs: this.appLogs,
      streams: this.streams,
      networkStates: this.networkStates,
      watchers: this.watchers,
      shutdownRequesters: this.shutdownRequesters,
      liveness: this.liveness,
      ownsSession: (ws, session) => this.ownsSession(ws, session),
      ownerRecord: (ws) => this.ownerRecord(ws),
      whoIs: (ws) => ({ label: this.holderLabel(ws), name: this.personName(ws) }),
      watchUrlField: (sessionId) => this.watchUrlField(sessionId),
      removeSession: (sessionId) => this.removeSession(sessionId),
      forgetSessionState: (sessionId) => this.forgetSessionState(sessionId),
    })
    this.lease = new DeviceLease({
      sessions: this.sessions,
      capacity: this.capacity,
      boots: this.boots,
      seats: this.seats,
      ownsSession: (ws, session) => this.ownsSession(ws, session),
    })
    this.listing = new DeviceListing(this.sessions, this.boots, this.liveness, {
      ownerOf: (ws) => this.ownerOf(ws),
      userOf: (ws) => this.userOf(ws),
    })
    this.agents = new AgentSockets({
      sessions: this.sessions,
      credentials: this.credentials,
      liveness: this.liveness,
      boots: this.boots,
      pendingBoots: this.pendingBoots,
      installs: this.installs,
      deviceReads: this.deviceReads,
      shutdownRequesters: this.shutdownRequesters,
      captureRelay: this.captureRelay,
      watchers: this.watchers,
      log: this.log,
      removeSession: (sessionId) => this.removeSession(sessionId),
    }, graceMs)
    this.deviceLists = new AgentDeviceLists({
      sessions: this.sessions,
      agents: this.agents,
      capacity: this.capacity,
      installs: this.installs,
      shutdownRequesters: this.shutdownRequesters,
      log: this.log,
      removeSession: (sessionId) => this.removeSession(sessionId),
    })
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
        hasInFlightInstall: (buildId) => this.installs.inUse(buildId),
      }),
      onDeleted: (buildId, info) => {
        this.installs.buildDeleted(buildId)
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
    this.router.get('/api/v1/build-download', (req, res) => this.uploadedFiles.serveBuild(req, res))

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

    this.router.get('/api/v1/logs', (req, res) => this.log.serve(req, res))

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
      (req, res, params) => this.deviceReads.screenshot(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/ui-tree',
      (req, res, params) => this.deviceReads.uiTree(req, res, params))
    this.router.post('/api/v1/sessions/:sessionId/reach',
      (req, res, params) => this.deviceReads.reach(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/field',
      (req, res, params) => this.fieldReads.serve(req, res, params))
  }

  pushLog(msg: string): void {
    this.log.add(msg)
  }

  start(): Promise<void> {
    // Creates this install's JWT secret if it has none. Here rather than at import, so commands
    // that never run a relay stop leaving one behind — and a write failure is still a boot failure.
    getJwtSecret()
    runStartupChecks(this.options.launchDefaults)
    purgeExpiredRecordings(this.recordingsDir)
    // periodic: relay-purge
    this.purgeRecordingsTimer = setInterval(() => purgeExpiredRecordings(this.recordingsDir), 24 * 60 * 60 * 1000)
    this.purgeRecordingsTimer.unref()

    this.resourceHistory.start()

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

    this.lastSweepAt = Date.now()
    // periodic: relay-heartbeat
    this.heartbeatTimer = setInterval(() => { this.noteLateSweep(); this.runHeartbeat() }, HEARTBEAT_MS)
    this.heartbeatTimer.unref()
    this.releaseStallWatch ??= acquireLoopStallWatch()
    this.proxyWarnings.stateRule()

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
    if (this.purgeBuildsTimer) { clearInterval(this.purgeBuildsTimer); this.purgeBuildsTimer = null }
    this.resourceHistory.stop()
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null }
    this.releaseStallWatch?.(); this.releaseStallWatch = null
    this.stopping = true
    this.agents.stop()
    this.networkStates.clear()
    this.shutdownRequesters.clear()
    // Same argument as the holds above: an expiry firing after `stop()` would run against a dead
    // server, and an unref'd 180s timer still outlives the test runner's process.
    this.pendingBoots.clear()
    this.installs.clear()
    this.boots.stop()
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

  // Terminate sockets that missed the previous pong; ping the rest. Covers all roles via wss.clients.
  // Every socket's credential is re-checked on the same sweep: this is the guarantee that a removed
  // member, a revoked or expired token, or an expired session cookie loses an open socket within one
  // interval, whatever path the change took. `onAuthChanged` is the same check run early.
  private runHeartbeat(clients: Iterable<WebSocket> = this.wss.clients): void {
    this.credentials.revalidate(clients)
    // Agents one line each; everything else summed, because a relay waking from sleep finds every socket
    // stale at once and one line per browser tab would push the agent lines out of the log buffer.
    const others = new Map<string, number>()
    for (const ws of clients) {
      if (!this.liveness.isAlive(ws)) {
        const role = this.wsRoles.get(ws)
        if (role === 'agent') {
          this.agents.terminated(ws)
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
      this.log.add(`heartbeat terminated ${[...others].map(([role, n]) => `${n} ${role}`).join(', ')} socket(s)`)
    }
    this.deviceLists.removeVacated()
  }

  /** A sweep that runs late means this process was held, or the machine slept: the pongs it judges were
   *  never read, so its terminations say nothing about the clients. Same clock as `SocketLiveness`. */
  private noteLateSweep(now: number = Date.now()): void {
    const late = now - this.lastSweepAt - HEARTBEAT_MS
    if (late > HEARTBEAT_MS / 2) {
      this.log.add(`heartbeat sweep ran ${Math.round(late / 1000)}s late — the relay was stalled or the system slept; this sweep may end sockets that were alive`)
    }
    this.lastSweepAt = now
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
    this.credentials.revalidate(this.wss.clients, affected)
  }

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

  // 갱신된 cert를 재시작 없이 핫스왑한다(https 종단일 때만 의미 있음).
  updateTlsContext(material: { cert: string; key: string }): void {
    for (const server of [this.httpServer, this.tunnelServer]) {
      if (server instanceof https.Server) {
        server.setSecureContext({ cert: material.cert, key: material.key })
      }
    }
  }

  /** A session is gone for good: from the manager, from the per-session state, and from the boot gate. */
  private removeSession(sessionId: string): void {
    const removing = this.sessions.get(sessionId)
    if (removing) this.captureRelay.disarm(removing)
    // Here and not in `forgetSessionState`, which `session:leave` also runs: an MCP client that borrowed the device and
    // leaves must not take the person's capture with it (a borrow has sealed it already, at the join).
    this.captures.seal(sessionId)
    // Before the removal, which takes the agent socket the unwatch goes out on.
    this.appLogs.end(sessionId)
    this.sessions.remove(sessionId)
    this.installs.forgetSession(sessionId)
    this.forgetSessionState(sessionId)
    this.boots.event({ kind: 'session-removed', sessionId })
  }

  /**
   * Drop the stream, app log, network and boot records kept under this id. **One place, because the ways a session ends
   * are several**: `session:end`, `session:leave`, the agent going away, the idle timer, a device gone from a re-register.
   * Not the capture or the installs: `removeSession` has those, because `session:leave` runs this too.
   */
  private forgetSessionState(sessionId: string): void {
    this.streams.forget(sessionId)
    this.appLogs.forget(sessionId)
    this.networkStates.forget(sessionId)
    // Tracked boots die with the session too (#885 review). These paths — `session:end`,
    // `session:leave`, the cross-identity removal — bypass `AgentSockets.evict`, so without this
    // the entry outlives the session it names. Harmless but unbounded: a late correlated reply
    // still clears via `PendingBoots.settle`, and `answerStranded` sends nothing for a gone session,
    // so this only bounds the map. Scoped by session, never by socket, so a rebound session's
    // entry — which lives on under the same id — is untouched.
    this.pendingBoots.forgetSessions(new Set([sessionId]))
  }

  // Extracted so tests can simulate non-loopback origins (all test traffic is loopback).
  private remoteAddressOf(request: http.IncomingMessage): string {
    return request.socket.remoteAddress ?? ''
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
    if (!viaTunnel) this.proxyWarnings.forwardedForUnlisted(socketAddr, forwardedFor)
    this.proxyWarnings.forwardedForMissing(request, socketAddr)
    const { addr, isLocal } = resolveClientAddress({
      socketAddr,
      forwardedFor,
      trustedProxies: this.options.trustedProxies ?? [],
      viaTunnel,
    })
    const admitted = this.credentials.admit(ws, request, addr, isLocal)
    if (!admitted) return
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
    this.ownerKey.set(ws, ownerKeyFor(admitted.userId, claimed))

    this.liveness.track(ws)
    if (admitted.role === 'browser') this.wsRoles.set(ws, 'browser')
    // 'first-message' → role is determined by the first message (agent:register / stream:register)

    ws.on('message', (data, isBinary) => {
      // Closed for a credential that stopped being valid: nothing it sends after that counts, even
      // before its close reply arrives.
      if (this.credentials.isRevoked(ws)) return
      if (isBinary) {
        this.streams.forward(ws, data as Buffer)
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
      if (!inbound.ok) this.rejections.log(ws, inbound)
      if (!this.settleRole(ws, inbound)) return
      if (!inbound.ok) {
        // **After the role gate, never before it**, so a browser spoofing an agent-only type gets 1008
        // and no reply. That is the whole of the claim: an agent- or stream-role socket whose token also
        // carries `view` (or a local one) sending a malformed browser request passes the gate and *is*
        // answered — without `view` it was already closed above. Harmless, and worth stating rather than implying
        // otherwise — such a socket already gets an answer on the well-formed path (`InputRelay` tells
        // it `not-session-owner`), and this reply says strictly less than that one.
        if (inbound.reason === 'bad-payload') refuseMalformed(ws, inbound)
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
      if (this.wsRoles.get(ws) === 'agent' && !this.stopping) this.agents.logClose(ws, code, reason)
      this.wsRoles.delete(ws)
      this.wsExternal.delete(ws)
      this.shutdownRequesters.forget(ws)
      // Agent main socket disconnected → hold its sessions open for a moment in case the agent is
      // coming back (#426), rather than ending them where they stand.
      if (this.agents.disconnected(ws)) return

      // Stream socket disconnected → clear the streamSocket reference.
      //
      // **No `return`.** One socket can be both: the role gate refuses a `browser`-role socket sending a
      // non-browser type, and says nothing about a `stream`-role one sending `session:start` — so a
      // socket that registered a stream first can go on to hold sessions. Returning here skipped the
      // release below for exactly those, which is the state the loop exists to end.
      const streamSession = this.sessions.getByStreamSocket(ws)
      if (streamSession) this.sessions.clearStreamSocket(streamSession.id)

      // A watcher leaving changes nothing for the session it watched — no release, no timer, no IDR.
      this.watchers.forgetSocket(ws)

      // Browser socket disconnected → its sessions are released.
      //
      // The `stopping` guard is `AgentSockets.disconnected`'s, for its stated reason: `stop()` terminates every
      // client, and a timer armed on the way out survives the promise `stop()` resolves. That would be
      // one stray timer per held session.
      if (this.stopping) return
      this.seats.disconnected(ws)
      // A run is its runner's socket: the flow runner does not reconnect, so the last socket with its key
      // closing is the end of that run, finished or not. Not done while stopping (above) — a relay going
      // down has not seen the runner go, and the runner may still finish the run against the next one.
      //
      // Caught because this is an event listener: a database fault here (a full disk) would be uncaught and end
      // the relay — the rule `SocketCredentials.admit` states for its own reads. A run missed here is closed by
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
    // What the credentials allow the first frame to make of this socket (`classifyConnection`). With no role yet, no
    // entry is a socket that may become anything: a local one.
    const grants = this.credentials.grantsOf(ws)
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

  private route(ws: WebSocket, msg: ParsedInbound, raw: Readonly<Record<string, unknown>>): void {

    switch (msg.type) {
      // ── Agent → Relay ─────────────────────────────────────────────────────
      case 'agent:resources':    this.handleAgentResources(ws, msg); break
      case 'agent:register':     this.agents.register(ws, msg); break
      case 'agent:devices':      this.deviceLists.receive(ws, msg); break
      case 'screenshot:done':    this.deviceReads.screenshotDone(msg); break
      case 'screenshot:error':   this.deviceReads.screenshotFailed(msg); break
      case 'ui:tree:response':   this.deviceReads.uiTreeDone(msg); break
      case 'ui:tree:error':      this.deviceReads.uiTreeFailed(msg); break
      case 'ui:reach:response':  this.deviceReads.reachDone(ws, msg); break
      case 'ui:field:response':  this.fieldReads.fieldDone(ws, msg); break
      case 'ui:keyboard:response': this.fieldReads.keyboardDone(ws, msg); break
      case 'capture:touched':    this.captureRelay.touched(ws, msg); break
      case 'capture:landed':     this.captureRelay.landed(ws, msg); break
      case 'capture:missed':     this.captureRelay.missed(ws, msg); break
      case 'agents:list':      this.listing.answer(ws); break

      // ── Session / Stream lifecycle ─────────────────────────────────────────
      case 'session:start':    this.seats.start(ws, msg); break
      case 'session:activity': {
        // A holder's name for what it is about to do (A2), for its watchers only. Unanswered either way, so an
        // unowned one is simply dropped; the schema already capped its length. **Its content is trusted, not
        // checked**: the rule that it carries nothing typed binds the sender (`activityLabel` is the only producer),
        // and a holder that broke it could show no more than it already can on the screen its watchers see.
        const session = this.sessions.get(msg.sessionId)
        const label = msg.label.trim()
        if (session && label && this.ownsSession(ws, session)) this.watchers.tellAction(session.id, { kind: 'label', label })
        break
      }
      case 'session:capture-phase': {
        // An MCP Verify's start and end (#1400), for watchers only, and stored nowhere. Only from a holder that joined
        // as `mcp`: a passed end offers a YAML as replayed, and a dashboard or flow-runner holder never replays one.
        // Like a label, its content is the sender's word; the YAML is logged nowhere.
        const session = this.sessions.get(msg.sessionId)
        if (session && session.holderKind === 'mcp' && this.ownsSession(ws, session)) {
          this.watchers.tell(session.id, { type: 'watch:capture-phase', sessionId: session.id, at: Date.now(), phase: msg.phase })
        }
        break
      }
      case 'watch:start':      this.watchers.start(ws, msg.sessionId); break
      // Unanswered, like `session:leave`: nobody waits on it, and closing the socket does the same.
      case 'watch:stop':       this.watchers.stop(ws, msg.sessionId); break
      case 'session:end':      this.seats.end(ws, msg); break
      case 'session:leave':    this.seats.leave(ws, msg); break
      case 'stream:register': {
        const session = this.sessions.get(msg.sessionId)
        if (session) {
          this.sessions.setStreamSocket(session.id, ws)
          sendTo(ws, { type: 'stream:registered' })
        }
        break
      }

      // ── Agent → Browser ────────────────────────────────────────────────────
      case 'session:chrome': this.description.chrome(msg, raw); break
      case 'device:postures': this.description.postures(msg, raw); break
      case 'session:deviceInfo': this.description.deviceInfo(msg, raw); break
      case 'device:booting': this.lifecycle.booting(msg, raw); break
      case 'device:boot-error': this.lifecycle.bootFailed(msg, raw); break
      case 'device:shutdown-done': this.lifecycle.shutdownDone(msg, raw); break
      case 'device:shutdown-error': this.lifecycle.shutdownFailed(msg, raw); break
      case 'device:ready': this.lifecycle.ready(msg, raw); break
      case 'app:log:run':
      case 'app:log':          this.appLogs.pass(ws, msg, raw); break
      case 'input:type-done':
      case 'input:type-error':
      case 'input:done':
      case 'input:error':      this.inputs.answered(msg, raw); break
      case 'app:install-done':
      case 'app:install-error':  this.installs.answered(ws, msg, raw); break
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
      case 'keyboard:toggled': this.requests.answered(msg, raw); break
      case 'network:state':
      case 'network:error':
      case 'clipboard:data':
      case 'clipboard:write-done':
      case 'clipboard:error': this.requests.answeredByOwnAgent(ws, msg, raw); break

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
        this.boots.request(ws, msg)
        break
      }
      case 'device:lease': {
        this.lease.request(ws, msg)
        break
      }
      case 'device:shutdown': this.lifecycle.requestShutdown(ws, msg); break
      // Door checks, one policy per request: an uncorrelatable request is not forwarded, not rebuilt and
      // not answered, because every reply these produce declares `requestId` as required.
      case 'app:install': this.installs.request(ws, msg); break
      case 'app:launch':  this.launches.request(ws, msg); break
      case 'open-url': this.requests.openUrl(ws, msg); break
      case 'app:clear-state': this.requests.clearState(ws, msg); break
      case 'device:keyboard-set': this.requests.setKeyboard(ws, msg); break
      case 'device:run-reset': this.requests.runReset(ws, msg); break
      case 'capture:observe':    this.captureRelay.observe(ws, msg); break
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
        this.inputs.pass(ws, msg)
        break
      }
      case 'input:touch:end':
      case 'input:pinch:end':
      case 'input:key':
      case 'input:button':
      case 'input:type': {
        // One policy at the door, as for the app commands: an uncorrelatable request is not forwarded and
        // not answered, because every reply it could produce declares `requestId` required.
        this.inputs.passAcked(ws, msg)
        break
      }
      case 'clipboard:read':
      case 'clipboard:write': this.requests.clipboard(ws, msg); break
      case 'network:set': this.requests.setNetwork(ws, msg); break
    }
  }

  private handleAgentResources(ws: WebSocket, msg: Inbound<'agent:resources'>): void {
    this.sessions.setResources(ws, msg.resources)
    const first = this.sessions.getAllByAgentSocket(ws)[0]
    if (first) this.boots.sampled(first, msg.resources)
    const agentName = first?.agentName
    if (agentName) this.resourceHistory.add(agentName, msg.resources)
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
   *  mirror-image question (`DeviceRequests.answeredByOwnAgent`) with the reason written beside it —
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

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.proxyWarnings.forwardedForMissing(req, this.remoteAddressOf(req))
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
      await this.uploadedFiles.serve(req, res)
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
    await this.staticFiles.serve(req, res)
  }
}
