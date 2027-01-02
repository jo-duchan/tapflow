import { bootAbandonMessage, BOOT_NO_SESSION_STATE, BOOT_OTHER_DEVICE, createLogger, PlatformError, type Device } from '@tapflowio/agent-core'
import type { DeviceBooting, DeviceBootError, DeviceReady, RunResetRequest, SessionDeviceInfo } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AppDataClear } from './AppDataClear.js'
import type { AppObservation } from './AppObservation.js'
import type { DeviceLean } from './DeviceLean.js'
import type { DevicePostures, FoldedSession } from './DevicePostures.js'
import type { DeviceTeardown, TornDownSession } from './DeviceTeardown.js'
import type { GrpcPorts } from './emulator/GrpcPorts.js'
import { probeEmulator, stopEmulatorProcess, type EmulatorLauncher } from './EmulatorLauncher.js'
import type { NetworkRequests, NetworkSession } from './NetworkRequests.js'
import type { ResetTarget, RunReset } from './RunReset.js'
import type { SessionAppLogs } from './SessionAppLogs.js'
import { audioEnabled } from './SessionAudio.js'
import { scrcpyForced, type SessionBackend } from './SessionBackend.js'
import type { RunningBoot, SessionBoots } from './SessionBoots.js'
import type { SessionScreen } from './SessionScreen.js'
import { EMULATOR_GONE, type SessionStream } from './SessionStream.js'

const logger = createLogger('android-agent')

/** A session, for the boot of its device, which goes through the parts of each of these. */
export interface BootedSession extends TornDownSession, ResetTarget, NetworkSession, FoldedSession {
  sessionId: string
  deviceId: string
  boots: SessionBoots
  appLogs: Pick<SessionAppLogs, 'stop' | 'resumeWatch'>
  backend: Pick<SessionBackend, 'stopScrcpy' | 'stopVideo' | 'closeGrpc' | 'stopHelper' | 'grpcClient' | 'scrcpySession'>
  screen: Pick<SessionScreen, 'stopWatching' | 'forgetGrpc' | 'body' | 'landscape' | 'refresh' | 'sendChrome'>
  stream: Pick<SessionStream, 'forViewer' | 'launchedOn' | 'open' | 'start' | 'close'>
}

export interface BootRequest {
  sessionId: string
  deviceId: string
  requestId?: string
  fullErase?: boolean
  tier?: { secureContext: boolean; external: boolean }
  runReset?: RunResetRequest
  /** The person at the viewer is recorded by Flow Capture, with what each touch hits. */
  observeTouches?: boolean
}

export interface DeviceBootDeps {
  adb: Pick<AdbWrapper, 'listDevices' | 'getSerial' | 'setSerial' | 'clearSerial' | 'shutdown'>
  launcher: Pick<EmulatorLauncher, 'launch' | 'findSerial' | 'waitForBoot' | 'waitForExit'>
  grpcPorts: Pick<GrpcPorts, 'reserve' | 'release'>
  teardown: Pick<DeviceTeardown, 'endSession'>
  runReset: Pick<RunReset, 'reset'>
  dataClear: Pick<AppDataClear, 'lateClears'>
  networkRequests: Pick<NetworkRequests, 'clearAtBoot' | 'reportReady'>
  postures: Pick<DevicePostures, 'report'>
  observation: Pick<AppObservation, 'boot'>
  deviceLean: Pick<DeviceLean, 'reconcile'>
  /** The session the agent holds under this id now, compared to tell whether it was dropped. */
  session(sessionId: string): object | undefined
  /** Whether the relay's control socket is open. */
  connected(): boolean
  /** The device is one tapflow launched, from here on. */
  own(deviceId: string): void
  /** The device is not one tapflow is driving any more. */
  disown(deviceId: string): void
  send(message: DeviceBooting | DeviceReady | DeviceBootError | SessionDeviceInfo): void
}

/**
 * Booting a session's device (`device:boot`): bringing the emulator up, wiped when asked, showing it to the viewer, and
 * putting it in order before anyone is told it is ready. A device that is already up goes through the same, so its session
 * starts over.
 *
 * **One per agent, and it keeps nothing between boots.** Two boots of a session can overlap: each asks its `RunningBoot`
 * after a wait whether it is still the one, and gives up when it is not. One wait goes without: a kill before a wipe is
 * tidied up after and waited out first, as the next boot launches the same AVD. A step added with a wait needs its own check.
 */
