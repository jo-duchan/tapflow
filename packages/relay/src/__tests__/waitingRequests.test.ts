import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import type { NetworkStateRequests } from '../NetworkStateRequests'
import { closeDb, getDb, initDb } from '../db'
import { signJwt } from '../middleware/auth'
import { barrier, waitForOpen, waitForType, waitForTypeOrNull } from '@tapflowio/test-utils'
import type { AgentRegistered } from '@tapflowio/protocol'

// What becomes of a request the relay is keeping for somebody when the agent, the asker, the session or the relay
// itself goes away first. The rules differ from one kind of request to the next, and on purpose: a boot is lost with its
// agent and a shutdown is not, a screenshot fails at once and a focused field waits out its own time. They are pinned
// here side by side so that moving one cannot quietly give it another's rule. What a neighbouring suite already holds
// (a boot at a rebind) is not repeated. The routes' suites shorten their deadlines, so the real ones are held here.

type Answer = { status: number; body: Record<string, unknown> | null }
type Asked = { type: string; requestId: string }

const DEVICE = { id: 'devA', name: 'iPhone A', platform: 'ios', status: 'booted' }
const CAPABILITIES = ['reach', 'field-value', 'keyboard-state', 'network-control']
const TARGET = { role: 'button', label: 'Row', frame: { x: 0, y: 0.5, width: 1, height: 0.1 } }
const adminCookie = () => `tapflow_token=${signJwt({ userId: 1, email: 'u1@test.local', role: 'Admin' })}`

