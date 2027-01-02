import { WebSocket } from 'ws'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import { compactLaunchOptions, launchOptionsProblem } from '@tapflowio/protocol/launch'
import type { AppLogRelay } from './AppLogRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import { getDb } from './db.js'
import type { LaunchDefaults } from './lib/config.js'
import { mergeLaunch } from './lib/launchDefaults.js'
import { ownershipRefusal } from './refusals.js'
import type { Session, SessionManager } from './SessionManager.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

export interface LaunchDeps {
  sessions: Pick<SessionManager, 'get'>
  launchDefaults: LaunchDefaults | undefined
  appLogs: Pick<AppLogRelay, 'sync' | 'launched'>
  captures: Pick<CaptureStore, 'recordInput'>
  watchers: Pick<Watchers, 'tellAction'>
  ownsSession(ws: WebSocket, session: Session): boolean
}

/** Opening a build's app on a device, with the arguments the caller and the config name between them. */
export class Launches {
  /** `<bundle id>:<what was left out>` already warned about. Bounded by the config's keys, two reasons each. */
  private readonly warned = new Set<string>()

  constructor(private readonly deps: LaunchDeps) {}

  /** Relay looks up bundle_id from DB. Same correlation rules as `Installs.request`. */
  request(ws: WebSocket, msg: Inbound<'app:launch'>): void {
    const sessionId = msg.sessionId
    const { requestId } = msg
    // Closing over the narrowed correlator covers all four failure exits at once. It does **not** cover a
    // fifth: a throw out of `getDb().prepare(…).get(…)` — SQLITE_BUSY, a closed db, I/O — unwinds to the
    // message-loop catch and answers nothing at all. Pre-existing and unchanged here, but "every exit
    // carries the request's id" would be false.
    const fail = (message: string, reason?: 'agent-outdated') =>
      sendTo(ws, { type: 'app:launch-error', sessionId, requestId, message, ...(reason ? { reason } : {}) })

    const session = this.deps.sessions.get(sessionId)
    if (!session) return fail('Session not found')
    // Ownership only, and **not** `dispatchTarget`: that resolver also decides agent liveness, and using it
    // here would move the `agent offline` check ahead of the build lookup below — changing which of two
    // simultaneous problems the caller is told about. Until L5c this branch asked whether the session
    // existed and not who was asking, so a socket that never joined could install a build onto a device
    // someone else was testing, with the reply going to that session's browser rather than to it.
    if (!this.deps.ownsSession(ws, session)) return fail(ownershipRefusal(session))

    // See `Installs.request` — the door refuses a malformed id and answers it.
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
    const merged = mergeLaunch(this.deps.launchDefaults?.get(build.bundle_id), caller, {
      options: hasCapability(session.agentCapabilities, 'launch-options'),
      env: hasCapability(session.agentCapabilities, 'launch-env'),
    })
    if (merged.dropped) this.warnDropped(build.bundle_id, merged.dropped)
    // Each side passed on its own; together they can exceed the limits.
    const together = merged.options && caller ? launchOptionsProblem(merged.options) : null
    if (together) return fail(`${together}, counting this app's launch defaults in tapflow.config.json`)
    const options = merged.options

    // See `Installs.request` — the correlator rides across the rebuild, and only a test says the
    // value is the request's.
    // Before the launch, so the app's first lines have a watch to land in. Normally there is one already, from the
    // install; this covers an app installed before the relay last started.
    const watched = hasCapability(session.agentCapabilities, 'app-log-watch')
    if (watched) this.deps.appLogs.sync(session, { bundleId: build.bundle_id })
    sendTo(session.agentSocket, {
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
      this.deps.appLogs.launched(sessionId, requestId, ws)
    }
    this.deps.captures.recordInput(sessionId, captureHolder(session), msg)
    this.deps.watchers.tellAction(sessionId, { kind: 'launch' })
  }

  // Once per app and reason: an app shared by iOS and Android with an env default would otherwise warn on every
  // Android launch.
  private warnDropped(bundleId: string, dropped: 'all' | 'env'): void {
    const key = `${bundleId}:${dropped}`
    if (this.warned.has(key)) return
    this.warned.add(key)
    logger.warn(dropped === 'all'
      ? `${bundleId}: launched without its launch defaults — the device's tapflow agent is too old to pass them`
      : `${bundleId}: launched without its env defaults — the device's tapflow agent cannot set an app's environment (Android, or an older agent)`)
  }
}
