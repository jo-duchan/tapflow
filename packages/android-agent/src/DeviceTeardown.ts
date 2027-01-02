import { createLogger, SHUTDOWN_NO_SESSION_STATE, SHUTDOWN_OTHER_DEVICE } from '@tapflowio/agent-core'
import type { DeviceShutdownDone, DeviceShutdownError } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AppObservation } from './AppObservation.js'
import { probeEmulator } from './EmulatorLauncher.js'
import type { SessionAppLogs } from './SessionAppLogs.js'
import type { SessionAudio } from './SessionAudio.js'
import type { SessionBackend } from './SessionBackend.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SessionInput } from './SessionInput.js'
import type { SessionScreen } from './SessionScreen.js'
import type { SessionStream } from './SessionStream.js'

const logger = createLogger('android-agent')

/** How long a shutdown whose kill failed watches for the emulator to finish exiting. See `settledProbe`. */
export const SHUTDOWN_SETTLE_MS = 3_000

/** A session, for what its end or its device's takes down. */
export interface TornDownSession {
  deviceId: string
  boots: Pick<SessionBoots, 'retire' | 'staleAfterRestart' | 'booted'>
  appLogs: Pick<SessionAppLogs, 'stop'>
  backend: Pick<SessionBackend, 'stopScrcpy' | 'stopVideo' | 'closeGrpc' | 'stopHelper'>
  screen: Pick<SessionScreen, 'stopWatching' | 'forgetGrpc'>
  stream: Pick<SessionStream, 'close' | 'launchedOn'>
  audio: Pick<SessionAudio, 'cancel' | 'unmuteHost'>
  input: Pick<SessionInput, 'forgetGesture'>
}

export interface DeviceTeardownDeps {
  adb: Pick<AdbWrapper, 'clearSerial' | 'getSerial' | 'shutdown'>
  observation: Pick<AppObservation, 'stop'>
  /** The session the agent holds under this id now. */
  session(sessionId: string): object | undefined
  /** The device is not one tapflow is driving any more. */
  disown(deviceId: string): void
  /** `SHUTDOWN_SETTLE_MS`, and shorter under test. */
  settleMs: number
  send(reply: DeviceShutdownDone | DeviceShutdownError): void
}

/**
 * Taking down what a session holds of its device: the session is dropped or about to boot again (`endSession`), or its
 * device is shut down (`shutDown`), which ends the session's run the same way first.
 *
 * A new thing a session holds needs a line in `endSession` that ends it. It keeps nothing itself.
 */
export class DeviceTeardown {
  constructor(private readonly deps: DeviceTeardownDeps) {}

  /** Does not retire the session's boots: a boot calls this itself, and would make itself stale. */
  endSession(state: TornDownSession): void {
    state.appLogs.stop()
    this.deps.observation.stop(state.deviceId)
    state.screen.stopWatching()
    const serial = this.deps.adb.getSerial(state.deviceId)
    state.backend.stopScrcpy(serial)
    state.backend.stopVideo()
    state.audio.cancel()
    state.audio.unmuteHost()
    state.screen.forgetGrpc()
    state.backend.closeGrpc()
    state.backend.stopHelper()
    state.boots.booted = false
    state.stream.close()
    state.input.forgetGesture()
  }

  async shutDown(state: TornDownSession | undefined, { sessionId, deviceId, requestId }: { sessionId: string; deviceId: string; requestId?: string }): Promise<void> {
    if (!state) {
      // Answered only when someone asked: nothing was attempted, and the idle timer's id-less shutdown has no
      // waiter to tell. A failure below is answered either way — `requestId` is optional on `device:shutdown`,
      // so an id-less sender that is waiting can only learn of the failure this way (protocol/AGENTS.md,
      // 「The sender must hold the session」).
      if (requestId) this.deps.send({ type: 'device:shutdown-error', sessionId, requestId, message: SHUTDOWN_NO_SESSION_STATE })
      return
    }
    // As a boot's, but answered either way: the relay's own id-less shutdowns always name the session's device,
    // so this one came from a client, and the relay took it for a shutdown under way until it hears otherwise.
    if (deviceId !== state.deviceId) {
      logger.warn(`refused a shutdown of another device through the session of ${state.deviceId}`)
      this.deps.send({ type: 'device:shutdown-error', sessionId, requestId, message: SHUTDOWN_OTHER_DEVICE })
      return
    }

    state.boots.retire('shut-down')
    const overtaken = state.boots.staleAfterRestart()
    this.endSession(state)

    // **A failed kill is judged by the process table, not assumed benign** (#455). It used to be logged as
    // "already gone?" and answered done — often right, and exactly why the case where it was wrong stayed
    // invisible: a caller told the device was off while the emulator kept running. No serial at all used to
    // skip the kill and answer done the same way; an adb server restart or an emulator still coming up
    // reaches it. Nothing is signalled here — a hard stop is Full reset's, where the data is about to go.
    const serial = this.deps.adb.getSerial(deviceId)
    let killFailure: string | null = serial ? null : 'adb has no console for it'
    if (serial) {
      await this.deps.adb.shutdown(serial).catch((e: unknown) => {
        killFailure = (e as Error).message
      })
    }
    if (killFailure !== null) {
      const probe = await this.settledProbe(deviceId.replace(/^avd:/, ''))
      // **A boot may have started during the probe** — a tester pressing Back mid-boot and re-picking the
      // device inside the window. Its emulator is not ours to report on, and a late done would tell the
      // relay the device is down in the middle of that boot. The asker still gets an answer; nothing else.
      if (overtaken() || this.deps.session(sessionId) !== state) {
        if (requestId) {
          this.deps.send({ type: 'device:shutdown-error', sessionId, requestId, message: 'A boot started before the shutdown could be confirmed, so it was not completed.' })
        }
        return
      }
      if (probe !== 'gone') {
        logger.warn(`emu kill failed and the emulator is ${probe === 'running' ? 'still running' : 'unaccounted for'}:`, killFailure)
        // The stream is already torn down above, so the device may be up with nothing coming from it — and
        // it is still ours, which is why the serial and ownership are kept.
        this.deps.send({
          type: 'device:shutdown-error',
          sessionId,
          requestId,
          message: probe === 'running'
            ? `The emulator did not shut down, and its stream has been stopped: ${killFailure}`
            : `Could not confirm the emulator shut down (process lookup unavailable), and its stream has been stopped: ${killFailure}`,
        })
        return
      }
    }
    if (serial) this.deps.adb.clearSerial(deviceId)
    this.deps.disown(deviceId)
    // The next emulator launched can take the port. Unless a newer boot is under way: the port is that one's then.
    if (!overtaken()) state.stream.launchedOn(null)
    this.deps.send({
      type: 'device:shutdown-done',
      sessionId,
      requestId,
      payload: { deviceId },
    })
  }

  /** `probeEmulator`, asked until it says `gone` or `settleMs` passes. **Asked more than once
   *  because the usual reason `emu kill` fails is benign**: adb has already let go of an emulator qemu is
   *  still tearing down, so one look straight after the failure reads it as running. Not `waitForExit`,
   *  whose deadline is sized for a boot. */
  private async settledProbe(avdName: string): Promise<'running' | 'gone' | 'unknown'> {
    const deadline = Date.now() + this.deps.settleMs
    for (;;) {
      const { state } = probeEmulator(avdName)
      // Only `running` can change in the window; `unknown` is a missing or failing pgrep, and stays so.
      if (state !== 'running' || Date.now() >= deadline) return state
      await new Promise((r) => setTimeout(r, Math.min(250, this.deps.settleMs)))
    }
  }
}
