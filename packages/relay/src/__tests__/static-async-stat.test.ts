import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import net from 'net'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'

// The static and upload paths asked the filesystem with `fs.existsSync` — once for the file, and
// twice more when the precompressed siblings were probed. Every request paid for it, and the cost
// is the event loop standing still for the length of the call, while other requests wait.
//
// Both `fs.existsSync` and `fs.statSync` are spied on so neither synchronous stat call can return
// to `StaticFiles.serve` or `UploadedFiles.serve`. Directories are also tested on both paths: `fs.promises.stat`
// resolves for a directory, so `fileExists` must check `isFile()` or `createReadStream` fails with
// `EISDIR` after headers are sent.
//
// **Mutation:** putting an `fs.existsSync` or `fs.statSync` back on either path, or dropping
// `.isFile()` from `fileExists`, must fail this suite.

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

function rawGet(
  port: number,
  target: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\n${extra}Connection: close\r\n\r\n`)
    })
    const chunks: Buffer[] = []
    socket.on('data', (c) => chunks.push(c))
    socket.on('end', () => {
      const raw = Buffer.concat(chunks).toString()
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1] ?? 0)
      const split = raw.indexOf('\r\n\r\n')
      const body = split >= 0 ? raw.slice(split + 4) : ''
      resolve({ status, body })
    })
    socket.on('error', reject)
  })
}

/** Every synchronous `existsSync` or `statSync` call made while a request is in flight. */
function trackSyncFs(): { calls: string[] } {
  const calls: string[] = []
  const realExists = fs.existsSync
  vi.spyOn(fs, 'existsSync').mockImplementation((p: fs.PathLike) => {
    calls.push(String(p))
    return realExists(p)
  })
  const realStatSync = fs.statSync
  vi.spyOn(fs, 'statSync').mockImplementation(((...args: Parameters<typeof fs.statSync>) => {
    calls.push(String(args[0]))
    return realStatSync(...args)
  }) as typeof fs.statSync)
  return { calls }
}

describe('the static path makes no synchronous stat calls', () => {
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
    fs.mkdirSync(path.join(pub, 'sub'))
    fs.writeFileSync(path.join(pub, 'assets', 'app.js'), 'RAW_JS')
    fs.writeFileSync(path.join(pub, 'assets', 'app.js.br'), 'BR_BYTES')
    fs.writeFileSync(path.join(pub, 'assets', 'plain.js'), 'PLAIN')
    fs.writeFileSync(path.join(pub, 'sub', 'index.html'), 'SUB_INDEX_HTML')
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

  it('falls back to index.html for a missing asset without a synchronous stat call', async () => {
    // A path under /assets/ that is not on disk falls back to the SPA's index.html, the same as
    // any other unknown route — and the HTML fallback must revalidate, not be cached immutable.
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets/nope.js', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it.each(['/assets', '/assets/'])('falls back to root index.html when %s names an existing directory', async (reqPath) => {
    // Mutation: dropping `.isFile()` from `fileExists` makes `StaticFiles.serve` treat the directory as
    // a regular file, write 200, and fail `EISDIR` on `createReadStream` (resetting the connection).
    const sync = trackSyncFs()
    const res = await httpGet(port, reqPath, { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('INDEX_HTML')
    expect(res.headers['cache-control']).toBe('no-cache')
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })

  it.each(['/sub', '/sub/'])('serves nested index.html when %s names a directory that has one', async (reqPath) => {
    const sync = trackSyncFs()
    const res = await httpGet(port, reqPath, { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('SUB_INDEX_HTML')
    expect(res.headers['cache-control']).toBe('no-cache')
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
  // Mutation: drop the `if (res.destroyed) return` guard in `StaticFiles.serve`. The read stream is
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

  it('names the type by extension, and calls one it does not know HTML', async () => {
    fs.writeFileSync(path.join(pub, 'notes.unknown'), 'x')
    expect((await httpGet(port, '/assets/plain.js')).headers['content-type']).toBe('application/javascript')
    expect((await httpGet(port, '/notes.unknown')).headers['content-type']).toBe('text/html')
  })

  // `pipe` only unpipes its source when the destination goes, so the stream would keep its file open for good.
  //
  // Mutation: drop `res.on('close', () => { rs.destroy() })` in `StaticFiles.serve`. The stream never closes.
  it('closes the file when the client goes away halfway through it', async () => {
    // More than the socket buffers hold, so the stream is still open when the client leaves.
    fs.writeFileSync(path.join(pub, 'assets', 'large.js'), Buffer.alloc(32 * 1024 * 1024))
    const realCreateReadStream = fs.createReadStream
    let ended = false
    let closed: Promise<void> | null = null
    vi.spyOn(fs, 'createReadStream').mockImplementation(((p: fs.PathLike) => {
      const rs = realCreateReadStream(p)
      rs.once('end', () => { ended = true })
      closed = new Promise((resolve) => { rs.once('close', () => resolve()) })
      return rs
    }) as unknown as typeof fs.createReadStream)

    await new Promise<void>((resolve) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/assets/large.js' }, (res) => {
        res.once('data', () => { req.destroy(); resolve() })
        res.on('error', () => {})
      })
      req.on('error', () => {})
    })

    expect(closed).not.toBeNull()
    await closed
    expect(ended).toBe(false)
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

  it('answers 404 for an existing directory when no index.html exists', async () => {
    fs.rmSync(path.join(pub, 'index.html'))
    const sync = trackSyncFs()
    const res = await httpGet(port, '/assets', { 'Accept-Encoding': 'identity' })

    expect(res.status).toBe(404)
    expect(sync.calls.filter((p) => p.startsWith(pub))).toEqual([])
  })
})

describe('UploadedFiles.serve uses async stat with 404, directory rejection, and traversal containment', () => {
  const SECRET = 'OUTSIDE_UPLOADS_DIR'
  let server: RelayServer
  let port: number
  let dbDir: string
  let root: string
  let uploadsDir: string
  let cookie: string

  beforeAll(() => {
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-asyncupload-db-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, 'u1@test.local', 'U', 'Admin', 'x')").run()
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'u1@test.local', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(dbDir, { recursive: true })
  })

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-asyncupload-'))
    uploadsDir = path.join(root, 'uploads')
    fs.mkdirSync(path.join(uploadsDir, 'builds'), { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, 'builds', 'app.zip'), 'ZIP_BYTES')
    fs.writeFileSync(path.join(root, 'secret.txt'), SECRET)
    fs.mkdirSync(path.join(root, 'uploads-evil'))
    fs.writeFileSync(path.join(root, 'uploads-evil', 'secret.txt'), SECRET)
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('serves an uploaded file without synchronous stat calls', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/uploads/builds/app.zip', { Cookie: cookie })

    expect(res.status).toBe(200)
    expect(res.body).toBe('ZIP_BYTES')
    expect(sync.calls.filter((p) => p.startsWith(root))).toEqual([])
  })

  it('returns 404 for a missing uploaded file without synchronous stat calls', async () => {
    const sync = trackSyncFs()
    const res = await httpGet(port, '/uploads/builds/missing.zip', { Cookie: cookie })

    expect(res.status).toBe(404)
    expect(sync.calls.filter((p) => p.startsWith(root))).toEqual([])
  })

  it.each(['/uploads/builds', '/uploads/builds/'])('returns 404 for existing upload directory %s', async (reqPath) => {
    // Mutation: dropping `.isFile()` from `fileExists` writes 200 and aborts the socket on `EISDIR`.
    const sync = trackSyncFs()
    const res = await httpGet(port, reqPath, { Cookie: cookie })

    expect(res.status).toBe(404)
    expect(sync.calls.filter((p) => p.startsWith(root))).toEqual([])
  })

  it.each([
    ['above uploadsDir', '/uploads/../secret.txt'],
    ['nested climb above uploadsDir', '/uploads/builds/../../secret.txt'],
    ['sibling directory sharing uploadsDir prefix', '/uploads/../uploads-evil/secret.txt'],
  ])('refuses authenticated traversal %s with 403 and no synchronous stat calls', async (_label, target) => {
    const sync = trackSyncFs()
    const res = await rawGet(port, target, { Cookie: cookie })

    expect(res.status).toBe(403)
    expect(res.body).not.toContain(SECRET)
    expect(sync.calls.filter((p) => p.startsWith(root))).toEqual([])
  })
})
