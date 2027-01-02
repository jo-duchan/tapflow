import { WebSocket } from 'ws'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import type { BootAdmission } from './admission/BootAdmission.js'
import type { AppLogRelay } from './AppLogRelay.js'
import type { CaptureRelay } from './capture/CaptureRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import type { DeviceLifecycle } from './DeviceLifecycle.js'
import type { NetworkStateRequests } from './NetworkStateRequests.js'
import { isAiClientKind, type Session, type SessionManager } from './SessionManager.js'
import type { ShutdownRequesters } from './ShutdownRequesters.js'
import type { SocketLiveness } from './SocketLiveness.js'
import type { StreamRelay } from './StreamRelay.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

interface SessionSeatsDeps {
  sessions: Pick<SessionManager, 'get' | 'isWatching' | 'join' | 'clearBrowser' | 'getByBrowserSocket' | 'endWatches'>
  boots: Pick<BootAdmission, 'event' | 'loadOf'>
  lifecycle: Pick<DeviceLifecycle, 'idleShutdown'>
  captures: Pick<CaptureStore, 'noteJoin'>
  captureRelay: Pick<CaptureRelay, 'disarm' | 'holderJoined'>
  appLogs: Pick<AppLogRelay, 'sync'>
  streams: Pick<StreamRelay, 'requestIdr'>
  networkStates: Pick<NetworkStateRequests, 'request'>
  watchers: Pick<Watchers, 'tell'>
  shutdownRequesters: Pick<ShutdownRequesters, 'settle'>
  liveness: Pick<SocketLiveness, 'isAlive'>
  ownsSession: (ws: WebSocket, session: Session | undefined) => boolean
  ownerRecord: (ws: WebSocket) => { key: string; user: string; minted: boolean }
  /** What the person or client behind a socket is called, for whoever finds the device taken. */
  whoIs: (ws: WebSocket) => { label: string; name: string }
  watchUrlField: (sessionId: string) => { watchUrl?: string }
  /** What the relay keeps about a session goes in one order, for every way a session ends. */
  removeSession: (sessionId: string) => void
  forgetSessionState: (sessionId: string) => void
}

/** Who holds a session: taking it, giving it up, and being cut off from it. */
export class SessionSeats {
  constructor(private readonly deps: SessionSeatsDeps) {}

