import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'

// What asks `SessionBoots` whether it is stale, for the askers no other test holds. No socket: each piece of work is parked
// at its wait, something happens to the device, and the wait is let go.

const audio = vi.hoisted(() => ({ opened: null as ((port: number) => void) | null, stop: vi.fn() }))
vi.mock('../AudioCaptureStreamer', async (importOriginal) => ({
  ...await importOriginal<typeof import('../AudioCaptureStreamer')>(),
  AudioCaptureStreamer: vi.fn(function () {
    return { listen: () => new Promise<number>((r) => { audio.opened = r }), frames: () => new ReadableStream({}), updatePids: vi.fn(), stop: audio.stop }
  }),
}))
vi.mock('@tapflowio/audiotap-helper', () => ({ ensureHelperApp: vi.fn(), launchAudioHelper: vi.fn(), isAudioSupported: () => true }))

import { IOSAgent } from '../IOSAgent'
import type { SessionAudio } from '../SessionAudio'
import type { SessionBoots } from '../SessionBoots'
import type { SimctlWrapper } from '../SimctlWrapper'
import type { SimulatorNetwork } from '../SimulatorNetwork'

type Session = { deviceId: string; sessionId: string }
interface State { boots: SessionBoots; audio: SessionAudio; frame: { rotation: unknown } }
interface Internals {
  ws: unknown
  deviceStates: Map<string, State>
  initDeviceStates(sessions: Session[]): void
  applyDevices(added: Session[], removed: Session[]): void
  handleRelayMessage(msg: Record<string, unknown>): void
  deviceBoot: { boot(state: State, request: { sessionId: string; deviceId: string; fullErase?: boolean }): Promise<void> }
  frames: { resendTurn(deviceId: string): void }
  networkRequests: { set(request: { sessionId: string; requestId: string; payload: unknown }): Promise<void> }
  captures: {
    change(udid: string, on: boolean, isStale: () => boolean, apply: () => unknown): unknown
    reinstallWaits(udid: string): boolean
    freshRunner(udid: string, isStale: () => boolean, waitMs: number): Promise<boolean>
  }
}

