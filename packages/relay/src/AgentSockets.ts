import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import type { BootAdmission } from './admission/BootAdmission.js'
import type { CaptureRelay } from './capture/CaptureRelay.js'
import type { DeviceReads } from './DeviceReads.js'
import type { Installs } from './Installs.js'
import { LegacyInstallerWarnings } from './LegacyInstallerWarnings.js'
import type { PendingBoots } from './PendingBoots.js'
import type { RelayLog } from './RelayLog.js'
import type { AgentIdentity, SessionManager } from './SessionManager.js'
import { SHUTDOWN_OUTCOME_LOST, type ShutdownRequesters } from './ShutdownRequesters.js'
import type { SocketCredentials } from './SocketCredentials.js'
import type { SocketLiveness } from './SocketLiveness.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

// How long a session outlives its agent's socket, waiting for that agent to come back (#426).
// An agent registers ~1s after its process starts, so this covers an automatic respawn several
// times over and about half of a hand-typed restart. What bounds it is the other direction: the
// device stays claimed by a session nobody can use until the window closes.
const DEFAULT_AGENT_GRACE_MS = 15_000

/** How long to wait for an agent whose socket went away. */
export function agentGraceMs(option: number | undefined): number {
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
  const graceMs = option ?? (graceUsable ? graceEnv : DEFAULT_AGENT_GRACE_MS)
  // Say so rather than only documenting it. Both times this parsing was wrong the symptom was
  // the same — the hold switched off and nothing mentioned it — and somebody who types `15s` is
  // reading their terminal, not the configuration table.
  if (option === undefined && graceRaw && !graceUsable) {
    logger.warn(`TAPFLOW_AGENT_GRACE_MS="${graceRaw}" is not a usable number of milliseconds — using ${DEFAULT_AGENT_GRACE_MS}`)
  }
  return graceMs
}

interface AgentSocketsDeps {
  sessions: Pick<SessionManager,
    | 'create' | 'get' | 'getAgentSocketsByIdentity' | 'getAllByAgentSocket' | 'getAllByDeviceId' | 'rebind' | 'removeResources'>
  credentials: Pick<SocketCredentials, 'isRevoked'>
  liveness: Pick<SocketLiveness, 'pongAgeSeconds'>
  boots: Pick<BootAdmission, 'event'>
  pendingBoots: Pick<PendingBoots, 'forgetSessions' | 'answerStranded'>
  installs: Pick<Installs, 'agentLost' | 'forgetAgent' | 'rebound'>
  deviceReads: Pick<DeviceReads, 'rejectFor'>
  shutdownRequesters: Pick<ShutdownRequesters, 'settle'>
  captureRelay: Pick<CaptureRelay, 'agentBack'>
  watchers: Pick<Watchers, 'tell'>
  log: Pick<RelayLog, 'add'>
  removeSession: (sessionId: string) => void
}

/** The agents' own connections: registering, going away, and coming back in time to keep their sessions. */
export class AgentSockets {
  /** Names agents give at registration, kept apart from the session map so an agent with no sessions
   *  can still be named when its socket goes. */
  private readonly names = new WeakMap<WebSocket, string>()
  /** What each agent socket said about itself when it registered. `agent:devices` carries only devices, and an agent
   *  that registered with none has no session to read its identity off — yet its first device needs one (#1085). A
   *  socket missing here never registered, so its `agent:devices` is not taken: a stream socket cannot add devices. */
  private readonly identities = new WeakMap<WebSocket, AgentIdentity>()
  /** The socket that registered last for each agent identity and platform. A re-register evicts the sockets it finds
   *  through their sessions, so one that registered with no devices is not found and lingers until the heartbeat; its
   *  `agent:devices` would make a second session for a device the new socket already has. Only the latest is taken. */
  private readonly latest = new Map<string, WebSocket>()
  /** Agent sockets whose close was already explained — ended by a sweep, or replaced by the same agent
   *  registering again — so the close handler does not log them as a fresh drop. */
  private readonly explainedCloses = new WeakMap<WebSocket, 'terminated' | 'replaced'>()
  // Agent sockets whose sessions are being held open, and the timer that gives up on each.
  // Keyed by the dead socket, never by session id: a rebind moves sessions off that socket, so an
  // expiry that fires late has nothing left to evict. That is the invariant — releasing the hold
  // on the way back is hygiene on top of it, not a second thing holding the property up. The late
  // expiry is not a complete no-op either: it still drops the socket's resource entry.
  private readonly holds = new Map<WebSocket, ReturnType<typeof setTimeout>>()
  private readonly legacyInstallers = new LegacyInstallerWarnings()
  private stopped = false

  constructor(private readonly deps: AgentSocketsDeps, private readonly graceMs: number) {}

