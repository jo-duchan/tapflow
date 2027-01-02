import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'

// The upload path's half of the guard `static-async-stat.test.ts` holds for the static path (#1289).
// `UploadedFiles.serve` awaits a stat before it opens the read stream, and registers the `res.on('close', ...)`
// listener that destroys the stream only after that. A client that disconnects during the stat has
// already fired `close`, so the listener never runs and the stream holds its descriptor for nothing.
// The handler checks `res.destroyed` before opening the stream; without a test of its own, that line
// could be dropped with the suite still green.
//
// Mutation: drop the `if (res.destroyed) return` guard in `UploadedFiles.serve`. The read stream is opened on a
// response nobody is listening to, and the list below is no longer empty.

describe('the upload path and a client that leaves during the stat', () => {
  let server: RelayServer
  let port: number
  let dbDir: string
  let root: string
  let uploadsDir: string
  let cookie: string

  beforeAll(() => {
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-upload-disconnect-db-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, 'u1@test.local', 'U', 'Admin', 'x')").run()
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'u1@test.local', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(dbDir, { recursive: true })
  })

  beforeEach(async () => {
    // Nested, because recordings go beside uploads (`<uploads>/../recordings`).
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-relay-upload-disconnect-'))
    uploadsDir = path.join(root, 'uploads')
    fs.mkdirSync(path.join(uploadsDir, 'builds'), { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, 'builds', 'app.zip'), 'ZIP_BYTES')
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('serves the file to a client that stays', async () => {
    // The guard must not refuse a live response: the positive control for the test below.
    const body = await new Promise<{ status: number; type?: string; body: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/uploads/builds/app.zip', headers: { Cookie: cookie } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'], body: Buffer.concat(chunks).toString() }))
      }).on('error', reject)
    })
    expect(body).toEqual({ status: 200, type: 'application/octet-stream', body: 'ZIP_BYTES' })
  })

  it('does not open a read stream when the client goes away during the stat', async () => {
    const httpServer = (server as unknown as { httpServer: http.Server }).httpServer
    const responseClosed = new Promise<void>((resolve) => {
      httpServer.once('request', (_req, res) => { res.once('close', () => resolve()) })
    })

    // The stat is held open until the test releases it, so the disconnect lands inside the window
    // instead of racing it. Only paths under the uploads directory are gated.
    const realStat = fs.promises.stat
    let releaseStat: () => void = () => {}
    const statGate = new Promise<void>((resolve) => { releaseStat = resolve })
    let statEntered: () => void = () => {}
    const statReached = new Promise<void>((resolve) => { statEntered = resolve })
    let statSettled: () => void = () => {}
    const statDone = new Promise<void>((resolve) => { statSettled = resolve })
    vi.spyOn(fs.promises, 'stat').mockImplementation(async (...args: Parameters<typeof fs.promises.stat>) => {
      if (!String(args[0]).startsWith(uploadsDir)) return realStat(...args)
      statEntered()
      await statGate
      try {
        return await realStat(...args)
      } finally {
        statSettled()
      }
    })

    const opened: string[] = []
    const realCreateReadStream = fs.createReadStream
    vi.spyOn(fs, 'createReadStream').mockImplementation(((p: fs.PathLike) => {
      opened.push(String(p))
      return realCreateReadStream(p)
    }) as unknown as typeof fs.createReadStream)

    const req = http.request({ host: '127.0.0.1', port, path: '/uploads/builds/app.zip', headers: { Cookie: cookie } }, () => {})
    req.on('error', () => {})
    req.end()

    await statReached
    req.destroy()
    await responseClosed
    releaseStat()

    // Once the real stat settles, the handler resumes on the microtask queue; a macrotask after it
    // runs only when the handler has reached the guard and returned (or opened the stream).
    await statDone
    await new Promise((r) => setImmediate(r))

    expect(opened.filter((p) => p.startsWith(uploadsDir))).toEqual([])
  })

  // `pipe` only unpipes its source when the destination goes, so the stream would keep its file open for good.
  //
  // Mutation: drop `res.on('close', () => { rs.destroy() })` in `UploadedFiles.serve`. The stream never closes.
  it('closes the file when the client goes away halfway through it', async () => {
    // More than the socket buffers hold, so the stream is still open when the client leaves.
    fs.writeFileSync(path.join(uploadsDir, 'builds', 'large.zip'), Buffer.alloc(32 * 1024 * 1024))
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
      const req = http.get({ host: '127.0.0.1', port, path: '/uploads/builds/large.zip', headers: { Cookie: cookie } }, (res) => {
        res.once('data', () => { req.destroy(); resolve() })
        res.on('error', () => {})
      })
      req.on('error', () => {})
    })

    expect(closed).not.toBeNull()
    await closed
    expect(ended).toBe(false)
  })
})
