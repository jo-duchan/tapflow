import type { WebSocket } from 'ws'
import { bootAbandonMessage, BOOT_NO_SESSION_STATE, BOOT_OTHER_DEVICE, createLogger, PlatformError, type Device } from '@tapflowio/agent-core'
import type { DeviceBooting, DeviceBootError, DeviceReady, RunResetReport, RunResetRequest, ServiceTier, SessionDeviceInfo } from '@tapflowio/protocol'
import type { AppObservation } from './AppObservation.js'
import type { AppObserver } from './AppObserver.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { CaptureRunners } from './CaptureRunners.js'
import type { DeviceFrames, SessionFrame } from './DeviceFrames.js'
import type { DeviceRotation } from './DeviceRotation.js'
import type { DeviceTiers } from './DeviceTiers.js'
import type { FoldableDevices } from './FoldableDevices.js'
import type { FoldPostures } from './FoldPostures.js'
import type { InAppReader } from './InAppReader.js'
import type { NetworkRequests } from './NetworkRequests.js'
import { treeInAppSupported } from './observerTree.js'
import type { OfferedDevices } from './OfferedDevices.js'
import type { PhysicalOrientation } from './PhysicalOrientation.js'
import type { RunReset } from './RunReset.js'
import type { SessionAppLogs } from './SessionAppLogs.js'
import type { SessionAudio } from './SessionAudio.js'
import type { RunningBoot, SessionBoots } from './SessionBoots.js'
import type { SessionInput } from './SessionInput.js'
import type { SessionStream } from './SessionStream.js'
import { firstLine, isDeviceMissingError, type SimctlWrapper } from './SimctlWrapper.js'
import type { SimulatorKeyboards } from './SimulatorKeyboards.js'
import type { SimulatorNetwork } from './SimulatorNetwork.js'
import type { XCUITreeReader } from './XCUITreeReader.js'

const logger = createLogger('ios-agent')

// How long a boot waits for a multi-panel device's helper. A helper that dies without saying `fatal` is
// relaunched on a rolling budget for ever, which is right for a session already on the device and wrong for a
// boot, which would otherwise never answer. Four of the helper's own 15 s start-up deadlines.
const HELPER_BOOT_READY_MS = 60_000

/** A session, for the boot of its device. */
export interface BootedSession {
  deviceId: string
  sessionId: string
  boots: SessionBoots
  frame: SessionFrame
  appLogs: Pick<SessionAppLogs, 'stop' | 'resumeWatch'>
  stream: Pick<SessionStream, 'forViewer' | 'stopCapture' | 'closeSocket' | 'open' | 'start'>
  audio: Pick<SessionAudio, 'start' | 'stop'>
  input: Pick<SessionInput, 'restart' | 'stop' | 'awaitReady' | 'softKeyboardVisible'>
}

export interface BootRequest {
  sessionId: string
  deviceId: string
  requestId?: string
  fullErase?: boolean
  acceptH264?: boolean
  tier?: { secureContext: boolean; external: boolean }
  /** An automation client boots it, which reads the UI tree at once. */
  warmTree?: boolean
  serviceTier?: ServiceTier
  runReset?: RunResetRequest
  /** Flow Capture records the person at the viewer. */
  observed?: boolean
  touchObservations?: boolean
}

