import { WebSocket } from 'ws'
import { hasCapability } from '@tapflowio/agent-core'
import type { AppLogRelay } from './AppLogRelay.js'
import type { SessionGate } from './capture/CaptureRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import type { Installs } from './Installs.js'
import type { PendingBoots } from './PendingBoots.js'
import type { SessionManager } from './SessionManager.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Inbound } from './wire.js'

type AnsweredType =
  | 'app:launch-done' | 'app:launch-error'
  | 'open-url:done' | 'open-url:error'
  | 'app:clear-state-done' | 'app:clear-state-error'
  | 'device:keyboard-set-done' | 'device:keyboard-set-error'
  | 'device:run-reset-done' | 'device:run-reset-error'
  | 'keyboard:toggled'

type OwnAnswerType = 'network:state' | 'network:error' | 'clipboard:data' | 'clipboard:write-done' | 'clipboard:error'

export interface DeviceRequestDeps {
  sessions: Pick<SessionManager, 'get'>
  captures: Pick<CaptureStore, 'recordInput' | 'recordNetwork' | 'noteAppDone'>
  watchers: Pick<Watchers, 'tellAction'>
  appLogs: Pick<AppLogRelay, 'forgetLaunch'>
  installs: Pick<Installs, 'forget'>
  pendingBoots: Pick<PendingBoots, 'remember' | 'settle'>
  dispatchTarget: SessionGate['dispatchTarget']
}

/**
 * What the holder of a device asks of it besides input, passed to its agent as it came, and the agent's answers back.
 * A request the relay has to add to before it can be sent has a class of its own: `Installs`, `Launches`.
 */
export class DeviceRequests {
  constructor(private readonly deps: DeviceRequestDeps) {}

  openUrl(ws: WebSocket, msg: Inbound<'open-url'>): void {
    // **At the door, before either branch.** A correlator is required on this request, and the
    // relay has two things it could do with one that lacks it — forward it, or answer it — so
    // putting the check inside one branch means having two policies. A first draft did exactly
    // that: it refused to *answer* without an id while still *forwarding* without one, which
    // leaves the whole guarantee resting on the receiving agent. Both in-repo agents drop it, but
    // an agent that predates this field would execute the request and reply uncorrelated, and
    // then nothing downstream can attribute the reply.
    //
    // **The check is the validator now**, and the argument for it is unchanged. It read "here rather
    // than in a validator because this is one required field on one message"; #444 built the
    // validator, and the schema for `open-url` demands the correlator before this case is reached.
    //
    // Dropping is still the only honest answer: `open-url:error` requires the correlator too, so
    // answering would mean shipping a frame that violates its own declaration — `JSON.stringify`
    // erases the absent key, every correlating consumer discards the result, and "agent offline"
    // becomes a caller waiting out its full deadline. That was the first draft's other half,
    // `requestId: msg.requestId!` — an assertion in an *outbound* frame, unlike the inbound
    // `sessionId!` the relay used to carry, which fed a read whose miss still produced a visible
    // error. Neither exists any more.
    const target = this.deps.dispatchTarget(ws, msg.sessionId)
    if (target.ok) {
      target.session.agentSocket.send(JSON.stringify(msg))
      this.deps.captures.recordInput(target.session.id, captureHolder(target.session), msg)
      // No URL: a deep link can carry a token, and watchers are the whole team.
      this.deps.watchers.tellAction(msg.sessionId, { kind: 'open-url' })
    } else {
      sendTo(ws, {
        type: 'open-url:error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: target.message,
      })
    }
  }

  clearState(ws: WebSocket, msg: Inbound<'app:clear-state'>): void {
    // Verbatim forward like `open-url`, so the correlator rides for free; the door check and the echo
    // are the same two lines.
    const target = this.deps.dispatchTarget(ws, msg.sessionId)
    if (target.ok) {
      this.deps.appLogs.forgetLaunch(target.session.id)
      target.session.agentSocket.send(JSON.stringify(msg))
      this.deps.captures.recordInput(target.session.id, captureHolder(target.session), msg)
      this.deps.watchers.tellAction(msg.sessionId, { kind: 'clear-state' })
    } else {
      sendTo(ws, {
        type: 'app:clear-state-error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: target.message,
      })
    }
  }

