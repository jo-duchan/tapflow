import type http from 'http'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { WebSocket } from 'ws'
import { SocketCredentials } from '../SocketCredentials'
import { WS_ACCESS_CHANGED_REASON, WS_ORIGIN_REASON, WS_REJECT_REASON, WS_SCOPE_REASON, WS_TOKEN_GONE_REASON } from '../lib/connectionAuth'
import type { PatAuth, SessionAuth } from '../middleware/auth'

// What is kept of a credential and when it is asked about again, with the database's answers given by hand. The same
// judgement against a real database, on real sockets, is `authRevalidation.test.ts`.

const auth = vi.hoisted(() => ({ getAuth: vi.fn(), verifyPat: vi.fn(), findPat: vi.fn(), findUser: vi.fn(), touchPat: vi.fn() }))
vi.mock('../middleware/auth', () => auth)
const logger = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }))
vi.mock('@tapflowio/agent-core', async (original) => ({ ...await original<object>(), createLogger: () => logger }))

const pat = (scopes: string[], over: Partial<PatAuth> = {}): PatAuth =>
  ({ patId: 7, userId: 3, scopes, ownerEmail: 'owner@example.com', ownerRole: 'Admin', ...over })
const COOKIE: SessionAuth = { userId: 5, email: 'member@example.com', role: 'QA', pwv: 'v1', exp: 2_000 }