export interface DeviceBootDeps {
  simctl: Pick<SimctlWrapper, 'listDevices' | 'boot' | 'shutdown' | 'erase' | 'waitUntilBooted'>
  devices: Pick<OfferedDevices, 'isMultiPanel'>
  foldables: Pick<FoldableDevices, 'helper'>
  physical: Pick<PhysicalOrientation, 'last'>
  tiers: Pick<DeviceTiers, 'needsRestart' | 'prepare' | 'noteLeftRunning' | 'reported'>
  app: Pick<AppUnderTest, 'forget'>
  runner: Pick<XCUITreeReader, 'stopIfDevice' | 'warm' | 'unkeep'>
  captures: Pick<CaptureRunners, 'markEnded' | 'freshRunner' | 'markBooted'>
  runReset: Pick<RunReset, 'reset'>
  network: Pick<SimulatorNetwork, 'arm'>
  appObserver: Pick<AppObserver, 'prepare'>
  inApp: Pick<InAppReader, 'forget' | 'arm' | 'allowTrees'>
  observation: Pick<AppObservation, 'boot'>
  rotation: Pick<DeviceRotation, 'beforeFirstFrame' | 'standUp' | 'standUpFoldable'>
  frames: Pick<DeviceFrames, 'sendFirst'>
  networkRequests: Pick<NetworkRequests, 'report'>
  postures: Pick<FoldPostures, 'report'>
  keyboards: Pick<SimulatorKeyboards, 'afterBoot'>
  /** The session's state object, compared to tell whether it was dropped. */
  session(sessionId: string): BootedSession | undefined
  /** Whether the relay's control socket is open. */
  connected(): boolean
  /** The device's in-simulator helper, and the way the device was held. */
  stopGuest(deviceId: string): void
  /** Points the device's streams and frames at its lit panel. */
  showLitPanel(deviceId: string): void
  /** The device is one tapflow is driving from here on. */
  own(deviceId: string): void
  /** How long a tree runner left from a capture is waited for. */
  runnerWaitMs: number
  /** `HELPER_BOOT_READY_MS` when not given. */
  helperReadyMs?: number
  send(message: DeviceBooting | DeviceReady | DeviceBootError | SessionDeviceInfo): void
}

/**
 * Booting a session's device (`device:boot`): bringing the simulator up, preparing it before any app runs on it, and showing
 * it to the viewer. A device that is already up goes through the same, so its session starts over.
 *
 * **One per agent, and it keeps nothing between boots.** Two boots of a session can overlap: each asks its `RunningBoot`
 * whether it is still the one before a step a newer boot would undo or repeat, and gives up when it is not. Not every wait
 * is followed by that check, so a step added after one needs its own.
 */
export class DeviceBoot {
  constructor(private readonly deps: DeviceBootDeps) {}

  // `requestId` is a parameter, never a field on `state`: `SessionBoots` numbers boots because two overlap,
  // and a correlator hoisted onto shared state would answer the first request with the second's id.
  // Optional because the relay's idle timer boots nothing — but every *browser* boot carries one.
  async boot(state: BootedSession | undefined, request: BootRequest): Promise<void> {
    const { sessionId, deviceId, requestId, fullErase = false, acceptH264 = false, tier, warmTree = false, serviceTier, runReset } = request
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

    state.stream.forViewer(acceptH264, tier)
    const boot = state.boots.begin()

    // **The teardown runs inside the try, and that is a fix rather than tidying.** It ran before it, so a
    // throw there rejected this handler into the bare `.catch(logger.error)` at its dispatch site: no
    // `device:booting`, no ready, no error — and this boot had already begun, so the boot it
    // superseded was gone as well. The caller then waited out the very deadline this change exists to
    // end. `finally` is what stops the abandon reason outliving the boot that would have read it.
    try {
      state.appLogs.stop()
      state.stream.stopCapture()
      // A boot of a device that is already running starts its own capture below. Without stopping the
      // last one here, every re-boot orphaned an audiotap-helper and left its poll running.
      state.audio.stop()
      state.input.stop()
      state.boots.booted = false
      state.stream.closeSocket()

      this.deps.send({ type: 'device:booting', sessionId })
      const devices = await this.deps.simctl.listDevices()
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }

      const target = devices.find((d) => d.id === deviceId)
      if (!target) throw new PlatformError(`Device not found: ${deviceId}`)
      // A running device on another tier than the run asked for is restarted onto it: the services have to be off
      // from launch, and replaying on whatever the last boot left is what the tier exists to stop.
      const retier = !fullErase && this.deps.tiers.needsRestart(target, serviceTier)
      // Read before anything below changes it: a Full reset shuts the device down itself, and `unknown`
      // (booting, shutting down) is a device paying a boot's cost now.
      const cold = fullErase || retier || target.status !== 'booted'
      // A device this boot brings up gets a new helper and fresh readings. One left from before was serving a
      // simulator that is gone — shut down outside tapflow (DeviceHub quitting takes every one), or about to be
      // — and kept, the boot waited out its respawn cooldown and started from the panel lit before.
      if (cold) this.deps.stopGuest(deviceId)
      // Left shown, the soft keyboard is hidden after a restart once it has ever been hidden (iOS 26.5): remembered as
      // shown, the first press of the keyboard button asked to hide it, and nothing happened. A new simulator comes up
      // with it shown until then, and there the first press changes nothing either way (measured with both). A device
      // still up is taken down below, and forgotten there once it is: a shutdown that fails leaves the keyboard shown.
      if (target.status !== 'booted') state.input.softKeyboardVisible = false

      await this.bringUp(state, target, { fullErase, retier, serviceTier }, boot.isStale)
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }

