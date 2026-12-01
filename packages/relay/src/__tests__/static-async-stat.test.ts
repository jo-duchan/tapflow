import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb } from '../db'

// The static and upload paths asked the filesystem with `fs.existsSync` — once for the file, and
// twice more when the precompressed siblings were probed. Every request paid for it, and the cost
// is the event loop standing still for the length of the call, while other requests wait.
//
// **Mutation:** putting an `fs.existsSync` back on the static path must fail this test.

function httpGet(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: reqPath, headers }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }))
      })
      .on('error', reject)
  })
}

describe('the static path does no synchronous filesystem work', () => {
  let server: RelayServer
  let port: number
  let pub: string
  let dbDir: string

  beforeAll(() => {
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-asyncstat-db-'))
    initDb(path.join(dbDir, 'test.db'))
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(dbDir, { recursive: true })
  })

  beforeEach(async () => {
    pub = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-asyncstat-pub-'))
    fs.mkdirSync(path.join(pub, 'assets'))
    fs.writeFileSync(path.join(pub, 'assets', 'app.js'), 'RAW_JS')
    fs.writeFileSync(path.join(pub, 'assets', 'app.js.br'), 'BR_BYTES')
    fs.writeFileSync(path.join(pub, 'assets', 'plain.js'), 'PLAIN')
    fs.writeFileSync(path.join(pub, 'index.html'), 'INDEX_HTML')
    server = new RelayServer({ port: 0, publicDir: pub })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(pub, { recursive: true })
    vi.restoreAllMocks()
  })

  /** Every synchronous filesystem call made while the request was in flight. */
  function trackSyncFs(): { calls: string[] } {
    const calls: string[] = []
    const real = fs.existsSync
    vi.spyOn(fs, 'existsSync').mockImplementation((p: fs.PathLike) => {
      calls.push(String(p))
      return real(p)
    })
    return { calls }
  }

  it('serves an asset without a synchronous filesystem call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/app.js', { 'Accept-Encoding': 'br, gzip' })

    // The response is what it always was.
    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBe('br')
    expect(res.body).toBe('BR_BYTES')
    // And nothing on the path stood still the event loop to find that out.
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('serves an asset with no compressed sibling without a synchronous filesystem call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/plain.js', { 'Accept-Encoding': 'br, gzip' })

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.body).toBe('PLAIN')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('falls back to index.html for an SPA route without a synchronous filesystem call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/dashboard/view', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('falls back to index.html for a missing asset without a synchronous filesystem call', async () => {
    // A path under /assets/ that is not on disk falls back to the SPA's index.html, the same as
    // any other unknown route — the asset path is not a 404 on its own.
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/nope.js', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('answers 404 when there is no index.html to fall back to', async () => {
    // The SPA fallback points at a file that is not there either — the relay serves no dashboard
    // build. The answer is a 404, not a crash and not a hang.
    fs.rmSync(path.join(pub, 'index.html'))
    const sync = trackSyncFs()
    const res = await httpGet(port, '/dashboard/view', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(404)
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })
})