export class DeviceBoot {
  constructor(private readonly deps: DeviceBootDeps) {}

  // `requestId` is a parameter, never a field on `state`: `SessionBoots` numbers boots because two overlap,
  // and a correlator hoisted onto shared state would answer the first request with the second's id.
  // Optional because the relay's idle timer boots nothing — but every *browser* boot carries one.
  async boot(state: BootedSession | undefined, request: BootRequest): Promise<void> {
    const { sessionId, deviceId, requestId, fullErase = false, tier, runReset, observeTouches = false } = request
    // Split, because the two halves are not the same kind of nothing. No open control channel means the
    // answer itself has nowhere to go, so this is the one abandonment that stays silent — and the caller
    // learns from the relay instead, which declares the agent away and terminates the session. A missing
    // `state` is answerable and now answered (#489's reasoning, on the boot path).
    if (!this.deps.connected()) return
    if (!state) {
      if (requestId) this.deps.send({ type: 'device:boot-error', sessionId, requestId, message: BOOT_NO_SESSION_STATE })
      return
    }
    // The device is the session's, never the frame's (GHSA-5vwh-v5pm-gjc2). The relay checks the same; this holds when it
    // is older than that check, or loses it. Before anything below: a refusal must leave the session's own boot and
    // stream alone. No answer without a correlator, as an uncorrelated boot-error reads as a dead stream.
    if (deviceId !== state.deviceId) {
      logger.warn(`refused a boot of another device through the session of ${state.deviceId}`)
      if (requestId) this.deps.send({ type: 'device:boot-error', sessionId, requestId, message: BOOT_OTHER_DEVICE })
      return
    }

    const boot = state.boots.begin()

    // **The teardown runs inside the try, and that is a fix rather than tidying.** It ran before it, and here it is the
    // heaviest thing in the handler — stopping a scrcpy session, closing a gRPC client, `pkill`ing the
    // host-mute tap. A throw there rejected this handler into the bare `.catch(logger.error)` at its dispatch site: no
    // `device:booting`, no ready, no error — and the boot was already begun, so the one it
    // superseded was gone as well. The caller then waited out the very deadline this change exists to
    // end. `finally` is what ends the boot however it goes.
    try {
      this.deps.teardown.endSession(state)
      state.stream.forViewer(tier)
      this.deps.send({ type: 'device:booting', sessionId })
      const devices = await this.deps.adb.listDevices()
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }

      const target = devices.find((d) => d.id === deviceId)
      if (!target) throw new PlatformError(`Device not found: ${deviceId}`)

      const launched = await this.bringUp(state, target, fullErase, boot.isStale)
      if (launched === null) { this.abandon(state, boot, sessionId, requestId); return }

      const refreshed = await this.deps.adb.listDevices()
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      // **Before the device is described or declared ready** (#611) — `device:booting` has gone out already. `target` was read before this boot waited on anything,
      // and a Full reset another boot began can have stopped the emulator since — adb still listed it
      // as up, so this boot skipped the launch. Without a serial there is no stream to start, and the
      // boot used to answer `device:ready` for one. The emulator is really down, so a retry launches it.
      if (!this.deps.adb.getSerial(deviceId)) throw new PlatformError(EMULATOR_GONE)
      const refreshedDevice = refreshed.find((d) => d.id === deviceId) ?? target

      this.sendDeviceInfo(state, refreshedDevice)

      const streamWs = await state.stream.open()
      if (boot.isStale()) {
        streamWs.close()
        this.abandon(state, boot, sessionId, requestId)
        return
      }

      // A boot that brought the emulator up, or a run (which replays from the same orientation every time), stands
      // its body up; any other joins it where it is held.
      await state.stream.start(streamWs, () => !boot.isStale(), { restart: false, upright: launched || runReset !== undefined })
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      // After the stream, which is what opens the gRPC client the clipboard goes through; before the ready, since the
      // run installs its app after it and the report rides on it.
      const runResetReport = runReset ? await this.deps.runReset.reset(state, runReset, boot.isStale) : undefined
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      await this.deps.dataClear.lateClears(state.deviceId)
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      // Clear a network condition the last session left behind (#607), **before the ready**: whoever booted the device
      // launches its app on that ready, and airplane mode going off a moment later started the app offline (#1552).
      //
      // At boot rather than at teardown, because airplane mode lives in the AVD's userdata and outlives `emu kill` — and
      // a session that ended in a crash, a closed terminal or `dev:down` never reaches a teardown path at all. Clearing
      // on the way up survives however the last one died; clearing on the way out only works when someone was there.
      await this.deps.networkRequests.clearAtBoot(state, boot.isStale)
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      state.screen.sendChrome()
      void this.deps.postures.report(state)
      state.boots.booted = true
      // What each touch hits, while this person is recorded or an MCP client armed it — decided at the boot for a
      // person, as iOS: turning capturing on mid-session is observed from the next boot. An MCP client arms a running
      // device with `capture:observe`. The stream's teardown (`DeviceTeardown.endSession`) ends it.
      this.deps.observation.boot(deviceId, observeTouches)
      this.deps.send({ type: 'device:ready', sessionId, requestId, payload: { deviceId: deviceId, cold: launched, ...(runResetReport ? { runReset: runResetReport } : {}) } })
      state.appLogs.resumeWatch()
      this.deps.networkRequests.reportReady(deviceId, sessionId, boot.isStale)
      // At boot for the same reason, and after `device:ready` because it is never the boot's job:
      // a device that cannot be reconciled is logged and tried again next boot.
      void this.deps.deviceLean.reconcile(state.deviceId, boot.isStale, launched)
    } catch (e) {
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      const message = e instanceof Error ? e.message : String(e)
      logger.error('boot failed:', message)
      this.deps.send({ type: 'device:boot-error', sessionId, requestId, message })
    } finally {
      boot.end()
    }
  }

  /** Launches the emulator unless it is up already, stopping it first for a wipe. Whether this call started it, or `null`
   *  for a boot that was overtaken. */
  private async bringUp(state: BootedSession, target: Device, fullErase: boolean, isStale: () => boolean): Promise<boolean | null> {
    const deviceId = target.id
    const avdName = deviceId.replace(/^avd:/, '')
    if (fullErase) {
      await this.stopForWipe(deviceId, avdName)
      // The stop and the wait are both awaits, so a newer boot may have overtaken us. Without
      // this the superseded boot goes on to wipe a device the tester has since re-picked with the
      // toggle off — the erase-with-no-click #439 exists to prevent, on the platform where it
      // would be silent.
      if (isStale()) return null
    }

    // Whether this call started the emulator. Lean mode is applied only then; see `DeviceLean.reconcile`.
    let launched = false
    // `|| fullErase`: the stop above left the device down on purpose, and the reading in
    // `target` predates it.
    if (target.status !== 'booted' || fullErase) {
      // One unique gRPC port per emulator. What is launched is always an AVD, so none only when forced to scrcpy (no `-grpc`).
      const grpcPort = scrcpyForced() ? undefined : await this.deps.grpcPorts.reserve()
      // The port probe is an await, and the launch below is destructive now that it can carry
      // `-wipe-data`. A `device:shutdown` landing in that gap used to reach a harmless relaunch;
      // it would now bring the device back *erased* seconds after the tester asked for it to stop.
      if (isStale()) {
        if (grpcPort !== undefined) this.deps.grpcPorts.release(grpcPort)
        return null
      }
      state.stream.launchedOn(grpcPort ?? null)
      try {
        this.deps.launcher.launch(avdName, grpcPort, { audio: audioEnabled(), wipeData: fullErase })
        const serial = await this.deps.launcher.findSerial(avdName)
        if (isStale()) return null
        await this.deps.launcher.waitForBoot(serial)
        if (isStale()) return null
        this.deps.adb.setSerial(deviceId, serial)
        this.deps.own(deviceId)
        launched = true
      } finally {
        // The emulator now holds the port (or boot failed) — drop the reservation either way.
        if (grpcPort !== undefined) this.deps.grpcPorts.release(grpcPort)
      }
    }
    return launched
  }

  /** Stops an emulator that is running, since only a launch can wipe it. */
  private async stopForWipe(deviceId: string, avdName: string): Promise<void> {
    // `-wipe-data` is a **launch** argument, so an emulator that is already up cannot honour it
    // where it stands — the mirror of `simctl erase` refusing a booted device (#439). A device
    // survives agent restarts and sessions that ended without a clean shutdown, so "this
    // session's first boot, device already running" is reachable; iOS answers it by restarting
    // and so does this, or the toggle would refuse exactly the device a tester just armed it for.
    //
    // **Asked of the process, not of `target.status`.** That status is `Boolean(serial)` — it
    // says adb can *see* the emulator, which an emulator that is still coming up, or one whose
    // adb server restarted, is not. Skipping the stop there would put a second emulator on the
    // same AVD and race its lock file. iOS widened the same condition for the same reason and
    // says so in its `DeviceBoot.ts` (`!== 'shutdown'`, not `=== 'booted'`); this is that widening,
    // expressed against the only thing Android's two-valued status cannot tell us.
    // `probeEmulator`, not `findEmulatorPid`: the latter reports "could not look" as "not
    // running", and here that difference is a wiped device versus a lie about one. An
    // unconfirmable probe fails the boot before anything destructive happens.
    const emulator = probeEmulator(avdName)
    if (emulator.state === 'unknown') {
      throw new PlatformError(
        `Could not tell whether emulator "${avdName}" was already running (process lookup ` +
        'unavailable), so Full reset was not attempted.',
      )
    }
    if (emulator.state === 'running') {
      const serial = this.deps.adb.getSerial(deviceId)
      if (serial) {
        await this.deps.adb.shutdown(serial).catch((e: unknown) => {
          // Best effort, as on the shutdown path: the emulator may already be going down. The
          // wait below is what decides whether we may launch, not this call's success.
          logger.warn('emu kill before wipe failed (already gone?):', (e as Error).message)
        })
        this.deps.adb.clearSerial(deviceId)
        this.deps.disown(deviceId)
      } else {
        // Live process, no console to ask. Safe here and only here — the data a hard stop could
        // damage is about to be wiped.
        stopEmulatorProcess(avdName)
      }
      // Throws if it is still up at the deadline, which the outer catch turns into
      // `device:boot-error`. Launching anyway would report a Full reset that never happened.
      await this.deps.launcher.waitForExit(avdName)
    }
  }

  private sendDeviceInfo(state: BootedSession, device: Device): void {
    // A socket that closed since the boot began takes none of this, as it takes no `device:ready` (`AndroidAgent.sendMsg`).
    this.deps.send({
      type: 'session:deviceInfo',
      sessionId: state.sessionId,
      payload: {
        deviceName: device.name,
        osVersion: device.osVersion ?? '',
      },
    })
  }

  /** Answer a boot this agent has stopped running. Called at every point that abandons one.
   *
   *  **Only when a correlator exists**, which is the same rule the input path settled on (#489): a reply
   *  nobody is waiting for is not an answer, and the dashboard reports every *uncorrelated*
   *  `device:boot-error` as a failure — deliberately, since this agent's own dead-stream report
   *  (`SessionStream.restart`) has no id it could carry (#426). So sending one for a boot with no correlator
   *  would put an error toast on a tester's screen for a device that is booting normally. */
  private abandon(state: BootedSession, boot: RunningBoot, sessionId: string, requestId?: string): void {
    const reason = boot.takeAbandonReason()
    // **A state the agent has stopped holding cannot be answered, and trying is worse than silence.**
    // `relay-lost` retires a boot by dropping the whole map, so by the time the parked `await` resumes this
    // `state` is an object nobody is registered against — and whether the socket is back yet decides
    // between dropping the reply and sending it to a *new* relay naming a session id it has never heard
    // of. Neither is an answer, and which one happens is a race between a poll interval and a backoff.
    if (this.deps.session(sessionId) !== state) {
      logger.warn(`boot for ${sessionId} abandoned (${reason}) after the session was dropped — nothing to answer`)
      return
    }
    if (!requestId) {
      logger.warn(`boot for ${sessionId} abandoned (${reason}) with no requestId — nothing to answer`)
      return
    }
    this.deps.send({ type: 'device:boot-error', sessionId, requestId, message: bootAbandonMessage(reason) })
  }
}
