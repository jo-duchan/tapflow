import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { CaptureRelay } from '../capture/CaptureRelay'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { Acked, Inbound } from '../wire'

// Who an observation goes back to, and when the device is told to stop making them. Over real sockets the same relay is
// driven in `mcpCaptureObserveRelay.test.ts`; here are the cases its clients cannot bring about one at a time.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
const close = (ws: Fake) => { Object.assign(ws, { readyState: WebSocket.CLOSED }) }
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as { type: string; payload?: { on: boolean }; requestId: string })
const observation = { point: { x: 0.5, y: 0.5 }, moving: false }

describe('what a capture observes', () => {
  let session: Session
  let agent: Fake
  let holder: Fake
  let relay: CaptureRelay
  let owns: boolean
  const captures = { recordTouched: vi.fn(), recordLanded: vi.fn(), recordMissed: vi.fn() }
  const watchers = { tell: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    ;[agent, holder, owns] = [socket(), socket(), true]
    const sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['capture-observe'])
    session = sessions.get(id!)!
    Object.assign(session, { owner: 'mcp-1', holderKind: 'mcp', browserSocket: holder })
    relay = new CaptureRelay(sessions, captures, watchers, {
      dispatchTarget: () => agent.readyState === WebSocket.OPEN ? { ok: true, session } : { ok: false, message: 'away' },
      ownsSession: () => owns,
    })
  })

  const observe = (on: boolean) => relay.observe(holder, { type: 'capture:observe', sessionId: session.id, requestId: `o-${on}`, payload: { on } } as Inbound<'capture:observe'>)
  const sent = (requestId: string, type: Acked['type'] = 'input:touch:end') => relay.noteSent(session, { type, sessionId: session.id, requestId } as Acked)
  /** Arms it, and forgets what was said about that. */
  const arm = () => { observe(true); heard(agent); heard(holder); watchers.tell.mockClear() }
  /** Whether the holder is passed what the agent says of `requestId`. */
  const passed = (requestId: string) => {
    heard(holder)
    relay.touched(agent, { type: 'capture:touched', sessionId: session.id, requestId, observation } as Inbound<'capture:touched'>)
    return heard(holder).length === 1
  }
  const agentTold = () => heard(agent).map((m) => m.payload?.on)
  const without = (capability: string) => { session.agentCapabilities = (session.agentCapabilities ?? []).filter((c) => c !== capability) }

  describe('goes back to the holder', () => {
    it('for a pinch as for a touch, and not for a key', () => {
      arm()
      sent('t'); sent('p', 'input:pinch:end'); sent('k', 'input:key')
      expect(['t', 'p', 'k'].map(passed)).toEqual([true, true, false])
    })

    it('for its latest 64 touches', () => {
      arm()
      for (let i = 0; i < 65; i++) sent(`t${i}`)
      expect([passed('t0'), passed('t1'), passed('t64')]).toEqual([false, true, true])
    })

    it('for the touches it sent before it armed a second time', () => {
      arm(); sent('t'); arm()
      expect(passed('t')).toBe(true)
    })

    it('only while it is the one that armed it, and an MCP client', () => {
      arm(); sent('t')
      session.owner = 'mcp-2'
      expect(passed('t')).toBe(false)
      sent('theirs')
      Object.assign(session, { owner: 'mcp-1', holderKind: 'dashboard' })
      expect(passed('t')).toBe(false)
      session.holderKind = 'mcp'
      expect([passed('t'), passed('theirs')]).toEqual([true, false])
    })
  })

  describe('with the agent away', () => {
    beforeEach(() => { arm(); close(agent) })

    it('stays armed when the holder asks for it again', () => {
      observe(true)
      expect(relay.mcpArmed(session)).toBe(true)
    })

    it('stays armed when somebody else asks for it to stop, and not when the holder does', () => {
      owns = false
      observe(false)
      expect(relay.mcpArmed(session)).toBe(true)
      owns = true
      observe(false)
      expect(relay.mcpArmed(session)).toBe(false)
    })
  })

  it('is armed again on the agent that came back, where that one can', () => {
    relay.agentBack(agent, session)
    expect(agentTold()).toEqual([])
    arm()
    relay.agentBack(agent, session)
    expect(agentTold()).toEqual([true])
    without('capture-observe')
    relay.agentBack(agent, session)
    expect(agentTold()).toEqual([])
  })

  it.each([
    ['another holder', { owner: 'mcp-2' }],
    ['the same one as another kind of client', { holderKind: 'dashboard' as const }],
  ])('stops when %s joins, and not for the one that armed it', (_who, change) => {
    arm()
    relay.holderJoined(session)
    expect(agentTold()).toEqual([])
    Object.assign(session, change)
    relay.holderJoined(session)
    expect(agentTold()).toEqual([false])
    expect(session.observe).toBeUndefined()
    expect(watchers.tell.mock.calls.map(([, m]) => (m as { capturing: boolean }).capturing)).toEqual([false])
    relay.disarm(session)
    expect(agentTold()).toEqual([])
  })

  it('stops without a word to an agent that cannot do it', () => {
    arm()
    without('capture-observe')
    relay.disarm(session)
    expect(agentTold()).toEqual([])
    expect(session.observe).toBeUndefined()
  })

  describe('at the ready of a boot', () => {
    it('is put right once, and only where the boot was sent something else', () => {
      relay.bootSent(session, 'b1', true)
      arm()
      relay.bootReady(session, 'b1')
      expect(agentTold()).toEqual([])
      relay.bootSent(session, 'b2', false)
      arm()
      relay.bootReady(session, 'b2')
      relay.bootReady(session, 'b2')
      expect(agentTold()).toEqual([true])
    })

    it('is left alone on an agent that cannot do it', () => {
      relay.bootSent(session, 'b1', false)
      arm()
      without('capture-observe')
      relay.bootReady(session, 'b1')
      expect(agentTold()).toEqual([])
    })

    it('is not put right by a stop the agent was away for', () => {
      relay.bootSent(session, 'b1', true)
      arm()
      close(agent)
      relay.disarm(session)
      Object.assign(agent, { readyState: WebSocket.OPEN })
      relay.bootReady(session, 'b1')
      expect(agentTold()).toEqual([])
    })
  })
})
