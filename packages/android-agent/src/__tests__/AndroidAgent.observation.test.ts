import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

// What turns a device's touch watch on and off, which touches it is told of, and which app they are of. Messages in; the
// watch is made up and says what it was told.

type Made = { deps: TouchWatchDeps; app: () => string | undefined; log: unknown[][] }
const made = vi.hoisted(() => [] as Made[])
vi.mock('../TouchWatch', () => ({
  TouchWatch: vi.fn(function (deps: TouchWatchDeps, _serial: string, app: () => string | undefined) {
    const log: unknown[][] = [], says = (what: string) => (...args: unknown[]) => { log.push([what, ...args]) }
    made.push({ deps, app, log })
    return { down: says('down'), move: says('move'), up: says('up'), cancel: says('cancel'), stop: says('stop'), heldUp: () => undefined }
  }),
}))

import { AndroidAgent } from '../AndroidAgent'
import { toNaturalPoint } from '../SessionScreen'
import type { AdbWrapper } from '../AdbWrapper'
import type { TouchWatchDeps } from '../TouchWatch'
import type { TestScreen } from './screenOf'
import { serve } from './servedBy'

const ID = 'avd:Pixel'
type State = { boots: { booted: boolean }; backend: unknown; stream: object; screen: TestScreen }

function setup() {
  made.length = 0
  const sent: Array<Record<string, unknown>> = []
  const known: Record<string, unknown> = { getSerial: () => 'emulator-5554', then: undefined, listDevices: async () => [{ id: ID, name: 'Pixel', platform: 'android', status: 'booted' }] }
  const adb = new Proxy(known, { get: (k, name: string) => (name in k ? k[name] : (k[name] = async () => undefined)) })
  const agent = new AndroidAgent({}, adb as unknown as AdbWrapper)
  const internals = agent as unknown as Record<string, (...args: unknown[]) => unknown> & { deviceStates: Map<string, State>; teardown: { endSession(state: unknown): void } } & Record<string, unknown>
  Object.assign(internals, {
    ws: { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>) }, close: () => {} },
  })
  Object.assign((agent as unknown as { deviceBoot: { deps: object } }).deviceBoot.deps, {
    networkRequests: { clearAtBoot: async () => {}, reportReady: () => {} },
    postures: { report: async () => {} }, deviceLean: { reconcile: async () => {} },
  })
  const register = () => {
    internals.initDeviceStates!([{ deviceId: ID, sessionId: 's1' }])
    const state = internals.deviceStates.get('s1')!
    Object.assign(state.stream, { open: async () => ({ readyState: WebSocket.OPEN, close: () => {} }), start: async () => {} })
    Object.assign(state.screen, { videoWidth: 1000, videoHeight: 2000, sendChrome: () => {} })
    state.boots.booted = true
    serve(state.backend, { scrcpySession: { stop: () => {}, control: { isReady: () => true, touchDown: () => undefined, touchMove: () => undefined, touchUp: () => undefined, touchCancel: () => undefined } } })
    return state
  }
  register()
  const ask = async (type: string, rest: object = {}) => { internals.handleRelayMessage!({ type, sessionId: 's1', requestId: 'r1', ...rest }); await settle() }
  const point = (x: number, y: number) => ({ payload: { x, y } })
  return {
    agent, known, internals, sent, register, ask, state: () => internals.deviceStates.get('s1')!,
    arm: (on: unknown = true) => ask('capture:observe', { payload: { on } }),
    down: (x: number, y: number) => ask('input:touch:start', point(x, y)), move: (x: number, y: number) => ask('input:touch:move', point(x, y)),
    boot: (payload: object) => ask('device:boot', { payload: { deviceId: ID, ...payload } }),
    install: (bundleId?: string) => ask('app:install', { payload: { filePath: '/builds/app.apk', ...(bundleId ? { bundleId } : {}) } }),
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))
const told = (i = 0) => made[i]!.log.map(([what]) => what)