      // `simctl boot` returns on initiation, so everything below used to run while the device was
      // still coming up — measured 7.6s early (#486). The status sent with the chrome data was
      // hardcoded `'booted'` over a value that had just been fetched and discarded, and
      // `device:ready` went out a few lines later. A human is slower than the gap and rarely
      // notices; `mcp-server` installs and taps the moment it sees ready, which is what #440's
      // "No devices are booted" was.
      // `isStale` rather than a check on the far side alone: this handler is fire-and-forget, so a
      // shutdown arriving mid-wait retires this boot and leaves the poll spawning `xcrun simctl list`
      // twice a second against a device that is now deliberately off — for the rest of the deadline,
      // with nothing left that wants the answer.
      const bootedDevice = await this.deps.simctl.waitUntilBooted(deviceId, { isStale: boot.isStale })
      const prepared = await this.prepare(target, request, cold, boot.isStale)
      if (!prepared) { this.abandon(state, boot, sessionId, requestId); return }
      const streamWs = await this.show(state, bootedDevice, { cold, forRun: Boolean(runReset) }, boot.isStale)
      if (!streamWs) { this.abandon(state, boot, sessionId, requestId); return }
      if (boot.isStale()) {
        streamWs.close()
        this.abandon(state, boot, sessionId, requestId)
        return
      }

      state.stream.start(streamWs)
      state.audio.start(streamWs)
      state.boots.booted = true
      // **"Driving", not "transitioned from off to on".** A tester who picks a simulator that was
      // already running is choosing the device tapflow should act on, and `simctl boot` is issued on
      // every path precisely so that case reaches here. Requiring an off→on transition would leave
      // that device unowned and put the resolvers back to refusing between two live simulators.
      this.deps.own(deviceId)
      this.deps.send({ type: 'device:ready', sessionId, requestId, payload: { deviceId, cold, serviceTier: this.deps.tiers.reported(target), ...(prepared.runReset ? { runReset: prepared.runReset } : {}) } })
      state.appLogs.resumeWatch()
      // The unsolicited report the protocol names on `device:ready`. It follows the ready rather than
      // riding inside it: a tester whose device just came up can arm the toggle in the same breath, and
      // a boot that armed nothing still has to say so rather than leaving the control blank.
      void this.deps.networkRequests.report(sessionId)
      if (this.deps.devices.isMultiPanel(deviceId)) void this.deps.postures.report(state)
      // An automation client's first selector step would otherwise spend the runner's cold start inside its timeout, and
      // a person Flow Capture records would have their first field read only after it (~12 s measured, #1135).
      if (warmTree) this.deps.runner.warm(deviceId)
      else this.deps.runner.unkeep(deviceId)

