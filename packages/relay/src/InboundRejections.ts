import type { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import type { ParseFailure } from '@tapflowio/protocol/validate'

const logger = createLogger('relay')

/** One line per rejecting socket per second, at most. See `InboundRejections`. */
const REJECT_LOG_INTERVAL_MS = 1_000

/** What the door refused, as one line. The throttling that decides whether to write it is the
 *  caller's, because it is per socket and this function has no state. */
function describeRejection(failure: ParseFailure, suppressed: number): string | null {
  if (failure.reason === 'not-an-object') return null
  const also = suppressed > 0 ? ` (+${suppressed} more from this socket in the last second)` : ''
  if (failure.reason === 'unknown-type') {
    return `[tapflow] inbound frame of unknown type ${failure.type} — dropped${also}`
  }
  const outcome = failure.reason === 'bad-payload' ? 'refused, and the sender told' : 'dropped'
  return `[tapflow] inbound ${failure.type} does not match the contract — ${outcome}${also}:\n${failure.detail}`
}

/**
 * What the door refused, said once and in a form an operator can act on.
 *
 * This is where `isAddressed` and `isCorrelated` ended up. Both were predicates whose whole
 * observable output was a `console.warn` — an id-less request resolved no session and was dropped by
 * the miss anyway — and the schemas now reject the same frames earlier, including the empty-string
 * case a bare `z.string()` would have let through. What is new is that the log names the *field*:
 * "requestId: Too small" instead of "dropped, cannot correlate a reply".
 *
 * Worth logging at all for the reason `isCorrelated` gave: the three places a bad frame can be
 * dropped are otherwise silent, and an operator who upgrades the relay but not an independently
 * installed `mcp-server` would watch commands do nothing with no trace.
 *
 * **Throttled per socket, and the "per socket" is the whole design.** A first draft wrote one line
 * per rejected frame, on the direction a viewer with devtools controls and at the rate a gesture
 * produces — the unbounded, attacker-driven log volume the relay already refuses at
 * `RelayServer.forwardUnacked`, with the reason written beside it. A single module-level timestamp would fix the
 * volume and break the diagnostic: one noisy socket would silence the *other* socket's first bad
 * frame, which is the skewed-client case the log exists for. So the state is keyed by socket, in a
 * `WeakMap` that needs no cleanup, and **no socket's first rejection is held back by another's** —
 * the one that names the skew is never the hundredth. What is dropped is what the same socket sent within
 * a second of its last, a frame with no line of its own included, and the next line says how much.
 *
 * `unknown-type` stays at debug: eleven relay-produced literals land here whenever a client echoes
 * one back, and none of them is a defect. It shares the throttle so turning debug on cannot
 * reintroduce the volume.
 */
export class InboundRejections {
  /** Each socket's window. A `WeakMap` so a closed socket's entry goes with the socket — there is no cleanup to
   *  forget, unlike the relay's maps keyed by session id. */
  private readonly sockets = new WeakMap<WebSocket, { at: number; suppressed: number }>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  log(ws: WebSocket, failure: ParseFailure): void {
    const now = this.now()
    const state = this.sockets.get(ws)
    if (state && now - state.at < REJECT_LOG_INTERVAL_MS) {
      state.suppressed++
      return
    }
    const line = describeRejection(failure, state?.suppressed ?? 0)
    // Recorded even when there is nothing to write, so a burst of `not-an-object` frames cannot reset
    // the window for the reasons that do write.
    this.sockets.set(ws, { at: now, suppressed: 0 })
    if (line === null) return
    if (failure.reason === 'unknown-type') logger.debug(line)
    else logger.warn(line)
  }
}
