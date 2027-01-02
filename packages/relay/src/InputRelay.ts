import { WebSocket } from 'ws'
import type { InputErrorReason, RelayedTouchEnd } from '@tapflowio/protocol'
import type { CaptureRelay } from './capture/CaptureRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import { mayHaveLanded } from './inputErrors.js'
import { ownershipRefusal } from './refusals.js'
import { isAiClientKind } from './SessionManager.js'
import type { Session, SessionManager } from './SessionManager.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Acked, type Inbound, type Unacked } from './wire.js'

/** Input from whoever holds the device to its agent, and the agent's answers back. */
export class InputRelay {
  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    private readonly captures: Pick<CaptureStore, 'recordInput' | 'recordAck'>,
    private readonly watchers: Pick<Watchers, 'noteGesture' | 'tellInput'>,
    private readonly captureRelay: Pick<CaptureRelay, 'noteSent'>,
    private readonly ownsSession: (ws: WebSocket, session: Session) => boolean,
  ) {}

  /** Input that no ack answers: opening and move frames, rotation, the keyboard-forwarding toggle.
   *
   *  Dropped rather than refused when unowned, and that asymmetry with `passAcked` is the whole
   *  reason these have their own clause: refusing means answering, and there is no waiter here to answer.
   *  `clipboard:data`'s silent drop (`DeviceRequests.answeredByOwnAgent`) is the precedent that fits — a frame
   *  nobody is waiting on. */
  pass(ws: WebSocket, msg: Unacked): void {
    const session = this.sessions.get(msg.sessionId)
    if (session && !this.ownsSession(ws, session)) {
      // **Deliberately silent.** A first draft logged here, which is one line per `input:touch:move` — the
      // dashboard sends those per `pointermove`, so ~60/s for as long as a finger is down, unbounded and
      // outside `logger`. It says nothing new either: a gesture's terminal frame goes through
      // `passAcked`, which answers, so a non-owner attempting real input is already visible there.
      return
    }
    if (session?.agentSocket.readyState === WebSocket.OPEN) {
      session.agentSocket.send(JSON.stringify(msg))
      this.captures.recordInput(session.id, captureHolder(session), msg)
      this.watchers.noteGesture(session, msg)
    }
  }

  /** The five inputs an ack answers, so the five that carry a required correlator.
   *
   *  Every exit answers the sender. That is the rule this method exists to hold: a request with a waiter on
   *  a 2s deadline must not be dropped silently, because the caller's fallback reports silence from a
   *  session that has never acked as **success** (#457) — so a silent drop here would report an input that
   *  never left the relay as landed, which is worse than the misrouting it replaced. */
  passAcked(ws: WebSocket, msg: Acked): void {
    // No `!`: the parameter is narrowed by the door, which is the parse now rather than a predicate.
    const session = this.sessions.get(msg.sessionId)

    if (session && !this.ownsSession(ws, session)) {
      // `not-session-owner` rather than `channel-unavailable`, on that set's own rule — a reason exists per
      // thing a consumer must do differently. That one means reconnect or re-join *this* session; this one
      // means the caller does not hold it, so the move is to join first. It is also the only reason that can
      // promise nothing reached the device, because the refusal happens here, before any agent saw the frame.
      //
      // **Two situations, one reason, different prose** — the treatment `#492` settled for the pair below.
      // Someone else holding the session and nobody holding it want the same *action* (join, and if that is
      // refused pick another device), so splitting the reason would grow the vocabulary for nothing. But one
      // string cannot be true of both: telling a caller the session is in use when it is idle steers it off
      // a device it could have had.
      this.refuse(ws, msg, ownershipRefusal(session), 'not-session-owner')
      return
    }

    if (session?.agentSocket.readyState === WebSocket.OPEN) {
      // A machine's tap is marked for the agent, after the parse that strips the field from what a browser sent: an
      // Android agent observing touches holds such a tap's up until its down was read (`RelayedTouchEnd`).
      const out: Acked | RelayedTouchEnd = msg.type === 'input:touch:end' && isAiClientKind(session.holderKind) ? { ...msg, machine: true } : msg
      session.agentSocket.send(JSON.stringify(out))
      this.captures.recordInput(session.id, captureHolder(session), msg)
      this.watchers.tellInput(session, msg)
      this.captureRelay.noteSent(session, msg)
      return
    }

    // A request that cannot be dispatched. Two situations reach here and only one is the agent's fault:
    // the session may be held with a socket that is no longer open, or there may be no such session —
    // evicted after the reconnect grace, or never valid. In the second the agent can be perfectly healthy,
    // so `agent offline` is a wrong diagnosis, and it is the same pair `device:boot` tells apart for
    // the same reason. Same two strings as there.
    //
    // The reason is `channel-unavailable` either way, and that is the point rather than an approximation:
    // the set is derived from what a consumer must do differently, and both of these want a reconnect or a
    // re-join. The machine field was right for both while the prose was wrong for one (#492).
    this.refuse(ws, msg, session ? 'agent offline' : 'Session not found', 'channel-unavailable')
  }

  /** An agent's answer to an input: kept with the recording, then passed on as it arrived. */
  answered(msg: Inbound<'input:done' | 'input:error' | 'input:type-done' | 'input:type-error'>, raw: Record<string, unknown>): void {
    const session = this.sessions.get(msg.sessionId)
    // An error is a refusal unless it says the input may have landed: `unconfirmed`, or a reason this relay does not
    // know, which protocol's rule reads the same way (a newer agent). That one records no ack, so its outcome stays
    // unknown and Match replays it rather than skipping it as refused (#1398's follow-up).
    if (session && !(msg.type.endsWith('error') && mayHaveLanded(raw['reason']))) {
      this.captures.recordAck(session.id, captureHolder(session), msg.requestId, msg.type.endsWith('-done') || msg.type === 'input:done')
    }
    if (session?.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
  }

  /** Answers the sender in the shape its waiter is keyed on.
   *
   *  `input:type` needs `input:type-error`, not `input:error` — its waiters in `mcp-server` and
   *  `flow-runner` match on the `input:type-*` pair and ignore an `input:error` entirely. That is why
   *  adding `input:type` to the terminal set was never the fix for it, and answering it properly here is
   *  closes the gap `relay/AGENTS.md` recorded: before L5c an `input:type` on an offline agent got nothing
   *  and burned its caller's full deadline. */
  private refuse(
    ws: WebSocket,
    msg: Acked,
    message: string,
    reason: InputErrorReason,
  ): void {
    if (ws.readyState !== WebSocket.OPEN) return
    const { sessionId, requestId } = { sessionId: msg.sessionId, requestId: msg.requestId }
    sendTo(ws, msg.type === 'input:type'
      ? { type: 'input:type-error', sessionId, requestId, message, reason }
      : { type: 'input:error', sessionId, requestId, message, reason })
  }
}
