import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type net from 'net'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt, hashPat } from '../middleware/auth'
import { waitForOpen, waitForType } from '@tapflowio/test-utils'
import type { AgentRegistered, UiFieldRequest } from '@tapflowio/protocol'

// #1486: a flow's `assertField` reads the focused field. Its value can be what the screen does not show (a hidden field
// behind a PIN's boxes), so only the session's holder may read it, and a secure field's value never leaves the relay.

const VIEW_PAT = 'tflw_pat_field_view'

type CaptureReads = { readField(id: string): Promise<unknown> | null; readKeyboard(id: string): Promise<unknown> | null }

describe('GET /api/v1/sessions/:sessionId/field', () => {
  let server: RelayServer
  let relayPort: number
  let tunnelPort: number
  let tmpDir: string
  let seq = 0
  const open: WebSocket[] = []

  const cookieFor = (userId: number) => `tapflow_token=${signJwt({ userId, email: `u${userId}@test.local`, role: 'Admin' })}`
  const read = (port: number, sessionId: string, headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/api/v1/sessions/${sessionId}/field`, { headers })
    .then(async (r) => ({ status: r.status, body: await r.json() as Record<string, unknown> }))
  const get = (sessionId: string, userId: number | null) => read(relayPort, sessionId, userId === null ? {} : { cookie: cookieFor(userId) })

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-field-read-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (1, 'u1@test.local', 'Admin', 'x')").run()
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (2, 'u2@test.local', 'Admin', 'x')").run()
    getDb().prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (1, ?, ?, ?)').run('cli', hashPat(VIEW_PAT), 'view')
  })
  afterAll(() => { closeDb(); fs.rmSync(tmpDir, { recursive: true, force: true }) })
  beforeEach(async () => {
    seq++
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', tunnelPort: 0 })
    await server.start()
    relayPort = (server.address() as net.AddressInfo).port
    tunnelPort = (server.tunnelAddress() as net.AddressInfo).port
  })
  afterEach(async () => {
    for (const ws of open.splice(0)) ws.terminate()
    await server.stop()
  })

  async function agentWith(capabilities: string[], status: 'booted' | 'shutdown' = 'booted') {
    const agent = new WebSocket(`ws://127.0.0.1:${relayPort}`)
    open.push(agent)
    await waitForOpen(agent)
    agent.send(JSON.stringify({
      type: 'agent:register', platform: 'ios', agentName: `field-${seq}`, capabilities,
      devices: [{ id: 'dev-1', name: 'iPhone', platform: 'ios', status }],
    }))
    const sessionId = (await waitForType<AgentRegistered>(agent, 'agent:registered')).registeredSessions[0]!.sessionId
    return { agent, sessionId }
  }

  /** A client signed in as `userId` holding the session, through the tunnel port so the cookie names it. */
  async function hold(sessionId: string, userId: number, clientKind: 'flow-runner' | 'dashboard' = 'flow-runner') {
    const ws = new WebSocket(`ws://127.0.0.1:${tunnelPort}/?client=c${userId}-${seq}`, { headers: { cookie: cookieFor(userId) } })
    open.push(ws)
    await waitForOpen(ws)
    ws.send(JSON.stringify({ type: 'session:start', sessionId, clientKind }))
    await waitForType(ws, 'session:joined')
    return ws
  }

  /** What Flow Capture calls, which has no route of its own. */
  const reads = () => (server as unknown as { fieldReads: CaptureReads }).fieldReads

  /** The agent answers the next field read with `answer`. */
  function answers(agent: WebSocket, sessionId: string, answer: Record<string, unknown>) {
    agent.once('message', (raw) => {
      const m = JSON.parse(String(raw)) as UiFieldRequest
      if (m.type !== 'ui:field:request') return
      agent.send(JSON.stringify({ type: 'ui:field:response', sessionId, requestId: m.requestId, ...answer }))
    })
  }

  it('answers the holder with the field, and only the four fields a check needs', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 1)
    answers(agent, sessionId, {
      field: { identifier: 'search', placeholder: 'Search', frame: { x: 1, y: 2, width: 3, height: 4 }, value: 'qwerty', secure: false },
      keyboard: { shown: true }, language: 'en_US',
    })
    expect(await get(sessionId, 1)).toEqual({
      status: 200, body: { field: { identifier: 'search', placeholder: 'Search', secure: false, value: 'qwerty' } },
    })
  })

  it('never answers a secure field\'s value, whatever the agent sent', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 1)
    answers(agent, sessionId, { field: { identifier: 'pw', placeholder: '', frame: { x: 0, y: 0, width: 1, height: 1 }, value: 'hunter2', secure: true } })
    expect((await get(sessionId, 1)).body).toEqual({ field: { identifier: 'pw', placeholder: '', secure: true } })
  })

  it('passes on why there is no field', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 1)
    answers(agent, sessionId, { field: null, reason: 'no-focus' })
    expect((await get(sessionId, 1)).body).toEqual({ field: null, reason: 'no-focus' })
  })

  it('says an agent that cannot read a field cannot, and asks it nothing', async () => {
    const { agent, sessionId } = await agentWith([])
    await hold(sessionId, 1)
    let asked = false
    agent.on('message', (d) => { if (String(d).includes('ui:field:request')) asked = true })
    expect(await get(sessionId, 1)).toEqual({ status: 200, body: { field: null, reason: 'unsupported' } })
    expect(asked).toBe(false)
  })

  it('refuses anyone but the holder, signed in or not, and a session nobody holds', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    let asked = false
    agent.on('message', (d) => { if (String(d).includes('ui:field:request')) asked = true })
    expect((await get(sessionId, 1)).status).toBe(403)
    await hold(sessionId, 1)
    expect((await get(sessionId, 2)).status).toBe(403)
    expect((await get(sessionId, null)).status).toBe(401)
    expect((await get('no-such-session', 1)).status).toBe(404)
    expect(asked).toBe(false)
  })

  // A `flow run` or MCP server on the relay's own Mac: the handshake reads no PAT on loopback, so its session is `anon`'s,
  // and only the REST read carries the token. Refusing it would fail every local run's `assertField`.
  it('answers a local tool holding the session on loopback, and not the same token through the tunnel or a page', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    const tool = new WebSocket(`ws://127.0.0.1:${relayPort}/?client=tool-${seq}`)
    open.push(tool)
    await waitForOpen(tool)
    tool.send(JSON.stringify({ type: 'session:start', sessionId, clientKind: 'flow-runner' }))
    await waitForType(tool, 'session:joined')
    answers(agent, sessionId, { field: null, reason: 'no-focus' })
    const bearer = { authorization: `Bearer ${VIEW_PAT}` }
    expect(await read(relayPort, sessionId, bearer)).toEqual({ status: 200, body: { field: null, reason: 'no-focus' } })
    expect((await read(tunnelPort, sessionId, bearer)).status).toBe(403)
    expect((await read(relayPort, sessionId, { ...bearer, origin: 'http://127.0.0.1:3001' })).status).toBe(403)
    // A browser on the Mac sends no Origin on a same-origin GET: its cookie, or its Sec-Fetch headers, tell it apart.
    expect((await read(relayPort, sessionId, { cookie: cookieFor(2) })).status).toBe(403)
    expect((await read(relayPort, sessionId, { ...bearer, 'sec-fetch-site': 'same-origin' })).status).toBe(403)
  })

  it('does not answer a local tool about a session someone signed in holds', async () => {
    const { sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 2)
    expect((await read(relayPort, sessionId, { authorization: `Bearer ${VIEW_PAT}` })).status).toBe(403)
  })

  it('does not take a client behind a trusted proxy for a local tool', async () => {
    await server.stop()
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', trustedProxies: ['127.0.0.1'] })
    await server.start()
    relayPort = (server.address() as net.AddressInfo).port
    const { agent, sessionId } = await agentWith(['field-value'])
    const tool = new WebSocket(`ws://127.0.0.1:${relayPort}/?client=tool-${seq}`)
    open.push(tool)
    await waitForOpen(tool)
    tool.send(JSON.stringify({ type: 'session:start', sessionId, clientKind: 'flow-runner' }))
    await waitForType(tool, 'session:joined')
    answers(agent, sessionId, { field: null, reason: 'no-focus' })
    const bearer = { authorization: `Bearer ${VIEW_PAT}` }
    expect((await read(relayPort, sessionId, { ...bearer, 'x-forwarded-for': '203.0.113.9' })).status).toBe(403)
    expect((await read(relayPort, sessionId, bearer)).status).toBe(200)
  })

  it('is refused when the device is shut down', async () => {
    const { sessionId } = await agentWith(['field-value'], 'shutdown')
    await hold(sessionId, 1)
    expect(await get(sessionId, 1)).toEqual({ status: 409, body: { error: 'Device is not booted' } })
  })

  it('is not asked while the agent is away, nor is the keyboard', async () => {
    const { agent, sessionId } = await agentWith(['field-value', 'keyboard-state'])
    const holder = await hold(sessionId, 1)
    agent.close()
    await waitForType(holder, 'session:agent-away')
    expect(await get(sessionId, 1)).toEqual({ status: 502, body: { error: 'Agent offline' } })
    expect(reads().readKeyboard(sessionId)).toBeNull()
  })

  it('does not ask for the keyboard of an agent that cannot tell', async () => {
    const { sessionId } = await agentWith(['field-value'])
    expect(reads().readKeyboard(sessionId)).toBeNull()
  })

  it('hands a capture the keyboard and its language with the field', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    const answer = { field: null, reason: 'no-focus', keyboard: { shown: false }, language: 'en_US' }
    answers(agent, sessionId, answer)
    expect(await reads().readField(sessionId)).toEqual(answer)
  })

  // CodeRabbit on #1504: iOS reads the field when the app takes the request, so the answer can hold what the next
  // holder typed after the one who asked let the session go.
  it('answers nothing once the client that asked has let the session go while the agent read', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 1)
    const holderSocket = open[open.length - 1]!
    let requestId = ''
    const asked = new Promise<void>((resolve) => agent.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as UiFieldRequest
      if (m.type === 'ui:field:request') { requestId = m.requestId; resolve() }
    }))
    const pending = get(sessionId, 1)
    await asked
    holderSocket.close()
    await new Promise((r) => setTimeout(r, 100))
    agent.send(JSON.stringify({ type: 'ui:field:response', sessionId, requestId, field: { identifier: 'e', placeholder: '', frame: { x: 0, y: 0, width: 1, height: 1 }, value: 'typed by the next holder', secure: false } }))
    expect(await pending).toEqual({ status: 403, body: { error: 'Only the client holding this session can read its focused field' } })
  })

  // The person's own `view` PAT is what their MCP server and CI hold; the capture's reads refuse it for the same reason.
  it('answers a person\'s session to their browser only, not to their own token', async () => {
    const { agent, sessionId } = await agentWith(['field-value'])
    await hold(sessionId, 1, 'dashboard')
    expect((await read(relayPort, sessionId, { authorization: `Bearer ${VIEW_PAT}` })).status).toBe(403)
    answers(agent, sessionId, { field: null, reason: 'no-focus' })
    expect(await get(sessionId, 1)).toEqual({ status: 200, body: { field: null, reason: 'no-focus' } })
  })
})
