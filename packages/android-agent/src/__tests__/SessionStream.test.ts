import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { CODEC_H264, readEnvelopeFlags } from '@tapflowio/agent-core/utils'

// What a session's stream asks of the device, the screen and the backends, in order, and what its death leads to. Everything
// around it is stood in for and says what was asked. Taking the handles down is `AndroidAgent.backend.test.ts`'s, and opening
// the socket is `AndroidAgent.test.ts`'s.

const SIZE = { width: 1080, height: 2400 }
const world = vi.hoisted(() => ({
  log: [] as string[],
  /** What a call waits for, or fails with, by its name in the log. Used once. */
  holds: {} as Record<string, Promise<unknown>>,
  made: [] as Array<{ kind: string; args: unknown[]; send(payload: number[], keyframe?: boolean): void; end(): void }>,
  port: 8554 as number | null,
}))
const say = (...what: unknown[]) => { world.log.push(what.map((w) => (typeof w === 'string' ? w : JSON.stringify(w))).join(' ')) }
const reach = async <T>(name: string, value: T, ...args: unknown[]): Promise<T> => {
  say(name, ...args)
  const hold = world.holds[name]
  delete world.holds[name]
  await hold
  return value
}
function source(kind: string, args: unknown[]) {
  let control!: ReadableStreamDefaultController<unknown>
  const stream = new ReadableStream({ start: (c) => { control = c } })
  world.made.push({ kind, args, send: (payload, keyframe = false) => control.enqueue({ payload: Buffer.from(payload), keyframe }), end: () => control.close() })
  return stream
}
vi.mock('../AndroidTouchHelper', () => ({ AndroidTouchHelper: vi.fn(function (_adb: unknown, serial: string) { return { start: () => say('helper.start', serial), stop: () => say('helper.stop') } }) }))
vi.mock('../emulator/discovery', async (original) => ({
  ...await original<typeof import('../emulator/discovery')>(), grpcPortOf: (serial: string, launched: number | null) => { say('port', serial, launched); return world.port },
}))
vi.mock('../emulator/EmulatorGrpcClient', () => ({
  EmulatorGrpcClient: vi.fn(function (address: string) { say('grpc', address); return { getDisplaySize: () => reach('grpc.size', SIZE), close: () => say('grpc.close') } }),
}))
vi.mock('../emulator/EmulatorVideo', () => ({
  EmulatorVideo: vi.fn(function (client: unknown, options: unknown) {
    const frames = source('video', [client, options])
    return {
      start: () => reach('video.start', { ...SIZE, rotation: 'PORTRAIT', cornerRadius: 7 }), frames: () => frames, stop: () => say('video.stop'), requestIdr: () => say('video.keyframe'),
    }
  }),
}))
vi.mock('../scrcpy/ScrcpySession', () => ({
  ScrcpySession: vi.fn(function () {
    const frames = source('scrcpy', [])
    return {
      start: (serial: string) => reach('scrcpy.start', SIZE, serial), stop: () => say('scrcpy.stop'), video: { start: () => frames },
      control: { resetVideo: () => say('scrcpy.keyframe'), updateScreenSize: (w: number, h: number) => say('scrcpy.size', w, h) },
    }
  }),
}))

import { SessionBackend } from '../SessionBackend'
import { SessionBoots } from '../SessionBoots'
import { EMULATOR_GONE, SessionStream } from '../SessionStream'

const EMULATOR = 'emulator-5554'
const TIER = { secureContext: false, external: true }
/** An H.264 sequence header that says 320 by 240, and not whether frames wait for later ones. */
const SPS_320x240 = [0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0xf4, 0xa, 0xf, 0xd0, 0x4]

