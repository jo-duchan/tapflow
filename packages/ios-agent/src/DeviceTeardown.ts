import type { WebSocket } from 'ws'
import { createLogger, SHUTDOWN_NO_SESSION_STATE, SHUTDOWN_OTHER_DEVICE } from '@tapflowio/agent-core'
import type { DeviceShutdownDone, DeviceShutdownError } from '@tapflowio/protocol'
import type { AppAccessibility } from './AppAccessibility.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { DeviceTiers } from './DeviceTiers.js'
import type { InAppReader } from './InAppReader.js'
import type { SessionAppLogs } from './SessionAppLogs.js'
import type { SessionAudio } from './SessionAudio.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SessionInput } from './SessionInput.js'
import type { SessionStream } from './SessionStream.js'
import type { SimctlWrapper } from './SimctlWrapper.js'
import type { SimulatorKeyboards } from './SimulatorKeyboards.js'
import type { SimulatorNetwork } from './SimulatorNetwork.js'
import type { TouchRecorder } from './TouchRecorder.js'
import type { XCUITreeReader } from './XCUITreeReader.js'

const logger = createLogger('ios-agent')

/** A session, for what its end or its device's takes down. */
export interface TornDownSession {
  deviceId: string
  boots: Pick<SessionBoots, 'retire' | 'booted'>
  appLogs: Pick<SessionAppLogs, 'stop'>
  stream: Pick<SessionStream, 'stopCapture' | 'forgetCapture' | 'closeSocket' | 'endSocket'>
  audio: Pick<SessionAudio, 'stop'>
  input: Pick<SessionInput, 'stop' | 'softKeyboardVisible'>
}

export interface DeviceTeardownDeps {
  simctl: Pick<SimctlWrapper, 'shutdown'>
  network: Pick<SimulatorNetwork, 'forget'>
  app: Pick<AppUnderTest, 'forget'>
  inApp: Pick<InAppReader, 'forget'>
  keyboards: Pick<SimulatorKeyboards, 'forget'>
  runner: Pick<XCUITreeReader, 'stopIfDevice'>
  touches: Pick<TouchRecorder, 'stop' | 'stopAndSweep'>
  appAccessibility: Pick<AppAccessibility, 'forget' | 'restore'>
  tiers: Pick<DeviceTiers, 'revert'>
  /** The device's in-simulator helper, and the way the device was held. */
  stopGuest(deviceId: string): void
  /** The device is not one tapflow is driving any more. */
  disown(deviceId: string): void
  /** Sends the device list at its next read, changed or not. */
  readListSoon(): void
  send(reply: DeviceShutdownDone | DeviceShutdownError): void
}

/**
 * Taking down what a session holds of its device: the session is dropped (`endSession`), tapflow shuts the device down
 * (`shutDown`), or it was shut down outside tapflow (`quit`).
 *
 * **Side by side, not merged**: each forgets a different amount, in its own order. A new thing a session or a device holds
 * needs a line in each of them that ends it, and in the two places outside: `IOSAgent.applyDevices`, which also stops the
 * helper of a device the relay removed, and a boot, which takes down the session's last run. It keeps nothing itself.
 */
export class DeviceTeardown {
  constructor(private readonly deps: DeviceTeardownDeps) {}

