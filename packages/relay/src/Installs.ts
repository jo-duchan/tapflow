import fs from 'fs'
import path from 'path'
import { WebSocket } from 'ws'
import type { RelayOutbound } from '@tapflowio/protocol'
import type { AppLogRelay } from './AppLogRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import { getDb } from './db.js'
import { resolveBuildFile } from './lib/buildFiles.js'
import { ownershipRefusal } from './refusals.js'
import type { InstalledBuild, Session, SessionManager } from './SessionManager.js'
import type { UploadedFiles } from './UploadedFiles.js'
import type { Watchers } from './Watchers.js'
import { sendTo, trySendTo, type Inbound } from './wire.js'

export interface InstallDeps {
  sessions: Pick<SessionManager, 'get' | 'all'>
  uploadsDir: string
  uploadedFiles: Pick<UploadedFiles, 'ticketFor'>
  appLogs: Pick<AppLogRelay, 'sync' | 'forgetLaunch'>
  captures: Pick<CaptureStore, 'recordInput' | 'noteAppDone'>
  watchers: Pick<Watchers, 'tellAction'>
  ownsSession(ws: WebSocket, session: Session): boolean
}

function sameBuild(a: InstalledBuild, b: InstalledBuild): boolean {
  return a.buildId === b.buildId && a.filePath === b.filePath
}

/** The bundle id of an installed build. By id **and** stored path, as `InstalledBuild` keeps both: a deleted build's id
 *  is handed to the next upload, which is not the app on the device. */
export function bundleOfBuild(build: InstalledBuild | undefined): string | null {
  if (!build) return null
  const row = getDb().prepare('SELECT bundle_id FROM builds WHERE id = ? AND file_path = ?').get(build.buildId, build.filePath) as { bundle_id: string | null } | undefined
  return row?.bundle_id ?? null
}

function installKey(sessionId: string, requestId: string): string {
  return `${sessionId}\0${requestId}`
}

/** Builds put on devices: the installs on their way, who waits on each, and what every device was last seen to have. */
export class Installs {
  /**
   * Every `app:install` dispatched to an agent that has not yet reached a terminal reply, keyed by
   * `sessionId + NUL + requestId`. Kept separately from `session.pendingInstall` because a newer install
   * supersedes `pendingInstall` while the previous install is still running on the agent. Released on
   * dispatch failure, terminal reply and session removal. An agent that drops keeps its entries while its sessions are
   * held, and a rebind moves them to the new socket: the agent may still finish the install and reply there.
   */
  private readonly inFlight = new Map<string, {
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

  constructor(private readonly deps: InstallDeps) {}

  /** Relay looks up file_path from DB and enriches it for the agent.
   *
   *  Every exit carries the request's `sessionId`, including the failures. A dashboard viewer holds
   *  one session per socket, so an uncorrelated error still lands somewhere sensible — but an MCP
   *  caller waits for the reply matching its own sessionId, so anything else is indistinguishable
   *  from silence and it waits out the deadline (#445). `Session not found` is app-specific for the
   *  same reason: a generic `error` cannot be correlated by construction. */
  request(ws: WebSocket, msg: Inbound<'app:install'>): void {
    const sessionId = msg.sessionId
    const { requestId } = msg
    // Closing over the narrowed correlator covers all four failure exits at once. It does **not** cover a
    // fifth: a throw out of `getDb().prepare(…).get(…)` — SQLITE_BUSY, a closed db, I/O — unwinds to the
    // message-loop catch and answers nothing at all. Pre-existing and unchanged here, but "every exit
    // carries the request's id" would be false.
    const fail = (message: string) => sendTo(ws, { type: 'app:install-error', sessionId, requestId, message })

    const session = this.deps.sessions.get(sessionId)
    if (!session) return fail('Session not found')
    // Ownership only, and **not** `dispatchTarget`: that resolver also decides agent liveness, and using it
    // here would move the `agent offline` check ahead of the build lookup below — changing which of two
    // simultaneous problems the caller is told about. Until L5c this branch asked whether the session
    // existed and not who was asking, so a socket that never joined could install a build onto a device
    // someone else was testing, with the reply going to that session's browser rather than to it.
    if (!this.deps.ownsSession(ws, session)) return fail(ownershipRefusal(session))

    // No `Number.isInteger` guard here: `buildId` is `z.number().int()` at the door, and a bad
    // one is answered there by `refuseMalformed` with a diagnosis this branch could not give — "not
    // found" describes a lookup, and for a malformed id no lookup ran. The guard existed because
    // better-sqlite3 binds a missing value as NULL but **throws** on an object or array, and that
    // exception was swallowed by the message-loop catch; the door makes both unreachable.
    const build = getDb()
      .prepare('SELECT file_path, bundle_id FROM builds WHERE id = ?')
      .get(msg.buildId) as { file_path: string; bundle_id: string | null } | undefined
    if (!build) return fail('Build not found')

    // Answer now rather than letting the caller time out — the same shape as `open-url`.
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
        sendTo(ws, { type: 'app:install-done', sessionId, requestId })
        return
      }
    }

