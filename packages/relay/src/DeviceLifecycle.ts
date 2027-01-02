import { WebSocket } from 'ws'
import { readyFacts } from '@tapflowio/protocol/validate'
import type { BootAdmission } from './admission/BootAdmission.js'
import { hostKeyOf } from './admission/hostKey.js'
import { forgetLastBoot, settleLastBoot, undoLastBoot } from './admission/lastBoot.js'
import type { AppLogRelay } from './AppLogRelay.js'
import type { CaptureRelay } from './capture/CaptureRelay.js'
import type { CaptureStore } from './capture/CaptureStore.js'
import type { Installs } from './Installs.js'
import type { PendingBoots } from './PendingBoots.js'
import { DEVICE_NOT_SESSIONS, ownershipRefusal } from './refusals.js'
import type { Session, SessionManager } from './SessionManager.js'
import type { ShutdownRequesters } from './ShutdownRequesters.js'
import type { Watchers } from './Watchers.js'
import { sendTo, type Inbound } from './wire.js'

interface DeviceLifecycleDeps {
  sessions: Pick<SessionManager,
    | 'get' | 'isWatching' | 'clearDeviceCache' | 'setDeviceServiceTier' | 'setReadySent' | 'updateDeviceStatus'
    | 'noteShutdown' | 'noteShutdownSent' | 'settleShutdown' | 'undoShutdown'>
  boots: Pick<BootAdmission, 'event'>
  pendingBoots: Pick<PendingBoots, 'settle'>
  installs: Pick<Installs, 'forget' | 'coldReady'>
  captures: Pick<CaptureStore, 'seal'>
  captureRelay: Pick<CaptureRelay, 'bootReady'>
  appLogs: Pick<AppLogRelay, 'sync' | 'forgetLaunch'>
  watchers: Pick<Watchers, 'forward'>
  shutdownRequesters: Pick<ShutdownRequesters, 'remember' | 'answer'>
  /** What `RelayServer` decides about who may shut a device down, and who is asking. */
  mayShutDown: (ws: WebSocket, session: Session) => boolean
  reachableTargetWithoutOwnership: (sessionId: string) => { ok: true; session: Session } | { ok: false; message: string }
  whoIs: (ws: WebSocket) => { user: string; label: string; name: string }
}

/**
 * A device coming up and going down: what its agent says of it, and shutting it down, on a client's request or when
 * nobody came back to it. Asking for a boot is `BootAdmission`.
 */
export class DeviceLifecycle {
  constructor(private readonly deps: DeviceLifecycleDeps, private readonly now: () => number = () => Date.now()) {}

  booting(msg: Inbound<'device:booting'>, raw: Readonly<Record<string, unknown>>): void {
    // clear cached device data so reconnecting browser doesn't get stale chrome
    const session = this.deps.sessions.get(msg.sessionId)
    if (!session) return
    this.deps.sessions.clearDeviceCache(session.id)
    this.deps.sessions.setDeviceServiceTier(session.id, undefined)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.deps.watchers.forward(session.id, raw)
  }

  bootFailed(msg: Inbound<'device:boot-error'>, raw: Readonly<Record<string, unknown>>): void {
    // A correlated reply answers a tracked boot, whatever else it does — so the entry goes
    // even when nobody is left to forward to. An id-less frame answers no request, so it
    // clears nothing.
    this.deps.pendingBoots.settle(msg.sessionId, msg.requestId)
    this.deps.boots.event({ kind: 'boot-error', sessionId: msg.sessionId, requestId: msg.requestId })
    const session = this.deps.sessions.get(msg.sessionId)
    if (session) undoLastBoot(session, msg.requestId)
    // An uncorrelated one is a stream that died mid-session and could not be restarted (Android, #426): the stream
    // is gone, and left raised this would keep the relay from taking a listed status for the device (#1410). A
    // correlated one is left alone: it may answer a boot that a newer, ready one replaced.
    if (session && msg.requestId === undefined) this.deps.sessions.setReadySent(session.id, false)
    if (session?.browserSocket?.readyState === WebSocket.OPEN) {
      // `reason` is the relay's word that the Mac is busy, and clients wait out any frame carrying one. An agent's
      // boot failure is a failure, so a `reason` an agent put on it does not reach them.
      const { reason: _agentReason, ...fromAgent } = raw
      session.browserSocket.send(JSON.stringify(fromAgent))
    }
  }

