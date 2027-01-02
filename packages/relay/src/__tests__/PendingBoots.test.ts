import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { noteColdBoot } from '../admission/lastBoot'
import { PENDING_BOOT_TTL_MS, PendingBoots } from '../PendingBoots'
import { SessionManager } from '../SessionManager'

// The rules of the record itself. What the relay does with it, over real sockets, is in `reboundSettlesBoot.test.ts`.

const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as WebSocket & { send: ReturnType<typeof vi.fn> }

describe('the requests waiting on an agent', () => {
  const sessions = new SessionManager()
  let agent: ReturnType<typeof socket>
  let holder: ReturnType<typeof socket>
  let one: string
  let two: string
  let boots: PendingBoots

  beforeEach(() => {
    vi.useFakeTimers()
    agent = socket()
    holder = socket()
    ;[one, two] = sessions.create(agent, ['devA', 'devB'].map((id) => ({ id, name: id, platform: 'ios', status: 'shutdown' }))) as [string, string]
    sessions.get(one)!.browserSocket = holder
    sessions.get(two)!.browserSocket = holder
    boots = new PendingBoots(sessions, PENDING_BOOT_TTL_MS)
  })
  afterEach(() => { vi.useRealTimers() })

  /** Who is told, when the agent they were sent to is replaced. */
  const told = (...sockets: WebSocket[]) => {
    holder.send.mockClear()
    boots.answerStranded(new Set(sockets.length > 0 ? sockets : [agent]))
    return holder.send.mock.calls.map(([raw]) => JSON.parse(String(raw)) as { type: string; sessionId: string; requestId: string; message: string })
  }

  it('are kept for three minutes, as long as either client waits, and then dropped in silence', () => {
    boots.remember(one, 'rq-1', agent)
    vi.advanceTimersByTime(1)
    boots.remember(two, 'rq-2', agent)
    vi.advanceTimersByTime(179_999)
    expect(holder.send).not.toHaveBeenCalled()
    // The first has had its three minutes, the second is a millisecond short of them.
    expect(told().map((m) => m.requestId)).toEqual(['rq-2'])
  })

  it('have their full time again when the same one is sent again', () => {
    boots.remember(one, 'rq-1', agent)
    vi.advanceTimersByTime(100_000)
    boots.remember(one, 'rq-1', agent)
    vi.advanceTimersByTime(100_000)
    expect(told()).toHaveLength(1)
  })

  it('are told apart by session, since the client chooses the id', () => {
    boots.remember(one, 'rq', agent)
    boots.remember(two, 'rq', agent)
    boots.settle(one, 'rq')
    expect(told().map((m) => m.sessionId)).toEqual([two])
  })

  it('are not settled by an answer that names no request or no session', () => {
    boots.remember(one, 'undefined', agent)
    boots.remember('undefined', 'rq', agent)
    boots.settle(one, undefined)
    boots.settle(undefined, 'rq')
    expect(vi.getTimerCount()).toBe(2)
  })

  it('are answered once', () => {
    boots.remember(one, 'rq-1', agent)
    expect(told()).toHaveLength(1)
    expect(told()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('outlive the replacing of another agent', () => {
    boots.remember(one, 'rq-1', agent)
    expect(told(socket())).toHaveLength(0)
    expect(told()).toHaveLength(1)
  })

  it('go with their own session only', () => {
    boots.remember(one, 'rq-1', agent)
    boots.remember(two, 'rq-2', agent)
    boots.forgetSessions(new Set([one]))
    expect(told().map((m) => m.sessionId)).toEqual([two])
  })

  it('leave nothing behind when the relay stops', () => {
    boots.remember(one, 'rq-1', agent)
    boots.remember(two, 'rq-2', agent)
    boots.clear()
    expect(vi.getTimerCount()).toBe(0)
    expect(told()).toHaveLength(0)
  })

  it('put back who started the device when one was a boot, and not when it was another request', () => {
    const session = sessions.get(one)!
    noteColdBoot(session, 'rq-1', 'automated', 10)
    boots.remember(one, 'rq-1', agent, 'device:run-reset-error')
    const [reset] = told()
    expect(reset).toMatchObject({ type: 'device:run-reset-error', message: expect.stringContaining('while this request was in flight') })
    expect(session.lastBootPending).toBeDefined()

    boots.remember(one, 'rq-1', agent)
    const [boot] = told()
    expect(boot).toMatchObject({ type: 'device:boot-error', message: expect.stringContaining('while this boot was in flight') })
    expect(session.lastBootPending).toBeUndefined()
    expect(session.lastBoot).toBeUndefined()
  })
})
