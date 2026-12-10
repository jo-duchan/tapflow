import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { pngImage, JPEG_IMAGE, WEBP_LOSSY } from './imageFixtures'

// A comment is text, an image, or both (#1306). The dashboard already offered to post an image alone and the
// relay refused it with a 400 the dashboard reported as "try again". Mutations: restore the body-only check
// (the first case fails); accept any bytes as an image, or a signature with garbage behind it (the not-an-image cases store a broken picture); drop the unlink on the 400 (the leftover-file cases fail); count a refused image
// type as an attachment (the gif case stores an empty comment).

type Part = { name: string; filename?: string; contentType?: string; data: Buffer | string }

function post(port: number, parts: Part[], cookie: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const boundary = 'image-only'
  const chunks: Buffer[] = []
  for (const p of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"`
    if (p.filename) head += `; filename="${p.filename}"`
    head += '\r\n'
    if (p.contentType) head += `Content-Type: ${p.contentType}\r\n`
    chunks.push(Buffer.from(head + '\r\n'), Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data), Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  const body = Buffer.concat(chunks)
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1', port, path: '/api/v1/comments', method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length, Cookie: cookie },
      },
      (res) => {
        const out: Buffer[] = []
        res.on('data', (c: Buffer) => out.push(c))
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(out).toString() || '{}') }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

const png = (): Part => ({ name: 'attachment', filename: 'shot.png', contentType: 'image/png', data: pngImage(0x42) })

