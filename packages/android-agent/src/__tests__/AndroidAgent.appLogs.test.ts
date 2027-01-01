import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'

// When the agent takes a session's app log streams down and brings them back. Messages in, messages and streams out; the
// streams are made up, and no socket or emulator is used.

type Made = { kind: 'launch' | 'watch'; args: unknown[]; stop: ReturnType<typeof vi.fn>; emit(item: unknown): boolean }
const made = vi.hoisted(() => [] as Made[])
const fake = vi.hoisted(() => (kind: Made['kind']) => function (...args: unknown[]) {
  const it = { kind, args, stop: () => { it.stopped = true; return null }, start: async () => {}, emit: args[2] as Made['emit'], stopped: false }
  made.push(it as never)
  return it
})
vi.mock('../AppLogStream', async (original) => ({ ...await original<typeof import('../AppLogStream')>(), AppLogStream: vi.fn(fake('launch')) }))
vi.mock('../AppLogWatch', () => ({ AppLogWatch: vi.fn(fake('watch')) }))

import type { DeviceBoot } from '../DeviceBoot'
import { AndroidAgent } from '../AndroidAgent'
import type { AdbWrapper } from '../AdbWrapper'
import { APP_LOG_SOCKET_BUFFER_LIMIT } from '../AppLogStream'

const APP = 'com.example.app', OTHER = 'com.example.other'
const up = () => (made as unknown as Array<{ kind: string; stopped: boolean }>).filter((m) => !m.stopped).map((m) => m.kind)

