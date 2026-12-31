import { describe, expect, it, vi } from 'vitest'
import type { AgentControlOutbound } from '@tapflowio/protocol'
import type { AppObserver } from '../AppObserver'
import { IOSAgent } from '../IOSAgent'
import type { SessionBoots } from '../SessionBoots'
import type { SimctlWrapper } from '../SimctlWrapper'

// Which device each request about the screen is answered for, and which requests are answered at all.
// `ScreenReads.test.ts` holds the answers.

const EVERY = ['ui:tree:request', 'ui:reach:request', 'ui:field:request', 'ui:keyboard:request', 'screenshot:request']

interface Internals {
  initDeviceStates(sessions: Array<{ deviceId: string; sessionId: string }>): void
  handleRelayMessage(msg: Record<string, unknown>): void
  sendMsg(msg: AgentControlOutbound): void
  app: { markLaunched(udid: string, bundleId: string): void }
  deviceStates: Map<string, { boots: SessionBoots }>
  uiTreeReader: { readWithTurn: unknown; reach: unknown }
}

function setup() {
  const asked: string[] = []
  const observer = { read: async (udid: string) => { asked.push(`observer ${udid}`); return { kind: 'silent' } } }
  const simctl = {
    screenshot: async (udid: string) => { asked.push(`simctl ${udid}`); return Buffer.from(udid) },
    keyboardLanguage: async () => undefined,
    listDevices: async () => [{ id: 'dev-2', name: 'b', platform: 'ios', status: 'booted' }],
  }
  const agent = new IOSAgent({ appObserver: observer as unknown as AppObserver }, simctl as unknown as SimctlWrapper)
  const internals = agent as unknown as Internals
  const sent: Array<Record<string, unknown>> = []
  internals.sendMsg = (msg) => { sent.push(msg as unknown as Record<string, unknown>) }
  internals.uiTreeReader.readWithTurn = async (udid: string, app: string) => { asked.push(`tree ${udid} ${app}`); return { elements: [{ label: udid }] } }
  internals.uiTreeReader.reach = async (udid: string, app: string) => { asked.push(`reach ${udid} ${app}`); return [] }
  internals.initDeviceStates([{ deviceId: 'dev-1', sessionId: 's1' }, { deviceId: 'dev-2', sessionId: 's2' }])
  internals.app.markLaunched('dev-1', 'app.one')
  internals.app.markLaunched('dev-2', 'app.two')
  const answered = (n: number) => vi.waitFor(() => expect(sent).toHaveLength(n))
  return { agent, internals, asked, sent, answered }
}

describe('IOSAgent: requests about the screen', () => {
  it.each([
    ['ui:tree:request', 'tree dev-2 app.two', { type: 'ui:tree:response', elements: [{ label: 'dev-2' }] }],
    ['ui:reach:request', 'reach dev-2 app.two', { type: 'ui:reach:response', results: [] }],
    ['ui:field:request', 'observer dev-2', { type: 'ui:field:response', field: null }],
    ['ui:keyboard:request', 'observer dev-2', { type: 'ui:keyboard:response' }],
    ['screenshot:request', 'simctl dev-2', { type: 'screenshot:done', data: Buffer.from('dev-2').toString('base64') }],
  ])('answers a %s for its own session\'s device', async (type, asked, reply) => {
    const s = setup()
    s.internals.handleRelayMessage({ type, sessionId: 's2', requestId: 'r' })
    await s.answered(1)
    expect(s.sent[0]).toMatchObject({ ...reply, sessionId: 's2', requestId: 'r' })
    expect(s.asked).toEqual([asked])
  })

  it('answers each for a session with no device, asking nothing', async () => {
    const s = setup()
    for (const type of EVERY) s.internals.handleRelayMessage({ type, sessionId: 'gone', requestId: type })
    expect(s.sent.map((m) => [m.type, m.sessionId, m.requestId])).toEqual([
      ['ui:tree:error', 'gone', EVERY[0]], ['ui:reach:response', 'gone', EVERY[1]], ['ui:field:response', 'gone', EVERY[2]],
      ['ui:keyboard:response', 'gone', EVERY[3]], ['screenshot:error', 'gone', EVERY[4]],
    ])
    expect(s.asked).toEqual([])
  })

  it('asks nothing for a reach, field or keyboard request that names no request, and still answers the other two', async () => {
    const s = setup()
    for (const type of EVERY) s.internals.handleRelayMessage({ type, sessionId: 's1' })
    await s.answered(2)
    expect(s.sent.map((m) => m.type).sort()).toEqual(['screenshot:done', 'ui:tree:response'])
    expect(s.asked.sort()).toEqual(['simctl dev-1', 'tree dev-1 app.one'])
  })

  it('reads the tree and the screen of the one booted device for its own callers', async () => {
    const s = setup()
    s.internals.deviceStates.get('s2')!.boots.booted = true
    expect(await s.agent.queryUITree()).toEqual([{ label: 'dev-2' }])
    expect((await s.agent.screenshot()).toString()).toBe('dev-2')
    expect(s.sent).toEqual([])
  })
})
