import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { bootAbandonMessage, type BootAbandonReason } from '@tapflowio/agent-core'

// What asks `SessionBoots` whether it is stale or whether the device is up, for the askers no other test holds. No socket
// and no emulator: each piece of work is parked at its wait, something happens to the device, and the wait is let go.

vi.mock('../EmulatorLauncher', async (original) => ({
  ...await original<typeof import('../EmulatorLauncher')>(),
  probeEmulator: () => ({ state: 'running', pid: 1 }), findEmulatorPid: () => null,
}))
const video = vi.hoisted(() => ({ sizeChange: null as ((w: number, h: number, skin: string) => void) | null }))
vi.mock('../emulator/EmulatorVideo', () => ({
  EmulatorVideo: vi.fn(function (_client: unknown, options: { onSizeChange: typeof video.sizeChange }) {
    video.sizeChange = options.onSizeChange
    return { start: () => new Promise(() => {}), stop: () => {} }
  }),
}))
vi.mock('../emulator/EmulatorGrpcClient', () => ({
  EmulatorGrpcClient: vi.fn(function () { return { getDisplaySize: async () => null, close: () => {} } }),
}))

import type { DeviceBoot } from '../DeviceBoot'
import { AndroidAgent } from '../AndroidAgent'
import type { AdbWrapper } from '../AdbWrapper'
import type { SessionBoots } from '../SessionBoots'
import type { RunReset } from '../RunReset'
import type { NetworkRequests } from '../NetworkRequests'
import type { SessionAppLogs } from '../SessionAppLogs'
import type { DeviceRotation, RotatedDevice } from '../DeviceRotation'
import type { DeviceTeardown, TornDownSession } from '../DeviceTeardown'
import type { SessionBackend } from '../SessionBackend'
import type { SessionStream } from '../SessionStream'
import type { SettledDisplay } from '../SettledDisplay'
import type { TestScreen } from './screenOf'
import { serve } from './servedBy'

type Session = { deviceId: string; sessionId: string }
type State = Record<string, unknown> & { boots: SessionBoots; screen: TestScreen }
type Internals = Record<string, (...args: never[]) => unknown> & { deviceStates: Map<string, State>; ws: unknown; deviceBoot: { deps: object } & Pick<DeviceBoot, 'boot'>; teardown: { settledProbe(): Promise<string> } & Pick<DeviceTeardown, 'shutDown'> }

type StreamInternals = { socket: unknown; restart(): Promise<void>; startGrpc(ws: unknown, serial: string, owns: () => boolean, o: { restart: boolean }): Promise<void> }

const SESSION: Session = { deviceId: 'avd:Pixel', sessionId: 's1' }
const STEPS = ['list', 'exit', 'port', 'serial', 'booted', 'list again', 'socket', 'stream', 'reset', 'late clears', 'network'] as const
type Step = (typeof STEPS)[number]

function gate() {
  let open!: () => void, fail!: (e: Error) => void
  const wait = new Promise<void>((resolve, reject) => { open = resolve; fail = reject })
  return { wait, open, fail }
}