  endSession(state: TornDownSession): void {
    state.appLogs.stop()
    // Nobody records this device's touches once its session is gone: reports off, and what is on disk removed.
    this.deps.touches.stop(state.deviceId)
    // Drop this device out of the filter rule. The rule lives on the host and is keyed only by udid,
    // so a simulator that goes away while offline would otherwise keep its udid named there for the
    // rest of the Mac's uptime — and the next boot of that same device would come up offline with
    // nothing on screen saying why.
    this.deps.inApp.forget(state.deviceId)
    void this.deps.network.forget(state.deviceId).catch((e: unknown) => {
      logger.warn('could not clear the network rule for a retired device:', (e as Error).message)
    })
    state.stream.stopCapture()
    state.audio.stop()
    state.input.stop()
    state.boots.booted = false
    state.stream.closeSocket()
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
    state.appLogs.stop()
    // **Said here as well as in `endSession`, because this path does not go through it.**
    // The teardown below is a copy of that method's, and the copy is older than the network rule —
    // so a device shut down from the dashboard while offline kept its udid in the host filter for
    // the rest of the Mac's uptime, and its next boot came up with traffic dead and nothing on
    // screen saying why. The audio stop below was missing from the copy the same way. Calls rather
    // than a merge: a shutdown forgets more about the device than a session's cleanup does.
    this.deps.inApp.forget(deviceId)
    void this.deps.network.forget(deviceId).catch((e: unknown) => {
      logger.warn('could not clear the network rule for a shut-down device:', (e as Error).message)
    })
    state.stream.stopCapture()
    // Closing the stream socket does not end it: its poll kept starting `ps` for a device that is off.
    state.audio.stop()
    state.input.stop()
    this.deps.stopGuest(deviceId)
    state.boots.booted = false
    state.stream.closeSocket()
    this.deps.app.forget(deviceId)
    this.deps.keyboards.forget(deviceId)
    // Each device has its own tree runner; stop this one's, never another device's.
    this.deps.runner.stopIfDevice(deviceId)

    this.deps.touches.stopAndSweep(deviceId)
    // While it still runs: the setting is written inside the device. A shutdown that fails leaves it for the next boot.
    this.deps.appAccessibility.forget(deviceId)
    await this.deps.appAccessibility.restore(deviceId).catch((e: unknown) => {
      logger.warn('could not restore app accessibility before the shutdown:', (e as Error).message)
    })
    try {
      await this.deps.simctl.shutdown(deviceId)
      state.input.softKeyboardVisible = false // here too: booted outside tapflow, the next boot is not a cold one
      this.deps.tiers.revert(deviceId)
      // **After the shutdown lands, not with the teardown above.** Everything before this point is
      // the session's state, which is correct to drop the moment a shutdown is asked for. Ownership
      // is about the *device*, and a shutdown that throws leaves it running — forgetting it was ours
      // there would hand an ambiguous choice back to the resolvers for a simulator tapflow is still
      // driving. `endSession` deliberately does not clear it at all: that path is a relay
      // disconnect, where the device outlives the session and ownership is the thing worth keeping.
      this.deps.disown(deviceId)
      this.deps.send({
        type: 'device:shutdown-done',
        sessionId,
        requestId,
        payload: { deviceId },
      })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      logger.error('shutdown failed:', message)
      // "Already shut down" never reaches here — `SimctlWrapper.shutdown` absorbs it — so this is a device
      // that is still running, with its stream already torn down above. Said, because silence left the
      // caller waiting out its deadline (#455).
      this.deps.send({
        type: 'device:shutdown-error',
        sessionId,
        requestId,
        message: `The simulator did not shut down, and its stream has been stopped: ${message}`,
      })
    }
  }

  /** A device simctl reports shut down under its stream: the session's teardown in `shutDown` runs, and the
   *  stream socket is closed, which the relay takes as the stream gone. The list is sent at the next read, since a
   *  `shutdown` listed while the socket was open was dropped. Not done, because the device is already down: restoring
   *  app accessibility (written inside the device; the next boot's marker check puts it back), reverting Lean mode and
   *  forgetting ownership, which follow a shutdown tapflow made. Nor are the session's boots retired
   *  (`SessionBoots.staleAfterRestartOrQuit`). The session is kept, and the next boot starts
   *  everything again as any boot does. */
  quit(state: TornDownSession, streamWs: WebSocket): void {
    const deviceId = state.deviceId
    logger.info(`simulator ${deviceId} was shut down outside tapflow — ending its screen stream`)
    this.deps.appAccessibility.forget(deviceId)
    state.stream.forgetCapture()
    state.audio.stop()
    state.input.stop()
    this.deps.stopGuest(deviceId)
    this.deps.app.forget(deviceId)
    this.deps.keyboards.forget(deviceId)
    this.deps.runner.stopIfDevice(deviceId)
    state.appLogs.stop()
    this.deps.touches.stop(deviceId)
    this.deps.inApp.forget(deviceId)
    void this.deps.network.forget(deviceId).catch((e: unknown) => {
      logger.warn('could not clear the network rule for a device shut down outside tapflow:', (e as Error).message)
    })
    state.input.softKeyboardVisible = false
    state.boots.booted = false
    state.stream.endSocket(streamWs)
    this.deps.readListSoon()
  }
}
