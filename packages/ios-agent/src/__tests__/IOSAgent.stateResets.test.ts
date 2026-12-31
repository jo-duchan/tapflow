import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket, WebSocketServer } from 'ws'
import type { Device } from '@tapflowio/agent-core'

// What each event clears, and what it keeps, per device. `IOSAgent.ts` holds this state in some thirty maps cleared from
// several places, and most of those lines could be deleted with every test still green. Driven over the wire against a
// relay this file plays itself, and read by what the agent does next (whom it asks, what it stops, what it answers),
// never by its private fields: the state moves to other files, and these must hold across that move.
//
// Two devices throughout: what happens to one must leave the other alone.

vi.mock('../TouchHelper', () => ({ TouchHelper: vi.fn(function (udid: string) { return fakeHelper(udid) }) }))
vi.mock('../ScreenCaptureStreamer', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ScreenCaptureStreamer')>(),
  ScreenCaptureStreamer: vi.fn(function (udid: string) { return fakeCapture(udid) }),
}))
vi.mock('../AudioCaptureStreamer', async (importOriginal) => ({
  ...await importOriginal<typeof import('../AudioCaptureStreamer')>(),
  AudioCaptureStreamer: vi.fn(function () { return fakeAudio() }),
  readSimVolume: vi.fn(async () => 1), // reads a plist through the host's plutil
}))
vi.mock('@tapflowio/audiotap-helper', () => ({
  ensureHelperApp: vi.fn(() => '/fake/audiotap-helper.app'), launchAudioHelper: vi.fn(), isAudioSupported: vi.fn(() => true),
}))
vi.mock('../SimProcessTree', () => ({ enumerateSimPids: vi.fn(async () => [101]) }))

import { IOSAgent, type IOSAgentOptions } from '../IOSAgent'
import type { SimctlWrapper } from '../SimctlWrapper'
import type { AppLogStreamDeps } from '../AppLogStream'
import type { AppLogWatchDeps } from '../AppLogWatch'
import type { DispatchLog } from '../DispatchLog'
import type { GuestHelperNative } from '../GuestHelper'
import { AppAccessibility } from '../AppAccessibility'
import { AppObserver, type ObserverTreeRead } from '../AppObserver'
import { LeanStore } from '../LeanStore'
import { PanelState } from '../PanelState'
import { PhysicalOrientation } from '../PhysicalOrientation'
import { SimulatorNetwork } from '../SimulatorNetwork'
import { XCUITreeReader } from '../XCUITreeReader'

const A = 'dev-a'
const B = 'dev-b'
const APP = 'com.example.app'
/** This process: a launch's log stream ends by itself once its app's process is gone. */
const PID = process.pid

/** What the fakes were asked, by device. Reset for each test. */
let helpers: Array<{ udid: string; stop: ReturnType<typeof vi.fn> }> = []
let captures: Array<{ udid: string; cancelled: boolean; end: () => void }> = []
let audios: Array<{ stop: ReturnType<typeof vi.fn> }> = []

function fakeHelper(udid: string) {
  const helper = {
    udid, start: vi.fn(), stop: vi.fn(), isReady: () => true, inputState: () => 'ready', whenReady: async () => true,
    ownsGesture: () => true, touchStart: () => true, touchMove: () => true, touchEnd: () => true, touchCancel: () => true,
    touchEndAfterMinContact: async () => true, sendKey: () => true,
  }
  helpers.push(helper)
  return helper
}
function fakeCapture(udid: string) {
  let controller: ReadableStreamDefaultController | undefined
  const capture = { udid, cancelled: false, end: () => controller?.close() }
  captures.push(capture)
  return {
    start: () => new ReadableStream({ start(c) { controller = c }, cancel() { capture.cancelled = true } }),
    requestKeyframe: vi.fn(), selectPanel: vi.fn(),
  }
}
function fakeAudio() {
  const audio = { listen: async () => 54321, frames: () => new ReadableStream({}), updatePids: vi.fn(), stop: vi.fn() }
  audios.push(audio)
  return audio
}

type Msg = { type: string; sessionId?: string; requestId?: string; [k: string]: unknown }

/** The relay's side of the agent's sockets: registers it, takes its streams, and records what it says. */
class FakeRelay {
  private wss!: WebSocketServer
  url = ''
  control: WebSocket | null = null
  registrations = 0
  readonly said: Msg[] = []
  readonly streams: Array<{ sessionId: string; ws: WebSocket }> = []

  async start(): Promise<void> {
    this.wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    await new Promise<void>((r) => this.wss.once('listening', r))
    this.url = `ws://127.0.0.1:${(this.wss.address() as { port: number }).port}`
    this.wss.on('connection', (ws) => ws.on('message', (data, isBinary) => {
      if (isBinary) return
      const msg = JSON.parse(String(data)) as Msg
      if (msg.type === 'agent:register') {
        this.registrations++
        this.control = ws
        const devices = msg['devices'] as Array<{ id: string }>
        ws.send(JSON.stringify({
          type: 'agent:registered', features: ['app-logs', 'app-log-watch', 'device-updates', 'touch-landings'],
          registeredSessions: devices.map((d) => ({ deviceId: d.id, sessionId: this.session(d.id) })),
        }))
      } else if (msg.type === 'stream:register') {
        this.streams.push({ sessionId: msg.sessionId!, ws })
        ws.send(JSON.stringify({ type: 'stream:registered' }))
      } else this.said.push(msg)
    }))
  }
  /** The session of a device since the last register: new ones each time, as a relay that lost the agent makes them. */
  session(deviceId: string): string { return `s${this.registrations}-${deviceId}` }
  send(msg: Msg): void { this.control!.send(JSON.stringify(msg)) }
  async stop(): Promise<void> {
    for (const ws of this.wss.clients) ws.terminate()
    await new Promise<void>((r) => this.wss.close(() => r()))
  }
}

const WAIT = { timeout: 3_000, interval: 5 }
const treeAnswer = (): ObserverTreeRead => ({
  kind: 'answer', nodes: [{ y: 2, f: [0, 0, 400, 800] }, { y: 9, f: [0, 0, 400, 80], l: 'from app' }], orientation: 1, pid: PID,
} as ObserverTreeRead)

