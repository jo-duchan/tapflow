import { WebSocket } from 'ws'
import type { AudioFrame } from '@tapflowio/agent-core'
import { createLogger } from '@tapflowio/agent-core'
import { CODEC_AUDIO, createRateLimitedDropWarn, sendAudioYieldingToVideo, writeEnvelopeHeader } from '@tapflowio/agent-core/utils'
import { ensureHelperApp, isAudioSupported, launchAudioHelper } from '@tapflowio/audiotap-helper'
import { AudioCaptureStreamer, applyGain, readSimVolume } from './AudioCaptureStreamer.js'
import type { SessionBoots } from './SessionBoots.js'
import { enumerateSimPids } from './SimProcessTree.js'

const logger = createLogger('ios-agent')

/** How often to re-enumerate the simulator's process tree for new audio-producing processes (launched apps, WebKit
 *  WebContent). Short enough that a tab's audio starts promptly, long enough to keep `ps` overhead negligible. */
const AUDIO_POLL_MS = 1500

/** Audio output is ON by default (macOS 14.2+); opt out with TAPFLOW_AUDIO=off. The tap is .muted, so the sim's audio goes
 *  only to the browser and the host (agent Mac) stays silent. The grant is primed at `tapflow agent start`; see
 *  contributing/simulator-audio.md. */
const audioEnabled = (): boolean => process.env.TAPFLOW_AUDIO !== 'off' && isAudioSupported()

/** One capture, from the loopback server listening until `stop`. */
interface Capture {
  /** The loopback server the audiotap-helper streams PCM to. */
  readonly streamer: AudioCaptureStreamer
  /** That server's port, which the helper is launched with. */
  readonly port: number
  /** The last pid set the helper was given, so the tap is rebuilt only when a NEW process appears. */
  pids: Set<number> | null
  /** Gain (0–1) from the sim's `sim_volume`. The tap captures pre-volume audio, so it is multiplied back in. */
  volume: number
  poll: ReturnType<typeof setInterval> | null
}

/**
 * The simulator's sound, sent on the session's stream socket. Simulator apps are host processes, so a process tap on
 * their PIDs captures their audio with no device routing, no injection, and no host-output hijack. The capture runs in a
 * separate signed .app (audiotap-helper) launched via LaunchServices so it holds its own audio-recording TCC grant; it
 * streams PCM back over loopback TCP. See `AudioCaptureStreamer`.
 *
 * **One per session state, made and dropped with it.** Best-effort: a failure here fails neither the video nor the boot.
 */
export class SessionAudio {
  private capture: Capture | null = null

  constructor(private readonly udid: string, private readonly boots: Pick<SessionBoots, 'staleAfterRestart'>) {}

  /**
   * Stands up the loopback server, pumps its frames to the relay, and starts the whole-sim tap: launches the helper for
   * the simulator's process tree, at once or at the first poll that finds one, then polls for new processes (apps, WebKit
   * WebContent) and pushes deltas over the same socket. Does nothing where audio is off. The caller stops the last capture first.
   */
  start(streamWs: WebSocket): void {
    if (!audioEnabled()) return
    const isStale = this.boots.staleAfterRestart()
    const streamer = new AudioCaptureStreamer()
    streamer.listen()
      .then(async (port) => {
        // A reboot/shutdown/disconnect may have superseded this boot while listen() was binding —
        // discard so we don't leave an orphan helper/poll/server behind the current lifecycle.
        if (isStale() || streamWs.readyState !== WebSocket.OPEN) { streamer.stop(); return }
        const capture: Capture = { streamer, port, pids: null, volume: 1, poll: null }
        this.capture = capture
        // Read before launching, so the first frames carry the sim's volume rather than full.
        const [pids, volume] = await Promise.all([enumerateSimPids(this.udid), readSimVolume(this.udid)])
        // A stop or reboot while reading retired this capture: `stop` already stopped `streamer`,
        // and launching the helper now would tap a device nobody is streaming.
        if (this.capture !== capture) return
        // Only the control socket's close tears audio down; a stream socket that closed while reading would
        // leave a helper and a poll running for nothing until the next reboot.
        if (streamWs.readyState !== WebSocket.OPEN) { this.stop(); return }
        capture.volume = volume
        void this.pump(streamWs, streamer.frames(), capture)
        this.launchTap(capture, pids)
        // Started after the launch, so the first poll never races the launch's own pid set. One poll at a
        // time: `ps` is bounded by its timeout, and a slow one is not stacked by the next tick.
        let polling = false
        // periodic: ios-audio-poll
        capture.poll = setInterval(() => {
          if (polling) return
          polling = true
          void this.refresh(streamWs, capture).finally(() => { polling = false })
        }, AUDIO_POLL_MS)
      })
      .catch((e) => logger.warn(`audio capture server failed to start: ${e instanceof Error ? e.message : String(e)}`))
  }

