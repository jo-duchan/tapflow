import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Which stream is up, for whom, and what it may send. The streams themselves are made up: `AppLogStream.test.ts` and
// `AppLogWatch.test.ts` hold what they do with logcat.

type Made = {
  kind: 'launch' | 'watch'; args: unknown[]; stop: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>
  /** Hands the session what the stream read; false means it must hold it. */
  emit(item: unknown): boolean
}
const made = vi.hoisted(() => [] as Made[])
vi.mock('../AppLogStream', () => ({
  AppLogStream: vi.fn(function (...args: unknown[]) {
    const it = { kind: 'launch' as const, args, stop: vi.fn(), start: vi.fn(), emit: args[2] as Made['emit'] }
    made.push(it)
    return it
  }),
  APP_LOG_SOCKET_BUFFER_LIMIT: 1,
}))
vi.mock('../AppLogWatch', () => ({
  AppLogWatch: vi.fn(function (...args: unknown[]) {
    const it = { kind: 'watch' as const, args, stop: vi.fn(() => null as number | null), start: vi.fn(async () => {}), emit: args[2] as Made['emit'] }
    made.push(it)
    return it
  }),
}))

import { SessionAppLogs, type SessionAppLogsDeps } from '../SessionAppLogs'
import type { AppLogWatchDeps } from '../AppLogWatch'

const APP = 'com.example.app', UID = 10_123, SERIAL = 'emulator-5554'

