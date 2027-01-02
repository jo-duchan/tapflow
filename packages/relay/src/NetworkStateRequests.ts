import { createTrailingRequester, systemTimerScheduler, type TrailingRequester } from './lib/trailingRequester.js'
import type { SessionManager } from './SessionManager.js'
import { sendTo } from './wire.js'

/** The same window as `IDR_REQUEST_THROTTLE_MS`, for `network:request-state`, and a **separate constant on
 *  purpose**: the two share a number today and not a policy. IDR drops inside the window; this one
 *  coalesces onto its trailing edge (see `requester`). Sharing the constant would mean tuning one tunes
 *  the other. */
export const NETWORK_STATE_REQUEST_THROTTLE_MS = 500

/** Asks a session's agent what its device's network is doing, for a viewer that came back to a live device. */
export class NetworkStateRequests {
  /** Unlike `StreamRelay`'s `idrRequesters` these hold a timer, which is why the value is not a bare closure — see
   *  `forget`. */
  private readonly requesters = new Map<string, TrailingRequester>()

  constructor(private readonly sessions: Pick<SessionManager, 'get'>) {}

  /** Ask now, or once the window of the last question ends. */
  request(sessionId: string): void {
    this.requester(sessionId)()
  }

  /**
   * **Disposed, not only deleted.** `requesters` holds a *coalescing* requester, so its closure owns a pending
   * `setTimeout` — and deleting a map entry does not cancel a timer. Leaving it armed is not a leak but a double send:
   * `session:leave` followed by a re-join inside the window fires the orphaned trailing edge *and* the new requester's
   * leading edge, which is the second budget for one session that this map exists to prevent.
   */
  forget(sessionId: string): void {
    this.requesters.get(sessionId)?.dispose()
    this.requesters.delete(sessionId)
  }

  /**
   * For a relay that is stopping. **Not** because the send would land — `sendTo` drops a socket that is
   * not OPEN, which is why `fire` carries no check of its own — but because `unref()` only excuses a
   * timer from keeping the process alive, and the test runner's process outlives the server anyway.
   * An armed edge therefore still runs, holding a closure over the session map of a relay that has
   * already stopped.
   */
  clear(): void {
    for (const requester of this.requesters.values()) requester.dispose()
    this.requesters.clear()
  }

  /**
   * Throttled callback asking the session's agent to re-read and report the device's network
   * condition (#614); ignored by agents that don't support it.
   *
   * **Coalescing, where `StreamRelay.requestIdr` drops — and the difference is not a preference.** A
   * dropped IDR request costs nothing: the next periodic keyframe repairs it. Nothing re-produces a
   * `network:state`, so a request dropped inside the window leaves that viewer rendering "unknown"
   * for the life of the session. The trailing edge fires after the last join in a burst, and the
   * relay addresses the reply to whichever socket holds the session *when it arrives* — so the
   * viewer that ends up watching is the one served, which a leading edge cannot promise.
   *
   * The burst this is for is the dirty blip, not two people: `join()` refuses a live holder, and a
   * clean `session:leave` runs `forget` and builds a fresh requester. A browser socket
   * that dies in its close handler does neither, so `lastAt` survives into the re-join — which is
   * the very path this slice exists to serve.
   *
   * One per session, constructed here, for the reason written on `StreamRelay.idrRequester`: the throttle
   * lives in the closure, so a second requester is a second budget.
   */
  private requester(sessionId: string): TrailingRequester {
    const existing = this.requesters.get(sessionId)
    if (existing) return existing
    const requester = createTrailingRequester({
      scheduler: systemTimerScheduler,
      windowMs: NETWORK_STATE_REQUEST_THROTTLE_MS,
      fire: () => {
        const session = this.sessions.get(sessionId)
        // `sendTo` already drops a socket that is not OPEN, so a closed agent needs no check here —
        // an earlier draft duplicated it and no mutation could tell the copy from the original.
        //
        // The lookup is the guard that remains, and it should be unreachable: **every path that removes
        // a session runs `forget`, which disposes this timer.** It is kept as the cheap half
        // of that pair rather than as a live case — a trailing edge is the one call here that outlives
        // the statement scheduling it, so the invariant holding is worth not assuming.
        if (session) sendTo(session.agentSocket, { type: 'network:request-state', sessionId })
      },
    })
    this.requesters.set(sessionId, requester)
    return requester
  }
}
