import os from 'os'
import { WebSocket } from 'ws'
import type {
  Device, DeviceAgent,
  NetworkControlCapability, NetworkStatePayload, UIElement,
} from '@tapflowio/agent-core'
import { avdRotationLockMemory, formFactorOf, osVersionOf, type RotationLockMemory } from './avdConfig.js'
import type {
  AgentControlOutbound, AgentDevicesApplied, ClipboardRead, ClipboardWrite,
  AppInstallToAgent, AppLaunchToAgent, AppLogsUnwatch, AppLogsWatch, LaunchOptions, DevicePosture, FormFactor, RunResetRequest, ScreenshotRequest, UiTreeRequest, RelayAgentFeature,
} from '@tapflowio/protocol'
import { compactLaunchOptions, launchOptionsProblem } from '@tapflowio/protocol/launch'
import { createLogger, PlatformError, ValidationError, bootAbandonMessage, BOOT_NO_SESSION_STATE, SHUTDOWN_NO_SESSION_STATE, BOOT_OTHER_DEVICE, SHUTDOWN_OTHER_DEVICE } from '@tapflowio/agent-core'
import type { AgentCapability } from '@tapflowio/agent-core'
import {
  createResourceSampler,
  RESOURCE_REPORT_INTERVAL_MS,
  disableNagle,
  createSleepBlocker,
  acquireLoopStallWatch,
  describeRelayLoss,
  type RelayLoss,
  type SleepBlocker,
  getMachineId,
  isLocalhostWss,
  DeviceListWatcher,
} from '@tapflowio/agent-core/utils'
import { ActionClock } from './ActionClock.js'
import { AdbWrapper } from './AdbWrapper.js'
import { AppDataClear } from './AppDataClear.js'
import { AppInstaller } from './AppInstaller.js'
import { AppLauncher } from './AppLauncher.js'
import { BuildInstaller } from './BuildInstaller.js'
import { TextTyper } from './TextTyper.js'
import { SessionAppLogs, type SessionAppLogsDeps } from './SessionAppLogs.js'
import { audioEnabled, SessionAudio } from './SessionAudio.js'
import { scrcpyForced, SessionBackend } from './SessionBackend.js'
import { ScreenReads } from './ScreenReads.js'
import { DevicePostures } from './DevicePostures.js'
import { DeviceRotation, type RotateRequest } from './DeviceRotation.js'
import { noSessionAnswer, SessionInput, type ButtonPress, type KeyPress, type PinchPoints, type SessionInputDeps, type TouchPoint } from './SessionInput.js'
import { SessionScreen } from './SessionScreen.js'
import { EMULATOR_GONE, SessionStream, type SessionStreamDeps } from './SessionStream.js'
import { RUN_RESET_CMD_TIMEOUT_MS, RunReset } from './RunReset.js'
import { SettledDisplay } from './SettledDisplay.js'
import { SessionBoots, type RunningBoot } from './SessionBoots.js'
import { APP_LOG_SOCKET_BUFFER_LIMIT } from './AppLogStream.js'
import { spawn } from 'child_process'
import type { AppLogWatchDeps } from './AppLogWatch.js'
import { getAdbPath } from './sdk.js'
import { EmulatorLauncher, probeEmulator, stopEmulatorProcess } from './EmulatorLauncher.js'
import type { ScrcpyFrame } from './scrcpy/ScrcpyVideo.js'
import { isTcpPortFree } from './emulator/discovery.js'
import { DeviceClipboard } from './DeviceClipboard.js'
import { DeviceLean } from './DeviceLean.js'
import { AppObservation } from './AppObservation.js'
import { AppUnderTest } from './AppUnderTest.js'
import { HostMute } from './HostMute.js'
import { GboardLanguage } from './GboardLanguage.js'
import { KeyPresses } from './KeyPresses.js'
import { NetworkRequests, type ObservedNetwork } from './NetworkRequests.js'
import { OfferedDevices } from './OfferedDevices.js'

const logger = createLogger('android-agent')

// Typed so a typo cannot ship silently — the viewer gates the whole clipboard bridge on this, and
// since #447 the Full reset toggle too. `full-reset` is honoured in `handleDeviceBoot`, which stops
// an already-running emulator and relaunches it with `-wipe-data`.
// `network-control` claims what the other two claim: this agent has the code. Whether airplane mode
// actually works on a given image is per device, and `network:state.available` carries that — the
// split the protocol documents. Added last, after the handler and the boot-time reset, because the
// string on its own is what puts a control on screen.
const AGENT_CAPABILITIES: AgentCapability[] = [
  'clipboard', 'full-reset', 'network-control', 'build-download', 'launch-options', 'launch-restart', 'touch-cancel',
  'field-value', 'keyboard-state', 'keyboard-set', 'run-reset', 'reach', 'app-logs', 'app-log-watch', 'capture-observe',
]

interface DeviceState {
  sessionId: string
  /** The app output it sends: a launched app's, and the watched one's. */
  appLogs: SessionAppLogs
  /** Whether the device is up, and which boot is the latest. */
  boots: SessionBoots
  deviceId: string
  /** What serves the session's video and input now. */
  backend: SessionBackend
  /** Its device's screen: sizes, how it is turned, and what the viewer is told of it. */
  screen: SessionScreen
  /** What its viewer does to the device by hand. */
  input: SessionInput
  /** Its device's network, as last observed. */
  network: ObservedNetwork
  /** Its device's video on the way to the viewer. */
  stream: SessionStream
  /** Its device's sound, sent to the viewer and silenced on the Mac. */
  audio: SessionAudio
}

export interface AndroidAgentOptions {
  /** How a watched app's logcat is spawned (`app:logs:watch`). Under vitest the default spawns nothing. */
  appLogWatchDeps?: Pick<AppLogWatchDeps, 'spawn' | 'adbPath'>
  /** How often the device list is re-read for a relay that takes updates. Injectable for tests. */
  deviceRereadMs?: number
  /** An AVD's Android version by name, for one that is not running. Defaults to its system image (`avdConfig`). */
  avdOsVersion?: (avdName: string) => string | undefined
  fps?: number
  /** AVD name or emulator serial to expose. Omit to expose all detected devices. */
  deviceFilter?: string
  reconnectDelays?: number[]
  /** Injectable for tests; defaults to a real macOS power assertion (no-op under vitest). */
  sleepBlocker?: SleepBlocker
  /** Credential for remote relays — sent as `Authorization: Bearer` on every relay WS (#271). */
  token?: string
  /** Handshake(연결~agent:registered) 타임아웃 ms. 기본 10초, 테스트용 주입 가능. */
  handshakeTimeoutMs?: number
  /** Lean mode (`agent.lean`): keep bundled Google apps nobody testing needs disabled. See `LeanPackages`. */
  lean?: boolean
  /** An AVD's form factor by name, for `agent:register`. Defaults to reading its config.ini (`avdConfig`). */
  avdFormFactor?: (avdName: string) => FormFactor | undefined
  /** Each run reset command's bound, in ms. `RUN_RESET_CMD_TIMEOUT_MS` by default; injectable for tests. */
  runResetCmdTimeoutMs?: number
  /** Which AVDs have had their rotation lock freed once. Beside each AVD by default (`avdRotationLockMemory`);
   *  never the real AVD directories under vitest. */
  rotationLockMemory?: RotationLockMemory
}

// `implements NetworkControlCapability` as well as `DeviceAgent`, and the clause is the whole
// point: without it the two methods are just methods, and a change to the interface reaches this
// class through nothing at all. `AgentRegistry.test.ts` once declared `implements DeviceAgent`
// while missing two members — the clause only works when something checks it, and here that is the
// compiler.
export class AndroidAgent implements DeviceAgent, NetworkControlCapability {
  private readonly adb: AdbWrapper
  private readonly appLogsDeps: SessionAppLogsDeps
  private readonly inputDeps: SessionInputDeps
  private readonly streamDeps: SessionStreamDeps
  private readonly launcher: EmulatorLauncher
  private ws: WebSocket | null = null
  private relayFeatures: RelayAgentFeature[] = []