describe('POST /api/v1/comments: text, an image, or both', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let uploadsDir: string
  let buildId: string
  let cookie: string

  const stored = () => getDb().prepare('SELECT COUNT(*) AS n FROM comments').get() as { n: number }
  const leftover = () => {
    const dir = path.join(uploadsDir, 'comments')
    return fs.existsSync(dir) ? fs.readdirSync(dir) : []
  }

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comments-image-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    db.prepare(`INSERT INTO apps (name, platform) VALUES ('Coffee', 'ios')`).run()
    buildId = String(db.prepare(`
      INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path)
      VALUES (1, '1.0.0', '1', 'com.example.coffee', '/tmp/x.zip')
    `).run().lastInsertRowid)
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    getDb().prepare('DELETE FROM comment_attachments').run()
    getDb().prepare('DELETE FROM comments').run()
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comments-image-uploads-'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  it.each([
    ['no body field', [] as Part[]],
    ['a blank body', [{ name: 'body', data: '  \n ' }]],
  ])('stores an image with %s, its body empty', async (_name, bodyParts) => {
    const r = await post(port, [{ name: 'build_id', data: buildId }, ...bodyParts, png()], cookie)
    expect(r.status).toBe(201)
    expect(r.body.body).toBe('')
    const listed = await new Promise<{ body: string; attachments: unknown[] }[]>((resolve, reject) => {
      http.get({ hostname: '127.0.0.1', port, path: `/api/v1/comments?build_id=${buildId}`, headers: { Cookie: cookie } }, (res) => {
        const out: Buffer[] = []
        res.on('data', (c: Buffer) => out.push(c))
        res.on('end', () => resolve(JSON.parse(Buffer.concat(out).toString())))
      }).on('error', reject)
    })
    expect(listed).toHaveLength(1)
    expect(listed[0].body).toBe('')
    expect(listed[0].attachments).toHaveLength(1)
    expect(leftover()).toHaveLength(1)
  })

  it('still stores text alone', async () => {
    const r = await post(port, [{ name: 'build_id', data: buildId }, { name: 'body', data: '  looks off  ' }], cookie)
    expect(r.status).toBe(201)
    expect(r.body.body).toBe('looks off')
  })

  // Two uploads of the same type in the same millisecond shared a filename, so once deleting a comment removes its
  // file, deleting one comment could take the other's image with it (#1370 review).
  it('gives two images uploaded in the same millisecond different files', async () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1767225600000)
    try {
      const first = await post(port, [{ name: 'build_id', data: buildId }, png()], cookie)
      const second = await post(port, [{ name: 'build_id', data: buildId }, png()], cookie)
      expect(first.status).toBe(201)
      expect(second.status).toBe(201)
      expect(leftover()).toHaveLength(2)
    } finally {
      spy.mockRestore()
    }
  })

  it.each([
    ['nothing', [] as Part[]],
    ['a blank body', [{ name: 'body', data: '   ' }]],
    // Not an allowed type, so never saved: it must not stand in for the text.
    ['an image of a type it refuses', [{ name: 'attachment', filename: 'a.gif', contentType: 'image/gif', data: Buffer.alloc(64) }]],
  ])('refuses a comment with %s', async (_name, parts) => {
    const r = await post(port, [{ name: 'build_id', data: buildId }, ...parts], cookie)
    expect(r.status).toBe(400)
    expect(stored().n).toBe(0)
    expect(leftover()).toEqual([])
  })

  // A file of an allowed type whose bytes are not an image: stored, the whole comment would be a broken picture.
  it.each([
    ['empty', Buffer.alloc(0)],
    ['not an image', Buffer.alloc(64, 0x42)],
    // RIFF is a container: only its WEBP form is an image.
    ['a RIFF that is not WebP', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(52)])],
    // A signature is not an image (CodeRabbit on #1311): it must be whole behind it too.
    ['a PNG signature and garbage', Buffer.concat([pngImage().subarray(0, 8), Buffer.alloc(56, 0x42)])],
    ['a PNG cut short', pngImage().subarray(0, -12)],
  ])('refuses an image that is %s with no text, and does not keep it', async (_name, data) => {
    const bad: Part = { name: 'attachment', filename: 'bad.png', contentType: 'image/png', data }
    const r = await post(port, [{ name: 'build_id', data: buildId }, bad], cookie)
    expect(r.status).toBe(400)
    expect(stored().n).toBe(0)
    expect(leftover()).toEqual([])
  })

  // One attachment a comment: a second file part used to replace the first in the handler's state, leaving the
  // first written to disk with no row and nothing to remove it.
  it('keeps only the first of two images, and nothing else on disk', async () => {
    // Told apart by their bytes: file names come from the clock, so two parts in one millisecond share a name and the
    // count of files on disk alone passes by luck.
    const second: Part = { name: 'attachment', filename: 'second.png', contentType: 'image/png', data: pngImage(0x43) }
    const r = await post(port, [{ name: 'build_id', data: buildId }, png(), second], cookie)
    expect(r.status).toBe(201)
    const rows = getDb().prepare('SELECT file_path FROM comment_attachments').all() as { file_path: string }[]
    expect(rows).toHaveLength(1)
    expect(fs.readFileSync(rows[0].file_path)).toEqual(pngImage(0x42))
    expect(leftover()).toHaveLength(1)
  })

  it.each([
    ['JPEG', 'image/jpeg', JPEG_IMAGE],
    ['WebP', 'image/webp', WEBP_LOSSY],
  ])('stores a %s alone', async (_name, contentType, data) => {
    const r = await post(port, [{ name: 'build_id', data: buildId }, { name: 'attachment', filename: 'a', contentType, data }], cookie)
    expect(r.status).toBe(201)
    expect(leftover()).toHaveLength(1)
  })

  // With text the comment stands, and a file that is not an image is not kept beside it.
  it('stores text sent with a file that is not an image, without the file', async () => {
    const bad: Part = { name: 'attachment', filename: 'bad.png', contentType: 'image/png', data: Buffer.alloc(64, 0x42) }
    const r = await post(port, [{ name: 'build_id', data: buildId }, { name: 'body', data: 'hi' }, bad], cookie)
    expect(r.status).toBe(201)
    expect(r.body.body).toBe('hi')
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM comment_attachments').get()).toEqual({ n: 0 })
    expect(leftover()).toEqual([])
  })

  it('refuses a comment with no build, and does not keep its image', async () => {
    const r = await post(port, [{ name: 'body', data: 'hi' }, png()], cookie)
    expect(r.status).toBe(400)
    expect(stored().n).toBe(0)
    expect(leftover()).toEqual([])
  })
})
