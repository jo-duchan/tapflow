import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import net from 'net'
import http from 'http'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb } from '../db'
import { isInitialized } from '../lib/adminAccount'

// `auth/init` and `/api/v1/logs` trust a client on the relay's own Mac. A browser there can be made to send them a
// request: a form POST from another site, or a page under the attacker's name that DNS points at 127.0.0.1.

function request(port: number, method: string, urlPath: string, headers: Record<string, string>, body?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(body)
  })
}

const INIT_BODY = JSON.stringify({ email: 'owner@example.com', password: 'password123', displayName: 'Owner' })

describe('loopback-only HTTP endpoints and a browser on the relay\'s Mac', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-loopback-http-'))
    initDb(path.join(tmpDir, 'test.db'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    port = (server.address() as net.AddressInfo).port
  })

  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it.each([
    ['a form POST from another site', () => ({ Host: `localhost:${port}`, Origin: 'https://evil.example', 'Content-Type': 'text/plain' })],
    ['a rebound page', () => ({ Host: `evil.example:${port}`, Origin: `http://evil.example:${port}`, 'Content-Type': 'text/plain' })],
  ])('auth/init refuses %s and stays uninitialized', async (_label, headers) => {
    expect(await request(port, 'POST', '/api/v1/auth/init', headers(), INIT_BODY)).toBe(403)
    expect(isInitialized()).toBe(false)
  })

  it.each([
    ['a rebound page', () => ({ Host: `evil.example:${port}` })],
    ['another site', () => ({ Host: `localhost:${port}`, Origin: 'https://evil.example' })],
  ])('logs refuses %s', async (_label, headers) => {
    expect(await request(port, 'GET', '/api/v1/logs', headers())).toBe(403)
  })

  it.each([
    ['the CLI', () => ({ Host: `localhost:${port}` })],
    ['the dashboard on 127.0.0.1', () => ({ Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` })],
  ])('logs serves %s', async (_label, headers) => {
    expect(await request(port, 'GET', '/api/v1/logs', headers())).toBe(200)
  })

  // Last: it initializes the relay.
  it('auth/init still accepts the setup page on localhost', async () => {
    const status = await request(port, 'POST', '/api/v1/auth/init',
      { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' }, INIT_BODY)
    expect(status).toBeLessThan(300)
    expect(isInitialized()).toBe(true)
  })
})
