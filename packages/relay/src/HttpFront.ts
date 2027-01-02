import type http from 'http'
import os from 'os'
import { createLogger } from '@tapflowio/agent-core'
import { Router, json } from './router.js'
import { requireViewAuth, requireAuth } from './middleware/auth.js'
import type { AuthChange } from './lib/connectionAuth.js'
import type { BuildFileDirs } from './lib/buildDeletion.js'
import { resolveCorsHeaders } from './lib/cors.js'
import { isCsrfBlocked } from './lib/csrf.js'
import { pickLanAddress, runningInContainer } from './lib/lanAddress.js'
import { containerWithoutAgentUrlWarning, containerWithoutPublicUrlWarning } from './lib/proxyConfig.js'
import { config } from './lib/config.js'
import { forTeammates, resolveAgentRelayUrl, resolvePublicBaseUrl, type TunnelRuntime } from './lib/publicUrl.js'
import { handleLogin, handleLogout, handleMe, handleChangePassword, handleInit, handleAuthStatus } from './api/auth.js'
import { handleVerify, handleAccept } from './api/invitations.js'
import { handleVerifyReset, handleDoReset, handleSendMemberReset } from './api/passwordReset.js'
import { handleListBuilds, handleGetBuild, handleUpdateBuild, handleUploadBuild, handleScheduleBuildDeletion, handleCancelBuildDeletion, handleDeleteBuild } from './api/builds.js'
import { handleListApps, handleCreateApp, handleUpdateApp, handleDeleteApp, handleMergeApp, handleSplitApp } from './api/apps.js'
import { handleDeviceFavourite, handlePutDevicePrefs } from './api/devicePrefs.js'
import { handleListWebhooks, handleCreateWebhook, handleUpdateWebhook, handleDeleteWebhook } from './api/webhooks.js'
import { handleListComments, handleCreateComment, handleDeleteComment } from './api/comments.js'
import { handleListMembers, handleInvite, handleUpdateMember, handleDeleteMember } from './api/team.js'
import { handleListTokens, handleCreateToken, handleRevokeToken } from './api/tokens.js'
import { handleGetSettings, handleUpdateSettings } from './api/settings.js'
import { handleUpdateProfile } from './api/profile.js'
import { handleUploadRecording, handleListRecordings, handleDownloadRecording } from './api/recordings.js'
import { handleEndVideo, handleOpenVideo, handleVideoChunk, handleVideoData, handleVideoIndex, videoSummaries } from './api/runVideos.js'
import { forgetStartedFlowsOfStoppedRuns, handleCreateRun, handleFinishRun, handleReportDevice, handleStartFlow, handleGetFlowScreenshot, handleGetRun, handleListRuns, handleReportFlow, handleUploadFlowScreenshot, type RunHolders } from './api/runs.js'
import { handleListAgents, handleGetAgentResources } from './api/agents.js'
import { handleDropSnapshot, handleGetSnapshot, handleGetThumbnail, handlePause, handlePutThumbnail, handleTakeSnapshot, handleUpdatePreferences } from './api/captures.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import type { FlowCapturePreference } from './capture/preference.js'
import type { DeviceReads } from './DeviceReads.js'
import type { FieldReads } from './FieldReads.js'
import type { Installs } from './Installs.js'
import type { ProxyWarnings } from './ProxyWarnings.js'
import type { RelayLog } from './RelayLog.js'
import type { SessionManager } from './SessionManager.js'
import type { StaticFiles } from './StaticFiles.js'
import type { UploadedFiles } from './UploadedFiles.js'

const logger = createLogger('relay')

interface HttpFrontDeps {
  dirs: BuildFileDirs
  corsAllowed: Set<string>
  trustedProxies: string[]
  tunnel: TunnelRuntime | undefined
  /** The port people reach this relay on, which is known only once it listens. */
  listeningPort: () => number
  remoteAddressOf: (req: http.IncomingMessage) => string
  /** Runs the credential check early, after a write that took access away: `RelayServer.onAuthChanged`. */
  onAuthChanged: (affected?: AuthChange) => void
  runHolders: RunHolders
  sessions: Pick<SessionManager, 'all' | 'watchersOf'>
  installs: Pick<Installs, 'inUse' | 'buildDeleted'>
  captures: CaptureStore
  flowCapturePref: FlowCapturePreference
  deviceReads: Pick<DeviceReads, 'screenshot' | 'uiTree' | 'reach'>
  fieldReads: Pick<FieldReads, 'serve'>
  uploadedFiles: Pick<UploadedFiles, 'serve' | 'serveBuild'>
  staticFiles: Pick<StaticFiles, 'serve'>
  proxyWarnings: Pick<ProxyWarnings, 'forwardedForMissing'>
  log: Pick<RelayLog, 'serve'>
}