function setup() {
  made.length = 0
  const sent: Array<Record<string, unknown>> = []
  const device = { id: 'avd:Pixel', name: 'Pixel', platform: 'android', status: 'booted' }
  const known: Record<string, unknown> = {
    getSerial: () => 'emulator-5554', then: undefined, listDevices: async () => [device], getAppUid: async () => 10_123, getPackagesForUid: async () => [APP], hasAppProcessForUid: async () => true,
    launchApp: async (...args: unknown[]) => { (args[4] as (t: string) => void)('before') },
  }
  const adb = new Proxy(known, { get: (k, name: string) => (name in k ? k[name] : (k[name] = async () => undefined)) })
  const agent = new AndroidAgent({}, adb as unknown as AdbWrapper)
  const internals = agent as unknown as Record<string, (...args: unknown[]) => unknown> & {
    ws: unknown; relayFeatures: string[]; teardown: { endSession(state: unknown): void }; deviceStates: Map<string, { boots: { booted: boolean }; stream: object }>
  }
  const ws = { readyState: WebSocket.OPEN as number, bufferedAmount: 0, send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>) }, close: () => {} }
  internals.ws = ws
  internals.relayFeatures = ['app-logs']
  Object.assign((agent as unknown as { deviceBoot: { deps: object } }).deviceBoot.deps, {
    networkRequests: { clearAtBoot: async () => {}, reportReady: () => {} },
    postures: { report: async () => {} }, deviceLean: { reconcile: async () => {} },
  })
  internals.initDeviceStates!([{ deviceId: 'avd:Pixel', sessionId: 's1' }])
  Object.assign(internals.deviceStates.get('s1')!.stream, { open: async () => ({ readyState: WebSocket.OPEN, close: () => {} }), start: async () => {} })
  const state = () => internals.deviceStates.get('s1')!
  state().boots.booted = true
  const ask = async (type: string, rest: object) => { internals.handleRelayMessage!({ type, sessionId: 's1', requestId: 'r1', ...rest }); await settle() }
  return {
    known, internals, ws, sent, state, ask, types: () => sent.map((m) => m.type),
    watch: (bundleId: unknown = OTHER, watchId: unknown = 'w1') => ask('app:logs:watch', { watchId, bundleId }),
    launch: (bundleId = APP) => ask('app:launch', { payload: { bundleId } }), install: () => ask('app:install', { payload: { filePath: '/builds/app.apk' } }),
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe("AndroidAgent: a session's app logs", () => {
  beforeEach(() => { for (const l of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, l).mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it("a launch streams its app, under the launch's id", async () => {
    const s = setup()
    await s.launch()
    expect(up()).toEqual(['launch'])
    expect(s.types()).toEqual(['app:launch-done'])
    expect(made[0]!.args[0]).toBe('emulator-5554')
    expect(made[0]!.args[4]).toMatchObject({ startTime: 'before' })
    made[0]!.emit('hello')
    expect(s.sent[1]).toEqual({ type: 'app:log', sessionId: 's1', launchId: 'r1', text: 'hello' })
  })

  it('a launch streams nothing for a relay that takes no app logs', async () => {
    const s = setup()
    s.internals.relayFeatures = []
    await s.launch()
    expect(s.types()).toEqual(['app:launch-done'])
    expect(made).toEqual([])
  })

  it('a launch ends the stream of the one before at once, not when the app is up', async () => {
    const s = setup()
    await s.launch()
    s.known.launchApp = () => new Promise(() => {})
    await s.launch()
    expect(up()).toEqual([])
  })

  it('a launch overtaken by another streams nothing', async () => {
    const s = setup(), real = s.known.launchApp as (...a: unknown[]) => Promise<void>
    let end!: () => void
    s.known.launchApp = async (...args: unknown[]) => { await new Promise<void>((r) => { end = r }); return real(...args) }
    await s.launch()
    const first = end
    await s.launch()
    first()
    await settle()
    expect(made).toEqual([])
    end()
    await settle()
    expect(up()).toEqual(['launch'])
  })

  it.each([['under its limit', APP_LOG_SOCKET_BUFFER_LIMIT - 1, WebSocket.OPEN, true], ['at its limit', APP_LOG_SOCKET_BUFFER_LIMIT, WebSocket.OPEN, false], ['closing', 0, WebSocket.CLOSING, false]])('a socket %s takes log text or has it held', async (_what, buffered, readyState, takes) => {
    const s = setup()
    await s.watch()
    await s.launch()
    Object.assign(s.ws, { bufferedAmount: buffered, readyState })
    expect([made[0]!.emit({ kind: 'text', text: 'x' }), made[1]!.emit('x')]).toEqual([takes, takes])
    s.internals.ws = null
    expect(made[1]!.emit('x')).toBe(false)
  })

  it('a watch is raised on a device that is up, and ends with the unwatch of its id', async () => {
    const s = setup()
    await s.watch()
    expect(up()).toEqual(['watch'])
    expect(made[0]!.args.slice(0, 2)).toEqual(['emulator-5554', OTHER])
    await s.ask('app:logs:unwatch', { watchId: 'w2' })
    expect(up()).toEqual(['watch'])
    await s.ask('app:logs:unwatch', { watchId: 'w1' })
    expect(up()).toEqual([])
  })

  it.each([['', OTHER], [7, OTHER], ['w1', ''], ['w1', 7]])('a watch of %j for %j is ignored', async (watchId, bundleId) => {
    const s = setup()
    await s.watch(bundleId, watchId)
    expect(made).toEqual([])
  })

  it.each([['done', async () => {}], ['failed', async () => { throw new Error('INSTALL_FAILED') }]])('an install takes both streams down, and %s brings the watch back', async (_how, installs) => {
    const s = setup()
    let end!: () => void
    s.known.installApp = async () => { await new Promise<void>((r) => { end = r }); return installs() }
    await s.watch()
    await s.launch()
    expect(up()).toEqual(['watch', 'launch'])
    await s.install()
    expect(up()).toEqual([])
    end()
    await settle()
    expect(up()).toEqual(['watch'])
  })

  it('a session taken down ends both streams, and its watch comes back with the ready', async () => {
    const s = setup()
    await s.watch()
    await s.launch()
    s.internals.teardown.endSession(s.state())
    expect(up()).toEqual([])
    await (s.internals as unknown as { deviceBoot: DeviceBoot }).deviceBoot.boot(s.internals.deviceStates.get('s1') as never, { sessionId: 's1', deviceId: 'avd:Pixel', requestId: 'b1' })
    expect(s.types()).toContain('device:ready')
    expect(up()).toEqual(['watch'])
  })

  it('a session a reconnect made anew has no watch, and the old one sends nothing', async () => {
    const s = setup()
    await s.watch()
    s.internals.deviceStates.clear()
    s.internals.initDeviceStates!([{ deviceId: 'avd:Pixel', sessionId: 's1' }])
    s.state().boots.booted = true
    expect(made[0]!.emit({ kind: 'text', text: 'late' })).toBe(true)
    expect(s.sent).toEqual([])
    await s.install()
    expect(made).toHaveLength(1)
  })
})
