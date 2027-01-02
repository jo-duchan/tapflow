import { WebSocket } from 'ws'
import type { Session } from './SessionManager.js'
import { sendTo } from './wire.js'

/** Just past `mcp-server`'s 30s shutdown deadline, so an entry outlives every caller still waiting on it. */
const SHUTDOWN_REQUESTER_TTL_MS = 35_000
/** Said when a session ends with a shutdown unanswered — which is not the same as the shutdown failing. */
export const SHUTDOWN_OUTCOME_LOST =
  'The session ended before its agent confirmed the shutdown, so whether the device shut down is unknown.'
const shutdownRequesterKey = (sessionId: string, requestId: string): string => `${sessionId}\n${requestId}`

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
export class ShutdownRequesters {
  private readonly waiting = new Map<string, {
    sessionId: string
    requestId: string
    ws: WebSocket
    timer: ReturnType<typeof setTimeout>
  }>()

  remember(ws: WebSocket, sessionId: string, requestId: string | undefined): void {
    // The idle timer's shutdown and the dashboard's teardown carry no id, and nobody waits on either.
    if (requestId === undefined) return
    const key = shutdownRequesterKey(sessionId, requestId)
    const prior = this.waiting.get(key)
    if (prior) clearTimeout(prior.timer)
    // Bounds an entry an older agent will never answer — it has no failure reply to send.
    const timer = setTimeout(() => this.waiting.delete(key), SHUTDOWN_REQUESTER_TTL_MS)
    this.waiting.set(key, { sessionId, requestId, ws, timer })
  }

  /** Hands the agent's answer to whoever asked for it, when that is not the holder — who already has it. */
  answer(session: Session, requestId: string | undefined, raw: Readonly<Record<string, unknown>>): void {
    if (requestId === undefined) return
    const key = shutdownRequesterKey(session.id, requestId)
    const entry = this.waiting.get(key)
    if (!entry) return
    clearTimeout(entry.timer)
    this.waiting.delete(key)
    // Compared now rather than at dispatch: a caller that has joined since holds the session, and was sent
    // this a line ago.
    if (entry.ws === session.browserSocket) return
    if (entry.ws.readyState === WebSocket.OPEN) entry.ws.send(JSON.stringify(raw))
  }

  /**
   * The session is being removed, so an answer from its agent — if one ever comes — is dropped at
   * `sessions.get`. `message` null settles in silence; otherwise a caller that never joined is told.
   */
  settle(session: Session, message: string | null): void {
    for (const [key, entry] of this.waiting) {
      if (entry.sessionId !== session.id) continue
      clearTimeout(entry.timer)
      this.waiting.delete(key)
      if (message === null || entry.ws === session.browserSocket) continue
      sendTo(entry.ws, { type: 'device:shutdown-error', sessionId: session.id, requestId: entry.requestId, message })
    }
  }

  forget(ws: WebSocket): void {
    for (const [key, entry] of this.waiting) {
      if (entry.ws !== ws) continue
      clearTimeout(entry.timer)
      this.waiting.delete(key)
    }
  }

  clear(): void {
    for (const entry of this.waiting.values()) clearTimeout(entry.timer)
    this.waiting.clear()
  }
}
