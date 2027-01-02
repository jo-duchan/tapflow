import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WebSocket } from 'ws'
import { SessionManager } from '../SessionManager'
import type { Session } from '../SessionManager'
import { SessionSeats } from '../SessionSeats'

// Who is let into a session, what they are told of it, and what each way out leaves behind. The same over real sockets is
// spread over `RelayServer.test.ts`, `sessionOwnershipSeam.test.ts`, `sessionRebind.test.ts` and `sessionWatchers.test.ts`.

type Fake = WebSocket & { send: ReturnType<typeof vi.fn> }
type Joining = Parameters<SessionSeats['start']>[1]
const socket = () => ({ readyState: WebSocket.OPEN as number, send: vi.fn() }) as unknown as Fake
const heard = (ws: Fake) => ws.send.mock.calls.splice(0).map(([m]) => JSON.parse(String(m)) as Record<string, unknown>)
const close = (ws: Fake) => { (ws as unknown as { readyState: number }).readyState = WebSocket.CLOSED }

describe('SessionSeats', () => {
  let sessions: SessionManager
  let session: Session
  let agent: Fake
  let ann: Fake
  let bob: Fake
  let order: string[]
  let alive: boolean
  let load: { cpuOver: boolean; memOver: boolean } | null
  let seats: SessionSeats
  const spy = (name: string) => vi.fn((..._args: unknown[]) => { order.push(name) })
  const deps = {
    lifecycle: { idleShutdown: spy('idleShutdown') },
    captures: { noteJoin: spy('noteJoin') },
    captureRelay: { disarm: spy('disarm'), holderJoined: spy('holderJoined') },
    appLogs: { sync: spy('sync') },
    streams: { requestIdr: spy('idr') },
    networkStates: { request: spy('network') },
    watchers: { tell: spy('tell') },
    shutdownRequesters: { settle: spy('settle') },
    removeSession: spy('removeSession'),
    forgetSessionState: spy('forgetSessionState'),
  }
  const event = spy('event')
  const keys = new Map<WebSocket, { key: string; user: string; minted: boolean }>()

  const start = (ws: WebSocket, more: Partial<Joining> = {}) => seats.start(ws, { type: 'session:start', sessionId: session.id, clientKind: 'dashboard', ...more } as Joining)
  /** Ann holds the session, and nothing of her joining is left to be seen. */
  const annHolds = (more: Partial<Joining> = {}) => {
    start(ann, more)
    heard(ann)
    order.length = 0
    vi.clearAllMocks()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    order = []
    alive = true
    load = null
    ;[agent, ann, bob] = [socket(), socket(), socket()]
    keys.set(ann, { key: 'ann', user: '1', minted: false }).set(bob, { key: 'bob', user: '2', minted: false })
    sessions = new SessionManager()
    const [id] = sessions.create(agent, [{ id: 'devA', name: 'A', platform: 'ios', status: 'booted' }], 'mac', 'ios', undefined, ['network-control'])
    session = sessions.get(id!)!
    seats = new SessionSeats({
      ...deps,
      sessions,
      boots: { event, loadOf: () => load as never },
      liveness: { isAlive: () => alive },
      ownsSession: (ws, s) => s?.browserSocket === ws,
      ownerRecord: (ws) => keys.get(ws)!,
      whoIs: (ws) => ({ label: `${keys.get(ws)!.key}@x`, name: keys.get(ws)!.key }),
      watchUrlField: (sessionId) => ({ watchUrl: `https://x/${sessionId}` }),
    })
  })

  describe('joining', () => {
    it('seats the client, and tells it what the agent can do', () => {
      start(ann)
      expect(heard(ann)).toEqual([{ type: 'session:joined', sessionId: session.id, capabilities: ['network-control'] }])
      expect(session.browserSocket).toBe(ann)
      expect([session.holderKind, session.holderLabel, session.holderName]).toEqual(['dashboard', 'ann@x', 'ann'])
      expect(order).toEqual(['noteJoin', 'holderJoined', 'sync'])
      expect(deps.captures.noteJoin.mock.calls).toEqual([[session.id, expect.anything()]])
    })

    it('tells an AI client where to watch it, and whether there is a stream', () => {
      start(ann, { clientKind: 'mcp' })
      expect(heard(ann)[0]).toEqual({ type: 'session:joined', sessionId: session.id, capabilities: ['network-control'], watchUrl: `https://x/${session.id}`, streaming: false })
      sessions.setReadySent(session.id, true)
      start(ann, { clientKind: 'mcp' })
      expect(heard(ann)[0]).toMatchObject({ streaming: true })
      // The stream went with the agent, whatever the flag still says.
      close(agent)
      start(ann, { clientKind: 'mcp' })
      expect(heard(ann)[0]).toMatchObject({ streaming: false })
    })

    it('owes the next person their own keyboard', () => {
      annHolds()
      expect(session.keyboardResetOwed).toBeUndefined()
      seats.disconnected(ann)
      start(bob)
      expect(session.keyboardResetOwed).toBe(true)
    })

    it('says what the device already said', () => {
      Object.assign(session, { chromeData: { c: 1 }, deviceInfo: { d: 1 }, postures: { p: 1 } })
      sessions.setReadySent(session.id, true)
      start(ann)
      expect(heard(ann).slice(1)).toEqual([
        { type: 'session:chrome', sessionId: session.id, payload: { c: 1 } },
        { type: 'session:deviceInfo', sessionId: session.id, payload: { d: 1 } },
        { type: 'device:postures', sessionId: session.id, payload: { p: 1 } },
        { type: 'device:ready', payload: { deviceId: 'devA' } },
      ])
      expect(deps.streams.requestIdr.mock.calls).toEqual([[session.id]])
      expect(deps.networkStates.request.mock.calls).toEqual([[session.id]])
    })

    it('asks for no picture for a client that takes none, and for no network state of an agent that has none', () => {
      sessions.setReadySent(session.id, true)
      session.agentCapabilities = []
      start(ann, { stream: false })
      expect(heard(ann).map((m) => m['type'])).toEqual(['session:joined', 'device:ready'])
      expect(order).not.toContain('idr')
      expect(order).not.toContain('network')
    })

    it('stops at saying the agent is away, when it is', () => {
      Object.assign(session, { chromeData: { c: 1 } })
      sessions.setReadySent(session.id, true)
      close(agent)
      start(ann)
      expect(heard(ann).map((m) => m['type'])).toEqual(['session:joined', 'session:agent-away'])
      expect(session.browserSocket).toBe(ann)
      expect(order).toEqual(['noteJoin', 'holderJoined', 'sync'])
    })
  })

  describe('a refused join', () => {
    const refused = (ws: Fake, reason: string, message: string, sessionId = session.id) => {
      expect(heard(ws)).toEqual([{ type: 'error', sessionId, reason, message }])
      expect(order).toEqual([])
    }

    it('names a session that is gone', () => {
      start(ann, { sessionId: 'gone' })
      refused(ann, 'session-not-found', 'Session not found', 'gone')
    })

    it('keeps a watcher out of what it watches', () => {
      vi.spyOn(sessions, 'isWatching').mockImplementation((ws) => ws === bob)
      start(bob)
      refused(bob, 'session-busy', 'This connection is watching the session. Stop watching to join it.')
      expect(session.browserSocket).toBeNull()
    })

    it('is busy before it is overloaded, and only for someone else whose holder is there', () => {
      annHolds()
      load = { cpuOver: true, memOver: true }
      start(bob)
      refused(bob, 'session-busy', 'Session busy')
      start(ann)
      refused(ann, 'agent-resources-exhausted', 'Agent resources exhausted')
      load = null
      alive = false
      start(bob)
      expect(heard(bob)[0]).toMatchObject({ type: 'session:joined' })
    })

    it('a holder whose socket closed is not there', () => {
      annHolds()
      close(ann)
      start(bob)
      expect(heard(bob)[0]).toMatchObject({ type: 'session:joined' })
    })

    it.each([
      // cpu, memory, the device is up, client: let in?
      [true, false, true, 'dashboard', false],
      [false, true, false, 'dashboard', false],
      [false, true, true, 'dashboard', true],
      [false, true, true, 'mcp', false],
      [false, false, false, 'mcp', true],
    ] as const)('on a Mac over its CPU %s, its memory %s, with the device up %s, a %s: %s', (cpuOver, memOver, up, clientKind, letIn) => {
      load = { cpuOver, memOver }
      sessions.setReadySent(session.id, up)
      start(ann, { clientKind })
      expect(heard(ann)[0]).toMatchObject(letIn ? { type: 'session:joined' } : { type: 'error', reason: 'agent-resources-exhausted' })
    })

    it.each([['held-by-another', 'session-busy', 'Session busy'], ['not-found', 'session-not-found', 'Session not found']])('when the session moved on meanwhile: %s', (failure, reason, message) => {
      vi.spyOn(sessions, 'join').mockReturnValue({ ok: false, failure } as never)
      start(ann)
      refused(ann, reason, message)
    })

    it('is still answered when joining throws', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(sessions, 'join').mockImplementation(() => { throw new Error('bug') })
      start(ann)
      refused(ann, 'session-not-found', 'Session could not be joined')
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })
  })

  it('a session is ended by its holder only, and a shutdown asked for is not called failed', () => {
    annHolds()
    seats.end(bob, { type: 'session:end', sessionId: session.id })
    expect(order).toEqual([])
    seats.end(ann, { type: 'session:end', sessionId: session.id })
    expect(order).toEqual(['settle', 'removeSession'])
    expect(deps.shutdownRequesters.settle.mock.calls).toEqual([[session, null]])
    expect(deps.removeSession.mock.calls).toEqual([[session.id]])
  })

  describe('leaving', () => {
    it('is the holder\'s to do, and ends the watch', () => {
      annHolds()
      const ended = vi.spyOn(sessions, 'endWatches')
      const cleared = vi.spyOn(sessions, 'clearBrowser')
      seats.leave(bob, { type: 'session:leave', sessionId: session.id })
      expect(order).toEqual([])
      expect(session.browserSocket).toBe(ann)
      seats.leave(ann, { type: 'session:leave', sessionId: session.id })
      expect(order).toEqual(['disarm', 'forgetSessionState', 'event'])
      expect(session.browserSocket).toBeNull()
      expect(event.mock.calls).toEqual([[{ kind: 'browser-closed', sessionId: session.id }]])
      expect(ended.mock.calls).toEqual([[session.id, 'session-ended']])
      // The device stays up.
      expect(cleared.mock.calls).toEqual([[session.id, undefined]])
    })

    it('starts a countdown it had stopped again, once', () => {
      annHolds()
      session.idleResumeOnLeave = true
      let asCleared: unknown
      const cleared = vi.spyOn(sessions, 'clearBrowser').mockImplementation(() => { asCleared = session.idleResumeOnLeave })
      seats.leave(ann, { type: 'session:leave', sessionId: session.id })
      expect([asCleared, session.idleResumeOnLeave]).toEqual([true, false])
      cleared.mock.calls[0]![1]!()
      expect(deps.lifecycle.idleShutdown.mock.calls).toEqual([[session.id]])
    })
  })

  it('a socket that closed lets go of every session it held, each with a countdown of its own', () => {
    const [other] = sessions.create(socket(), [{ id: 'devB', name: 'B', platform: 'ios', status: 'booted' }], 'mac2', 'ios', undefined, [])
    annHolds()
    start(ann, { sessionId: other! })
    order.length = 0
    vi.clearAllMocks()
    session.idleResumeOnLeave = true
    const asCleared: boolean[] = []
    const clear = sessions.clearBrowser.bind(sessions)
    const cleared = vi.spyOn(sessions, 'clearBrowser').mockImplementation((id, onIdle) => { asCleared.push(sessions.get(id)!.idleResumeOnLeave); clear(id, onIdle) })
    seats.disconnected(bob)
    expect(order).toEqual([])
    seats.disconnected(ann)
    expect(order).toEqual(['disarm', 'tell', 'event', 'disarm', 'tell', 'event'])
    const ids = [session.id, other!]
    expect(cleared.mock.calls.map(([id]) => id)).toEqual(ids)
    expect(deps.watchers.tell.mock.calls).toEqual(ids.map((sessionId) => [sessionId, { type: 'watch:holder-left', sessionId }]))
    expect(event.mock.calls).toEqual(ids.map((sessionId) => [{ kind: 'browser-closed', sessionId }]))
    for (const [, run] of cleared.mock.calls) run!()
    expect(deps.lifecycle.idleShutdown.mock.calls).toEqual(ids.map((id) => [id]))
    expect([session.browserSocket, sessions.get(other!)!.browserSocket, session.idleResumeOnLeave]).toEqual([null, null, false])
    // Still raised while the countdown's owner is being recorded.
    expect(asCleared).toEqual([true, false])
    for (const id of ids) clearTimeout(sessions.get(id)!.idleTimer!)
  })
})
