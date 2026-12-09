import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'

// #1368 — a recording upload with an unknown buildId returned 500 and left the file on disk:
// the INSERT failed on the builds foreign key, and the catch answered without removing the file.
// A non-numeric buildId was stored as NULL instead of being rejected.
function multipartBody(boundary: string, parts: { name: string; filename?: string; contentType?: string; data: Buffer | string }[]): Buffer {
  const chunks: Buffer[] = []
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    let disp = `Content-Disposition: form-data; name="${p.name}"`
    if (p.filename) disp += `; filename="${p.filename}"`
    chunks.push(Buffer.from(disp + '\r\n'))
    if (p.contentType) chunks.push(Buffer.from(`Content-Type: ${p.contentType}\r\n`))
    chunks.push(Buffer.from('\r\n'))
    chunks.push(Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data))
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return Buffer.concat(chunks)
}

function httpPostMultipart(port: number, urlPath: string, body: Buffer, boundary: string, cookie: string): Promise<{ status: number; body: { error?: string; url?: string } }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length, Cookie: cookie } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

describe('recording upload buildId validation (#1368)', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let uploadsDir: string
  let cookie: string
  let buildId: number

  const recordingsDir = () => path.join(uploadsDir, '..', 'recordings')
  const recordingRows = () => (getDb().prepare('SELECT COUNT(*) AS n FROM recordings').get() as { n: number }).n
  const onDisk = () => (fs.existsSync(recordingsDir()) ? fs.readdirSync(recordingsDir()) : [])
  const upload = (query: string) => {
    const boundary = 'rec-bid'
    const body = multipartBody(boundary, [{ name: 'file', filename: 'r.webm', contentType: 'video/webm', data: Buffer.alloc(100, 1) }])
    return httpPostMultipart(port, `/api/v1/recordings/upload${query}`, body, boundary, cookie)
  }

  beforeAll(() => {
    // /tmp here is a small tmpfs: the relay's 1 GiB free-space floor would refuse every write
    // with 507. The floor itself is covered by upload-limits.test.ts; this file tests buildId
    // validation, so it opts out of the floor.
    process.env.TAPFLOW_MIN_FREE_DISK_BYTES = '0'
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-rec-bid-test-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
    getDb().prepare("INSERT INTO apps (name, platform) VALUES ('Test', 'ios')").run()
    buildId = Number(getDb().prepare("INSERT INTO builds (app_id, file_path) VALUES (1, 'test.app.zip')").run().lastInsertRowid)
  })

  afterAll(() => {
    closeDb()
    delete process.env.TAPFLOW_MIN_FREE_DISK_BYTES
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-uploads-')), 'uploads')
    fs.mkdirSync(uploadsDir)
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(path.dirname(uploadsDir), { recursive: true, force: true })
  })

  it('non-integer buildId → 400, no file kept and no row', async () => {
    const before = recordingRows()
    const r = await upload('?buildId=abc')
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('Invalid buildId')
    expect(onDisk()).toEqual([])
    expect(recordingRows()).toBe(before)
  })

  it('fractional buildId → 400', async () => {
    const before = recordingRows()
    const r = await upload('?buildId=1.5')
    expect(r.status).toBe(400)
    expect(onDisk()).toEqual([])
    expect(recordingRows()).toBe(before)
  })

  it('negative buildId → 400, no file kept and no row', async () => {
    const before = recordingRows()
    const r = await upload('?buildId=-1')
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('Invalid buildId')
    expect(onDisk()).toEqual([])
    expect(recordingRows()).toBe(before)
  })

  it('buildId 0 continues to the lookup → 404 (no build with id 0)', async () => {
    const before = recordingRows()
    const r = await upload('?buildId=0')
    expect(r.status).toBe(404)
    expect(r.body.error).toBe('Build not found')
    expect(onDisk()).toEqual([])
    expect(recordingRows()).toBe(before)
  })

  it('unknown integer buildId → 404, no file kept and no row', async () => {
    const before = recordingRows()
    const r = await upload('?buildId=999999')
    expect(r.status).toBe(404)
    expect(r.body.error).toBe('Build not found')
    expect(onDisk()).toEqual([])
    expect(recordingRows()).toBe(before)
  })

  it('known buildId → 200 and the row names the build', async () => {
    const r = await upload(`?buildId=${buildId}`)
    expect(r.status).toBe(200)
    expect(onDisk()).toHaveLength(1)
    const row = getDb().prepare('SELECT build_id FROM recordings ORDER BY id DESC LIMIT 1').get() as { build_id: number }
    expect(row.build_id).toBe(buildId)
  })

  it('no buildId → 200 with a NULL build_id (existing behaviour)', async () => {
    const r = await upload('')
    expect(r.status).toBe(200)
    expect(onDisk()).toHaveLength(1)
    const row = getDb().prepare('SELECT build_id FROM recordings ORDER BY id DESC LIMIT 1').get() as { build_id: number | null }
    expect(row.build_id).toBeNull()
  })
})
