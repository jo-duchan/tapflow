import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { barrier, waitForOpen, waitForType } from '@tapflowio/test-utils'
import { RelayServer } from '../RelayServer'
import { closeDb, getDb, initDb } from '../db'

// What is kept of each Mac's CPU and memory: one average a minute, for 30 days. Through a relay and an agent's own
// messages. The intervals are faked, and nothing else is, so the sockets run as they do.

const DAY_MS = 24 * 60 * 60 * 1000
type Row = { agent_name: string; cpu_percent: number; mem_percent: number }

describe('the history of each Mac\'s CPU and memory', () => {
  let dir: string
  let server: RelayServer
  let running = false

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-resources-'))
    initDb(path.join(dir, 'test.db'))
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir: path.join(dir, 'uploads') })
  })
  afterEach(async () => {
    if (running) await stop()
    vi.useRealTimers()
    closeDb()
    fs.rmSync(dir, { recursive: true })
  })

  const start = async () => { await server.start(); running = true }
  const stop = async () => { running = false; await server.stop() }

  const rows = () => getDb().prepare('SELECT agent_name, cpu_percent, mem_percent FROM agent_resources ORDER BY agent_name, id').all() as Row[]
  const seed = (name: string, age: string) => getDb()
    .prepare("INSERT INTO agent_resources (agent_name, cpu_percent, mem_percent, recorded_at) VALUES (?, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?))").run(name, age)

  async function agent(name: string): Promise<WebSocket> {
    const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as { port: number }).port}`)
    await waitForOpen(ws)
    ws.send(JSON.stringify({
      type: 'agent:register', agentId: name, agentName: name, platform: 'ios',
      devices: [{ id: `${name}-d`, name: 'iPhone', platform: 'ios', status: 'shutdown' }],
    }))
    await waitForType(ws, 'agent:registered')
    return ws
  }
  const report = async (ws: WebSocket, cpuPercent: number, memUsedMB: number) => {
    ws.send(JSON.stringify({ type: 'agent:resources', resources: { cpuPercent, memUsedMB, memTotalMB: 1000, slotsAvailable: 1, slotsTotal: 2, reportedAt: 1 } }))
    await barrier(ws)
  }

  it('keeps one average a minute for each agent, and none for a minute nobody reported in', async () => {
    await start()
    const a = await agent('mac-a')
    const b = await agent('mac-b')
    await report(a, 10, 100)
    await report(a, 30, 300)
    await report(b, 80, 500)
    vi.advanceTimersByTime(59_999)
    expect(rows()).toEqual([])
    vi.advanceTimersByTime(1)
    const first = [
      { agent_name: 'mac-a', cpu_percent: 20, mem_percent: 20 },
      { agent_name: 'mac-b', cpu_percent: 80, mem_percent: 50 },
    ]
    expect(rows()).toEqual(first)
    vi.advanceTimersByTime(60_000)
    expect(rows()).toEqual(first)
    a.close(); b.close()
  })

  it('drops what is older than 30 days, at start and once a day', async () => {
    seed('old', '-31 days')
    seed('kept', '-29 days')
    await start()
    expect(rows().map((r) => r.agent_name)).toEqual(['kept'])
    seed('old', '-31 days')
    vi.advanceTimersByTime(DAY_MS - 1)
    expect(rows().map((r) => r.agent_name)).toEqual(['kept', 'old'])
    vi.advanceTimersByTime(1)
    expect(rows().map((r) => r.agent_name)).toEqual(['kept'])
  })

  it('does neither once the relay has stopped', async () => {
    await start()
    const a = await agent('mac-a')
    await report(a, 10, 100)
    await stop()
    seed('old', '-31 days')
    vi.advanceTimersByTime(DAY_MS)
    expect(rows().map((r) => r.agent_name)).toEqual(['old'])
  })
})
