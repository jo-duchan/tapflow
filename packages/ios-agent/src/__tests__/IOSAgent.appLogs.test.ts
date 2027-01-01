import { EventEmitter } from 'events'
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import { APP_LOG_SOCKET_BUFFER_LIMIT, type AppLogStreamDeps } from '../AppLogStream'
import type { AppLogWatchDeps } from '../AppLogWatch'
import { IOSAgent } from '../IOSAgent'
import type { SessionBoots } from '../SessionBoots'
import type { SimctlWrapper } from '../SimctlWrapper'

// The app log frames through `handleRelayMessage`, with no socket: which stream runs for a session, when it is replaced,
// and what it leaves for the next. Parsing and holding text is in `AppLogStream.test.ts` and `AppLogWatch.test.ts`.

const APP = 'com.example.app'
const OTHER = 'com.example.other'
/** A process that is alive for as long as the test runs, so a launch stream does not end by itself. */
const PID = process.pid
const entry = (pid: number, text: string) => `2026-12-31 10:00:00.000 Df Example[${pid}:1a2b] ${text}\n`

class Child extends EventEmitter {
  readonly pid = 1
  exitCode: number | null = null
  killed = false
  readonly stdout = Object.assign(new EventEmitter(), { setEncoding() {}, pause() {}, resume() {} })
  constructor(readonly args: string[]) { super() }
  kill = () => { this.killed = true; return true }
  /** The app the stream is filtered by, from its predicate. */
  get predicate() { return this.args.at(-1)! }
  say(text: string) { this.stdout.emit('data', text) }
}

interface State { sessionId: string; boots: SessionBoots }
interface Internals {
  deviceStates: Map<string, State>
  relayFeatures: string[]
  ws: { readyState: number; bufferedAmount: number } | null
  initDeviceStates(sessions: Array<{ deviceId: string; sessionId: string }>): void
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  network: Record<string, unknown>
  observation: { nameApp(): Promise<void> }
  appAccessibility: { beforeLaunch(): Promise<void> }
  builds: { install(): Promise<void> }
  runReset: { resetHeld(): Promise<{ type: string }> }
  endStreamOfQuitDevice(state: State, streamWs: { close(): void }): void
}

/** Everything already queued runs: the fakes answer at once, so what a frame starts settles within microtasks. */
const settle = () => new Promise((r) => setImmediate(r))

function setup(retryMs = 1) {
  const launches: Child[] = []
  const watches: Child[] = []
  const spawnInto = (list: Child[]) => ((_cmd: string, args: string[]) => {
    const child = new Child(args)
    list.push(child)
    return child
  }) as unknown as AppLogStreamDeps['spawn']
  const simctl = {
    launchApp: vi.fn(async (): Promise<number | null> => PID),
    getAppExecutablePath: vi.fn(async (_udid: string, bundleId: string) => `/sim/${bundleId}/Example.app/Example`),
  }
  const findOrphans = vi.fn(async (): Promise<number[]> => [])
  const killPid = vi.fn((_pid: number) => {})
  const findRunning = vi.fn(async (): Promise<number | null> => null)
  const agent = new IOSAgent({
    appLogStreamDeps: { spawn: spawnInto(launches), findOrphans, killPid },
    appLogWatchDeps: {
      spawn: spawnInto(watches), findOrphans: async () => [], killPid: () => {}, findRunning, isAlive: () => true,
    } satisfies AppLogWatchDeps,
    appLogWatchRefreshRetryMs: retryMs,
  }, simctl as unknown as SimctlWrapper)
  const internals = agent as unknown as Internals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { sent.push(msg) }
  internals.relayFeatures = ['app-logs']
  internals.ws = { readyState: 1, bufferedAmount: 0 }
  Object.assign(internals.network, { target: async () => {}, markLaunched: () => {}, forget: async () => {} })
  internals.observation.nameApp = async () => {}
  internals.appAccessibility.beforeLaunch = async () => {}
  internals.builds.install = async () => {}
  internals.runReset.resetHeld = async () => ({ type: 'device:run-reset-done' })
  internals.initDeviceStates([{ deviceId: 'dev-1', sessionId: 's1' }])
  const state = internals.deviceStates.get('s1')!
  state.boots.booted = true
  const deliver = async (msg: Record<string, unknown>) => { internals.handleRelayMessage({ sessionId: 's1', ...msg }); await settle() }
  return {
    launches, watches, simctl, findOrphans, killPid, findRunning, internals, sent, state, deliver,
    launch: (requestId: string, bundleId = APP) => deliver({ type: 'app:launch', requestId, payload: { bundleId } }),
    watch: (watchId: string, bundleId = APP) => deliver({ type: 'app:logs:watch', watchId, bundleId }),
    unwatch: (watchId?: string) => deliver({ type: 'app:logs:unwatch', watchId }),
    install: (requestId: string) => deliver({ type: 'app:install', requestId, payload: { filePath: '/tmp/x.app', bundleId: APP } }),
    logs: () => sent.filter((m) => m.type === 'app:log' || m.type === 'app:log:run'),
    alive: (list: Child[]) => list.filter((c) => !c.killed).length,
  }
}