/** An agent holding one session, whose boot is a list of steps that each say they ran. The boot waits at `at`. */
function setup(at?: Step) {
  const trace: string[] = []
  const sent: Array<Record<string, unknown>> = []
  const hold = gate()
  const step = async <T>(name: Step, value: T): Promise<T> => { trace.push(name); if (name === at) await hold.wait; return value }
  const device = { id: SESSION.deviceId, name: 'Pixel', platform: 'android', status: 'booted' }
  const listDevices = vi.fn(() => step(trace.includes('list') ? 'list again' : 'list', [device]))
  const adb = new Proxy({ listDevices, getSerial: () => 'emulator-5554', setAirplaneMode: vi.fn(async (_s: string, offline: boolean) => ({ confirmed: true, offline })), setSerial: () => {}, clearSerial: () => {}, then: undefined } as Record<string, unknown>,
    { get: (known, name: string) => (name in known ? known[name] : (known[name] = vi.fn(async () => undefined))) })
  const agent = new AndroidAgent({}, adb as unknown as AdbWrapper)
  const internals = agent as unknown as Internals
  internals.ws = { readyState: WebSocket.OPEN, send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>) }, close: () => {} }
  const launcher = { waitForExit: () => step('exit', undefined), launch: () => {}, findSerial: () => step('serial', 'emulator-5554'), waitForBoot: () => step('booted', undefined) }
  const streamWs = { readyState: WebSocket.OPEN, close: vi.fn() }
  const network = (internals as unknown as { networkRequests: NetworkRequests }).networkRequests
  const clearAtBoot = vi.spyOn(network, 'clearAtBoot').mockImplementation(() => step('network', undefined))
  const stubs = {
    grpcPorts: { reserve: vi.fn(() => step('port', 18600)), release: vi.fn() },
    dataClear: { lateClears: vi.fn(() => step('late clears', undefined)) },
    deviceLean: { reconcile: vi.fn(async () => {}) }, observation: { boot: vi.fn() },
  }
  Object.assign(internals.deviceBoot.deps, stubs, { launcher })
  const runReset = (internals as unknown as { runReset: RunReset }).runReset
  const reset = vi.spyOn(runReset, 'reset').mockImplementation(() => step('reset', { done: [], failed: [] }))
  const postures = (internals as unknown as { postures: Record<string, unknown> }).postures
  postures['report'] = vi.fn(async () => {})
  internals.initDeviceStates!(...[[SESSION]] as never[])
  const state = internals.deviceStates.get('s1')!
  const stream = state.stream as SessionStream
  vi.spyOn(stream, 'open').mockImplementation(() => step('socket', streamWs as unknown as WebSocket))
  const start = vi.spyOn(stream, 'start').mockImplementation(() => step('stream', undefined))
  const sendChrome = vi.spyOn(state.screen, 'sendChrome').mockImplementation(() => {})
  const boot = () => internals.deviceBoot.boot(internals.deviceStates.get('s1') as never, { ...SESSION, fullErase: true, requestId: 'b1', runReset: { uninstall: [], clear: [] } })
  return { agent, internals, postures, adb: adb as Record<string, ReturnType<typeof vi.fn>>, state, stream: stream as unknown as StreamInternals, start, stubs, runReset, reset, sendChrome, clearAtBoot, streamWs, trace, sent, hold, boot,
    answers: () => sent.filter((m) => m.type === 'device:ready' || m.type === 'device:boot-error') }
}
type Setup = ReturnType<typeof setup>

