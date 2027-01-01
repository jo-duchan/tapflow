import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import type { AppObserver, ObserverRead } from '../AppObserver'
import { IOSAgent } from '../IOSAgent'
import type { SessionBoots } from '../SessionBoots'
import type { SimctlWrapper } from '../SimctlWrapper'

// `app:install` through `handleRelayMessage`, with no socket: what is asked in which order, what the agent knows of the
// app after, and which installs count as in flight. Unpacking and placing the build is `BuildInstaller`'s, in
// `IOSAgent.test.ts` and `IOSAgent.build.test.ts`, and so is a tree runner really being replaced first.

interface State { boots: SessionBoots; appLogs: { stopLaunchStream(): number; refreshWatch(): void } }
interface Internals {
  deviceStates: Map<string, State>
  initDeviceStates(sessions: Array<{ deviceId: string; sessionId: string }>): void
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  builds: { install(...args: unknown[]): Promise<void> }
  observation: { nameApp(deviceId: string, bundleId: string): Promise<void> }
  screen: { readApp(deviceId: string): Promise<ObserverRead> }
  captures: { reinstallWaits(udid: string): boolean; freshRunner(udid: string, isStale: () => boolean, waitMs: number): Promise<boolean> }
  app: { markInstalled(udid: string, bundleId: string): void; current(udid: string): string | null | undefined }
  inApp: { markInstalled(udid: string): void }
}

const APP = 'com.example.app'
const settle = () => new Promise((r) => setImmediate(r))
interface Build { resolve(): void; reject(e: unknown): void; args: unknown[] }

function setup() {
  const log: string[] = []
  const observer = { read: vi.fn(async (): Promise<ObserverRead> => ({ kind: 'silent' })) }
  const agent = new IOSAgent(
    { appObserver: observer as unknown as AppObserver, runnerReplaceWaitMs: { reinstall: 1234, clear: 5678 } },
    {} as unknown as SimctlWrapper,
  )
  const internals = agent as unknown as Internals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { log.push(msg.type); sent.push(msg) }
  const builds: Build[] = []
  internals.builds.install = (...args) => {
    log.push('build')
    return new Promise<void>((resolve, reject) => { builds.push({ resolve, reject, args }) })
  }
  internals.observation.nameApp = async (deviceId, bundleId) => { log.push(`observe ${deviceId} ${bundleId}`) }
  const mark = internals.app.markInstalled.bind(internals.app)
  internals.app.markInstalled = (udid, bundleId) => { log.push(`app ${udid} ${bundleId}`); mark(udid, bundleId) }
  internals.inApp.markInstalled = (udid) => { log.push(`inApp ${udid}`) }
  /** The sessions a relay connection brings, after ending those of the one before as losing it does. */
  const connect = () => {
    for (const lost of internals.deviceStates.values()) { lost.boots.retire('relay-lost'); lost.boots.booted = false }
    internals.deviceStates.clear()
    internals.initDeviceStates([{ deviceId: 'dev-1', sessionId: 's1' }, { deviceId: 'dev-2', sessionId: 's2' }])
    const state = internals.deviceStates.get('s1')!
    state.boots.booted = true
    state.appLogs = { stopLaunchStream: () => { log.push('stop stream'); return 1 }, refreshWatch: () => { log.push('refresh watch') } }
    return state
  }
  const state = connect()
  const install = async (requestId: string | undefined, payload: Record<string, unknown> = {}, sessionId = 's1') => {
    internals.handleRelayMessage({ type: 'app:install', sessionId, requestId, payload: { filePath: '/b.app.zip', bundleId: APP, ...payload } })
    await settle()
  }
  /** Whether a read with no app named yet is answered as "no app in front", which is what an install in flight means. */
  const away = async (deviceId = 'dev-1') => (await internals.screen.readApp(deviceId)).kind === 'away'
  return { log, sent, internals, observer, builds, state, connect, install, away }
}