describe('IOSAgent app logs', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  describe('of a launch', () => {
    it("streams the started process under the launch's id", async () => {
      const s = setup()
      await s.launch('l1')
      expect(s.launches).toHaveLength(1)
      expect(s.launches[0]!.predicate).toContain(`processIdentifier == ${PID} `)
      expect(s.launches[0]!.predicate).toContain(`/sim/${APP}/`)
      s.launches[0]!.say('one\n')
      s.launches[0]!.say('two\n')
      expect(s.logs()).toEqual([
        { type: 'app:log', sessionId: 's1', launchId: 'l1', text: 'one\n' },
        { type: 'app:log', sessionId: 's1', launchId: 'l1', text: 'two\n' },
      ])
      expect(s.watches).toHaveLength(0)
    })

    it('streams nothing to a relay that does not take logs', async () => {
      const s = setup()
      s.internals.relayFeatures = []
      await s.launch('l1')
      expect(s.sent.map((m) => m.type)).toEqual(['app:launch-done'])
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      s.internals.relayFeatures = ['app-logs']
      await s.launch('l2')
      expect(s.launches).toHaveLength(1)
    })

    it.each([null, 0, -1, 1.5])('streams nothing for the pid %s, and still answers the launch', async (pid) => {
      const s = setup()
      s.simctl.launchApp.mockResolvedValueOnce(pid)
      await s.launch('l1')
      expect(s.sent.map((m) => m.type)).toEqual(['app:launch-done'])
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      await s.launch('l2')
      expect(s.launches).toHaveLength(1)
    })

    it('ends the stream of the launch before it as the next one starts, not when it is up', async () => {
      const s = setup()
      await s.launch('l1')
      s.simctl.launchApp.mockReturnValueOnce(new Promise(() => {}))
      await s.launch('l2')
      expect(s.launches.map((c) => c.killed)).toEqual([true])
    })

    it('starts no stream for a launch overtaken by an install', async () => {
      const s = setup()
      let up: (pid: number) => void = () => {}
      s.simctl.launchApp.mockReturnValueOnce(new Promise((r) => { up = r }))
      await s.launch('l1')
      await s.install('i1')
      up(PID)
      await settle()
      expect(s.sent.map((m) => m.type)).toEqual(['app:install-done', 'app:launch-done'])
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      expect(s.launches).toHaveLength(0)
    })

    it('stops sweeping leftover streams once another launch has started', async () => {
      const s = setup()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      s.findOrphans.mockResolvedValueOnce([41, 42])
      s.killPid.mockImplementationOnce(() => { s.internals.handleRelayMessage({ type: 'app:launch', sessionId: 's1', requestId: 'l2', payload: { bundleId: APP } }) })
      await s.launch('l1')
      await settle()
      expect(s.killPid.mock.calls).toEqual([[41]])
      expect(warn.mock.calls.flat().join()).toContain('pid 41')
      // The one stream is the second launch's.
      expect(s.launches).toHaveLength(1)
      s.launches[0]!.say('hi\n')
      expect(s.logs()).toMatchObject([{ launchId: 'l2' }])
    })

    it('starts no stream for a session the agent no longer holds', async () => {
      const s = setup()
      let found: (pids: number[]) => void = () => {}
      s.findOrphans.mockReturnValueOnce(new Promise((r) => { found = r }))
      await s.launch('l1')
      s.internals.deviceStates.delete('s1')
      s.internals.initDeviceStates([{ deviceId: 'dev-1', sessionId: 's1' }])
      found([41])
      await settle()
      expect(s.killPid).not.toHaveBeenCalled()
      expect(s.launches).toHaveLength(0)
    })

    it('sends nothing more for a session the agent no longer holds', async () => {
      const s = setup()
      await s.launch('l1')
      s.internals.deviceStates.delete('s1')
      s.launches[0]!.say('late\n')
      expect(s.logs()).toEqual([])
    })

    it('says in the log why a stream could not start, or ended', async () => {
      const s = setup()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const said = () => warn.mock.calls.flat().join(' ')
      s.simctl.getAppExecutablePath.mockRejectedValueOnce(new Error('no such app'))
      await s.launch('l1')
      expect(said()).toContain('could not resolve app log process image: no such app')
      await s.launch('l2')
      s.launches[0]!.emit('error', new Error('spawn failed'))
      expect(said()).toContain('app log stream failed: spawn failed')
    })
  })

  it.each([
    ['is backed up', { readyState: 1, bufferedAmount: APP_LOG_SOCKET_BUFFER_LIMIT }],
    ['is closed', { readyState: 3, bufferedAmount: 0 }],
    ['is gone', null],
  ])('holds both kinds of log while the relay socket %s, and sends them once it takes more', async (_name, ws) => {
    const s = setup()
    await s.launch('l1')
    await s.watch('w1', OTHER)
    // A watch ends the launch stream, so a launch after it brings one up beside it.
    await s.launch('l2')
    s.internals.ws = ws
    s.launches.at(-1)!.say('launched\n')
    s.watches[0]!.say(entry(7, 'watched'))
    expect(s.logs()).toEqual([])
    s.internals.ws = { readyState: 1, bufferedAmount: APP_LOG_SOCKET_BUFFER_LIMIT - 1 }
    await vi.waitFor(() => expect(s.logs()).toHaveLength(3))
    expect(s.logs()).toEqual(expect.arrayContaining([
      { type: 'app:log', sessionId: 's1', launchId: 'l2', text: 'launched\n' },
      { type: 'app:log:run', sessionId: 's1', watchId: 'w1', event: 'started', pid: 7 },
      { type: 'app:log', sessionId: 's1', watchId: 'w1', text: entry(7, 'watched') },
    ]))
  })

  describe('of a watch', () => {
    it.each([
      ['no watch id', { watchId: '', bundleId: APP }],
      ['a watch id that is not text', { watchId: 3, bundleId: APP }],
      ['no app', { watchId: 'w1', bundleId: '' }],
      ['an app that is not text', { watchId: 'w1', bundleId: 3 }],
    ])('ignores a watch with %s, keeping the one it has', async (_name, frame) => {
      const s = setup()
      await s.watch('w0')
      await s.deliver({ type: 'app:logs:watch', ...frame })
      expect(s.watches.map((c) => c.killed)).toEqual([false])
    })

    it('ends the launch stream for the watch of the same device', async () => {
      const s = setup()
      await s.launch('l1')
      await s.watch('w1')
      expect(s.launches[0]!.killed).toBe(true)
      expect(s.alive(s.watches)).toBe(1)
    })

    it('is the only stream of the app it watches when that app is launched', async () => {
      const s = setup()
      await s.watch('w1')
      await s.launch('l1')
      expect(s.launches).toHaveLength(0)
      expect(s.alive(s.watches)).toBe(1)
    })

    it.each([
      ['another app under the same id', 'w1', OTHER],
      ['the same app under another id', 'w2', APP],
    ])('replaces the stream when asked for %s', async (_name, watchId, bundleId) => {
      const s = setup()
      await s.watch('w1')
      s.watches[0]!.say(entry(7, 'a'))
      await s.watch(watchId, bundleId)
      expect(s.watches.map((c) => c.killed)).toEqual([true, false])
      expect(s.watches[1]!.predicate).toContain(`/sim/${bundleId}/`)
      s.watches[1]!.say(entry(8, 'b'))
      expect(s.logs().at(-1)).toMatchObject({ type: 'app:log', watchId, text: entry(8, 'b') })
    })

    it('does not carry the run of one watch into another', async () => {
      const s = setup()
      await s.watch('w1')
      s.watches[0]!.say(entry(7, 'a'))
      await s.watch('w2')
      expect(s.logs().filter((m) => (m as { watchId?: string }).watchId === 'w2')).toEqual([])
    })

    it('says a run the stream lost sight of has exited, once', async () => {
      const s = setup()
      await s.watch('w1')
      s.watches[0]!.say(entry(7, 'a'))
      const moveTo = async (path: string, requestId: string) => {
        s.simctl.getAppExecutablePath.mockResolvedValue(`/sim/${path}/Example.app/Example`)
        await s.install(requestId)
      }
      await moveTo('moved', 'i1')
      const exits = () => s.logs().filter((m) => m.type === 'app:log:run' && m.event === 'exited')
      expect(exits()).toEqual([{ type: 'app:log:run', sessionId: 's1', watchId: 'w1', event: 'exited', pid: 7 }])
      await moveTo('moved-again', 'i2')
      expect(s.watches.map((c) => c.killed)).toEqual([true, true, false])
      expect(exits()).toHaveLength(1)
    })

    it('ends only the watch that is held', async () => {
      const s = setup()
      await s.watch('w1')
      await s.unwatch('w0')
      await s.unwatch()
      expect(s.watches[0]!.killed).toBe(false)
      await s.unwatch('w1')
      expect(s.watches[0]!.killed).toBe(true)
      // Not wanted any more: an install does not bring it back.
      await s.install('i1')
      expect(s.watches).toHaveLength(1)
    })

    it('starts no stream when it is ended while its app is looked up', async () => {
      const s = setup()
      let found: (path: string) => void = () => {}
      s.simctl.getAppExecutablePath.mockReturnValueOnce(new Promise((r) => { found = r }))
      await s.watch('w1')
      await s.unwatch('w1')
      found('/sim/late/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(0)
    })

    it('starts no stream when the device goes down while its app is looked up, and one when asked again once it is up', async () => {
      const s = setup()
      let found: (path: string) => void = () => {}
      s.simctl.getAppExecutablePath.mockReturnValueOnce(new Promise((r) => { found = r }))
      await s.watch('w1')
      vi.spyOn(console, 'log').mockImplementation(() => {})
      s.internals.endStreamOfQuitDevice(s.state, { close() {} })
      found('/sim/late/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(0)
      s.state.boots.booted = true
      await s.watch('w1')
      expect(s.watches).toHaveLength(1)
    })

    it('starts nothing on a path read before a newer look was asked for', async () => {
      const s = setup()
      const found: Array<(path: string) => void> = []
      s.simctl.getAppExecutablePath.mockImplementation(() => new Promise((r) => { found.push(r) }))
      await s.watch('w1')
      await s.install('i1')
      found[0]!('/sim/old/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(0)
      found[1]!('/sim/new/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(1)
      expect(s.watches[0]!.predicate).toContain('/sim/new/')
    })

    it('starts one stream, on the path read last, when two reads overlap', async () => {
      const s = setup()
      let first: (path: string) => void = () => {}
      s.simctl.getAppExecutablePath
        .mockReturnValueOnce(new Promise((r) => { first = r }))
        .mockResolvedValue('/sim/new/Example.app/Example')
      await s.watch('w1')
      await s.install('i1')
      first('/sim/old/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(1)
      expect(s.watches[0]!.predicate).toContain('/sim/new/')
    })

    it('starts no stream for a session the agent no longer holds, and sends none of its text', async () => {
      const s = setup()
      await s.watch('w1')
      let found: (path: string) => void = () => {}
      s.simctl.getAppExecutablePath.mockReturnValueOnce(new Promise((r) => { found = r }))
      await s.install('i1')
      s.internals.deviceStates.delete('s1')
      s.watches[0]!.say(entry(7, 'late'))
      found('/sim/moved/Example.app/Example')
      await settle()
      expect(s.watches).toHaveLength(1)
      expect(s.logs()).toEqual([])
    })

    it('waits for the device when it is not up, looking nothing up', async () => {
      const s = setup()
      s.state.boots.booted = false
      await s.watch('w1')
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      s.state.boots.booted = true
      // The relay sends its watches again when a device is ready.
      await s.watch('w1')
      expect(s.watches).toHaveLength(1)
    })

    it('leaves a live stream alone when the same watch is asked for again, without another look', async () => {
      const s = setup()
      await s.watch('w1')
      s.simctl.getAppExecutablePath.mockClear()
      await s.watch('w1')
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      expect(s.alive(s.watches)).toBe(1)
    })

    it('looks the app up again after a run reset, and not after one that failed', async () => {
      const s = setup()
      await s.watch('w1')
      s.simctl.getAppExecutablePath.mockClear()
      s.internals.runReset.resetHeld = async () => ({ type: 'device:run-reset-error' })
      await s.deliver({ type: 'device:run-reset', requestId: 'r1', payload: { apps: [] } })
      expect(s.simctl.getAppExecutablePath).not.toHaveBeenCalled()
      s.internals.runReset.resetHeld = async () => ({ type: 'device:run-reset-done' })
      await s.deliver({ type: 'device:run-reset', requestId: 'r2', payload: { apps: [] } })
      expect(s.simctl.getAppExecutablePath).toHaveBeenCalledOnce()
    })

    it('looks for the app four times in all, then waits for something to change', async () => {
      const s = setup()
      s.simctl.getAppExecutablePath.mockRejectedValue(new Error('not installed'))
      await s.watch('w1')
      await vi.waitFor(() => expect(s.simctl.getAppExecutablePath).toHaveBeenCalledTimes(4))
      await new Promise((r) => setTimeout(r, 30))
      expect(s.simctl.getAppExecutablePath).toHaveBeenCalledTimes(4)
      s.simctl.getAppExecutablePath.mockResolvedValue('/sim/there/Example.app/Example')
      await s.install('i1')
      expect(s.watches).toHaveLength(1)
    })

    it.each([
      ['before the retry is due', false],
      ['while the read that fails is under way', true],
    ])('does not look again for a watch ended %s', async (_name, inFlight) => {
      vi.useFakeTimers({ toFake: ['setTimeout'] })
      const s = setup(30)
      let fail: (e: Error) => void = () => {}
      s.simctl.getAppExecutablePath.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
      await s.watch('w1')
      if (!inFlight) { fail(new Error('not installed')); await settle(); expect(vi.getTimerCount()).toBe(1) }
      await s.unwatch('w1')
      if (inFlight) { fail(new Error('not installed')); await settle() }
      await vi.advanceTimersByTimeAsync(60)
      expect(s.simctl.getAppExecutablePath).toHaveBeenCalledOnce()
    })

    it('says in the log that its stream ended', async () => {
      const s = setup()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await s.watch('w1')
      s.watches[0]!.emit('close', 1)
      expect(warn.mock.calls.flat().join(' ')).toContain('app log watch: iOS app log watch stream ended (code 1)')
    })
  })
})
