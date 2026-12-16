import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import net from 'net'
import WebSocket from 'ws'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { WS_ORIGIN_REASON, WS_REJECT_REASON } from '../lib/connectionAuth'

// The relay port takes a loopback socket with no login as a local tool. A page on another site, open in a browser on
// the relay's Mac, must not get that: it could list devices, drive a session and register as an agent.

type Outcome = { kind: 'refused'; code: number; reason: string } | { kind: 'served' }

/** Connects with `headers`, asks for the device list, and reports whether it was answered or the socket was refused. */
function connect(port: number, headers: Record<string, string>): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers })
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('no answer and no close in 3 s')) }, 3000)
    ws.on('open', () => ws.send(JSON.stringify({ type: 'agents:list' })))
    ws.on('message', (data) => {
      if ((JSON.parse(data.toString()) as { type?: string }).type !== 'agents:listed') return
      clearTimeout(timer)
      ws.close()
      resolve({ kind: 'served' })
    })
    ws.on('close', (code, reason) => {
      clearTimeout(timer)
      resolve({ kind: 'refused', code, reason: reason.toString() })
    })
    ws.on('error', () => { /* the close event reports it */ })
  })
}

describe('WebSocket Origin at the relay port', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number
  let cookie: string

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-ws-origin-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', corsOrigins: ['https://relay.example.com'] })
    await server.start()
    port = (server.address() as net.AddressInfo).port
  })

  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it.each([
    ['another site, no cookie', () => ({ Origin: 'https://evil.example' })],
    ['another site, signed in', () => ({ Origin: 'https://evil.example', Cookie: cookie })],
    ['an opaque origin', () => ({ Origin: 'null' })],
    ['another host name on another port, signed in', () => ({ Host: `relay.lan:${port}`, Origin: 'http://other.lan:3001', Cookie: cookie })],
  ])('refuses %s as cross-site', async (_label, headers) => {
    expect(await connect(port, headers())).toEqual({ kind: 'refused', code: 1008, reason: WS_ORIGIN_REASON })
  })

  // A browser gets no loopback trust: a site that DNS points at 127.0.0.1 sends an Origin matching its Host.
  it.each([
    ['a rebound page, its Origin matching its Host', () => ({ Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` })],
    ['the relay\'s own address, not signed in', () => ({ Origin: `http://127.0.0.1:${port}` })],
    ['Vite dev, not signed in', () => ({ Origin: 'http://localhost:3001' })],
  ])('refuses %s until it signs in', async (_label, headers) => {
    expect(await connect(port, headers())).toEqual({ kind: 'refused', code: 1008, reason: WS_REJECT_REASON })
  })

  it.each([
    ['no Origin, as a local tool connects', () => ({})],
    ['the relay\'s own address, signed in', () => ({ Origin: `http://127.0.0.1:${port}`, Cookie: cookie })],
    ['Vite dev on loopback, signed in', () => ({ Origin: 'http://localhost:3001', Cookie: cookie })],
    ['a configured public URL, signed in', () => ({ Origin: 'https://relay.example.com', Cookie: cookie })],
    ['Vite dev opened from another machine (same host name, other port), signed in',
      () => ({ Host: `relay.lan:${port}`, Origin: 'http://relay.lan:3001', Cookie: cookie })],
  ])('serves %s', async (_label, headers) => {
    expect(await connect(port, headers())).toEqual({ kind: 'served' })
  })
})
