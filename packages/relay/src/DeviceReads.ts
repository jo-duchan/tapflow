import { randomUUID } from 'crypto'
import type http from 'http'
import { WebSocket } from 'ws'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import type { ReachResult, ReachTarget } from '@tapflowio/protocol'
import { readReachTargets, REACH_BODY_MAX_BYTES, REACH_MS_PER_TARGET } from './lib/reach.js'
import { requireViewAuth } from './middleware/auth.js'
import { json, readBodyLimited } from './router.js'
import type { SessionManager } from './SessionManager.js'
import type { UIElement } from './types.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

/**
 * What a buffer actually is, from its magic bytes, or `null` for anything else.
 *
 * Duplicated in `mcp-server` rather than shared: `protocol`'s entry must erase under `import type`
 * so it cannot hold a runtime value, and `mcp-server` does not depend on `agent-core`. The same
 * situation as `correlatesWith` across the two clients, and the same answer — each copy has tests.
 * These two signatures have not changed since 1992 and 1996, so there is little for them to drift to.
 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function sniffImageFormat(buf: Buffer): 'png' | 'jpeg' | null {
  // All eight signature bytes — see the note on the `mcp-server` copy for why the trailing four earn
  // their place. Here a false `png` would report a mismatch that is not one.
  if (buf.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => buf[i] === b)) return 'png'
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  return null
}

/**
 * What a client reads of a device over HTTP: its screen, its element tree, and where a touch would land. Each request is
 * held open while the session's agent is asked, and ends with its answer, its error, a deadline, or the agent going away.
 */