  ready(msg: Inbound<'device:ready'>, raw: Readonly<Record<string, unknown>>): void {
    // The one inbound member whose `sessionId` is declared optional, and it is a reasoned deferral
    // rather than an oversight — see `DeviceReady`. So this is a real guard, not a dropped `!`:
    // an agent that omits it resolves no session here, exactly as before.
    if (msg.sessionId === undefined) return
    // Correlated only: a replay or an old agent's id-less ready answers no tracked boot.
    this.deps.pendingBoots.settle(msg.sessionId, msg.requestId)
    const session = this.deps.sessions.get(msg.sessionId)
    if (!session) return
    const facts = readyFacts(raw)
    // Anything other than a warm ready: the device came up from off, possibly after something outside tapflow shut
    // it down (Simulator.app, DeviceHub, a crash), and iOS's zombie recovery erases on the way. An agent that does
    // not say is counted as cold, which costs a reinstall and nothing worse. Handled before the ready is forwarded,
    // so the install the viewer sends in answer to it already meets no record.
    // `pendingInstall` is left: every client installs after a ready, so none is in flight across a cold boot, and one
    // that were would settle itself with its own done or error.
    if (facts.cold !== false) this.deps.installs.coldReady(session)
    // The steps were taken on a device that has since been off; replaying them would start somewhere else.
    if (facts.cold !== false) this.deps.captures.seal(session.id)
    if (facts.serviceTier !== undefined) this.deps.sessions.setDeviceServiceTier(session.id, facts.serviceTier)
    settleLastBoot(session, msg.requestId, facts.cold, this.now())
    this.deps.boots.event({ kind: 'ready', hostKey: hostKeyOf(session), sessionId: session.id, cold: facts.cold })
    this.deps.sessions.updateDeviceStatus(session.id, 'booted')
    this.deps.sessions.setReadySent(session.id, true)
    // Again on every ready: an agent that restarted has lost the watch, and one that did not changes nothing.
    this.deps.appLogs.sync(session, { resend: true })
    this.deps.captureRelay.bootReady(session, msg.requestId)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.deps.watchers.forward(session.id, raw)
  }

  shutdownDone(msg: Inbound<'device:shutdown-done'>, raw: Readonly<Record<string, unknown>>): void {
    this.deps.boots.event({ kind: 'shutdown-done', sessionId: msg.sessionId })
    const session = this.deps.sessions.get(msg.sessionId)
    if (!session) return
    this.deps.sessions.updateDeviceStatus(session.id, 'shutdown')
    this.deps.sessions.setReadySent(session.id, false)
    this.deps.sessions.setDeviceServiceTier(session.id, undefined)
    this.deps.installs.forget(session, 'The device shut down')
    this.deps.sessions.settleShutdown(session.id)
    forgetLastBoot(session)
    session.evictingAt = undefined
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.deps.shutdownRequesters.answer(session, msg.requestId, raw)
  }

  shutdownFailed(msg: Inbound<'device:shutdown-error'>, raw: Readonly<Record<string, unknown>>): void {
    // The agent's half of the pair (#455). Device status is left alone: the shutdown was attempted
    // and not confirmed, so the device may well still be running.
    const session = this.deps.sessions.get(msg.sessionId)
    if (!session) return
    // An eviction the agent could not carry out: the device may still be up, so it is up again as far as the cap
    // and the next boot's classification are concerned.
    if (session.evictingAt !== undefined) {
      session.evictingAt = undefined
      this.deps.sessions.updateDeviceStatus(session.id, 'booted')
    }
    this.deps.sessions.undoShutdown(session.id)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.deps.shutdownRequesters.answer(session, msg.requestId, raw)
  }

