import { randomUUID } from 'crypto'
import type http from 'http'
import { WebSocket } from 'ws'
import { hasCapability } from '@tapflowio/agent-core'
import type { KeyboardState, UiFieldRead } from '@tapflowio/protocol'
import { FIELD_READ_TIMEOUT_MS, type FieldRead } from './capture/CaptureStore.js'
import { resolveRequestClient } from './lib/clientAddress.js'
import { getAuth, requireViewAuth } from './middleware/auth.js'
import { json } from './router.js'
import { isAiClientKind, type SessionManager } from './SessionManager.js'
import { sendTo, type Inbound } from './wire.js'

/**
 * What a person is typing into: the focused field and the soft keyboard, for Flow Capture and for a flow's `assertField`.
 * Answered only by the connection that was asked. Unlike `DeviceReads`, a read whose agent goes away is not failed at
 * once: it waits out `FIELD_READ_TIMEOUT_MS` and then reads as not known.
 */
export class FieldReads {
  /** Flow Capture's reads of a focused field (#1135), by request id. Answered only by the session's own agent. */
  private pendingFieldReads = new Map<string, { agentSocket: WebSocket; resolve: (read: FieldRead) => void }>()
  private pendingKeyboardReads = new Map<string, { agentSocket: WebSocket; resolve: (keyboard: KeyboardState) => void }>()

  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    private readonly trustedProxies: string[],
  ) {}

  /**
   * Ask the session's agent for its keyboard-focused text field, for Flow Capture. `null` when the agent cannot answer
   * (no `field-value`, not connected): the capture then holds no read, which reads as "not read", never as a value.
   * The answer is the field's whole contents (an app's or AutoFill's text included), and goes into the capture only —
   * never forwarded, never logged.
   */
  readField(sessionId: string): Promise<FieldRead> | null {
    const session = this.sessions.get(sessionId)
    if (!session || !hasCapability(session.agentCapabilities, 'field-value') || session.agentSocket.readyState !== WebSocket.OPEN) return null
    // Not gated by the Mac's memory: no agent that names `field-value` starts anything on the Mac to answer. iOS reads
    // from inside the app (plus one short `simctl spawn` for the keyboard language), Android through a server on the
    // device. The gate was drawn for a runner-backed iOS read that never shipped.
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pendingFieldReads.delete(requestId); resolve({ field: null, reason: 'failed' }) }, FIELD_READ_TIMEOUT_MS)
      this.pendingFieldReads.set(requestId, {
        agentSocket,
        resolve: (read) => { clearTimeout(timer); this.pendingFieldReads.delete(requestId); resolve(read) },
      })
      sendTo(agentSocket, { type: 'ui:field:request', sessionId, requestId })
    })
  }

  fieldDone(ws: WebSocket, msg: Inbound<'ui:field:response'>): void {
    const pending = this.pendingFieldReads.get(msg.requestId)
    // The session's own agent only: another agent naming this id must not write into a person's capture.
    if (!pending || pending.agentSocket !== ws) return
    // A secure field's value is dropped here too, whatever an agent sent: the protocol promises it is never kept.
    const field = msg.field?.secure ? (({ value: _v, ...rest }) => rest)(msg.field) : msg.field
    pending.resolve({
      field,
      ...(msg.reason !== undefined ? { reason: msg.reason } : {}),
      ...(msg.keyboard !== undefined ? { keyboard: msg.keyboard } : {}),
      ...(msg.language !== undefined ? { language: msg.language } : {}),
    })
  }

  /**
   * Ask the session's agent where the soft keyboard is, for Flow Capture to tell a tap on it from a tap on the app.
   * `null` when the agent cannot answer; `{ shown: null }` (unknown) when it does not in time.
   */
  readKeyboard(sessionId: string): Promise<KeyboardState> | null {
    const session = this.sessions.get(sessionId)
    if (!session || !hasCapability(session.agentCapabilities, 'keyboard-state') || session.agentSocket.readyState !== WebSocket.OPEN) return null
    // Not gated by the Mac's memory, for the reason `readField` gives.
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pendingKeyboardReads.delete(requestId); resolve({ shown: null }) }, FIELD_READ_TIMEOUT_MS)
      this.pendingKeyboardReads.set(requestId, {
        agentSocket,
        resolve: (keyboard) => { clearTimeout(timer); this.pendingKeyboardReads.delete(requestId); resolve(keyboard) },
      })
      sendTo(agentSocket, { type: 'ui:keyboard:request', sessionId, requestId })
    })
  }

  keyboardDone(ws: WebSocket, msg: Inbound<'ui:keyboard:response'>): void {
    const pending = this.pendingKeyboardReads.get(msg.requestId)
    if (!pending || pending.agentSocket !== ws) return
    pending.resolve(msg.keyboard)
  }

  /**
   * The focused field, for a flow's `assertField` (#1486). Its value can be what nothing on screen shows (a hidden field
   * behind a PIN's boxes), so it is answered only to the session's holder, never to any other client with `view` the
   * tree and screenshot are open to. Never logged; a secure field's value is dropped by `fieldDone`.
   */
  async serve(req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>): Promise<void> {
    const auth = requireViewAuth(req, res)
    if (!auth) return
    const session = this.sessions.get(params.sessionId)
    if (!session) { json(res, 404, { error: 'Session not found' }); return }
    const viaCookie = getAuth(req) !== null
    // A tool on the relay's own Mac holds its sessions as `anon` (the handshake reads no PAT on loopback), so the holder
    // there is told apart by being local, as the handshake tells it: not through the tunnel, and not a browser. A browser
    // sends no Origin on a same-origin GET, so a page is told by its cookie and its Sec-Fetch headers, as the handshake
    // gives a browser on loopback no trust of its own.
    const localTool = session.ownerUser === 'anon' && !viaCookie && req.headers.origin === undefined
      && req.headers['sec-fetch-site'] === undefined && resolveRequestClient(req, this.trustedProxies).isLocal
    // A person's session is read by their browser only, as their capture is: their `view` PAT is what their MCP server
    // and CI hold, and the field holds what they typed.
    const personWithoutCookie = !isAiClientKind(session.holderKind) && !viaCookie
    if (session.ownerUser === null || personWithoutCookie || (session.ownerUser !== String(auth.userId) && !localTool)) {
      json(res, 403, { error: 'Only the client holding this session can read its focused field' })
      return
    }
    if (session.deviceStatus === 'shutdown') { json(res, 409, { error: 'Device is not booted' }); return }
    if (!hasCapability(session.agentCapabilities, 'field-value')) {
      json(res, 200, { field: null, reason: 'unsupported' } satisfies UiFieldRead)
      return
    }
    const holder = session.owner
    const read = this.readField(session.id)
    if (!read) { json(res, 502, { error: 'Agent offline' }); return }
    const { field, reason } = await read
    // The agent answers up to FIELD_READ_TIMEOUT_MS later (iOS reads when the app takes the request), and the field may
    // by then hold what the next holder typed: answered only while the client that asked still holds the session.
    if (this.sessions.get(params.sessionId)?.owner !== holder) {
      json(res, 403, { error: 'Only the client holding this session can read its focused field' })
      return
    }
    const body: UiFieldRead = {
      field: field
        ? { identifier: field.identifier, placeholder: field.placeholder, secure: field.secure, ...(field.value !== undefined && !field.secure ? { value: field.value } : {}) }
        : null,
      ...(reason !== undefined ? { reason } : {}),
    }
    json(res, 200, body)
  }
}