describe('IOSAgent state per device: what each event clears and keeps', () => {
  let relay: FakeRelay
  let agent: IOSAgent
  let simctl: SimctlWrapper
  let devices: Device[]
  let network: SimulatorNetwork
  let logStreams: Array<{ udid: string; kill: ReturnType<typeof vi.fn> }>
  let logWatches: Array<{ udid: string; kill: ReturnType<typeof vi.fn> }>
  let dispatchLogs: Array<{ udid: string; stop: ReturnType<typeof vi.fn> }>
  let clock: { t: number }
  let leanRoot: string
  let n = 0

  const child = (into: typeof logStreams) => vi.fn((_cmd: string, args: string[]) => {
    const kill = vi.fn(() => true)
    into.push({ udid: args[2]!, kill })
    const out = () => Object.assign(new EventEmitter(), { setEncoding: vi.fn(), pause: vi.fn(), resume: vi.fn() })
    return Object.assign(new EventEmitter(), { stdout: out(), stderr: out(), kill, pid: 70_000 + into.length, exitCode: null, killed: false })
  })

  // Stands for every collaborator that would reach a simulator. Prototype spies: the agent builds its own.
  const spies = () => ({
    tree: vi.spyOn(AppObserver.prototype, 'tree').mockImplementation(async () => treeAnswer()),
    read: vi.spyOn(AppObserver.prototype, 'read').mockResolvedValue({ kind: 'silent' }),
    startedIn: vi.spyOn(AppObserver.prototype, 'startedIn').mockResolvedValue(false),
    awaitAnswer: vi.spyOn(AppObserver.prototype, 'awaitAnswer').mockImplementation(() => new Promise(() => {})),
    prepare: vi.spyOn(AppObserver.prototype, 'prepare').mockResolvedValue(),
    watchTouches: vi.spyOn(AppObserver.prototype, 'watchTouches').mockResolvedValue(),
    stopTouches: vi.spyOn(AppObserver.prototype, 'stopTouches').mockResolvedValue(),
    runner: vi.spyOn(XCUITreeReader.prototype, 'readWithTurn').mockResolvedValue({
      elements: [{ role: 'text', label: 'from runner', frame: { x: 0, y: 0, width: 1, height: 0.1 }, enabled: true }], interfaceTurn: 0, aspect: 2,
    } as never),
    // Unstubbed, either starts the host's xcodebuild.
    reach: vi.spyOn(XCUITreeReader.prototype, 'reach').mockResolvedValue([]),
    warm: vi.spyOn(XCUITreeReader.prototype, 'warm').mockImplementation(() => {}),
    recycle: vi.spyOn(XCUITreeReader.prototype, 'recycle').mockResolvedValue(),
    unkeep: vi.spyOn(XCUITreeReader.prototype, 'unkeep').mockImplementation(() => {}),
    stopRunner: vi.spyOn(XCUITreeReader.prototype, 'stopIfDevice').mockImplementation(() => {}),
    stopRunners: vi.spyOn(XCUITreeReader.prototype, 'stop').mockImplementation(() => {}),
    accessibilityBoot: vi.spyOn(AppAccessibility.prototype, 'boot').mockResolvedValue(),
    accessibilityWant: vi.spyOn(AppAccessibility.prototype, 'want').mockResolvedValue(),
    accessibilityEnsure: vi.spyOn(AppAccessibility.prototype, 'ensure').mockResolvedValue(),
    accessibilityForget: vi.spyOn(AppAccessibility.prototype, 'forget').mockImplementation(() => {}),
    accessibilityRestore: vi.spyOn(AppAccessibility.prototype, 'restore').mockResolvedValue(),
  })
  let spy: ReturnType<typeof spies>

  const status = (deviceId: string, to: Device['status']) => { devices = devices.map((d) => (d.id === deviceId ? { ...d, status: to } : d)) }

  function fakeSimctl(): SimctlWrapper {
    let pasteboard = ''
    const sw = {
      listDevices: vi.fn(async () => devices),
      formFactorsByType: vi.fn(async () => new Map([['type-phone', 'phone']])),
      integratedPanelCounts: vi.fn(async (types: string[]) => new Map(types.map((t) => [t, 1]))),
      boot: vi.fn(async (id: string) => status(id, 'booted')),
      shutdown: vi.fn(async (id: string) => status(id, 'shutdown')),
      erase: vi.fn(async () => undefined),
      waitUntilBooted: vi.fn(async (id: string) => ({ ...devices.find((d) => d.id === id)!, status: 'booted' })),
      launchApp: vi.fn(async () => PID),
      getAppExecutablePath: vi.fn(async () => '/sim/Example.app/Example'),
      screenshot: vi.fn(async () => Buffer.from('png')),
      syncKeyboardsFromLanguages: vi.fn(async () => undefined),
      resetKeyboardLanguage: vi.fn(async () => undefined),
      setKeyboardLanguage: vi.fn(async () => true),
      hideSoftwareKeyboard: vi.fn(async () => undefined),
      showSoftwareKeyboard: vi.fn(async () => undefined),
      setPasteboard: vi.fn(async (_id: string, text: string) => { pasteboard = text }),
      getPasteboard: vi.fn(async () => pasteboard),
      setSimulatorEnv: vi.fn(async () => undefined),
      rotate: vi.fn(async () => undefined),
      stopKeyboardDaemon: vi.fn(),
    }
    return sw as unknown as SimctlWrapper
  }

  async function connect(options: Partial<IOSAgentOptions> = {}): Promise<void> {
    agent = new IOSAgent({
      network, reconnectDelays: [0], deviceRereadMs: 60_000,
      // Its own folder: the default under vitest is one every run shares, and a tier set here would be there in the next.
      leanStore: new LeanStore(leanRoot),
      appLogStreamDeps: { spawn: child(logStreams), findOrphans: async () => [], killPid: vi.fn() } as unknown as AppLogStreamDeps,
      appLogWatchDeps: {
        spawn: child(logWatches), findOrphans: async () => [], killPid: vi.fn(), findRunning: async () => null, isAlive: () => true,
      } as unknown as AppLogWatchDeps,
      dispatchLog: (udid) => {
        const log = { udid, stop: vi.fn(), start: vi.fn(async () => {}), lines: () => [], attached: true, running: true }
        dispatchLogs.push(log)
        return log as unknown as DispatchLog
      },
      pasteTiming: { now: () => clock.t, sleep: async (ms) => { clock.t += ms } },
      ...options,
    }, simctl)
    // The install itself is not what is tested, and it reads a file.
    vi.spyOn((agent as unknown as { builds: { install: () => Promise<void> } }).builds, 'install').mockResolvedValue()
    await agent.connect(relay.url)
  }

  /** Sends a request about a device's session and resolves with its reply. */
  async function ask(deviceId: string, type: string, payload?: unknown, extra: Record<string, unknown> = {}): Promise<Msg> {
    const requestId = `rq-${++n}`
    relay.send({ type, sessionId: relay.session(deviceId), requestId, ...(payload === undefined ? {} : { payload }), ...extra })
    return replyTo(requestId)
  }
  async function replyTo(requestId: string): Promise<Msg> {
    const found = () => relay.said.find((m) => m.requestId === requestId)
    await vi.waitFor(() => expect(found(), `a reply to ${requestId}`).toBeDefined(), WAIT)
    return found()!
  }
  const boot = async (deviceId: string, payload: Record<string, unknown> = {}) => {
    const reply = await ask(deviceId, 'device:boot', { deviceId, ...payload })
    // `device:ready` is not a sync point for what the boot goes on to start.
    expect(reply.type).toBe('device:ready')
  }
  const shutdown = (deviceId: string) => ask(deviceId, 'device:shutdown', { deviceId })
  const launch = async (deviceId: string) => expect((await ask(deviceId, 'app:launch', { bundleId: APP })).type).toBe('app:launch-done')
  const install = async (deviceId: string) => expect((await ask(deviceId, 'app:install', { filePath: '/b.zip', bundleId: APP })).type).toBe('app:install-done')

  /** Who answered a tree request: the app (and the pid it was told the agent launched), the runner, or nobody. */
  async function tree(deviceId: string): Promise<string> {
    spy.tree.mockClear()
    const reply = await ask(deviceId, 'ui:tree:request')
    const label = (reply['elements'] as Array<{ label: string }> | undefined)?.map((e) => e.label).find((l) => l?.startsWith('from'))
    if (label === 'from app') return `app, launched ${spy.tree.mock.calls[0]![2] ?? 'unknown'}`
    return label ?? String(reply['message'])
  }
  /** Types into an app that answers nothing, and says how long the agent waited for it, on the paste's own clock. */
  async function typeAtSilentApp(deviceId: string): Promise<{ waited: number; askedStart: boolean }> {
    spy.startedIn.mockClear()
    const from = clock.t
    // Its answer differs once the app has been given up on; how long it took is the question here.
    await ask(deviceId, 'input:type', { text: 'x' })
    return { waited: clock.t - from, askedStart: spy.startedIn.mock.calls.length > 0 }
  }

  const streamOf = (deviceId: string) => relay.streams.filter((s) => s.sessionId.endsWith(deviceId)).at(-1)!.ws
  const of = <T extends { udid: string }>(list: T[], deviceId: string): T => {
    const found = list.filter((x) => x.udid === deviceId).at(-1)
    expect(found, `one for ${deviceId}`).toBeDefined()
    return found!
  }

  /** A device with everything on it: recorded touches, a launched app and its log, a watched app, and its audio. */
  async function fill(deviceId: string): Promise<void> {
    const audiosBefore = audios.length
    await boot(deviceId, { observed: true, touchObservations: true })
    // The watch first: starting one ends the stream of an earlier launch.
    relay.send({ type: 'app:logs:watch', sessionId: relay.session(deviceId), watchId: `w-${deviceId}`, bundleId: 'com.example.watched' })
    await vi.waitFor(() => of(logWatches, deviceId), WAIT)
    await launch(deviceId)
    await vi.waitFor(() => {
      for (const list of [helpers, captures, logStreams, logWatches, dispatchLogs]) of(list as Array<{ udid: string }>, deviceId)
      expect(audios.length).toBeGreaterThan(audiosBefore)
    }, WAIT)
    expect(await tree(deviceId)).toBe(`app, launched ${PID}`)
  }

  /** What runs against a device, by whether it has been stopped. */
  function running(deviceId: string, audio: number) {
    return {
      touch: of(helpers, deviceId).stop.mock.calls.length === 0,
      capture: !of(captures, deviceId).cancelled,
      stream: streamOf(deviceId).readyState === WebSocket.OPEN,
      audio: audios[audio]!.stop.mock.calls.length === 0,
      launchLog: of(logStreams, deviceId).kill.mock.calls.length === 0,
      watchLog: of(logWatches, deviceId).kill.mock.calls.length === 0,
      touchReports: !spy.stopTouches.mock.calls.some(([id]) => id === deviceId),
      landings: of(dispatchLogs, deviceId).stop.mock.calls.length === 0,
      networkRule: !vi.mocked(network.forget).mock.calls.some(([id]) => id === deviceId),
      accessibility: !spy.accessibilityForget.mock.calls.some(([id]) => id === deviceId),
    }
  }
  const NOTHING = {
    touch: false, capture: false, stream: false, audio: false, launchLog: false, watchLog: false,
    touchReports: false, landings: false, networkRule: false, accessibility: false,
  }
  const EVERYTHING = Object.fromEntries(Object.keys(NOTHING).map((k) => [k, true]))

  async function bothFilled(options: Partial<IOSAgentOptions> = {}): Promise<void> {
    await connect(options)
    await fill(A)
    await fill(B)
    // A connect restores what an earlier agent left on, which is not what is asked about below.
    spy.stopTouches.mockClear(); spy.accessibilityForget.mockClear(); spy.stopRunner.mockClear()
    vi.mocked(network.forget).mockClear()
    expect(running(A, 0)).toEqual(EVERYTHING)
    expect(running(B, 1)).toEqual(EVERYTHING)
  }

  async function reconnect(): Promise<void> {
    const before = relay.registrations
    relay.control!.terminate()
    await vi.waitFor(() => expect(relay.registrations).toBe(before + 1), WAIT)
    // Registered is what the relay said; the agent's half is its state for the new session.
    await vi.waitFor(() => expect(agent.sessionId).toBe(relay.session(A)), WAIT)
  }

  /** Quit in DeviceHub: simctl lists it down, and its capture helper ends without a frame. */
  async function quitOutside(deviceId: string): Promise<void> {
    status(deviceId, 'shutdown')
    of(captures, deviceId).end()
    // The first end after a frameless run is what asks simctl, so the stream's close is the end of the teardown.
    await vi.waitFor(() => expect(streamOf(deviceId).readyState).toBe(WebSocket.CLOSED), WAIT)
  }

  beforeEach(async () => {
    helpers = []; captures = []; audios = []; logStreams = []; logWatches = []; dispatchLogs = []
    clock = { t: 0 }
    leanRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-state-resets-'))
    devices = [A, B].map((id) => ({ id, name: id, platform: 'ios', status: 'booted', osVersion: 'iOS 26.5', typeId: 'type-phone' }) as Device)
    simctl = fakeSimctl()
    spy = spies()
    network = new SimulatorNetwork(simctl, { filterHostBinary: '/nonexistent/tapflow-no-filter-host' })
    vi.spyOn(network, 'arm').mockResolvedValue()
    vi.spyOn(network, 'target').mockResolvedValue()
    vi.spyOn(network, 'forget').mockResolvedValue()
    vi.spyOn(network, 'dispose')
    relay = new FakeRelay()
    await relay.start()
  })
  afterEach(async () => {
    (agent as IOSAgent | undefined)?.disconnect() // a test that never connects, run alone, has none
    await relay.stop()
    fs.rmSync(leanRoot, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  describe('a shutdown from tapflow', () => {
    it('stops everything that ran against the device, and nothing of another', async () => {
      await bothFilled()
      expect((await shutdown(A)).type).toBe('device:shutdown-done')
      await vi.waitFor(() => expect(running(A, 0)).toEqual(NOTHING), WAIT)
      expect(spy.stopRunner.mock.calls).toEqual([[A]])
      expect(running(B, 1)).toEqual(EVERYTHING)
      expect(await tree(B)).toBe(`app, launched ${PID}`)
    })

    it('forgets the app, and what the boot had injected into it', async () => {
      await connect()
      await fill(A)
      await shutdown(A)
      expect(await tree(A)).toMatch(/no app launched/)
      // Named again with no boot since: its trees are the runner's, as nothing was injected into this device life.
      await install(A)
      expect(await tree(A)).toBe('from runner')
      expect((await typeAtSilentApp(A)).askedStart).toBe(false)
    })

    it('turns touch reports off even where nobody was recorded', async () => {
      await connect()
      await boot(A)
      spy.stopTouches.mockClear()
      await shutdown(A)
      expect(spy.stopTouches.mock.calls).toEqual([[A]])
    })

    it('gives the device up only once it is really down', async () => {
      await connect()
      await boot(A)
      status(B, 'booted')
      vi.mocked(simctl.shutdown).mockRejectedValueOnce(new Error('device busy'))
      expect((await shutdown(A)).type).toBe('device:shutdown-error')
      await agent.screenshot()
      expect(simctl.screenshot).toHaveBeenLastCalledWith(A)
      expect((await shutdown(A)).type).toBe('device:shutdown-done')
      // Both up again, by someone else: neither is tapflow's, so there is nothing to choose one by.
      status(A, 'booted'); status(B, 'booted')
      await expect(agent.screenshot()).rejects.toThrow(/booted devices/)
    })

    it('does not leave a keyboard set waiting for the sync of the boot it ended', async () => {
      vi.mocked(simctl.syncKeyboardsFromLanguages).mockImplementation(() => new Promise(() => {}))
      vi.mocked(simctl.shutdown).mockRejectedValue(new Error('device busy'))
      await connect()
      await boot(A)
      expect((await shutdown(A)).type).toBe('device:shutdown-error')
      expect((await ask(A, 'device:keyboard-set', { keyboard: 'ko_KR' })).type).toBe('device:keyboard-set-done')
    })
  })

  describe('a simulator quit outside tapflow', () => {
    it('stops everything that ran against the device, and nothing of another', async () => {
      await bothFilled()
      await quitOutside(A)
      // The capture ended by itself: there is no reader left to cancel. Not waited for: all of it is stopped before the
      // stream closes.
      expect(running(A, 0)).toEqual({ ...NOTHING, capture: true })
      expect(spy.stopRunner.mock.calls).toEqual([[A]])
      expect(running(B, 1)).toEqual(EVERYTHING)
      expect(await tree(B)).toBe(`app, launched ${PID}`)
    })

    it('forgets the app, and what the boot had injected into it', async () => {
      await connect()
      await fill(A)
      await quitOutside(A)
      expect(await tree(A)).toMatch(/no app launched/)
      await install(A)
      expect(await tree(A)).toBe('from runner')
      expect((await typeAtSilentApp(A)).askedStart).toBe(false)
    })

    it('keeps the device as tapflow\'s, unlike a shutdown', async () => {
      await connect()
      await boot(A)
      await quitOutside(A)
      status(A, 'booted'); status(B, 'booted')
      await agent.screenshot()
      expect(simctl.screenshot).toHaveBeenLastCalledWith(A)
    })

    it('does not leave a keyboard set waiting for the sync of the boot it ended', async () => {
      vi.mocked(simctl.syncKeyboardsFromLanguages).mockImplementation(() => new Promise(() => {}))
      await connect()
      await boot(A)
      await quitOutside(A)
      status(A, 'booted')
      expect((await ask(A, 'device:keyboard-set', { keyboard: 'ko_KR' })).type).toBe('device:keyboard-set-done')
    })
  })

  describe('a relay reconnect', () => {
    it('stops what ran for the sessions it lost, and leaves the tree runner', async () => {
      // Looked at before it connects again: a connect turns touch reports off by itself.
      await bothFilled({ reconnectDelays: [60_000] })
      relay.control!.terminate()
      await vi.waitFor(() => expect(agent.sessionId).toBeNull(), WAIT)
      await vi.waitFor(() => expect([running(A, 0), running(B, 1)]).toEqual([NOTHING, NOTHING]), WAIT)
      expect(spy.stopRunner).not.toHaveBeenCalled()
    })

    it('keeps the app it launched, though nothing injected is relied on until a boot', async () => {
      await connect()
      await fill(A)
      await reconnect()
      expect(await tree(A)).toBe('from runner')
      expect(spy.runner).toHaveBeenLastCalledWith(A, APP)
      await boot(A)
      expect(await tree(A)).toBe('app, launched unknown')
    })

    it('keeps that the app never answers, so a type after it does not wait again', async () => {
      await connect()
      await boot(A)
      await launch(A)
      const first = await typeAtSilentApp(A)
      await reconnect()
      await boot(A)
      const again = await typeAtSilentApp(A)
      expect(first.waited - again.waited).toBeGreaterThanOrEqual(3_000)
    })

    it('keeps the device as tapflow\'s', async () => {
      await connect()
      await boot(A)
      await reconnect()
      await agent.screenshot()
      expect(simctl.screenshot).toHaveBeenLastCalledWith(A)
    })

    it('keeps the keyboard sync a boot started: a keyboard set still waits for it', async () => {
      let synced = () => {}
      vi.mocked(simctl.syncKeyboardsFromLanguages).mockImplementation(() => new Promise((r) => { synced = () => r(undefined as never) }))
      await connect()
      await boot(A)
      await reconnect()
      const answered = ask(A, 'device:keyboard-set', { keyboard: 'ko_KR' })
      // A later request, answered: the set before it has been taken up and is waiting.
      await tree(A)
      expect(simctl.setKeyboardLanguage).not.toHaveBeenCalled()
      synced()
      expect((await answered).type).toBe('device:keyboard-set-done')
    })

    // #1297: on iOS 27 a runner that served a capture cannot read a reinstalled app, reconnect or not.
    it.each([
      ['ended before it', true],
      ['ended by the boot after it', false],
    ])('keeps the mark of a capture that %s: the next install replaces the runner', async (_, before) => {
      await connect()
      await boot(A)
      const observe = (on: boolean) => relay.send({ type: 'capture:observe', sessionId: relay.session(A), payload: { on } })
      observe(true)
      if (before) observe(false)
      await install(A) // waits for the changes before it, so both have been applied
      const already = spy.recycle.mock.calls.length
      if (before) { observe(true); observe(false); await vi.waitFor(() => expect(spy.accessibilityWant).toHaveBeenCalledTimes(4), WAIT) }
      await reconnect()
      await boot(A)
      await install(A)
      expect(spy.recycle.mock.calls.length).toBe(already + 1)
    })

    it('reads no device list while the relay is away', async () => {
      await connect({ deviceRereadMs: 20, reconnectDelays: [60_000] })
      const reads = () => vi.mocked(simctl.listDevices).mock.calls.length
      const atStart = reads()
      await vi.waitFor(() => expect(reads()).toBeGreaterThan(atStart + 1), WAIT)
      relay.control!.terminate()
      await vi.waitFor(() => expect(agent.sessionId).toBeNull(), WAIT)
      const atLoss = reads()
      await new Promise((r) => setTimeout(r, 120))
      expect(reads() - atLoss).toBeLessThanOrEqual(1) // one may have been under way
    })
  })

  describe('a device the relay removed', () => {
    it('stops everything that ran against it, and nothing of another', async () => {
      await bothFilled()
      relay.send({ type: 'agent:devices-applied', added: [], removed: [{ deviceId: A, sessionId: relay.session(A) }] })
      await vi.waitFor(() => expect(running(A, 0)).toEqual(NOTHING), WAIT)
      expect(running(B, 1)).toEqual(EVERYTHING)
      expect(await tree(B)).toBe(`app, launched ${PID}`)
    })

    it('abandons a boot under way for it', async () => {
      await connect()
      let up = () => {}
      vi.mocked(simctl.waitUntilBooted).mockImplementationOnce(() => new Promise((r) => { up = () => r({ ...devices[0]! } as never) }))
      relay.send({ type: 'device:boot', sessionId: relay.session(A), requestId: 'rq-gone', payload: { deviceId: A } })
      await vi.waitFor(() => expect(simctl.waitUntilBooted).toHaveBeenCalled(), WAIT)
      relay.send({ type: 'agent:devices-applied', added: [], removed: [{ deviceId: A, sessionId: relay.session(A) }] })
      await vi.waitFor(() => expect(agent.sessionId).toBe(relay.session(B)), WAIT)
      up()
      await boot(B)
      expect(helpers.filter((h) => h.udid === A)).toEqual([])
    })
  })

  describe('disconnect()', () => {
    it('stops what ran against every device, and what the agent itself ran', async () => {
      await bothFilled()
      agent.disconnect()
      expect(agent.sessionId).toBeNull()
      await vi.waitFor(() => expect(running(A, 0)).toEqual(NOTHING), WAIT)
      expect(running(B, 1)).toEqual(NOTHING)
      expect(spy.stopRunners).toHaveBeenCalled()
      expect(network.dispose).toHaveBeenCalled()
      expect(simctl.stopKeyboardDaemon).toHaveBeenCalled()
    })

    it('abandons a boot under way', async () => {
      await connect()
      let up = () => {}
      vi.mocked(simctl.waitUntilBooted).mockImplementation(() => new Promise((r) => { up = () => r({ ...devices[0]! } as never) }))
      relay.send({ type: 'device:boot', sessionId: relay.session(A), requestId: 'rq-late', payload: { deviceId: A } })
      await vi.waitFor(() => expect(simctl.waitUntilBooted).toHaveBeenCalled(), WAIT)
      agent.disconnect()
      vi.mocked(network.arm).mockClear()
      up()
      await new Promise((r) => setTimeout(r, 50))
      expect(network.arm).not.toHaveBeenCalled()
    })
  })

  describe('a boot of a device already running', () => {
    it('stops what the boot before it started', async () => {
      await connect()
      await fill(A)
      const before = { helper: of(helpers, A), capture: of(captures, A), log: of(logWatches, A), landings: of(dispatchLogs, A), audio: audios[0]!, stream: streamOf(A) }
      await boot(A)
      expect(before.helper.stop).toHaveBeenCalled()
      expect(before.capture.cancelled).toBe(true)
      expect(before.log.kill).toHaveBeenCalled()
      expect(before.landings.stop).toHaveBeenCalled()
      expect(before.audio.stop).toHaveBeenCalled()
      await vi.waitFor(() => expect(before.stream.readyState).toBe(WebSocket.CLOSED), WAIT)
    })

    it('stops the log stream of the last launch', async () => {
      // With no watch, which would stop it too when the boot starts it again.
      await connect()
      await boot(A)
      await launch(A)
      await vi.waitFor(() => of(logStreams, A), WAIT)
      await boot(A)
      expect(of(logStreams, A).kill).toHaveBeenCalled()
    })

    it('reads trees in the app again only if this boot injected into it', async () => {
      await connect()
      await fill(A)
      vi.mocked(network.arm).mockRejectedValueOnce(new Error('could not arm'))
      await boot(A)
      expect(await tree(A)).toBe('from runner')
      await launch(A)
      expect((await typeAtSilentApp(A)).askedStart).toBe(false)
      await boot(A)
      // The app has not been launched since: no process to wait longer for.
      expect(await tree(A)).toBe('app, launched unknown')
      await launch(A)
      expect((await typeAtSilentApp(A)).askedStart).toBe(true)
    })

    it('counts as not up until it is ready again: a keyboard reset meanwhile waits for it', async () => {
      await connect()
      await boot(A)
      let up = () => {}
      vi.mocked(simctl.waitUntilBooted).mockImplementationOnce(() => new Promise((r) => { up = () => r({ ...devices[0]! } as never) }))
      relay.send({ type: 'device:boot', sessionId: relay.session(A), requestId: 'rq-again', payload: { deviceId: A } })
      await vi.waitFor(() => expect(simctl.waitUntilBooted).toHaveBeenCalledTimes(2), WAIT)
      relay.send({ type: 'device:keyboard-reset', sessionId: relay.session(A) })
      await ask(A, 'ui:tree:request') // the reset before it has been taken up
      expect(simctl.resetKeyboardLanguage).not.toHaveBeenCalled()
      up()
      await replyTo('rq-again')
      await vi.waitFor(() => expect(simctl.resetKeyboardLanguage).toHaveBeenCalledWith(A), WAIT)
    })

    it('ends a capture once: a second boot after it does not have the runner replaced again', async () => {
      await connect()
      await boot(A, { observed: true, touchObservations: true })
      await boot(A)
      await install(A)
      expect(spy.recycle).toHaveBeenCalledTimes(1)
      await boot(A)
      await install(A)
      expect(spy.recycle).toHaveBeenCalledTimes(1)
    })

    it('lets the tree runner go when no automation client booted it', async () => {
      await connect()
      await boot(A)
      expect(spy.unkeep).toHaveBeenCalledWith(A)
    })

    it('stops its tree runner before restarting it onto another service tier', async () => {
      await connect()
      const order: string[] = []
      spy.stopRunner.mockImplementation((id) => { order.push(`runner ${id}`) })
      vi.mocked(simctl.shutdown).mockImplementation(async (id: string) => { order.push(`shutdown ${id}`); status(id, 'shutdown') })
      await boot(A, { serviceTier: { name: 'slim', keep: [] } })
      expect(order).toEqual([`runner ${A}`, `shutdown ${A}`])
    })
  })

  describe.each([
    ['an install', (id: string) => install(id)],
    ['a launch', (id: string) => launch(id)],
  ])('%s', (_, renew) => {
    it('asks again an app that let a tree request pass in silence', async () => {
      await connect()
      await boot(A)
      await launch(A)
      spy.tree.mockResolvedValueOnce({ kind: 'silent' } as ObserverTreeRead)
      expect(await tree(A)).toBe('from runner')
      expect(await tree(A)).toBe('from runner')
      await renew(A)
      expect(await tree(A)).toBe(`app, launched ${PID}`)
    })

    it('waits again for an app a type had given up on', async () => {
      await connect()
      await boot(A)
      await launch(A)
      const first = await typeAtSilentApp(A)
      expect((await typeAtSilentApp(A)).waited).toBeLessThan(first.waited)
      await renew(A)
      expect((await typeAtSilentApp(A)).waited).toBe(first.waited)
    })

    it('stops the log stream of the launch before it', async () => {
      await connect()
      await boot(A)
      await launch(A)
      await vi.waitFor(() => of(logStreams, A), WAIT)
      const before = of(logStreams, A)
      await renew(A)
      expect(before.kill).toHaveBeenCalled()
    })

    it('starts over for an app that kept answering too late to be read', async () => {
      await connect()
      await boot(A)
      await launch(A)
      spy.tree.mockResolvedValue({ kind: 'silent' } as ObserverTreeRead)
      spy.awaitAnswer.mockResolvedValue('answered')
      // Each wait it answers brings it back once more, up to a limit; then the runner has it.
      for (let i = 0; i < 6; i++) { await tree(A); await new Promise((r) => setImmediate(r)) }
      const waits = spy.awaitAnswer.mock.calls.length
      await tree(A)
      expect(spy.awaitAnswer).toHaveBeenCalledTimes(waits)
      await renew(A)
      await tree(A)
      expect(spy.awaitAnswer).toHaveBeenCalledTimes(waits + 1)
    })
  })

  it('names the app of a launch to the reads after it', async () => {
    await connect()
    await boot(A)
    await install(A)
    expect((await ask(A, 'app:launch', { bundleId: 'com.example.other' })).type).toBe('app:launch-done')
    await tree(A)
    expect(spy.tree).toHaveBeenLastCalledWith(A, 'com.example.other', PID)
  })

  // Starting a runner boots a shut-down simulator: one started now would bring the device up under the erase or the tier.
  describe.each<[string, Record<string, unknown>]>([
    ['a restart onto another service tier', { serviceTier: { name: 'slim', keep: [] } }],
    ['a Full reset', { resetMode: 'full-erase' }],
  ])('while %s takes the device down', (_, how) => {
    const goingDown = async () => {
      await connect()
      await boot(A)
      await launch(A)
      let land!: () => void
      vi.mocked(simctl.shutdown).mockImplementationOnce(() => new Promise<void>((r) => { land = () => { status(A, 'shutdown'); r() } }))
      return { land: () => land() }
    }

    it('starts no runner for a tree or a reach asked for then', async () => {
      const { land } = await goingDown()
      spy.tree.mockResolvedValue({ kind: 'silent' })
      expect(await tree(A)).toBe('from runner') // what a read does while the device is up
      spy.runner.mockClear()
      const booted = ask(A, 'device:boot', { deviceId: A, ...how })
      await vi.waitFor(() => expect(simctl.shutdown).toHaveBeenCalled(), WAIT)
      expect(await tree(A)).toMatch(/no app launched/)
      await ask(A, 'ui:reach:request', undefined, { targets: [{ identifier: 'ok' }] })
      expect(spy.runner).not.toHaveBeenCalled()
      expect(spy.reach.mock.calls.filter(([, bundleId]) => bundleId !== '')).toEqual([])
      land()
      expect((await booted).type).toBe('device:ready')
    })

    it.each(['ui:tree:request', 'ui:reach:request'])('starts no runner for a %s the app was still being asked for', async (type) => {
      const { land } = await goingDown()
      spy.tree.mockResolvedValue({ ...treeAnswer(), reach: true } as ObserverTreeRead)
      await tree(A) // says the app answers reach too
      spy.reach.mockClear()
      let list!: () => void
      vi.mocked(simctl.listDevices).mockImplementationOnce(() => new Promise((r) => { list = () => r(devices) }))
      let answer!: () => void
      const silentLater = () => new Promise<{ kind: 'silent' }>((r) => { answer = () => r({ kind: 'silent' }) })
      spy.tree.mockImplementationOnce(silentLater)
      vi.spyOn(AppObserver.prototype, 'reach').mockImplementationOnce(silentLater)
      const booted = ask(A, 'device:boot', { deviceId: A, ...how })
      await vi.waitFor(() => expect(list).toBeDefined(), WAIT)
      const read = ask(A, type, undefined, { targets: [{ identifier: 'ok' }] })
      await vi.waitFor(() => expect(answer).toBeDefined(), WAIT)
      list()
      await vi.waitFor(() => expect(simctl.shutdown).toHaveBeenCalled(), WAIT)
      answer()
      const reply = await read
      expect(JSON.stringify(reply)).toMatch(/shut down or booted again/)
      expect(spy.runner).not.toHaveBeenCalled()
      expect(spy.reach).not.toHaveBeenCalled()
      land()
      expect((await booted).type).toBe('device:ready')
    })
  })

  it('forgets how a single-panel device was held once it is shut down, and only that one\'s', async () => {
    const physicalOrientation = new PhysicalOrientation({ readOrientation: () => Promise.reject(new Error('no devicectl')) })
    await connect({ physicalOrientation })
    await boot(A)
    await boot(B)
    expect(physicalOrientation.last(A)).toBe('portrait')
    await shutdown(A)
    expect(physicalOrientation.last(A)).toBeNull()
    expect(physicalOrientation.last(B)).toBe('portrait')
  })

  // A simulator left with it shown comes up with it hidden (iOS 26.5, once it has ever been hidden). Remembered as
  // shown, the first press asked for it to be hidden and nothing happened.
  describe('the soft keyboard, shown', () => {
    const press = async (): Promise<unknown> => {
      const before = relay.said.length
      relay.send({ type: 'input:keyboard:toggle', sessionId: relay.session(A) })
      const answer = () => relay.said.slice(before).find((m) => m.type === 'keyboard:toggled')
      await vi.waitFor(() => expect(answer()).toBeDefined(), WAIT)
      return answer()!['payload']
    }
    const shown = async () => { await connect(); await boot(A); expect(await press()).toEqual({ visible: true }) }

    it.each<[string, () => Promise<unknown>]>([
      ['a shutdown and a boot', () => shutdown(A)],
      ['a shutdown and a boot outside tapflow', async () => { await shutdown(A); status(A, 'booted') }],
      ['a quit and a boot outside tapflow', async () => { await quitOutside(A); status(A, 'booted') }],
      // Nothing told the agent it went down.
      ['a shutdown the agent did not see', async () => { status(A, 'shutdown') }],
    ])('is shown by the first press after %s', async (_, goDown) => {
      await shown()
      await goDown()
      await boot(A)
      expect(await press()).toEqual({ visible: true })
    })

    describe.each<[string, Record<string, unknown>]>([
      ['a restart onto another service tier', { serviceTier: { name: 'slim', keep: [] } }],
      ['a Full reset', { resetMode: 'full-erase' }],
    ])('%s', (_, how) => {
      it('leaves it to be shown by the first press', async () => {
        await shown()
        await boot(A, how)
        expect(await press()).toEqual({ visible: true })
      })

      it('leaves it to be hidden by the next press when the shutdown failed: the device stayed up', async () => {
        await shown()
        vi.mocked(simctl.shutdown).mockRejectedValueOnce(new Error('device busy'))
        expect((await ask(A, 'device:boot', { deviceId: A, ...how })).type).toBe('device:boot-error')
        expect(await press()).toEqual({ visible: false })
      })
    })

    it('is hidden by the next press when the device stayed up: a boot of a running device, a shutdown that failed', async () => {
      await shown()
      await boot(A)
      expect(await press()).toEqual({ visible: false })
      expect(await press()).toEqual({ visible: true })
      vi.mocked(simctl.shutdown).mockRejectedValueOnce(new Error('device busy'))
      expect((await shutdown(A)).type).toBe('device:shutdown-error')
      expect(await press()).toEqual({ visible: false })
    })
  })

  describe('a multi-panel device', () => {
    function duo() {
      const procs: Array<EventEmitter & { stdin: { end: ReturnType<typeof vi.fn> } }> = []
      let readies = true
      const native = {
        unavailableReason: async () => null, findOrphans: async () => [], killPid: vi.fn(),
        spawn: vi.fn(() => {
          const stdin = Object.assign(new EventEmitter(), { writable: true, write: vi.fn(() => true), end: vi.fn() })
          const proc = Object.assign(new EventEmitter(), { pid: 50_000 + procs.length, stdout: new EventEmitter(), stderr: new EventEmitter(), stdin, kill: vi.fn(() => true) })
          procs.push(proc)
          const pid = `pid ${proc.pid + 1}\n`
          setImmediate(() => proc.stdout.emit('data', Buffer.from(readies ? `${pid}ready\n` : pid)))
          return proc
        }),
      } as unknown as GuestHelperNative
      const readDisplays = vi.fn(async (_udid: string) => ({ result: { displays: [
        { name: 'LCD', displayId: 1, active: true, currentOrientation: 'rot0', type: { integrated: {} } },
        { name: 'LCD-1', displayId: 3, active: false, currentOrientation: 'rot90', type: { integrated: {} } },
      ] } }))
      const panelState = new PanelState({ readDisplays }, 50)
      const forget = vi.spyOn(panelState, 'forget')
      const panel = (screenId: number, uuid: string, deviceName: string, width: number, height: number) =>
        ({ screenId, uuid, deviceName, width, height, scale: 3, nativeOrientation: 0, chromeId: `chrome.${deviceName}` })
      const panels = [panel(1, 'COVER', 'primary', 1398, 2034), panel(3, 'OPEN', 'primary-1', 2007, 2853)]
      Object.assign(simctl, {
        integratedPanelCounts: vi.fn(async (types: string[]) => new Map(types.map((t) => [t, 2]))),
        typePanels: vi.fn(async () => panels), integratedScreens: vi.fn(async () => panels),
      })
      const options: Partial<IOSAgentOptions> = {
        guestHelperNative: native, panelState, panelPollMs: 20,
        physicalOrientation: new PhysicalOrientation({ readOrientation: async () => ({ result: { deviceOrientation: 'portrait' } }) }),
      }
      const readsOf = (id: string) => readDisplays.mock.calls.filter(([udid]) => udid === id).length
      return { options, procs, forget, readsOf, silence: () => { readies = false } }
    }

    // Through a real connect, twice: the list of multi-panel devices is built anew by each one, and input must see the
    // new list.
    it('is driven by its own helper after a reconnect too, and its panel is no longer read once shut down', async () => {
      const { options, procs, forget, readsOf } = duo()
      await connect(options)
      await boot(A)
      expect(procs).toHaveLength(1)
      await reconnect()
      await boot(A)
      expect(procs).toHaveLength(1)
      expect(helpers).toEqual([])
      const polled = async () => {
        const from = readsOf(A)
        await vi.waitFor(() => expect(readsOf(A)).toBeGreaterThan(from + 2), WAIT)
      }
      await polled()

      forget.mockClear()
      await shutdown(A)
      expect(procs[0]!.stdin.end).toHaveBeenCalled()
      expect(forget).toHaveBeenCalledWith(A)
      await new Promise((r) => setTimeout(r, 30)) // a read already under way
      const atShutdown = readsOf(A)
      await new Promise((r) => setTimeout(r, 150))
      expect(readsOf(A)).toBe(atShutdown)

      await boot(A)
      expect(procs).toHaveLength(2)
      await polled()
    })

    it('has its helper stopped when it is quit outside tapflow', async () => {
      const { options, procs } = duo()
      await connect(options)
      await boot(A)
      await boot(B)
      await quitOutside(A)
      expect(procs[0]!.stdin.end).toHaveBeenCalled()
      expect(procs[1]!.stdin.end).not.toHaveBeenCalled()
    })

    it('is not polled after a reconnect until a session boots it, and has its helper stopped when the agent stops', async () => {
      const { options, procs, readsOf } = duo()
      await connect(options)
      await boot(A)
      await reconnect()
      await new Promise((r) => setTimeout(r, 30)) // a read already under way
      const from = readsOf(A)
      await new Promise((r) => setTimeout(r, 150))
      expect(readsOf(A)).toBe(from)
      await boot(A)
      await vi.waitFor(() => expect(readsOf(A)).toBeGreaterThan(from + 2), WAIT)
      expect(procs[0]!.stdin.end).not.toHaveBeenCalled()
      agent.disconnect()
      expect(procs[0]!.stdin.end).toHaveBeenCalled()
    })

    it('has its helper stopped when the relay removes it', async () => {
      const { options, procs } = duo()
      await connect(options)
      await boot(A)
      await boot(B)
      relay.send({ type: 'agent:devices-applied', added: [], removed: [{ deviceId: A, sessionId: relay.session(A) }] })
      await vi.waitFor(() => expect(procs[0]!.stdin.end).toHaveBeenCalled(), WAIT)
      expect(procs[1]!.stdin.end).not.toHaveBeenCalled()
    })

    it('has a helper that never came up stopped with the boot it failed', async () => {
      const { options, procs, silence } = duo()
      silence()
      await connect({ ...options, helperBootReadyMs: 150 })
      expect((await ask(A, 'device:boot', { deviceId: A })).type).toBe('device:boot-error')
      expect(procs[0]!.stdin.end).toHaveBeenCalled()
    })
  })

  // A handler that throws before its first await throws into the socket listener, which swallows it. Made `async`, the
  // same throw is an unhandled rejection, and the CLI ends the process on one (`packages/cli/src/index.ts`).
  describe('a message without a payload', () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, '../IOSAgent.ts'), 'utf8')
    const dispatcher = source.slice(source.search(/private (async )?handleRelayMessage\(/))
    const types = [...new Set([...dispatcher.matchAll(/^ {6}case '([a-z:-]+)'/gm)].map((m) => m[1]!))]

    it('finds the types the agent dispatches', () => {
      // Exact: a case that moved out of this file's switch would otherwise leave the list, and its test, in silence.
      expect(types).toHaveLength(35)
      expect(types).toEqual(expect.arrayContaining(['app:install', 'input:touch:start', 'clipboard:write', 'device:boot']))
    })

    it.each(types)('%s leaves the agent answering, with no unhandled rejection', async (type) => {
      const unhandled: unknown[] = []
      const note = (e: unknown) => { unhandled.push(e) }
      process.on('unhandledRejection', note)
      try {
        await connect()
        await boot(A)
        await launch(A)
        relay.send({ type, sessionId: relay.session(A), requestId: 'rq-bare' })
        // B, which the message was not about, and which no shutdown or boot above can have taken down.
        await boot(B)
        await new Promise((r) => setImmediate(r))
        expect(unhandled).toEqual([])
      } finally {
        process.off('unhandledRejection', note)
      }
    })
  })
})