  /** Closing the stream socket does not end a capture: its poll would keep starting `ps`. A server still opening is not
   *  held here yet, so the caller also retires the boot or closes the stream socket, and `start` lets that server go. */
  stop(): void {
    if (this.capture?.poll) clearInterval(this.capture.poll)
    this.capture?.streamer.stop() // closes the loopback server → the helper sees EOF and exits
    this.capture = null
  }

  // Launch the tap helper for the simulator's whole process tree. Swallows errors — audio must never
  // break the launch/video path (e.g. helper build fails, or the user hasn't granted the audio
  // permission). The helper holds the socket open; refresh() pushes later updates to it.
  private launchTap(capture: Capture, pids: number[]): void {
    if (!pids.length) { logger.warn('no simulator processes to tap (audio idle until first poll)'); return }
    capture.pids = new Set(pids)
    try {
      launchAudioHelper(ensureHelperApp(), capture.port, pids)
    } catch (e) {
      logger.warn(`audiotap-helper launch failed (audio disabled): ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Re-enumerate the sim's process tree. The first processes found launch the helper, when the read at boot found
  // none. After that, only when a NEW process appeared (a launched app or a freshly spawned WebKit WebContent), push
  // the updated set so the helper rebuilds its tap. Dead pids need no rebuild — they resolve to no audio object, so
  // the helper just stops mixing them; we still refresh the baseline so a later reappearance is detected. Rebuilding
  // only on additions keeps short-lived daemon churn from causing constant tap teardown (audio glitches). Also tracks
  // live sim-volume changes. Both reads are asynchronous, so the capture may have been retired by the time they land.
  private async refresh(streamWs: WebSocket, capture: Capture): Promise<void> {
    const [pids, volume] = await Promise.all([enumerateSimPids(this.udid), readSimVolume(this.udid)])
    if (this.capture !== capture) return
    capture.volume = volume
    if (!pids.length) return
    const prev = capture.pids
    if (!prev) {
      // No read has found a process until now (`ps` failed or timed out, or the tree was not up yet), so there is no
      // helper to tell. Launching blocks the loop, as it does at boot, and is tried once per capture.
      if (streamWs.readyState !== WebSocket.OPEN) { this.stop(); return }
      this.launchTap(capture, pids)
      return
    }
    const hasNew = pids.some((p) => !prev.has(p))
    capture.pids = new Set(pids)
    if (hasNew) capture.streamer.updatePids(pids)
  }

  // Forward captured PCM to the relay on the shared stream socket via the yielding sender (audio must
  // never inflate the socket buffer enough to trip video's backpressure). Mirrors android-agent.
  private async pump(streamWs: WebSocket, frames: ReadableStream<AudioFrame>, capture: Capture): Promise<void> {
    const warnDrop = createRateLimitedDropWarn(logger, 'ios audio')
    const reader = frames.getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done || streamWs.readyState !== WebSocket.OPEN) break
        if (capture.volume < 0.999) applyGain(value.payload, capture.volume) // reflect sim volume (tap is pre-volume)
        const frame = writeEnvelopeHeader(value.payload, Date.now(), { codec: CODEC_AUDIO })
        sendAudioYieldingToVideo(streamWs, frame, warnDrop)
      }
    } catch {
      // stream cancelled or ws closed — expected on teardown/restart
    }
  }
}