describe('AndroidAgent: observing touches', () => {
  beforeEach(() => { for (const l of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, l).mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('a boot starts a watch only for a recorded person, on a relay that keeps what it says', async () => {
    const s = setup()
    for (const payload of [{}, { observed: true }, { touchObservations: true }]) await s.boot(payload)
    await vi.waitFor(() => expect(s.sent.filter((m) => m.type === 'device:ready')).toHaveLength(3))
    expect(made).toHaveLength(0)
    await s.boot({ observed: true, touchObservations: true })
    await vi.waitFor(() => expect(made).toHaveLength(1))
  })

  it('a boot replaces an armed watch, and one that is not observed ends it', async () => {
    const s = setup()
    await s.arm()
    await s.boot({ observed: true, touchObservations: true })
    await vi.waitFor(() => expect(made).toHaveLength(2))
    expect(told(0)).toEqual(['stop'])
    await s.boot({})
    await vi.waitFor(() => expect(told(1)).toEqual(['stop']))
    expect(made).toHaveLength(2)
  })

  it.each([[undefined], ['true'], [1], [false]])('`on: %j` arms nothing', async (on) => {
    const s = setup()
    await s.ask('capture:observe', { payload: { on } })
    expect(made).toHaveLength(0)
  })

  it('the watch hears each step of a gesture, and nothing once the session is taken down', async () => {
    const s = setup()
    await s.arm()
    await s.down(0.25, 0.75)
    await s.move(0.3, 0.7)
    await s.ask('input:touch:end')
    await s.down(0.5, 0.5)
    await s.ask('input:touch:cancel')
    expect(made[0]!.log).toEqual([
      ['down', 0.25, 0.75, { x: 0.25, y: 0.75 }, undefined], ['move', 0.3, 0.7], ['up', 's1', 'r1', undefined],
      ['down', 0.5, 0.5, { x: 0.5, y: 0.5 }, undefined], ['cancel'],
    ])
    s.internals.teardown.endSession(s.state())
    expect(told().at(-1)).toBe('stop')
    s.register()
    await s.down(0.5, 0.5)
    expect(told().at(-1)).toBe('stop')
    await s.arm()
    expect(made).toHaveLength(2)
  })

  it('an end or a move with no gesture behind it reports no touch', async () => {
    const s = setup()
    await s.arm()
    await s.move(0.3, 0.7)
    await s.ask('input:touch:end')
    expect(told()).toEqual(['cancel'])
  })

  it('a turned device\'s touch is told as drawn, and in its portrait space', async () => {
    const s = setup()
    await s.arm()
    s.state().screen.rotation = 90
    await s.down(0.25, 0.6)
    const portrait = toNaturalPoint(90, 0.25, 0.6)
    expect(portrait).not.toEqual({ x: 0.25, y: 0.6 })
    expect(made[0]!.log).toEqual([['down', 0.25, 0.6, portrait, undefined]])
  })

  it.each([[['touch-landings'], ['landings']], [['touch-missed'], ['missed']], [[], []], [undefined, []]])('a relay that registers it with %j is told %j besides the touches', async (features, told) => {
    const s = setup()
    const relay = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    relay.on('connection', (ws) => ws.once('message', () => {
      ws.send(JSON.stringify({ type: 'agent:registered', registeredSessions: [{ deviceId: ID, sessionId: 's1' }], ...(features ? { features } : {}) }))
    }))
    await once(relay, 'listening')
    try {
      await s.agent.connect(`ws://127.0.0.1:${(relay.address() as AddressInfo).port}`)
      await s.arm()
      expect(['landings', 'missed'].filter((d) => d in made[0]!.deps)).toEqual(told)
    } finally {
      s.agent.disconnect()
      relay.close()
    }
  })

  it('what the watch reports goes to the relay', async () => {
    const s = setup()
    await s.arm()
    made[0]!.deps.send({ type: 'capture:touched' } as never)
    expect(s.sent).toEqual([{ type: 'capture:touched' }])
  })

  it('the app under test is the one installed or launched last, across a reconnect', async () => {
    const s = setup()
    await s.arm()
    const app = made[0]!.app
    expect(app()).toBeUndefined()
    await s.install('com.a')
    expect(app()).toBe('com.a')
    await s.install()
    expect(app()).toBe('com.a')
    s.known.installApp = async () => { throw new Error('INSTALL_FAILED') }
    await s.install('com.b')
    expect(app()).toBe('com.a')
    await s.ask('app:launch', { payload: { bundleId: 'com.c' } })
    expect(app()).toBe('com.c')
    s.internals.teardown.endSession(s.state())
    s.register()
    expect(app()).toBe('com.c')
  })
})