  /** The only producer of `error` — all six exits below, and nothing else in the repo sends that message.
   *
   *  That is what makes the address possible rather than aspirational: `msg.sessionId` is narrowed to a
   *  non-empty `string` by the door — the inbound schema, `isAddressed` before it — so every refusal can
   *  name the join it refuses. Before
   *  L5d they carried none, and the clients' join waiters matched `sessionId === undefined || sessionId ===
   *  mine` — with no such key the left half was always true, so any refusal resolved any pending join. */
  start(ws: WebSocket, msg: Inbound<'session:start'>): void {
    const session = this.deps.sessions.get(msg.sessionId)
    if (!session) {
      sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session not found', reason: 'session-not-found' })
      return
    }
    // **A watcher may not take the session it watches.** Inside the holder's reconnect grace the session
    // is unheld, so without this a watch page that re-sent `session:start` — a reused viewer path, a
    // reconnect — would become the holder, and the agent's own re-join would then be refused as busy.
    // `session-busy` because that is what the caller must act on: someone else's session, in use.
    if (this.deps.sessions.isWatching(ws, session.id)) {
      sendTo(ws, {
        type: 'error', sessionId: msg.sessionId, reason: 'session-busy',
        message: 'This connection is watching the session. Stop watching to join it.',
      })
      return
    }
    // Occupancy first, because it is the more specific answer and both can be true at once. A tester
    // joining a device someone else has open on a loaded Mac was being told "this Mac is overloaded,
    // pick another" — advice for a problem they cannot act on, while the actual reason went unreported.
    // It is a map read the relay has already done, so ordering it first costs nothing.
    //
    // `owner !== ownerOf(ws)` because a client re-joining a session it already holds is not contending
    // with anyone: the viewer re-sends `session:start` each time its socket reconnects, and `mcp-server`
    // and `flow-runner` keep one `clientId` per process, so their explicit re-join is the same client.
    // The same three conditions `join()` applies, and they have to agree: this one answers the caller and
    // that one performs the bind, so a disagreement is a refusal for a session the bind would have allowed.
    if (
      session.browserSocket &&
      session.owner !== null &&
      session.owner !== this.deps.ownerRecord(ws).key &&
      session.browserSocket.readyState === WebSocket.OPEN &&
      this.deps.liveness.isAlive(session.browserSocket)
    ) {
      sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session busy', reason: 'session-busy' })
      return
    }
    // Read before the resource gate, and answered before it too. The gate would otherwise read the
    // dead socket's last sample — and an overloaded Mac is a common reason to restart an agent, so
    // the tester would be told the Mac is exhausted at the exact moment it is recovering.
    //
    // A person rejoining a device this relay has up is not held to the memory half. The dashboard re-sends
    // `session:start` on every socket reconnect and the close already cleared the owner, so the tester coming
    // back reads as a newcomer — and once other devices had pushed memory over the line, a Wi-Fi blink lost
    // them the device they were using. Booting is what spends the memory, and this one is up.
    //
    // `readySent`, not `deviceStatus`: a simulator booted before the agent registered says `booted` without
    // this relay ever bringing it up (#440), so the viewer's next `device:boot` would be a full boot let in on
    // a full Mac. An AI client keeps the memory half: its boot warms the UI-tree runner, which does cost
    // memory on a device already up. The CPU half applies to every join — a join usually starts a stream, and a
    // stream's encoding is the load #107 is about.
    const agentAway = session.agentSocket.readyState !== WebSocket.OPEN
    const load = this.deps.boots.loadOf(session)
    if (load) {
      const memSpent = session.readySent && !isAiClientKind(msg.clientKind)
      if (load.cpuOver || (load.memOver && !memSpent)) {
        sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Agent resources exhausted', reason: 'agent-resources-exhausted' })
        return
      }
    }
    try {
      const joined = this.deps.sessions.join(
        msg.sessionId, ws, this.deps.ownerRecord(ws), (h) => this.deps.liveness.isAlive(h),
        // Recorded by the join itself, so it holds before the agent-away return below and across a rebind.
        { kind: msg.clientKind, ...this.deps.whoIs(ws), ...(msg.stream === false ? { stream: false } : {}) },
      )
      if (!joined.ok) {
        // Both of these are answered above, so arriving here means the state moved between that check and
        // this call. They are **values now rather than throws** (#515), and that is what fixes the defect:
        // the most common way into the old `catch` was a socket re-joining the session it already holds —
        // exempted by the `!== ws` check above, then refused by `join()`, then reported as
        // `session-not-found` for a live session the caller was holding.
        const reason = joined.failure === 'held-by-another' ? 'session-busy' : 'session-not-found'
        const message = joined.failure === 'held-by-another' ? 'Session busy' : 'Session not found'
        sendTo(ws, { type: 'error', sessionId: msg.sessionId, message, reason })
        return
      }
      this.deps.captures.noteJoin(msg.sessionId, captureHolder(session))
      this.deps.captureRelay.holderJoined(session)
      // Another person's keyboard language would type this person's keys (#1134). Owed until their boot reaches the
      // agent: sent here, an agent away for the moment would never hear it, and the next join is the same person.
      if (joined.personChanged) session.keyboardResetOwed = true
    } catch (e) {
      // Only a bug reaches here now — the two expected failures return above instead of throwing, which is
      // what stops this arm from having to guess. It still answers rather than dropping: both clients await
      // `session:joined | error` on this request, so silence costs them a full deadline.
      //
      // `session-not-found` is chosen for **the action it names**, not as a diagnosis. Its own declaration
      // says "nothing else is ever coming for it", and that half is true of any failed join — no
      // `session:joined` will follow. `session-busy` would be the wrong action: it tells a viewer the
      // session is alive and someone else has it. The prose carries what is actually known.
      logger.error(`session:start could not join ${msg.sessionId}:`, e)
      sendTo(ws, { type: 'error', sessionId: msg.sessionId, message: 'Session could not be joined', reason: 'session-not-found' })
      return
    }
    // Include the agent's capabilities so the viewer knows up front what is implemented on
    // the other end — an agent that predates a feature omits it, and the dashboard degrades
    // deliberately instead of inferring anything from a timeout.
    sendTo(ws, {
      type: 'session:joined', sessionId: msg.sessionId, capabilities: session.agentCapabilities ?? [],
      // `readySent` is the stream's own readiness (#440), and an agent that went away took its stream with it even
      // while that flag waits for the rebind to lower it.
      ...(isAiClientKind(msg.clientKind) ? { ...this.deps.watchUrlField(msg.sessionId), streaming: session.readySent && !agentAway } : {}),
    })
    // Who holds it decides whether the app is watched at all (`AppLogRelay.sync`).
    this.deps.appLogs.sync(session)
    if (agentAway) {
      // Joining into a held session. Refusing instead would be worse than it sounds: the viewer
      // sends `session:start` exactly once per reconnect and ignores a plain `error`, so a browser
      // blip inside the window would leave a tab that no later `session:rebound` can reach — it is
      // addressed to `browserSocket`, which the refusal never set. Saying what is happening keeps
      // the tab inside the contract instead.
      //
      // Everything below describes the agent that went away, so it stops here. The viewer will get
      // it all again from the boot it sends on `session:rebound`.
      sendTo(ws, { type: 'session:agent-away', sessionId: msg.sessionId })
      return
    }
    this.replay(ws, session)
  }