function setup() {
  made.length = 0
  const world = { booted: true, current: true, canSend: true, serial: SERIAL as string | undefined }
  const sent: unknown[] = []
  const adb = {
    getSerial: vi.fn(() => world.serial),
    getAppUid: vi.fn(async (..._a: unknown[]): Promise<number | null> => UID),
    getPackagesForUid: vi.fn(async (..._a: unknown[]) => [APP]),
    processesForUid: vi.fn(async (..._a: unknown[]) => [{ pid: 1, name: APP }]),
    hasAppProcessForUid: vi.fn(async (..._a: unknown[]) => true),
    deviceTime: vi.fn(async (..._a: unknown[]) => 'device-now'),
  }
  const watch = { spawn: vi.fn() as unknown as AppLogWatchDeps['spawn'], adbPath: () => 'adb' }
  const logs = new SessionAppLogs(
    { sessionId: 's1', deviceId: 'd1', booted: () => world.booted, current: () => world.current },
    { adb, watch, send: (m) => { sent.push(m) }, canSend: () => world.canSend } satisfies SessionAppLogsDeps,
  )
  const launch = (over: { bundleId?: string; startTime?: string | undefined; generation?: number; launchId?: string } = {}) => {
    const generation = over.generation ?? logs.stopLaunchStream()
    logs.streamLaunch(generation, { serial: SERIAL, bundleId: APP, launchId: 'l1', startTime: 'before', ...over })
    return generation
  }
  return { world, sent, adb, watch, logs, launch }
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const of = (kind: Made['kind']) => made.filter((m) => m.kind === kind)

let warn: ReturnType<typeof vi.spyOn>
const warned = () => warn.mock.calls.flat().join(' ')
beforeEach(() => { vi.useFakeTimers({ now: 10_000 }); warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('SessionAppLogs: a launched app', () => {
  it("streams the app's uid from just before the launch, under the launch's id", async () => {
    const s = setup()
    s.launch()
    await settle()
    expect(of('launch')).toHaveLength(1)
    expect(made[0]!.args.slice(0, 2)).toEqual([SERIAL, UID])
    expect(made[0]!.args[4]).toMatchObject({ startTime: 'before' })
    expect(made[0]!.emit('hello')).toBe(true)
    expect(s.sent).toEqual([{ type: 'app:log', sessionId: 's1', launchId: 'l1', text: 'hello' }])
    for (const ask of [s.adb.getAppUid, s.adb.getPackagesForUid, s.adb.hasAppProcessForUid]) expect(ask.mock.calls[0]!.at(-1)).toBe(2_000)
  })

  it('holds text the socket cannot take', async () => {
    const s = setup()
    s.launch()
    await settle()
    s.world.canSend = false
    expect(made[0]!.emit('hello')).toBe(false)
    expect(s.sent).toEqual([])
  })

  it.each([
    ['another launch', (s: ReturnType<typeof setup>) => { s.logs.stopLaunchStream() }],
    ['a reconnect', (s: ReturnType<typeof setup>) => { s.world.current = false }],
  ])('drops what its stream still reads after %s', async (_what, happen) => {
    const s = setup()
    s.launch()
    await settle()
    happen(s)
    s.world.canSend = false
    expect(made[0]!.emit('late')).toBe(true)
    expect(s.sent).toEqual([])
  })

  it('stops the stream of the launch before it', async () => {
    const s = setup()
    s.launch()
    await settle()
    expect(s.launch()).toBe(2)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    await settle()
    expect(of('launch')).toHaveLength(2)
    s.logs.stop()
    s.logs.stop()
    expect(made.map((m) => m.stop.mock.calls.length)).toEqual([1, 1])
  })

  it.each([
    ['the launch was overtaken', (s: ReturnType<typeof setup>) => { const old = s.logs.stopLaunchStream(); s.logs.stopLaunchStream(); s.launch({ generation: old }) }],
    ['the session is gone', (s: ReturnType<typeof setup>) => { s.world.current = false; s.launch() }],
    ['the app is the watched one', (s: ReturnType<typeof setup>) => { s.world.booted = false; s.logs.watch('w1', APP); s.launch() }],
    ['the device time was not read', (s: ReturnType<typeof setup>) => { s.launch({ startTime: undefined }) }],
  ])('looks for nothing when %s', async (_why, act) => {
    const s = setup()
    act(s)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(s.adb.getAppUid).not.toHaveBeenCalled()
    expect(made).toEqual([])
  })

  it('says why when the device time was not read, and only for a launch that stands', () => {
    const s = setup(), old = s.logs.stopLaunchStream()
    s.logs.stopLaunchStream()
    s.launch({ generation: old, startTime: undefined })
    expect(warn).not.toHaveBeenCalled()
    s.launch({ startTime: undefined })
    expect(warned()).toContain('could not read device time before launch')
  })

  it('streams another app than the watched one beside the watch', async () => {
    const s = setup()
    s.logs.watch('w1', 'com.example.other')
    s.launch()
    await settle()
    expect(made.map((m) => m.kind)).toEqual(['watch', 'launch'])
    expect(made[0]!.stop).not.toHaveBeenCalled()
  })

  it.each([['getAppUid'], ['getPackagesForUid'], ['hasAppProcessForUid']] as const)('starts nothing for a launch overtaken while it waits on %s', async (ask) => {
    for (const fails of [false, true]) {
      const s = setup()
      let end!: () => void
      const answer = await s.adb[ask]()
      s.adb[ask].mockClear()
      s.adb[ask].mockImplementationOnce(() => new Promise<never>((done, fail) => { end = () => fails ? fail(new Error('gone')) : done(answer as never) }))
      s.launch()
      await settle()
      s.logs.stopLaunchStream()
      const asked = () => [s.adb.getAppUid, s.adb.getPackagesForUid, s.adb.hasAppProcessForUid].map((f) => f.mock.calls.length)
      const before = asked()
      end()
      await vi.advanceTimersByTimeAsync(6_000)
      expect(asked()).toEqual(before)
      expect(made).toEqual([])
    }
  })

  it('stops looking once the launch is overtaken between two tries', async () => {
    const s = setup()
    s.adb.getAppUid.mockResolvedValue(null)
    s.launch()
    await vi.advanceTimersByTimeAsync(300)
    expect(s.adb.getAppUid).toHaveBeenCalledTimes(2)
    s.logs.stopLaunchStream()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(s.adb.getAppUid).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['not installed yet', (s: ReturnType<typeof setup>) => s.adb.getAppUid.mockResolvedValueOnce(null)],
    ['not among the packages of its uid yet', (s: ReturnType<typeof setup>) => s.adb.getPackagesForUid.mockResolvedValueOnce(['com.example.other'])],
    ['with no process yet', (s: ReturnType<typeof setup>) => s.adb.hasAppProcessForUid.mockResolvedValueOnce(false)],
    ['whose uid is so far listed for others alone', (s: ReturnType<typeof setup>) => s.adb.getPackagesForUid.mockResolvedValueOnce(['com.example.other', 'com.example.third'])],
    ['behind a failed adb call', (s: ReturnType<typeof setup>) => s.adb.getAppUid.mockRejectedValueOnce(new Error('offline'))],
  ])('asks again a quarter second later for an app %s', async (_what, first) => {
    const s = setup()
    first(s)
    s.launch()
    await vi.advanceTimersByTimeAsync(249)
    expect(made).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(of('launch')).toHaveLength(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('does not stream an app that shares its uid, and asks no more', async () => {
    const s = setup()
    s.adb.getPackagesForUid.mockResolvedValue([APP, 'com.example.helper'])
    s.launch()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(s.adb.getPackagesForUid).toHaveBeenCalledTimes(1)
    expect(s.adb.hasAppProcessForUid).not.toHaveBeenCalled()
    expect(made).toEqual([])
    expect(warned()).toContain(`is shared by ${APP}, com.example.helper`)
  })

  it('gives up after five seconds, with the last failure', async () => {
    const s = setup()
    s.adb.getAppUid.mockRejectedValue(new Error('device offline'))
    s.launch()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(warn).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(warned()).toContain('could not start app log stream: device offline')
    const asked = s.adb.getAppUid.mock.calls.length
    expect(asked).toBe(20)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(s.adb.getAppUid).toHaveBeenCalledTimes(asked)
  })

  it('gives up quietly when only its own end cut the last command short', async () => {
    const s = setup()
    s.adb.hasAppProcessForUid.mockResolvedValue(false)
    s.adb.getAppUid.mockImplementation(async (_serial, _app, bound) => {
      if (Date.now() < 14_700) return UID
      await new Promise((r) => setTimeout(r, bound as number))
      throw new Error('Command failed: killed')
    })
    s.launch()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(s.adb.getAppUid.mock.calls.length).toBeGreaterThan(10)
    expect(warn).not.toHaveBeenCalled()
  })

  it('gives up quietly when nothing failed', async () => {
    const s = setup()
    s.adb.getAppUid.mockResolvedValue(null)
    s.launch()
    await vi.advanceTimersByTimeAsync(6_000)
    expect(warn).not.toHaveBeenCalled()
  })

  // Each answer comes late; what is left of the five seconds bounds the next command, and nothing is asked past them.
  it.each([
    ['getAppUid', 'getPackagesForUid'], ['getPackagesForUid', 'hasAppProcessForUid'], ['hasAppProcessForUid', null],
  ] as const)('a slow %s leaves the next command what is left, and nothing past the end', async (slow, next) => {
    for (const at of [14_900, 15_000]) {
      const s = setup()
      vi.setSystemTime(10_000)
      const answer = await s.adb[slow]()
      s.adb[slow].mockClear()
      s.adb[slow].mockImplementation((async () => { vi.setSystemTime(at); return answer }) as never)
      s.launch()
      await settle()
      if (next) expect(s.adb[next].mock.calls.map((c) => c.at(-1))).toEqual(at === 14_900 ? [100] : [])
      expect(made).toHaveLength(at === 14_900 ? 1 : 0)
    }
  })

  it('takes its target for alive only while the launch stands, the uid is its own and a process is up', async () => {
    const s = setup()
    s.launch()
    await settle()
    const { isTargetAlive } = made[0]!.args[4] as { isTargetAlive(): Promise<boolean> }
    expect(await isTargetAlive()).toBe(true)
    expect(s.adb.getPackagesForUid.mock.calls.at(-1)).toEqual([SERIAL, UID, 2_000])
    expect(s.adb.hasAppProcessForUid.mock.calls.at(-1)).toEqual([SERIAL, UID, 2_000])
    s.adb.hasAppProcessForUid.mockResolvedValueOnce(false)
    expect(await isTargetAlive()).toBe(false)
    for (const packages of [[], ['com.example.other'], [APP, 'com.example.other']]) {
      s.adb.getPackagesForUid.mockResolvedValueOnce(packages)
      expect(await isTargetAlive()).toBe(false)
    }
    s.adb.getPackagesForUid.mockImplementationOnce(async () => { s.logs.stopLaunchStream(); return [APP] })
    expect(await isTargetAlive()).toBe(false)
    const asked = s.adb.getPackagesForUid.mock.calls.length
    expect(await isTargetAlive()).toBe(false)
    expect(s.adb.getPackagesForUid).toHaveBeenCalledTimes(asked)
  })
})

describe('SessionAppLogs: the watched app', () => {
  it("streams it and its runs under the watch's id", () => {
    const s = setup()
    s.logs.watch('w1', APP)
    expect(made).toHaveLength(1)
    expect(made[0]!.args.slice(0, 2)).toEqual([SERIAL, APP])
    expect(made[0]!.args[6]).toBeNull()
    expect(made[0]!.start).toHaveBeenCalledTimes(1)
    expect(made[0]!.emit({ kind: 'run', event: 'started', pid: 7 })).toBe(true)
    expect(made[0]!.emit({ kind: 'text', text: 'hi' })).toBe(true)
    expect(s.sent).toEqual([
      { type: 'app:log:run', sessionId: 's1', watchId: 'w1', event: 'started', pid: 7 },
      { type: 'app:log', sessionId: 's1', watchId: 'w1', text: 'hi' },
    ])
    s.world.canSend = false
    expect(made[0]!.emit({ kind: 'text', text: 'held' })).toBe(false)
    expect(s.sent).toHaveLength(2)
  })

  it('asks adb about the watched app, each command bounded, and refuses a shared uid', async () => {
    const s = setup()
    s.logs.watch('w1', APP)
    const deps = made[0]!.args[4] as AppLogWatchDeps
    expect([deps.spawn, deps.adbPath]).toEqual([s.watch.spawn, s.watch.adbPath])
    expect(await deps.uid()).toBe(UID)
    expect(s.adb.getAppUid).toHaveBeenCalledWith(SERIAL, APP, 2_000)
    expect(s.adb.getPackagesForUid).toHaveBeenCalledWith(SERIAL, UID, 2_000)
    for (const packages of [[APP, 'com.example.helper'], ['com.example.other'], []]) {
      s.adb.getPackagesForUid.mockResolvedValueOnce(packages)
      expect(await deps.uid()).toBeNull()
    }
    const asked = s.adb.getPackagesForUid.mock.calls.length
    s.adb.getAppUid.mockResolvedValueOnce(null)
    expect(await deps.uid()).toBeNull()
    expect(s.adb.getPackagesForUid).toHaveBeenCalledTimes(asked)
    expect(await deps.processes(5)).toEqual([{ pid: 1, name: APP }])
    expect(s.adb.processesForUid).toHaveBeenCalledWith(SERIAL, 5, 2_000)
    expect(await deps.deviceTime()).toBe('device-now')
    expect(s.adb.deviceTime).toHaveBeenCalledWith(SERIAL)
  })

  it.each([
    ['the device is not up', (w: ReturnType<typeof setup>['world'], up: boolean) => { w.booted = up }],
    ['adb does not know the device', (w: ReturnType<typeof setup>['world'], up: boolean) => { w.serial = up ? SERIAL : undefined }],
  ])('is kept while %s, and raised once asked again', (_why, set) => {
    const s = setup()
    set(s.world, false)
    s.logs.watch('w1', APP)
    expect(made).toEqual([])
    set(s.world, true)
    s.logs.resumeWatch()
    s.logs.resumeWatch()
    expect(made).toHaveLength(1)
  })

  it('a watch never asked for is not raised', () => {
    setup().logs.resumeWatch()
    expect(made).toEqual([])
  })

  it('asked for again, leaves a live stream alone and raises one that is down', () => {
    const s = setup()
    s.logs.watch('w1', APP)
    s.logs.watch('w1', APP)
    expect(made).toHaveLength(1)
    expect(made[0]!.stop).not.toHaveBeenCalled()
    s.logs.stop()
    s.logs.watch('w1', APP)
    expect(made).toHaveLength(2)
  })

  it.each([['w2', APP], ['w1', 'com.example.other']])('a different watch (%s of %s) takes the place of the one before', (watchId, bundleId) => {
    const s = setup()
    s.logs.watch('w1', APP)
    s.logs.watch(watchId, bundleId)
    expect(made).toHaveLength(2)
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    expect(made[1]!.args[1]).toBe(bundleId)
    made[0]!.emit({ kind: 'text', text: 'late' })
    expect(s.sent).toEqual([])
  })

  it("starting ends the launch's stream, and one still being looked for", async () => {
    const s = setup()
    s.launch({ bundleId: APP })
    await settle()
    s.logs.watch('w1', 'com.example.other')
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    s.logs.unwatch('w1')
    s.launch()
    s.logs.watch('w2', APP)
    await settle()
    expect(made.map((m) => m.kind)).toEqual(['launch', 'watch', 'watch'])
  })

  it('unwatched, ends and does not come back; another id ends nothing', () => {
    const s = setup()
    s.logs.watch('w1', APP)
    for (const other of ['w2', undefined]) s.logs.unwatch(other)
    expect(made[0]!.stop).not.toHaveBeenCalled()
    s.logs.unwatch('w1')
    expect(made[0]!.stop).toHaveBeenCalledTimes(1)
    s.logs.resumeWatch()
    expect(made).toHaveLength(1)
  })

  it.each([
    ['it was stopped', (s: ReturnType<typeof setup>) => s.logs.stop()], ['it was unwatched', (s: ReturnType<typeof setup>) => s.logs.unwatch('w1')],
    ['a reconnect', (s: ReturnType<typeof setup>) => { s.world.current = false }],
  ])('drops what its stream still reads after %s', (_what, happen) => {
    const s = setup()
    s.logs.watch('w1', APP)
    happen(s)
    s.world.canSend = false
    expect(made[0]!.emit({ kind: 'text', text: 'late' })).toBe(true)
    expect(s.sent).toEqual([])
  })

  it('drops what a stopped stream reads once the next one is up', () => {
    const s = setup()
    s.logs.watch('w1', APP)
    s.logs.stop()
    s.logs.resumeWatch()
    made[0]!.emit({ kind: 'text', text: 'late' })
    expect(s.sent).toEqual([])
    made[1]!.emit({ kind: 'text', text: 'now' })
    expect(s.sent).toHaveLength(1)
  })

  it('hands the run a stream left unfinished to the next stream of the same watch, once', () => {
    const s = setup()
    s.logs.watch('w1', APP)
    made[0]!.stop.mockReturnValue(7)
    s.logs.stop()
    s.logs.stop()
    s.logs.resumeWatch()
    expect(made[1]!.args[6]).toBe(7)
    s.logs.stop()
    s.logs.resumeWatch()
    expect(made[2]!.args[6]).toBeNull()
  })

  it('does not hand it to another watch', () => {
    const s = setup()
    s.logs.watch('w1', APP)
    made[0]!.stop.mockReturnValue(7)
    s.logs.watch('w2', APP)
    expect(made[1]!.args[6]).toBeNull()
  })
})
