import { WebSocket } from 'ws'
import type { RunHolders } from './api/runs.js'
import type { Ownership } from './Ownership.js'
import type { SessionManager } from './SessionManager.js'

/** Which flow runs still have their runner connected, and the sessions it holds: a run is its runner's connection. */
export class ConnectedRunners implements RunHolders {
  constructor(
    private readonly clients: () => Iterable<WebSocket>,
    private readonly sessions: Pick<SessionManager, 'getByBrowserSocket'>,
    private readonly owners: Pick<Ownership, 'recordedKeyOf'>,
  ) {}

  connectedKeys(): Set<string> {
    const keys = new Set<string>()
    for (const ws of this.clients()) {
      const key = ws.readyState === WebSocket.OPEN ? this.owners.recordedKeyOf(ws) : undefined
      if (key) keys.add(key)
    }
    return keys
  }

  heldSessions(keys: string[]): string[] {
    return this.openSocketsOf(keys).flatMap((ws) => this.sessions.getByBrowserSocket(ws).map((s) => s.id))
  }

  /** Open sockets speaking for any of these owner keys. */
  private openSocketsOf(keys: string[]): WebSocket[] {
    return [...this.clients()].filter((ws) => ws.readyState === WebSocket.OPEN && keys.includes(this.owners.recordedKeyOf(ws) ?? ''))
  }
}