  /** What the session's device has already said, for a viewer that was not there to hear it. */
  private replay(ws: WebSocket, session: Session): void {
    // These three replay a session's cached state to a re-joining viewer. They carry `sessionId`
    // because both agents stamp it on every copy they send, and the relay was the only producer that
    // did not — so the shared declaration had to be `sessionId?` to stay honest about the two of us.
    // Stamping it here is what let that be tightened to required.
    if (session.chromeData) {
      sendTo(ws, { type: 'session:chrome', sessionId: session.id, payload: session.chromeData })
    }
    if (session.deviceInfo) {
      sendTo(ws, { type: 'session:deviceInfo', sessionId: session.id, payload: session.deviceInfo })
    }
    if (session.postures) {
      sendTo(ws, { type: 'device:postures', sessionId: session.id, payload: session.postures })
    }
    // Replay device:ready only if this session actually announced one (browser WS blip reconnect).
    // Not `deviceStatus`: that starts from the agent's `simctl list` snapshot, so a session for a
    // simulator that was already running would fire this before the agent had done anything —
    // telling the viewer a stream exists when none does (#440).
    if (session.readySent) {
      sendTo(ws, { type: 'device:ready', payload: { deviceId: session.deviceId } })
      // (Re)joining a live stream: ask the agent for an IDR so this viewer gets a decodable
      // keyframe immediately, instead of waiting for the next periodic one — and so it isn't
      // left blank when the encoder is static-skipping an unchanged screen. Agents that don't
      // support on-demand IDR ignore the message.
      //
      // **Through the session's throttled requester, not a bare `sendTo`.** This was unreachable for a
      // socket that already held the session — `join()` threw and the handler answered above this line —
      // and #515 made a re-join run the whole body. A client re-sending `session:start` therefore drives
      // one forced keyframe per frame it sends, and a 1080p IDR is two orders of magnitude larger than
      // the P-frames around it, so the amplification lands on the tester who is actually watching. The
      // backpressure path already throttles this exact message per session; sharing that requester is
      // what keeps the two callers from having two policies.
      // Not for a holder that takes no frames: the keyframe would go to watchers alone, and it would spend the
      // throttle window a watcher's own `watch:start` request needs.
      if (session.holderStream) this.deps.streams.requestIdr(session.id)
      // And ask what the device's network is doing (#614). `NetworkState` is agent-produced and is not
      // among the three replayed above, so without this a viewer that reconnects has no way to learn
      // whether the device is offline and its control renders in a guessed position.
      //
      // **Gated on the capability, unlike the IDR request beside it.** That one is safe to send blind
      // because an agent without it loses nothing — the next periodic keyframe arrives anyway. This one
      // has no such repair, so an agent that never answers is indistinguishable from one that failed to
      // read; a viewer arming a deadline would then render "could not read" on every re-join, for an
      // agent that already said it cannot do this at all. iOS is exactly that agent until #607's last
      // slice. In `start`, `session:joined` carries these capabilities for the stated reason that a
      // consumer must not infer support from a timeout — asking anyway would make the relay do it.
      //
      // **Inside `readySent` too, and there as an optimisation rather than a correctness condition.**
      // `readySent` is the *stream's* readiness: `clearStreamSocket` lowers it while `deviceStatus`
      // stays `'booted'`, so a booted, genuinely offline device with a dead stream socket is not asked
      // about here — and the agent would have answered, since it still holds that serial. What makes
      // skipping safe is not the agent's silence but the viewer's: with `readySent` false the
      // `device:ready` above is not replayed either, so nothing is rendering a live device to be wrong
      // about. `deviceStatus` is not the fix — the comment on `device:ready` says why (#440).
      if (hasCapability(session.agentCapabilities, 'network-control')) this.deps.networkStates.request(session.id)
    }
  }


