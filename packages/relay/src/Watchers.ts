import { WebSocket } from 'ws'
import { hasCapability } from '@tapflowio/agent-core'
import type { RelayOutbound, WatchActionKind, WatchEndReason, WatchRefusal } from '@tapflowio/protocol'
import { gestureAction, keyForWatchers, pinchAction } from './lib/watchActions.js'
import { isAiClientKind } from './SessionManager.js'
import type { Session, SessionManager } from './SessionManager.js'
import type { StreamRelay } from './StreamRelay.js'
import { sendTo, type Acked, type Unacked } from './wire.js'

/** The teammates watching, read-only, a device an AI client is driving: who may, and what they are told. */
export class Watchers {
  /**
   * Whether this connection may watch: a cookie, or a remote PAT with `view` — decided once at the
   * handshake, from the credential. **Not** an unauthenticated loopback socket: a page in any browser on
   * the relay's Mac reaches loopback without a credential, and watching shows a device's screen.
   */
  private mayWatch = new WeakMap<WebSocket, boolean>()

  constructor(
    private readonly sessions: Pick<SessionManager, 'get' | 'addWatcher' | 'removeWatcher' | 'removeWatcherSocket' | 'watchersOf'>,
    private readonly streams: Pick<StreamRelay, 'requestIdr' | 'forgetWatcher' | 'forgetWatcherSocket'>,
    private readonly ownsSession: (ws: WebSocket, session: Session) => boolean,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** What the handshake decided for `ws`. Never set is a no. */
  setMayWatch(ws: WebSocket, mayWatch: boolean): void {
    this.mayWatch.set(ws, mayWatch)
  }

  /**
   * Admit `ws` as a read-only watcher, or say why not. The order of the refusals is the order a viewer
   * can act on them: a connection that may never watch is told so before it learns anything about the
   * session.
   */
  start(ws: WebSocket, sessionId: string): void {
    const refuse = (reason: WatchRefusal, message: string) =>
      sendTo(ws, { type: 'watch:refused', sessionId, reason, message })
    if (!this.mayWatch.get(ws)) return refuse('not-permitted', 'Sign in to watch a session.')
    const session = this.sessions.get(sessionId)
    if (!session) return refuse('session-not-found', 'Session not found')
    if (session.owner === null || !isAiClientKind(session.holderKind)) {
      return refuse('not-watchable', 'Only a session an AI client is driving can be watched.')
    }
    // The holder already receives everything. Watching too would deliver each frame twice to one socket,
    // and the watcher gates would then refuse the holder's own shutdown and re-join.
    if (this.ownsSession(ws, session)) return refuse('not-watchable', 'This connection already holds the session.')
    if (this.sessions.addWatcher(session.id, ws, session.owner) === 'full') {
      return refuse('watchers-full', 'This session already has as many watchers as it allows.')
    }
    sendTo(ws, { type: 'watch:started', sessionId: session.id, capturing: session.observe !== undefined })
    // The same replay a re-joining viewer gets, for the same reason: a watch can begin mid-session.
    if (session.agentSocket.readyState !== WebSocket.OPEN) {
      sendTo(ws, { type: 'session:agent-away', sessionId: session.id })
      return
    }
    if (session.chromeData) sendTo(ws, { type: 'session:chrome', sessionId: session.id, payload: session.chromeData })
    if (session.deviceInfo) sendTo(ws, { type: 'session:deviceInfo', sessionId: session.id, payload: session.deviceInfo })
    if (session.postures) sendTo(ws, { type: 'device:postures', sessionId: session.id, payload: session.postures })
    if (session.readySent) {
      sendTo(ws, { type: 'device:ready', payload: { deviceId: session.deviceId } })
      // Through the session's throttled requester, as the re-join does: a watcher arriving mid-GOP needs
      // a keyframe, and a socket starting watches repeatedly must not turn into a stream of IDRs.
      this.streams.requestIdr(session.id)
    }
  }

  stop(ws: WebSocket, sessionId: string): void {
    if (this.sessions.removeWatcher(sessionId, ws)) this.streams.forgetWatcher(ws, sessionId)
  }

  /** The session manager has ended these watches, and the sockets are still open. */
  evicted(sessionId: string, sockets: WebSocket[], reason: WatchEndReason): void {
    for (const w of sockets) {
      this.streams.forgetWatcher(w, sessionId)
      sendTo(w, { type: 'watch:ended', sessionId, reason })
    }
  }

  /** `ws` has closed: every watch it held goes with it. */
  forgetSocket(ws: WebSocket): void {
    this.sessions.removeWatcherSocket(ws)
    this.streams.forgetWatcherSocket(ws)
  }

  /**
   * Forward an agent's frame to the session's watchers. **Only the messages that describe the device**
   * call this — chrome, device info, postures, booting, ready — never a reply to something the holder
   * asked. An ack, a clipboard payload or a network state is the holder's, and a watcher shown one would
   * learn what the agent is doing on a channel it was never admitted to.
   */
  forward(sessionId: string, raw: Readonly<Record<string, unknown>>): void {
    const watchers = this.sessions.watchersOf(sessionId)
    if (watchers.length === 0) return
    const frame = JSON.stringify(raw)
    for (const w of watchers) if (w.readyState === WebSocket.OPEN) w.send(frame)
  }

  /**
   * Where a touch began and last was, for its end to be told to watchers (A2). Moves are not sent on: one
   * action per gesture, at its end.
   */
  noteGesture(session: Session, msg: Unacked): void {
    if (msg.type === 'input:touch:start') {
      session.gesture = { start: msg.payload, last: msg.payload, at: this.now(), ...(msg.payload.space ? { space: msg.payload.space } : {}) }
      session.touchCancelled = false
    } else if (msg.type === 'input:touch:move' && session.gesture) session.gesture.last = msg.payload
    else if (msg.type === 'input:pinch:start') {
      const { f0, f1, space } = msg.payload
      session.pinch = { start: [f0, f1], last: [f0, f1], at: this.now(), ...(space ? { space } : {}) }
    } else if (msg.type === 'input:pinch:move' && session.pinch) session.pinch.last = [msg.payload.f0, msg.payload.f1]
    else if (msg.type === 'input:touch:cancel') {
      // An agent without the capability ignores the cancel and completes the touch with the end that follows, so
      // the gesture is kept for that end to describe.
      session.touchCancelled = hasCapability(session.agentCapabilities, 'touch-cancel')
      if (session.touchCancelled) session.gesture = null
    }
  }

  /**
   * What the holder just did, as its watchers are told it (A2): only for an input the relay passed on to the agent,
   * so a refused one is never shown. **Built, never forwarded**: the raw `input:type` carries the text typed, and a
   * watcher gets a count.
   */
  tellInput(session: Session, msg: Acked): void {
    let action: WatchActionKind | null = null
    switch (msg.type) {
      case 'input:touch:end': {
        const g = session.gesture
        session.gesture = null
        // The end a leaving client sends after its cancel. An agent that announced `touch-cancel` lifted the touch
        // on the cancel and injects nothing for this end, so there is nothing to show; one that did not completes
        // the gesture with this end, and the watcher is told the tap it was. The capability is per agent, not per
        // device: where that agent can only lift with an up (a Duo's guest helper, iOS's mouse path, an Android 10
        // or older image), the cancel was a tap the watcher is not shown — the device does what it did before.
        if (session.touchCancelled) { session.touchCancelled = false; break }
        action = gestureAction(g?.start ?? null, msg.payload ?? g?.last ?? null, g ? { ms: this.now() - g.at, space: g.space } : {})
        break
      }
      case 'input:pinch:end': {
        const p = session.pinch
        session.pinch = null
        action = pinchAction(p, this.now())
        break
      }
      case 'input:key': action = { kind: 'key', key: keyForWatchers(msg.payload.code) }; break
      // One press is a down and an up from a client that sends both; told once, on the up.
      case 'input:button': action = msg.payload.phase === 'down' ? null : { kind: 'button', button: msg.payload.name }; break
      case 'input:type': action = { kind: 'type', chars: [...msg.payload.text].length }; break
    }
    if (action) this.tellAction(session.id, action)
  }

  tellAction(sessionId: string, action: WatchActionKind): void {
    const watchers = this.sessions.watchersOf(sessionId)
    if (watchers.length === 0) return
    for (const w of watchers) sendTo(w, { type: 'watch:action', sessionId, at: this.now(), action })
  }

  /** The relay-originated half of what watchers hear: holder left, agent away, agent rebound. */
  tell(sessionId: string, msg: RelayOutbound): void {
    for (const w of this.sessions.watchersOf(sessionId)) sendTo(w, msg)
  }
}