const retire = (s: Setup, reason: BootAbandonReason) => s.state.boots.retire(reason)
const setUp = (s: Setup, up: boolean) => { s.state.boots.booted = up }
const isUp = (s: Setup) => s.state.boots.booted
const call = (s: Setup, name: string, ...args: unknown[]) => s.internals[name]!(...args as never[])
const shutDown = (s: Setup) => s.internals.teardown.shutDown(s.state as unknown as TornDownSession, { sessionId: 's1', deviceId: SESSION.deviceId, requestId: 'd1' })
const abandoned = (reason: BootAbandonReason) => ({ type: 'device:boot-error', sessionId: 's1', requestId: 'b1', message: bootAbandonMessage(reason) })
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('AndroidAgent: work that waits on a device', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('a boot runs every step and says the device is up', async () => {
    const s = setup()
    await s.boot()
    expect(s.trace).toEqual(STEPS)
    expect(s.answers()).toMatchObject([{ type: 'device:ready', requestId: 'b1' }])
    expect(isUp(s)).toBe(true)
    // Ended: what retires the device later must not keep a reason for a boot that has answered.
    expect((s.state.boots as unknown as { running: Set<number> }).running.size).toBe(0)
  })

  it('hands a boot request over as the relay put it', () => {
    const s = setup(), asked = vi.spyOn(s.internals.deviceBoot, 'boot').mockResolvedValue()
    const ask = (payload: object) => { call(s, 'handleRelayMessage', { type: 'device:boot', sessionId: 's1', requestId: 'b1', payload: { deviceId: SESSION.deviceId, ...payload } }); return asked.mock.calls.at(-1) }
    const plain = { ...SESSION, requestId: 'b1', fullErase: false, tier: { secureContext: false, external: false }, runReset: undefined, observeTouches: false }
    expect(ask({})).toEqual([s.state, plain])
    const runReset = { uninstall: ['com.a'], clear: [] }
    expect(ask({ resetMode: 'full-erase', secureContext: true, runReset, observed: true, touchObservations: true })![1]).toEqual({ ...plain, fullErase: true, tier: { secureContext: true, external: false }, runReset, observeTouches: true })
    expect(ask({ external: true, observed: true })![1]).toEqual({ ...plain, tier: { secureContext: false, external: true } })
  })

  it('owns the emulator a boot launched, and starts none once the relay is gone', async () => {
    const s = setup(), owned = (s.internals as unknown as { ownedDevices: Set<string> }).ownedDevices
    await s.boot()
    expect([...owned]).toEqual([SESSION.deviceId])
    s.trace.length = 0
    s.internals.ws = { readyState: WebSocket.CLOSING, send: () => {} }
    await s.boot()
    expect(s.trace).toEqual([])
  })

  it.each(STEPS)('a boot overtaken at "%s" goes no further and says why', async (at) => {
    const s = setup(at)
    const boot = s.boot()
    await vi.waitFor(() => expect(s.trace.at(-1)).toBe(at))
    retire(s, 'shut-down')
    s.hold.open()
    await boot
    expect(s.trace).toEqual(STEPS.slice(0, STEPS.indexOf(at) + 1))
    expect(s.answers()).toEqual([abandoned('shut-down')])
    expect(isUp(s)).toBe(false)
    if (at === 'socket') expect(s.streamWs.close).toHaveBeenCalled()
  })

  it('a step that fails because the boot was overtaken is not reported as a failed boot', async () => {
    const s = setup('stream')
    const boot = s.boot()
    await vi.waitFor(() => expect(s.trace.at(-1)).toBe('stream'))
    retire(s, 'superseded')
    s.hold.fail(new Error('capture ended'))
    await boot
    expect(s.answers()).toEqual([abandoned('superseded')])
  })

  it('the stream and the reset a boot starts can ask whether it was overtaken', async () => {
    const s = setup('reset')
    void s.boot()
    await vi.waitFor(() => expect(s.trace.at(-1)).toBe('reset'))
    const owns = s.start.mock.calls[0]![1]
    const isStale = s.reset.mock.calls[0]![2]
    expect([owns(), isStale()]).toEqual([true, false])
    retire(s, 'shut-down')
    expect([owns(), isStale()]).toEqual([false, true])
  })

  it.each([
    ['its device leaves', 'shut-down', (s: Setup) => call(s, 'applyDevices', [], [SESSION])],
    ['the agent disconnects', 'relay-lost', (s: Setup) => s.agent.disconnect()],
    ['the relay is lost', 'relay-lost', (s: Setup) => call(s, '_scheduleReconnect')],
  ])('a boot goes no further once %s, and has no session to answer', async (_what, reason, happen) => {
    const s = setup('list')
    const boot = s.boot()
    happen(s)
    s.hold.open()
    await boot
    s.agent.disconnect()
    expect(s.trace).toEqual(['list'])
    expect(s.answers()).toEqual([])
    expect(warn.mock.calls.flat().join('\n')).toContain(`abandoned (${reason})`)
  })

  it.each([[false, 1], [true, 0]])('the network report after the ready is not sent for a boot overtaken before its turn (%s)', async (overtaken, reports) => {
    const s = setup()
    const before = gate()
    s.adb.airplaneMode!.mockImplementationOnce(() => before.wait)
    call(s, 'handleRelayMessage', { type: 'network:set', sessionId: 's1', requestId: 'n1', payload: { offline: true } })
    await s.boot()
    if (overtaken) retire(s, 'shut-down')
    before.open()
    await settle()
    expect(s.sent.filter((m) => m.type === 'network:state' && !m.requestId)).toHaveLength(reports)
  })

  // The switch ahead of it reads once; the boot's clear and its report once each.
  it.each([[false, 3], [true, 1]])('a boot overtaken before its turn does not touch airplane mode (%s)', async (overtaken, reads) => {
    const s = setup()
    s.clearAtBoot.mockRestore()
    const before = gate()
    s.adb.airplaneMode!.mockImplementationOnce(() => before.wait)
    call(s, 'handleRelayMessage', { type: 'network:set', sessionId: 's1', requestId: 'n1', payload: { offline: true } })
    const boot = s.boot()
    await vi.waitFor(() => expect(s.trace.at(-1)).toBe('late clears'))
    await settle()
    if (overtaken) retire(s, 'shut-down')
    before.open()
    await boot
    await settle()
    expect(s.adb.airplaneMode).toHaveBeenCalledTimes(reads)
  })

  it.each([
    ['nothing happened', () => {}, 1],
    ['a boot took over', (s: Setup) => retire(s, 'superseded'), 0],
    ['its session went', (s: Setup) => s.internals.deviceStates.delete('s1'), 0],
  ])('a stream restart starts the stream again only when %s', async (_what, happen, starts) => {
    vi.useFakeTimers()
    const s = setup()
    s.stream.socket = s.streamWs
    const restart = s.stream.restart()
    await vi.advanceTimersByTimeAsync(1000)
    happen(s)
    await vi.advanceTimersByTimeAsync(1000)
    await restart
    expect(s.start).toHaveBeenCalledTimes(starts)
  })

  it('a held reset whose session went is an error, not a report', async () => {
    const s = setup('reset')
    const reset = s.runReset.resetHeld('s1', [])
    s.internals.deviceStates.delete('s1')
    s.hold.open()
    expect(await reset).toMatchObject({ type: 'device:run-reset-error' })
  })

  it('a shutdown whose session went while it was confirmed does not say the device is off', async () => {
    const s = setup()
    s.adb.shutdown!.mockRejectedValue(new Error('console refused'))
    s.internals.teardown.settledProbe = async () => { s.internals.deviceStates.delete('s1'); return 'gone' }
    await shutDown(s)
    expect(s.sent).toMatchObject([{ type: 'device:shutdown-error', requestId: 'd1' }])
  })
})

