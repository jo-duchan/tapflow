import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { hashPat, passwordVersion, signJwt } from '../middleware/auth'
import { hashToken } from '../lib/tokenHash'
import { makePasswordHash } from '../lib/adminAccount'
import { getJwtSecret } from '../lib/config'
import { WS_AGENT_OWNER_REASON, WS_REJECT_REASON, WS_SCOPE_REASON, WS_TOKEN_GONE_REASON, WS_ACCESS_CHANGED_REASON } from '../lib/connectionAuth'
import { barrier, waitForMessage, waitForOpen, waitForType } from '@tapflowio/test-utils'
import type { AgentRegistered, DeviceBoot } from '@tapflowio/protocol'

// An open socket keeps only the access its credential still has. Every remote socket here arrives
// through the tunnel listener, which is remote by construction; the heartbeat is 30 s and never fires
// inside a test, so a close observed after a team or token write is the write's own `onAuthChanged`,
// and a close observed after `HeartbeatSweep.run` is the sweep.
//
// The grace window is set to a minute, so a session that ends within the test ended because the relay
// skipped the hold, not because the hold ran out.
//
// Mutations run against this file, each turning it red:
// - `revalidatePrincipal` always null → every "closes" case.
// - `onAuthChanged()` removed from one handler (update member / delete member / revoke token /
//   invitation accept) → that handler's case: nothing closes within the wait.
// - the `jwtExp` / `expires_at` checks dropped → the two sweep cases.
// - `isRevoked` taken out of `AgentSockets.disconnected` → the viewer sees `session:agent-away`, not
//   `session:terminated`, in the demotion case.
// - the try/catch in `SocketCredentials.admit` removed → the database-fault case (the throw
//   is uncaught and fails the run); the one around `/uploads` → the upload fault case.
// - the sweep closing unconditionally → the two negative controls.
// - token expiry compared as text again (`pat.expires_at > datetime('now')`) → the token-expiry sweep case
//   and the start warning (their fixtures are `toISOString()`, as the relay writes them).
// - the other mutations for the cases added later are named beside each case.

interface Res { status: number; body: string; headers: http.IncomingHttpHeaders }

function request(port: number, method: string, urlPath: string, headers: Record<string, string> = {}, body?: Buffer | object, contentType?: string): Promise<Res> {
  const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  const h: Record<string, string | number> = { ...headers }
  if (payload) {
    h['Content-Type'] = contentType ?? 'application/json'
    h['Content-Length'] = payload.length
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: h }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString(), headers: res.headers }))
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function multipart(boundary: string, fields: Record<string, string>): Buffer {
  const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
  return Buffer.from(`${parts.join('')}--${boundary}--\r\n`)
}

/** The close code and reason, or null when the socket is still open after `ms`. */
function closedWithin(ws: WebSocket, ms = 2000): Promise<{ code: number; reason: string } | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { ws.off('close', onClose); resolve(null) }, ms)
    const onClose = (code: number, reason: Buffer) => { clearTimeout(timer); resolve({ code, reason: reason.toString() }) }
    ws.once('close', onClose)
  })
}

/** The close code and reason, whenever it arrives. */
function closeOf(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => ws.once('close', (code: number, reason: Buffer) => resolve({ code, reason: reason.toString() })))
}

/**
 * Still open, proven by a round trip on that socket rather than by waiting: the relay answers
 * `agents:list` on any role, and a close it had already sent would arrive first on the same connection.
 */
function stillOpen(ws: WebSocket): Promise<boolean> {
  // A socket already closed gets no `close` event to race, and a send on it is dropped silently, so
  // without this the answer would be the test timeout instead of `false`.
  if (ws.readyState !== WebSocket.OPEN) return Promise.resolve(false)
  return Promise.race([
    barrier(ws).then(() => true),
    new Promise<boolean>((resolve) => ws.once('close', () => resolve(false))),
  ])
}

