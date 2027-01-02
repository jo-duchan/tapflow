import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import WebSocket from 'ws'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb } from '../db'

// GHSA-pq37 finding 2, at the relay: the notice fires on both doors that decide locality, once, and the
// rule is stated at start to anyone who set the list. Locality itself is unchanged and covered by
// `clientAddress.test.ts` and `init-localhost.test.ts`.

function get(port: number, headers: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: '/api/v1/nothing-here', method: 'GET', headers }, (res) => { res.resume(); res.on('end', () => resolve()) })
    req.on('error', reject)
    req.end()
  })
}

function upgrade(port: number, headers: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers })
    // A refused upgrade fails the test: one that says "no warning" would pass on a door that was never reached.
    let opened = false
    ws.on('open', () => { opened = true; ws.close() })
    ws.on('error', reject)
    ws.on('close', () => { if (opened) resolve(); else reject(new Error('the upgrade was refused')) })
  })
}

const notices = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('but no X-Forwarded-For'))

describe('RelayServer — a trusted proxy that sends no X-Forwarded-For', () => {
  let server: RelayServer | null = null
  let tmpDir: string
  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-proxy-xff-'))
    initDb(path.join(tmpDir, 'test.db'))
  })
  afterAll(() => { closeDb(); fs.rmSync(tmpDir, { recursive: true }) })
  afterEach(async () => { await server?.stop(); server = null; vi.restoreAllMocks() })

  async function start(trustedProxies: string[]) {
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', trustedProxies })
    await server.start()
    return (server.address() as { port: number }).port
  }

  it('warns once on an HTTP request that carries a proxy header and no X-Forwarded-For', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const port = await start(['127.0.0.1', '::1'])
    await get(port, { 'X-Real-IP': '203.0.113.5' })
    await get(port, { 'X-Forwarded-Proto': 'https' })
    expect(notices(warn)).toHaveLength(1)
    expect(notices(warn)[0]).toContain('x-real-ip')
  })

  it('warns on the WebSocket door too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const port = await start(['127.0.0.1', '::1'])
    await upgrade(port, { 'X-Real-IP': '203.0.113.5' })
    expect(notices(warn)).toHaveLength(1)
  })

  // The host's agent and CLI: from a listed address, no proxy header. The two tests above are the control.
  it('says nothing about this host\'s own agent or CLI', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const port = await start(['127.0.0.1', '::1'])
    await get(port, {})
    await upgrade(port, {})
    expect(notices(warn)).toHaveLength(0)
  })

  it('says nothing when the proxy sends X-Forwarded-For', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const port = await start(['127.0.0.1', '::1'])
    await get(port, { 'X-Real-IP': '203.0.113.5', 'X-Forwarded-For': '203.0.113.5' })
    expect(notices(warn)).toHaveLength(0)
  })

  it('says nothing on the tunnel listener, where every request is remote whatever it carries', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server = new RelayServer({ port: 0, tunnelPort: 0, listenHost: '127.0.0.1', trustedProxies: ['127.0.0.1', '::1'] })
    await server.start()
    await get((server.tunnelAddress() as { port: number }).port, { 'X-Real-IP': '203.0.113.5' })
    await upgrade((server.tunnelAddress() as { port: number }).port, { 'X-Real-IP': '203.0.113.5' })
    expect(notices(warn)).toHaveLength(0)
  })

  it('states the rule at start when trusted proxies are set, and not otherwise', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const rule = () => log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('Trusted proxies:'))
    await start([])
    expect(rule()).toHaveLength(0)
    await server!.stop(); server = null
    await start(['127.0.0.1'])
    expect(rule()).toHaveLength(1)
  })

  // The opposite mistake: the header arrives and no list says whose to believe. Said on the WebSocket door only.
  describe('X-Forwarded-For with no trusted proxy set', () => {
    const unset = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('TAPFLOW_TRUSTED_PROXIES is unset'))
    const XFF = { 'X-Forwarded-For': '203.0.113.5' }

    it('warns once when it comes from loopback', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const port = await start([])
      await upgrade(port, {})
      expect(unset(warn)).toHaveLength(0)
      await upgrade(port, XFF)
      await upgrade(port, XFF)
      expect(unset(warn)).toHaveLength(1)
    })

    it('says nothing once a list is set', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const port = await start(['10.0.0.1'])
      await upgrade(port, XFF)
      expect(unset(warn)).toHaveLength(0)
    })

    it('says nothing on the tunnel listener, and does not count that as said', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      server = new RelayServer({ port: 0, tunnelPort: 0, listenHost: '127.0.0.1' })
      await server.start()
      await upgrade((server.tunnelAddress() as { port: number }).port, XFF)
      expect(unset(warn)).toHaveLength(0)
      await upgrade((server.address() as { port: number }).port, XFF)
      expect(unset(warn)).toHaveLength(1)
    })

    it('says nothing of an address that is not loopback, and then still warns of one that is', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const port = await start([])
      const seam = server as unknown as { remoteAddressOf: () => string }
      seam.remoteAddressOf = () => '192.168.0.9'
      await upgrade(port, XFF)
      expect(unset(warn)).toHaveLength(0)
      seam.remoteAddressOf = () => '::ffff:127.0.0.1'
      await upgrade(port, XFF)
      expect(unset(warn)).toHaveLength(1)
    })
  })
})