  setKeyboard(ws: WebSocket, msg: Inbound<'device:keyboard-set'>): void {
    // Forwarded like `app:clear-state`. Not a person's input, so neither the capture nor a watcher hears of it: a
    // replay sets it before it starts, and a watcher sees the app launch that follows.
    const target = this.deps.dispatchTarget(ws, msg.sessionId)
    if (target.ok && hasCapability(target.session.agentCapabilities, 'keyboard-set')) {
      this.deps.pendingBoots.remember(msg.sessionId, msg.requestId, target.session.agentSocket, 'device:keyboard-set-error')
      target.session.agentSocket.send(JSON.stringify(msg))
    } else {
      sendTo(ws, {
        type: 'device:keyboard-set-error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: target.ok ? 'This device\'s agent cannot set its keyboard language' : target.message,
        ...(target.ok ? { reason: 'unsupported' as const } : {}),
      })
    }
  }

  runReset(ws: WebSocket, msg: Inbound<'device:run-reset'>): void {
    // Forwarded like `device:keyboard-set` (#1139). Only the holder: it wipes device-wide state — the keychain and
    // every app's privacy grants — which `dispatchTarget`'s ownership check already limits to them. Not recorded in
    // the capture (a replay holds it paused), and shown to watchers as the app being cleared when it names one.
    const target = this.deps.dispatchTarget(ws, msg.sessionId)
    if (target.ok && hasCapability(target.session.agentCapabilities, 'run-reset')) {
      this.deps.pendingBoots.remember(msg.sessionId, msg.requestId, target.session.agentSocket, 'device:run-reset-error')
      // iOS uninstalls the apps and installs them again, and an install that fails leaves none: the record must
      // not answer the next install as already done, as a run reset's boot does not (pre-PR review of #1139).
      if (msg.payload.apps.length > 0) this.deps.installs.forget(target.session, 'The device is being reset')
      target.session.agentSocket.send(JSON.stringify(msg))
      if (msg.payload.apps.length > 0) this.deps.watchers.tellAction(msg.sessionId, { kind: 'clear-state' })
    } else {
      sendTo(ws, {
        type: 'device:run-reset-error',
        sessionId: msg.sessionId,
        requestId: msg.requestId,
        message: target.ok ? 'This device\'s agent cannot reset it the way a run does' : target.message,
        ...(target.ok ? { reason: 'unsupported' as const } : {}),
      })
    }
  }

  /**
   * Kept out of `InputRelay`: these need their own error type, and the caller is waiting on a bounded deadline, so an
   * undeliverable request fails now rather than hanging until the browser gives up.
   */
  clipboard(ws: WebSocket, msg: Inbound<'clipboard:read' | 'clipboard:write'>): void {
    // Not part of this layer's pair set — clipboard has carried a required `requestId` since it was
    // written — but it had the identical defect, and leaving it would make this layer's claim of one
    // policy at the door false the moment it landed. It answered with `requestId: msg.requestId!`,
    // which is a **write into an outbound frame**: `JSON.stringify` erases the absent key and ships a
    // `clipboard:error` whose required correlator is missing, which `useClipboardBridge` discards on
    // `if (!msg.requestId) return` — so "agent offline" became the caller waiting out its budget.
    // Removed once already in `e98abd4`, for `open-url`, and still here.
    // Ownership matters most here of all of them: a `clipboard:write` from a socket that does not hold
    // the session pastes its text into someone else's device, and a `clipboard:read` presses the copy
    // or cut chord on it — and the reply routes to the session's own browser, so the payload lands on
    // **that** tester's host OS clipboard. The agent-side mirror of this check has been here since the
    // bridge was written, with the reason beside it; the browser side had none.
    const clip = this.deps.dispatchTarget(ws, msg.sessionId)
    if (clip.ok) {
      clip.session.agentSocket.send(JSON.stringify(msg))
      this.deps.captures.recordInput(clip.session.id, captureHolder(clip.session), msg)
    } else if (ws.readyState === WebSocket.OPEN) {
      sendTo(ws, {
        type: 'clipboard:error', sessionId: msg.sessionId, requestId: msg.requestId, message: clip.message,
      })
    }
  }