function setup(serial: string | undefined = EMULATOR) {
  const held = { serial: serial as string | undefined, current: true }
  const boots = new SessionBoots()
  const screen = {
    set landscape(on: boolean) { say('landscape', on) },
    forgetGrpc: () => say('screen.forgetGrpc'), touchesIn: (range: unknown) => say('touchesIn', range), showsNatural: (w: number, h: number) => say('showsNatural', w, h),
    resized: (w: number, h: number) => { say('resized', w, h); return true }, cornerMeasured: (radius: number, skin: string) => say('corner', radius, skin),
    readOnce: (s: string, frame: unknown) => reach('readOnce', undefined, s, frame), watch: (s: string, skin: string) => say('watch', s, skin),
    frameChanged: (s: string, frame: unknown) => reach('frameChanged', undefined, s, frame),
  }
  const ws = { readyState: WebSocket.OPEN as number, bufferedAmount: 0, send: vi.fn((_frame: Buffer) => {}), close: () => say('socket.close') }
  const stream = new SessionStream({
    sessionId: 's1', deviceId: 'avd:Pixel', boots, backend: new SessionBackend(), screen: screen as never, current: () => held.current,
    audio: { start: (_client: unknown, to: unknown) => say('audio.start', String(to === ws)), cancel: () => say('audio.cancel') },
  }, {
    adb: { getSerial: () => held.serial, pkill: (s: string, what: string) => reach('pkill', undefined, s, what) } as never,
    rotation: {
      beforeFirstFrame: (device, s, upright) => reach('beforeFirstFrame', undefined, device.deviceId, s, upright), standUp: (device, s) => reach('standUp', undefined, device.deviceId, s),
    },
    postures: { unfoldForBoot: (id, s) => reach('unfold', undefined, id, s) },
    connect: () => { throw new Error('not opened here') },
    send: (message) => say('send', message),
  })
  const inside = stream as unknown as { socket: unknown; restarting: boolean }
  inside.socket = ws
  const start = (opts: { restart: boolean; upright?: boolean } = { restart: false }, owns = () => true) => stream.start(ws as unknown as WebSocket, owns, opts)
  return { stream, inside, boots, held, ws, start }
}
/** What was said since the last time. */
const said = () => world.log.splice(0)
const last = () => world.made.at(-1)!
/** Rejected once it is waited for. */
const failing = (message: string) => { const p = Promise.reject(new Error(message)); p.catch(() => {}); return p }
const settle = () => vi.advanceTimersByTimeAsync(0)
const on = (backend: 'grpc' | 'scrcpy') => vi.stubEnv('TAPFLOW_ANDROID_BACKEND', backend)
const error = (message: string) => `send ${JSON.stringify({ type: 'device:boot-error', sessionId: 's1', message })}`

const GRPC = ['grpc 127.0.0.1:8554', 'grpc.size', `touchesIn ${JSON.stringify(SIZE)}`, 'video.start']
const GRPC_SHOWS = [`readOnce ${EMULATOR} ${JSON.stringify({ w: 1080, h: 2400, skin: 'PORTRAIT' })}`, 'corner 7 PORTRAIT', `watch ${EMULATOR} PORTRAIT`, 'audio.start true']
const TAKEN_DOWN = { grpc: ['video.stop', 'audio.cancel', 'screen.forgetGrpc', 'grpc.close', 'helper.stop'], scrcpy: ['scrcpy.stop', 'audio.cancel', 'screen.forgetGrpc', 'helper.stop'] }

