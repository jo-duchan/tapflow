import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { EnvironmentStepError, TransientQueryError } from '@tapflowio/flow-runner'
import { TapflowClient } from '../client.js'
import { makeFlowDriver, registerTools } from '../tools.js'

// #1250: the four requests a flow reads the screen with judge the session's state by one rule, whether the request never
// arrived or the relay answered it with an error.
const sessionId = 's-1'
const tree = { elements: [{ role: 'button', label: 'Other', frame: { x: 0, y: 0, width: 0.5, height: 0.1 }, enabled: true }] }

type Answer = 'ok' | 'drop' | 'cut' | { status: number; error: string } | { status: number; page: string } | { cut: number }

async function relay() {
  let answer: Answer = 'ok'
  let onRead: (() => void) | undefined
  const http = createServer((req, res) => {
    onRead?.()
    if (answer === 'drop') { req.socket.destroy(); return }
    if (answer === 'cut' || (typeof answer === 'object' && 'cut' in answer)) {
      res.writeHead(answer === 'cut' ? 200 : answer.cut, { 'Content-Type': 'application/json', 'Content-Length': '1000' })
      res.write('{"elements":', () => { res.destroy() })
      return
    }
    res.writeHead(answer === 'ok' ? 200 : answer.status, { 'Content-Type': 'application/json' })
    res.end(answer !== 'ok' && 'page' in answer ? answer.page : JSON.stringify(answer === 'ok' ? (req.url?.endsWith('/field') ? { field: null } : tree) : { error: answer.error }))
  })
  const sockets = new WebSocketServer({ server: http })
  let peer: WebSocket | undefined
  sockets.on('connection', (ws) => {
    peer = ws
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as { type: string; sessionId?: string }
      if (m.type === 'agents:list') ws.send(JSON.stringify({ type: 'agents:listed', sessions: [] }))
      if (m.type === 'session:start') ws.send(JSON.stringify({ type: 'session:joined', sessionId: m.sessionId, capabilities: [] }))
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const client = new TapflowClient(`ws://127.0.0.1:${(http.address() as AddressInfo).port}`, 'tflw_pat_test')
  await client.connect()
  return {
    client,
    answer(a: Answer) { answer = a },
    onRead(fn: (() => void) | undefined) { onRead = fn },
    dropSocket() { peer?.terminate() },
    send(message: Record<string, unknown>) { peer?.send(JSON.stringify({ sessionId, ...message })) },
    async closeSocket() {
      peer?.terminate()
      await expect.poll(() => client.lastCloseCode).toBe(1006)
    },
    async tell(message: Record<string, unknown>) {
      peer?.send(JSON.stringify({ sessionId, ...message }))
      await client.listDevices()
    },
    async stop() {
      client.disconnect()
      for (const ws of sockets.clients) ws.terminate()
      sockets.close()
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}

const target = { by: 'label', label: 'Other' } as never
const requests: Array<[string, (c: TapflowClient) => Promise<unknown>]> = [
  ['screenshot', (c) => c.screenshot(sessionId)],
  ['ui tree', (c) => c.queryUITree(sessionId)],
  ['reach', (c) => c.reach(sessionId, [target])],
  ['field', (c) => c.readField(sessionId)],
]
const failures: Array<[string, Answer]> = [
  ['a dropped request', 'drop'],
  ['a 502', { status: 502, error: 'agent offline' }],
]
const cases = requests.flatMap(([name, read]) => failures.map(([how, answer]) => ({ name, read, how, answer })))

describe('how a failed read judges the session', () => {
  let r: Awaited<ReturnType<typeof relay>>
  beforeEach(async () => { r = await relay() })
  afterEach(async () => { await r.stop() })

  const failure = async (read: (c: TapflowClient) => Promise<unknown>): Promise<Error> => {
    const e: unknown = await read(r.client).then(() => undefined, (cause: unknown) => cause)
    expect(e).toBeInstanceOf(Error)
    return e as Error
  }

  it.each(cases)('$name: retries $how while nothing is wrong with the session', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(TransientQueryError)
    expect(e.message).not.toMatch(/connect_device|boot_device/)
  })

  it.each(cases)('$name: ends on $how once the relay closed the connection', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.closeSocket()
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(EnvironmentStepError)
    expect(e.message).toContain('relay closed 1006')
    expect(e.message).toContain('call connect_device again')
  })

  it.each(cases)('$name: says the relay ended the session on $how, over a closed connection', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.tell({ type: 'session:terminated', reason: 'agent-disconnected' })
    await r.closeSocket()
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(EnvironmentStepError)
    expect(e.message).toContain('the relay ended this session (agent-disconnected)')
    expect(e.message).not.toContain('the relay released')
  })

  it.each(cases)('$name: asks for a boot on $how after the agent came back', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.tell({ type: 'session:rebound', capabilities: [] })
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(EnvironmentStepError)
    expect(e.message).toContain('needs boot_device again')
  })

  it.each(cases)('$name: asks for the boot once the agent is back on $how, when it went away again', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.tell({ type: 'session:rebound', capabilities: [] })
    await r.tell({ type: 'session:agent-away' })
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(EnvironmentStepError)
    expect(e.message).toContain('nothing is reaching the device right now')
    expect(e.message).toMatch(/once it is back.*boot_device/)
  })

  it.each(cases)('$name: retries $how through an agent that is away', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.tell({ type: 'session:agent-away' })
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(TransientQueryError)
    expect(e.message).toContain('nothing is reaching the device right now')
  })

  it.each(cases)('$name: drops old boot advice on $how for a session it left', async ({ read, answer }) => {
    await r.client.connectDevice(sessionId)
    await r.tell({ type: 'session:rebound', capabilities: [] })
    r.client.disconnectDevice(sessionId)
    r.answer(answer)
    const e = await failure(read)
    expect(e).toBeInstanceOf(TransientQueryError)
    expect(e.message).not.toContain('boot_device')
  })

  it.each(requests)('%s: ends on a refusal, whatever the session', async (_, read) => {
    r.answer({ status: 403, error: 'refused' })
    const e = await failure(read)
    expect(e).toBeInstanceOf(EnvironmentStepError)
    expect(e.message).toContain('refused')
  })

  it.each(requests)('%s: retries an answer cut off while it arrived', async (_, read) => {
    await r.client.connectDevice(sessionId)
    r.answer('cut')
    expect(await failure(read)).toBeInstanceOf(TransientQueryError)
  })

  it.each(requests)('%s: says what failed once', async (_, read) => {
    await r.client.connectDevice(sessionId)
    await r.closeSocket()
    r.answer('drop')
    const { message } = await failure(read)
    expect(message.match(/(?:query|request) failed/g)).toHaveLength(1)
  })

  // Only reach and field read a 404's body to tell an older relay from a missing session.
  it.each([
    ['screenshot', requests[0]![1], EnvironmentStepError],
    ['ui tree', requests[1]![1], EnvironmentStepError],
    ['reach', requests[2]![1], TransientQueryError],
    ['field', requests[3]![1], TransientQueryError],
  ] as const)('%s: judges a 404 whose body was cut off by whether the body was needed', async (_, read, type) => {
    r.answer({ cut: 404 })
    expect(await failure(read)).toBeInstanceOf(type)
  })

  it.each([
    ['tree', (d: ReturnType<typeof makeFlowDriver>) => d.queryUITree()],
    ['field', (d: ReturnType<typeof makeFlowDriver>) => d.readField!()],
    ['reach', (d: ReturnType<typeof makeFlowDriver>) => d.reach!([tree.elements[0] as never])],
  ])('a flow does not count a %s read answered after the relay let go of the session', async (_, read) => {
    await r.client.connectDevice(sessionId)
    await r.closeSocket()
    await expect(read(makeFlowDriver(r.client, sessionId))).rejects.toThrow('call connect_device again')
  })

  it.each(requests)('%s: gives the status, not the page a proxy answered with', async (_, read) => {
    r.answer({ status: 502, page: '<html><body>Bad gateway</body></html>' })
    const { message } = await failure(read)
    expect(message).toContain('502')
    expect(message).not.toContain('<html>')
  })

  it.each([
    ['the agent came back', { type: 'session:rebound', capabilities: [] }],
    ['the agent went away', { type: 'session:agent-away' }],
  ])('still holds the session after %s, until the relay ends it', async (_, message) => {
    await r.client.connectDevice(sessionId)
    await r.tell(message)
    expect(r.client.holds(sessionId)).toBe(true)
    await r.tell({ type: 'session:terminated', reason: 'agent-disconnected' })
    expect(r.client.holds(sessionId)).toBe(false)
  })

  it.each([
    ['the relay goes', () => { r.answer('drop'); r.dropSocket() }, 'call connect_device again'],
    ['only the socket goes', () => { r.dropSocket() }, 'call connect_device again'],
    ['the agent goes away', () => { r.send({ type: 'session:agent-away' }); r.answer({ status: 502, error: 'agent offline' }) }, 'nothing is reaching the device right now'],
  ])('run_flow blames the environment when %s after the screen was read once', async (_, breakIt, said) => {
    const server = new McpServer({ name: 'rule', version: '1.0.0' })
    registerTools(server, r.client)
    const caller = new Client({ name: 'caller', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(b), caller.connect(a)])
    try {
      await r.client.connectDevice(sessionId)
      let reads = 0
      r.onRead(() => { if (++reads === 2) breakIt() })
      const res = await caller.callTool({
        name: 'run_flow',
        arguments: { sessionId, flow: 'steps:\n  - assertVisible: { text: Missing, timeout: 3 }\n' },
      }) as CallToolResult
      const text = res.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
      expect(text).toContain(said)
      expect(text).toContain('"failureKind": "environment"')
    } finally {
      await Promise.allSettled([caller.close(), server.close()])
    }
  })
})
