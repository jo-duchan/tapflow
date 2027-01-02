import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { AgentSockets } from '../AgentSockets'
import { SessionManager } from '../SessionManager'
import { SHUTDOWN_OUTCOME_LOST } from '../ShutdownRequesters'

// What registering, dropping and coming back do to an agent's sessions, and in which order. The same over real sockets is
// `agentReconnectGrace.test.ts`, `sessionRebind.test.ts`, `reboundSettlesBoot.test.ts` and `waitingRequests.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }
const GRACE = 1_000

describe('AgentSockets', () => {
  let sessions: SessionManager
  let agents: AgentSockets
  let order: string[]
  let lines: string[]
  let revoked: WebSocket | null
  let info: ReturnType<typeof vi.spyOn>
  const spy = (name: string) => vi.fn((..._args: unknown[]) => { order.push(name) })
  const deps = {
    boots: { event: spy('event') },
    pendingBoots: { forgetSessions: spy('forgetBoots'), answerStranded: spy('answerStranded') },
    installs: { agentLost: spy('agentLost'), forgetAgent: spy('forgetAgent'), rebound: spy('installRebound') },
    deviceReads: { rejectFor: spy('rejectFor') },
    shutdownRequesters: { settle: spy('settle') },
    captureRelay: { agentBack: spy('agentBack') },
    watchers: { tell: vi.fn((_id: string, msg: { type: string }) => { order.push(`watchers ${msg.type}`) }) },
  }

  const socket = (name: string): Fake => ({
    readyState: WebSocket.OPEN as number,
    send: vi.fn((m: string) => { order.push(`${name} ${(JSON.parse(m) as { type: string }).type}`) }),
    terminate: vi.fn(() => { order.push(`${name} terminated`) }),
  }) as unknown as Fake
  const close = (ws: Fake) => { (ws as unknown as { readyState: number }).readyState = WebSocket.CLOSED }
  const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)
  const device = (id: string) => ({ id, name: id, platform: 'ios', status: 'booted' })
  const register = (ws: Fake, ids: string[] = ['a'], more: object = {}): Record<string, string> => {
    agents.register(ws, { type: 'agent:register', agentId: 'mac-1', agentName: 'mac', platform: 'ios', capabilities: ['build-download'], devices: ids.map(device), ...more } as never)
    const reply = heard(ws).find((m) => m['type'] === 'agent:registered') as { registeredSessions: Array<{ deviceId: string; sessionId: string }> }
    return Object.fromEntries(reply.registeredSessions.map((r) => [r.deviceId, r.sessionId]))
  }
  /** The sockets being waited for. */
  const held = () => (agents as unknown as { holds: Map<WebSocket, unknown> }).holds.size
  /** Forget what led up to here. */
  const settle = () => { order.length = 0; lines.length = 0; vi.clearAllMocks() }
  const resources = (ws: Fake) => { sessions.setResources(ws, { cpuPercent: 1 } as never) }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    order = []
    lines = []
    revoked = null
    info = vi.spyOn(console, 'log').mockImplementation(() => {})
    sessions = new SessionManager()
    agents = new AgentSockets({
      ...deps,
      sessions,
      credentials: { isRevoked: (ws: WebSocket) => ws === revoked },
      liveness: { pongAgeSeconds: () => 7 },
      log: { add: (line: string) => { lines.push(line) } },
      removeSession: (id: string) => { order.push('removeSession'); sessions.remove(id) },
    } as never, GRACE)
  })
  afterEach(() => {
    agents.stop()
    info.mockRestore()
    vi.useRealTimers()
  })

  describe('registering', () => {
    it('gives each device one session, and says so', () => {
      const ws = socket('agent')
      const ids = register(ws, ['a', 'b', 'a'])
      expect(Object.keys(ids)).toEqual(['a', 'b'])
      expect(sessions.all().map((s) => s.id)).toEqual(Object.values(ids))
      expect(lines).toEqual(['agent connected: mac (ios) — 2 device(s)'])
      expect(agents.identityOf(ws)).toEqual({ agentId: 'mac-1', agentName: 'mac', agentPlatform: 'ios', agentCapabilities: ['build-download'] })
      expect(agents.identityOf(socket('other'))).toBeUndefined()
      expect(order.filter((o) => !o.startsWith('agent '))).toEqual(['answerStranded'])
    })

    it.each([[{ agentName: '', agentId: 'mac-1' }, 'mac-1 (ios)'], [{ agentName: '', agentId: '', platform: '' }, 'unknown (unknown)']])('names an agent by what it gave: %o', (more, named) => {
      const ws = socket('agent')
      register(ws, [], more)
      agents.logClose(ws, 1006, Buffer.from(''))
      expect(lines).toEqual([`agent connected: ${named} — 0 device(s)`, `agent socket closed: ${named.split(' ')[0]} (code 1006, last pong 7s ago)`])
    })

    it('says once that an agent cannot fetch builds', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const ws = socket('agent')
      register(ws, ['a'], { capabilities: [] })
      register(ws, ['a'], { capabilities: [] })
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    it('on the same socket again replaces nothing of its own', () => {
      const ws = socket('agent')
      register(ws)
      settle()
      register(ws, [])
      expect(ws.terminate).not.toHaveBeenCalled()
      expect(order).toEqual(['agent agent:registered', 'answerStranded'])
    })
  })

  describe('an agent that restarted', () => {
    let old: Fake
    let now: Fake
    let browser: Fake
    let before: Record<string, string>
    beforeEach(() => {
      ;[old, now, browser] = [socket('old'), socket('new'), socket('browser')]
      before = register(old, ['a', 'b'])
      sessions.get(before['a']!)!.browserSocket = browser
      resources(old)
      settle()
    })

    it('keeps the sessions of the devices it still has, and ends the others, in this order', () => {
      const after = register(now, ['a', 'c'])
      expect(after['a']).toBe(before['a'])
      expect(sessions.get(before['a']!)!.agentSocket).toBe(now)
      expect(sessions.get(before['b']!)).toBeUndefined()
      expect(order).toEqual([
        'installRebound', 'event',
        // The old socket, with what was left on it.
        'forgetAgent', 'agentLost', 'rejectFor', 'forgetBoots', 'settle', 'removeSession', 'old terminated',
        // What was asked of the old process about the sessions that moved.
        'agentLost', 'rejectFor',
        'new agent:registered', 'agentBack', 'browser session:rebound', 'watchers session:rebound',
        'answerStranded',
      ])
      expect(deps.installs.rebound.mock.calls).toEqual([[before['a'], now]])
      expect(deps.boots.event.mock.calls).toEqual([[{ kind: 'rebound', sessionId: before['a'] }]])
      expect(deps.installs.forgetAgent.mock.calls).toEqual([[old]])
      expect(deps.installs.agentLost.mock.calls).toEqual([[new Set([before['b']]), 'Agent disconnected'], [new Set([before['a']]), 'Agent restarted']])
      expect(deps.deviceReads.rejectFor.mock.calls).toEqual(deps.installs.agentLost.mock.calls)
      expect(deps.pendingBoots.forgetSessions.mock.calls).toEqual([[new Set([before['b']])]])
      expect(deps.shutdownRequesters.settle.mock.calls).toEqual([[expect.objectContaining({ id: before['b'] }), SHUTDOWN_OUTCOME_LOST]])
      expect(deps.captureRelay.agentBack.mock.calls).toEqual([[now, sessions.get(before['a']!)]])
      expect(heard(browser)).toEqual([{ type: 'session:rebound', sessionId: before['a'], capabilities: ['build-download'] }])
      expect(deps.watchers.tell.mock.calls).toEqual([[before['a'], { type: 'session:rebound', sessionId: before['a'], capabilities: ['build-download'] }]])
      expect(deps.pendingBoots.answerStranded.mock.calls).toEqual([[new Set([old])]])
      expect(sessions.getResources(old)).toBeUndefined()
      expect(info.mock.calls.flat().join('\n')).toContain('agent re-registered — 1 previous session(s) replaced')
    })

    it('strands no boot when none of its devices came back', () => {
      register(now, ['c'])
      expect(deps.pendingBoots.answerStranded.mock.calls).toEqual([[new Set()]])
      expect(deps.installs.agentLost).toHaveBeenCalledTimes(1)
      expect(heard(browser)).toEqual([{ type: 'session:terminated', sessionId: before['a'], reason: 'agent-disconnected' }])
    })

    it('has its first socket ignored from then on, and its close explained', () => {
      const identity = agents.identityOf(old)!
      expect(agents.isReplaced(old, identity)).toBe(false)
      register(now)
      expect([agents.isReplaced(old, identity), agents.isReplaced(now, identity)]).toEqual([true, false])
      // An agent that gave no name cannot be told from another.
      expect(agents.isReplaced(old, { agentId: undefined, agentName: undefined, agentPlatform: 'ios' } as never)).toBe(false)
      lines.length = 0
      agents.logClose(old, 1006, Buffer.from(''))
      expect(lines).toEqual(['agent socket replaced: mac registered again on a new connection'])
    })

    it('moves one session of a device seen behind two old sockets', () => {
      const other = socket('other')
      const [twin] = sessions.create(other, [device('a')] as never, 'mac', 'ios', 'mac-1', [])
      const after = register(now)
      expect(after['a']).toBe(before['a'])
      expect(sessions.get(twin!)).toBeUndefined()
      expect(sessions.all()).toHaveLength(1)
    })

    it('under another identity ends the session its device had, unless that agent is still there', () => {
      const elsewhere = register(now, ['a'], { agentId: 'mac-2' })
      expect(sessions.get(before['a']!)).toBeDefined()
      expect(elsewhere['a']).not.toBe(before['a'])
      close(old)
      settle()
      register(socket('third'), ['a'], { agentId: 'mac-3' })
      expect(order.slice(0, 3)).toEqual(['browser session:terminated', 'settle', 'removeSession'])
      expect(deps.shutdownRequesters.settle.mock.calls).toEqual([[expect.objectContaining({ id: before['a'] }), SHUTDOWN_OUTCOME_LOST]])
      expect(sessions.get(before['a']!)).toBeUndefined()
    })
  })

  it('keeps a session it took back, and another agent\'s dead one for the same device', () => {
    const [old, dead] = [socket('old'), socket('dead')]
    const kept = register(old)['a']!
    const [other] = sessions.create(dead, [device('a')] as never, 'mac2', 'ios', 'mac-2', [])
    close(dead)
    expect(register(socket('new'))['a']).toBe(kept)
    expect(sessions.all().map((s) => s.id).sort()).toEqual([kept, other!].sort())
  })

  describe('a socket that went away', () => {
    let ws: Fake
    let browser: Fake
    let id: string
    beforeEach(() => {
      ;[ws, browser] = [socket('agent'), socket('browser')]
      id = register(ws)['a']!
      sessions.get(id)!.browserSocket = browser
      resources(ws)
      settle()
      close(ws)
    })

    it('is waited for, with what was asked of it failed at once', () => {
      expect(agents.disconnected(ws)).toBe(true)
      expect(order).toEqual(['agentLost', 'rejectFor', 'browser session:agent-away', 'watchers session:agent-away'])
      expect(deps.installs.agentLost.mock.calls).toEqual([[new Set([id]), 'Agent disconnected']])
      expect(deps.watchers.tell.mock.calls).toEqual([[id, { type: 'session:agent-away', sessionId: id }]])
      expect(held()).toBe(1)
      vi.advanceTimersByTime(GRACE - 1)
      expect(sessions.get(id)).toBeDefined()
      order.length = 0
      vi.advanceTimersByTime(1)
      expect(order).toEqual(['forgetAgent', 'agentLost', 'rejectFor', 'forgetBoots', 'browser session:terminated', 'settle', 'removeSession'])
      expect(held()).toBe(0)
      expect(sessions.get(id)).toBeUndefined()
      expect(sessions.getResources(ws)).toBeUndefined()
    })

    it('is not waited for once it is back', () => {
      agents.disconnected(ws)
      const back = socket('back')
      expect(register(back)['a']).toBe(id)
      expect([vi.getTimerCount(), held()]).toEqual([0, 0])
      settle()
      vi.advanceTimersByTime(GRACE * 2)
      expect(order).toEqual([])
    })

    it('leaves no reading behind when its sessions ended meanwhile', () => {
      agents.disconnected(ws)
      sessions.remove(id)
      vi.advanceTimersByTime(GRACE)
      expect(sessions.getResources(ws)).toBeUndefined()
      expect(info.mock.calls.flat().join('\n')).not.toContain('did not come back')
    })

    it('with no devices is not an agent\'s to hold, and leaves nothing behind', () => {
      const bare = socket('bare')
      register(bare, [], { agentId: 'mac-9' })
      resources(bare)
      settle()
      expect(agents.disconnected(bare)).toBe(false)
      expect(order).toEqual(['forgetAgent'])
      expect(sessions.getResources(bare)).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('for a credential that stopped being valid is not waited for', () => {
      revoked = ws
      expect(agents.disconnected(ws)).toBe(true)
      expect(sessions.get(id)).toBeUndefined()
      expect(order).not.toContain('browser session:agent-away')
      resources(ws)
      expect(agents.disconnected(ws)).toBe(false)
      expect(sessions.getResources(ws)).toBeUndefined()
    })

    it('is not waited for by a relay that is stopping', () => {
      const other = socket('other')
      register(other, ['z'], { agentId: 'mac-2' })
      agents.disconnected(ws)
      agents.stop()
      expect([vi.getTimerCount(), held()]).toEqual([0, 0])
      expect(agents.disconnected(other)).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      expect(agents.disconnected(socket('stranger'))).toBe(false)
    })
  })

  it('a close is logged with its reason, unless the heartbeat already said it', () => {
    const ws = socket('agent')
    register(ws)
    lines.length = 0
    agents.logClose(ws, 1001, Buffer.from('going'))
    agents.logClose(ws, 1006, Buffer.from(''))
    agents.logClose(socket('nameless'), 1006, Buffer.from(''))
    agents.terminated(ws)
    agents.logClose(ws, 1006, Buffer.from(''))
    expect(lines).toEqual([
      'agent socket closed: mac (code 1001 going, last pong 7s ago)',
      'agent socket closed: mac (code 1006, last pong 7s ago)',
      'agent socket closed: unknown (code 1006, last pong 7s ago)',
      'heartbeat terminated agent mac — last pong 7s ago',
    ])
  })
})
