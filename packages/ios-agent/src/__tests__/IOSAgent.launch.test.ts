import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import { launchOptionsProblem } from '@tapflowio/protocol/launch'
import { IOSAgent } from '../IOSAgent'
import type { SimctlWrapper } from '../SimctlWrapper'

// `app:launch` through `handleRelayMessage`, with no socket: what is in place before the process starts, who is told once
// it has, and what is answered. The log stream it starts is in `IOSAgent.appLogs.test.ts`.

interface State { appLogs: { stopLaunchStream(): number; streamLaunch(...args: unknown[]): void } }
interface Internals {
  deviceStates: Map<string, State>
  relayFeatures: string[]
  initDeviceStates(sessions: Array<{ deviceId: string; sessionId: string }>): void
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  observation: { nameApp(deviceId: string, bundleId: string): Promise<void> }
  appAccessibility: { beforeLaunch(deviceId: string): Promise<void> }
  network: { target(udid: string, bundleId: string): Promise<void>; markLaunched(udid: string, pid: number | null): void }
  app: { markLaunched(udid: string, bundleId: string): void }
  inApp: { markLaunched(udid: string, bundleId: string, pid: number | null): void }
}

const APP = 'com.example.app'
const settle = () => new Promise((r) => setImmediate(r))

/** An agent where every step of a launch is logged as it is asked for. `hold` keeps one of them from finishing. */
function setup() {
  const log: string[] = []
  const holds = new Map<string, Promise<void>>()
  const step = async (name: string, what: string) => { log.push(what); await holds.get(name) }
  const simctl = {
    launchApp: vi.fn(async (udid: string, bundleId: string, _options?: unknown): Promise<number | null> => {
      await step('launch', `launch ${udid} ${bundleId}`)
      return 42
    }),
  }
  const agent = new IOSAgent({}, simctl as unknown as SimctlWrapper)
  const internals = agent as unknown as Internals
  const sent: AgentControlOutbound[] = []
  internals.sendMsg = (msg) => { log.push(msg.type); sent.push(msg) }
  internals.relayFeatures = ['app-logs']
  internals.observation.nameApp = (udid, bundleId) => step('observe', `observe ${udid} ${bundleId}`)
  internals.appAccessibility.beforeLaunch = (udid) => step('accessibility', `accessibility ${udid}`)
  const target = vi.fn((udid: string, bundleId: string) => step('target', `target ${udid} ${bundleId}`))
  Object.assign(internals.network, { target, markLaunched: (udid: string, pid: number | null) => { log.push(`network ${udid} ${pid}`) } })
  internals.app.markLaunched = (udid, bundleId) => { log.push(`app ${udid} ${bundleId}`) }
  internals.inApp.markLaunched = (udid, bundleId, pid) => { log.push(`inApp ${udid} ${bundleId} ${pid}`) }
  internals.initDeviceStates([{ deviceId: 'dev-1', sessionId: 's1' }])
  const streamLaunch = vi.fn((..._args: unknown[]) => { log.push('stream') })
  internals.deviceStates.get('s1')!.appLogs = { stopLaunchStream: () => { log.push('stop stream'); return 7 }, streamLaunch }
  return {
    log, sent, simctl, internals, target, streamLaunch,
    hold(name: 'target' | 'observe' | 'accessibility' | 'launch') {
      let release: () => void = () => {}
      holds.set(name, new Promise((r) => { release = r }))
      return async () => { release(); await settle() }
    },
    async launch(requestId: string | undefined, payload: Record<string, unknown> = {}, sessionId = 's1') {
      internals.handleRelayMessage({ type: 'app:launch', sessionId, requestId, payload: { bundleId: APP, ...payload } })
      await settle()
    },
  }
}

const BEFORE = ['stop stream', `target dev-1 ${APP}`, `observe dev-1 ${APP}`, 'accessibility dev-1', `launch dev-1 ${APP}`]