  /**
   * Ownership is not decoration here: taking a device off the network is the most disruptive thing a non-holder could do
   * to someone else's session short of shutting it down, and unlike a shutdown it leaves the device *looking* fine.
   * `dispatchTarget` rather than the weaker `reachableTargetWithoutOwnership` `device:shutdown` uses — there is no
   * teardown race to accommodate.
   */
  setNetwork(ws: WebSocket, msg: Inbound<'network:set'>): void {
    const net = this.deps.dispatchTarget(ws, msg.sessionId)
    // An agent without it drops the frame, and the asker waits its whole deadline and then has to take the device as
    // possibly switched.
    if (net.ok && !hasCapability(net.session.agentCapabilities, 'network-control')) {
      sendTo(ws, {
        type: 'network:error', sessionId: msg.sessionId, requestId: msg.requestId, reason: 'unsupported',
        message: 'The agent on this device\'s Mac cannot switch the network. Update tapflow there.',
      })
    } else if (net.ok) {
      net.session.agentSocket.send(JSON.stringify(msg))
      this.deps.captures.recordInput(net.session.id, captureHolder(net.session), msg)
    } else if (ws.readyState === WebSocket.OPEN) {
      sendTo(ws, {
        type: 'network:error', sessionId: msg.sessionId, requestId: msg.requestId, message: net.message,
      })
    }
  }

  /** An agent's answer to one of these, to a launch, or to the keyboard toggle (which `InputRelay` sends): passed on as
   *  it arrived. */
  answered(msg: Inbound<AnsweredType>, raw: Readonly<Record<string, unknown>>): void {
    const session = this.deps.sessions.get(msg.sessionId)
    if (session && (msg.type === 'app:launch-done' || msg.type === 'app:clear-state-done')) {
      this.deps.captures.noteAppDone(session.id, captureHolder(session), msg.requestId)
    }
    // Answered, so a rebind has nothing left to answer for it.
    if (msg.type === 'device:keyboard-set-done' || msg.type === 'device:keyboard-set-error' || msg.type === 'device:run-reset-done' || msg.type === 'device:run-reset-error') {
      this.deps.pendingBoots.settle(msg.sessionId, msg.requestId)
    }
    if (session?.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
  }

  /**
   * An answer only the session's own agent may give, unlike those of `answered`. A clipboard payload lands on the
   * viewer's host OS clipboard, and a network answer says whether a **specific tester's** device is on the network: a
   * second agent (another Mac on the same relay) must not be able to address someone else's session with either.
   */
  answeredByOwnAgent(ws: WebSocket, msg: Inbound<OwnAnswerType>, raw: Readonly<Record<string, unknown>>): void {
    const session = this.deps.sessions.get(msg.sessionId)
    if (session?.agentSocket !== ws) return
    if (msg.type === 'network:state') {
      // Only the envelope of an agent frame is checked, so the payload is read as anything.
      const said = (raw['payload'] ?? {}) as { offline?: unknown; reason?: unknown }
      // A state the agent could not confirm places nothing: the offline it carries may be the one asked for.
      const offline = typeof said.offline === 'boolean' && said.reason !== 'state-unconfirmed' ? said.offline : undefined
      if (offline !== undefined) session.networkOffline = offline
      this.deps.captures.recordNetwork(session.id, captureHolder(session), offline, msg.requestId)
    }
    // A `network:error` records no ack: the switch may have half landed, so the step replays (`mayHaveLanded`).
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
  }
}
