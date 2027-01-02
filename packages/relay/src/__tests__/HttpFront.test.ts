import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import http from 'http'
import type { AddressInfo } from 'net'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { closeDb, getDb, initDb } from '../db'
import { signJwt } from '../middleware/auth'

// The checks every HTTP request goes through before a handler sees it, over a running relay. What each rule decides is
// `cors.test.ts` and `csrf.test.ts`; that the relay asks them at all was held by nothing.

const PUBLIC = 'https://tapflow.example.com'
const FOREIGN = 'https://elsewhere.example.com'

describe('HttpFront', () => {
  let dir: string
  let server: RelayServer
  let port: number

  const ask = (method: string, url: string, headers: Record<string, string> = {}, body?: object) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body)
      const req = http.request({ hostname: '127.0.0.1', port, path: url, method, headers: { ...headers, ...(payload ? { 'Content-Type': 'application/json' } : {}) } }, (res) => {
        let text = ''
        res.on('data', (c) => { text += String(c) })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }))
      })
      req.on('error', reject)
      req.end(payload)
    })
  const cookie = (userId: number) => ({ Cookie: `tapflow_token=${signJwt({ userId, email: `u${userId}@test.local`, role: 'Admin' })}` })

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-http-front-'))
    fs.mkdirSync(path.join(dir, 'public'))
    fs.writeFileSync(path.join(dir, 'public', 'index.html'), 'the dashboard')
    initDb(path.join(dir, 'test.db'))
  })
  afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true }) })

  beforeEach(async () => {
    getDb().prepare('DELETE FROM users').run()
    for (const id of [1, 2]) getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (?, ?, 'Admin', 'x')").run(id, `u${id}@test.local`)
    server = new RelayServer({
      port: 0, listenHost: '127.0.0.1', publicDir: path.join(dir, 'public'), uploadsDir: path.join(dir, 'uploads'),
      corsOrigins: [PUBLIC], trustedProxies: ['127.0.0.1'],
    })
    await server.start()
    port = (server.address() as AddressInfo).port
  })
  afterEach(() => server.stop())

  it('lets a page on the public address read an answer, and no other', async () => {
    const allowed = await ask('GET', '/api/v1/auth/status', { Origin: PUBLIC })
    expect([allowed.status, allowed.headers['access-control-allow-origin'], allowed.headers.vary]).toEqual([200, PUBLIC, 'Origin'])
    const other = await ask('GET', '/api/v1/auth/status', { Origin: FOREIGN })
    expect([other.status, other.headers['access-control-allow-origin']]).toEqual([200, undefined])
  })

  it('answers a preflight itself, before the router or the dashboard', async () => {
    const res = await ask('OPTIONS', '/api/v1/apps', { Origin: PUBLIC })
    expect([res.status, res.body, res.headers['access-control-allow-origin']]).toEqual([204, '', PUBLIC])
  })

  it('keeps every API answer out of caches', async () => {
    expect((await ask('GET', '/api/v1/auth/status')).headers['cache-control']).toBe('no-store')
    expect((await ask('GET', '/api/v1/no-such-thing')).headers['cache-control']).toBe('no-store')
  })

  it('refuses a change a signed-in browser sends from another site, and takes it from its own', async () => {
    const change = (origin: string) => ask('POST', '/api/v1/tokens', { ...cookie(1), Origin: origin }, { name: 'mine' })
    const refused = await change(FOREIGN)
    expect([refused.status, refused.body]).toEqual([403, expect.stringContaining('CSRF')])
    expect(getDb().prepare('SELECT count(*) AS n FROM personal_access_tokens').get()).toEqual({ n: 0 })
    expect((await change(PUBLIC)).status).toBe(201)
    expect((await change(`http://127.0.0.1:${port}`)).status).toBe(201)
  })

  // Behind a proxy every sign-in comes from one address, so without the trusted list one person's mistakes lock out all.
  it('counts failed sign-ins per person behind the trusted proxy', async () => {
    const signIn = (from: string) => ask('POST', '/api/v1/auth/login', { 'X-Forwarded-For': from }, { email: 'u1@test.local', password: 'wrong' })
    let last = 401
    for (let i = 0; i < 20 && last === 401; i++) last = (await signIn('203.0.113.7')).status
    expect(last).toBe(429)
    expect((await signIn('203.0.113.8')).status).toBe(401)
  })

  it('forgets the Flow Capture setting of a member who was removed', async () => {
    const { flowCapturePref } = server as unknown as { flowCapturePref: { set(user: string, on: boolean): void; isEnabled(user: string): boolean } }
    flowCapturePref.set('2', true)
    expect((await ask('DELETE', '/api/v1/team/members/2', cookie(1))).status).toBe(204)
    expect(flowCapturePref.isEnabled('2')).toBe(false)
  })
})