describe('IOSAgent launch', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it.each([undefined, ''])('drops a request whose id is %j, saying so', async (requestId) => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await s.launch(requestId)
    expect(warn).toHaveBeenCalledExactlyOnceWith('[tapflow] app:launch without a requestId — dropped, cannot correlate a reply')
    expect(s.log).toEqual([])
  })

  it('drops a request with neither an id nor a payload the same way', () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.internals.handleRelayMessage({ type: 'app:launch', sessionId: 's1' })
    expect(warn).toHaveBeenCalledOnce()
    expect(s.log).toEqual([])
  })

  it('answers for a session with no device', async () => {
    const s = setup()
    await s.launch('l1', {}, 'gone')
    expect(s.sent).toEqual([{ type: 'app:launch-error', sessionId: 'gone', requestId: 'l1', message: 'No booted device' }])
    expect(s.log).toEqual(['app:launch-error'])
  })

  it.each([
    ['arguments', { arguments: { 'has space': '1' } }],
    ['env', { env: { 'NOT-A-NAME': '1' } }],
  ])('refuses %s the shared check refuses, leaving the running app\'s log stream alone', async (_name, payload) => {
    const s = setup()
    await s.launch('l1', payload)
    expect(s.log).toEqual(['app:launch-error'])
    const message = launchOptionsProblem(payload)
    expect(message).toEqual(expect.any(String))
    expect(s.sent).toEqual([{ type: 'app:launch-error', sessionId: 's1', requestId: 'l1', message }])
  })

  it('has everything in place before the process starts, and tells everyone it is up before it answers', async () => {
    const s = setup()
    await s.launch('l1')
    expect(s.log).toEqual([...BEFORE, 'network dev-1 42', `app dev-1 ${APP}`, `inApp dev-1 ${APP} 42`, 'stream', 'app:launch-done'])
    expect(s.sent).toEqual([{ type: 'app:launch-done', sessionId: 's1', requestId: 'l1' }])
    expect(s.streamLaunch).toHaveBeenCalledExactlyOnceWith(7, APP, 42, 'l1')
  })

  it.each([
    ['target', 2], ['observe', 3], ['accessibility', 4], ['launch', 5],
  ] as const)('goes no further while %s is not done', async (name, reached) => {
    const s = setup()
    const release = s.hold(name)
    await s.launch('l1')
    expect(s.log).toEqual(BEFORE.slice(0, reached))
    await release()
    expect(s.log.at(-1)).toBe('app:launch-done')
  })

  it('launches when the network target could not be named, and says so', async () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    s.target.mockRejectedValueOnce(new Error('no launchctl'))
    await s.launch('l1')
    expect(warn.mock.calls.flat().join(' ')).toContain('could not name the network target: no launchctl')
    expect(s.log.at(-1)).toBe('app:launch-done')
  })

  it('passes on that the launch did not say a pid', async () => {
    const s = setup()
    s.simctl.launchApp.mockResolvedValueOnce(null)
    await s.launch('l1')
    expect(s.log).toEqual(expect.arrayContaining(['network dev-1 null', `inApp dev-1 ${APP} null`, 'app:launch-done']))
    expect(s.streamLaunch).toHaveBeenCalledExactlyOnceWith(7, APP, null, 'l1')
  })

  it('streams by what the relay takes once the app is up, not when the launch was asked for', async () => {
    const s = setup()
    s.internals.relayFeatures = []
    await s.launch('l1')
    expect(s.streamLaunch).not.toHaveBeenCalled()
    const release = s.hold('launch')
    await s.launch('l2')
    s.internals.relayFeatures = ['app-logs']
    await release()
    expect(s.streamLaunch).toHaveBeenCalledOnce()
  })

  it.each([
    ['nothing', {}, undefined, undefined],
    ['empty maps and no restart', { arguments: {}, env: {}, restart: false }, undefined, undefined],
    ['each of them', { arguments: { a: true }, env: { B: 'x' }, restart: true },
      { arguments: { a: true }, env: { B: 'x' }, restart: true }, { arguments: ['a'], env: ['B'], restart: true }],
  ])('launches with %s, and says which options were applied', async (_name, payload, options, applied) => {
    const s = setup()
    await s.launch('l1', payload)
    expect(s.simctl.launchApp).toHaveBeenCalledExactlyOnceWith('dev-1', APP, options)
    expect(s.sent).toEqual([{ type: 'app:launch-done', sessionId: 's1', requestId: 'l1', ...(applied && { applied }) }])
  })

  it('answers a failed launch with the reason alone, logs the whole of it, and tells nobody the app is up', async () => {
    const s = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = new Error('Command failed: xcrun simctl launch\nAn error was encountered:\nSimulator device failed to launch.\n')
    s.simctl.launchApp.mockImplementationOnce(async () => { s.log.push(BEFORE[4]!); throw error })
    await s.launch('l1')
    expect(s.log).toEqual([...BEFORE, 'app:launch-error'])
    expect(s.sent).toEqual([{ type: 'app:launch-error', sessionId: 's1', requestId: 'l1', message: 'Simulator device failed to launch.' }])
    expect(warn).toHaveBeenCalledExactlyOnceWith('[tapflow] app:launch failed:', error)
  })
})