  /** A client asks for the device to be shut down. */
  requestShutdown(ws: WebSocket, msg: Inbound<'device:shutdown'>): void {
    // Deliberately **un**correlated: the relay sends this itself from the idle timer, with no browser and
    // no id behind it, so a correlator cannot be required and an absent one is not an error.
    //
    // Addressing used to have no gate either, on the grounds that an unaddressed shutdown resolves no
    // session and is dropped by the miss, so a gate would buy only its log. That reasoning is now moot
    // rather than wrong: the schema declares `sessionId` required, so the parser refuses the frame and
    // the log it would have bought is the one `InboundRejections` writes.
    //
    // **`reachableTargetWithoutOwnership`, not `dispatchTarget`** — that clause is #527, and its blocker is in
    // the dashboard, not here. What this fixes is the other half: until #542 this command resolved its
    // session inline and dropped the frame when it could not, making it the only browser-originated
    // command the relay never answers. `mcp-server`'s `shutdownDevice` waits 30s on `device:shutdown-done`
    // and then reports `Request timed out` with no cause, which is the silence, not a diagnosis.
    const session = this.deps.sessions.get(msg.sessionId)
    // A watcher's gate comes first: `mayShutDown` passes anyone while the session is unheld, and the
    // holder's reconnect grace is exactly that — so a watch page closing at that moment would power
    // off the device an agent is in the middle of testing.
    if (session && this.deps.sessions.isWatching(ws, session.id)) {
      sendTo(ws, {
        type: 'device:shutdown-error',
        sessionId: msg.sessionId,
        ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
        message: 'This connection is watching the session and cannot shut its device down.',
      })
      return
    }
    if (session && !this.deps.mayShutDown(ws, session)) {
      sendTo(ws, {
        type: 'device:shutdown-error',
        sessionId: msg.sessionId,
        ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
        message: ownershipRefusal(session),
      })
      return
    }
    const target = this.deps.reachableTargetWithoutOwnership(msg.sessionId)
    if (!target.ok) {
      // Echoed, and the relay is the producer — the same obligation `device:boot-error` carries and for
      // the same reason: an MCP caller that receives a diagnosis uncorrelated reads it as unsolicited
      // and waits out the deadline anyway, so the answer arrives and is discarded. `requestId` is
      // optional on both sides here, so an absent one stays absent rather than being invented.
      sendTo(ws, {
        type: 'device:shutdown-error',
        sessionId: msg.sessionId,
        ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
        message: target.message,
      })
      return
    }
    // **The device is the session's, never the frame's.** The gates above judge `sessionId` alone, and the agent
    // acts on `payload.deviceId`: a caller allowed to shut down its own session could otherwise name another
    // device on the same agent, held by someone else, and power it off.
    if (msg.payload.deviceId !== target.session.deviceId) {
      sendTo(ws, {
        type: 'device:shutdown-error',
        sessionId: msg.sessionId,
        ...(msg.requestId === undefined ? {} : { requestId: msg.requestId }),
        message: DEVICE_NOT_SESSIONS,
      })
      return
    }
    this.deps.shutdownRequesters.remember(ws, target.session.id, msg.requestId)
    // Here and not at the top: a refused shutdown ends nobody's wait (#1087).
    this.deps.sessions.noteShutdown(target.session.id, this.deps.whoIs(ws))
    // The dashboard shuts the device down on Back and when it unmounts, and that cancels the countdown the wait would
    // have ended on — so the capture ends here, not only when the countdown runs out.
    this.deps.captures.seal(target.session.id)
    this.deps.appLogs.forgetLaunch(target.session.id)
    target.session.agentSocket.send(JSON.stringify(msg))
  }

  /** Shut the device down because nobody is watching it any more. The idle timer's payload, hoisted out
   *  of the close handler so the release loop there reads as one line per session. */
  idleShutdown(sessionId: string): void {
    // The person did not come back in time: before the early return, since a capture outlives an agent that is away.
    this.deps.captures.seal(sessionId)
    const session = this.deps.sessions.get(sessionId)
    if (session?.agentSocket.readyState !== WebSocket.OPEN) return
    this.deps.sessions.noteShutdownSent(session.id)
    sendTo(session.agentSocket, {
      type: 'device:shutdown',
      sessionId: session.id,
      payload: { deviceId: session.deviceId },
    })
  }
}
