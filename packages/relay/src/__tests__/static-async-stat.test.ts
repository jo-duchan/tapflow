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
// The assertion here is about `fs.existsSync` specifically. It is not a claim that the static path
// makes no synchronous filesystem call of any kind — `fs.statSync` and the rest are not spied on.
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

describe('the static path makes no synchronous fs.existsSync call', () => {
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
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', publicDir: pub })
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

  it('serves an asset without a synchronous fs.existsSync call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/app.js', { 'Accept-Encoding': 'br, gzip' })

    // The response is what it always was.
    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBe('br')
    expect(res.body).toBe('BR_BYTES')
    // And nothing on the path stood still the event loop to find that out.
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('serves an asset with no compressed sibling without a synchronous fs.existsSync call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/plain.js', { 'Accept-Encoding': 'br, gzip' })

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.body).toBe('PLAIN')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('falls back to index.html for an SPA route without a synchronous fs.existsSync call', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/dashboard/view', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it('falls back to index.html for a missing asset without a synchronous fs.existsSync call', async () => {
    // A path under /assets/ that is not on disk falls back to the SPA's index.html, the same as
    // any other unknown route — the asset path is not a 404 on its own.
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/nope.js', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })


  // **An aborted request is an ordinary failure here** — the agent's idle timeout destroys it, and
  // so does a link that drops. The `res.on('close', ...)` listener is what keeps the read stream
  // from holding its file descriptor open, but a connection that closed *before* that listener was
  // registered has already fired its `close` event, and the listener never runs. The read stream
  // is then the only thing left holding the file — which is exactly what the listener prevents.
  //
  // The window is the last `await` before `createReadStream`, so the test holds that `await`
  // open and disconnects inside it: the stat is gated, the client is destroyed while the handler
  // is parked, and the handler is released only after the server has confirmed that the response
  // is closed. Nothing here depends on how fast the machine is.
  //
  // Mutation: drop the `if (res.destroyed) return` guard in `serveStatic`. The read stream is
  // opened on a response nobody is listening to, and the list below is no longer empty.
  it('does not open a read stream when the client goes away during the stat', async () => {
    // The server's own signal that the connection is gone: the response emits `close` when the
    // socket goes, and it is already destroyed by then.
    const httpServer = (server as unknown as { httpServer: http.Server }).httpServer
    const responseClosed = new Promise<void>((resolve) => {
      httpServer.once('request', (_req, res) => { res.once('close', () => resolve()) })
    })

    // The stat the static path makes, held open until the test releases it. Only paths under the
    // served directory are gated, so nothing else in the relay waits on it.
    const realStat = fs.promises.stat
    let releaseStat: () => void = () => {}
    const statGate = new Promise<void>((resolve) => { releaseStat = resolve })
    let statEntered: () => void = () => {}
    const statReached = new Promise<void>((resolve) => { statEntered = resolve })
    vi.spyOn(fs.promises, 'stat').mockImplementation(async (...args: Parameters<typeof fs.promises.stat>) => {
      if (String(args[0]).startsWith(pub)) {
        statEntered()
        await statGate
      }
      return realStat(...args)
    })

    // Every read stream opened while the request is in flight.
    const opened: string[] = []
    const realCreateReadStream = fs.createReadStream
    vi.spyOn(fs, 'createReadStream').mockImplementation(((p: fs.PathLike) => {
      opened.push(String(p))
      return realCreateReadStream(p)
    }) as unknown as typeof fs.createReadStream)

    // The client goes away while the handler is waiting on the filesystem.
    const req = http.request({ host: '127.0.0.1', port, path: '/assets/app.js' }, () => {})
    req.on('error', () => {})
    req.end()

    await statReached
    req.destroy()
    await responseClosed
    releaseStat()

    // The handler has nothing left to wait on, so a short settle is enough for it to reach the
    // guard. The disconnect above did not depend on this wait — it was already confirmed.
    await new Promise((r) => setTimeout(r, 50))

    expect(opened.filter((p) => p.startsWith(pub))).toEqual([])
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