describe('SocketCredentials', () => {
  let at: number
  let lines: string[]
  let role: 'agent' | 'browser' | 'stream' | undefined
  let credentials: SocketCredentials
  const setMayWatch = vi.fn()
  const end = vi.fn()

  const socket = () =>
    ({ readyState: WebSocket.OPEN, close: vi.fn(), pause: vi.fn(), terminate: vi.fn() }) as unknown as WebSocket
  const request = (headers: http.IncomingHttpHeaders = {}) =>
    ({ headers: { host: 'relay.test', ...headers }, socket: { end } }) as unknown as http.IncomingMessage
  const admit = (ws: WebSocket, { isLocal = false, headers }: { isLocal?: boolean; headers?: http.IncomingHttpHeaders } = {}) =>
    credentials.admit(ws, request(headers), '9.9.9.9', isLocal)
  const withPat = (answer: PatAuth | null) => { auth.verifyPat.mockReturnValue(answer); auth.findPat.mockReturnValue(answer) }

  beforeEach(() => {
    vi.useFakeTimers()
    at = 1_000_000
    lines = []
    role = undefined
    for (const each of [...Object.values(auth), ...Object.values(logger), setMayWatch, end]) each.mockReset()
    auth.getAuth.mockReturnValue(null)
    withPat(null)
    credentials = new SocketCredentials(new Set(), { setMayWatch }, { add: (line) => { lines.push(line) } }, () => role, () => at)
  })
  afterEach(() => { vi.useRealTimers() })

  describe('admit', () => {
    it('refuses a page from another site before it reads a credential, and says so once', () => {
      const ws = socket()
      expect(admit(ws, { headers: { origin: 'https://elsewhere.test' } })).toBeNull()
      expect(ws.close).toHaveBeenCalledWith(1008, WS_ORIGIN_REASON)
      expect(auth.getAuth).not.toHaveBeenCalled()
      expect(lines).toEqual([`WS connection rejected from 9.9.9.9 — ${WS_ORIGIN_REASON}`])
    })

    it('closes a refused socket, stops reading it, and ends it a second later if the peer does not', () => {
      const ws = socket()
      expect(admit(ws)).toBeNull()
      expect(ws.close).toHaveBeenCalledWith(1008, WS_REJECT_REASON)
      expect(ws.pause).toHaveBeenCalled()
      expect(end).toHaveBeenCalled()
      vi.advanceTimersByTime(999)
      expect(ws.terminate).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(ws.terminate).toHaveBeenCalled()
    })

    it('counts the refusals of a token by the token, and leaves its last use as it was', () => {
      withPat(pat(['builds:write']))
      admit(socket())
      withPat(pat(['builds:write'], { patId: 8 }))
      admit(socket())
      expect(lines).toEqual([1, 2].map(() => `WS connection rejected from 9.9.9.9 — ${WS_SCOPE_REASON}`))
      expect(auth.touchPat).not.toHaveBeenCalled()
    })

    it.each([
      ['a signed-in person', () => { auth.getAuth.mockReturnValue(COOKIE) }, false, { userId: 5, role: 'browser' }],
      ['a local tool', () => {}, true, { userId: undefined, role: 'first-message' }],
    ])('does not look for a token of %s', (_who, given, isLocal, admitted) => {
      given()
      withPat(pat(['view']))
      expect(admit(socket(), { isLocal })).toEqual(admitted)
      expect(auth.verifyPat).not.toHaveBeenCalled()
    })

    it.each([
      ['a sign-in', () => { auth.getAuth.mockReturnValue(COOKIE) }, false, true],
      ['a token that can view', () => { withPat(pat(['view'])) }, false, true],
      ['a token that cannot', () => { withPat(pat(['agent'])) }, false, false],
      ['a local tool', () => {}, true, false],
    ])('lets %s watch or not', (_who, given, isLocal, mayWatch) => {
      given()
      const ws = socket()
      admit(ws, { isLocal })
      expect(setMayWatch.mock.calls).toEqual([[ws, mayWatch]])
    })

    it.each([
      ['an agent token', pat(['agent']), { mayBrowse: false, mayRegisterAgent: true }],
      ['a view,agent token', pat(['view', 'agent']), { mayBrowse: true, mayRegisterAgent: true }],
      ['a view,agent token of someone no longer an Admin', pat(['view', 'agent'], { ownerRole: 'QA' }), { mayBrowse: true, mayRegisterAgent: false }],
      ['a view token', pat(['view']), undefined],
    ])('keeps what the first frame of %s may make of it', (_what, token, grants) => {
      withPat(token)
      const ws = socket()
      expect(admit(ws)?.userId).toBe(3)
      expect(credentials.grantsOf(ws)).toEqual(grants)
      expect(auth.touchPat).toHaveBeenCalledWith(7)
    })

    it('closes only this socket when the database cannot be read, and not as a refusal', () => {
      auth.getAuth.mockImplementation(() => { throw new Error('busy') })
      const ws = socket()
      expect(admit(ws)).toBeNull()
      expect(ws.close).toHaveBeenCalledWith(1011, 'Internal error')
      expect(lines).toEqual([])
    })
  })

  describe('revalidate', () => {
    const open = (token: PatAuth) => { withPat(token); const ws = socket(); admit(ws); return ws }

    it('closes a socket whose token is gone, once, and drops it from then on', () => {
      const ws = open(pat(['view']))
      withPat(null)
      credentials.revalidate([ws])
      credentials.revalidate([ws])
      expect((ws.close as ReturnType<typeof vi.fn>).mock.calls).toEqual([[1008, WS_TOKEN_GONE_REASON]])
      expect(credentials.isRevoked(ws)).toBe(true)
      expect(lines).toEqual([`WS connection closed — ${WS_TOKEN_GONE_REASON}`])
    })

    it('leaves a socket that is already closing alone', () => {
      const ws = open(pat(['view']))
      withPat(null)
      ;(ws as unknown as { readyState: number }).readyState = WebSocket.CLOSING
      credentials.revalidate([ws])
      expect(credentials.isRevoked(ws)).toBe(false)
    })

    it('closes a sign-in at the second it expires', () => {
      auth.getAuth.mockReturnValue(COOKIE)
      auth.findUser.mockReturnValue({ email: COOKIE.email, role: 'QA', pwv: 'v1' })
      const ws = socket()
      admit(ws)
      at = 1_999_999
      credentials.revalidate([ws])
      expect(ws.close).not.toHaveBeenCalled()
      at = 2_000_000
      credentials.revalidate([ws])
      expect(ws.close).toHaveBeenCalledWith(1008, WS_REJECT_REASON)
    })

    it.each([
      ['demoted', pat(['view', 'agent'], { ownerRole: 'QA' }), { mayBrowse: true, mayRegisterAgent: false }],
      ['narrowed to agent', pat(['agent']), { mayBrowse: false, mayRegisterAgent: true }],
      ['narrowed to view', pat(['view']), { mayBrowse: true, mayRegisterAgent: false }],
    ])('gives a socket that has not introduced itself what its token gives now: %s', (_what, now, grants) => {
      const ws = open(pat(['view', 'agent']))
      withPat(now)
      credentials.revalidate([ws])
      expect(credentials.grantsOf(ws)).toEqual(grants)
    })

    it('does not change what a socket with a role was given', () => {
      const ws = open(pat(['view', 'agent']))
      role = 'browser'
      withPat(pat(['view']))
      credentials.revalidate([ws])
      expect(credentials.grantsOf(ws)).toEqual({ mayBrowse: true, mayRegisterAgent: true })
    })

    it('reads on past a fault, closes only what the write reduced, and logs the fault once', () => {
      const other = open(pat(['view'], { patId: 8 }))
      const revoked = open(pat(['view']))
      const sibling = open(pat(['view'], { patId: 9 }))
      const fault = new Error('busy')
      auth.findPat.mockImplementation(() => { throw fault })
      credentials.revalidate([other, revoked, sibling], { userId: 3, scope: 'token', patId: 7 })
      expect(revoked.close).toHaveBeenCalledWith(1008, WS_ACCESS_CHANGED_REASON)
      expect(other.close).not.toHaveBeenCalled()
      expect(sibling.close).not.toHaveBeenCalled()
      expect(logger.error.mock.calls).toEqual([['socket re-validation failed:', fault]])
    })
  })
})