describe('SessionStream', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(world, { holds: {}, port: 8554 })
    world.log.length = 0; world.made.length = 0
    for (const name of ['TAPFLOW_ANDROID_BACKEND', 'TAPFLOW_ANDROID_MAX_SIZE', 'TAPFLOW_MAX_SIZE', 'TAPFLOW_MAX_SIZE_EXTERNAL', 'TAPFLOW_MAX_SIZE_LAN', 'TAPFLOW_ANDROID_FPS', 'TAPFLOW_ANDROID_MMAP', 'TAPFLOW_STREAM_METRICS', 'TAPFLOW_WS_BACKPRESSURE_BYTES']) vi.stubEnv(name, undefined)
    for (const how of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, how).mockImplementation(() => {})
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

  describe('a start', () => {
    it('over gRPC readies the device before the stream exists, and shows the screen once its size is known', async () => {
      const s = setup()
      s.stream.launchedOn(8600)
      await s.start({ restart: false, upright: true })
      expect(said()).toEqual([
        `beforeFirstFrame avd:Pixel ${EMULATOR} true`, `unfold avd:Pixel ${EMULATOR}`, `port ${EMULATOR} 8600`, `helper.start ${EMULATOR}`, ...GRPC, 'landscape false', ...GRPC_SHOWS,
      ])
    })

    it('that is overtaken while the screen is read starts nothing it would have to stop', async () => {
      const s = setup(), now = { owns: true }
      let read!: () => void
      world.holds['readOnce'] = new Promise<void>((resolve) => { read = resolve })
      const started = s.start({ restart: false }, () => now.owns)
      await settle()
      expect(said().at(-1)).toMatch(/^readOnce/)
      now.owns = false
      read()
      await expect(started).rejects.toThrow('a newer boot took over')
      expect(said()).toEqual(['helper.stop', 'video.stop', 'grpc.close'])
    })

    it('over scrcpy stands an emulator up, which its frames show as it is held', async () => {
      on('scrcpy')
      const s = setup()
      await s.start()
      expect(said()).toEqual([
        `beforeFirstFrame avd:Pixel ${EMULATOR} false`, `helper.start ${EMULATOR}`, `standUp avd:Pixel ${EMULATOR}`, `scrcpy.start ${EMULATOR}`, 'landscape false', 'showsNatural 1080 2400',
      ])
    })

    it('on a real device goes over scrcpy and turns no body', async () => {
      const s = setup('R5CT')
      await s.start()
      expect(said()).toEqual(['beforeFirstFrame avd:Pixel R5CT false', 'helper.start R5CT', 'scrcpy.start R5CT', 'landscape false', 'showsNatural 1080 2400'])
    })

    it('goes on with scrcpy when gRPC fails, or has no port', async () => {
      const s = setup()
      world.holds['video.start'] = failing('no frames')
      await s.start()
      const scrcpy = [`helper.start ${EMULATOR}`, `standUp avd:Pixel ${EMULATOR}`, `scrcpy.start ${EMULATOR}`, 'landscape false', 'showsNatural 1080 2400']
      expect(said().slice(3)).toEqual([`helper.start ${EMULATOR}`, ...GRPC, 'video.stop', 'screen.forgetGrpc', 'grpc.close', 'helper.stop', ...scrcpy])
      world.port = null
      const other = setup()
      await other.start()
      expect(said().slice(2)).toEqual([`port ${EMULATOR} null`, 'screen.forgetGrpc', ...scrcpy])
    })

    it('without a device on adb fails before it touches anything', async () => {
      const s = setup()
      s.held.serial = undefined
      await expect(s.start()).rejects.toThrow(EMULATOR_GONE)
      expect(said()).toEqual([])
    })
  })

  describe('what the emulator is asked for', () => {
    const options = () => last().args[1] as Record<string, unknown>

    it('is a picture the size its viewer needs, and the last viewer\'s without a word on it', async () => {
      const s = setup(), sizes: unknown[] = []
      const start = async () => { await s.start(); expect(options().maxHeight).toBe(options().maxWidth); sizes.push(options().maxWidth) }
      await start()
      s.stream.forViewer(TIER)
      await start()
      s.stream.forViewer()
      await start()
      s.stream.forViewer({ secureContext: true, external: false })
      await start()
      vi.stubEnv('TAPFLOW_MAX_SIZE', '900')
      await start()
      vi.stubEnv('TAPFLOW_ANDROID_MAX_SIZE', '800')
      await start()
      expect(sizes).toEqual([1280, 1000, 1000, undefined, 900, 800])
    })

    it('is 30 frames a second through a shared file, unless told otherwise', async () => {
      const s = setup()
      await s.start()
      expect(options()).toMatchObject({ fps: 30, mmap: true, mmapKey: 'avd:Pixel' })
      vi.stubEnv('TAPFLOW_ANDROID_FPS', '60')
      vi.stubEnv('TAPFLOW_ANDROID_MMAP', '0')
      await s.start()
      expect(options()).toMatchObject({ fps: 60, mmap: false })
    })

    it('tells the screen of a frame of another size, and a screen that cannot be read ends nothing', async () => {
      const s = setup()
      await s.start()
      said()
      world.holds['frameChanged'] = failing('no dumpsys')
      ;(options().onSizeChange as (w: number, h: number, skin: string) => void)(10, 20, 'LANDSCAPE')
      await settle()
      expect(said()).toEqual([`frameChanged ${EMULATOR} ${JSON.stringify({ w: 10, h: 20, skin: 'LANDSCAPE' })}`])
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('screen reconcile failed: no dumpsys'))
    })
  })

  describe.each(['grpc', 'scrcpy'] as const)('frames over %s', (backend) => {
    beforeEach(() => { on(backend) })
    const keyframes = () => said().filter((l) => l.endsWith('.keyframe'))

    it('go to the relay as H.264, each keyframe marked and made to show at once', async () => {
      const s = setup()
      await s.start()
      last().send(SPS_320x240, true)
      last().send([0, 0, 0, 1, 0x41, 9], false)
      last().send(SPS_320x240, false)
      await settle()
      const frames = s.ws.send.mock.calls.map(([f]) => f)
      expect(frames.map(readEnvelopeFlags)).toEqual([true, false, false].map((keyframe) => ({ codec: CODEC_H264, keyframe })))
      // Rewritten on the keyframe only: its header now says that no frame waits for a later one.
      expect(frames.map((f) => f.subarray(22).equals(Buffer.from(SPS_320x240)))).toEqual([false, false, true])
    })

    it('ask for a keyframe once a backlog that dropped one is gone, at most twice a second', async () => {
      const s = setup()
      await s.start()
      const delta = async () => { last().send([0, 0, 0, 1, 0x41]); await settle() }
      s.ws.bufferedAmount = 1e9
      await delta()
      s.ws.bufferedAmount = 0
      expect(keyframes()).toEqual([])
      await delta()
      await delta()
      expect(keyframes()).toEqual([`${last().kind}.keyframe`])
      await vi.advanceTimersByTimeAsync(499)
      await delta()
      expect(keyframes()).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      await delta()
      expect(keyframes()).toHaveLength(1)
      expect(s.ws.send).not.toHaveBeenCalled()
      last().send(SPS_320x240, true)
      await settle()
      expect(s.ws.send).toHaveBeenCalledTimes(1)
    })

    it('are held back from the size the operator sets', async () => {
      vi.stubEnv('TAPFLOW_WS_BACKPRESSURE_BYTES', '100')
      const s = setup()
      await s.start()
      s.ws.bufferedAmount = 99
      last().send([0, 0, 0, 1, 0x41])
      await settle()
      s.ws.bufferedAmount = 100
      last().send([0, 0, 0, 1, 0x41])
      await settle()
      expect(s.ws.send).toHaveBeenCalledTimes(1)
    })

    it('are counted every five seconds when asked to be, until the stream ends', async () => {
      vi.stubEnv('TAPFLOW_STREAM_METRICS', '1')
      const s = setup(), lines = () => JSON.stringify([...vi.mocked(console.log).mock.calls, ...vi.mocked(console.info).mock.calls]).match(/stream metrics \[avd:Pixel\][^"]*/g) ?? []
      await s.start()
      last().send([0, 0, 0, 1, 0x41])
      await settle()
      s.ws.bufferedAmount = 1e9
      last().send([0, 0, 0, 1, 0x41])
      await vi.advanceTimersByTimeAsync(5000)
      expect(lines()).toEqual([expect.stringContaining('drop=50.0% (1/2)')])
      s.inside.restarting = true // and nothing restarts it
      last().end()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(lines()).toHaveLength(1)
      vi.stubEnv('TAPFLOW_STREAM_METRICS', undefined)
      await s.start()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(lines()).toHaveLength(1)
    })
  })

  it('a picture that changes size in the scrcpy stream is told to the screen and its touches', async () => {
    on('scrcpy')
    const s = setup()
    await s.start()
    said()
    last().send(SPS_320x240)
    last().send([0, 0, 0, 1, 0x41])
    await settle()
    expect(said()).toEqual(['resized 320 240', 'scrcpy.size 320 240'])
  })

  describe.each(['grpc', 'scrcpy'] as const)('a %s stream that dies', (backend) => {
    beforeEach(() => { on(backend) })
    /** A session whose stream has just died; the restart waits 1.5 s. */
    const dying = async () => {
      const s = setup()
      await s.start()
      said()
      last().end()
      await settle()
      return s
    }
    const DOWN = [...TAKEN_DOWN[backend], `pkill ${EMULATOR} scrcpy-server`]

    it('is taken down and started again after a moment, and the device and its viewer are left as they are', async () => {
      const s = await dying()
      expect(said()).toEqual(DOWN)
      await vi.advanceTimersByTimeAsync(1499)
      expect(said()).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(said()).toEqual(backend === 'grpc'
        ? [`port ${EMULATOR} null`, `helper.start ${EMULATOR}`, ...GRPC, ...GRPC_SHOWS]
        : [`helper.start ${EMULATOR}`, `standUp avd:Pixel ${EMULATOR}`, `scrcpy.start ${EMULATOR}`, 'showsNatural 1080 2400'])
      last().send([0, 0, 0, 1, 0x41])
      await settle()
      expect(s.ws.send).toHaveBeenCalledTimes(1)
      last().end()
      await settle()
      expect(said()).toEqual(DOWN)
    })

    it('with its emulator says so, and nothing is taken down', async () => {
      const s = setup()
      await s.start()
      said()
      s.held.serial = undefined
      last().end()
      await settle()
      expect(said()).toEqual([expect.stringMatching(/^send .*"device:boot-error".*adb no longer lists the emulator, so its stream could not be restarted/)])
      expect(s.inside.restarting).toBe(false)
    })

    it('over a closed socket is taken down and not started again', async () => {
      const s = setup()
      await s.start()
      said()
      s.ws.readyState = WebSocket.CLOSED
      last().end()
      await vi.advanceTimersByTimeAsync(5000)
      expect(said()).toEqual(TAKEN_DOWN[backend])
      expect(s.inside.restarting).toBe(false)
    })

    it('says a start that failed, without the id of the boot before it', async () => {
      const s = await dying()
      vi.stubEnv('TAPFLOW_ANDROID_BACKEND', 'scrcpy')
      world.holds['scrcpy.start'] = failing('encoder stall')
      await vi.advanceTimersByTimeAsync(1500)
      expect(said().at(-1)).toBe(error('scrcpy failed to restart'))
      expect(s.inside.restarting).toBe(false)
    })

    it('is started again even when the device could not be cleared of the old server', async () => {
      world.holds['pkill'] = failing('offline')
      await dying()
      said()
      await vi.advanceTimersByTimeAsync(1500)
      expect(said()).toContain(`helper.start ${EMULATOR}`)
    })

    const OVERTAKEN: Array<[string, (s: ReturnType<typeof setup>) => void]> = [
      ['a boot took over', (s) => s.boots.retire('superseded')], ['the agent no longer holds the session', (s) => { s.held.current = false }],
    ]
    it.each(OVERTAKEN)('is left alone once %s', async (_what, happen) => {
      const s = await dying()
      said()
      happen(s)
      await vi.advanceTimersByTimeAsync(5000)
      expect(said()).toEqual([])
      // The newer boot's to clear: it may have a restart of its own by now.
      expect(s.inside.restarting).toBe(true)
    })

    it.each(OVERTAKEN)('says nothing of a restart that fails after %s', async (_what, happen) => {
      const s = await dying()
      let fail!: (e: Error) => void
      const at = backend === 'grpc' ? 'video.start' : 'scrcpy.start'
      world.holds[at] = new Promise((_, reject) => { fail = reject })
      await vi.advanceTimersByTimeAsync(1500)
      happen(s)
      said()
      fail(new Error('capture ended'))
      await settle()
      expect(said().filter((l) => l.startsWith('send') || l.startsWith('scrcpy.start'))).toEqual([])
      expect(s.inside.restarting).toBe(true)
    })

    it('with its emulator says nothing when the session is not held any more', async () => {
      const s = setup()
      await s.start()
      said()
      Object.assign(s.held, { serial: undefined, current: false })
      last().end()
      await settle()
      expect(said()).toEqual([])
    })
  })

  it('closing closes the socket once, and lets the next stream be restarted', () => {
    const s = setup()
    s.inside.restarting = true
    s.stream.close()
    s.stream.close()
    expect(said()).toEqual(['socket.close'])
    expect(s.inside.restarting).toBe(false)
  })
})
