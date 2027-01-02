import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { InputRelay } from '../InputRelay'
import { refuseMalformed } from '../refusals'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import type { Acked, Inbound, Unacked } from '../wire'

// Input one frame at a time, with the agent and the holder in whatever state the case needs. Who may send it is driven
// over real sockets in `sessionOwnershipSeam.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
/** What `ws` has been sent since the last time it was asked. */
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)

describe('input', () => {
  let agent: Fake
  let holder: Fake
  let session: Session
  let inputs: InputRelay
  const captures = { recordInput: vi.fn(), recordAck: vi.fn() }
  const watchers = { noteGesture: vi.fn(), tellInput: vi.fn() }
  const captureRelay = { noteSent: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    ;[agent, holder] = [socket(), socket()]
    const sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios')
    session = sessions.get(id!)!
    Object.assign(session, { owner: 'tab', holderKind: 'dashboard', browserSocket: holder })
    inputs = new InputRelay(sessions, captures, watchers, captureRelay, () => true)
  })

  const frame = (type: string, more: object = {}) => ({ type, sessionId: session.id, requestId: 'r1', ...more })

  it('no ack answers is dropped, and not recorded, while the agent is away', () => {
    Object.assign(agent, { readyState: WebSocket.CLOSED })
    inputs.pass(holder, frame('input:touch:move') as unknown as Unacked)
    expect([...heard(agent), ...heard(holder)]).toEqual([])
    expect(captures.recordInput).not.toHaveBeenCalled()
    expect(watchers.noteGesture).not.toHaveBeenCalled()
  })

  it('is marked as a machine\'s only for a lift, and only from an AI client', () => {
    const passed = (type: string) => {
      inputs.passAcked(holder, frame(type) as unknown as Acked)
      return 'machine' in heard(agent)[0]!
    }
    expect(passed('input:touch:end')).toBe(false)
    session.holderKind = 'mcp'
    expect([passed('input:touch:end'), passed('input:key')]).toEqual([true, false])
  })

  describe('answered by the agent', () => {
    const answered = (type: string, more: object = {}) => {
      const raw = frame(type, more)
      inputs.answered(raw as unknown as Inbound<'input:done'>, raw)
      return captures.recordAck.mock.calls.splice(0).map((c: unknown[]) => c[3])
    }

    it.each([
      ['input:done', {}, [true]],
      ['input:type-done', {}, [true]],
      // A done says it landed, whatever else a newer agent puts beside it.
      ['input:done', { reason: 'unconfirmed' }, [true]],
      ['input:error', { reason: 'not-booted' }, [false]],
      ['input:type-error', { reason: 'malformed' }, [false]],
      ['input:error', { reason: 'unconfirmed' }, []],
      ['input:type-error', { reason: 'a-newer-agents' }, []],
    ])('%s %j', (type, more, acks) => {
      expect(answered(type, more)).toEqual(acks)
      expect(heard(holder)).toEqual([frame(type, more)])
    })

    it('reaches the recording, and not a holder whose socket is closing', () => {
      Object.assign(holder, { readyState: WebSocket.CLOSING })
      expect(answered('input:done')).toEqual([true])
      expect(heard(holder)).toEqual([])
    })
  })

  it.each([['input:type', 'input:type-error'], ['input:key', 'input:error']] as const)('%s that is malformed is answered with %s, and the reason', (type, reply) => {
    refuseMalformed(holder, { ok: false, reason: 'bad-payload', type, sessionId: 's', requestId: 'r', issues: [] } as unknown as Parameters<typeof refuseMalformed>[1])
    expect(heard(holder)).toEqual([expect.objectContaining({ type: reply, requestId: 'r', reason: 'malformed' })])
  })
})
