import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { deleteBuildsWithDependents } from '../lib/buildDeletion'
import { pngImage } from './imageFixtures'

// A comment's image used to stay on disk when the comment or its build went, and stayed downloadable at
// its /uploads URL by anyone with the link (#1370). Mutations: drop the unlink in handleDeleteComment (the
// first case fails); drop it in deleteBuildsWithDependents (the second case fails).

function request(
  port: number,
  method: string,
  urlPath: string,
  cookie: string,
  body?: Buffer,
  contentType?: string,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: { Cookie: cookie, ...(body ? { 'Content-Type': contentType!, 'Content-Length': body.length } : {}) },
      },
      (res) => {
        const out: Buffer[] = []
        res.on('data', (c: Buffer) => out.push(c))
        res.on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(out).toString() }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

function postComment(port: number, cookie: string, buildId: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const boundary = 'attachment-deletion'
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="build_id"\r\n\r\n${buildId}\r\n` +
    `--${boundary}\r\nContent-Disposition: form-data; name="attachment"; filename="shot.png"\r\nContent-Type: image/png\r\n\r\n`
  const body = Buffer.concat([
    Buffer.from(head),
    pngImage(0x42),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return request(port, 'POST', '/api/v1/comments', cookie, body, `multipart/form-data; boundary=${boundary}`)
    .then((r) => ({ status: r.status, body: JSON.parse(r.text || '{}') as Record<string, unknown> }))
}

describe('a comment image is deleted with its comment or build (#1370)', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let uploadsDir: string
  let buildId: string
  let cookie: string

  const attachmentPath = (): string => {
    const row = getDb().prepare('SELECT file_path FROM comment_attachments ORDER BY id DESC LIMIT 1').get() as { file_path: string } | undefined
    return row?.file_path ?? ''
  }
  const commentId = (): string => {
    const row = getDb().prepare('SELECT id FROM comments ORDER BY id DESC LIMIT 1').get() as { id: number } | undefined
    return String(row?.id ?? '')
  }
  const urlFor = (filePath: string): string => `/uploads/comments/${path.basename(filePath)}`

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comment-attachment-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    db.prepare(`INSERT INTO apps (name, platform) VALUES ('Coffee', 'ios')`).run()
    buildId = String(db.prepare(`
      INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path)
      VALUES (1, '1.0.0', '1', 'com.example.coffee', ?)
    `).run(path.join(tmpDir, 'build.zip')).lastInsertRowid)
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comment-attachment-uploads-'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    getDb().prepare('DELETE FROM comment_attachments').run()
    getDb().prepare('DELETE FROM comments').run()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  it('removes the file when the comment is deleted', async () => {
    const created = await postComment(port, cookie, buildId)
    expect(created.status).toBe(201)

    const file = attachmentPath()
    expect(fs.existsSync(file)).toBe(true)
    expect((await request(port, 'GET', urlFor(file), cookie)).status).toBe(200)

    const deleted = await request(port, 'DELETE', `/api/v1/comments/${commentId()}`, cookie)
    expect(deleted.status).toBe(204)

    expect(fs.existsSync(file)).toBe(false)
    expect((await request(port, 'GET', urlFor(file), cookie)).status).toBe(404)
  })

  it('removes the file when the build is deleted', async () => {
    const created = await postComment(port, cookie, buildId)
    expect(created.status).toBe(201)

    const file = attachmentPath()
    expect(fs.existsSync(file)).toBe(true)

    deleteBuildsWithDependents([Number(buildId)], {
      uploadsDir,
      recordingsDir: path.join(tmpDir, 'recordings'),
      runScreenshotsDir: path.join(tmpDir, 'screenshots'),
      runVideosDir: path.join(tmpDir, 'videos'),
    })

    expect(fs.existsSync(file)).toBe(false)
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM comment_attachments').get()).toEqual({ n: 0 })
  })
})
