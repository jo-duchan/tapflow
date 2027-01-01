import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'

// What puts a session's backend handles up and takes them down: a stream's start, its failure, a start overtaken by another,
// a restart and the session's end. The handles are made up and say what was asked of them; everything else is the agent.

const fakes = vi.hoisted(() => {
  const state = {
    log: [] as string[], count: {} as Record<string, number>, made: {} as Record<string, never>,
    /** What a call waits for, by its name in the log. */
    holds: {} as Record<string, Promise<unknown>>,
  }
  const named = (kind: string) => {
    const name = `${kind}${state.count[kind] = (state.count[kind] ?? 0) + 1}`
    const says = (what: string) => (...args: unknown[]) => { state.log.push([`${name}.${what}`, ...args].join(' ')) }
    const waits = async <T>(what: string, value: T): Promise<T> => { state.log.push(`${name}.${what}`); await state.holds[`${name}.${what}`]; return value }
    const keep = <T extends object>(it: T): T => { state.made[name] = it as never; return it }
    return { says, waits, keep }
  }
  const frames = () => {
    let control!: ReadableStreamDefaultController<unknown>
    const stream = new ReadableStream({ start: (c) => { control = c } })
    return { stream, end: () => control.close(), send: (payload: Buffer) => control.enqueue({ payload, keyframe: false }) }
  }
  return { state, named, frames }
})
vi.mock('../AndroidTouchHelper', () => ({
  AndroidTouchHelper: vi.fn(function () {
    const { says, keep } = fakes.named('helper')
    return keep({ start: says('start'), stop: says('stop') })
  }),
}))
vi.mock('../scrcpy/ScrcpySession', () => ({
  ScrcpySession: vi.fn(function () {
    const { says, waits, keep } = fakes.named('scrcpy'), source = fakes.frames()
    return keep({
      source, start: () => waits('start', { width: 1080, height: 2400 }), stop: says('stop'), video: { start: () => source.stream },
      control: { resetVideo: says('keyframe'), updateScreenSize: says('size'), isReady: () => true, touchDown: says('down') },
    })
  }),
}))
vi.mock('../emulator/EmulatorGrpcClient', () => ({
  EmulatorGrpcClient: vi.fn(function () {
    const { says, waits, keep } = fakes.named('grpc')
    return keep({ getDisplaySize: () => waits('size', { width: 1080, height: 2400 }), close: says('close'), isReady: () => true, touchDown: says('down') })
  }),
}))
vi.mock('../emulator/EmulatorVideo', () => ({
  EmulatorVideo: vi.fn(function (_client: unknown, options: { onSizeChange: unknown }) {
    const { says, waits, keep } = fakes.named('video'), source = fakes.frames()
    return keep({
      source, onSizeChange: options.onSizeChange, start: () => waits('start', { width: 1080, height: 2400, rotation: 'PORTRAIT', cornerRadius: 0 }),
      stop: says('stop'), frames: () => source.stream, requestIdr: says('keyframe'),
    })
  }),
}))
vi.mock('../emulator/discovery', async (original) => ({ ...await original<typeof import('../emulator/discovery')>(), grpcPortOf: () => 8554 }))

import type { DeviceBoot } from '../DeviceBoot'
import { AndroidAgent } from '../AndroidAgent'
import type { AdbWrapper } from '../AdbWrapper'
import type { TestScreen } from './screenOf'
import { HostMute } from '../HostMute'
import { serve } from './servedBy'

const HANDLES = ['touchHelper', 'scrcpySession', 'emulatorVideo', 'grpcClient'] as const
type Handle = (typeof HANDLES)[number]
type Source = { source: { stream: ReadableStream; end(): void; send(payload: Buffer): void }; onSizeChange(w: number, h: number, skin: string): void }
type State = Record<string, unknown> & { backend: Record<Handle, unknown>; screen: TestScreen }
type Internals = Record<string, (...args: unknown[]) => unknown> & { deviceStates: Map<string, State>; ws: unknown; teardown: { endSession(state: unknown): void } }