    // The correlator rides across the rebuild. `open-url` got this for free — the relay re-serialises
    // that message whole — but this is a *different* message from the one the browser sent, and the
    // agent's reply is forwarded back generically without the relay looking at it. So if the id does not
    // reach the agent, nothing downstream can attribute the reply. Nothing type-checks that the value is
    // the *request's*: a brand cannot express provenance, so a test carries it.
    // **`statSync`, and this handler stays synchronous.** Its caller does not await it
    // (`case 'app:install'` in `RelayServer.ts`), and the message loop's `catch` is synchronous — so making this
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
    const filePath = resolveBuildFile(build.file_path, this.deps.uploadsDir)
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
    const installId = installKey(sessionId, requestId)
    if (this.inFlight.has(installId)) {
      return fail('This install request id is already in use')
    }
    // Whatever was on the device is uninstalled first, so the record goes now rather than when this one lands.
    this.forget(session, 'Replaced by another install on this device')
    session.pendingInstall = { ...thisBuild, requestId, waiters: [] }
    this.deps.appLogs.forgetLaunch(sessionId)
    const key = installKey(sessionId, requestId)
    this.inFlight.set(key, {
      sessionId,
      agentSocket: session.agentSocket,
      requester: ws,
      requestId,
      buildId: msg.buildId,
    })
    let sent = false
    try {
      sent = trySendTo(session.agentSocket, {
        type: 'app:install',
        sessionId,
        requestId,
        payload: {
          // Still sent, and sent first: an agent that predates `build-download` reads only this.
          filePath,
          bundleId: build.bundle_id,
          buildTicket: this.deps.uploadedFiles.ticketFor(msg.buildId, filePath),
          buildName: path.basename(filePath),
          buildBytes: bytes,
        },
      })
    } catch {
      sent = false
    }
    if (!sent) {
      this.inFlight.delete(key)
      if (session.pendingInstall?.requestId === requestId) session.pendingInstall = undefined
      return fail('agent offline')
    }
    // What the person asked for, not what the relay made of it: the build id is what a flow can name.
    this.deps.captures.recordInput(sessionId, captureHolder(session), msg)
    this.deps.watchers.tellAction(sessionId, { kind: 'install' })
  }

  /** An agent's answer to an install: what it says of the device is kept, then it is passed on as it arrived. */
  answered(ws: WebSocket, msg: Inbound<'app:install-done' | 'app:install-error'>, raw: Readonly<Record<string, unknown>>): void {
    const tracked = this.release(msg.sessionId, msg.requestId, ws)
    // Only the session's own agent answers an install: another socket's reply would reach the requester as its outcome.
    if (!tracked && this.deps.sessions.get(msg.sessionId)?.agentSocket !== ws) return
    if (tracked?.deleted) {
      // The requester was answered at the delete. A capture still learns the install ended: iOS removed the old
      // app first, so the screen is no longer the one the install started on.
      const deletedFor = this.deps.sessions.get(msg.sessionId)
      if (deletedFor) this.deps.captures.noteAppDone(deletedFor.id, captureHolder(deletedFor), msg.requestId)
      return
    }
    const session = this.deps.sessions.get(msg.sessionId)
    // A failed install counts too: iOS removes the old app first, so the screen it leaves is the home screen.
    if (session) {
      this.deps.captures.noteAppDone(session.id, captureHolder(session), msg.requestId)
      const reason = typeof raw['message'] === 'string' ? raw['message'] : undefined
      this.settle(session, msg.requestId, msg.type === 'app:install-done', reason, tracked?.landsAs)
    }
    if (session?.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
  }

  /** The install an agent's reply ends, or nothing when it is not that agent's to end. */
  private release(sessionId: string, requestId: string, agentSocket: WebSocket) {
    const key = installKey(sessionId, requestId)
    const entry = this.inFlight.get(key)
    if (!entry || entry.agentSocket !== agentSocket) return undefined
    this.inFlight.delete(key)
    return entry
  }

  /**
   * An agent answered an install. Only the latest one sent says what is on the device: a reply to one it replaced is
   * forwarded as before and changes no record. Read whether or not a browser holds the session — an install that
   * finishes while the tester is reconnecting is exactly the one they are coming back to.
   */
  private settle(session: Session, requestId: string, done: boolean, reason?: string, landsAs?: InstalledBuild): void {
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
      this.answer(session, waiter, done ? null : (reason ?? 'The install this was waiting on failed'))
    }
  }

  private recordInstalled(session: Session, installed: InstalledBuild | undefined): void {
    session.installed = installed
    const installedBundle = installed ? bundleOfBuild(installed) : null
    this.deps.appLogs.sync(session, installedBundle ? { bundleId: installedBundle } : {})
  }

  /** The device may no longer have the app the record names. */
  forget(session: Session, reason: string): void {
    session.installed = undefined
    this.dropPending(session, reason)
    this.forgetLanding(session.id)
  }

  private forgetLanding(sessionId: string): void {
    for (const entry of this.inFlight.values()) {
      if (entry.sessionId === sessionId) entry.landsAs = undefined
    }
  }

  /** The device came up from off. `DeviceLifecycle.ready` says which readies count, and why `pendingInstall` is left. */
  coldReady(session: Session): void {
    session.installed = undefined
    // An install an agent drop left unanswered went to the device before it was off: its success no longer says
    // the app is there.
    this.forgetLanding(session.id)
  }

  /**
   * The agent that was to answer these sessions' installs is gone. `installed` stays — the app is still on the device.
   * Its `inFlight` entry stays as well: the agent may still finish it, and the entry ends with its reply or the
   * session.
   */
  agentLost(sessionIds: Set<string>, reason: string): void {
    for (const id of sessionIds) {
      const session = this.deps.sessions.get(id)
      if (!session) continue
      // The agent may still finish it, and its success should still record what is on the device.
      const pending = session.pendingInstall
      const entry = pending && this.inFlight.get(installKey(id, pending.requestId))
      if (pending && entry && !entry.deleted) entry.landsAs = { buildId: pending.buildId, filePath: pending.filePath }
      this.dropPending(session, reason)
    }
  }

  /** The install in flight will not land as recorded. Its waiters are answered: each holds a viewer's install
   *  spinner, and nothing else would stop it. */
  private dropPending(session: Session, reason: string): void {
    const pending = session.pendingInstall
    if (!pending) return
    session.pendingInstall = undefined
    for (const waiter of pending.waiters) this.answer(session, waiter, reason)
  }

  /** To whoever holds the session now, as the agent's own reply is: a waiter joined from a socket that held it. */
  private answer(session: Session, requestId: string, failure: string | null): void {
    const holder = session.browserSocket
    if (!holder) return
    sendTo(holder, failure === null
      ? { type: 'app:install-done', sessionId: session.id, requestId }
      : { type: 'app:install-error', sessionId: session.id, requestId, message: failure })
  }

  inUse(buildId: number): boolean {
    for (const entry of this.inFlight.values()) {
      if (entry.buildId === buildId && !entry.deleted) return true
    }
    return false
  }

  buildDeleted(buildId: number): void {
    const answered = new Set<string>()
    for (const entry of this.inFlight.values()) {
      if (entry.buildId !== buildId || entry.deleted) continue
      entry.deleted = true
      const msg: RelayOutbound = {
        type: 'app:install-error',
        sessionId: entry.sessionId,
        requestId: entry.requestId,
        message: 'Build was deleted',
      }
      if (!trySendTo(entry.requester, msg)) {
        const session = this.deps.sessions.get(entry.sessionId)
        if (session?.pendingInstall?.requestId === entry.requestId && session.browserSocket) {
          sendTo(session.browserSocket, msg)
        }
      }
      answered.add(installKey(entry.sessionId, entry.requestId))
    }
    for (const session of this.deps.sessions.all()) {
      if (session.installed?.buildId === buildId) {
        session.installed = undefined
      }
      const pending = session.pendingInstall
      if (pending?.buildId === buildId) {
        session.pendingInstall = undefined
        const key = installKey(session.id, pending.requestId)
        if (!answered.has(key)) {
          this.answer(session, pending.requestId, 'Build was deleted')
        }
        for (const waiter of pending.waiters) {
          this.answer(session, waiter, 'Build was deleted')
        }
      }
    }
  }

  /** A rebound session's installs answer on the new socket, which is the only one `release` accepts. */
  rebound(sessionId: string, agentSocket: WebSocket): void {
    for (const entry of this.inFlight.values()) {
      if (entry.sessionId === sessionId) entry.agentSocket = agentSocket
    }
  }

  forgetAgent(agentSocket: WebSocket): void {
    for (const [key, entry] of this.inFlight.entries()) {
      if (entry.agentSocket === agentSocket) this.inFlight.delete(key)
    }
  }

  forgetSession(sessionId: string): void {
    for (const [key, entry] of this.inFlight.entries()) {
      if (entry.sessionId === sessionId) this.inFlight.delete(key)
    }
  }

  clear(): void {
    this.inFlight.clear()
  }
}