  // `end` and `leave` are gated, and not answered.
  //
  // Both destroy state a viewer depends on, and until L5c both acted on the strength of the session
  // existing. `session:leave` is the sharper of the two: it nulls `browserSocket`, so an unguarded one
  // strips ownership out from under a mounted viewer — and then that tester's own input is refused,
  // which is why `not-session-owner` needed real copy in the dashboard rather than the `null` a first
  // draft gave it.
  //
  // No address check here at all any more: the schema declares `sessionId` with `.min(1)`, so an absent
  // id, an empty one and a non-string are all refused before this is reached. It used to be a bare
  // `msg.sessionId &&` rather than the `isAddressed` predicate, because a falsy check already covered
  // both halves and the predicate would have added only its log.
  //
  // **Dropped rather than refused, and that is the contract**: neither has a reply, so there is no
  // waiter to tell. The same asymmetry as the input frames nothing acks. Inventing a
  // `session:leave-error` would grow the wire for a message no consumer reads — and `session:end` has
  // no in-repo sender at all, so it would be a reply to nobody.
  end(ws: WebSocket, msg: Inbound<'session:end'>): void {
    const ended = this.deps.sessions.get(msg.sessionId)
    if (this.deps.ownsSession(ws, ended)) {
      // Silently: the holder ended it, and the shutdown may still complete on the device — saying it
      // failed would be a guess. The caller keeps its own deadline, as it did before #567.
      if (ended) this.deps.shutdownRequesters.settle(ended, null)
      this.deps.removeSession(msg.sessionId)
    }
  }

  leave(ws: WebSocket, msg: Inbound<'session:leave'>): void {
    const leaving = this.deps.sessions.get(msg.sessionId)
    if (this.deps.ownsSession(ws, leaving)) {
      // An automation client that stopped a person's idle countdown by joining starts it again by leaving;
      // otherwise a leave keeps the device up, as it always has (a CI job reuses the device it left).
      const resume = leaving?.idleResumeOnLeave === true
      if (leaving) this.deps.captureRelay.disarm(leaving)
      // Cleared after, not before: `clearBrowser` reads it to record whose countdown this is.
      this.deps.sessions.clearBrowser(msg.sessionId, resume ? () => this.deps.lifecycle.idleShutdown(msg.sessionId) : undefined)
      if (leaving) leaving.idleResumeOnLeave = false
      this.deps.forgetSessionState(msg.sessionId)
      this.deps.boots.event({ kind: 'browser-closed', sessionId: msg.sessionId })
      // **A leave is the end, not a blip.** The holder said it is done — a flow run finishing, an MCP
      // `disconnect_device` — so the watch ends. `watch:holder-left` is for a socket that dropped, which
      // may come back; sent here it left a watcher of every finished CI run waiting forever.
      this.deps.sessions.endWatches(msg.sessionId, 'session-ended')
    }
  }

  // Browser socket disconnected → release **every** session it held, each with its own idle timer.
  //
  // `getByBrowserSocket` used to answer with one session because the index held one, and a socket
  // holding several is not exotic: `mcp-server` runs one socket for the whole process and joins a
  // session per device. So closing it released the last join and left the rest bound to a dead
  // socket — `busy: true` forever, no timer, and their devices booted with nobody watching (#507).
  disconnected(ws: WebSocket): void {
    for (const held of this.deps.sessions.getByBrowserSocket(ws)) {
      this.deps.captureRelay.disarm(held)
      this.deps.sessions.clearBrowser(held.id, () => this.deps.lifecycle.idleShutdown(held.id))
      // Spent, as on a leave: the countdown just started is the one it would have handed back.
      held.idleResumeOnLeave = false
      this.deps.watchers.tell(held.id, { type: 'watch:holder-left', sessionId: held.id })
      this.deps.boots.event({ kind: 'browser-closed', sessionId: held.id })
    }
  }
}
