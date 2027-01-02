import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import type { DeviceCapacity } from './admission/DeviceCapacity.js'
import { forgetLastBoot } from './admission/lastBoot.js'
import type { AgentSockets } from './AgentSockets.js'
import type { Installs } from './Installs.js'
import type { RelayLog } from './RelayLog.js'
import type { Session, SessionManager } from './SessionManager.js'
import { SHUTDOWN_OUTCOME_LOST, type ShutdownRequesters } from './ShutdownRequesters.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

interface AgentDeviceListsDeps {
  sessions: Pick<SessionManager,
    | 'all' | 'create' | 'getAllByAgentSocket' | 'goneAndVacant' | 'refreshDevice' | 'setDeviceServiceTier' | 'settleShutdown'
    | 'updateDeviceStatus'>
  agents: Pick<AgentSockets, 'identityOf' | 'isReplaced'>
  capacity: Pick<DeviceCapacity, 'isEvicting'>
  installs: Pick<Installs, 'forget'>
  shutdownRequesters: Pick<ShutdownRequesters, 'settle'>
  log: Pick<RelayLog, 'add'>
  removeSession: (sessionId: string) => void
}

/** Keeps the sessions in step with the devices an agent has, as they come, change and go while it is connected. */
export class AgentDeviceLists {
  constructor(private readonly deps: AgentDeviceListsDeps, private readonly now: () => number = () => Date.now()) {}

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
    if (this.deps.capacity.isEvicting(s, now)) return
    this.deps.sessions.updateDeviceStatus(s.id, listed)
    if (listed === 'shutdown') {
      forgetLastBoot(s)
      s.evictingAt = undefined
      this.deps.sessions.setDeviceServiceTier(s.id, undefined)
      this.deps.installs.forget(s, 'The device shut down')
      this.deps.sessions.settleShutdown(s.id)
    }
  }

  /**
   * A registered agent's device list, sent when it changed (#1085). Diffed against this socket's sessions: a new
   * device gets a session, a listed one has its name, form factor and version refreshed, and one that left is removed
   * — unless someone is on it, in which case it is kept and marked, and the heartbeat removes it once nobody is
   * (`removeVacated`). Ending a tester's session because a list read said so would cost them their screen for
   * what may be a simulator deleted by mistake or a runtime briefly unavailable.
   *
   * The answer goes out before anything else can be sent on this socket, so the agent has the new session's state
   * before any boot for it arrives: no `await` belongs in here.
   */
  receive(ws: WebSocket, msg: Inbound<'agent:devices'>): void {
    const agent = this.deps.agents.identityOf(ws)
    if (!agent) {
      logger.debug('[tapflow] agent:devices from a socket that never registered — dropped')
      return
    }
    if (this.deps.agents.isReplaced(ws, agent)) {
      logger.debug('[tapflow] agent:devices from a socket its agent has since replaced — dropped')
      return
    }
    const devices = new Map(msg.devices.map((d) => [d.id, d]))
    const current = this.deps.sessions.getAllByAgentSocket(ws)
    const removed: Array<{ deviceId: string; sessionId: string }> = []
    let kept = 0
    const now = this.now()
    for (const s of current) {
      const report = devices.get(s.deviceId)
      if (report) {
        this.deps.sessions.refreshDevice(s.id, report)
        this.applyListedStatus(s, report.status, now)
        continue
      }
      s.deviceGone = true
      if (this.deps.sessions.goneAndVacant(s)) {
        removed.push({ deviceId: s.deviceId, sessionId: s.id })
        this.deps.shutdownRequesters.settle(s, SHUTDOWN_OUTCOME_LOST)
        this.deps.removeSession(s.id)
      } else {
        kept++
      }
    }
    const known = new Set(current.map((s) => s.deviceId))
    const fresh = [...devices.values()].filter((d) => !known.has(d.id))
    const ids = this.deps.sessions.create(ws, fresh, agent.agentName, agent.agentPlatform, agent.agentId, agent.agentCapabilities)
    const added = fresh.map((d, i) => ({ deviceId: d.id, sessionId: ids[i]! }))
    sendTo(ws, { type: 'agent:devices-applied', added, removed })
    if (added.length > 0 || removed.length > 0 || kept > 0) {
      this.deps.log.add(`devices updated: ${agent.agentName || agent.agentId || 'unknown'} — +${added.length} −${removed.length}` +
        (kept > 0 ? `, ${kept} gone but still in use` : ''))
    }
  }

  /** Removes the sessions `receive` kept for a device that left, once nobody holds them, and tells their
   *  agent the same way it was told at the time. Run from the heartbeat, because the ways a session stops being held
   *  (a tab closing, an idle shutdown, a watcher leaving) have no one place to hook. */
  removeVacated(): void {
    const byAgent = new Map<WebSocket, Array<{ deviceId: string; sessionId: string }>>()
    for (const s of this.deps.sessions.all()) {
      if (!this.deps.sessions.goneAndVacant(s)) continue
      const list = byAgent.get(s.agentSocket) ?? []
      list.push({ deviceId: s.deviceId, sessionId: s.id })
      byAgent.set(s.agentSocket, list)
      this.deps.shutdownRequesters.settle(s, SHUTDOWN_OUTCOME_LOST)
      this.deps.removeSession(s.id)
    }
    for (const [ws, removed] of byAgent) {
      if (ws.readyState === WebSocket.OPEN) sendTo(ws, { type: 'agent:devices-applied', added: [], removed })
    }
  }
}
