import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import { CODEC_AUDIO, createRateLimitedDropWarn, sendAudioYieldingToVideo, writeEnvelopeHeader } from '@tapflowio/agent-core/utils'
import { isAudioSupported } from '@tapflowio/audiotap-helper'
import type { AudioStream, EmulatorGrpcClient } from './emulator/EmulatorGrpcClient.js'
import { findEmulatorPid } from './EmulatorLauncher.js'
import type { HostMute } from './HostMute.js'
import type { SessionBoots } from './SessionBoots.js'

const logger = createLogger('android-agent')

/** Audio output is ON by default; opt out with TAPFLOW_AUDIO=off. Gates both the emulator's launch (`-no-audio`) and its
 *  gRPC audio stream: both must read the same flag so the audio backend matches the stream. */
export const audioEnabled = (): boolean => process.env.TAPFLOW_AUDIO !== 'off'

/** The session whose sound this is. */
export interface AudioSession {
  deviceId: string
  boots: Pick<SessionBoots, 'staleAfterRestart'>
}

/**
 * An emulator's sound, sent on the session's stream socket, and kept off the agent Mac's speakers meanwhile. See
 * contributing/simulator-audio.md.
 *
 * **One per session state, made and dropped with it.** The two end apart: a stream that restarts cancels its audio and
 * leaves the Mac muted for the next one, and only a teardown unmutes. Best-effort: a failure here fails neither the video
 * nor the boot.
 */
export class SessionAudio {
  private stream: AudioStream | null = null
  /** The qemu pid this session silenced on the Mac, or null while it mutes nothing. */
  private mutedPid: number | null = null

  constructor(
    private readonly session: AudioSession,
    private readonly hostMute: Pick<HostMute, 'launch' | 'pendingStop' | 'stop'>,
  ) {}

  /** On the SAME gRPC client + stream socket as video. Best-effort: if it ends or errors it does NOT trigger a video
   *  restart — video owns the session lifecycle. Does nothing where audio is off. */
  start(client: Pick<EmulatorGrpcClient, 'streamAudio'>, streamWs: WebSocket): void {
    if (!audioEnabled()) return
    const audio = client.streamAudio()
    this.stream = audio
    void this.pump(streamWs, audio)
    void this.muteHost() // #341: silence the emulator's host (agent Mac) output — iOS parity
  }

  /** Ends the sound sent to the viewer, and leaves the Mac as it is. */
  cancel(): void {
    this.stream?.cancel()
    this.stream = null
  }

  // #341: the emulator also plays to the agent Mac's speakers (its `-audio` backend has no
  // host-output-only mute). On macOS 14.2+ we hold a mute-only Core Audio process tap on the
  // emulator's qemu pid so its host output is silenced while gRPC keeps capturing for the browser —
  // matching iOS's muteBehavior=.muted. Below 14.2 / non-macOS: no-op (fall back to the Mac's volume).
  private async muteHost(): Promise<void> {
    if (!isAudioSupported()) return
    if (this.mutedPid != null) return // already muting this session (e.g. a stream restart)
    const avdName = this.session.deviceId.replace(/^avd:/, '')
    const qemuPid = findEmulatorPid(avdName)
    if (!qemuPid) { logger.debug(`host-mute: no qemu pid for ${avdName}`); return }
    const isStale = this.session.boots.staleAfterRestart()
    await this.hostMute.pendingStop(qemuPid)
    // A shutdown, relay loss or newer boot can come while this waits; its cleanup found nothing to stop,
    // so muting now would leave the Mac silent for a device nobody holds.
    if (isStale() || this.mutedPid != null) return
    try {
      this.hostMute.launch(qemuPid)
      this.mutedPid = qemuPid
      logger.info(`host-mute: silencing emulator host output on the agent Mac (qemu ${qemuPid})`)
    } catch (e) {
      logger.warn(`host-mute: failed to launch mute tap: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** On teardown, so the emulator is audible again if the operator uses it directly. The mute helper also self-exits when
   *  qemu dies, so this only matters when the emulator outlives us. */
  unmuteHost(): void {
    const pid = this.mutedPid
    if (pid == null) return
    this.mutedPid = null
    this.hostMute.stop(pid)
  }

  // Forward raw-PCM audio frames to the relay on the shared stream socket. Uses the yielding sender,
  // never the keyframe-aware video sender: audio must never inflate the socket buffer enough to make
  // video's backpressure misfire. A dropped audio frame is a brief glitch; a stalled video isn't.
  private async pump(streamWs: WebSocket, audio: AudioStream): Promise<void> {
    const warnDrop = createRateLimitedDropWarn(logger, `${this.session.deviceId} audio`)
    try {
      for await (const f of audio.frames) {
        if (streamWs.readyState !== WebSocket.OPEN) break
        const frame = writeEnvelopeHeader(f.audio, Date.now(), { codec: CODEC_AUDIO })
        sendAudioYieldingToVideo(streamWs, frame, warnDrop)
      }
    } catch {
      // stream cancelled or ws closed — expected on teardown/restart
    }
  }
}