  /** What a socket registered as, or `undefined` for one that never did. */
  identityOf(ws: WebSocket): AgentIdentity | undefined {
    return this.identities.get(ws)
  }

  /** Whether an agent has registered again since this socket did. */
  isReplaced(ws: WebSocket, agent: AgentIdentity): boolean {
    const identity = agent.agentId ?? agent.agentName
    return Boolean(identity) && this.latest.get(`${identity}\u0000${agent.agentPlatform}`) !== ws
  }

  /** The heartbeat is about to end this socket. */
  terminated(ws: WebSocket): void {
    this.deps.log.add(`heartbeat terminated agent ${this.names.get(ws) ?? 'unknown'} — last pong ${this.deps.liveness.pongAgeSeconds(ws)}s ago`)
    this.explainedCloses.set(ws, 'terminated')
  }

  logClose(ws: WebSocket, code: number, reason: Buffer): void {
    const name = this.names.get(ws) ?? 'unknown'
    const explained = this.explainedCloses.get(ws)
    if (explained === 'replaced') {
      this.deps.log.add(`agent socket replaced: ${name} registered again on a new connection`)
    } else if (!explained) {
      const why = reason.length > 0 ? ` ${reason.toString()}` : ''
      this.deps.log.add(`agent socket closed: ${name} (code ${code}${why}, last pong ${this.deps.liveness.pongAgeSeconds(ws)}s ago)`)
    }
  }

  /** The relay is stopping: no agent is waited for from here on. */
  stop(): void {
    this.stopped = true
    // `unref()` would not do: the test runner's process outlives the server, so an un-cleared hold
    // still fires — against a server that has already stopped.
    for (const timer of this.holds.values()) clearTimeout(timer)
    this.holds.clear()
  }