const SERIAL = 'emulator-5554'
/** An H.264 sequence header that says 320 by 240. */
const SPS_320x240 = Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0xf8, 0x28, 0x3f, 0x20])
const { log } = fakes.state
const made = (name: string) => fakes.state.made[name] as Source
const settle = () => new Promise((r) => setTimeout(r, 0))

function setup(serial: string | undefined = SERIAL) {
  const device = { serial: serial as string | undefined }
  const sent: Array<Record<string, unknown>> = []
  const adb = new Proxy({ getSerial: () => device.serial, then: undefined } as Record<string, unknown>,
    { get: (known, name: string) => (name in known ? known[name] : (known[name] = vi.fn(async () => undefined))) })
  const agent = new AndroidAgent({}, adb as unknown as AdbWrapper)
  const internals = agent as unknown as Internals
  internals.ws = { readyState: WebSocket.OPEN, send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>) }, close: () => {} }
  const stubs = {
    rotation: { beforeFirstFrame: vi.fn(async () => {}), standUp: vi.fn(async () => {}) }, postures: { unfoldForBoot: vi.fn(async () => {}) },
  }
  // What the agent handed the streams when it was made, which is where they call these.
  Object.assign(internals.streamDeps, stubs)
  const screen = { reconcileScreen: vi.fn(async () => false), reconcileSerial: vi.fn(async () => false), watch: vi.fn(), sendChrome: vi.fn() }
  internals.initDeviceStates!([{ deviceId: 'avd:Pixel', sessionId: 's1' }])
  const state = internals.deviceStates.get('s1')!
  Object.assign(state.screen, screen)
  const audio = { start: vi.fn(), cancel: vi.fn(), unmuteHost: vi.fn() }
  Object.assign(state.audio as object, audio)
  const stream = state.stream as unknown as StreamInternals
  const streamWs = { readyState: WebSocket.OPEN, close: vi.fn(), send: vi.fn(), bufferedAmount: 0 }
  const owner = { owns: true }
  const start = (restart = false) => stream.start(streamWs, () => owner.owns, { restart })
  return { agent, internals, state, stream, stubs, screen, audio, streamWs, owner, start, device, sent }
}
type StreamInternals = { start(ws: unknown, owns: () => boolean, o: { restart: boolean }): Promise<void>; restart(): Promise<void> }
type Setup = ReturnType<typeof setup>

const serving = (s: Setup) => HANDLES.filter((h) => s.state.backend[h] !== null)
const park = (call: string) => {
  let open!: () => void, fail!: (e: Error) => void
  fakes.state.holds[call] = new Promise<void>((resolve, reject) => { open = resolve; fail = reject })
  return { open, fail, reached: () => vi.waitFor(() => expect(log).toContain(call)) }
}
/** Four handles of an earlier stream, all up at once, so that each one left alone shows. */
function serveAll(s: Setup, name = 'old') {
  const says = (what: string) => (...args: unknown[]) => { log.push([`${name}.${what}`, ...args].join(' ')) }
  const handles = {
    touchHelper: { stop: says('helper.stop') }, scrcpySession: { stop: says('scrcpy.stop'), control: { resetVideo: says('scrcpy.keyframe') }, video: { start: () => fakes.frames().stream } },
    emulatorVideo: { stop: says('video.stop'), requestIdr: says('video.keyframe') }, grpcClient: { close: says('grpc.close') },
  }
  serve(s.state.backend, handles)
  return handles
}