describe('open sockets are re-validated', () => {
  let tmpDir: string
  let server: RelayServer
  let relayPort: number
  let tunnelPort: number
  const sockets: WebSocket[] = []

  const openDb = () => initDb(path.join(tmpDir, 'test.db'))

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-auth-revalidation-'))
    openDb()
  })
  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true })
  })

  beforeEach(async () => {
    const db = getDb()
    db.prepare('DELETE FROM invitations').run()
    db.prepare('DELETE FROM personal_access_tokens').run()
    db.prepare('DELETE FROM users').run()
    for (const [id, role] of [[1, 'Admin'], [2, 'Admin'], [3, 'Admin'], [4, 'Developer']] as const) {
      db.prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (?, ?, 'U', ?, 'x')").run(id, `u${id}@test.local`, role)
    }
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', tunnelPort: 0, agentGraceMs: 60_000 })
    await server.start()
    relayPort = (server.address() as net.AddressInfo).port
    tunnelPort = (server.tunnelAddress() as net.AddressInfo).port
  })
  afterEach(async () => {
    vi.useRealTimers()
    for (const ws of sockets.splice(0)) ws.terminate()
    await server.stop()
  })

  const cookieFor = (userId: number) => `tapflow_token=${signJwt({ userId, email: `u${userId}@test.local`, role: 'Admin' })}`
  // A getter: signing reads the user's password, and the users are seeded per test.
  const adminCookie = { get Cookie() { return cookieFor(1) } }
  const seedToken = (userId: number, scope: string) => {
    const raw = `tflw_pat_${crypto.randomBytes(16).toString('hex')}`
    const r = getDb().prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (?, ?, ?, ?)').run(userId, 't', hashPat(raw), scope)
    return { raw, id: Number(r.lastInsertRowid) }
  }
  const remote = async (headers: Record<string, string>) => {
    const ws = new WebSocket(`ws://127.0.0.1:${tunnelPort}`, { headers })
    sockets.push(ws)
    await waitForOpen(ws)
    return ws
  }
  /** Moves the clock past `exp` (seconds). Waiting it out needed a token of a second or less, which a busy machine could
   *  see expire before the socket had connected. Short of what the sweep takes for a dead socket (45 s). */
  const passExpiry = (exp: number) => { vi.useFakeTimers({ toFake: ['Date'], now: exp * 1000 }) }
  const runHeartbeat = () => (server as unknown as { heartbeat: { run: () => void } }).heartbeat.run()

  /** A remote agent on `ownerId`'s agent token, and a local viewer holding its session. */
  async function remoteAgentWithViewer(ownerId: number, scope = 'agent') {
    const token = seedToken(ownerId, scope)
    const agent = await remote({ authorization: `Bearer ${token.raw}` })
    agent.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: `revalidate-${ownerId}`, devices: [{ id: 'devA', name: 'iPhone A', platform: 'ios', status: 'shutdown' }] }))
    const registered = await waitForMessage<AgentRegistered>(agent)
    expect(registered.type).toBe('agent:registered')
    const sessionId = registered.registeredSessions[0]!.sessionId
    const viewer = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    sockets.push(viewer)
    await waitForOpen(viewer)
    viewer.send(JSON.stringify({ type: 'session:start', sessionId }))
    await waitForType(viewer, 'session:joined')
    return { token, agent, viewer, sessionId }
  }

  it('demoting the owner closes the agent at once, ends its sessions with no grace hold, and refuses the reconnect', async () => {
    const { token, agent, viewer } = await remoteAgentWithViewer(2)
    const closed = closedWithin(agent)
    const r = await request(relayPort, 'PATCH', '/api/v1/team/members/2', adminCookie, { role: 'Developer' })
    expect(r.status).toBe(200)
    expect(await closed).toEqual({ code: 1008, reason: WS_AGENT_OWNER_REASON })
    expect((await waitForType<{ type: string; reason: string }>(viewer, 'session:terminated')).reason).toBe('agent-disconnected')

    const again = new WebSocket(`ws://127.0.0.1:${tunnelPort}`, { headers: { authorization: `Bearer ${token.raw}` } })
    sockets.push(again)
    expect(await closedWithin(again)).toEqual({ code: 1008, reason: WS_AGENT_OWNER_REASON })
  })

  it('removing the member closes their agent (token cascaded) and their cookie socket', async () => {
    const { agent } = await remoteAgentWithViewer(2)
    const browser = await remote({ cookie: cookieFor(2) })
    const agentClosed = closedWithin(agent)
    const browserClosed = closedWithin(browser)
    expect((await request(relayPort, 'DELETE', '/api/v1/team/members/2', adminCookie)).status).toBe(204)
    expect(await agentClosed).toEqual({ code: 1008, reason: WS_TOKEN_GONE_REASON })
    expect(await browserClosed).toEqual({ code: 1008, reason: WS_REJECT_REASON })
  })

  it('revoking the token closes the socket opened with it', async () => {
    const { token, agent } = await remoteAgentWithViewer(2)
    const closed = closedWithin(agent)
    expect((await request(relayPort, 'DELETE', `/api/v1/tokens/${token.id}`, { Cookie: cookieFor(2) })).status).toBe(204)
    expect(await closed).toEqual({ code: 1008, reason: WS_TOKEN_GONE_REASON })
  })

  // Mutation: `onAuthChanged()` removed from `handleDoReset` → the socket stays open until a heartbeat;
  // the `pwv` comparison removed from `revalidatePrincipal` → it stays open for good.
  it('a password reset closes the member\'s cookie socket at once and refuses the old cookie', async () => {
    const oldCookie = cookieFor(4)
    const browser = await remote({ cookie: oldCookie })
    const sent = await request(relayPort, 'POST', '/api/v1/team/members/4/send-reset', adminCookie)
    expect(sent.status).toBe(200)
    const { token } = JSON.parse(sent.body) as { token: string }
    const closed = closedWithin(browser)
    expect((await request(relayPort, 'POST', '/api/v1/auth/reset-password', {}, { token, password: 'new-password-1' })).status).toBe(200)
    expect(await closed).toEqual({ code: 1008, reason: WS_REJECT_REASON })
    expect((await request(relayPort, 'GET', '/api/v1/auth/me', { Cookie: oldCookie })).status).toBe(401)
    const again = new WebSocket(`ws://127.0.0.1:${tunnelPort}`, { headers: { cookie: oldCookie } })
    sockets.push(again)
    expect((await closedWithin(again))?.code).toBe(1008)
  })

  // Mutation: the token DELETE removed from `handleDoReset` → the agent stays connected.
  it('a password reset disconnects the member\'s token-authenticated agent at once', async () => {
    const { agent } = await remoteAgentWithViewer(2)
    const sent = await request(relayPort, 'POST', '/api/v1/team/members/2/send-reset', adminCookie)
    const { token } = JSON.parse(sent.body) as { token: string }
    const closed = closedWithin(agent)
    expect((await request(relayPort, 'POST', '/api/v1/auth/reset-password', {}, { token, password: 'new-password-1' })).status).toBe(200)
    expect(await closed).toEqual({ code: 1008, reason: WS_TOKEN_GONE_REASON })
  })

  // Mutation: `onAuthChanged()` removed from `handleChangePassword` → the other socket stays open.
  it('a self-service password change closes the member\'s other cookie sockets at once', async () => {
    getDb().prepare('UPDATE users SET password_hash = ? WHERE id = 4').run(makePasswordHash('old-password'))
    const other = await remote({ cookie: cookieFor(4) })
    const closed = closedWithin(other)
    const r = await request(relayPort, 'POST', '/api/v1/auth/change-password', { Cookie: cookieFor(4) }, { currentPassword: 'old-password', newPassword: 'new-password-1' })
    expect(r.status).toBe(200)
    expect(await closed).toEqual({ code: 1008, reason: WS_REJECT_REASON })
  })

  it('an invitation for an existing Admin\'s email is refused and leaves their account and agent alone', async () => {
    const { agent } = await remoteAgentWithViewer(2, 'view,agent')
    const before = getDb().prepare('SELECT role, password_hash, display_name FROM users WHERE id = 2').get()
    const invite = crypto.randomBytes(16).toString('hex')
    // Differently capitalized, as a second invitation made before the address was a member could be.
    getDb().prepare("INSERT INTO invitations (token, email, role, expires_at) VALUES (?, 'U2@Test.local', 'QA', datetime('now', '+1 day'))").run(hashToken(invite))
    const boundary = 'revalidate-boundary'
    const r = await request(relayPort, 'POST', '/api/v1/invitations/accept', {}, multipart(boundary, { token: invite, password: 'password123' }), `multipart/form-data; boundary=${boundary}`)
    expect(r.status).toBe(409)
    expect(r.headers['set-cookie']).toBeUndefined()
    expect(getDb().prepare('SELECT role, password_hash, display_name FROM users WHERE id = 2').get()).toEqual(before)
    expect(getDb().prepare('SELECT used_at FROM invitations WHERE token = ?').get(hashToken(invite))).toEqual({ used_at: null })
    expect(await stillOpen(agent)).toBe(true)
  })

  it('the heartbeat closes a socket whose token expired since it connected', async () => {
    const token = seedToken(4, 'view')
    const browser = await remote({ authorization: `Bearer ${token.raw}` })
    // Written the way the relay writes it (toISOString), so the text-vs-time comparison is exercised.
    getDb().prepare('UPDATE personal_access_tokens SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), token.id)
    expect(await stillOpen(browser)).toBe(true)
    const closed = closedWithin(browser)
    runHeartbeat()
    expect(await closed).toEqual({ code: 1008, reason: WS_TOKEN_GONE_REASON })
  })

  it('the heartbeat closes a cookie socket whose session expired since it connected', async () => {
    const exp = Math.floor(Date.now() / 1000) + 10
    const shortLived = jwt.sign({ userId: 4, email: 'u4@test.local', role: 'Developer', exp, pwv: passwordVersion('x') }, getJwtSecret())
    const browser = await remote({ cookie: `tapflow_token=${shortLived}` })
    passExpiry(exp)
    expect(await stillOpen(browser)).toBe(true)
    const closed = closedWithin(browser)
    runHeartbeat()
    expect(await closed).toEqual({ code: 1008, reason: WS_REJECT_REASON })
  })

  it('the heartbeat closes a loopback cookie socket whose session expired since it connected', async () => {
    const exp = Math.floor(Date.now() / 1000) + 10
    const shortLived = jwt.sign({ userId: 4, email: 'u4@test.local', role: 'Developer', exp, pwv: passwordVersion('x') }, getJwtSecret())
    const browser = new WebSocket(`ws://127.0.0.1:${relayPort}`, { headers: { cookie: `tapflow_token=${shortLived}`, origin: `http://127.0.0.1:${relayPort}` } })
    sockets.push(browser)
    await waitForOpen(browser)
    passExpiry(exp)
    expect(await stillOpen(browser)).toBe(true)
    const closed = closedWithin(browser)
    runHeartbeat()
    expect(await closed).toEqual({ code: 1008, reason: WS_REJECT_REASON })
  })

  it('demoting a different Admin leaves the agent open', async () => {
    // `view,agent`: the round trip `stillOpen` makes is a browser-direction frame, which an `agent`-only
    // socket may not send.
    const { agent } = await remoteAgentWithViewer(2, 'view,agent')
    expect((await request(relayPort, 'PATCH', '/api/v1/team/members/3', adminCookie, { role: 'Developer' })).status).toBe(200)
    expect(await stillOpen(agent)).toBe(true)
  })

  it("a member's role change that keeps what their socket rests on leaves it open (Developer → QA)", async () => {
    const token = seedToken(4, 'view,builds:write')
    const browser = await remote({ authorization: `Bearer ${token.raw}` })
    expect((await request(relayPort, 'PATCH', '/api/v1/team/members/4', adminCookie, { role: 'QA' })).status).toBe(200)
    expect(await stillOpen(browser)).toBe(true)
  })

  // The sweep after a write that reduced one member's access, run while the database cannot be read.
  // Mutations: the `affected` branch removed → the member's socket stays open; `continue` back to `return`
  // → the member's socket, opened after another's, is never reached.
  it('a database fault in the sweep after a revocation closes that member\'s sockets, and only theirs', async () => {
    const bystander = await remote({ cookie: cookieFor(1) })
    const member = await remote({ cookie: cookieFor(4) })
    const memberClosed = closedWithin(member)
    const bystanderClosed = closedWithin(bystander, 500)
    getDb().close()
    try {
      (server as unknown as { onAuthChanged: (a?: { userId: number }) => void }).onAuthChanged({ userId: 4 })
      expect(await memberClosed).toEqual({ code: 1008, reason: WS_ACCESS_CHANGED_REASON })
      expect(await bystanderClosed).toBeNull()
    } finally {
      openDb()
    }
  })

  // The fail-closed branch matches on `userId` by identity, so a handler that passed the route's string id
  // (or the caller instead of the target) would never trigger it. Mutation: `Number(params.id)` → `params.id`.
  it('every write that reduces access names the member it reduced', async () => {
    const named: unknown[] = []
    const relay = server as unknown as { onAuthChanged: (a?: { userId: number }) => void }
    const original = relay.onAuthChanged
    relay.onAuthChanged = (a) => { named.push(a); original(a) }
    try {
      getDb().prepare('UPDATE users SET password_hash = ? WHERE id = 3').run(makePasswordHash('old-password'))
      const pat = seedToken(2, 'view')
      expect((await request(relayPort, 'PATCH', '/api/v1/team/members/4', adminCookie, { role: 'QA' })).status).toBe(200)
      expect((await request(relayPort, 'DELETE', `/api/v1/tokens/${pat.id}`, { Cookie: cookieFor(2) })).status).toBe(204)
      expect((await request(relayPort, 'POST', '/api/v1/auth/change-password', { Cookie: cookieFor(3) }, { currentPassword: 'old-password', newPassword: 'new-password-1' })).status).toBe(200)
      const { token } = JSON.parse((await request(relayPort, 'POST', '/api/v1/team/members/4/send-reset', adminCookie)).body) as { token: string }
      expect((await request(relayPort, 'POST', '/api/v1/auth/reset-password', {}, { token, password: 'new-password-2' })).status).toBe(200)
      expect((await request(relayPort, 'DELETE', '/api/v1/team/members/4', adminCookie)).status).toBe(204)
      expect(named).toEqual([
        { userId: 4 },
        { userId: 2, scope: 'token', patId: pat.id },
        { userId: 3, scope: 'sessions' },
        { userId: 4 },
        { userId: 4 },
      ])
    } finally {
      relay.onAuthChanged = original
    }
  })

  // Mutation: `isAffectedBy` ignoring the scope → the owner's session closes too.
  it('a database fault after revoking one token closes that token\'s socket, not the owner\'s others', async () => {
    const revoked = seedToken(2, 'view')
    const kept = seedToken(2, 'view')
    const onRevoked = await remote({ authorization: `Bearer ${revoked.raw}` })
    const onKept = await remote({ authorization: `Bearer ${kept.raw}` })
    const session = await remote({ cookie: cookieFor(2) })
    // The close is awaited outright, with the test timeout as the backstop: a 2 s window read a
    // late close on a loaded Windows runner as "never closed" (#1277). The other two are proven
    // open by a round trip after it, so nothing here decides by the clock.
    const revokedClosed = closeOf(onRevoked)
    getDb().close()
    try {
      (server as unknown as { onAuthChanged: (a: object) => void }).onAuthChanged({ userId: 2, scope: 'token', patId: revoked.id })
      expect(await revokedClosed).toEqual({ code: 1008, reason: WS_ACCESS_CHANGED_REASON })
      expect(await stillOpen(onKept)).toBe(true)
      expect(await stillOpen(session)).toBe(true)
    } finally {
      openDb()
    }
  })

  it('a database fault in a sweep with no member named closes nothing', async () => {
    const socket = await remote({ cookie: cookieFor(4) })
    const closed = closedWithin(socket, 500)
    getDb().close()
    try {
      (server as unknown as { onAuthChanged: (a?: { userId: number }) => void }).onAuthChanged()
      expect(await closed).toBeNull()
    } finally {
      openDb()
    }
  })

  it('a database fault during the handshake closes that socket with 1011 and the relay keeps serving', async () => {
    const cookie = cookieFor(1)
    getDb().close()
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${tunnelPort}`, { headers: { cookie } })
      sockets.push(ws)
      expect(await closedWithin(ws)).toEqual({ code: 1011, reason: 'Internal error' })
      expect((await request(relayPort, 'GET', '/api/v1/logs')).status).toBe(200)
    } finally {
      openDb()
    }
  })

  it('a database fault while authorizing /uploads answers 500 and the relay keeps serving', async () => {
    const cookie = cookieFor(1)
    getDb().close()
    try {
      expect((await request(relayPort, 'GET', '/uploads/avatars/x.png', { Cookie: cookie })).status).toBe(500)
      expect((await request(relayPort, 'GET', '/api/v1/logs')).status).toBe(200)
    } finally {
      openDb()
    }
  })

  // Agents retry forever on a refusal; one line per token per minute keeps one agent from filling the
  // 500-line buffer, and the line names the actual reason instead of "no credentials" for every refusal.
  // Mutation: the throttle removed → two lines.
  it('logs a refused token once per interval, with the reason', async () => {
    const token = seedToken(4, 'builds:write')
    for (let i = 0; i < 3; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${tunnelPort}`, { headers: { authorization: `Bearer ${token.raw}` } })
      sockets.push(ws)
      expect((await closedWithin(ws))?.code).toBe(1008)
    }
    const logs = JSON.parse((await request(relayPort, 'GET', '/api/v1/logs?lines=500')).body) as string[]
    const refusals = logs.filter((l) => l.includes('WS connection rejected'))
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("lacks the 'view' scope")
  })

  it('warns at start about agent tokens whose owner is no longer an Admin', async () => {
    seedToken(4, 'agent')
    seedToken(1, 'agent')
    // Expired a minute ago, written as the relay writes it: not counted.
    const expired = seedToken(4, 'agent')
    getDb().prepare('UPDATE personal_access_tokens SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), expired.id)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const second = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    try {
      await second.start()
      expect(warn.mock.calls.flat().join(' ')).toMatch(/1 agent token\(s\) belong to a member who is no longer an Admin/)
    } finally {
      warn.mockRestore()
      await second.stop()
    }
  })

  // ── An agent or stream socket without `view` cannot act as a browser after its handshake ─────────
  //
  // Mutation: the role/direction gate for agent and stream sockets removed from `settleRole` → the two
  // "closes" cases (the agent's `session:start` joins; the stream's is dispatched).

  const register = (ws: WebSocket, name: string) =>
    ws.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: name, devices: [{ id: 'devA', name: 'iPhone A', platform: 'ios', status: 'shutdown' }] }))

  it('an agent registered on an agent-only token is closed when it sends a browser frame', async () => {
    const token = seedToken(2, 'agent')
    const agent = await remote({ authorization: `Bearer ${token.raw}` })
    register(agent, 'agent-only-then-browse')
    const { registeredSessions } = await waitForMessage<AgentRegistered>(agent)
    const closed = closedWithin(agent)
    agent.send(JSON.stringify({ type: 'session:start', sessionId: registeredSessions[0]!.sessionId }))
    expect(await closed).toEqual({ code: 1008, reason: WS_SCOPE_REASON })
  })

  it('a stream socket on an agent-only token is closed when it sends a browser frame', async () => {
    const local = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    sockets.push(local)
    await waitForOpen(local)
    register(local, 'stream-host')
    const { registeredSessions } = await waitForMessage<AgentRegistered>(local)
    const sessionId = registeredSessions[0]!.sessionId
    const token = seedToken(2, 'agent')
    const stream = await remote({ authorization: `Bearer ${token.raw}` })
    stream.send(JSON.stringify({ type: 'stream:register', sessionId }))
    await waitForType(stream, 'stream:registered')
    const closed = closedWithin(stream)
    stream.send(JSON.stringify({ type: 'session:start', sessionId }))
    expect(await closed).toEqual({ code: 1008, reason: WS_SCOPE_REASON })
  })

  it('an agent on a view,agent token of an Admin may still browse (control)', async () => {
    const token = seedToken(2, 'view,agent')
    const agent = await remote({ authorization: `Bearer ${token.raw}` })
    register(agent, 'view-agent-browse')
    const { registeredSessions } = await waitForMessage<AgentRegistered>(agent)
    agent.send(JSON.stringify({ type: 'session:start', sessionId: registeredSessions[0]!.sessionId }))
    await waitForType(agent, 'session:joined')
  })

  // A socket that has not sent its first frame is re-judged as a fresh handshake: demoted while
  // waiting, its `view,agent` token may now browse only. Mutation: the grants refresh in
  // `SocketCredentials.revalidate` removed → the register goes through.
  it('a view,agent socket whose owner is demoted before its first frame cannot register', async () => {
    const token = seedToken(2, 'view,agent')
    const pending = await remote({ authorization: `Bearer ${token.raw}` })
    expect((await request(relayPort, 'PATCH', '/api/v1/team/members/2', adminCookie, { role: 'Developer' })).status).toBe(200)
    const closed = closedWithin(pending)
    register(pending, 'demoted-before-first-frame')
    expect(await closed).toEqual({ code: 1008, reason: WS_AGENT_OWNER_REASON })
  })

  // Registered, the same token rests on `agent` and its owner's Admin role: `view` alone does not keep it. Mutation:
  // the sweep told no role → judged as a socket yet to introduce itself, and left open.
  it('an agent registered on a view,agent token is closed when its owner is demoted', async () => {
    const token = seedToken(2, 'view,agent')
    const agent = await remote({ authorization: `Bearer ${token.raw}` })
    register(agent, 'demoted-after-register')
    await waitForMessage<AgentRegistered>(agent)
    const closed = closedWithin(agent)
    expect((await request(relayPort, 'PATCH', '/api/v1/team/members/2', adminCookie, { role: 'Developer' })).status).toBe(200)
    expect(await closed).toEqual({ code: 1008, reason: WS_AGENT_OWNER_REASON })
  })

  // A database fault is not a revocation. Mutation: the sweep's catch closing the socket (or the
  // fault read as "credential gone") → both sockets close.
  it('a database fault during the sweep closes nothing and the relay keeps running', async () => {
    const token = seedToken(4, 'view')
    const viaPat = await remote({ authorization: `Bearer ${token.raw}` })
    const viaCookie = await remote({ cookie: cookieFor(4) })
    getDb().close()
    try {
      runHeartbeat()
      expect(await stillOpen(viaPat)).toBe(true)
      expect(await stillOpen(viaCookie)).toBe(true)
    } finally {
      openDb()
    }
    expect((await request(relayPort, 'GET', '/api/v1/logs')).status).toBe(200)
  })

  interface Internals {
    wss: { clients: Set<WebSocket> }
    credentials: { principals: WeakMap<WebSocket, { via: string; patId?: number }>; closeForAuth: (ws: WebSocket, reason: string) => void }
    sessions: { get: (id: string) => { browserSocket: WebSocket | null } | undefined; getResources: (ws: WebSocket) => unknown }
  }
  const internals = () => server as unknown as Internals
  const serverSideOf = (patId: number) =>
    [...internals().wss.clients].find((ws) => internals().credentials.principals.get(ws)?.patId === patId)!

  // Once the relay has closed a socket for its credential, nothing that socket sends counts — even
  // frames that arrive before the peer's close reply. Driven on the server-side socket directly, so the
  // frame lands after the close for certain. Mutation: the `isRevoked` check at the top of the
  // message handler removed → the session is bound to the closed socket.
  it('frames from a socket closed for its credential are dropped', async () => {
    const local = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    sockets.push(local)
    await waitForOpen(local)
    register(local, 'drop-after-close')
    const { registeredSessions } = await waitForMessage<AgentRegistered>(local)
    const sessionId = registeredSessions[0]!.sessionId
    const token = seedToken(4, 'view')
    await remote({ authorization: `Bearer ${token.raw}` })
    const serverWs = serverSideOf(token.id)
    internals().credentials.closeForAuth(serverWs, 'test')
    serverWs.emit('message', Buffer.from(JSON.stringify({ type: 'session:start', sessionId })), false)
    expect(internals().sessions.get(sessionId)?.browserSocket ?? null).toBeNull()
  })

  // Mutation: the `removeResources` fallback for a revoked agent socket with no sessions removed →
  // its resource entry outlives it.
  it('a revoked agent with no sessions has its resource entry removed', async () => {
    const token = seedToken(2, 'agent')
    const agent = await remote({ authorization: `Bearer ${token.raw}` })
    agent.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: 'no-sessions', devices: [] }))
    await waitForMessage<AgentRegistered>(agent)
    const serverWs = serverSideOf(token.id)
    agent.send(JSON.stringify({ type: 'agent:resources', resources: { cpuPercent: 1, memUsedMB: 1, memTotalMB: 2, slotsAvailable: 1, slotsTotal: 1, reportedAt: Date.now() } }))
    for (let i = 0; i < 50 && internals().sessions.getResources(serverWs) === undefined; i++) await new Promise((r) => setTimeout(r, 10))
    expect(internals().sessions.getResources(serverWs)).toBeDefined()
    const serverClosed = new Promise<void>((resolve) => serverWs.once('close', () => resolve()))
    expect((await request(relayPort, 'DELETE', `/api/v1/tokens/${token.id}`, { Cookie: cookieFor(2) })).status).toBe(204)
    await serverClosed
    expect(internals().sessions.getResources(serverWs)).toBeUndefined()
  })

  // The agent scales the picture down for a viewer outside the network, and only the relay knows who is.
  it.each([['outside', '8.8.8.8', true], ['inside', '192.168.0.7', false]])('tells the agent a viewer %s the network boots', async (_where, address, external) => {
    const local = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    sockets.push(local)
    await waitForOpen(local)
    register(local, 'external-boot')
    const { registeredSessions: [session] } = await waitForMessage<AgentRegistered>(local)
    const token = seedToken(4, 'view')
    const addressed = server as unknown as { remoteAddressOf: () => string }
    addressed.remoteAddressOf = () => address
    const viewer = new WebSocket(`ws://127.0.0.1:${relayPort}`, { headers: { authorization: `Bearer ${token.raw}` } })
    sockets.push(viewer)
    await waitForOpen(viewer)
    delete (addressed as { remoteAddressOf?: unknown }).remoteAddressOf
    viewer.send(JSON.stringify({ type: 'session:start', sessionId: session!.sessionId }))
    viewer.send(JSON.stringify({ type: 'device:boot', sessionId: session!.sessionId, requestId: 'b1', payload: { deviceId: session!.deviceId } }))
    expect((await waitForType<DeviceBoot>(local, 'device:boot')).payload).toMatchObject({ external })
  })

  it('a local socket is never re-validated', async () => {
    const local = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    sockets.push(local)
    await waitForOpen(local)
    getDb().prepare('DELETE FROM users').run()
    runHeartbeat()
    expect(await stillOpen(local)).toBe(true)
  })
})
