import { beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { Ownership } from '../Ownership'
import type { Session } from '../SessionManager'

// Each decision on its own, as a table. That the relay asks the right one for each request is
// `sessionOwnershipSeam.test.ts`.

const socket = (readyState: number = WebSocket.OPEN) => ({ readyState }) as WebSocket

describe('Ownership', () => {
  let sessions: Map<string, Session>
  let own: Ownership
  const connect = (userId: number | undefined, client: string | null) => {
    const ws = socket()
    own.identify(ws, userId, client)
    return ws
  }
  /** A session as `SessionManager` leaves it once `ws` has joined, or unheld. */
  const held = (ws: WebSocket | null, more: Partial<Session> = {}) => {
    const by = ws && own.ownerRecord(ws)
    const session = {
      id: 's', agentSocket: socket(), browserSocket: ws, owner: by?.key ?? null, ownerUser: by?.user ?? null, ownerMinted: by?.minted ?? false, ...more,
    } as unknown as Session
    sessions.set('s', session)
    return session
  }
  beforeEach(() => { sessions = new Map(); own = new Ownership(sessions) })

  it('owns a session through any connection with the same user and client id, and through no other', () => {
    const session = held(connect(7, 'tab-a'))
    expect(own.ownsSession(connect(7, 'tab-a'), session)).toBe(true)
    for (const other of [connect(7, 'tab-b'), connect(8, 'tab-a'), connect(undefined, 'tab-a'), connect(7, null)]) expect(own.ownsSession(other, session)).toBe(false)
  })

  it('owns neither a session nobody holds nor one that is not there', () => {
    const ws = connect(7, 'tab-a')
    expect(own.ownsSession(ws, held(null))).toBe(false)
    expect(own.ownsSession(ws, undefined)).toBe(false)
  })

  it('tells a command that cannot go out why, ownership before whether the agent is there', () => {
    const [mine, other] = [connect(7, 'tab-a'), connect(8, 'tab-a')]
    expect(own.dispatchTarget(mine, 's')).toEqual({ ok: false, message: 'Session not found' })
    const session = held(mine)
    expect(own.dispatchTarget(mine, 's')).toEqual({ ok: true, session })
    const offline = held(mine, { agentSocket: socket(WebSocket.CLOSED) })
    expect(own.dispatchTarget(other, 's')).toEqual({ ok: false, message: 'session held by another client' })
    expect(own.dispatchTarget(mine, 's')).toEqual({ ok: false, message: 'agent offline' })
    expect(own.reachableTargetWithoutOwnership('s')).toEqual({ ok: false, message: 'agent offline' })
    offline.owner = offline.browserSocket = null
    expect(own.dispatchTarget(mine, 's')).toEqual({ ok: false, message: 'session not joined' })
  })

  it('lets anyone shut down what nobody holds, and only the holder what somebody does', () => {
    const [mine, other] = [connect(7, 'tab-a'), connect(7, 'tab-b')]
    expect(own.mayShutDown(other, held(null))).toBe(true)
    const session = held(mine)
    expect([own.mayShutDown(connect(7, 'tab-a'), session), own.mayShutDown(other, session), own.mayShutDown(connect(8, 'tab-a'), session)]).toEqual([true, false, false])
  })

  it('lets a holder that gave no client id shut down from another connection of the same person only', () => {
    const session = held(connect(7, null))
    expect([own.mayShutDown(connect(7, null), session), own.mayShutDown(connect(7, 'tab-a'), session), own.mayShutDown(connect(8, null), session)]).toEqual([true, true, false])
  })

  // Runs are matched by the recorded key. Giving a socket a key by asking would be a write on a read.
  it('reads a recorded key without giving one to a connection that has none', () => {
    const stranger = socket()
    expect(own.recordedKeyOf(connect(7, 'tab-a'))).toBe('7:tab-a')
    expect(own.recordedKeyOf(stranger)).toBeUndefined()
    const given = own.ownerOf(stranger)
    expect(own.recordedKeyOf(stranger)).toBe(given)
  })
})