describe('AndroidAgent: what asks whether the device is up', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('a shutdown leaves the device down', async () => {
    const s = setup()
    setUp(s, true)
    await shutDown(s)
    expect(isUp(s)).toBe(false)
  })

  it('an input on a device that is up asks adb nothing before its answer', async () => {
    const s = setup()
    setUp(s, true)
    serve(s.state.backend, { touchHelper: { pressButton: async () => 'delivered', stop: () => {} } })
    call(s, 'handleRelayMessage', { type: 'input:button', sessionId: 's1', requestId: 'i1', payload: { name: 'home' } })
    await vi.waitFor(() => expect(s.sent).toMatchObject([{ type: 'input:done', requestId: 'i1' }]))
    expect(s.adb.listDevices).not.toHaveBeenCalled()
  })

  it.each([[true], [false]])('a posture change is finished for the session only when its device is up (%s)', async (up) => {
    const s = setup()
    setUp(s, up)
    s.postures['beginPosture'] = async () => ({ serial: 'emulator-5554', before: null })
    const finish = vi.fn(async (..._args: unknown[]) => {})
    s.postures['carryRotation'] = finish
    await s.agent.setPosture(SESSION.deviceId, '1')
    expect(finish.mock.calls[0]![0]).toBe(up ? s.state : null)
  })

  it.each([[true], [false]])('an app log watch starts its stream only on a device that is up (%s)', (up) => {
    const s = setup()
    setUp(s, up)
    const logs = s.state.appLogs as SessionAppLogs
    logs.watch('w1', 'com.example.app')
    expect((logs as unknown as { watcher: unknown }).watcher !== null).toBe(up)
    logs.stop()
  })

  // The boot sends its own chrome once the values have settled: one before it describes a screen still changing.
  const reads: Array<[string, (s: Setup) => unknown]> = [
    ['a fold', (s) => {
      serve(s.state.backend, { scrcpySession: {} })
      vi.spyOn((s.internals as unknown as { settled: SettledDisplay }).settled, 'read').mockResolvedValue({ rotation: 0 } as never)
      return (s.postures as { carryRotation(...args: unknown[]): unknown }).carryRotation(s.state, 'emulator-5554', 90)
    }],
    ['the screen watch', (s) => { s.state.screen.watch('emulator-5554', 'PORTRAIT', () => true); return vi.advanceTimersByTimeAsync(2500) }],
    ['a frame of another size', async (s) => {
      void s.stream.startGrpc(s.streamWs, 'emulator-5554', () => true, { restart: true })
      await vi.waitFor(() => expect((s.state.backend as SessionBackend).emulatorVideo).not.toBeNull())
      video.sizeChange!(1, 2, 'PORTRAIT')
    }],
    ['a run standing the body up', (s) => (s.internals as unknown as { rotation: DeviceRotation }).rotation.standUpHeld(s.state as unknown as RotatedDevice, 'emulator-5554', () => false)],
    ['a rotation', (s) => { s.state.screen.body = 0; return call(s, 'handleRelayMessage', { type: 'input:rotate', sessionId: 's1', payload: { orientation: 'landscape' } }) }],
  ]
  it.each(reads.flatMap(([what, read]) => [true, false].map((up) => ({ what, read, up }))))('a screen that changed with $what is described only when the device is up ($up)', async ({ read, up }) => {
    vi.useFakeTimers()
    const s = setup()
    setUp(s, up)
    serve(s.state.backend, { grpcClient: { close: () => {} } })
    const reconcile = vi.fn(async () => true)
    Object.assign((s.internals as unknown as { rotation: object }).rotation, { turnBodyTo: async () => 0 })
    Object.assign(s.state.screen, { reconcileSerial: reconcile })
    await read(s)
    await vi.advanceTimersByTimeAsync(10)
    expect(reconcile).toHaveBeenCalled()
    expect(s.sendChrome).toHaveBeenCalledTimes(up ? 1 : 0)
    s.state.screen.stopWatching()
  })
})
