import { WebSocket } from 'ws'
import type { AgentDeviceLists } from './AgentDeviceLists.js'
import type { AgentSockets } from './AgentSockets.js'
import type { RelayLog } from './RelayLog.js'
import type { SocketCredentials } from './SocketCredentials.js'
import { HEARTBEAT_MS, type SocketLiveness } from './SocketLiveness.js'

interface HeartbeatSweepDeps {
  /** Every open socket, whatever its role. */
  clients: () => Iterable<WebSocket>
  roleOf: (ws: WebSocket) => 'agent' | 'browser' | 'stream' | undefined
  credentials: Pick<SocketCredentials, 'revalidate'>
  liveness: Pick<SocketLiveness, 'isAlive'>
  agents: Pick<AgentSockets, 'terminated'>
  deviceLists: Pick<AgentDeviceLists, 'removeVacated'>
  log: Pick<RelayLog, 'add'>
}

/** What the relay looks over every `HEARTBEAT_MS`. Which sockets still answer is `SocketLiveness`. */
export class HeartbeatSweep {
  private timer: ReturnType<typeof setInterval> | null = null
  /** When the last heartbeat sweep ran, by the same clock `SocketLiveness` judges with. */
  private lastSweepAt = 0

  constructor(private readonly deps: HeartbeatSweepDeps, private readonly now: () => number = () => Date.now()) {}

  start(): void {
    this.lastSweepAt = this.now()
    // periodic: relay-heartbeat
    this.timer = setInterval(() => { this.noteLate(); this.run() }, HEARTBEAT_MS)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null }
  }

  // Terminate sockets that missed the previous pong; ping the rest. Covers all roles.
  // Every socket's credential is re-checked on the same sweep: this is the guarantee that a removed
  // member, a revoked or expired token, or an expired session cookie loses an open socket within one
  // interval, whatever path the change took. `RelayServer.onAuthChanged` is the same check run early.
  run(clients: Iterable<WebSocket> = this.deps.clients()): void {
    this.deps.credentials.revalidate(clients)
    // Agents one line each; everything else summed, because a relay waking from sleep finds every socket
    // stale at once and one line per browser tab would push the agent lines out of the log buffer.
    const others = new Map<string, number>()
    for (const ws of clients) {
      if (!this.deps.liveness.isAlive(ws)) {
        const role = this.deps.roleOf(ws)
        if (role === 'agent') {
          this.deps.agents.terminated(ws)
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
      this.deps.log.add(`heartbeat terminated ${[...others].map(([role, n]) => `${n} ${role}`).join(', ')} socket(s)`)
    }
    this.deps.deviceLists.removeVacated()
  }

  /** A sweep that runs late means this process was held, or the machine slept: the pongs it judges were
   *  never read, so its terminations say nothing about the clients. Same clock as `SocketLiveness`. */
  private noteLate(): void {
    const now = this.now()
    const late = now - this.lastSweepAt - HEARTBEAT_MS
    if (late > HEARTBEAT_MS / 2) {
      this.deps.log.add(`heartbeat sweep ran ${Math.round(late / 1000)}s late — the relay was stalled or the system slept; this sweep may end sockets that were alive`)
    }
    this.lastSweepAt = now
  }
}