export class DeviceReads {
  private pendingScreenshots = new Map<string, {
    sessionId: string
    resolve: (buf: Buffer, format: 'png' | 'jpeg') => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private pendingUITrees = new Map<string, {
    sessionId: string
    resolve: (tree: { elements: UIElement[]; interfaceTurn?: 0 | 90 | 180 | 270; aspect?: number }) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  /** `ui:reach:request`s waiting on their agent (#1125): answered only from the socket they were sent to. */
  private pendingReaches = new Map<string, {
    sessionId: string
    agentSocket: WebSocket
    resolve: (results: ReachResult[]) => void
    reject: (err: Error) => void
    timer: ReturnType<typeof setTimeout>
  }>()
  private readonly screenshotTimeoutMs: number
  private readonly uiTreeTimeoutMs: number

  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    timeouts: { screenshotTimeoutMs?: number; uiTreeTimeoutMs?: number },
  ) {
    this.screenshotTimeoutMs = timeouts.screenshotTimeoutMs ?? 10_000
    // Longer than the screenshot default: the Android agent's device-side dump
    // itself may take up to 10s before it errors out.
    this.uiTreeTimeoutMs = timeouts.uiTreeTimeoutMs ?? 15_000
  }

  async screenshot(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    params: Record<string, string>,
  ): Promise<void> {
    if (!requireViewAuth(req, res)) return

    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) {
      json(res, 404, { error: 'Session not found' })
      return
    }
    if (session.deviceStatus === 'shutdown') {
      json(res, 409, { error: 'Device is not booted' })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      json(res, 502, { error: 'Agent offline' })
      return
    }

    const urlObj = new URL(req.url ?? '/', 'http://x')
    const format: 'png' | 'jpeg' = urlObj.searchParams.get('format') === 'jpeg' ? 'jpeg' : 'png'
    const requestId = randomUUID()

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingScreenshots.delete(requestId)
        json(res, 504, { error: 'Screenshot timed out' })
        resolve()
      }, this.screenshotTimeoutMs)

      this.pendingScreenshots.set(requestId, {
        sessionId,
        resolve: (buf, fmt) => {
          clearTimeout(timer)
          this.pendingScreenshots.delete(requestId)
          const contentType = fmt === 'jpeg' ? 'image/jpeg' : 'image/png'
          res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': String(buf.length) })
          res.end(buf)
          resolve()
        },
        reject: (err) => {
          clearTimeout(timer)
          this.pendingScreenshots.delete(requestId)
          json(res, 502, { error: err.message })
          resolve()
        },
        timer,
      })

      sendTo(session.agentSocket, { type: 'screenshot:request', sessionId, requestId, format })
    })
  }

  async uiTree(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    params: Record<string, string>,
  ): Promise<void> {
    if (!requireViewAuth(req, res)) return

    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) {
      json(res, 404, { error: 'Session not found' })
      return
    }
    if (session.deviceStatus === 'shutdown') {
      json(res, 409, { error: 'Device is not booted' })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      json(res, 502, { error: 'Agent offline' })
      return
    }

    const requestId = randomUUID()

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingUITrees.delete(requestId)
        // Read again, never "update the agent" (#1399): every agent has answered `ui:tree:request` since #133
        // (2026-07). What runs past this deadline is an iOS tree runner still starting (3 s cold, 8-9 s right after a
        // boot, longer on a loaded Mac, far longer on its first build; it waits up to 90 s after that), alone or with
        // an app that never settles. A ready reader on an unsettled screen answers inside it, with an error (502).
        json(res, 504, { error: `UI tree query got no answer within ${this.uiTreeTimeoutMs / 1000} s. Right after a boot or a launch the agent's tree reader can still be starting, and an app that never settles delays it too, so read again in a few seconds.` })
        resolve()
      }, this.uiTreeTimeoutMs)

      this.pendingUITrees.set(requestId, {
        sessionId,
        resolve: ({ elements, interfaceTurn, aspect }) => {
          clearTimeout(timer)
          this.pendingUITrees.delete(requestId)
          // The app's turn rides beside the tree only when the agent sent one: absent is "no information", and a
          // client turns nothing then (`UiTreeResponse.interfaceTurn`).
          json(res, 200, { elements, ...(interfaceTurn !== undefined ? { interfaceTurn } : {}), ...(aspect !== undefined ? { aspect } : {}) })
          resolve()
        },
        reject: (err) => {
          clearTimeout(timer)
          this.pendingUITrees.delete(requestId)
          json(res, 502, { error: err.message })
          resolve()
        },
        timer,
      })

      sendTo(session.agentSocket, { type: 'ui:tree:request', sessionId, requestId })
    })
  }

  /**
   * Where touches meant for elements land on the session's device, as its agent judges them (#1125): the flow engine
   * taps there rather than at a frame's centre, which a tab bar or a scrim can cover. One result per target, in order.
   * An agent without `reach`, or one that answers the wrong number, gets every target `unknown`: the caller then taps
   * knowing the tap is unchecked, rather than failing a flow over an older Mac.
   */
  async reach(req: http.IncomingMessage, res: http.ServerResponse, params: Record<string, string>): Promise<void> {
    if (!requireViewAuth(req, res)) return
    const { sessionId } = params
    const session = this.sessions.get(sessionId)
    if (!session) { json(res, 404, { error: 'Session not found' }); return }
    if (session.deviceStatus === 'shutdown') { json(res, 409, { error: 'Device is not booted' }); return }
    const buf = await readBodyLimited(req, REACH_BODY_MAX_BYTES)
    if (buf === null) { json(res, 413, { error: 'Body too large' }); return }
    let targets: ReachTarget[]
    try {
      targets = readReachTargets(JSON.parse(buf.toString('utf-8')))
    } catch (e) {
      json(res, 400, { error: (e as Error).message })
      return
    }
    const unknown = (reason: string): ReachResult[] => targets.map(() => ({ state: 'unknown', reason }))
    if (!hasCapability(session.agentCapabilities, 'reach')) {
      json(res, 200, { results: unknown('This device\'s tapflow agent cannot judge where a touch lands') })
      return
    }
    if (session.agentSocket.readyState !== WebSocket.OPEN) { json(res, 502, { error: 'Agent offline' }); return }
    const agentSocket = session.agentSocket
    const requestId = randomUUID()
    return new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); this.pendingReaches.delete(requestId); resolve() }
      // Per target on top of the tree's deadline: the agent judges each element in turn (~130 ms each on iOS, whose own
      // budget is 5 s + 0.3 s a target), so a flat 15 s gave up on a 64-element batch the agent was still answering.
      const timer = setTimeout(() => { done(); json(res, 504, { error: 'Reach query timed out' }) }, this.uiTreeTimeoutMs + REACH_MS_PER_TARGET * targets.length)
      this.pendingReaches.set(requestId, {
        sessionId, agentSocket, timer,
        resolve: (results) => {
          done()
          json(res, 200, { results: results.length === targets.length ? results : unknown('The agent answered for a different number of elements') })
        },
        reject: (err) => { done(); json(res, 502, { error: err.message }) },
      })
      sendTo(agentSocket, { type: 'ui:reach:request', sessionId, requestId, targets })
    })
  }

  screenshotDone(msg: Inbound<'screenshot:done'>): void {
    const pending = this.pendingScreenshots.get(msg.requestId)
    if (!pending) return
    // The `?? ''` / `?? 'png'` these two used to carry are now `.default()`s in the schema, where a
    // reader can see that the tolerance is for an older agent rather than for any absent field.
    const buf = Buffer.from(msg.data, 'base64')
    const claimed = msg.format
    // Logged, **not** overwritten. The field means what the agent says it produced, and correcting it
    // here would make the relay the authority on something only the agent can know — a contract
    // change, where this is a drift detector. It costs four bytes of an already-decoded buffer.
    //
    // Worth having because the consumer-side fix for #508 sniffs the bytes and would otherwise hide a
    // lying agent forever: #508 was found by a person noticing, and nothing would have reported it.
    const actual = sniffImageFormat(buf)
    if (actual !== null && actual !== claimed) {
      logger.warn(
        `[relay] screenshot from session ${msg.sessionId ?? '?'} is ${actual} but the agent called it ` +
        `${claimed} — the Content-Type will be wrong. Upgrade the agent (#508).`,
      )
    }
    pending.resolve(buf, claimed)
  }

  screenshotFailed(msg: Inbound<'screenshot:error'>): void {
    const pending = this.pendingScreenshots.get(msg.requestId)
    if (!pending) return
    // `||` for the reason `uiTreeFailed` gives.
    pending.reject(new Error(msg.message || 'Screenshot failed'))
  }

  uiTreeDone(msg: Inbound<'ui:tree:response'>): void {
    const pending = this.pendingUITrees.get(msg.requestId)
    if (!pending) return
    pending.resolve({
      elements: msg.elements,
      ...(msg.interfaceTurn !== undefined ? { interfaceTurn: msg.interfaceTurn } : {}),
      ...(msg.aspect !== undefined ? { aspect: msg.aspect } : {}),
    })
  }

  uiTreeFailed(msg: Inbound<'ui:tree:error'>): void {
    const pending = this.pendingUITrees.get(msg.requestId)
    if (!pending) return
    // `||`, not `??`: the schema defaults an absent message to `''` rather than leaving it undefined,
    // so the fallback has to treat empty as absent or an older agent's error would read as blank.
    pending.reject(new Error(msg.message || 'UI tree query failed'))
  }

  reachDone(ws: WebSocket, msg: Inbound<'ui:reach:response'>): void {
    const pending = this.pendingReaches.get(msg.requestId)
    // The session's own agent only: another agent naming this id must not say where this device's touch lands.
    if (!pending || pending.agentSocket !== ws) return
    pending.resolve(msg.results)
  }

  /** Ends every request still waiting on these sessions' agent, which is not going to answer. */
  rejectFor(sessionIds: Set<string>, reason: string): void {
    for (const pendings of [this.pendingScreenshots, this.pendingUITrees, this.pendingReaches]) {
      for (const [reqId, pending] of pendings.entries()) {
        if (!sessionIds.has(pending.sessionId)) continue
        clearTimeout(pending.timer)
        pendings.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
  }
}
