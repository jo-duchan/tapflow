import { WebSocket } from 'ws'
import type { RelayOutbound } from '@tapflowio/protocol'
import type { ParsedInbound } from '@tapflowio/protocol/validate'

// What crosses a socket: the names of the messages the relay takes, and the way it sends its own.

/** One member of the parse product, by literal. `RelayServer.route` narrows to these; a handler that takes one
 *  gets exactly what the door (`parseInbound`) proved for that type and nothing else. */
export type Inbound<T extends ParsedInbound['type']> = Extract<ParsedInbound, { type: T }>

/** The inputs an ack answers, and the ones it does not. Written as unions of `Inbound<…>` rather
 *  than as `& { requestId: string }` intersections: the correlator is now declared on the members
 *  themselves, so an intersection would re-state a fact the union already carries — and would keep
 *  compiling if one of them lost the field. */
export type Acked = Inbound<'input:touch:end' | 'input:pinch:end' | 'input:key' | 'input:button' | 'input:type'>
export type Unacked = Inbound<
  'input:touch:start' | 'input:touch:move' | 'input:touch:cancel' | 'input:pinch:start' | 'input:pinch:move'
  | 'input:rotate' | 'input:posture' | 'input:keyboard:toggle'
>

/**
 * Every message the relay *originates* goes through here. The union checks the shape where the
 * literal is written — a mistyped `type`, a missing field or one that does not belong are all
 * compile errors — and the readyState guard replaces the check that was repeated (and sometimes
 * omitted) at each call site.
 *
 * Messages the relay merely *forwards* do not use this: they are re-serialised unchanged, so
 * they keep their inbound type and there is nothing new to check.
 */
export function sendTo(socket: WebSocket, msg: RelayOutbound): void {
  if (socket.readyState !== WebSocket.OPEN) return
  socket.send(JSON.stringify(msg))
}

/** Whether it was sent: false on a socket that is no longer open. */
export function trySendTo(socket: WebSocket, msg: RelayOutbound): boolean {
  if (socket.readyState !== WebSocket.OPEN) return false
  sendTo(socket, msg)
  return true
}