  /** Send on the control socket, if there is one. The `?.` is the point: 66 call sites relied on a send
   *  being a no-op between reconnects, and this preserves that exactly.
   *
   *  Typed with `AgentControlOutbound`, which is why this exists — an agent's literal used to reach `ws.send`
   *  with nothing checking it, and #489/#490 are what that cost. *
 *  **The guard is not defensive tidying.** `ws.send` on anything other than OPEN takes the `sendAfterClose`
 *  path, which adds the payload to a buffer nobody will flush and neither throws nor emits — so a reply
 *  sent to a closing socket is indistinguishable from a delivered one at the call site. `reportResources`
 *  has always checked; this did not, and the boot answers this file now owes a caller are exactly the
 *  messages whose purpose is to end someone's wait.
 *
 *  The body is held character for character by `scripts/__tests__/agentSendTyped.test.mjs`, so the comment
 *  lives out here: that check strips comments and matches the body exactly, having watched three earlier
 *  drafts get bypassed by a renamed socket. */
  private sendMsg(msg: AgentControlOutbound): void {
    // Before the socket is looked at: an action whose reply cannot be sent has ended all the same.
    if ('requestId' in msg && typeof msg.requestId === 'string') this.actions.answered(msg.requestId)
    if (this.ws?.readyState !== WebSocket.OPEN) return
    this.ws.send(JSON.stringify(msg))
  }

  /** Send on a socket the caller has already established. Takes the socket **as an argument** rather than
   *  reading `this.ws`, and that is deliberate: the call sites that use it sit behind an entry guard
   *  (`if (!this.ws) return`), and today deleting one of those guards is a compile error. Reading
   *  `this.ws` here — or asserting it with `!` — would make the guard optional to the compiler and turn
   *  its removal into a runtime `TypeError` instead. It also serves the `agent:register` send, which runs
   *  inside `onopen` on a local socket. */
  private sendOn(ws: WebSocket, msg: AgentControlOutbound): void {
    ws.send(JSON.stringify(msg))
  }
  private deviceStates = new Map<string, DeviceState>()
  private readonly actions = new ActionClock()
  /** The relay takes `capture:landed` (#1214): said at registration, as `device-updates` is. */
  private relayTakesLandings = false
  /** The relay takes `capture:missed`, said the same way. */
  private relayTakesMissed = false
  private readonly appUnderTest = new AppUnderTest()
  // Holds a macOS power assertion while connected so the host doesn't idle-throttle the
  // emulator (its software H.264 encoder starves badly when the Mac idles). No-op off macOS.
  private readonly sleepBlocker: SleepBlocker
  /** What the next "relay disconnected" line reports: when the relay last pinged, and the socket's last error. */
  private lastPingAt: number | null = null
  private lastSocketError: string | undefined
  private releaseStallWatch: (() => void) | null = null
  private relayUrl: string | null = null
  private resourcesTimer: ReturnType<typeof setInterval> | null = null
  private resourcesInFlight: WebSocket | null = null
  private readonly resources = createResourceSampler()
  private _stopping = false
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private _reconnectAttempt = 0

  private readonly offeredDevices: OfferedDevices
  private readonly networkRequests: NetworkRequests
  private readonly clipboard: DeviceClipboard
  private readonly typer: TextTyper
  private readonly settled: SettledDisplay
  private readonly screenReads: ScreenReads
  private readonly keys: KeyPresses
  private readonly gboard: GboardLanguage
  private readonly reconnectDelays: number[]
  private readonly token?: string
  private readonly handshakeTimeoutMs: number
  private readonly runResetCmdTimeoutMs: number
  private readonly dataClear: AppDataClear
  private readonly hostMute = new HostMute()
  private readonly builds: BuildInstaller
  private readonly installer: AppInstaller
  private readonly appLauncher: AppLauncher
  private readonly runReset: RunReset
  private readonly observation: AppObservation
  private readonly deviceLean: DeviceLean
  /** Re-reads the device list for a relay that takes `agent:devices` (#1085). */
  private readonly deviceWatcher: DeviceListWatcher
  private readonly rotation: DeviceRotation
  private readonly postures: DevicePostures
  /** How long a shutdown whose kill failed watches for the emulator to finish exiting. A field so tests can
   *  shorten it — see `handleDeviceShutdown` for why it waits at all. */
  private shutdownSettleMs = 3_000

  constructor(options: AndroidAgentOptions = {}, adb?: AdbWrapper) {
    this.adb = adb ?? new AdbWrapper()
    this.appLogsDeps = {
      adb: this.adb,
      watch: options.appLogWatchDeps ?? {
        spawn: process.env.VITEST ? ((() => { throw new Error('no app log watch under test') }) as unknown as typeof spawn) : spawn,
        adbPath: getAdbPath,
      },
      send: (message) => this.sendMsg(message),
      canSend: () => this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < APP_LOG_SOCKET_BUFFER_LIMIT,
    }
    this.launcher = new EmulatorLauncher()
    this.token = options.token
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 10_000
    this.runResetCmdTimeoutMs = options.runResetCmdTimeoutMs ?? RUN_RESET_CMD_TIMEOUT_MS
    this.dataClear = new AppDataClear({ adb: this.adb, waitMs: this.runResetCmdTimeoutMs, send: (m) => this.sendMsg(m) })
    this.builds = new BuildInstaller({ adb: this.adb, relayUrl: () => this.relayUrl, owns: (deviceId) => this.ownedDevices.has(deviceId) })
    this.installer = new AppInstaller({ builds: this.builds, dataClear: this.dataClear, app: this.appUnderTest, send: (m) => this.sendMsg(m) })
    this.appLauncher = new AppLauncher({
      adb: this.adb, dataClear: this.dataClear, app: this.appUnderTest,
      relayTakesLogs: () => this.relayFeatures.includes('app-logs'), send: (m) => this.sendMsg(m),
    })
    this.observation = new AppObservation({
      adb: this.adb, app: this.appUnderTest, send: (m) => this.sendMsg(m),
      relayTakes: () => ({ landings: this.relayTakesLandings, missed: this.relayTakesMissed }),
    })
    this.deviceLean = new DeviceLean(options.lean ?? false, this.adb)
    this.settled = new SettledDisplay(this.adb)
    this.screenReads = new ScreenReads({ adb: this.adb, actions: this.actions, send: (m) => this.sendMsg(m) })
    this.keys = new KeyPresses(this.adb)
    this.inputDeps = {
      adb: this.adb, keys: this.keys, observation: this.observation,
      isBooted: (deviceId) => this.isBooted(deviceId), send: (message) => this.sendMsg(message),
    }
    this.gboard = new GboardLanguage({ adb: this.adb, send: (m) => this.sendMsg(m) })
    this.typer = new TextTyper({ adb: this.adb, send: (m) => this.sendMsg(m) })
    this.clipboard = new DeviceClipboard({ adb: this.adb, send: (m) => this.sendMsg(m) })
    this.networkRequests = new NetworkRequests({
      adb: this.adb, session: (sessionId) => this.deviceStates.get(sessionId), send: (m) => this.sendMsg(m),
    })
    this.offeredDevices = new OfferedDevices({
      filter: options.deviceFilter,
      formFactorOf: options.avdFormFactor ?? ((name) => formFactorOf(name)),
      // Never the developer's real AVDs under vitest: a suite's expectations would follow whatever images this Mac has.
      osVersionOf: options.avdOsVersion ?? (process.env.VITEST ? () => undefined : (name) => osVersionOf(name)),
    })
    // `peekDevices`, not `listDevices`: the re-read must not sync the serial map a boot is relying on.
    this.deviceWatcher = new DeviceListWatcher({
      read: async () => this.offeredDevices.offer(await this.adb.peekDevices(), false),
      send: (devices) => { if (this.ws) this.sendOn(this.ws, { type: 'agent:devices', devices }) },
      onReadError: (e) => logger.debug(`device list re-read failed, trying again later: ${e instanceof Error ? e.message : String(e)}`),
      intervalMs: options.deviceRereadMs,
    })
    this.rotation = new DeviceRotation({
      adb: this.adb,
      lock: options.rotationLockMemory
        ?? (process.env.VITEST ? { freed: () => true, markFreed: () => {}, forget: () => {} } : avdRotationLockMemory),
    })
    this.runReset = new RunReset({
      adb: this.adb, dataClear: this.dataClear, clipboard: this.clipboard, network: this.networkRequests, rotation: this.rotation,
      session: (sessionId) => this.deviceStates.get(sessionId), cmdTimeoutMs: this.runResetCmdTimeoutMs,
    })
    this.postures = new DevicePostures({
      adb: this.adb,
      settled: this.settled,
      rotation: this.rotation,
      liveSession: (deviceId) => [...this.deviceStates.values()].find((s) => s.deviceId === deviceId && s.boots.booted) ?? null,
      send: (message) => this.sendMsg(message),
    })
    this.streamDeps = {
      adb: this.adb, rotation: this.rotation, postures: this.postures,
      connect: () => new WebSocket(this.relayUrl!, this.wsClientOptions()), send: (message) => this.sendMsg(message),
    }
    this.reconnectDelays = options.reconnectDelays ?? [1000, 2000, 4000, 8000, 16000, 30000]
    // No-op under vitest so the suite never spawns real `caffeinate` processes.
    this.sleepBlocker = options.sleepBlocker ?? (process.env.VITEST ? { acquire() {}, release() {} } : createSleepBlocker())
  }

