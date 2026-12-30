import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt, hashPat } from '../middleware/auth'

// #1065: the MCP server uploads a finished recording with the API token it drives the device
// with. The route took the dashboard cookie only, so that upload got a 401. A `view` token is
// the scope that already lets it watch the screen live; a token without it is still refused,
// and listing or downloading a recording stays cookie-only.
const VIEW_PAT = 'tflw_pat_recording_view'
const WRITE_PAT = 'tflw_pat_recording_write'

function upload(port: number, headers: Record<string, string>): Promise<{ status: number; body: { url?: string; error?: string } }> {
  const boundary = 'rec-pat'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.mp4"\r\nContent-Type: video/mp4\r\n\r\n`),
    Buffer.alloc(64, 1),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1', port, path: '/api/v1/recordings/upload?sessionId=s1', method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length, ...headers },
      },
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

describe('POST /api/v1/recordings/upload auth', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let uploadsDir: string

  beforeAll(() => {
    process.env.TAPFLOW_MIN_FREE_DISK_BYTES = '0'
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-rec-pat-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    db.prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('agent@example.com', 'Agent', 'Developer', makePasswordHash('password123'))
    db.prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (2, ?, ?, ?)')
      .run('mcp', hashPat(VIEW_PAT), 'view')
    db.prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (2, ?, ?, ?)')
      .run('ci', hashPat(WRITE_PAT), 'builds:write')
  })

  afterAll(() => {
    closeDb()
    delete process.env.TAPFLOW_MIN_FREE_DISK_BYTES
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-rec-pat-uploads-')), 'uploads')
    fs.mkdirSync(uploadsDir)
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(path.dirname(uploadsDir), { recursive: true, force: true })
  })

  it('accepts a view API token and attributes the recording to its owner', async () => {
    const r = await upload(port, { Authorization: `Bearer ${VIEW_PAT}` })
    expect(r.status).toBe(200)
    expect(r.body.url).toMatch(/^\/api\/v1\/recordings\/.+\.mp4$/)
    const row = getDb().prepare('SELECT uploader_id, mime, session_id FROM recordings ORDER BY id DESC LIMIT 1')
      .get() as { uploader_id: number; mime: string; session_id: string }
    expect(row).toEqual({ uploader_id: 2, mime: 'video/mp4', session_id: 's1' })
  })

  it('refuses a token without the view scope with 403, and keeps nothing', async () => {
    const before = (getDb().prepare('SELECT COUNT(*) AS n FROM recordings').get() as { n: number }).n
    const r = await upload(port, { Authorization: `Bearer ${WRITE_PAT}` })
    expect(r.status).toBe(403)
    expect((getDb().prepare('SELECT COUNT(*) AS n FROM recordings').get() as { n: number }).n).toBe(before)
  })

  it('refuses an unknown token and no credentials with 401', async () => {
    expect((await upload(port, { Authorization: 'Bearer tflw_pat_unknown' })).status).toBe(401)
    expect((await upload(port, {})).status).toBe(401)
  })

  it('still accepts the dashboard cookie', async () => {
    const cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
    const r = await upload(port, { Cookie: cookie })
    expect(r.status).toBe(200)
  })
})