describe('IOSAgent install', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it.each([undefined, ''])('drops a request whose id is %j, saying so', async (requestId) => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await s.install(requestId)
    expect(warn).toHaveBeenCalledExactlyOnceWith('[tapflow] app:install without a requestId — dropped, cannot correlate a reply')
    expect(s.log).toEqual([])
  })

  it('drops a request with neither an id nor a payload the same way', () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.internals.handleRelayMessage({ type: 'app:install', sessionId: 's1' })
    expect(warn).toHaveBeenCalledOnce()
    expect(s.log).toEqual([])
  })

  it('answers for a session with no device', async () => {
    const s = setup()
    await s.install('i1', {}, 'gone')
    expect(s.sent).toEqual([{ type: 'app:install-error', sessionId: 'gone', requestId: 'i1', message: 'No booted device' }])
    expect(s.builds).toHaveLength(0)
  })

  it('ends the launch stream first, and answers once the app is known everywhere and before its watch is looked at', async () => {
    const s = setup()
    await s.install('i1', { buildTicket: 't', buildName: 'n.app.zip', buildBytes: 7 })
    expect(s.log).toEqual(['stop stream', 'build'])
    expect(s.builds[0]!.args).toEqual(['dev-1', '/b.app.zip', APP, { buildTicket: 't', buildName: 'n.app.zip', buildBytes: 7 }])
    s.builds[0]!.resolve()
    await settle()
    expect(s.log.slice(2)).toEqual([`app dev-1 ${APP}`, 'inApp dev-1', `observe dev-1 ${APP}`, 'app:install-done', 'refresh watch'])
    expect(s.sent).toEqual([{ type: 'app:install-done', sessionId: 's1', requestId: 'i1' }])
  })

  it('starts at once when there is no tree runner to replace', () => {
    const s = setup()
    void s.install('i1')
    expect(s.log).toEqual(['stop stream', 'build'])
  })

  it('does not answer before the app is named to the observer', async () => {
    const s = setup()
    let named: () => void = () => {}
    s.internals.observation.nameApp = () => new Promise((r) => { named = r })
    await s.install('i1')
    s.builds[0]!.resolve()
    await settle()
    expect(s.sent).toEqual([])
    named()
    await settle()
    expect(s.sent.map((m) => m.type)).toEqual(['app:install-done'])
  })

  it.each([undefined, null])('installs a build whose app is %s, naming no app and counting none as in flight', async (bundleId) => {
    const s = setup()
    await s.install('i1', { bundleId })
    expect(await s.away()).toBe(false)
    s.builds[0]!.resolve()
    await settle()
    expect(s.log).toEqual(['stop stream', 'build', 'app:install-done', 'refresh watch'])
  })

  it.each([
    ['an error', new Error('no space'), 'no space'],
    ['anything else', 'refused', 'refused'],
  ])('answers with what a failed install said, for %s, and names no app', async (_name, thrown, message) => {
    const s = setup()
    await s.install('i1')
    s.builds[0]!.reject(thrown)
    await settle()
    expect(s.sent).toEqual([{ type: 'app:install-error', sessionId: 's1', requestId: 'i1', message }])
    expect(s.log).toEqual(['stop stream', 'build', 'app:install-error'])
    expect(await s.away()).toBe(false)
  })

  describe('in flight', () => {
    it('is per device', async () => {
      const s = setup()
      await s.install('i1')
      expect(await s.away('dev-1')).toBe(true)
      expect(await s.away('dev-2')).toBe(false)
    })

    it.each([
      ['two apps, the first ending first', 'com.example.other', [0, 1]],
      ['two apps, the second ending first', 'com.example.other', [1, 0]],
      ['the same app twice, the first ending first', APP, [0, 1]],
      ['the same app twice, the second ending first', APP, [1, 0]],
    ])('lasts until both of %s are over', async (_name, second, order) => {
      const s = setup()
      await s.install('i1')
      await s.install('i2', { bundleId: second })
      s.builds[order[0]!]!.reject(new Error('x'))
      await settle()
      expect(await s.away()).toBe(true)
      s.builds[order[1]!]!.reject(new Error('x'))
      await settle()
      expect(await s.away()).toBe(false)
    })

    it('does not hide the app already known, which a read still asks', async () => {
      const s = setup()
      s.internals.app.markInstalled('dev-1', 'com.example.other')
      await s.install('i1')
      expect(await s.away()).toBe(false)
      expect(s.observer.read).toHaveBeenCalledWith('dev-1', 'com.example.other')
    })

    it('counts an install that starts after the ones before it ended', async () => {
      const s = setup()
      await s.install('i1')
      s.builds[0]!.reject(new Error('x'))
      await settle()
      await s.install('i2')
      expect(await s.away()).toBe(true)
      s.builds[1]!.reject(new Error('x'))
      await settle()
      expect(await s.away()).toBe(false)
    })

    it('goes on through a relay reconnect once its build is being placed, and still names its app when it is in', async () => {
      const s = setup()
      await s.install('i1')
      s.connect()
      expect(await s.away()).toBe(true)
      s.builds[0]!.resolve()
      await settle()
      expect(await s.away()).toBe(false)
      expect(s.internals.app.current('dev-1')).toBe(APP)
    })
  })

  describe('behind a tree runner to replace', () => {
    function waiting() {
      const s = setup()
      let answer: (fresh: boolean) => void = () => {}
      const freshRunner = vi.fn((_udid: string, _isStale: () => boolean, _waitMs: number) => new Promise<boolean>((r) => { answer = r }))
      s.internals.captures.reinstallWaits = (udid) => udid === 'dev-1'
      s.internals.captures.freshRunner = freshRunner
      return { ...s, freshRunner, answer: async (fresh: boolean) => { answer(fresh); await settle() } }
    }

    it('waits for it as long as a reinstall may, in flight meanwhile, then installs', async () => {
      const s = waiting()
      await s.install('i1')
      expect(s.freshRunner).toHaveBeenCalledExactlyOnceWith('dev-1', expect.any(Function), 1234)
      expect(s.builds).toHaveLength(0)
      expect(await s.away()).toBe(true)
      await s.answer(true)
      expect(s.builds).toHaveLength(1)
    })

    it('does not install once the device it waited for is gone', async () => {
      const s = waiting()
      await s.install('i1')
      await s.answer(false)
      expect(s.builds).toHaveLength(0)
      expect(s.sent).toEqual([{
        type: 'app:install-error', sessionId: 's1', requestId: 'i1',
        message: 'The device was shut down or booted again while the install waited',
      }])
      expect(await s.away()).toBe(false)
    })

    it.each<[string, (state: State, s: { connect(): State }) => void]>([
      ['booted again or shut down', (state) => { state.boots.retire('shut-down') }],
      ['quit outside tapflow', (state) => { state.boots.booted = false }],
      ['without its relay', (_state, s) => { s.connect() }],
    ])('takes the device for gone once it is %s', async (_name, change) => {
      const s = waiting()
      await s.install('i1')
      const isStale = s.freshRunner.mock.calls[0]![1]
      expect(isStale()).toBe(false)
      change(s.state, s)
      expect(isStale()).toBe(true)
    })
  })
})
