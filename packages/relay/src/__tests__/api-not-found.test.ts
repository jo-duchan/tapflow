import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb } from '../db'

// `HttpFront.handle` fell through to `StaticFiles.serve` whenever the router did not match, and `StaticFiles.serve` serves
// `index.html` as the SPA fallback. A misspelled or removed endpoint therefore answered `200` with the
// dashboard's page, so a script saw success and an HTML body where it expected a 404 (#1363).
//
// The SPA fallback itself has to keep working for the dashboard's own routes, so each refusal below is
// paired with an anchor that still returns the page.
function request(
  port: number,
  method: string,
  target: string,
): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString(),
          type: String(res.headers['content-type'] ?? ''),
        }),
      )
    })
    req.on('error', reject)
    req.end()
  })
}

describe('an unmatched /api/ request is a JSON 404', () => {
  let server: RelayServer
  let port: number
  let root: string
  let dbDir: string

  beforeAll(() => {
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-api404-db-'))
    initDb(path.join(dbDir, 'test.db'))
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(dbDir, { recursive: true })
  })

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-api404-'))
    const pub = path.join(root, 'public')
    fs.mkdirSync(pub, { recursive: true })
    fs.writeFileSync(path.join(pub, 'index.html'), 'INDEX_HTML')
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', publicDir: pub })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(root, { recursive: true })
  })

  it.each([
    ['a path no route matches', 'GET', '/api/v1/no-such-endpoint'],
    ['a removed version of a real route', 'GET', '/api/v1/auth/sessions'],
    ['a path that exists with another method', 'DELETE', '/api/v1/auth/status'],
    ['a POST to a path no route matches', 'POST', '/api/v1/no-such-endpoint'],
    ['the bare prefix', 'GET', '/api'],
  ])('answers %s with 404 and a JSON body', async (_label, method, target) => {
    const res = await request(port, method, target)
    expect(res.status).toBe(404)
    expect(res.type).toContain('application/json')
    expect(JSON.parse(res.body)).toEqual({ error: 'Not found' })
  })

  it('still serves the dashboard page for its own routes', async () => {
    // The anchor: without it a server that answers every request with 404 would pass the cases above.
    expect(await request(port, 'GET', '/')).toMatchObject({ status: 200, body: 'INDEX_HTML' })
    expect(await request(port, 'GET', '/app-center/build?id=1')).toMatchObject({
      status: 200,
      body: 'INDEX_HTML',
    })
    // A path that only starts with the same letters is a page, not an API call.
    expect(await request(port, 'GET', '/api-docs')).toMatchObject({ status: 200, body: 'INDEX_HTML' })
  })
})