const SESSION: Session = { deviceId: 'dev-1', sessionId: 's1' }
function parked<T>() {
  let resolve!: (value: T) => void, reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

function setup() {
  const device = { id: 'dev-1', name: 'iPhone', status: 'booted', osVersion: '26.5' }
  const simctl = {
    listDevices: vi.fn(async () => [device]), boot: vi.fn(async () => {}), shutdown: vi.fn(async () => {}), erase: vi.fn(async () => {}),
    waitUntilBooted: vi.fn((_id: string, _opts: { isStale(): boolean }) => new Promise(() => {})),
    clearAppData: vi.fn(async () => {}), stopKeyboardDaemon: vi.fn(),
  }
  const network = { forget: vi.fn(async () => {}), arm: vi.fn(async () => {}), setEnforcementLostHandler: vi.fn(), setOffline: vi.fn(async () => {}), state: vi.fn(() => ({ offline: false, available: true })), dispose: vi.fn() }
  const agent = new IOSAgent({ network: network as unknown as SimulatorNetwork }, simctl as unknown as SimctlWrapper)
  const internals = agent as unknown as Internals
  const sent: Array<{ type: string }> = []
  internals.ws = { readyState: WebSocket.OPEN, send: (d: string) => { sent.push(JSON.parse(d)) }, close: () => {} }
  internals.initDeviceStates([SESSION])
  return { agent, internals, simctl, network, device, sent, state: internals.deviceStates.get('s1')! }
}

describe('IOSAgent: work that waits on a device', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it.each([
    ['its device leaves', (s: ReturnType<typeof setup>) => s.internals.applyDevices([], [SESSION])],
    ['the agent disconnects', (s: ReturnType<typeof setup>) => s.agent.disconnect()],
  ])('a boot goes no further once %s', async (_what, happen) => {
    const s = setup()
    const list = parked<unknown[]>()
    s.simctl.listDevices.mockReturnValueOnce(list.promise as never)
    const boot = s.internals.deviceBoot.boot(s.state, SESSION)
    happen(s)
    list.resolve([s.device])
    await boot
    expect(s.simctl.boot).not.toHaveBeenCalled()
  })

  it('a boot goes on when nothing happened, and its wait for the device ends once it is stale', async () => {
    const s = setup()
    void s.internals.deviceBoot.boot(s.state, SESSION)
    await vi.waitFor(() => expect(s.simctl.waitUntilBooted).toHaveBeenCalled())
    const { isStale } = s.simctl.waitUntilBooted.mock.calls[0]![1]
    expect(isStale()).toBe(false)
    s.state.boots.retire('shut-down')
    expect(isStale()).toBe(true)
  })

  it.each([[false, 1], [true, 0]])('a failed erase puts the device back up unless it was shut down meanwhile (%s)', async (shutDown, boots) => {
    const s = setup()
    const erase = parked<void>()
    s.simctl.erase.mockReturnValueOnce(erase.promise)
    const boot = s.internals.deviceBoot.boot(s.state, { ...SESSION, fullErase: true })
    await vi.waitFor(() => expect(s.simctl.erase).toHaveBeenCalled())
    if (shutDown) s.state.boots.retire('shut-down')
    erase.reject(new Error('erase failed'))
    await boot
    expect(s.simctl.boot).toHaveBeenCalledTimes(boots)
  })

  it('a data clear that waits is stale once the simulator is quit outside tapflow', async () => {
    const s = setup()
    s.state.boots.booted = true
    s.internals.captures.reinstallWaits = () => true
    let stale: (() => boolean) | undefined
    s.internals.captures.freshRunner = (_udid, isStale) => { stale = isStale; return new Promise(() => {}) }
    s.internals.handleRelayMessage({ type: 'app:clear-state', sessionId: 's1', requestId: 'c1', payload: { bundleId: 'com.example.app' } })
    expect(stale!()).toBe(false)
    s.state.boots.booted = false
    expect(stale!()).toBe(true)
  })

  it('a held reset gives a new tree runner the time an install does', async () => {
    const s = setup()
    s.state.boots.booted = true
    const waits: number[] = []
    s.internals.captures.freshRunner = (_udid, _isStale, waitMs) => { waits.push(waitMs); return new Promise(() => {}) }
    s.internals.handleRelayMessage({ type: 'device:run-reset', sessionId: 's1', requestId: 'r1', payload: { apps: [] } })
    await vi.waitFor(() => expect(waits).toEqual([30_000]))
  })

  it('a run\'s boot of a running device gives a new tree runner that time too', async () => {
    const s = setup()
    s.simctl.waitUntilBooted.mockResolvedValue(s.device)
    const waits: number[] = []
    s.internals.captures.freshRunner = (_udid, _isStale, waitMs) => { waits.push(waitMs); return new Promise(() => {}) }
    s.internals.handleRelayMessage({ type: 'device:boot', sessionId: 's1', requestId: 'b1', payload: { deviceId: 'dev-1', runReset: { clear: [], uninstall: [] } } })
    await vi.waitFor(() => expect(waits).toEqual([30_000]))
  })

  it('a viewer that comes back is told the network state, and no request is answered', async () => {
    const s = setup()
    s.state.boots.booted = true
    s.internals.handleRelayMessage({ type: 'network:request-state', sessionId: 's1' })
    await vi.waitFor(() => expect(s.sent).toEqual([{ type: 'network:state', sessionId: 's1', payload: { offline: false, available: true } }]))
  })

  // Unlike the clear above, which counts a quit outside tapflow too.
  it.each([
    ['an observation change', { type: 'capture:observe', sessionId: 's1', payload: { on: true } }],
    ['a run reset', { type: 'device:run-reset', sessionId: 's1', requestId: 'r1', payload: { apps: [] } }],
  ])('%s is not stale for a quit outside tapflow, and is for a shutdown', async (_what, request) => {
    const s = setup()
    s.state.boots.booted = true
    let stale: (() => boolean) | undefined
    s.internals.captures.change = (_udid, _on, isStale) => { stale = isStale }
    s.internals.captures.freshRunner = (_udid, isStale) => { stale = isStale; return new Promise(() => {}) }
    s.internals.handleRelayMessage(request)
    await vi.waitFor(() => expect(stale).toBeDefined())
    s.state.boots.booted = false
    expect(stale!()).toBe(false)
    s.state.boots.retire('shut-down')
    expect(stale!()).toBe(true)
  })

  it.each([[false, 1], [true, 0]])('a network request goes on after a reconnect that restarted nothing (restarted: %s)', async (restarted, switches) => {
    const s = setup()
    const list = parked<unknown[]>()
    s.simctl.listDevices.mockReturnValueOnce(list.promise as never)
    const set = s.internals.networkRequests.set({ sessionId: 's1', requestId: 'n1', payload: { offline: true } })
    await vi.waitFor(() => expect(s.simctl.listDevices).toHaveBeenCalled())
    s.internals.initDeviceStates([SESSION]) // a new state object for the session, at the same number
    if (restarted) s.internals.deviceStates.get('s1')!.boots.retire('shut-down')
    list.resolve([s.device])
    await set
    expect(s.network.setOffline).toHaveBeenCalledTimes(switches)
  })

  it('a turn is not sent to a session that is booting', () => {
    const s = setup()
    Object.assign(s.state.frame, { chrome: { width: 1, height: 1 }, rotation: 90 })
    const boot = s.state.boots.begin()
    s.internals.frames.resendTurn('dev-1')
    expect(s.sent).toEqual([])
    boot.end()
    s.internals.frames.resendTurn('dev-1')
    expect(s.sent.map((m) => m.type)).toEqual(['session:chrome'])
  })

  it('audio asks the boots of its own session', async () => {
    const s = setup()
    s.state.audio.start({ readyState: WebSocket.OPEN } as WebSocket)
    s.state.boots.retire('shut-down')
    audio.opened!(54321)
    await vi.waitFor(() => expect(audio.stop).toHaveBeenCalledOnce())
  })
})
