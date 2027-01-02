import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import { Watchers } from '../Watchers'
import type { Acked, Unacked } from '../wire'

// What a watcher is told when it begins, and what it is told a finger did. Over real sockets, with the holder beside it,
// the same is driven in `sessionWatchers.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
const socket = () => ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as Fake
const told = (ws: Fake) => ws.send.mock.calls.map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)
const chrome = { screen: 'chrome' }
const info = { model: 'info' }
const postures = { current: 'postures' }

describe('the watchers of a session', () => {
  let now: number
  let sessions: SessionManager
  let session: Session
  let agent: Fake
  let watchers: Watchers
  const streams = { requestIdr: vi.fn(), forgetWatcher: vi.fn(), forgetWatcherSocket: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    now = 1_000_000
    agent = socket()
    sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['touch-cancel'])
    session = sessions.get(id!)!
    Object.assign(session, { owner: 'holder', holderKind: 'mcp' })
    watchers = new Watchers(sessions, streams, () => false, () => now)
  })

  const begin = (ws = socket()) => { watchers.setMayWatch(ws, true); watchers.start(ws, session.id); return ws }
  /** A watcher that has heard nothing yet beyond its start. */
  const watching = () => { const ws = begin(); ws.send.mockClear(); return ws }
  const kinds = (ws: Fake) => told(ws).map((m) => m['type'])

  describe('at the start', () => {
    beforeEach(() => { Object.assign(session, { chromeData: chrome, deviceInfo: info, postures, readySent: true }) })

    it('are told all that is known of a live device, and the agent is asked for a keyframe', () => {
      expect(told(begin())).toEqual([
        { type: 'watch:started', sessionId: session.id, capturing: false },
        { type: 'session:chrome', sessionId: session.id, payload: chrome },
        { type: 'session:deviceInfo', sessionId: session.id, payload: info },
        { type: 'device:postures', sessionId: session.id, payload: postures },
        { type: 'device:ready', payload: { deviceId: 'devA' } },
      ])
      expect(streams.requestIdr.mock.calls).toEqual([[session.id]])
    })

    it('are not told a device is ready before it is', () => {
      session.readySent = false
      expect(kinds(begin())).not.toContain('device:ready')
      expect(streams.requestIdr).not.toHaveBeenCalled()
    })

    it('are told only that the agent is away, while it is', () => {
      Object.assign(agent, { readyState: WebSocket.CLOSED })
      expect(kinds(begin())).toEqual(['watch:started', 'session:agent-away'])
      expect(streams.requestIdr).not.toHaveBeenCalled()
    })

    it('are refused once nobody holds the session, whoever held it last', () => {
      session.owner = null
      expect(told(begin())).toEqual([expect.objectContaining({ type: 'watch:refused', reason: 'not-watchable' })])
    })

    it('are refused when the handshake said nothing of them', () => {
      const ws = socket()
      watchers.start(ws, session.id)
      expect(told(ws)).toEqual([expect.objectContaining({ type: 'watch:refused', reason: 'not-permitted' })])
    })
  })

  it.each([
    ['stops', (ws: WebSocket) => watchers.stop(ws, session.id)],
    ['closes', (ws: WebSocket) => watchers.forgetSocket(ws)],
  ])('hear nothing more once one %s, and the others still do', (_how, leave) => {
    const [gone, stays] = [watching(), watching()]
    leave(gone)
    watchers.tellAction(session.id, { kind: 'install' })
    expect(told(gone)).toEqual([])
    expect(told(stays)).toEqual([{ type: 'watch:action', sessionId: session.id, at: now, action: { kind: 'install' } }])
  })

  it('are passed a frame only over a socket that is open', () => {
    const [closing, open] = [watching(), watching()]
    Object.assign(closing, { readyState: WebSocket.CLOSING })
    watchers.forward(session.id, { type: 'device:booting' })
    expect(closing.send).not.toHaveBeenCalled()
    expect(told(open)).toEqual([{ type: 'device:booting' }])
  })

  describe('told of a gesture', () => {
    const at = (x: number, y: number) => ({ x, y })
    const note = (type: Unacked['type'], payload?: unknown) => watchers.noteGesture(session, { type, sessionId: session.id, payload } as Unacked)
    const end = (type: Acked['type'], payload?: unknown) => watchers.tellInput(session, { type, sessionId: session.id, requestId: 'r', payload } as Acked)
    const actions = (ws: Fake) => told(ws).map((m) => m['action'])

    it('hear of a touch once, where its end names no point and comes twice', () => {
      const ws = watching()
      note('input:touch:start', at(0.5, 0.5))
      now += 300
      end('input:touch:end')
      end('input:touch:end')
      expect(actions(ws)).toEqual([{ kind: 'tap', x: 0.5, y: 0.5, holdMs: 300 }])
    })

    it('hear of the touch after a cancelled one, whether or not the cancelled one ended', () => {
      const ws = watching()
      const cancelled = () => { note('input:touch:start', at(0.1, 0.1)); note('input:touch:cancel') }
      cancelled()
      note('input:touch:start', at(0.5, 0.5))
      end('input:touch:end')
      cancelled()
      end('input:touch:end')
      end('input:touch:end', at(0.9, 0.9))
      expect(actions(ws)).toEqual([expect.objectContaining({ kind: 'tap', x: 0.5 }), expect.objectContaining({ kind: 'tap', x: 0.9 })])
    })

    it('hear of a pinch\'s fingers once', () => {
      const ws = watching()
      note('input:pinch:start', { f0: at(0.4, 0.4), f1: at(0.6, 0.6) })
      end('input:pinch:end')
      end('input:pinch:end')
      const [first, second] = actions(ws)
      expect(first).toMatchObject({ kind: 'pinch', durationMs: 0 })
      expect(second).toEqual({ kind: 'pinch' })
    })
  })
})
