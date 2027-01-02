import { WebSocket } from 'ws'
import type { ParseFailure } from '@tapflowio/protocol/validate'
import type { Session } from './SessionManager.js'
import { sendTo } from './wire.js'

/** A `device:boot` or `device:shutdown` that names a device other than its session's. */
export const DEVICE_NOT_SESSIONS = "This session is for another device: boot and shut down a device through its own session (list_devices gives each device's session id)."

/** Why a session is not this socket's to command. One reason, two prose strings — the treatment `#492`
 *  settled for `agent offline` / `Session not found`: telling a caller the session is in use when it is
 *  idle steers it off a device it could have had. Shared so the two never drift. */
export function ownershipRefusal(session: Session): string {
  return session.browserSocket ? 'session held by another client' : 'session not joined'
}

/**
 * Tells the sender its payload was refused, in the shape that request's own waiter reads.
 *
 * **This is what keeps the door from turning an answered failure into silence.** Before it, a
 * malformed `open-url` reached the agent and the agent's own guard answered `open-url:error`;
 * `IOSAgent.ts` says so beside that guard, and names this validation as what would take it over.
 * Taking the responsibility without taking the answer would have been a regression — worst on the
 * inputs, and not obviously: `awaitInputAck` reports silence from a session that has never acked as
 * **success** (#457), so a dropped `input:key` reads to an MCP caller as an input that landed.
 *
 * The address and the correlator come from the envelope, which `parseInbound` judges separately from
 * the payload for exactly this reason — a frame with a good envelope carries everything a reply
 * needs. `reason: 'malformed'` is not a new member; the input vocabulary already had it, and until
 * now only agents produced it.
 *
 * No ownership check, deliberately: the reply goes to the socket that sent the frame and says only
 * that its own message was malformed, so it discloses nothing about the session. Every other refusal
 * the relay sends answers a question about the session's state and is gated for that reason.
 */
export function refuseMalformed(ws: WebSocket, f: Extract<ParseFailure, { reason: 'bad-payload' }>): void {
  if (ws.readyState !== WebSocket.OPEN) return
  const { type, sessionId, requestId } = f
  const message = `malformed ${type} payload`
  switch (type) {
    case 'device:boot':     sendTo(ws, { type: 'device:boot-error', sessionId, requestId, message }); break
    case 'device:shutdown':
      sendTo(ws, { type: 'device:shutdown-error', sessionId, ...(requestId === undefined ? {} : { requestId }), message }); break
    case 'app:install':     sendTo(ws, { type: 'app:install-error', sessionId, requestId, message }); break
    case 'app:launch':      sendTo(ws, { type: 'app:launch-error', sessionId, requestId, message }); break
    case 'app:clear-state': sendTo(ws, { type: 'app:clear-state-error', sessionId, requestId, message }); break
    case 'device:keyboard-set': sendTo(ws, { type: 'device:keyboard-set-error', sessionId, requestId, message }); break
    case 'device:run-reset': sendTo(ws, { type: 'device:run-reset-error', sessionId, requestId, message }); break
    case 'capture:observe': sendTo(ws, { type: 'capture:observe-error', sessionId, requestId, message }); break
    case 'open-url':        sendTo(ws, { type: 'open-url:error', sessionId, requestId, message }); break
    // Its waiters key on the `input:type-*` pair and ignore an `input:error` entirely — the same
    // reason `InputRelay` splits these two.
    case 'input:type':
      sendTo(ws, { type: 'input:type-error', sessionId, requestId, message, reason: 'malformed' }); break
    case 'clipboard:read':
    case 'clipboard:write': sendTo(ws, { type: 'clipboard:error', sessionId, requestId, message }); break
    case 'network:set':     sendTo(ws, { type: 'network:error', sessionId, requestId, message }); break
    // The four remaining acked inputs. A `default` rather than four labels because the union is
    // closed and exhaustive: adding a fourteenth answerable request without a case here would land
    // it on `input:error`, which `answerableRequestsAnswered` is what stops.
    default:
      sendTo(ws, { type: 'input:error', sessionId, requestId, message, reason: 'malformed' })
  }
}
