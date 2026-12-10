import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'

// `handleDownloadRecording` stats the file, sends the headers, then streams it. `.pipe()` does not forward a
// read error, so a file that becomes unreadable after the stat raised an unhandled 'error' and crashed the relay.
//
// Mutation: change `pipeline(fs.createReadStream(filePath), res, () => {})` back to
// `fs.createReadStream(filePath).pipe(res)`. The stream error is then unhandled and the first test fails.

function request(port: number, urlPath: string, cookie: string): Promise<{ status: number; body: string; aborted: boolean }> {
  return new Promise((resolve) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, headers: { Cookie: cookie } }, (res) => {
      const chunks: Buffer[] = []
      let aborted = false
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('aborted', () => { aborted = true })
      res.on('error', () => { aborted = true })
      res.on('close', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString(), aborted: aborted || !res.complete }))
    })
    req.on('error', () => resolve({ status: 0, body: '', aborted: true }))
    req.end()
  })
}

describe('a recording download whose file fails to read after the headers are sent', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number
  const cookie = () => `tapflow_token=${signJwt({ userId: 1, email: 'admin@test.local', role: 'Admin' })}`

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-recording-read-error-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (1, 'admin@test.local', 'Admin', 'x')").run()
    const uploadsDir = path.join(tmpDir, 'uploads')
    fs.mkdirSync(uploadsDir, { recursive: true })
    const recordingsDir = path.join(tmpDir, 'recordings')
    fs.mkdirSync(recordingsDir, { recursive: true })
    fs.writeFileSync(path.join(recordingsDir, 'a.webm'), 'webm')
    const expires = new Date(Date.now() + 3_600_000).toISOString().replace('T', ' ').slice(0, 19)
    getDb().prepare("INSERT INTO recordings (filename, file_size, mime, expires_at) VALUES ('a.webm', 4, 'video/webm', ?)").run(expires)
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as net.AddressInfo).port
  })
  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('closes that response and still answers the next request', async () => {
    const unhandled: unknown[] = []
    const onUncaught = (e: unknown) => { unhandled.push(e) }
    process.on('uncaughtException', onUncaught)

    // A stream that fails on its first read, which is after writeHead has already run.
    vi.spyOn(fs, 'createReadStream').mockImplementationOnce((() => new Readable({
      read() { this.destroy(Object.assign(new Error('EIO: read failed'), { code: 'EIO' })) },
    })) as unknown as typeof fs.createReadStream)

    const failed = await request(port, '/api/v1/recordings/a.webm', cookie())
    await new Promise((r) => setImmediate(r))
    process.off('uncaughtException', onUncaught)

    expect(failed.aborted).toBe(true)
    expect(unhandled).toEqual([])

    const next = await request(port, '/api/v1/recordings/a.webm', cookie())
    expect(next).toMatchObject({ status: 200, body: 'webm', aborted: false })
  })
})