/** What the relay answers over HTTP: which request goes to which handler, and the checks before any of them. */
export class HttpFront {
  private readonly router = new Router()

  constructor(private readonly deps: HttpFrontDeps) {
    this.registerRoutes()
  }

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.deps.proxyWarnings.forwardedForMissing(req, this.deps.remoteAddressOf(req))
    const corsHeaders = resolveCorsHeaders(req.headers.origin, this.deps.corsAllowed)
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
      if (isCsrfBlocked(req.method, req.headers, this.deps.corsAllowed)) {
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
      await this.deps.uploadedFiles.serve(req, res)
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
    await this.deps.staticFiles.serve(req, res)
  }

  private registerRoutes(): void {
    const u = this.deps.dirs.uploadsDir

    // auth
    this.router.get('/api/v1/auth/status', (req, res) => handleAuthStatus(req, res, this.deps.trustedProxies))
    this.router.post('/api/v1/auth/init', (req, res) => handleInit(req, res, this.deps.trustedProxies))
    this.router.get('/api/v1/auth/me', handleMe)
    this.router.post('/api/v1/auth/login', (req, res) => handleLogin(req, res, this.deps.trustedProxies))
    this.router.post('/api/v1/auth/logout', handleLogout)
    this.router.post('/api/v1/auth/change-password', (req, res) => handleChangePassword(req, res, this.deps.onAuthChanged))
    this.router.get('/api/v1/auth/reset-password/verify', handleVerifyReset)
    this.router.post('/api/v1/auth/reset-password', (req, res) => handleDoReset(req, res, this.deps.onAuthChanged))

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
    this.router.delete('/api/v1/apps/:id', (req, res, params) => handleDeleteApp(req, res, params, this.deps.dirs))

    // builds
    this.router.get('/api/v1/builds', handleListBuilds)
    this.router.get('/api/v1/builds/:id', handleGetBuild)
    this.router.patch('/api/v1/builds/:id', handleUpdateBuild)
    this.router.delete('/api/v1/builds/:id', (req, res, params) => handleDeleteBuild(req, res, params, {
      dirs: this.deps.dirs,
      runHolders: this.deps.runHolders,
      usageContext: () => ({
        sessions: this.deps.sessions.all(),
        watchersOf: (sessionId) => this.deps.sessions.watchersOf(sessionId),
        hasInFlightInstall: (buildId) => this.deps.installs.inUse(buildId),
      }),
      onDeleted: (buildId, info) => {
        this.deps.installs.buildDeleted(buildId)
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
    this.router.get('/api/v1/build-download', (req, res) => this.deps.uploadedFiles.serveBuild(req, res))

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
    this.router.post('/api/v1/team/invite', (req, res) => handleInvite(req, res, this.deps.tunnel))
    this.router.patch('/api/v1/team/members/:id', (req, res, params) => handleUpdateMember(req, res, params, this.deps.onAuthChanged))
    this.router.delete('/api/v1/team/members/:id', (req, res, params) => handleDeleteMember(req, res, params, (change) => {
      this.deps.onAuthChanged(change)
      // A removed member's typing goes with them, not when their device's countdown runs out.
      if (change) { this.deps.captures.sealUser(String(change.userId)); this.deps.flowCapturePref.forget(String(change.userId)) }
    }))
    this.router.post('/api/v1/team/members/:id/send-reset', (req, res, params) => handleSendMemberReset(req, res, params, this.deps.tunnel))

    // tokens
    this.router.get('/api/v1/tokens', handleListTokens)
    this.router.post('/api/v1/tokens', handleCreateToken)
    this.router.delete('/api/v1/tokens/:id', (req, res, params) => handleRevokeToken(req, res, params, this.deps.onAuthChanged))

    // settings
    this.router.get('/api/v1/settings', (req, res) => handleGetSettings(req, res, this.deps.dirs.runVideosDir))
    this.router.patch('/api/v1/settings', (req, res) => handleUpdateSettings(req, res, u))
    this.router.patch('/api/v1/profile', (req, res) => handleUpdateProfile(req, res, u))
    this.router.patch('/api/v1/me/preferences', (req, res) => handleUpdatePreferences(req, res, this.deps.captures, this.deps.flowCapturePref))
    this.router.post('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleTakeSnapshot(req, res, params, this.deps.captures))
    this.router.get('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleGetSnapshot(req, res, params, this.deps.captures))
    this.router.delete('/api/v1/sessions/:sessionId/capture/snapshot', (req, res, params) => handleDropSnapshot(req, res, params, this.deps.captures))
    this.router.put('/api/v1/sessions/:sessionId/capture/thumbnails/:requestId', (req, res, params) => handlePutThumbnail(req, res, params, this.deps.captures))
    this.router.get('/api/v1/sessions/:sessionId/capture/snapshot/thumbnails/:requestId', (req, res, params) => handleGetThumbnail(req, res, params, this.deps.captures))
    this.router.put('/api/v1/sessions/:sessionId/capture/pause', (req, res, params) => handlePause(req, res, params, this.deps.captures))
    this.router.delete('/api/v1/sessions/:sessionId/capture/pause', (req, res, params) => handlePause(req, res, params, this.deps.captures))

    // recordings
    this.router.post('/api/v1/recordings/upload', (req, res) => handleUploadRecording(req, res, this.deps.dirs.recordingsDir))
    this.router.get('/api/v1/recordings', (req, res) => handleListRecordings(req, res))
    this.router.get('/api/v1/recordings/:filename', (req, res) => handleDownloadRecording(req, res, this.deps.dirs.recordingsDir))

    // flow run records — written by `tapflow flow run`, read by the runs page
    this.router.post('/api/v1/runs', handleCreateRun)
    this.router.get('/api/v1/runs', (req, res) => handleListRuns(req, res, this.deps.runHolders))
    this.router.get('/api/v1/runs/:id', (req, res, params) => handleGetRun(req, res, params, this.deps.runHolders, videoSummaries))
    this.router.post('/api/v1/runs/:id/device', handleReportDevice)
    this.router.post('/api/v1/runs/:id/finish', handleFinishRun)
    this.router.post('/api/v1/runs/:id/flows/:idx', handleReportFlow)
    this.router.post('/api/v1/runs/:id/flows/:idx/start', handleStartFlow)
    this.router.post('/api/v1/runs/:id/flows/:idx/screenshot', (req, res, params) => handleUploadFlowScreenshot(req, res, params, this.deps.dirs.runScreenshotsDir))
    this.router.get('/api/v1/runs/:id/flows/:idx/screenshot', (req, res, params) => handleGetFlowScreenshot(req, res, params, this.deps.dirs.runScreenshotsDir))
    // a flow's video (A4) — uploaded by the runner while the flow runs, kept by the retention policy
    this.router.post('/api/v1/runs/:id/flows/:idx/video/open', (req, res, params) => handleOpenVideo(req, res, params, this.deps.dirs.runVideosDir))
    this.router.post('/api/v1/runs/:id/flows/:idx/video/chunks/:seq', (req, res, params) => handleVideoChunk(req, res, params, this.deps.dirs.runVideosDir, this.deps.runHolders))
    this.router.post('/api/v1/runs/:id/flows/:idx/video/end', handleEndVideo)
    this.router.get('/api/v1/runs/:id/flows/:idx/video/index', (req, res, params) => handleVideoIndex(req, res, params, this.deps.runHolders))
    this.router.get('/api/v1/runs/:id/flows/:idx/video', (req, res, params) => handleVideoData(req, res, params, this.deps.runHolders, this.deps.dirs.runVideosDir))

    this.router.get('/api/v1/logs', (req, res) => this.deps.log.serve(req, res))

    // What the dashboard needs to build an address for someone else (#271, #788): a link base for a
    // teammate's browser and an agent address, reported separately because they come from different
    // settings (see lib/publicUrl.ts). Config comes from the singleton, as in the team handlers; whether a
    // tunnel actually came up is known only to the entry point that started it, hence the `tunnel` option.
    this.router.get('/api/v1/relay/host', (req, res) => {
      if (!requireAuth(req, res)) return
      const inContainer = runningInContainer()
      const warning = containerWithoutPublicUrlWarning(config, inContainer, this.deps.tunnel)
      const agentWarning = containerWithoutAgentUrlWarning(config, inContainer)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        lanHost: inContainer ? null : pickLanAddress(os.networkInterfaces()),
        port: this.deps.listeningPort(),
        publicBaseUrl: forTeammates(resolvePublicBaseUrl(config, this.deps.tunnel)),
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
      (req, res, params) => this.deps.deviceReads.screenshot(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/ui-tree',
      (req, res, params) => this.deps.deviceReads.uiTree(req, res, params))
    this.router.post('/api/v1/sessions/:sessionId/reach',
      (req, res, params) => this.deps.deviceReads.reach(req, res, params))
    this.router.get('/api/v1/sessions/:sessionId/field',
      (req, res, params) => this.deps.fieldReads.serve(req, res, params))
  }
}
