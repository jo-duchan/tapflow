import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { IDR_REQUEST_THROTTLE_MS, RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { barrier, waitForOpen, waitForType } from '@tapflowio/test-utils'
import { writeEnvelopeHeader, CODEC_H264 } from '@tapflowio/agent-core/utils'
import type { AgentRegistered, AgentsListed } from '@tapflowio/protocol'

/**
 * `session:stream` (#1065): a holder that joined with `stream: false` turns its own frames on
 * while it records video and off after, instead of the join deciding for the whole session.
 * The relay answers each request under its own `requestId`, refuses anyone who does not hold
 * the session, and asks the agent for an IDR on a real turn-on so a recording can start at a
 * decodable keyframe. Watchers are not part of it.
 */
describe('session:stream through the relay', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number
  let agent: WebSocket
  let stream: WebSocket
  let sessionId: string
  const open: WebSocket[] = []

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-session-stream-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (1, 'u1@test.local', 'QA', 'x')").run()
  })
  afterAll(() => { closeDb(); fs.rmSync(tmpDir, { recursive: true, force: true }) })

  beforeEach(async () => {
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', idleTimeoutMs: 60_000, agentGraceMs: 5_000 })
    await server.start()
    port = (server.address() as { port: number }).port
    agent = new WebSocket(`ws://127.0.0.1:${port}`)
    open.push(agent)
    await waitForOpen(agent)
    agent.send(JSON.stringify({
      type: 'agent:register', platform: 'android', agentName: 'stream-agent',
      devices: [{ id: 'dev-1', name: 'Pixel', platform: 'android', status: 'booted' }],
    }))
    sessionId = (await waitForType<AgentRegistered>(agent, 'agent:registered')).registeredSessions[0]!.sessionId
    stream = new WebSocket(`ws://127.0.0.1:${port}`)
    open.push(stream)
    await waitForOpen(stream)
    stream.send(JSON.stringify({ type: 'stream:register', sessionId }))
    await waitForType(stream, 'stream:registered')
    // The device is streaming: a turn-on is owed an IDR request.
    agent.send(JSON.stringify({ type: 'device:ready', sessionId, payload: { deviceId: 'dev-1' } }))
    await barrier(agent)
  })

  afterEach(async () => {
    for (const ws of open.splice(0)) ws.terminate()
    await server.stop()
  })

  async function holder(client = 'mcp-1'): Promise<WebSocket & { binary: Buffer[] }> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?client=${client}`)
    open.push(ws)
    const binary: Buffer[] = []
    ws.on('message', (d, isBinary) => { if (isBinary) binary.push(d as Buffer) })
    await waitForOpen(ws)
    ws.send(JSON.stringify({ type: 'session:start', sessionId, clientKind: 'mcp', stream: false }))
    await waitForType(ws, 'session:joined')
    return Object.assign(ws, { binary })
  }

  async function setStream(
    ws: WebSocket, on: boolean, requestId: string,
    reply: 'session:stream-done' | 'session:stream-error' = 'session:stream-done',
  ): Promise<{ type: string; requestId: string; on?: boolean; message?: string }> {
    const answer = waitForType<{ type: string; requestId: string; on?: boolean; message?: string }>(ws, reply)
    ws.send(JSON.stringify({ type: 'session:stream', sessionId, requestId, payload: { on } }))
    const got = await answer
    expect(got.requestId).toBe(requestId)
    return got
  }

  const frame = () => writeEnvelopeHeader(
    Buffer.from([0, 0, 0, 1, 0x65, 1, 2, 3]), Date.now(), { codec: CODEC_H264, keyframe: true })

  it('sends no frames while off, frames after a turn-on, and none after a turn-off', async () => {
    const mcp = await holder()
    stream.send(frame())
    await barrier(stream)
    await barrier(mcp)
    expect(mcp.binary).toHaveLength(0)

    expect(await setStream(mcp, true, 'on-1')).toMatchObject({ type: 'session:stream-done', on: true })
    stream.send(frame())
    await barrier(stream)
    await barrier(mcp)
    expect(mcp.binary).toHaveLength(1)

    expect(await setStream(mcp, false, 'off-1')).toMatchObject({ type: 'session:stream-done', on: false })
    stream.send(frame())
    await barrier(stream)
    await barrier(mcp)
    expect(mcp.binary).toHaveLength(1)
  })

  it('asks the agent for an IDR on a turn-on, and not again for a repeat on', async () => {
    const mcp = await holder()
    const idr = waitForType(agent, 'stream:request-idr')
    await setStream(mcp, true, 'on-1')
    await idr
    let again = false
    agent.on('message', (d) => { if (String(d).includes('stream:request-idr')) again = true })
    await setStream(mcp, true, 'on-2')
    await barrier(agent)
    expect(again).toBe(false)
  })

  it('asks for an IDR again on a turn-on after the throttle window, and not inside it', async () => {
    // Only Date is faked: the sockets and their barriers run on real timers, while the
    // throttle reads the clock this test advances by hand.
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const mcp = await holder()
      let idrs = 0
      agent.on('message', (d) => { if (String(d).includes('stream:request-idr')) idrs++ })
      await setStream(mcp, true, 'on-1')
      await barrier(agent)
      expect(idrs).toBe(1)
      // Off and on again inside the window: a real change, but the throttle drops the ask.
      await setStream(mcp, false, 'off-1')
      await setStream(mcp, true, 'on-2')
      await barrier(agent)
      expect(idrs).toBe(1)
      // Past the window, the next turn-on asks again.
      await setStream(mcp, false, 'off-2')
      vi.setSystemTime(Date.now() + IDR_REQUEST_THROTTLE_MS + 1)
      await setStream(mcp, true, 'on-3')
      await barrier(agent)
      expect(idrs).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a client that does not hold the session, and leaves the setting alone', async () => {
    const mcp = await holder()
    const other = new WebSocket(`ws://127.0.0.1:${port}/?client=other`)
    open.push(other)
    await waitForOpen(other)
    expect(await setStream(other, true, 'on-other', 'session:stream-error'))
      .toMatchObject({ type: 'session:stream-error' })
    stream.send(frame())
    await barrier(stream)
    await barrier(mcp)
    expect(mcp.binary).toHaveLength(0)
  })

  it('answers a malformed request under its own requestId rather than dropping it', async () => {
    const mcp = await holder()
    mcp.send(JSON.stringify({ type: 'session:stream', sessionId, requestId: 'bad', payload: { on: 'yes' } }))
    expect(await waitForType<{ type: string; requestId: string }>(mcp, 'session:stream-error'))
      .toMatchObject({ requestId: 'bad' })
  })

  it('announces session-stream on the device listing, so a client can tell an older relay', async () => {
    const mcp = await holder()
    mcp.send(JSON.stringify({ type: 'agents:list' }))
    const listed = await waitForType<AgentsListed>(mcp, 'agents:listed')
    expect(listed.features).toContain('session-stream')
  })
})
