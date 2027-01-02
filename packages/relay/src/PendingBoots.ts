import type { WebSocket } from 'ws'
import { undoLastBoot } from './admission/lastBoot.js'
import type { SessionManager } from './SessionManager.js'
import { sendTo } from './wire.js'

/**
 * How long a tracked boot lives without an answer. The same horizon as both clients'
 * `BOOT_DEADLINE_MS`: past it the caller has already timed out, so the entry is pure
 * bookkeeping. Expiry forgets silently — it sends no failure, because the client timeout
 * owns that case. This bounds the map, not the boot: it changes nothing about how long a
 * boot may take, which is #588's question, not this one's.
 */
export const PENDING_BOOT_TTL_MS = 180_000
/** The requests a rebind strands and the relay answers (#885, #1139): each with the reply its waiter reads. */
type PendingErrorType = 'device:boot-error' | 'device:keyboard-set-error' | 'device:run-reset-error'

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
export class PendingBoots {
  private readonly waiting = new Map<string, {
    sessionId: string
    requestId: string
    agentSocket: WebSocket
    timer: ReturnType<typeof setTimeout>
    /** What answers it at a rebind. Not only boots (#1139): a replay's `device:keyboard-set` and `device:run-reset`
     *  are stranded the same way, and the run reset's waiter is minutes long. */
    errorType: PendingErrorType
  }>()

  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    private readonly ttlMs: number,
  ) {}

  /** Record a boot, or another request a rebind strands, against the agent socket it was dispatched to. The door
   *  guarantees both ids. */
  remember(sessionId: string, requestId: string, agentSocket: WebSocket, errorType: PendingErrorType = 'device:boot-error'): void {
    const key = this.keyOf(sessionId, requestId)
    // Replacing, not doubling: a client never reuses a correlator, but forgetting the old timer
    // here is what keeps a replaced entry from firing after its successor was settled.
    this.forget(key)
    const timer = setTimeout(() => this.forget(key), this.ttlMs)
    this.waiting.set(key, { sessionId, requestId, agentSocket, timer, errorType })
  }

  /**
   * Drop the tracked boot a correlated reply answers. The key needs no live session: an agent
   * answering after its session was removed still answers that request. An absent `requestId`
   * is not the answer to anything, so it drops nothing.
   */
  settle(sessionId: string | undefined, requestId: string | undefined): void {
    if (typeof sessionId !== 'string' || typeof requestId !== 'string') return
    this.forget(this.keyOf(sessionId, requestId))
  }

  /**
   * Answer the tracked boots tied to a replaced agent socket (#885). Called after the
   * `session:rebound` frames are sent, so the client records `needsReboot` first and the error
   * below is classified with the cause attached. Boots dispatched to any other socket — in
   * particular to the new agent after the rebind — are left pending.
   */
  answerStranded(oldSockets: Set<WebSocket>): void {
    if (oldSockets.size === 0) return
    for (const [key, pending] of this.waiting.entries()) {
      if (!oldSockets.has(pending.agentSocket)) continue
      this.forget(key)
      const session = this.sessions.get(pending.sessionId)
      const boot = pending.errorType === 'device:boot-error'
      // The agent that would have answered is gone, so nothing else will settle the record this boot made.
      if (session && boot) undoLastBoot(session, pending.requestId)
      // `sendTo` skips a socket that is not OPEN, and a session nobody has joined has no
      // `browserSocket` at all — either way the entry is still gone, so nothing later answers
      // a request nobody holds.
      if (!session?.browserSocket) continue
      sendTo(session.browserSocket, {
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
   * rebound sessions have already moved off it, and their entries are `answerStranded`'s to
   * answer, not this one's to drop.
   */
  forgetSessions(sessionIds: Set<string>): void {
    for (const [key, pending] of this.waiting.entries()) {
      if (sessionIds.has(pending.sessionId)) this.forget(key)
    }
  }

  /** The relay is stopping. */
  clear(): void {
    for (const key of this.waiting.keys()) this.forget(key)
  }

  /** The one way an entry leaves: every removal path funnels through here so no timer survives it. */
  private forget(key: string): void {
    const pending = this.waiting.get(key)
    if (!pending) return
    clearTimeout(pending.timer)
    this.waiting.delete(key)
  }

  private keyOf(sessionId: string, requestId: string): string {
    return `${sessionId}\u0000${requestId}`
  }
}
