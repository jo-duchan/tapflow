import { describe, it, expect } from 'vitest'
import type { AndroidTouchHelper } from '../AndroidTouchHelper'
import type { EmulatorGrpcClient } from '../emulator/EmulatorGrpcClient'
import type { EmulatorVideo } from '../emulator/EmulatorVideo'
import type { ScrcpySession } from '../scrcpy/ScrcpySession'
import { pickAndroidBackend, scrcpyForced, SessionBackend } from '../SessionBackend'

describe('pickAndroidBackend', () => {
  it('defaults emulators (emulator-* serial) to the gRPC host-encode path', () => {
    expect(pickAndroidBackend('emulator-5554', {})).toBe('grpc')
  })

  it('defaults real devices to scrcpy', () => {
    expect(pickAndroidBackend('39021FDH200ABC', {})).toBe('scrcpy')
  })

  it('honors TAPFLOW_ANDROID_BACKEND=scrcpy on an emulator', () => {
    expect(pickAndroidBackend('emulator-5554', { TAPFLOW_ANDROID_BACKEND: 'scrcpy' })).toBe('scrcpy')
  })

  it('honors TAPFLOW_ANDROID_BACKEND=grpc on a real device', () => {
    expect(pickAndroidBackend('39021FDH200ABC', { TAPFLOW_ANDROID_BACKEND: 'grpc' })).toBe('grpc')
  })
})

describe('scrcpyForced', () => {
  it.each([['scrcpy', true], ['grpc', false], [undefined, false]])('TAPFLOW_ANDROID_BACKEND=%s → %s', (value, forced) => {
    expect(scrcpyForced({ TAPFLOW_ANDROID_BACKEND: value })).toBe(forced)
  })
})

describe('SessionBackend', () => {
  const made = () => {
    const calls: string[] = []
    const call = (name: string) => (...args: unknown[]) => { calls.push([name, ...args].join(' ')) }
    return {
      calls,
      touchHelper: { stop: call('helper.stop') } as unknown as AndroidTouchHelper,
      scrcpySession: { stop: call('scrcpy.stop'), control: { resetVideo: call('scrcpy.keyframe') } } as unknown as ScrcpySession,
      emulatorVideo: { stop: call('video.stop'), requestIdr: call('video.keyframe') } as unknown as EmulatorVideo,
      grpcClient: { close: call('grpc.close') } as unknown as EmulatorGrpcClient,
    }
  }
  const all = () => {
    const m = made()
    const backend = new SessionBackend()
    backend.useHelper(m.touchHelper)
    backend.useScrcpy(m.scrcpySession)
    backend.useGrpc(m.grpcClient, m.emulatorVideo)
    return { ...m, backend }
  }
  const HANDLES = ['touchHelper', 'scrcpySession', 'emulatorVideo', 'grpcClient'] as const
  const serving = (b: SessionBackend) => HANDLES.filter((h) => b[h] !== null)

  it('starts with nothing serving', () => {
    const backend = new SessionBackend()
    expect(serving(backend)).toEqual([])
    expect(backend.pointer).toBeNull()
    expect(backend.hasVideo).toBe(false)
  })

  it('holds the very handles a start gave it', () => {
    const { backend, ...m } = all()
    for (const h of HANDLES) expect(backend[h]).toBe(m[h])
  })

  it('points with gRPC before scrcpy, and with neither when only the helper is up', () => {
    const { backend, grpcClient, scrcpySession } = all()
    expect(backend.pointer).toBe(grpcClient)
    backend.closeGrpc()
    expect(backend.pointer).toBe(scrcpySession.control)
    backend.stopScrcpy('serial')
    expect(backend.pointer).toBeNull()
    expect(backend.touchHelper).not.toBeNull()
  })

  it('has video from either source, and not from a client or a helper', () => {
    const m = made()
    const scrcpy = new SessionBackend()
    scrcpy.useScrcpy(m.scrcpySession)
    expect(scrcpy.hasVideo).toBe(true)
    const grpc = new SessionBackend()
    grpc.useGrpc(m.grpcClient, m.emulatorVideo)
    grpc.useHelper(m.touchHelper)
    expect(grpc.hasVideo).toBe(true)
    grpc.stopVideo()
    expect(grpc.hasVideo).toBe(false)
  })

  it.each([
    ['stopScrcpy', (b: SessionBackend) => b.stopScrcpy('emulator-5554'), 'scrcpySession', 'scrcpy.stop emulator-5554'],
    ['stopVideo', (b: SessionBackend) => b.stopVideo(), 'emulatorVideo', 'video.stop'],
    ['closeGrpc', (b: SessionBackend) => b.closeGrpc(), 'grpcClient', 'grpc.close'],
    ['stopHelper', (b: SessionBackend) => b.stopHelper(), 'touchHelper', 'helper.stop'],
  ] as const)('%s stops its own handle once and leaves the others', (_name, stop, handle, call) => {
    const { backend, calls } = all()
    stop(backend)
    stop(backend)
    expect(calls).toEqual([call])
    expect(serving(backend)).toEqual(HANDLES.filter((h) => h !== handle))
  })

  it('forgets a scrcpy session whose device adb has let go of, without a command for it', () => {
    const { backend, calls } = all()
    backend.stopScrcpy(undefined)
    expect(calls).toEqual([])
    expect(backend.scrcpySession).toBeNull()
  })

  it('asks whichever encoder serves for a keyframe', () => {
    const { backend, calls } = all()
    backend.stopVideo()
    calls.length = 0
    backend.requestKeyframe()
    expect(calls).toEqual(['scrcpy.keyframe'])
    const grpc = all()
    grpc.backend.stopScrcpy(undefined)
    grpc.backend.requestKeyframe()
    expect(grpc.calls).toEqual(['video.keyframe'])
  })

  const STOPS = ['helper.stop', 'scrcpy.stop emulator-5554', 'video.stop', 'grpc.close']

  it('releases what a start created and nothing serves any more', () => {
    const { backend, calls, ...created } = all()
    backend.release(created, 'emulator-5554')
    expect(calls).toEqual(STOPS)
    expect(serving(backend)).toEqual([])
  })

  it("stops an overtaken start's handles and keeps the ones a newer start put there", () => {
    const { backend, calls, ...newer } = all()
    const { calls: oldCalls, ...older } = made()
    backend.release(older, 'emulator-5554')
    expect(oldCalls).toEqual(STOPS)
    expect(calls).toEqual([])
    for (const h of HANDLES) expect(backend[h]).toBe(newer[h])
  })

  it.each(HANDLES)('releases a start that only got as far as its %s', (handle) => {
    const { backend, calls, ...created } = all()
    backend.release({ [handle]: created[handle] }, 'emulator-5554')
    expect(calls).toEqual([STOPS[HANDLES.indexOf(handle)]])
    expect(serving(backend)).toEqual(HANDLES.filter((h) => h !== handle))
  })
})
