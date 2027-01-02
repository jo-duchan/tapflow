import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import {
  createKeyframeAwareSender,
  createRateLimitedDropWarn,
  sendAudioYieldingToVideo,
  hasEnvelope,
  patchRelayedAt,
  readEnvelopeFlags,
  CODEC_JPEG,
  CODEC_AUDIO,
} from '@tapflowio/agent-core/utils'
import type { KeyframeAwareSender } from '@tapflowio/agent-core/utils'
import type { SessionManager } from './SessionManager.js'
import { sendTo } from './wire.js'

const logger = createLogger('relay')

// Min gap between IDR requests per session — one IDR resyncs the stream, so avoid
// spamming the agent in the frames between request and the IDR arriving.
/** Exported for the re-join test, which pins both edges of this window rather than hardcoding 500 —
 *  a test carrying its own copy of the number passes when the constant moves, which is the drift the
 *  wire-contract work keeps finding. Not re-exported from the package index. */
export const IDR_REQUEST_THROTTLE_MS = 500

/** Takes the frames an agent streams to the session's holder and its watchers, and asks the agent for a keyframe. */
export class StreamRelay {
  private dropHandlers = new Map<string, () => void>()
  // Per-session throttled drop-warn for audio (kept separate so audio drops don't mask video drops in logs).
  private audioDropHandlers = new Map<string, () => void>()
  // Per-session keyframe-aware sender: drops to the next keyframe under backpressure (no H.264 P-frame tearing).
  private droppers = new Map<string, KeyframeAwareSender>()
  // Per-session throttled "request an IDR from the agent" callbacks (drop recovery).
  private idrRequesters = new Map<string, () => void>()
  /**
   * **One keyframe-aware sender per watcher, never the session's.** The sender's `dropping` state lives in
   * its closure, so sharing the holder's would let a slow watcher put the holder into drop-to-keyframe
   * too — every P-frame to the holder discarded until the next IDR because someone else's link is slow.
   * Keyed by socket, then session, because one socket can watch several sessions.
   */
  private watcherDroppers = new Map<WebSocket, Map<string, KeyframeAwareSender>>()