      // Sync AppleKeyboards after ready — fire-and-forget so streaming isn't delayed.
      // hw=Automatic lets the hardware layout follow the active input source on LANG1/CapsLock.
      // By the time the user navigates to a text field the sync has already completed.
      this.deps.keyboards.afterBoot(state)

    } catch (e) {
      if (boot.isStale()) { this.abandon(state, boot, sessionId, requestId); return }
      // `firstLine`, not `e.message`: this reaches a toast, and node's first line is
      // `Command failed: xcrun simctl boot <UDID>`, which says nothing and echoes the udid. That
      // matters more now that the boot is issued unconditionally — a device caught mid `Shutting
      // Down` refuses the boot, and refusing is correct (swallowing it would put us back to waiting
      // on a device nobody is bringing up), so the refusal is what the tester reads.
      this.deps.send({ type: 'device:boot-error', sessionId, requestId, message: firstLine(e) })
    } finally {
      boot.end()
    }
  }

  /** Powers the device on, erased or on another tier when asked. Returns early for a boot that was overtaken; the caller
   *  checks for that either way. */
  private async bringUp(state: BootedSession, target: Device, { fullErase, retier, serviceTier }: { fullErase: boolean; retier: boolean; serviceTier?: ServiceTier }, isStale: () => boolean): Promise<void> {
    const deviceId = target.id
    if (fullErase) {
      // `simctl erase` only accepts a shut-down device, and a device is often already running —
      // it survives agent restarts and sessions that ended without a clean shutdown. Without this
      // the boot fails outright (#439).
      //
      // Anything that is not `shutdown` gets the shutdown, not just `booted`: `toDeviceStatus`
      // collapses `Booting` / `Shutting Down` / `Creating` into `unknown`, and `erase` refuses
      // every one of them. Re-picking a device while its `device:shutdown` is still draining
      // lands exactly there. `SimctlWrapper.shutdown` already tolerates an off device, so
      // widening the condition costs nothing.
      //
      // This makes an unwanted reset *succeed* rather than fail, so it is only safe alongside the
      // dashboard change that consumes the toggle after one use. The erase failing is what used
      // to stand between a stale toggle and a wiped device.
      // A runner still starting for this device would boot it back up mid-erase (`test-without-building` boots its
      // destination), and one already serving would outlive the simulator it reads. The app is forgotten with it, as at
      // a shutdown: a tree or a reach asked for until the next launch or install would start another.
      this.deps.app.forget(deviceId)
      this.deps.runner.stopIfDevice(deviceId)
      if (target.status !== 'shutdown') await this.deps.simctl.shutdown(deviceId)
      state.input.softKeyboardVisible = false // before the stale check: a newer boot may find the device up already
      // The shutdown is an await, so a newer boot for this device may have overtaken us while it
      // ran. Without this check the superseded boot goes on to erase a device the tester has
      // since re-picked with the toggle off — the exact wipe-with-no-click this issue is about.
      if (isStale()) return
      try {
        await this.deps.simctl.erase(deviceId)
      } catch (err) {
        // We powered the device off to make the erase possible. If the erase then fails, leaving
        // it off strands the tester with a dead device on top of the error message, so put it
        // back the way we found it and report the original failure.
        //
        // `=== 'booted'`, deliberately narrower than the `!== 'shutdown'` above: that one asks
        // "does this need shutting down", this one asks "did we take it down". `unknown` covers
        // `Shutting Down` (someone else was already stopping it) and `Creating` (never ran) —
        // booting either would not be putting it back.
        //
        // The stale check matters as much: erase takes seconds, and a shutdown arriving mid-flight
        // retires this boot. Recovering then would power a device back up right after the tester
        // asked for it to stop — and the throw below is swallowed by the outer catch on the same
        // stale check, so nothing would say why.
        if (!isStale() && target.status === 'booted') {
          await this.deps.simctl.boot(deviceId).catch(() => { /* the original error is what matters */ })
        }
        throw err
      }
      // After the erase, not before: a failed erase boots the device back as it was found, and the tier is part of
      // that. The overrides live on the host, so the erase does not touch them either way.
      this.deps.tiers.prepare(target, serviceTier)
      await this.deps.simctl.boot(deviceId)
    } else {
      // Unconditionally, including when the list above said `booted`. That reading is already
      // stale by the time we act on it — a tester can ⌘Q the simulator, or run `simctl shutdown`,
      // in the width of one `xcrun` round trip — and skipping the boot on it is the only way to
      // reach the wait that follows with *nothing bringing the device up*, which then costs the full
      // deadline to discover. `SimctlWrapper.boot` swallows `Unable to boot device in current
      // state: Booted`, so re-issuing it for a device that really is up costs one no-op
      // subprocess and makes "the wait only ever runs after a boot was accepted" true.
      if (retier) {
        logger.info(`Service tier: restarting ${target.name} onto ${serviceTier!.name}`)
        // As for a Full reset: a runner starting for this device would boot it back up mid-change.
        this.deps.app.forget(deviceId)
        this.deps.runner.stopIfDevice(deviceId)
        await this.deps.simctl.shutdown(deviceId)
        state.input.softKeyboardVisible = false
        if (isStale()) return
        this.deps.tiers.prepare(target, serviceTier)
      } else if (target.status === 'shutdown') {
        this.deps.tiers.prepare(target, serviceTier)
      } else {
        this.deps.tiers.noteLeftRunning(target)
      }
      await this.bootOrRecover(deviceId)
    }
  }

  /** Everything that has to be in place before an app runs on the device. `null` for a boot that was overtaken. */
  private async prepare(target: Device, { runReset, observed = false, touchObservations = false, warmTree = false }: BootRequest, cold: boolean, isStale: () => boolean): Promise<{ runReset?: RunResetReport } | null> {
    const deviceId = target.id
    // Before anything runs on the device: the network arm below starts nothing, and the run installs its app after the
    // ready. Clearing an app now and installing it after leaves a clean container.
    // A boot of a device already running keeps its tree runner (only an erase or a retier stops it), so a runner left
    // from a capture is replaced before this reset reinstalls under it (#1297, pre-PR review).
    // A warm boot that leaves observation off ends a capture as an `off` would — and may have overtaken that `off`,
    // which then marks nothing (CodeRabbit, #1425): marked here, before this boot's reset reinstalls.
    if (!cold && !observed) this.deps.captures.markEnded(deviceId)
    if (runReset && !cold) await this.deps.captures.freshRunner(deviceId, isStale, this.deps.runnerWaitMs)
    const runResetReport = runReset ? await this.deps.runReset.reset(deviceId, runReset, isStale) : undefined
    if (isStale()) return null
    // Arm the network injection while nothing is running on the device yet — dyld reads the
    // environment at process start, so anything launched before this is unhooked for its whole life.
    // Best-effort: the network toggle is opt-in and a device that cannot be armed says so through
    // `network:state.available`, which is a better answer than a boot that fails for it.
    this.deps.inApp.forget(deviceId)
    const armed = await this.deps.network.arm(deviceId).then(() => true, (e: unknown) => {
      logger.warn('could not arm the network injection:', (e as Error).message)
      return false
    })
    // The app observer rides on the same injection: its directory, made private and emptied before any app runs,
    // so nothing a previous boot left is read as this one's.
    const observable = await this.deps.appObserver.prepare(deviceId).then(() => true, (e: unknown) => {
      logger.warn('could not prepare the app observer:', (e as Error).message)
      return false
    })
    // A boot a shutdown or a newer boot replaced since the prepare must not turn anything on (correctness review),
    // the insert mark included: set before this check, a shutdown during the prepare would clear it and see it set again.
    if (isStale()) return null
    if (armed && observable) this.deps.inApp.arm(deviceId)
    this.deps.inApp.allowTrees(deviceId, armed && observable && treeInAppSupported(target.osVersion))
    // App accessibility and touch reports, before any app launches (a running app keeps what it started with): on for
    // a person Flow Capture records or an MCP client that armed it, put back for anyone else (`AppObservation.boot`).
    // Decided at the boot for a person: one who turns capturing on mid-session, or a boot inside a replay's pause, is
    // observed from their next boot (design review). An MCP client arms a running device with `capture:observe`.
    // `AppObservation.boot` can answer true for a boot overtaken in its last write (the touch watch's): the boot count
    // decides, before the marks below, which a newer boot may already have set (CodeRabbit, #1425).
    if (!(await this.deps.observation.boot(deviceId, { observed, touchObservations, automation: warmTree }, isStale)) || isStale()) return null
    this.deps.captures.markBooted(deviceId, { cold, observed })
    return { runReset: runResetReport }
  }

  /** The device's turn, its frame and its helper, then an open stream socket. `null` for a boot that was overtaken; one
   *  overtaken while the socket opened gets it, to close. */
  private async show(state: BootedSession, device: Device, { cold, forRun }: { cold: boolean; forRun: boolean }, isStale: () => boolean): Promise<WebSocket | null> {
    const deviceId = device.id
    // **Where it is held, before the first frame says so** (#910). The orientation is the device's, shared with
    // DeviceHub and every viewer, so it is read and reported as it is, and a reload or a second viewer joins it
    // there rather than turning it under the first. It is stood up only when there is nothing to report — no
    // reading and nothing remembered — and **for a run**: a flow replays from the same orientation every time,
    // whatever a person left the device in (`runReset` is a run's boot; review finding). Queued with the
    // rotations, so one still in flight lands first. A multi-panel device reads its own through its helper.
    if (!this.deps.devices.isMultiPanel(deviceId)) await this.deps.rotation.beforeFirstFrame(deviceId, forRun)
    // Another await — a multi-second one — and `present` below starts a helper process. A
    // shutdown or a newer boot arriving in this gap would otherwise get a helper installed for the
    // device it is taking down — and one that revives itself, so the stale reference outlives the
    // boot that returns just below.
    if (isStale()) return null
    if (!(await this.present(state, device, isStale))) return null
    // **A session with no frame cannot be told the turn**: no `session:chrome` goes out, and its viewer draws
    // the device upright, as one always started. So that device is stood up, the old guarantee for the one
    // viewer that still relies on it (review finding).
    if (!this.deps.devices.isMultiPanel(deviceId) && !state.frame.chrome && this.deps.physical.last(deviceId) !== 'portrait') {
      await this.deps.rotation.standUp(deviceId)
    }
    if (!(await this.foldingReady(device, { cold, forRun }, isStale))) return null
    // **`device:ready` means a client can act on the device**, so a single-panel device's touch helper — started
    // by `present` above — is waited for too, alongside opening the stream (#1114). The multi-panel case
    // waited above, and fails the boot; this one does not (`TOUCH_READY_WAIT_MS`).
    const touchReady = this.deps.devices.isMultiPanel(deviceId) ? null : state.input.awaitReady()
    const streamWs = await state.stream.open()
    await touchReady
    return streamWs
  }

  /** Whether the boot goes on. **A multi-panel device is usable only through its helper**, so the boot is not ready until the helper
   *  is, and a runtime that refuses it fails the boot with the reason. The device is shut down only if this
   *  boot brought it up: one that was already running (DeviceHub, another session) is left as it was found.
   *
   *  No helper at all is a socket that closed before `present` built the channel: the boot carries on
   *  as a single-panel one does, and the relay loss that follows retires it — not a refusal to shut down for. */
  private async foldingReady(device: Device, { cold, forRun }: { cold: boolean; forRun: boolean }, isStale: () => boolean): Promise<boolean> {
    const deviceId = device.id
    const guest = this.deps.devices.isMultiPanel(deviceId) ? this.deps.foldables.helper(deviceId) : undefined
    if (!guest) return true
    const helperReadyMs = this.deps.helperReadyMs ?? HELPER_BOOT_READY_MS
    let limit: ReturnType<typeof setTimeout> | undefined
    const ready = await Promise.race([
      guest.whenReady(),
      new Promise<boolean>((resolve) => { limit = setTimeout(() => resolve(false), helperReadyMs) }),
    ]).finally(() => clearTimeout(limit))
    if (isStale()) return false
    if (!ready) {
      const reason = guest.unavailableReason() ?? `the input helper was not ready within ${helperReadyMs / 1000}s`
      this.deps.stopGuest(deviceId)
      if (cold) {
        // As at any shutdown: a tree read during this boot may have a runner starting, which would boot it again.
        this.deps.app.forget(deviceId)
        this.deps.runner.stopIfDevice(deviceId)
        await this.deps.simctl.shutdown(deviceId).catch(() => { /* reported below either way */ })
      }
      throw new PlatformError(`${device.name} cannot be used on this Mac: ${reason}`)
    }
    // A run replays from the same orientation, as a single-panel device's does (`beforeFirstFrame`); the Duo
    // turns through its helper, so only once the helper is up.
    // Re-described afterwards, as `input:rotate` does: the chrome sent while the helper came up carried the old
    // turn. The panel poll the turn re-arms would correct it too, but up to its interval later.
    // A newer boot can arrive while the turn waits in the queue: it neither turns for a boot already superseded
    // nor goes on to open a stream over the newer one's.
    if (forRun) {
      await this.deps.rotation.standUpFoldable(deviceId, isStale)
      if (isStale()) return false
      this.deps.showLitPanel(deviceId)
    }
    return true
  }

  // Boot a device, auto-recovering from a vanished data dir. simctl lists the device
  // as available but `boot` fails; erase regenerates the data and we retry once. Guarded
  // by isDeviceMissingError so an unrelated boot failure never erases a healthy device.
  private async bootOrRecover(deviceId: string): Promise<void> {
    try {
      await this.deps.simctl.boot(deviceId)
    } catch (e) {
      if (!isDeviceMissingError(e)) throw e
      logger.warn(`iOS device ${deviceId} data missing on disk — erasing to recover, retrying boot once`)
      await this.deps.simctl.erase(deviceId)
      await this.deps.simctl.boot(deviceId)
    }
  }

  /** Resolves `false` when a newer boot or a relay loss retired this one during the chrome load, in which case
   *  nothing was stored and the caller abandons the boot. A closed socket alone continues as it always did —
   *  the relay loss that follows makes the boot stale. */
  private async present(state: BootedSession, device: Device, isStale: () => boolean): Promise<boolean> {
    // `readyState`, not presence: this runs mid-boot, and a socket that closed since the entry guard
    // takes the payload into a buffer nobody flushes while `device:ready` is dropped by `send`'s own
    // check — leaving the caller with neither the data nor an answer.
    if (!this.deps.connected()) return true
    state.input.restart()
    this.deps.send({
      type: 'session:deviceInfo',
      sessionId: state.sessionId,
      payload: {
        deviceName: device.name,
        osVersion: device.osVersion ?? '',
      },
    })
    return this.deps.frames.sendFirst(state, device, isStale)
  }

  /** Answer a boot this agent has stopped running. Called at every point that abandons one.
   *
   *  **Only when a correlator exists**, which is the same rule the input path settled on (#489): a reply
   *  nobody is waiting for is not an answer, and the dashboard reports every *uncorrelated*
   *  `device:boot-error` as a failure — deliberately, since Android's dead-stream report has no id it could
   *  carry (#426). So sending one for a boot with no correlator would put an error toast on a tester's
   *  screen for a device that is booting normally. */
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
