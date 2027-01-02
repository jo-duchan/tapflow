import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { ServiceTier } from '@tapflowio/protocol'
import { AgentDeviceLists } from '../AgentDeviceLists'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import { SHUTDOWN_OUTCOME_LOST } from '../ShutdownRequesters'

// What a list changes, and when what it says of a device's state is believed. Over real sockets: `agentDevices.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN as number, send: vi.fn() }) as unknown as Fake
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as unknown)
const LEAN: ServiceTier = { name: 'lean', keep: [] }

describe('AgentDeviceLists', () => {
  let sessions: SessionManager
  let agent: Fake
  let session: Session
  let lists: AgentDeviceLists
  let lines: string[]
  let order: string[]
  let replaced: boolean
  const installs = { forget: vi.fn() }
  const settle = vi.fn(() => { order.push('settle') })
  const isEvicting = vi.fn()
  const IDENTITY = { agentId: 'mac-1', agentName: 'mac', agentPlatform: 'ios', agentCapabilities: ['x'] }

  const device = (id: string, status = 'booted') => ({ id, name: `new ${id}`, platform: 'ios', status })
  const receive = (...devices: object[]) => lists.receive(agent, { type: 'agent:devices', devices } as never)

  beforeEach(() => {
    vi.resetAllMocks()
    settle.mockImplementation(() => { order.push('settle') })
    isEvicting.mockReturnValue(false)
    ;[lines, order, replaced] = [[], [], false]
    agent = socket()
    sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'a', name: 'a', platform: 'ios', status: 'booted' }], 'mac', 'ios', 'mac-1', ['x'])
    session = sessions.get(id!)!
    lists = new AgentDeviceLists({
      sessions, installs,
      agents: { identityOf: (ws) => ws === agent ? IDENTITY : undefined, isReplaced: () => replaced },
      capacity: { isEvicting },
      shutdownRequesters: { settle },
      log: { add: (line) => { lines.push(line) } },
      removeSession: (sid) => { order.push('removeSession'); sessions.remove(sid) },
    }, () => 5_000)
  })

  it('gives a new device a session under what its agent registered as, and refreshes the rest', () => {
    receive(device('a'), device('b'), device('b'))
    const b = sessions.all().find((s) => s.deviceId === 'b')!
    expect(heard(agent)).toEqual([{ type: 'agent:devices-applied', added: [{ deviceId: 'b', sessionId: b.id }], removed: [] }])
    expect([b.agentId, b.agentName, b.agentPlatform, b.agentCapabilities]).toEqual(['mac-1', 'mac', 'ios', ['x']])
    expect(session.deviceName).toBe('new a')
    expect(lines).toEqual(['devices updated: mac — +1 −0'])
  })

  it('answers a list that changed nothing, and logs nothing', () => {
    receive(device('a'))
    expect(heard(agent)).toEqual([{ type: 'agent:devices-applied', added: [], removed: [] }])
    expect(lines).toEqual([])
  })

  it('is taken only from the agent\'s current socket', () => {
    const stranger = socket()
    lists.receive(stranger, { type: 'agent:devices', devices: [device('z')] } as never)
    replaced = true
    receive(device('z'))
    expect([heard(stranger), heard(agent)]).toEqual([[], []])
    expect(sessions.all()).toEqual([session])
  })

  it('removes a device that left, after answering who asked for its shutdown', () => {
    receive()
    expect(heard(agent)).toEqual([{ type: 'agent:devices-applied', added: [], removed: [{ deviceId: 'a', sessionId: session.id }] }])
    expect(order).toEqual(['settle', 'removeSession'])
    expect(settle.mock.calls).toEqual([[session, SHUTDOWN_OUTCOME_LOST]])
    expect(lines).toEqual(['devices updated: mac — +0 −1'])
  })

  it('keeps one somebody is on until they have gone', () => {
    session.owner = 'x'
    receive()
    expect(heard(agent)).toEqual([{ type: 'agent:devices-applied', added: [], removed: [] }])
    expect(lines).toEqual(['devices updated: mac — +0 −0, 1 gone but still in use'])
    lists.removeVacated()
    expect([order, heard(agent)]).toEqual([[], []])
    session.owner = null
    lists.removeVacated()
    expect(order).toEqual(['settle', 'removeSession'])
    expect(settle.mock.calls).toEqual([[session, SHUTDOWN_OUTCOME_LOST]])
    expect(heard(agent)).toEqual([{ type: 'agent:devices-applied', added: [], removed: [{ deviceId: 'a', sessionId: session.id }] }])
  })

  it('tells each agent of its own, and one that is away of nothing', () => {
    const away = socket()
    const [id] = sessions.create(away, [{ id: 'z', name: 'z', platform: 'ios', status: 'shutdown' }], 'm2', 'ios', 'mac-2', [])
    ;(away as unknown as { readyState: number }).readyState = WebSocket.CLOSED
    session.deviceGone = true
    sessions.get(id!)!.deviceGone = true
    lists.removeVacated()
    expect(sessions.all()).toEqual([])
    expect([heard(agent).length, heard(away).length]).toEqual([1, 0])
  })

  describe('the state a list gives', () => {
    const known = () => Object.assign(session, { deviceStatus: 'booted', lastBoot: { booterClass: 'automated', at: 1 }, deviceServiceTier: LEAN, evictingAt: 1 })

    it('that it is off forgets what belonged to the running device', () => {
      known()
      const settled = vi.spyOn(sessions, 'settleShutdown')
      receive(device('a', 'shutdown'))
      expect([session.deviceStatus, session.lastBoot, session.deviceServiceTier, session.evictingAt]).toEqual(['shutdown', undefined, undefined, undefined])
      expect(installs.forget.mock.calls).toEqual([[session, 'The device shut down']])
      expect(settled.mock.calls).toEqual([[session.id]])
    })

    it('that it is on forgets nothing', () => {
      known()
      session.deviceStatus = 'shutdown'
      receive(device('a', 'booted'))
      expect([session.deviceStatus, session.deviceServiceTier]).toEqual(['booted', LEAN])
      expect(installs.forget).not.toHaveBeenCalled()
    })

    it.each<[string, string, () => void]>([
      ['is not known', 'unknown', () => {}],
      ['is off, while a boot is on its way', 'shutdown', () => { session.lastBootPending = { requestId: 'r', prev: undefined } }],
      ['is off, while it streams', 'shutdown', () => { session.readySent = true }],
      ['is off, while the relay is shutting it down', 'shutdown', () => { isEvicting.mockImplementation((_s, now) => now === 5_000) }],
    ])('that it %s is not taken', (_what, status, given) => {
      known()
      given()
      receive(device('a', status))
      expect([session.deviceStatus, session.deviceServiceTier]).toEqual(['booted', LEAN])
      expect(installs.forget).not.toHaveBeenCalled()
    })
  })
})