  constructor(
    private readonly sessions: Pick<SessionManager, 'get' | 'getByStreamSocket' | 'watchersOf'>,
    private readonly backpressureBytes: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A frame from `ws`, when it is a session's stream socket. */
  forward(ws: WebSocket, frameBuf: Buffer): void {
    // Binary frames arrive on the dedicated stream WS, route to the session's browser and watchers.
    const session = this.sessions.getByStreamSocket(ws)
    if (!session) return
    // **Not gated on the holder.** Watchers keep receiving frames while the holder is away inside its
    // reconnect grace, which is when `browserSocket` is null.
    const watchers = this.sessions.watchersOf(session.id)
    // A holder that said it does not read the stream (`stream: false`) is sent nothing: the MCP server and a
    // runner that is not recording discard every frame, and an iOS session is ~34 Mbit/s of JPEG to do it with.
    const holder = session.holderStream ? session.browserSocket : null
    if (!holder && watchers.length === 0) return
    // Audio rides the same socket (codec-tagged). Route it through a sender that YIELDS to
    // video — it drops audio unless the socket is near-empty, so audio never inflates
    // bufferedAmount enough to trip the video backpressure path. Must branch before the
    // video dropper, which would (wrongly) treat audio as a droppable P-frame.
    //
    // **The holder's alone.** A watch page has no audio control, and audio a teammate did not ask
    // to hear should not start playing in their tab.
    if (hasEnvelope(frameBuf) && readEnvelopeFlags(frameBuf).codec === CODEC_AUDIO) {
      if (!holder) return
      patchRelayedAt(frameBuf, this.now())
      let onAudioDrop = this.audioDropHandlers.get(session.id)
      if (!onAudioDrop) {
        onAudioDrop = createRateLimitedDropWarn(logger, `${session.id} audio`)
        this.audioDropHandlers.set(session.id, onAudioDrop)
      }
      sendAudioYieldingToVideo(holder, frameBuf, onAudioDrop)
      return
    }
    let onDrop = this.dropHandlers.get(session.id)
    if (!onDrop) {
      onDrop = createRateLimitedDropWarn(logger, session.id)
      this.dropHandlers.set(session.id, onDrop)
    }
    const requestIdr = this.idrRequester(session.id)
    // JPEG and H.264 IDRs are resync points; only P-frames must wait for a keyframe after a drop.
    // Patched once: every recipient is sent the same buffer, so it carries one relay timestamp.
    let isKeyframe = true
    if (hasEnvelope(frameBuf)) {
      patchRelayedAt(frameBuf, this.now())
      const flags = readEnvelopeFlags(frameBuf)
      isKeyframe = flags.codec === CODEC_JPEG || flags.keyframe
    }
    if (holder) {
      let dropper = this.droppers.get(session.id)
      if (!dropper) {
        dropper = createKeyframeAwareSender()
        this.droppers.set(session.id, dropper)
      }
      dropper.send(holder, frameBuf, this.backpressureBytes, isKeyframe, onDrop, requestIdr)
    }
    // **No IDR request on a watcher's drop**, and its own drop warning. An IDR changes the encoder's
    // output for everyone, so a watcher on a slow link asking for one on every drain would cost the
    // holder up to two forced keyframes a second — the slow-watcher-hurts-holder case the separate
    // sender exists to prevent, by another route. A watcher resyncs on the next periodic keyframe.
    if (watchers.length > 0) {
      let onWatcherDrop = this.dropHandlers.get(`${session.id} watchers`)
      if (!onWatcherDrop) {
        onWatcherDrop = createRateLimitedDropWarn(logger, `${session.id} watchers`)
        this.dropHandlers.set(`${session.id} watchers`, onWatcherDrop)
      }
      for (const w of watchers) {
        this.watcherDropper(w, session.id).send(w, frameBuf, this.backpressureBytes, isKeyframe, onWatcherDrop)
      }
    }
  }

  /** Ask the session's agent for a keyframe, at most once in each `IDR_REQUEST_THROTTLE_MS`. */
  requestIdr(sessionId: string): void {
    this.idrRequester(sessionId)()
  }

  /**
   * Drop every record kept for this session, whichever way it ended. They were once deleted only in `session:end` and
   * `session:leave`, and after any other ending stayed for the life of the process.
   */
  forget(sessionId: string): void {
    this.dropHandlers.delete(sessionId)
    this.dropHandlers.delete(`${sessionId} watchers`)
    this.audioDropHandlers.delete(sessionId)
    this.droppers.delete(sessionId)
    this.idrRequesters.delete(sessionId)
  }

  forgetWatcher(ws: WebSocket, sessionId: string): void {
    const bySession = this.watcherDroppers.get(ws)
    bySession?.delete(sessionId)
    if (bySession?.size === 0) this.watcherDroppers.delete(ws)
  }

  forgetWatcherSocket(ws: WebSocket): void {
    this.watcherDroppers.delete(ws)
  }

  /**
   * Throttled callback asking the session's agent for an on-demand IDR (fast drop recovery); ignored by
   * agents that don't support it.
   *
   * **One per session, and the construction is folded in here on purpose.** The throttle is `lastAt` in
   * the closure, so a second requester for the same session is a second budget — which is what the
   * `idrRequesters` map exists to prevent, and it prevented it only as long as every caller remembered
   * to look the session up first. There are two callers now (the drop path and `requestIdr`, for a
   * re-join or a new watcher), and a separate `makeIdrRequester` was a factory either of them could reach
   * past the map. Measured: calling it directly from one caller left every test green.
   */
  private idrRequester(sessionId: string): () => void {
    const existing = this.idrRequesters.get(sessionId)
    if (existing) return existing
    let lastAt = 0
    const requester = () => {
      const now = this.now()
      if (now - lastAt < IDR_REQUEST_THROTTLE_MS) return
      lastAt = now
      const session = this.sessions.get(sessionId)
      if (session?.agentSocket.readyState === WebSocket.OPEN) {
        sendTo(session.agentSocket, { type: 'stream:request-idr', sessionId })
      }
    }
    this.idrRequesters.set(sessionId, requester)
    return requester
  }

  /** The keyframe-aware sender for one watcher of one session — see `watcherDroppers`. */
  private watcherDropper(ws: WebSocket, sessionId: string): KeyframeAwareSender {
    let bySession = this.watcherDroppers.get(ws)
    if (!bySession) { bySession = new Map(); this.watcherDroppers.set(ws, bySession) }
    let dropper = bySession.get(sessionId)
    if (!dropper) { dropper = createKeyframeAwareSender(); bySession.set(sessionId, dropper) }
    return dropper
  }
}