  /**
   * **The one entry point that still takes the first registered session, and that is a decision.**
   *
   * Every other session-less member goes through `soleLiveOrNone` and refuses when the choice is
   * ambiguous (#617). This one does not, for the reason #617 gives itself: reading and writing are
   * not the same risk. The worst case here is answering about the wrong device; there it is taking
   * someone else's device off the network while they are using it.
   *
   * It also answers *before* any device is chosen — it is what an agent reports about itself — so a
   * refusal would turn "which session am I on" into an error on a healthy multi-device Mac.
   * `IOSAgent.sessionId` is identical, deliberately.
   */
  get sessionId(): string | null {
    const first = this.deviceStates.values().next().value
    return first?.sessionId ?? null
  }

  async connect(relayUrl: string): Promise<void> {
    this._stopping = false
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null }
    this.relayUrl = relayUrl
    const offered = this.offeredDevices.offer(await this.adb.listDevices(), true)

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(relayUrl, this.wsClientOptions())
      let registered = false

      // 등록 응답이 영영 오지 않는 행 방지 — 시간 내 미등록이면 끊고 reject (#271)
      const timer = setTimeout(() => {
        ws.terminate()
        reject(new PlatformError(`relay handshake timed out after ${this.handshakeTimeoutMs}ms (${relayUrl})`))
      }, this.handshakeTimeoutMs)

      ws.once('open', () => {
        disableNagle(ws)
        this.sendOn(ws, {
          type: 'agent:register',
          platform: 'android',
          // Lets a viewer tell a clipboard-capable agent from one that predates the
          // feature, instead of inferring it from silence. See agent-core AgentCapability.
          capabilities: AGENT_CAPABILITIES,
          agentId: getMachineId(),
          agentName: os.hostname(),
          devices: offered,
        })
      })

      ws.once('message', (data) => {
        let msg: { type?: string; registeredSessions?: unknown; features?: unknown }
        try {
          msg = JSON.parse(data.toString())
        } catch {
          // malformed 첫 프레임이 핸들러 밖으로 throw되면 connect()가 reject 없이 행된다 (#272)
          clearTimeout(timer)
          ws.terminate()
          reject(new PlatformError('relay sent a malformed handshake response'))
          return
        }
        if (msg.type === 'agent:registered') {
          registered = true
          this.relayFeatures = Array.isArray(msg.features)
            ? msg.features.filter(
                (feature: unknown): feature is RelayAgentFeature =>
                  feature === 'device-updates' || feature === 'app-logs' || feature === 'app-log-watch'
              )
            : []
          clearTimeout(timer)
          this.ws = ws
          this.sleepBlocker.acquire() // idempotent across reconnects
          this.initDeviceStates(
            msg.registeredSessions as Array<{ deviceId: string; sessionId: string }>,
          )
          ws.on('message', (d) => {
            try {
              const m = JSON.parse(d.toString()) as { type?: unknown; sessionId?: unknown; added?: unknown; removed?: unknown }
              // The one relay message that names no session: it is about the device list as a whole.
              if (m.type === 'agent:devices-applied') {
                const applied = m as AgentDevicesApplied
                this.applyDevices(applied.added ?? [], applied.removed ?? [])
                return
              }
              // Every type `handleRelayMessage` dispatches is session-scoped, and the relay resolves the
              // session before forwarding — so a message without one did not come from that path. Rejecting
              // it here is what lets the dispatcher declare `sessionId: string` instead of threading an
              // optional through 30 sends and asserting it with `!` at each one.
              if (typeof m.type !== 'string' || typeof m.sessionId !== 'string') return
              this.handleRelayMessage(m as { type: string; sessionId: string; requestId?: string; payload?: unknown })
            } catch { /* ignore malformed */ }
          })
          void this.reportResources()
          // periodic: resources
          this.resourcesTimer = setInterval(() => { void this.reportResources() }, RESOURCE_REPORT_INTERVAL_MS)
          // Only a relay that said it takes `agent:devices`; see the same line in IOSAgent.
          if (Array.isArray(msg.features) && msg.features.includes('device-updates')) this.deviceWatcher.start(offered)
          // A relay from before #1214 logs every `capture:landed` as unknown: sent only to one that said it takes them.
          this.relayTakesLandings = Array.isArray(msg.features) && msg.features.includes('touch-landings')
          this.relayTakesMissed = Array.isArray(msg.features) && msg.features.includes('touch-missed')
          this.lastPingAt = null
          this.lastSocketError = undefined
          ws.on('ping', () => { this.lastPingAt = Date.now() })
          // After registration the handshake's `once('error', reject)` lands on a settled promise, so the
          // code (ETIMEDOUT, ECONNRESET…) was dropped. It is the network half of the disconnect line.
          ws.on('error', (e: NodeJS.ErrnoException) => { this.lastSocketError = e.code ?? e.message })
          // `now` is taken here, at the close, not when the warning prints: the cleanup in between can run
          // work that holds the event loop and would inflate the ping age.
          ws.on('close', (code, reason) => this._scheduleReconnect({
            code, reason: reason.toString(), errorCode: this.lastSocketError, lastPingAt: this.lastPingAt, now: Date.now(),
          }))
          this.releaseStallWatch ??= acquireLoopStallWatch()
          resolve()
        } else {
          clearTimeout(timer)
          ws.close()
          reject(new PlatformError(`Unexpected message during handshake: ${msg.type}`))
        }
      })

      // 등록 전의 정상 close(예: 릴레이의 1008 인증 거절)는 'error' 없이 도착한다.
      // 사유를 살려 reject해야 무한 대기(스피너 행)가 아니라 진단 가능한 실패가 된다 (#271).
      ws.once('close', (code, reason) => {
        if (registered) return
        clearTimeout(timer)
        const reasonText = reason.toString()
        reject(new PlatformError(
          `relay closed the connection during handshake (code=${code}${reasonText ? `: ${reasonText}` : ''})`,
        ))
      })

      ws.once('unexpected-response', (_req, res) => {
        clearTimeout(timer)
        ws.terminate()
        reject(new PlatformError(`relay rejected the WebSocket upgrade (HTTP ${res.statusCode})`))
      })

