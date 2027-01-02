import { randomUUID } from 'crypto'
import { WebSocket } from 'ws'
import { hasCapability } from '@tapflowio/agent-core'
import type { TouchLanding, TouchObservation } from '@tapflowio/protocol'
import type { Session, SessionManager } from '../SessionManager.js'
import type { Watchers } from '../Watchers.js'
import { sendTo, type Acked, type Inbound } from '../wire.js'
import type { CaptureStore } from './CaptureStore.js'
import { captureHolder } from './holder.js'

/** How many of an armed MCP holder's latest touches may still get an observation (L6a): far more than arrive while one is
 *  on its way (iOS's `acted` within a second of the lift). */
const OBSERVE_SENT_KEEP = 64

/** What `RelayServer` decides about who may send a session something. */
export interface SessionGate {
  dispatchTarget(ws: WebSocket, sessionId: string): { ok: true; session: Session } | { ok: false; message: string }
  ownsSession(ws: WebSocket, session: Session): boolean
}

/**
 * Flow Capture between the agent, the recording and an MCP holder: what an agent observed of a touch goes to both, and
 * the holder turns that observing on and off.
 */
export class CaptureRelay {
  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    private readonly captures: Pick<CaptureStore, 'recordTouched' | 'recordLanded' | 'recordMissed'>,
    private readonly watchers: Pick<Watchers, 'tell'>,
    private readonly gate: SessionGate,
  ) {}

  /** What a recorded touch hit, from inside the app (record-time observation). Only the session's own agent says so. */
  touched(ws: WebSocket, msg: Inbound<'capture:touched'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordTouched(session.id, captureHolder(session), msg.requestId, msg.observation)
    this.pass(session, msg.requestId, { touched: msg.observation })
  }

  /** Where a recorded touch went down (#1214). Only the session's own agent says so, as with `capture:touched`. */
  landed(ws: WebSocket, msg: Inbound<'capture:landed'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordLanded(session.id, captureHolder(session), msg.requestId, msg.landed)
    this.pass(session, msg.requestId, { landed: msg.landed })
  }

  /** What a recorded tap hit was not read in time. Only the session's own agent says so. Not passed to an MCP holder,
   *  whose record already names such a tap from the tree it read before it. */
  missed(ws: WebSocket, msg: Inbound<'capture:missed'>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session || session.agentSocket !== ws) return
    this.captures.recordMissed(session.id, captureHolder(session), msg.requestId)
  }

  /**
   * MCP Flow Capture (L6a): an MCP holder arms record-time observation for its own touches, with no boot (a
   * device it picks up may be running already). Only the holder, and only an MCP one: a person's dashboard is
   * armed by the boot's `observed`, and a flow run is never observed. The relay keeps no observation: it passes
   * each one for a touch this holder sent back to it (`touched`).
   */
  observe(ws: WebSocket, msg: Inbound<'capture:observe'>): void {
    const target = this.gate.dispatchTarget(ws, msg.sessionId)
    // An `off` from the holder is kept even while its agent is away: the agent coming back must not be armed again
    // for a capture its client ended (pre-PR review).
    const held = this.sessions.get(msg.sessionId)
    if (!target.ok && !msg.payload.on && held?.observe && this.gate.ownsSession(ws, held)) this.set(held, undefined)
    if (!target.ok || target.session.holderKind !== 'mcp' || target.session.owner === null) {
      sendTo(ws, {
        type: 'capture:observe-error', sessionId: msg.sessionId, requestId: msg.requestId,
        message: target.ok ? 'Only an MCP client can observe its own touches' : target.message,
      })
      return
    }
    const session = target.session
    const owner = target.session.owner
    const observing = hasCapability(session.agentCapabilities, 'capture-observe')
    if (msg.payload.on && observing) {
      // Armed again by the same holder keeps the touches it sent: their observations may still be on the way. Not
      // armed for an agent that cannot take it: its boots would then observe after `observing: false` said they
      // would not, and nothing would turn it off (pre-PR review).
      if (session.observe?.owner !== owner) this.set(session, { owner, sent: [] })
    } else {
      this.set(session, undefined)
    }
    if (observing) {
      session.agentSocket.send(JSON.stringify(msg))
      if (session.bootArmed) session.bootArmed.said = msg.payload.on
    }
    sendTo(ws, { type: 'capture:observe-done', sessionId: msg.sessionId, requestId: msg.requestId, observing })
  }

  /** A touch the holder ended, and the relay sent on. */
  noteSent(session: Session, msg: Acked): void {
    if ((msg.type === 'input:touch:end' || msg.type === 'input:pinch:end') && session.observe && session.observe.owner === session.owner) {
      session.observe.sent.push(msg.requestId)
      // An observation comes within seconds of its touch (iOS's late `acted` included): older ones are not waited for.
      if (session.observe.sent.length > OBSERVE_SENT_KEEP) session.observe.sent.shift()
    }
  }

  /**
   * What this boot will set — the `observed` it carries, a person's recording included — so its own ready, by
   * `requestId` and not an earlier boot's late one, can put right an MCP arming that changed while it ran
   * (`bootReady`). Called where the boot goes: one refused never reaches the agent and must not replace the snapshot
   * of one that did (CodeRabbit, #1243).
   */
  bootSent(session: Session, requestId: string, sent: boolean): void {
    session.bootArmed = { requestId, sent }
  }

  /**
   * The device is ready. A boot sets observation by what it was sent, after any `capture:observe` that reached the
   * agent while it ran: an `off` from a holder that left mid-boot, an `on` sent after the boot. Put right once, to the
   * last of those (pre-PR review). Only that boot's own ready reads its snapshot, and only an MCP holder's word moves
   * it: a person's observation is the boot's decision, and a Verify's pause would otherwise turn it off with nothing to
   * turn it back on (CodeRabbit, #1243).
   */
  bootReady(session: Session, requestId: string | undefined): void {
    const atBoot = session.bootArmed && session.bootArmed.requestId === requestId ? session.bootArmed : undefined
    if (atBoot?.said !== undefined && atBoot.said !== atBoot.sent && hasCapability(session.agentCapabilities, 'capture-observe')) {
      sendTo(session.agentSocket, { type: 'capture:observe', sessionId: session.id, requestId: randomUUID(), payload: { on: atBoot.said } })
    }
    if (atBoot) session.bootArmed = undefined
  }

  /**
   * A holder whose socket stopped answering can be replaced by a join before its close is seen, and the close then
   * finds no session to disarm: the newcomer's device must not stay observed for it (pre-PR review).
   * The same person coming back as a dashboard or a flow runner is not the MCP holder that armed it (CodeRabbit, #1243).
   */
  holderJoined(session: Session): void {
    if (session.observe && (session.observe.owner !== session.owner || session.holderKind !== 'mcp')) this.disarm(session)
  }

  /** An agent that came back forgot what was armed on its device; the holder that armed it is still here. */
  agentBack(ws: WebSocket, session: Session): void {
    if (this.mcpArmed(session) && hasCapability(session.agentCapabilities, 'capture-observe')) {
      sendTo(ws, { type: 'capture:observe', sessionId: session.id, requestId: randomUUID(), payload: { on: true } })
    }
  }

  /** The armed MCP holder is gone (it left, its socket closed, someone else joined, the session went): observation is
   *  turned off on the device, since app accessibility stays on otherwise, and nothing more is passed on (L6a). */
  disarm(session: Session): void {
    if (!session.observe) return
    this.set(session, undefined)
    if (hasCapability(session.agentCapabilities, 'capture-observe') && session.agentSocket.readyState === WebSocket.OPEN) {
      sendTo(session.agentSocket, { type: 'capture:observe', sessionId: session.id, requestId: randomUUID(), payload: { on: false } })
      if (session.bootArmed) session.bootArmed.said = false
    }
  }

  /** Whether the session's holder is the MCP client that armed observation (L6a). */
  mcpArmed(session: Session): boolean {
    return session.observe !== undefined && session.observe.owner === session.owner && session.holderKind === 'mcp'
  }

  /** An observation of a touch the armed MCP holder sent, to that holder only (L6a). Kept nowhere: a touch another
   *  holder sent, or one this holder sent before it armed or while it was away, is not passed on. */
  private pass(session: Session, requestId: string, what: { touched: TouchObservation } | { landed: TouchLanding }): void {
    const armed = session.observe
    if (!armed || !this.mcpArmed(session) || !session.browserSocket || !armed.sent.includes(requestId)) return
    sendTo(session.browserSocket, { type: 'capture:observation', sessionId: session.id, requestId, ...what })
  }

  /** Arms or disarms observation, and tells the session's watchers when that opens or closes a capture (#1400): their
   *  page sets the holder's actions apart as Test only while one is open. Nothing is kept for them; a watch that starts
   *  later reads `session.observe` in `watch:started`. */
  private set(session: Session, observe: Session['observe']): void {
    const was = session.observe !== undefined
    session.observe = observe
    if (was !== (observe !== undefined)) {
      this.watchers.tell(session.id, { type: 'watch:capturing', sessionId: session.id, capturing: observe !== undefined })
    }
  }
}