describe('a request still waiting when something goes away', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let stopped = false
  const sockets: WebSocket[] = []

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-waiting-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (1, 'u1@test.local', 'Admin', 'x')").run()
  })
  afterAll(() => { closeDb(); fs.rmSync(tmpDir, { recursive: true, force: true }) })
  beforeEach(async () => {
    stopped = false
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    port = (server.address() as { port: number }).port
  })
  afterEach(async () => {
    vi.useRealTimers()
    for (const ws of sockets.splice(0)) ws.terminate()
    if (!stopped) await server.stop()
  })
  const stop = async () => { stopped = true; await server.stop() }

  /** From here on the relay's own timers stand still. Sockets and HTTP are left alone, so messages still arrive. */
  const holdTime = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) }

  async function open(headers: Record<string, string> = {}) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers })
    sockets.push(ws)
    await waitForOpen(ws)
    return ws
  }

  /** The same agent each time it is called, so a second call is that agent coming back. */
  async function register(agentId = 'mac-1', ...devices: Array<typeof DEVICE>) {
    if (devices.length === 0) devices = [DEVICE]
    const ws = await open()
    ws.send(JSON.stringify({ type: 'agent:register', agentId, agentName: agentId, platform: 'ios', devices, capabilities: CAPABILITIES }))
    const sessionIds = (await waitForType<AgentRegistered>(ws, 'agent:registered')).registeredSessions.map((s) => s.sessionId)
    return { ws, sessionId: sessionIds[0]!, sessionIds }
  }

  async function join(sessionId: string, headers: Record<string, string> = {}) {
    const ws = await open(headers)
    ws.send(JSON.stringify({ type: 'session:start', sessionId }))
    await waitForType(ws, 'session:joined')
    return ws
  }

  /** Whether one of `type` is there once everything the relay sent before now has arrived. */
  async function none(ws: WebSocket, type: string) {
    await barrier(ws)
    const answer = waitForTypeOrNull(ws, type, 0)
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
    return (await answer) === null
  }

  function request(method: string, urlPath: string, body?: unknown): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body)
      const headers = { Cookie: adminCookie(), ...(data === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }) }
      const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers, agent: false }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const json = String(res.headers['content-type']).includes('json')
          resolve({ status: res.statusCode!, body: json ? JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown> : null })
        })
      })
      req.on('error', reject)
      req.end(data)
    })
  }

  /** Lets a request that may already have been answered show it. */
  const settledYet = async (answer: Promise<Answer>, ...via: WebSocket[]) => {
    for (const ws of via) await barrier(ws)
    await new Promise((r) => setImmediate(r))
    return Promise.race([answer.then(() => true), new Promise<boolean>((r) => setImmediate(() => r(false)))])
  }

  describe.each([
    {
      name: 'a screenshot', asks: 'screenshot:request', anyAgentMayAnswer: true, waitsMs: 10_000,
      ask: (id: string) => request('GET', `/api/v1/sessions/${id}/screenshot`),
      reply: { type: 'screenshot:done', format: 'png', data: Buffer.from('png').toString('base64') },
    },
    {
      name: 'a UI tree', asks: 'ui:tree:request', anyAgentMayAnswer: true, waitsMs: 15_000,
      ask: (id: string) => request('GET', `/api/v1/sessions/${id}/ui-tree`),
      reply: { type: 'ui:tree:response', elements: [] },
    },
    {
      name: 'a reach query', asks: 'ui:reach:request', anyAgentMayAnswer: false, waitsMs: 15_300,
      ask: (id: string) => request('POST', `/api/v1/sessions/${id}/reach`, { targets: [TARGET] }),
      reply: { type: 'ui:reach:response', results: [{ state: 'offscreen' }] },
    },
  ])('$name', ({ ask, asks, reply, anyAgentMayAnswer, waitsMs }) => {
    async function asked() {
      const agent = await register()
      const browser = await join(agent.sessionId)
      const answer = ask(agent.sessionId)
      const { requestId } = await waitForType<Asked>(agent.ws, asks)
      return { agent, browser, answer, said: JSON.stringify({ ...reply, sessionId: agent.sessionId, requestId }) }
    }

    it('fails at once when its agent goes', async () => {
      const { agent, answer } = await asked()
      agent.ws.close()
      expect(await answer).toEqual({ status: 502, body: { error: 'Agent disconnected' } })
    })

    it('fails at once when its agent comes back on a new connection', async () => {
      const { agent, answer } = await asked()
      const back = await register()
      expect(back.sessionId).toBe(agent.sessionId)
      expect(await answer).toEqual({ status: 502, body: { error: 'Agent restarted' } })
    })

    // Left open it would hold `stop()` as well, which waits for every request to end.
    it('fails at once when the relay stops', async () => {
      const { answer } = await asked()
      await stop()
      expect(await answer).toEqual({ status: 502, body: { error: 'Agent disconnected' } })
    })

    it('still takes the agent\'s answer after its session ends', async () => {
      const { agent, browser, answer, said } = await asked()
      browser.send(JSON.stringify({ type: 'session:end', sessionId: agent.sessionId }))
      expect(await settledYet(answer, browser, agent.ws)).toBe(false)
      agent.ws.send(said)
      expect((await answer).status).toBe(200)
    })

    it(`${anyAgentMayAnswer ? 'takes' : 'does not take'} an answer from another agent that knows its id`, async () => {
      const { agent, answer, said } = await asked()
      const other = await register('mac-2', { ...DEVICE, id: 'devB' })
      other.ws.send(said)
      expect(await settledYet(answer, other.ws)).toBe(anyAgentMayAnswer)
      if (!anyAgentMayAnswer) agent.ws.send(said)
      expect((await answer).status).toBe(200)
    })

    it('is left alone when another agent goes', async () => {
      const { agent, answer, said } = await asked()
      const other = await register('mac-2', { ...DEVICE, id: 'devB' })
      const otherBrowser = await join(other.sessionId)
      other.ws.close()
      await waitForType(otherBrowser, 'session:agent-away')
      expect(await settledYet(answer, agent.ws)).toBe(false)
      agent.ws.send(said)
      expect((await answer).status).toBe(200)
    })

    it('is given up at its own deadline', async () => {
      holdTime()
      const { agent, answer } = await asked()
      await vi.advanceTimersByTimeAsync(waitsMs - 1)
      expect(await settledYet(answer, agent.ws)).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect((await answer).status).toBe(504)
    })

    it('is refused at once while its agent is away', async () => {
      const agent = await register()
      const browser = await join(agent.sessionId)
      agent.ws.close()
      await waitForType(browser, 'session:agent-away')
      expect(await ask(agent.sessionId)).toEqual({ status: 502, body: { error: 'Agent offline' } })
    })

    it('is refused when its device is shut down', async () => {
      const { sessionId } = await register('mac-1', { ...DEVICE, status: 'shutdown' })
      expect(await ask(sessionId)).toEqual({ status: 409, body: { error: 'Device is not booted' } })
    })
  })

  it.each([
    { path: 'screenshot', asks: 'screenshot:request', fails: 'screenshot:error', says: 'Screenshot failed' },
    { path: 'ui-tree', asks: 'ui:tree:request', fails: 'ui:tree:error', says: 'UI tree query failed' },
  ])('says something when an agent gives no reason for failing a $path', async ({ path: route, asks, fails, says }) => {
    const { ws, sessionId } = await register()
    const answer = request('GET', `/api/v1/sessions/${sessionId}/${route}`)
    const { requestId } = await waitForType<Asked>(ws, asks)
    ws.send(JSON.stringify({ type: fails, sessionId, requestId }))
    expect(await answer).toEqual({ status: 502, body: { error: says } })
  })

  describe('a focused field', () => {
    const FAILED = { status: 200, body: { field: null, reason: 'failed' } }

    async function asked() {
      const agent = await register()
      const browser = await join(agent.sessionId)
      // A local socket holds as nobody signed in; the cookie route needs the holder to be the person asking.
      const session = (server as unknown as { sessions: { get(id: string): { ownerUser: string | null } } }).sessions.get(agent.sessionId)
      session.ownerUser = '1'
      holdTime()
      const answer = request('GET', `/api/v1/sessions/${agent.sessionId}/field`)
      const { requestId } = await waitForType<Asked>(agent.ws, 'ui:field:request')
      return { agent, browser, answer, said: JSON.stringify({ type: 'ui:field:response', sessionId: agent.sessionId, requestId, field: null, reason: 'no-focus' }) }
    }

    it('is given up after five seconds', async () => {
      const { agent, answer } = await asked()
      await vi.advanceTimersByTimeAsync(4_999)
      expect(await settledYet(answer, agent.ws)).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await answer).toEqual(FAILED)
    })

    it('waits out its own time when its agent goes, rather than failing at once', async () => {
      const { agent, browser, answer } = await asked()
      agent.ws.close()
      await waitForType(browser, 'session:agent-away')
      expect(await settledYet(answer, browser)).toBe(false)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await answer).toEqual(FAILED)
    })

    it('does not take the answer from its agent\'s new connection', async () => {
      const { browser, answer, said } = await asked()
      const back = await register()
      await waitForType(browser, 'session:rebound')
      back.ws.send(said)
      expect(await settledYet(answer, back.ws)).toBe(false)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await answer).toEqual(FAILED)
    })

    it('is refused once its session has ended', async () => {
      const { agent, browser, answer, said } = await asked()
      browser.send(JSON.stringify({ type: 'session:end', sessionId: agent.sessionId }))
      expect(await settledYet(answer, browser)).toBe(false)
      agent.ws.send(said)
      expect((await answer).status).toBe(403)
    })
  })

  describe('a keyboard state', () => {
    // Only Flow Capture asks for one, at moments of its own, so the question is put where it puts it.
    async function asked() {
      const agent = await register()
      const browser = await join(agent.sessionId)
      holdTime()
      const answer = vi.fn()
      void (server as unknown as { fieldReads: { readKeyboard(id: string): Promise<unknown> } }).fieldReads.readKeyboard(agent.sessionId).then(answer)
      const { requestId } = await waitForType<Asked>(agent.ws, 'ui:keyboard:request')
      return { agent, browser, answer, said: JSON.stringify({ type: 'ui:keyboard:response', sessionId: agent.sessionId, requestId, keyboard: { shown: false } }) }
    }

    it('is unknown after five seconds', async () => {
      const { answer } = await asked()
      await vi.advanceTimersByTimeAsync(4_999)
      expect(answer).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(answer).toHaveBeenCalledExactlyOnceWith({ shown: null })
    })

    it('waits out its own time when its agent goes', async () => {
      const { agent, browser, answer } = await asked()
      agent.ws.close()
      await waitForType(browser, 'session:agent-away')
      await barrier(browser)
      expect(answer).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(answer).toHaveBeenCalledExactlyOnceWith({ shown: null })
    })

    it('takes the answer of the connection it asked', async () => {
      const { agent, answer, said } = await asked()
      agent.ws.send(said)
      await barrier(agent.ws)
      expect(answer).toHaveBeenCalledExactlyOnceWith({ shown: false })
    })

    it('does not take the answer from its agent\'s new connection', async () => {
      const { browser, answer, said } = await asked()
      const back = await register()
      await waitForType(browser, 'session:rebound')
      back.ws.send(said)
      await barrier(back.ws)
      expect(answer).not.toHaveBeenCalled()
    })
  })

  describe('a shutdown asked for by someone who never joined', () => {
    async function asked() {
      const agent = await register()
      const caller = await open()
      holdTime()
      caller.send(JSON.stringify({ type: 'device:shutdown', sessionId: agent.sessionId, requestId: 'rq-down', payload: { deviceId: DEVICE.id } }))
      await waitForType(agent.ws, 'device:shutdown')
      const done = async () => {
        agent.ws.send(JSON.stringify({ type: 'device:shutdown-done', sessionId: agent.sessionId, requestId: 'rq-down', payload: { deviceId: DEVICE.id } }))
        await barrier(agent.ws)
      }
      return { agent, caller, done }
    }

    it('is answered up to 35 seconds later', async () => {
      const { caller, done } = await asked()
      await vi.advanceTimersByTimeAsync(34_999)
      await done()
      expect(await none(caller, 'device:shutdown-done')).toBe(false)
    })

    it('is answered once, however often the agent says so', async () => {
      const { caller, done } = await asked()
      await done()
      expect(await none(caller, 'device:shutdown-done')).toBe(false)
      await done()
      expect(await none(caller, 'device:shutdown-done')).toBe(true)
    })

    it('has its full time again when it is asked again', async () => {
      const { agent, caller, done } = await asked()
      await vi.advanceTimersByTimeAsync(20_000)
      caller.send(JSON.stringify({ type: 'device:shutdown', sessionId: agent.sessionId, requestId: 'rq-down', payload: { deviceId: DEVICE.id } }))
      await barrier(caller)
      await vi.advanceTimersByTimeAsync(20_000)
      await done()
      expect(await none(caller, 'device:shutdown-done')).toBe(false)
    })

    it('is forgotten when the one who asked has gone', async () => {
      const { agent, caller } = await asked()
      expect(vi.getTimerCount()).toBe(1)
      caller.close()
      await vi.waitFor(async () => { await barrier(agent.ws); expect(vi.getTimerCount()).toBe(0) })
    })

    it('tells the one who asked when its device leaves the Mac, and nobody who asked about another', async () => {
      const agent = await register('mac-1', DEVICE, { ...DEVICE, id: 'devB' })
      const [first, second] = [await open(), await open()]
      const ask = async (ws: WebSocket, sessionId: string, deviceId: string) => {
        ws.send(JSON.stringify({ type: 'device:shutdown', sessionId, requestId: 'rq-down', payload: { deviceId } }))
        await barrier(ws)
      }
      await ask(first, agent.sessionId, DEVICE.id)
      await ask(second, agent.sessionIds[1]!, 'devB')
      agent.ws.send(JSON.stringify({ type: 'agent:devices', devices: [{ ...DEVICE, id: 'devB' }] }))
      await waitForType(agent.ws, 'agent:devices-applied')
      expect(await none(first, 'device:shutdown-error')).toBe(false)
      expect(await none(second, 'device:shutdown-error')).toBe(true)
    })

    it('tells the one who asked when the session goes later, once the holder of a device that left has gone too', async () => {
      const agent = await register()
      const holder = await join(agent.sessionId)
      const caller = await open()
      caller.send(JSON.stringify({ type: 'device:shutdown', sessionId: agent.sessionId, requestId: 'rq-down', payload: { deviceId: DEVICE.id } }))
      await barrier(caller)
      agent.ws.send(JSON.stringify({ type: 'agent:devices', devices: [] }))
      await waitForType(agent.ws, 'agent:devices-applied')
      expect(await none(caller, 'device:shutdown-error')).toBe(true)
      holder.send(JSON.stringify({ type: 'session:leave', sessionId: agent.sessionId }))
      await barrier(holder)
      ;(server as unknown as { runHeartbeat(): void }).runHeartbeat()
      expect(await none(caller, 'device:shutdown-error')).toBe(false)
    })

    it('is forgotten after 35 seconds, and nobody is told', async () => {
      const { caller, done } = await asked()
      await vi.advanceTimersByTimeAsync(35_000)
      expect(await none(caller, 'device:shutdown-error')).toBe(true)
      await done()
      expect(await none(caller, 'device:shutdown-done')).toBe(true)
    })

    it('leaves no timer behind when the relay stops', async () => {
      await asked()
      expect(vi.getTimerCount()).toBe(1)
      await stop()
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('a boot', () => {
    async function asked() {
      const agent = await register()
      const browser = await join(agent.sessionId)
      browser.send(JSON.stringify({ type: 'device:boot', sessionId: agent.sessionId, requestId: 'rq-boot', payload: { deviceId: DEVICE.id } }))
      await waitForType(agent.ws, 'device:boot')
      return { agent, browser }
    }

    it('is answered to whoever holds the session at a rebind, when the one who asked has gone', async () => {
      const { agent, browser } = await asked()
      browser.close()
      // The relay lets the session go when it sees the close, and until then another join is refused as busy.
      await vi.waitFor(() => expect((server as unknown as { sessions: { get(id: string): { browserSocket: unknown } } }).sessions.get(agent.sessionId).browserSocket).toBeNull())
      const next = await join(agent.sessionId)
      await register()
      await waitForType(next, 'session:rebound')
      expect(await waitForType<Asked>(next, 'device:boot-error')).toMatchObject({ sessionId: agent.sessionId, requestId: 'rq-boot' })
    })

    it('is forgotten when the one who asked leaves the session', async () => {
      const { agent, browser } = await asked()
      browser.send(JSON.stringify({ type: 'session:leave', sessionId: agent.sessionId }))
      await barrier(browser)
      const next = await join(agent.sessionId)
      await register()
      await waitForType(next, 'session:rebound')
      expect(await none(next, 'device:boot-error')).toBe(true)
      expect(await none(browser, 'device:boot-error')).toBe(true)
    })

    it('leaves no timer behind when the relay stops', async () => {
      const agent = await register()
      const browser = await join(agent.sessionId)
      holdTime()
      browser.send(JSON.stringify({ type: 'device:boot', sessionId: agent.sessionId, requestId: 'rq-boot', payload: { deviceId: DEVICE.id } }))
      await waitForType(agent.ws, 'device:boot')
      expect(vi.getTimerCount()).toBeGreaterThan(0)
      await stop()
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('a second question about the network, held back so that a burst asks twice at most', () => {
    /** Two asks inside the window, as two joins would make: the first goes at once, the second is owed when it ends. */
    async function owed() {
      const agent = await register()
      agent.ws.send(JSON.stringify({ type: 'device:ready', sessionId: agent.sessionId, payload: { deviceId: DEVICE.id } }))
      await barrier(agent.ws)
      const { networkStates } = server as unknown as { networkStates: NetworkStateRequests }
      // The clock too, which the window is measured on: a slow machine must not use some of it up between the two.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      networkStates.request(agent.sessionId)
      networkStates.request(agent.sessionId)
      await waitForType(agent.ws, 'network:request-state')
      expect(vi.getTimerCount()).toBe(1)
      return agent
    }

    /** The agent's connection drops. Held, not ended: the relay has seen the close once it arms the hold. */
    async function away(agent: WebSocket) {
      const watcher = await open()
      agent.close()
      await vi.waitFor(async () => { await barrier(watcher); expect((server as unknown as { agentHolds: Map<unknown, unknown> }).agentHolds.size).toBe(1) })
    }

    it('is asked when the window ends', async () => {
      const agent = await owed()
      await vi.advanceTimersByTimeAsync(450)
      expect(await none(agent.ws, 'network:request-state')).toBe(true)
      await vi.advanceTimersByTimeAsync(50)
      expect(await none(agent.ws, 'network:request-state')).toBe(false)
    })

    it('is asked of the new connection when its agent has come back by then', async () => {
      await owed()
      const back = await register()
      await vi.advanceTimersByTimeAsync(500)
      expect(await none(back.ws, 'network:request-state')).toBe(false)
    })

    it('is dropped when its agent is away by then, and not asked when it comes back', async () => {
      const agent = await owed()
      await away(agent.ws)
      await vi.advanceTimersByTimeAsync(500)
      const back = await register()
      expect(back.sessionId).toBe(agent.sessionId)
      expect(await none(back.ws, 'network:request-state')).toBe(true)
    })

    it('leaves no timer behind when the relay stops', async () => {
      await owed()
      await stop()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('leaves no timer behind when the relay stops while its agent is away', async () => {
      const agent = await owed()
      await away(agent.ws)
      await stop()
      expect(vi.getTimerCount()).toBe(0)
    })
  })
})