      ws.once('error', (e) => { clearTimeout(timer); reject(e) })
    })
  }

  /** The relay made sessions for devices that appeared and removed the ones for devices that left (#1085). A removed
   *  session had nobody on it, so its state is retired as a reconnect retires it. */
  private applyDevices(added: Array<{ deviceId: string; sessionId: string }>, removed: Array<{ deviceId: string; sessionId: string }>): void {
    for (const { sessionId } of removed) {
      const state = this.deviceStates.get(sessionId)
      if (!state) continue
      state.boots.retire('shut-down')
      this.cleanupDeviceState(state)
      this.deviceStates.delete(sessionId)
    }
    this.initDeviceStates(added.filter(({ sessionId }) => !this.deviceStates.has(sessionId)))
  }

  private initDeviceStates(
    registeredSessions: Array<{ deviceId: string; sessionId: string }>,
  ): void {
    registeredSessions.forEach(({ deviceId, sessionId }) => {
      const boots = new SessionBoots()
      const backend = new SessionBackend()
      const screen = new SessionScreen({
        sessionId, adb: this.adb, settled: this.settled, backend, booted: () => boots.booted, send: (m) => this.sendMsg(m),
      })
      const audio = new SessionAudio({ deviceId, boots }, this.hostMute)
      const current = () => this.deviceStates.get(sessionId) === state
      const state: DeviceState = {
        sessionId,
        deviceId,
        boots,
        appLogs: new SessionAppLogs({
          sessionId, deviceId, booted: () => boots.booted, current,
        }, this.appLogsDeps),
        backend,
        screen,
        input: new SessionInput({ sessionId, deviceId, boots, backend, screen }, this.inputDeps),
        network: {},
        stream: new SessionStream({ sessionId, deviceId, boots, backend, screen, audio, current }, this.streamDeps),
        audio,
      }
      this.deviceStates.set(sessionId, state)
    })
  }

  disconnect(): void {
    this.relayFeatures = []
    this._stopping = true
    if (this._reconnectTimer) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null }
    if (this.resourcesTimer) { clearInterval(this.resourcesTimer); this.resourcesTimer = null }
    this.deviceWatcher.stop()
    void this.adb.stopFocusedServers()
    for (const state of this.deviceStates.values()) {
      state.boots.retire('relay-lost')
      this.cleanupDeviceState(state)
    }
    this.deviceStates.clear()
    this.sleepBlocker.release()
    this.releaseStallWatch?.()
    this.releaseStallWatch = null
    this.ws?.close()
    this.ws = null
    this.relayUrl = null
  }

  /** `loss` is absent when a reconnect attempt failed: there is no close to describe, only a retry. */
  private _scheduleReconnect(loss?: RelayLoss): void {
    if (this._stopping) return
    if (this.resourcesTimer) { clearInterval(this.resourcesTimer); this.resourcesTimer = null }
    this.deviceWatcher.stop()
    for (const state of this.deviceStates.values()) {
      // **Invalidate any boot still in flight, which this agent did not do until now.** The map is dropped
      // just below, but a `handleDeviceBoot` awaiting the emulator holds its own reference and
      // would still be the latest — so it ran to completion against a state nobody owns, standing up a video
      // stream and sending `device:ready` for a session that no longer exists. iOS has invalidated here
      // since its helper-leak fix; the two agents disagreed about the same user action (losing the relay
      // mid-boot), which is the asymmetry the invariant table for #526 was written to surface.
      state.boots.retire('relay-lost')
      this.cleanupDeviceState(state)
    }
    this.deviceStates.clear()
    this.ws = null

    const delays = this.reconnectDelays
    const delay = delays[Math.min(this._reconnectAttempt, delays.length - 1)]
    this._reconnectAttempt++
    logger.warn(loss
      ? `relay disconnected (${describeRelayLoss(loss)}) — reconnecting in ${delay / 1000}s (attempt ${this._reconnectAttempt})`
      : `reconnecting in ${delay / 1000}s (attempt ${this._reconnectAttempt})`)

    // periodic: relay-reconnect
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null
      if (this._stopping || !this.relayUrl) return
      this.connect(this.relayUrl).then(() => {
        this._reconnectAttempt = 0
        logger.info('reconnected to relay')
      }).catch((e) => {
        // 실패 원인을 남겨야 인증 거절(1008)과 네트워크 장애를 구분할 수 있다 (#271)
        logger.warn(`reconnect failed: ${e instanceof Error ? e.message : String(e)}`)
        this._scheduleReconnect()
      })
    }, delay)
  }

  /** Samples off the event loop, then reports. One sample at a time per socket, so a slow one (bounded by its
   *  1 s timeout) is not stacked by the next tick; keyed by socket, so a reconnect is not skipped behind the
   *  old socket's sample. Slots and the clock are read after the sample, when the report leaves. */
  private async reportResources(): Promise<void> {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN || this.resourcesInFlight === ws) return
    this.resourcesInFlight = ws
    try {
      const [{ memUsedMB, memTotalMB }, memoryPressure] = await Promise.all([
        this.resources.getMemoryUsage(),
        this.resources.getMemoryPressure(),
      ])
      // A reconnect while sampling replaced the socket: this report has nowhere to go.
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      const bootedCount = Array.from(this.deviceStates.values()).filter((s) => s.backend.hasVideo).length
      const slotsTotal = this.deviceStates.size
      this.sendOn(ws, {
        type: 'agent:resources',
        resources: {
          cpuPercent: this.resources.getCpuPercent(),
          memUsedMB,
          memTotalMB,
          slotsAvailable: Math.max(0, slotsTotal - bootedCount),
          slotsTotal,
          reportedAt: Date.now(),
          memoryPressure,
        },
      })
    } finally {
      if (this.resourcesInFlight === ws) this.resourcesInFlight = null
    }
  }

  /** Does not retire the session's boots: a boot calls this itself, and would make itself stale. */
  private cleanupDeviceState(state: DeviceState): void {
    state.appLogs.stop()
    this.observation.stop(state.deviceId)
    state.screen.stopWatching()
    const serial = this.adb.getSerial(state.deviceId)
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

  // ── PosturableAgent ────────────────────────────────────────────────────────
  // Android exposes postures through `cmd device_state`. Ordering and labelling live in
  // `postures.ts`, and the rest in `DevicePostures`.

  async listPostures(deviceId: string): Promise<DevicePosture[]> {
    return this.postures.listPostures(deviceId)
  }

  async getPosture(deviceId: string): Promise<DevicePosture | null> {
    return this.postures.getPosture(deviceId)
  }

  async setPosture(deviceId: string, postureId: string): Promise<void> {
    return this.postures.setPosture(deviceId, postureId)
  }

  private sendDeviceInfo(state: DeviceState, device: Device): void {
    // `readyState`, not presence: this runs mid-boot, and a socket that closed since the entry guard
    // takes the payload into a buffer nobody flushes while `device:ready` is dropped by `sendMsg`'s own
    // check — leaving the caller with neither the data nor an answer.
    if (this.ws?.readyState !== WebSocket.OPEN) return
    this.sendOn(this.ws, {
      type: 'session:deviceInfo',
      sessionId: state.sessionId,
      payload: {
        deviceName: device.name,
        osVersion: device.osVersion ?? '',
      },
    })
  }

  // Port to launch the emulator with (`-grpc <port>`, unsecured localhost). A plain `-grpc` endpoint
  // is unsecured; without it the emulator opens its DEFAULT gRPC port with token auth, which our
  // unauthenticated client can't use. Launches are always AVDs (emulators), so default to gRPC
  // unless explicitly forced to scrcpy. undefined = don't open gRPC.
  // Ports reserved between pick() and the emulator actually binding them — avoids two concurrent
  // boots racing onto the same port before either emulator has claimed it.
  private pendingGrpcPorts = new Set<number>()

  // A FREE gRPC port for a new emulator. Each emulator must get its own port — a shared fixed 8554
  // makes a second emulator collide and every session ends up streaming the first emulator (#stream-bleed).
  private async pickFreeGrpcPort(): Promise<number> {
    const base = Number(process.env.TAPFLOW_ANDROID_GRPC_PORT) || 8554
    for (let p = base; p < base + 200; p += 2) { // emulators conventionally use even ports
      if (this.pendingGrpcPorts.has(p)) continue
      // Reserve before the async probe so two concurrent boots can't both claim the same port.
      this.pendingGrpcPorts.add(p)
      let free = false
      try {
        free = await isTcpPortFree(p)
        if (free) return p
      } finally {
        if (!free) this.pendingGrpcPorts.delete(p)
      }
    }
    throw new PlatformError('No free gRPC port available for the emulator')
  }

  // 원격 릴레이는 PAT 인증을 요구한다 (#271) — control/stream WS 모두 같은 토큰을 쓴다.
  private wsClientOptions(): { headers?: Record<string, string>; rejectUnauthorized?: boolean } {
    const opts: { headers?: Record<string, string>; rejectUnauthorized?: boolean } = {}
    if (this.token) opts.headers = { authorization: `Bearer ${this.token}` }
    // All-in-one (tapflow start): the relay's domain cert won't match wss://localhost, but localhost
    // never leaves the machine so MITM is impossible — accept it. External relays keep verification.
    if (this.relayUrl && isLocalhostWss(this.relayUrl)) opts.rejectUnauthorized = false
    return opts
  }

  /** Answer a boot this agent has stopped running. Called at every point that abandons one.
   *
   *  **Only when a correlator exists**, which is the same rule the input path settled on (#489): a reply
   *  nobody is waiting for is not an answer, and the dashboard reports every *uncorrelated*
   *  `device:boot-error` as a failure — deliberately, since this agent's own dead-stream report
   *  (`SessionStream.restart`) has no id it could carry (#426). So sending one for a boot with no correlator
   *  would put an error toast on a tester's screen for a device that is booting normally. */
  private abandonBoot(state: DeviceState, boot: RunningBoot, sessionId: string, requestId?: string): void {
    const reason = boot.takeAbandonReason()
    // **A state the agent has stopped holding cannot be answered, and trying is worse than silence.**
    // `relay-lost` retires a boot by dropping the whole map, so by the time the parked `await` resumes this
    // `state` is an object nobody is registered against — and whether the socket is back yet decides
    // between dropping the reply and sending it to a *new* relay naming a session id it has never heard
    // of. Neither is an answer, and which one happens is a race between a poll interval and a backoff.
    if (this.deviceStates.get(sessionId) !== state) {
      logger.warn(`boot for ${sessionId} abandoned (${reason}) after the session was dropped — nothing to answer`)
      return
    }
    if (!requestId) {
      logger.warn(`boot for ${sessionId} abandoned (${reason}) with no requestId — nothing to answer`)
      return
    }
    this.sendMsg({ type: 'device:boot-error', sessionId, requestId, message: bootAbandonMessage(reason) })
  }

  // `requestId` is a parameter, never a field on `state`: `SessionBoots` numbers boots because two overlap,
  // and a correlator hoisted onto shared state would answer the first request with the second's id.
  // Optional because the relay's idle timer boots nothing — but every *browser* boot carries one.
  private async handleDeviceBoot(sessionId: string, avdId: string, fullErase = false, tier?: { secureContext: boolean; external: boolean }, requestId?: string, runReset?: RunResetRequest, observeTouches = false): Promise<void> {
    const state = this.deviceStates.get(sessionId)
    // Split, because the two halves are not the same kind of nothing. No open control channel means the
    // answer itself has nowhere to go, so this is the one abandonment that stays silent — and the caller
    // learns from the relay instead, which declares the agent away and terminates the session. A missing
    // `state` is answerable and now answered (#489's reasoning, on the boot path).
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (!state) {
      if (requestId) this.sendMsg({ type: 'device:boot-error', sessionId, requestId, message: BOOT_NO_SESSION_STATE })
      return
    }
    // The device is the session's, never the frame's (GHSA-5vwh-v5pm-gjc2). The relay checks the same; this holds when it
    // is older than that check, or loses it. Before anything below: a refusal must leave the session's own boot and
    // stream alone. No answer without a correlator, as an uncorrelated boot-error reads as a dead stream.
    if (avdId !== state.deviceId) {
      logger.warn(`refused a boot of another device through the session of ${state.deviceId}`)
      if (requestId) this.sendMsg({ type: 'device:boot-error', sessionId, requestId, message: BOOT_OTHER_DEVICE })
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
      this.cleanupDeviceState(state)
      state.stream.forViewer(tier)
      this.sendOn(ws, { type: 'device:booting', sessionId })
      const avdName = avdId.replace(/^avd:/, '')
      const devices = await this.adb.listDevices()
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }

      const target = devices.find((d) => d.id === avdId)
      if (!target) throw new PlatformError(`Device not found: ${avdId}`)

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
      const emulator = fullErase ? probeEmulator(avdName) : { state: 'gone' as const }
      if (emulator.state === 'unknown') {
        throw new PlatformError(
          `Could not tell whether emulator "${avdName}" was already running (process lookup ` +
          'unavailable), so Full reset was not attempted.',
        )
      }
      if (emulator.state === 'running') {
        const serial = this.adb.getSerial(avdId)
        if (serial) {
          await this.adb.shutdown(serial).catch((e: unknown) => {
            // Best effort, as on the shutdown path: the emulator may already be going down. The
            // wait below is what decides whether we may launch, not this call's success.
            logger.warn('emu kill before wipe failed (already gone?):', (e as Error).message)
          })
          this.adb.clearSerial(avdId)
      this.ownedDevices.delete(avdId)
        } else {
          // Live process, no console to ask. Safe here and only here — the data a hard stop could
          // damage is about to be wiped.
          stopEmulatorProcess(avdName)
        }
        // Throws if it is still up at the deadline, which the outer catch turns into
        // `device:boot-error`. Launching anyway would report a Full reset that never happened.
        await this.launcher.waitForExit(avdName)
        // The stop and the wait are both awaits, so a newer boot may have overtaken us. Without
        // this the superseded boot goes on to wipe a device the tester has since re-picked with the
        // toggle off — the erase-with-no-click #439 exists to prevent, on the platform where it
        // would be silent.
        if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      }

      // `|| fullErase`: the branch above left the device down on purpose, and the reading in
      // `target` predates it.
      // Whether this call started the emulator. Lean mode is applied only then; see `reconcileLean`.
      let launched = false
      if (target.status !== 'booted' || fullErase) {
        // One unique gRPC port per emulator (undefined when forced to scrcpy → no `-grpc`).
        const grpcPort = scrcpyForced() ? undefined : await this.pickFreeGrpcPort()
        // The port probe is an await, and the launch below is destructive now that it can carry
        // `-wipe-data`. A `device:shutdown` landing in that gap used to reach a harmless relaunch;
        // it would now bring the device back *erased* seconds after the tester asked for it to stop.
        if (boot.isStale()) {
          if (grpcPort !== undefined) this.pendingGrpcPorts.delete(grpcPort)
          this.abandonBoot(state, boot, sessionId, requestId)
          return
        }
        state.stream.launchedOn(grpcPort ?? null)
        try {
          this.launcher.launch(avdName, grpcPort, { audio: audioEnabled(), wipeData: fullErase })
          const serial = await this.launcher.findSerial(avdName)
          if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
          await this.launcher.waitForBoot(serial)
          if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
          this.adb.setSerial(avdId, serial)
          this.ownedDevices.add(avdId)
          launched = true
        } finally {
          // The emulator now holds the port (or boot failed) — drop the reservation either way.
          if (grpcPort !== undefined) this.pendingGrpcPorts.delete(grpcPort)
        }
      }

      const refreshed = await this.adb.listDevices()
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      // **Before the device is described or declared ready** (#611) — `device:booting` has gone out already. `target` was read before this boot waited on anything,
      // and a Full reset another boot began can have stopped the emulator since — adb still listed it
      // as up, so this boot skipped the launch. Without a serial there is no stream to start, and the
      // boot used to answer `device:ready` for one. The emulator is really down, so a retry launches it.
      if (!this.adb.getSerial(avdId)) throw new PlatformError(EMULATOR_GONE)
      const refreshedDevice = refreshed.find((d) => d.id === avdId) ?? target

      this.sendDeviceInfo(state, { ...refreshedDevice, status: 'booted' } as Device)

      const streamWs = await state.stream.open()
      if (boot.isStale()) {
        streamWs.close()
        this.abandonBoot(state, boot, sessionId, requestId)
        return
      }

      // A boot that brought the emulator up, or a run (which replays from the same orientation every time), stands
      // its body up; any other joins it where it is held.
      await state.stream.start(streamWs, () => !boot.isStale(), { restart: false, upright: launched || runReset !== undefined })
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      // After the stream, which is what opens the gRPC client the clipboard goes through; before the ready, since the
      // run installs its app after it and the report rides on it.
      const runResetReport = runReset ? await this.runReset.reset(state, runReset, boot.isStale) : undefined
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      await this.dataClear.lateClears(state.deviceId)
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      // Clear a network condition the last session left behind (#607), **before the ready**: whoever booted the device
      // launches its app on that ready, and airplane mode going off a moment later started the app offline (#1552).
      //
      // At boot rather than at teardown, because airplane mode lives in the AVD's userdata and outlives `emu kill` — and
      // a session that ended in a crash, a closed terminal or `dev:down` never reaches a teardown path at all. Clearing
      // on the way up survives however the last one died; clearing on the way out only works when someone was there.
      await this.networkRequests.clearAtBoot(state, boot.isStale)
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      state.screen.sendChrome()
      void this.postures.report(state)
      state.boots.booted = true
      // What each touch hits, while this person is recorded or an MCP client armed it — decided at the boot for a
      // person, as iOS: turning capturing on mid-session is observed from the next boot. An MCP client arms a running
      // device with `capture:observe`. The stream's teardown (`cleanupDeviceState`) ends it.
      this.observation.boot(avdId, observeTouches)
      this.sendMsg({ type: 'device:ready', sessionId, requestId, payload: { deviceId: avdId, cold: launched, ...(runResetReport ? { runReset: runResetReport } : {}) } })
      state.appLogs.resumeWatch()
      this.networkRequests.reportReady(avdId, sessionId, boot.isStale)
      // At boot for the same reason, and after `device:ready` because it is never the boot's job:
      // a device that cannot be reconciled is logged and tried again next boot.
      void this.deviceLean.reconcile(state.deviceId, boot.isStale, launched)
    } catch (e) {
      if (boot.isStale()) { this.abandonBoot(state, boot, sessionId, requestId); return }
      const message = e instanceof Error ? e.message : String(e)
      logger.error('boot failed:', message)
      this.sendMsg({ type: 'device:boot-error', sessionId, requestId, message })
    } finally {
      boot.end()
    }
  }

  /**
   * The AVDs **this agent launched**, which is not the same as the ones `adb` can see.
   *
   * `AdbWrapper.serialMap` is synced from `adb devices` on every `listDevices()`, so it holds a
   * developer's own emulator as readily as tapflow's. Written here at the two places tapflow starts
   * one and cleared at the three where it stops one — the same shape and the same purpose as
   * `IOSAgent.ownedDevices`, which exists because that platform hit this first: its
   * `soleDeviceState` comment records a version that counted every booted simulator and "made all
   * the callers above refuse with '2 booted devices' on the common two-simulator desk".
   */
  private readonly ownedDevices = new Set<string>()

  /**
   * **Answers rather than throwing when the device cannot do it**, which is what
   * `NetworkControlCapability` declares — the return type can express `available: false`, and a
   * device that does not support this is not a caller error.
   *
   * A device that is not booted still throws: there is no state to describe.
   */
  async setNetworkOffline(offline: boolean): Promise<NetworkStatePayload> {
    // **The write #617 was filed about.** This took the first-registered session, so on an agent
    // holding several it took *someone else's* device off the network while they were testing on it.
    const { state } = this.soleLive()
    const payload = await this.networkRequests.switch(state, offline)
    if (payload === null) throw new PlatformError('No booted device — boot one before changing its network.')
    return payload
  }

  async networkState(): Promise<NetworkStatePayload> {
    const live = this.soleLive()
    // A device never observed whose read now fails answers `NetworkUnobserved`, where this used to
    // throw because the payload had no way to say "not known" (#667). The capability promises an
    // answer for a device that is there; an absent device still throws, from `soleLive`.
    return this.networkRequests.read(live.state, live.serial)
  }

  private async handleDeviceShutdown(sessionId: string, avdId: string, requestId?: string): Promise<void> {
    const state = this.deviceStates.get(sessionId)
    if (!state) {
      // Answered only when someone asked: nothing was attempted, and the idle timer's id-less shutdown has no
      // waiter to tell. A failure below is answered either way — `requestId` is optional on `device:shutdown`,
      // so an id-less sender that is waiting can only learn of the failure this way (protocol/AGENTS.md,
      // 「The sender must hold the session」).
      if (requestId) this.sendMsg({ type: 'device:shutdown-error', sessionId, requestId, message: SHUTDOWN_NO_SESSION_STATE })
      return
    }
    // As `handleDeviceBoot`, but answered either way: the relay's own id-less shutdowns always name the session's device,
    // so this one came from a client, and the relay took it for a shutdown under way until it hears otherwise.
    if (avdId !== state.deviceId) {
      logger.warn(`refused a shutdown of another device through the session of ${state.deviceId}`)
      this.sendMsg({ type: 'device:shutdown-error', sessionId, requestId, message: SHUTDOWN_OTHER_DEVICE })
      return
    }

    state.boots.retire('shut-down')
    const overtaken = state.boots.staleAfterRestart()
    this.cleanupDeviceState(state)

    // **A failed kill is judged by the process table, not assumed benign** (#455). It used to be logged as
    // "already gone?" and answered done — often right, and exactly why the case where it was wrong stayed
    // invisible: a caller told the device was off while the emulator kept running. No serial at all used to
    // skip the kill and answer done the same way; an adb server restart or an emulator still coming up
    // reaches it. Nothing is signalled here — a hard stop is Full reset's, where the data is about to go.
    const serial = this.adb.getSerial(avdId)
    let killFailure: string | null = serial ? null : 'adb has no console for it'
    if (serial) {
      await this.adb.shutdown(serial).catch((e: unknown) => {
        killFailure = (e as Error).message
      })
    }
    if (killFailure !== null) {
      const probe = await this.settledProbe(avdId.replace(/^avd:/, ''))
      // **A boot may have started during the probe** — a tester pressing Back mid-boot and re-picking the
      // device inside the window. Its emulator is not ours to report on, and a late done would tell the
      // relay the device is down in the middle of that boot. The asker still gets an answer; nothing else.
      if (overtaken() || this.deviceStates.get(sessionId) !== state) {
        if (requestId) {
          this.sendMsg({ type: 'device:shutdown-error', sessionId, requestId, message: 'A boot started before the shutdown could be confirmed, so it was not completed.' })
        }
        return
      }
      if (probe !== 'gone') {
        logger.warn(`emu kill failed and the emulator is ${probe === 'running' ? 'still running' : 'unaccounted for'}:`, killFailure)
        // The stream is already torn down above, so the device may be up with nothing coming from it — and
        // it is still ours, which is why the serial and ownership are kept.
        this.sendMsg({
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
    if (serial) this.adb.clearSerial(avdId)
    this.ownedDevices.delete(avdId)
    // The next emulator launched can take the port. Unless a newer boot is under way: the port is that one's then.
    if (!overtaken()) state.stream.launchedOn(null)
    this.sendMsg({
      type: 'device:shutdown-done',
      sessionId,
      requestId,
      payload: { deviceId: avdId },
    })
  }

  /** `probeEmulator`, asked until it says `gone` or `shutdownSettleMs` passes. **Asked more than once
   *  because the usual reason `emu kill` fails is benign**: adb has already let go of an emulator qemu is
   *  still tearing down, so one look straight after the failure reads it as running. Not `waitForExit`,
   *  whose deadline is sized for a boot. */
  private async settledProbe(avdName: string): Promise<'running' | 'gone' | 'unknown'> {
    const deadline = Date.now() + this.shutdownSettleMs
    for (;;) {
      const { state } = probeEmulator(avdName)
      // Only `running` can change in the window; `unknown` is a missing or failing pgrep, and stays so.
      if (state !== 'running' || Date.now() >= deadline) return state
      await new Promise((r) => setTimeout(r, Math.min(250, this.shutdownSettleMs)))
    }
  }

  /** The correlator on an input an ack answers, or `null` if the frame cannot be attributed.
   *
   *  A local capture rather than a guard at the top of the dispatcher: a guard there would not narrow
   *  `msg.requestId` inside the case, so the shortest way to satisfy the reply's required field would be
   *  `msg.requestId!` — the assertion removed from `open-url` and then from clipboard. Inbound is
   *  unvalidated (#444) and `mcp-server`'s tool schemas are bare `z.string()`, so `''` is reachable. */
  private correlatorOf(msg: { type: string; requestId?: string }): string | null {
    if (typeof msg.requestId === 'string' && msg.requestId !== '') return msg.requestId
    logger.warn(`${msg.type} without a usable requestId — dropped, its ack could not be attributed`)
    return null
  }

  private async isBooted(deviceId: string): Promise<boolean> {
    try {
      const devices = await this.adb.listDevices()
      return devices.find((d) => d.id === deviceId)?.status === 'booted'
    } catch { return false }
  }

  private handleRelayMessage(msg: { type: string; sessionId: string; requestId?: string; payload?: unknown }): void {
    const acted = this.deviceStates.get(msg.sessionId)
    if (acted) this.actions.received(acted.deviceId, msg.type, msg.requestId)
    switch (msg.type) {
      case 'device:boot': {
        const { deviceId, resetMode, secureContext, external, runReset, observed, touchObservations } = msg.payload as { deviceId: string; resetMode?: 'app-only' | 'full-erase'; secureContext?: boolean; external?: boolean; runReset?: RunResetRequest; observed?: boolean; touchObservations?: boolean }
        this.handleDeviceBoot(msg.sessionId, deviceId, resetMode === 'full-erase', { secureContext: !!secureContext, external: !!external }, msg.requestId, runReset, observed === true && touchObservations === true)
          .catch((e) => logger.error('handleDeviceBoot failed:', e))
        break
      }
      case 'device:shutdown': {
        const { deviceId } = msg.payload as { deviceId: string }
        this.handleDeviceShutdown(msg.sessionId, deviceId, msg.requestId)
          .catch((e) => logger.error('handleDeviceShutdown failed:', e))
        break
      }
      case 'app:install': {
        const { requestId } = msg
        if (typeof requestId !== 'string' || requestId === '') {
          console.warn('[tapflow] app:install without a requestId — dropped, cannot correlate a reply')
          break
        }
        const state = this.deviceStates.get(msg.sessionId)
        const serial = state ? this.adb.getSerial(state.deviceId) : undefined
        this.installer.install(state, serial, msg as unknown as AppInstallToAgent)
        break
      }
      case 'app:launch': {
        const { requestId } = msg
        if (typeof requestId !== 'string' || requestId === '') {
          console.warn('[tapflow] app:launch without a requestId — dropped, cannot correlate a reply')
          break
        }
        const state = this.deviceStates.get(msg.sessionId)
        const serial = state ? this.adb.getSerial(state.deviceId) : undefined
        this.appLauncher.launch(state, serial, msg as unknown as AppLaunchToAgent)
        break
      }
      case 'input:touch:start': {
        this.deviceStates.get(msg.sessionId)?.input.touchStart(msg.payload as TouchPoint)
        break
      }
      case 'input:touch:move': {
        this.deviceStates.get(msg.sessionId)?.input.touchMove(msg.payload as TouchPoint)
        break
      }
      case 'input:touch:end': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) { this.sendMsg(noSessionAnswer(msg.sessionId, requestId)); break }
        state.input.touchEnd(requestId, (msg as { machine?: unknown }).machine === true)
        break
      }
      case 'input:touch:cancel': {
        this.deviceStates.get(msg.sessionId)?.input.touchCancel()
        break
      }
      case 'input:pinch:start': {
        this.deviceStates.get(msg.sessionId)?.input.pinchStart(msg.payload as PinchPoints)
        break
      }
      case 'input:pinch:move': {
        this.deviceStates.get(msg.sessionId)?.input.pinchMove(msg.payload as PinchPoints)
        break
      }
      case 'input:pinch:end': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) { this.sendMsg(noSessionAnswer(msg.sessionId, requestId)); break }
        state.input.pinchEnd(requestId)
        break
      }
      case 'input:rotate': {
        const { sessionId } = msg
        const state = this.deviceStates.get(sessionId)
        if (!state) break
        const serial = this.adb.getSerial(state.deviceId)
        if (!serial) break
        this.actions.track(state.deviceId, this.rotation.turn(state.deviceId, serial, msg.payload as RotateRequest | undefined, () => this.deviceStates.get(sessionId) ?? state))
        break
      }
      case 'input:posture': {
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) break
        const folded = this.postures.fold(state, (msg.payload as { postureId: string }).postureId)
        if (folded) this.actions.track(state.deviceId, folded)
        break
      }
      case 'input:button': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) { this.sendMsg(noSessionAnswer(msg.sessionId, requestId)); break }
        state.input.button(requestId, msg.payload as Partial<ButtonPress> | undefined)
        break
      }
      case 'stream:request-idr': {
        // Relay drop-to-keyframe / join recovery: reset the encoder so it re-emits SPS/PPS + IDR,
        // resyncing fast instead of waiting for the periodic IDR. Throttled by the relay.
        const st = this.deviceStates.get(msg.sessionId)
        st?.backend.requestKeyframe()
        break
      }
      case 'open-url': {
        const { url } = msg.payload as { url: string }
        const sessionId = msg.sessionId
        const { requestId } = msg
        // No fallback by design (see the note above `OpenUrl`), so an uncorrelatable request cannot be
        // answered correlatably either — and inventing an id would make this agent's reply look like a
        // response to a request nobody made. Every in-repo sender supplies one, and the `fixed` version
        // group means there is no in-repo skew window; validating third-party frames at the relay's door
        // is #444, which will take this over. Until then a drop with a log beats a reply that lies.
        if (typeof requestId !== 'string' || requestId === '') {
          console.warn('[tapflow] open-url without a requestId — dropped, cannot correlate a reply')
          break
        }
        const state = this.deviceStates.get(sessionId)
        const serial = state ? this.adb.getSerial(state.deviceId) : undefined
        this.appLauncher.openUrl(state, serial, { url, sessionId, requestId })
        break
      }
      case 'input:keyboard:toggle': {
        // client-side key forwarding toggle only — no ADB side effect needed
        break
      }
      case 'input:type': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        this.typer.type(this.deviceStates.get(msg.sessionId)?.deviceId, { sessionId: msg.sessionId, requestId, payload: msg.payload })
        break
      }
      case 'input:key': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) { this.sendMsg(noSessionAnswer(msg.sessionId, requestId)); break }
        state.input.key(requestId, msg.payload as Partial<KeyPress> | undefined)
        break
      }
      case 'screenshot:request': {
        this.screenReads.answerScreenshot(this.deviceStates.get(msg.sessionId), msg as unknown as ScreenshotRequest)
        break
      }
      case 'app:clear-state': {
        const { bundleId } = (msg.payload ?? {}) as { bundleId?: string }
        const { requestId } = msg
        if (typeof requestId !== 'string' || requestId === '') {
          console.warn('[tapflow] app:clear-state without a requestId — dropped, cannot correlate a reply')
          break
        }
        const state = this.deviceStates.get(msg.sessionId)
        const serial = state ? this.adb.getSerial(state.deviceId) : undefined
        this.dataClear.clear(serial, { bundleId, sessionId: msg.sessionId, requestId })
        break
      }
      case 'network:set': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        this.networkRequests.set({ sessionId: msg.sessionId, requestId, payload: msg.payload })
        break
      }
      case 'network:request-state': {
        this.networkRequests.report(msg.sessionId)
        break
      }
      // `requestId` is asserted by the wire type rather than checked, as for the screenshot and ui:tree requests: a
      // third-party client could omit it, and then the reply would be uncorrelatable. That is inbound validation (#444).
      case 'clipboard:read': {
        this.clipboard.read(this.deviceStates.get(msg.sessionId), msg as unknown as ClipboardRead)
        break
      }
      case 'clipboard:write': {
        this.clipboard.write(this.deviceStates.get(msg.sessionId), msg as unknown as ClipboardWrite)
        break
      }
      case 'ui:field:request': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        this.screenReads.answerField(this.deviceStates.get(msg.sessionId), { sessionId: msg.sessionId, requestId })
        break
      }
      case 'ui:keyboard:request': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        this.screenReads.answerKeyboard(this.deviceStates.get(msg.sessionId), { sessionId: msg.sessionId, requestId })
        break
      }
      case 'app:logs:watch': {
        const { watchId, bundleId } = msg as unknown as Partial<AppLogsWatch>
        const state = this.deviceStates.get(msg.sessionId)
        if (!state || typeof watchId !== 'string' || !watchId || typeof bundleId !== 'string' || !bundleId) break
        state.appLogs.watch(watchId, bundleId)
        break
      }
      case 'app:logs:unwatch': {
        const { watchId } = msg as unknown as Partial<AppLogsUnwatch>
        this.deviceStates.get(msg.sessionId)?.appLogs.unwatch(watchId)
        break
      }
      case 'capture:observe': {
        // MCP Flow Capture (L6a): arm or disarm observation on a device that may be running already, with no boot. The
        // relay sends it only from an MCP holder, again when this agent comes back, and `off` when the holder goes.
        // Mid-boot it changes nothing for long: the boot starts its own watch by the relay's `observed`, which counts
        // an armed MCP holder.
        const state = this.deviceStates.get(msg.sessionId)
        if (!state) break
        this.observation.arm(state.deviceId, (msg.payload as { on?: unknown } | undefined)?.on === true)
        break
      }
      case 'device:run-reset': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        const { sessionId } = msg
        const apps = (msg.payload as { apps?: unknown } | undefined)?.apps
        void this.runReset.resetHeld(sessionId, Array.isArray(apps) ? apps.filter((a): a is string => typeof a === 'string') : [])
          .then((body) => this.sendMsg({ ...body, sessionId, requestId }))
        break
      }
      case 'ui:reach:request': {
        const { requestId, sessionId } = msg
        if (!requestId) break
        this.screenReads.answerReach(this.deviceStates.get(sessionId), { sessionId, requestId, targets: (msg as unknown as { targets?: unknown }).targets })
        break
      }
      case 'device:keyboard-set': {
        const requestId = this.correlatorOf(msg)
        if (requestId === null) break
        this.gboard.set(this.deviceStates.get(msg.sessionId)?.deviceId, { sessionId: msg.sessionId, requestId, payload: msg.payload })
        break
      }
      case 'ui:tree:request': {
        this.screenReads.answerTree(this.deviceStates.get(msg.sessionId), msg as unknown as UiTreeRequest)
        break
      }
    }
  }

  listDevices(): Promise<Device[]> { return this.adb.listDevices() }

  async boot(avdId: string): Promise<void> {
    const avdName = avdId.replace(/^avd:/, '')
    this.launcher.launch(avdName)
    const serial = await this.launcher.findSerial(avdName)
    await this.launcher.waitForBoot(serial)
    this.adb.setSerial(avdId, serial)
    this.ownedDevices.add(avdId)
  }

  async shutdown(avdId: string): Promise<void> {
    const serial = this.adb.getSerial(avdId)
    if (serial) {
      await this.adb.stopFocusedServer(serial)
      await this.adb.shutdown(serial)
      this.adb.clearSerial(avdId)
      this.ownedDevices.delete(avdId)
    }
  }

  /**
   * The one live device, or a refusal — **the resolver every session-less entry point shares.**
   *
   * `IOSAgent.soleOf` has done this since #607 and says why: *"Refusing beats guessing: this interface
   * has no way to say which device is meant, and picking one silently is the whole defect being fixed
   * here."* Same defect, same interface, and this class never got it — eleven entry points each took
   * `deviceStates.values().next().value`, the entry the relay happened to register first. For a read
   * that answers about the wrong device; for `setNetworkOffline` it takes a device off the network
   * while somebody else is testing on it (#617).
   *
   * **Liveness is `adb` reporting the emulator attached — not tapflow having launched it.**
   * `IOSAgent.soleDeviceState`'s comment says this map is "only populated on launch" and that is
   * **wrong**: `AdbWrapper.listDevices` syncs it from `adb devices` on every call, taking every
   * `emulator-*` in state `device` whoever started it, and dropping the ones that went away. The
   * claim was inherited from that comment and checked afterwards; it is recorded here so the next
   * reader does not inherit it again.
   *
   * So a developer with their own emulator open, plus one a tester booted, is two live devices — and
   * refusing there would be the feature removed by its own fix. `ownedDevices` is what separates
   * them, and it is why that set exists rather than the serial map being enough on its own. **iOS
   * narrows the same way for the same desk** (`soleLiveDeviceState`), after a version that did not.
   *
   * **What ownership does not cover**: an emulator tapflow launched and someone else killed keeps
   * its serial *and* its ownership until the next `listDevices()` syncs the map (`AdbWrapper` calls
   * that removal "stale serials"). A ghost can still make a live device ambiguous for that window.
   * Refusing is the safe direction there, and the window closes on the next device listing.
   *
   * **Absence is not an error here**, because the touch entry points have always no-opped without a
   * device and making them throw would change more than the ambiguity this fixes. `soleLive` is the
   * variant that demands one.
   *
   * **Ambiguity is an error even for input, and there this class diverges from iOS on purpose.**
   * `IOSAgent.liveDeviceState` returns `undefined` when it cannot choose, so a tap on a
   * two-simulator desk silently does nothing. Silence is the failure mode this repo keeps removing:
   * a tester taps, nothing moves, and no channel says why. `touchStart` returns `void` so a throw is
   * the only signal available to it, and `touchMove`/`touchEnd` reject.
   */
  private soleLiveOrNone(): { state: DeviceState; serial: string } | undefined {
    const live: Array<{ state: DeviceState; serial: string }> = []
    for (const state of this.deviceStates.values()) {
      const serial = this.adb.getSerial(state.deviceId)
      if (serial) live.push({ state, serial })
    }
    if (live.length === 0) return undefined
    // **Ownership narrows liveness, and only when it can** — `IOSAgent.soleLiveDeviceState`'s line
    // for the same desk. A developer's own emulator plus tapflow's is two live devices and one
    // obvious answer; when ownership says nothing (nothing launched through tapflow yet, or an agent
    // that reconnected before it booted anything) there is no narrowing to apply and refusing is the
    // honest reply.
    const mine = live.filter((l) => this.ownedDevices.has(l.state.deviceId))
    const pool = mine.length > 0 ? mine : live
    if (pool.length > 1) {
      throw new ValidationError(`${pool.length} booted devices — this entry point cannot choose between them`)
    }
    return pool[0]
  }

  /** `soleLiveOrNone`, for the callers that have nothing to do without a device. */
  private soleLive(): { state: DeviceState; serial: string } {
    const live = this.soleLiveOrNone()
    if (!live) throw new ValidationError('no booted device — call connect() first')
    return live
  }

  async installApp(apkPath: string): Promise<void> {
    const { state, serial } = this.soleLive()
    await this.builds.place(state, serial, apkPath)
  }

  async launchApp(packageName: string, options?: LaunchOptions): Promise<void> {
    const problem = launchOptionsProblem(options ?? {})
    if (problem) throw new ValidationError(problem)
    await this.adb.launchApp(this.soleLive().serial, packageName, compactLaunchOptions(options))
  }

  async screenshot(): Promise<Buffer> {
    return this.adb.screenshot(this.soleLive().serial)
  }

  async queryUITree(): Promise<UIElement[]> {
    const serial = this.soleLive().serial
    return this.screenReads.tree(serial)
  }

  stream(): ReadableStream<Buffer> {
    // **Resolved by `soleLiveOrNone`, then checked for frames separately.** Liveness here is a video
    // source rather than a serial, and the two are not the same: a device can be launched and have no
    // stream yet. Routing the *choice* through the shared resolver fixes the ambiguity without
    // swallowing this method's own message.
    const state = this.soleLiveOrNone()?.state
    // Works on either video backend (scrcpy for real devices, gRPC host-encode for emulators).
    const frames = state?.backend.scrcpySession?.video.start() ?? state?.backend.emulatorVideo?.frames()
    if (!frames) throw new ValidationError('no active video stream — call connect() first')
    // DeviceAgent.stream() is the platform-neutral Buffer contract; unwrap ScrcpyFrame payloads.
    return frames.pipeThrough(new TransformStream<ScrcpyFrame, Buffer>({
      transform(frame, controller) { controller.enqueue(frame.payload) },
    }))
  }

  touchStart(x: number, y: number): void {
    this.soleLiveOrNone()?.state.backend.touchHelper?.touchStart(x, y)
  }

  // `async`, so the refusal arrives as a rejection rather than escaping at the call site. It declared
  // `Promise<void>` and could not throw before this change; a caller that wrote `.catch()` on the
  // strength of that signature would have been broken by exactly the path this change added.
  async touchMove(x: number, y: number): Promise<void> {
    this.soleLiveOrNone()?.state.backend.touchHelper?.touchMove(x, y)
  }

  // The platform-neutral DeviceAgent contract has no ack channel, so the outcome is dropped on
  // purpose — but it must be consumed rather than left floating: the helper now returns a promise,
  // and an adb failure escaping here would be an unhandled rejection.
  async touchEnd(): Promise<void> {
    await this.soleLiveOrNone()?.state.backend.touchHelper?.touchEnd()
  }

  async openUrl(url: string): Promise<void> {
    await this.adb.openUrl(this.soleLive().serial, url)
  }
}