describe("AndroidAgent: what serves a session's video and input", () => {
  let pinned: string | undefined
  const on = (backend: 'grpc' | 'scrcpy') => { process.env.TAPFLOW_ANDROID_BACKEND = backend }
  beforeEach(() => {
    pinned = process.env.TAPFLOW_ANDROID_BACKEND
    log.length = 0
    Object.assign(fakes.state, { count: {}, made: {}, holds: {} })
    for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  })
  afterEach(() => {
    if (pinned === undefined) delete process.env.TAPFLOW_ANDROID_BACKEND
    else process.env.TAPFLOW_ANDROID_BACKEND = pinned
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('a gRPC stream serves from before its video starts, with the touch grid known', async () => {
    on('grpc')
    const s = setup(), video = park('video1.start')
    const started = s.start()
    await video.reached()
    expect(log).toEqual(['helper1.start', 'grpc1.size', 'video1.start'])
    expect(s.state.backend).toMatchObject({ touchHelper: made('helper1'), emulatorVideo: made('video1'), grpcClient: made('grpc1') })
    expect(s.state.screen.touchRange).toEqual({ width: 1080, height: 2400 })
    expect(s.audio.start).not.toHaveBeenCalled()
    video.open()
    await started
    expect(serving(s)).toEqual(['touchHelper', 'emulatorVideo', 'grpcClient'])
    // The sound shares the video's client and socket.
    expect(s.audio.start.mock.calls).toEqual([[made('grpc1'), s.streamWs]])
  })

  it('a gRPC stream serves nothing but the helper until the touch grid is known', async () => {
    on('grpc')
    const s = setup(), size = park('grpc1.size')
    void s.start()
    await size.reached()
    expect(serving(s)).toEqual(['touchHelper'])
  })

  it('a scrcpy stream serves only once its session has started', async () => {
    on('scrcpy')
    const s = setup(), session = park('scrcpy1.start')
    const started = s.start()
    await session.reached()
    expect(log).toEqual(['helper1.start', 'scrcpy1.start'])
    expect(serving(s)).toEqual(['touchHelper'])
    session.open()
    await started
    expect(s.state.backend).toMatchObject({ touchHelper: made('helper1'), scrcpySession: made('scrcpy1') })
    expect(serving(s)).toEqual(['touchHelper', 'scrcpySession'])
  })

  it('a gRPC stream that fails is taken down whole before scrcpy starts', async () => {
    on('grpc')
    const s = setup(), video = park('video1.start')
    const started = s.start()
    await video.reached()
    log.length = 0
    video.fail(new Error('no frames'))
    await started
    expect(log).toEqual(['video1.stop', 'grpc1.close', 'helper1.stop', 'helper2.start', 'scrcpy1.start'])
    expect(s.state.backend).toMatchObject({ touchHelper: made('helper2'), scrcpySession: made('scrcpy1') })
    expect(serving(s)).toEqual(['touchHelper', 'scrcpySession'])
  })

  const OVERTAKEN = [
    ['grpc', 'grpc1.size', ['helper1.stop', 'video1.stop', 'grpc1.close']],
    ['grpc', 'video1.start', ['helper1.stop', 'video1.stop', 'grpc1.close']],
    ['scrcpy', 'scrcpy1.start', ['helper1.stop', `scrcpy1.stop ${SERIAL}`]],
  ] as const
  it.each(OVERTAKEN)('a %s start overtaken at %s stops what it made, and nothing serves', async (backend, at, stops) => {
    on(backend)
    const s = setup(), wait = park(at)
    const started = s.start()
    await wait.reached()
    log.length = 0
    s.owner.owns = false
    wait.open()
    await expect(started).rejects.toThrow('a newer boot took over')
    expect(log).toEqual(stops)
    expect(serving(s)).toEqual([])
  })

  it.each(OVERTAKEN)('a %s start overtaken at %s leaves the newer one serving', async (backend, at, stops) => {
    on(backend)
    const s = setup(), wait = park(at)
    const started = s.start()
    await wait.reached()
    log.length = 0
    s.owner.owns = false
    const newer = serveAll(s, 'newer')
    wait.open()
    await expect(started).rejects.toThrow('a newer boot took over')
    expect(log).toEqual(stops)
    for (const h of HANDLES) expect(s.state.backend[h]).toBe(newer[h])
  })

  it("a session's end stops everything that serves", () => {
    const s = setup()
    serveAll(s)
    s.internals.teardown.endSession(s.state)
    expect(log).toEqual([`old.scrcpy.stop ${SERIAL}`, 'old.video.stop', 'old.grpc.close', 'old.helper.stop'])
    expect(serving(s)).toEqual([])
    expect([s.audio.cancel, s.audio.unmuteHost].map((f) => f.mock.calls.length)).toEqual([1, 1])
  })

  // A session that replaces another's must wait for that one's stop of the same emulator's helper (`HostMute`).
  it("the sessions of an agent, a later connection's too, silence the Mac through one HostMute", () => {
    const s = setup()
    const muteOf = (sessionId: string) => (s.internals.deviceStates.get(sessionId)!.audio as { hostMute: unknown }).hostMute
    const first = muteOf('s1')
    s.internals.deviceStates.clear()
    s.internals.initDeviceStates!([{ deviceId: 'avd:Pixel', sessionId: 's2' }, { deviceId: 'avd:Other', sessionId: 's3' }])
    expect(first).toBeInstanceOf(HostMute)
    expect([muteOf('s2'), muteOf('s3')].map((m) => m === first)).toEqual([true, true])
  })

  it('a gRPC stream that fails leaves scrcpy none of its coordinates', async () => {
    on('grpc')
    const s = setup(), video = park('video1.start')
    const started = s.start()
    await video.reached()
    expect(s.state.screen.touchRange).not.toBeNull()
    Object.assign(s.state.screen, { rotation: 90, skin: 'LANDSCAPE', streamRotation: 90 })
    video.fail(new Error('no frames'))
    await started
    expect(serving(s)).toEqual(['touchHelper', 'scrcpySession'])
    expect(s.state.screen).toMatchObject({ touchRange: null, rotation: null, skin: null, streamRotation: 0 })
  })

  it("a session's end forgets the scrcpy session of a device adb has let go of, and sends it nothing", () => {
    const s = setup()
    s.device.serial = undefined
    serveAll(s)
    s.internals.teardown.endSession(s.state)
    expect(log).toEqual(['old.video.stop', 'old.grpc.close', 'old.helper.stop'])
    expect(serving(s)).toEqual([])
  })

  it('a restart stops everything that serves, and nothing serves until the next stream', async () => {
    vi.useFakeTimers()
    on('scrcpy')
    const s = setup()
    serveAll(s)
    Object.assign(s.stream, { socket: s.streamWs, restarting: true })
    const restarted = s.stream.restart()
    expect(log).toEqual([`old.scrcpy.stop ${SERIAL}`, 'old.video.stop', 'old.grpc.close', 'old.helper.stop'])
    // The sound ends with it, and the Mac stays silent for the stream that follows.
    expect([s.audio.cancel, s.audio.unmuteHost].map((f) => f.mock.calls.length)).toEqual([1, 0])
    await vi.advanceTimersByTimeAsync(1000)
    expect(serving(s)).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    await restarted
    expect(serving(s)).toEqual(['touchHelper', 'scrcpySession'])
  })

  const SOURCES = [['grpc', 'video1', 'emulatorVideo'], ['scrcpy', 'scrcpy1', 'scrcpySession']] as const
  it.each(SOURCES)('a %s stream that ends while it serves is restarted, and one that was replaced is not', async (backend, name, handle) => {
    on(backend)
    for (const replaced of [false, true]) {
      Object.assign(fakes.state, { count: {} })
      const s = setup(), restart = vi.fn(async () => {})
      s.stream.restart = restart
      await s.start()
      if (replaced) serve(s.state.backend, { [handle]: {} })
      made(name).source.end()
      await settle()
      expect(restart).toHaveBeenCalledTimes(replaced ? 0 : 1)
    }
  })

  it.each([false, true])("a scrcpy stream's own size is taken only while it serves (replaced: %s)", async (replaced) => {
    on('scrcpy')
    const s = setup()
    await s.start()
    if (replaced) serve(s.state.backend, { scrcpySession: { control: { updateScreenSize: (...a: unknown[]) => { log.push(`newer.size ${a.join(' ')}`) } } } })
    log.length = 0
    made('scrcpy1').source.send(SPS_320x240)
    await settle()
    expect(log).toEqual(replaced ? [] : ['scrcpy1.size 320 240'])
    expect(s.state.screen.videoWidth).toBe(replaced ? 1080 : 320)
  })

  it.each([false, true])('a frame of another size is read only from the video that serves (replaced: %s)', async (replaced) => {
    on('grpc')
    const s = setup()
    await s.start()
    if (replaced) serve(s.state.backend, { emulatorVideo: {} })
    made('video1').onSizeChange(10, 20, 'PORTRAIT')
    expect(s.screen.reconcileSerial).toHaveBeenCalledTimes(replaced ? 0 : 1)
    expect(s.state.screen.latestFrame).toEqual(replaced ? null : { w: 10, h: 20, skin: 'PORTRAIT' })
  })

  it('a keyframe is asked of whichever encoder serves', async () => {
    const s = setup(), old = serveAll(s)
    const ask = () => { log.length = 0; s.internals.handleRelayMessage!({ type: 'stream:request-idr', sessionId: 's1' }); return [...log] }
    serve(s.state.backend, { scrcpySession: null })
    expect(ask()).toEqual(['old.video.keyframe'])
    serve(s.state.backend, { scrcpySession: old.scrcpySession, emulatorVideo: null })
    expect(ask()).toEqual(['old.scrcpy.keyframe'])
  })

  it('a touch goes to gRPC when both channels are up', async () => {
    const s = setup()
    const channel = (name: string) => ({ isReady: () => true, touchDown: () => { log.push(name) } })
    serve(s.state.backend, { grpcClient: channel('grpc'), scrcpySession: { control: channel('scrcpy') } })
    Object.assign(s.state.screen, { videoWidth: 1080, videoHeight: 2400 })
    s.internals.handleRelayMessage!({ type: 'input:touch:start', sessionId: 's1', payload: { x: 0.5, y: 0.5 } })
    await settle()
    expect(log).toEqual(['grpc'])
  })

  it.each([
    ['scrcpy', { scrcpySession: {} }, 1], ['gRPC', { emulatorVideo: {} }, 1], ['no video', { touchHelper: {}, grpcClient: {} }, 0],
  ])('the resource report leaves a slot free unless a session has video (%s)', async (_what, handles, count) => {
    const s = setup()
    serve(s.state.backend, handles)
    Object.assign(s.internals, { resources: { getMemoryUsage: async () => ({ memUsedMB: 1, memTotalMB: 2 }), getMemoryPressure: async () => 'normal', getCpuPercent: () => 0 } })
    await s.internals.reportResources!()
    expect(s.sent.at(-1)).toMatchObject({ type: 'agent:resources', resources: { slotsAvailable: 1 - count } })
  })

  it.each(SOURCES)('stream() reads the frames of a %s session', async (backend, name) => {
    on(backend)
    const s = setup(), source = fakes.frames()
    serve(s.state.backend, backend === 'grpc' ? { emulatorVideo: { frames: () => source.stream } } : { scrcpySession: { video: { start: () => source.stream } } })
    s.internals.soleLiveOrNone = () => ({ state: s.state, serial: SERIAL })
    source.send(Buffer.from(name))
    const { value } = await s.agent.stream().getReader().read()
    expect(value).toEqual(Buffer.from(name))
  })

  it.each([['scrcpy', 0], ['grpc', 1]] as const)('a boot with the backend set to %s looks for a gRPC port %i times', async (backend, times) => {
    on(backend)
    const s = setup(), port = vi.fn(async () => { throw new Error('far enough') }), launch = vi.fn(() => { throw new Error('far enough') })
    Object.assign((s.internals as unknown as { deviceBoot: { deps: object } }).deviceBoot.deps, { grpcPorts: { reserve: port }, launcher: { waitForExit: async () => {}, launch } })
    ;(s.internals.adb as unknown as Record<string, unknown>).listDevices = async () => [{ id: 'avd:Pixel', name: 'Pixel', platform: 'android', status: 'shutdown' }]
    await (s.internals as unknown as { deviceBoot: DeviceBoot }).deviceBoot.boot(s.internals.deviceStates.get('s1') as never, { sessionId: 's1', deviceId: 'avd:Pixel', requestId: 'b1' })
    expect(port).toHaveBeenCalledTimes(times)
    expect(launch).toHaveBeenCalledTimes(1 - times)
  })
})