  /**
   * Settle every install, screenshot, UI-tree and reach request in flight for these sessions. Every caller
   * is a moment where the agent that was going to answer them no longer exists — it disconnected,
   * or it restarted and its session moved to the new process. Left alone these reject on their own
   * timeout, minutes later, having told the caller nothing in between.
   */
  private rejectPending(sessionIds: Set<string>, reason: string): void {
    // The installs go here rather than at one caller: a restart that replaces the socket rebinds without passing through
    // the hold.
    this.deps.installs.agentLost(sessionIds, reason)
    this.deps.deviceReads.rejectFor(sessionIds, reason)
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
   * @returns whether this was an agent socket, matching `evict`'s contract — the close
   *   handler uses it to decide whether to keep looking.
   */
  disconnected(ws: WebSocket): boolean {
    // Shutting down: nothing is coming back, and arming a timer here would leave it running after
    // `stop()` resolved. Closed by the relay for a credential that is no longer valid: the agent will be
    // refused when it returns, so a hold would only postpone the same end.
    if (this.stopped) return this.evict(ws)
    if (this.deps.credentials.isRevoked(ws)) {
      const evicted = this.evict(ws)
      // `evict` keeps the resource entry when there were no sessions to end.
      if (!evicted) this.deps.sessions.removeResources(ws)
      return evicted
    }
    const sessions = this.deps.sessions.getAllByAgentSocket(ws)
    if (sessions.length === 0) {
      // No sessions to hold, but the socket may still own a resource entry — `evict`
      // returns before dropping it in exactly this case.
      this.deps.installs.forgetAgent(ws)
      this.deps.sessions.removeResources(ws)
      return false
    }
    // Not held for the window: these were addressed to a process that is gone, and a returning
    // agent is a new one that never saw them. Waiting would only delay the same failure.
    // Their installs stay tracked: an agent that comes back within the window may still finish one, and until then a
    // delete has to see the build as in use.
    this.rejectPending(new Set(sessions.map((s) => s.id)), 'Agent disconnected')

    for (const s of sessions) {
      if (s.browserSocket) sendTo(s.browserSocket, { type: 'session:agent-away', sessionId: s.id })
      this.deps.watchers.tell(s.id, { type: 'session:agent-away', sessionId: s.id })
    }
    const timer = setTimeout(() => {
      this.holds.delete(ws)
      // Whatever is still on this socket never got reclaimed. A rebind moves sessions off it, so
      // after a successful one this evicts nothing.
      if (this.evict(ws)) logger.info(`agent did not come back within ${this.graceMs}ms — session(s) ended`)
      // Not inside that branch: `evict` returns before dropping resources when the
      // socket has no sessions left, and the sessions can leave by routes other than a rebind —
      // `session:end` among them. This is the last moment anything holds a reference to the dead
      // socket, so it is the last chance to drop its entry.
      this.deps.sessions.removeResources(ws)
    }, this.graceMs)
    this.holds.set(ws, timer)
    logger.info(`agent socket lost — holding ${sessions.length} session(s) for ${this.graceMs}ms`)
    return true
  }

  /** Stop waiting on a socket, whether or not anything was reclaimed from it. */
  private releaseHold(ws: WebSocket): void {
    const timer = this.holds.get(ws)
    if (!timer) return
    clearTimeout(timer)
    this.holds.delete(ws)
  }

  /**
   * Removes an agent socket's sessions + resources and rejects its in-flight
   * screenshot / ui-tree requests. Shared by socket close and re-register
   * eviction. Returns true if `ws` had agent sessions.
   *
   * @param cause  `'disconnect'` — the socket closed. `'replaced'` — the same agent re-registered
   *   and this is its previous socket. Only affects the log line: a restart otherwise reads as a
   *   crash followed by a recovery, which is not what happened.
   */
  private evict(ws: WebSocket, cause: 'disconnect' | 'replaced' = 'disconnect'): boolean {
    this.deps.installs.forgetAgent(ws)
    const agentSessions = this.deps.sessions.getAllByAgentSocket(ws)
    if (agentSessions.length === 0) return false
    this.rejectPending(new Set(agentSessions.map((s) => s.id)), 'Agent disconnected')
    // Their tracked boots go with them, silently: the `session:terminated` below settles those
    // callers with the better diagnosis. Rebound sessions are not in this set — they moved off
    // this socket — so their boots survive for `PendingBoots.answerStranded` to answer.
    this.deps.pendingBoots.forgetSessions(new Set(agentSessions.map((s) => s.id)))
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
        sendTo(s.browserSocket, {
          type: 'session:terminated', sessionId: s.id, reason: 'agent-disconnected',
        })
      }
    }
    // After `session:terminated`, so a caller that holds the session is settled by that — it carries the
    // better diagnosis — and only a caller that never joined hears from `shutdownRequesters.settle`.
    for (const s of agentSessions) {
      this.deps.shutdownRequesters.settle(s, SHUTDOWN_OUTCOME_LOST)
      this.deps.removeSession(s.id)
    }
    this.deps.sessions.removeResources(ws)
    logger.info(cause === 'replaced'
      ? `agent re-registered — ${agentSessions.length} previous session(s) replaced`
      : `agent disconnected — ${agentSessions.length} session(s) ended`)
    return true
  }

  register(ws: WebSocket, msg: Inbound<'agent:register'>): void {
    // Re-register from the same Mac (machine id + platform): the old socket's close may not have
    // fired yet after an unclean drop (Wi-Fi loss, sleep) — its TCP teardown lags — which would
    // leave a duplicate, eventually-"Stale" card. Evict the stale agent's sessions and terminate
    // its socket before creating the new ones. Identity is agentId (unique per Mac) when present,
    // else agentName. (Heartbeat backstop for never-reconnecting agents: #313.)
    const identity = msg.agentId ?? msg.agentName
    this.legacyInstallers.warn(identity, msg.capabilities ?? [])
    // Deduplicate first. Everything below is keyed by device id, so a payload naming one device
    // twice would collapse to a single entry in `registeredSessions` while `create()` had already
    // made two sessions — leaving one the agent is never told about. That is the same orphan the
    // rebind exists to prevent, arriving by a different door.
    const devices = [...new Map((msg.devices ?? []).map((d) => [d.id, d])).values()]
    const agent = {
      agentId: msg.agentId, agentName: msg.agentName,
      agentPlatform: msg.platform, agentCapabilities: msg.capabilities,
    }
    this.identities.set(ws, agent)
    if (identity) this.latest.set(`${identity}\u0000${msg.platform}`, ws)
    // deviceId → the session id kept across the restart. Also the guard that a device is rebound at
    // most once (#426): before rebinding existed, `create()` ran after every old session had been
    // evicted, so one device could not be behind two sessions. It can now, and `list()` does not
    // deduplicate — the second card would name a session the agent has never heard of, which is the
    // symptom this whole change is fixing.
    const rebound = new Map<string, string>()
    // Sockets a rebind actually moved a session off of. Only boots tied to one of these are
    // stranded: a boot dispatched after the rebind below rides the new socket, and the eviction
    // further down must not sweep the entries this set protects (see `PendingBoots.forgetSessions`).
    const reboundOldSockets = new Set<WebSocket>()
    if (identity) {
      for (const old of this.deps.sessions.getAgentSocketsByIdentity(identity, msg.platform)) {
        if (old === ws) continue
        // Before any decision about what to rebind: the eviction below settles this socket either
        // way, so the timer has nothing left to do. Releasing here rather than after a successful
        // rebind also covers the case where nothing is rebound at all — a restart that reports a
        // completely different device list still leaves a timer keyed to a dead socket.
        this.releaseHold(old)
        for (const s of this.deps.sessions.getAllByAgentSocket(old)) {
          if (rebound.has(s.deviceId)) continue
          const device = devices.find((d) => d.id === s.deviceId)
          // The device is gone from this agent's list — unplugged, deleted, renamed away. Leave it
          // for the eviction below, which tells the browser the session ended.
          if (!device) continue
          this.deps.sessions.rebind(s.id, ws, device, agent)
          this.deps.installs.rebound(s.id, ws)
          this.deps.boots.event({ kind: 'rebound', sessionId: s.id })
          rebound.set(s.deviceId, s.id)
          reboundOldSockets.add(old)
        }
        // Evict before terminate: the old socket's close fires async, by which point its sessions are
        // gone and its in-flight screenshots would be undiscoverable — reject them here instead.
        // The rebound sessions have already moved off `old`, so this no longer covers them.
        this.evict(old, 'replaced')
        this.explainedCloses.set(old, 'replaced')
        old.terminate()
      }
    }
    // Their in-flight requests are addressed to a process that is gone, and the eviction above can
    // no longer see them. Nothing else would ever settle these.
    // Shutdowns are deliberately not settled here — see `ShutdownRequesters` for why they follow the session.
    if (rebound.size > 0) this.rejectPending(new Set(rebound.values()), 'Agent restarted')

    // A device can be back under an agent this session cannot be rebound to — identity is
    // `agentId ?? agentName`, and the upgrade that prompted the restart is often the one that
    // starts sending an agentId. The device is demonstrably present, so holding its old session
    // any longer strands that viewer while someone else picks the very same simulator. End it now
    // and say so, which is what would have happened before the hold existed.
    for (const d of devices) {
      if (rebound.has(d.id)) continue
      for (const s of this.deps.sessions.getAllByDeviceId(d.id)) {
        if (s.agentSocket.readyState === WebSocket.OPEN) continue
        if (s.browserSocket) {
          sendTo(s.browserSocket, { type: 'session:terminated', sessionId: s.id, reason: 'agent-disconnected' })
        }
        this.deps.shutdownRequesters.settle(s, SHUTDOWN_OUTCOME_LOST)
        this.deps.removeSession(s.id)
      }
    }

    // Only devices without a surviving session get a new one. Passing all of them here is what
    // would produce the duplicate card described above.
    const fresh = devices.filter((d) => !rebound.has(d.id))
    const freshIds = this.deps.sessions.create(ws, fresh, msg.agentName, msg.platform, msg.agentId, msg.capabilities)
    const byDeviceId = new Map(rebound)
    fresh.forEach((d, i) => byDeviceId.set(d.id, freshIds[i]!))
    // Keyed by deviceId, not by position. The old form paired `msg.devices[i]` with `sessionIds[i]`,
    // which only held while every device got a session — now that some are rebound, the arrays have
    // different lengths and index alignment would hand the agent someone else's session id.
    const registeredSessions = devices.map((d) => ({ deviceId: d.id, sessionId: byDeviceId.get(d.id)! }))
    sendTo(ws, { type: 'agent:registered', registeredSessions, features: ['device-updates', 'touch-landings', 'touch-missed', 'app-logs', 'app-log-watch'] })

    // After the state is final: the browser answers this with `device:boot` on the same session id.
    for (const sessionId of rebound.values()) {
      const s = this.deps.sessions.get(sessionId)
      if (s) this.deps.captureRelay.agentBack(ws, s)
      if (s?.browserSocket) {
        sendTo(s.browserSocket, { type: 'session:rebound', sessionId, capabilities: msg.capabilities ?? [] })
      }
      this.deps.watchers.tell(sessionId, { type: 'session:rebound', sessionId, capabilities: msg.capabilities ?? [] })
    }
    // After the rebound frames, so the client records `needsReboot` before the error below
    // arrives and classifies it with the cause attached. Only boots tied to the replaced
    // sockets: a boot sent after the rebind above was dispatched to the new agent, which boots
    // the device and answers — settling it here would fail a boot that succeeds (#885).
    this.deps.pendingBoots.answerStranded(reboundOldSockets)
    if (rebound.size > 0) logger.info(`agent restarted — ${rebound.size} session(s) kept across the restart`)
    // The startup banner prints "Waiting for agents..." once and then the relay says nothing either
    // way, so a terminal gives no signal about whether an agent is attached. One line per
    // transition, matching the disconnect line in `evict`.
    // `||`, not `??`: the schema defaults both of these to `''` for an agent that omits them, so `??`
    // would print an empty name and an empty platform where this used to print `unknown`.
    this.names.set(ws, msg.agentName || msg.agentId || 'unknown')
    // Through `RelayLog` too, so `tapflow logs` shows an agent coming back after the line about it leaving.
    this.deps.log.add(`agent connected: ${msg.agentName || msg.agentId || 'unknown'} (${msg.platform || 'unknown'}) — ${registeredSessions.length} device(s)`)
  }
}
