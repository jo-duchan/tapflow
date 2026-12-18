import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'
import { makePasswordHash } from '../lib/adminAccount'
import { handleDeleteMember } from '../api/team'

// #1327 — removing a member who uploaded a build or a recording, or wrote a comment, failed on the foreign
// keys and the member stayed. Builds and recordings keep their rows with no uploader; comments move to the one
// hidden "Removed member" row, because `comments.author_id` is NOT NULL and the table cannot be rebuilt.

const ADMIN = 1
const MEMBER = 2
const OTHER = 3

describe('removing a member who owns content', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number
  // A session is bound to its user's password hash (`pwv`), so the cookie is signed after each test's users exist.
  let admin: { cookie: string }
  const url = (p: string) => `http://127.0.0.1:${port}${p}`
  const remove = (id: number | string) => fetch(url(`/api/v1/team/members/${id}`), { method: 'DELETE', headers: admin })
  const placeholders = () => getDb().prepare('SELECT id, email, display_name, role, password_hash FROM users WHERE placeholder = 1').all() as
    { id: number; email: string; display_name: string; role: string; password_hash: string | null }[]

  let buildId: number

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-remove-member-'))
    initDb(path.join(tmpDir, 'test.db'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir: path.join(tmpDir, 'uploads') })
    await server.start()
    port = (server.address() as { port: number }).port
  })
  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    const db = getDb()
    db.prepare('DROP TRIGGER IF EXISTS refuse_user_delete').run()
    for (const t of ['comment_attachments', 'comments', 'recordings', 'flow_runs', 'builds', 'apps', 'device_favourites', 'personal_access_tokens', 'users']) {
      db.prepare(`DELETE FROM ${t}`).run()
    }
    const insertUser = db.prepare('INSERT INTO users (id, email, display_name, role, password_hash) VALUES (?, ?, ?, ?, ?)')
    insertUser.run(ADMIN, 'admin@test.local', 'Admin', 'Admin', makePasswordHash('admin-password'))
    insertUser.run(MEMBER, 'member@test.local', 'Member', 'QA', makePasswordHash('member-password'))
    insertUser.run(OTHER, 'other@test.local', 'Other', 'QA', makePasswordHash('other-password'))
    admin = { cookie: `tapflow_token=${signJwt({ userId: ADMIN, email: 'admin@test.local', role: 'Admin' })}` }
    const appId = db.prepare("INSERT INTO apps (name, platform) VALUES ('Demo', 'ios')").run().lastInsertRowid
    buildId = Number(db.prepare("INSERT INTO builds (id, app_id, file_path, uploader_id, platform) VALUES ((SELECT high_water FROM build_id_high_water WHERE only = 1) + 1, ?, '/nowhere/demo.app.zip', ?, 'ios')").run(appId, MEMBER).lastInsertRowid)
  })

  const addComment = (author: number, body: string) => {
    const db = getDb()
    const id = Number(db.prepare('INSERT INTO comments (build_id, author_id, body) VALUES (?, ?, ?)').run(buildId, author, body).lastInsertRowid)
    db.prepare("INSERT INTO comment_attachments (comment_id, file_path, mime, size) VALUES (?, ?, 'image/png', 4)").run(id, `/data/uploads/comments/${body}.png`)
    return id
  }
  const listComments = async () => {
    const res = await fetch(url(`/api/v1/comments?build_id=${buildId}`), { headers: admin })
    expect(res.status).toBe(200)
    return await res.json() as { id: number; body: string; author: string; attachments: { file_path: string }[] }[]
  }

  it('a member who uploaded a build is removed, and the build stays with no uploader', async () => {
    expect((await remove(MEMBER)).status).toBe(204)
    expect(getDb().prepare('SELECT id FROM users WHERE id = ?').get(MEMBER)).toBeUndefined()
    expect(getDb().prepare('SELECT uploader_id FROM builds WHERE id = ?').get(buildId)).toEqual({ uploader_id: null })

    const res = await fetch(url('/api/v1/builds'), { headers: admin })
    const { items } = await res.json() as { items: { id: number; uploader: string | null }[] }
    expect(items.find((b) => b.id === buildId)?.uploader).toBeNull()
  })

  it('a member who uploaded a recording is removed, and the recording stays with no uploader', async () => {
    const rec = getDb().prepare("INSERT INTO recordings (filename, file_size, mime, expires_at, uploader_id) VALUES ('r.webm', 4, 'video/webm', datetime('now', '+1 day'), ?)").run(MEMBER).lastInsertRowid
    expect((await remove(MEMBER)).status).toBe(204)
    expect(getDb().prepare('SELECT uploader_id FROM recordings WHERE id = ?').get(rec)).toEqual({ uploader_id: null })
  })

  it('a removed member\'s comments stay, with their images, under "Removed member"', async () => {
    const commentId = addComment(MEMBER, 'crash')
    expect((await remove(MEMBER)).status).toBe(204)

    const [stand] = placeholders()
    expect(getDb().prepare('SELECT author_id FROM comments WHERE id = ?').get(commentId)).toEqual({ author_id: stand.id })
    const comments = await listComments()
    expect(comments).toHaveLength(1)
    expect(comments[0]).toMatchObject({ id: commentId, body: 'crash', author: 'Removed member' })
    expect(comments[0].attachments).toEqual([expect.objectContaining({ file_path: '/uploads/comments/crash.png' })])
  })

  it('a member with every kind of content is removed in one go', async () => {
    const db = getDb()
    addComment(MEMBER, 'note')
    db.prepare("INSERT INTO recordings (filename, file_size, mime, expires_at, uploader_id) VALUES ('r.webm', 4, 'video/webm', datetime('now', '+1 day'), ?)").run(MEMBER)
    db.prepare("INSERT INTO personal_access_tokens (user_id, name, token_hash) VALUES (?, 'ci', 'h')").run(MEMBER)
    db.prepare("INSERT INTO device_favourites (user_id, agent_key, device_id) VALUES (?, 'mac', 'sim-1')").run(MEMBER)
    db.prepare("INSERT INTO flow_runs (id, holder_client, flows_json, flows_total, created_by) VALUES ('run-1', 'c', '[]', 0, ?)").run(MEMBER)

    expect((await remove(MEMBER)).status).toBe(204)
    expect(db.prepare('SELECT COUNT(*) AS n FROM personal_access_tokens WHERE user_id = ?').get(MEMBER)).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM device_favourites WHERE user_id = ?').get(MEMBER)).toEqual({ n: 0 })
    expect(db.prepare("SELECT created_by FROM flow_runs WHERE id = 'run-1'").get()).toEqual({ created_by: null })
    expect(db.prepare('SELECT COUNT(*) AS n FROM comments WHERE author_id = ?').get(MEMBER)).toEqual({ n: 0 })
  })

  it('two removed members share one hidden row', async () => {
    const a = addComment(MEMBER, 'first')
    const b = addComment(OTHER, 'second')
    expect((await remove(MEMBER)).status).toBe(204)
    expect((await remove(OTHER)).status).toBe(204)

    const rows = placeholders()
    expect(rows).toHaveLength(1)
    const authors = getDb().prepare('SELECT author_id FROM comments WHERE id IN (?, ?)').all(a, b)
    expect(authors).toEqual([{ author_id: rows[0].id }, { author_id: rows[0].id }])
  })

  it('removing a member with no comments creates no hidden row', async () => {
    getDb().prepare('UPDATE builds SET uploader_id = NULL').run()
    expect((await remove(MEMBER)).status).toBe(204)
    expect(placeholders()).toHaveLength(0)
  })

  it('a removal that fails part-way changes nothing', async () => {
    const commentId = addComment(MEMBER, 'kept')
    getDb().prepare(`CREATE TRIGGER refuse_user_delete BEFORE DELETE ON users WHEN OLD.id = ${MEMBER}
      BEGIN SELECT RAISE(ABORT, 'refused by test'); END`).run()

    expect((await remove(MEMBER)).status).toBe(500)
    const db = getDb()
    expect(db.prepare('SELECT id FROM users WHERE id = ?').get(MEMBER)).toEqual({ id: MEMBER })
    expect(db.prepare('SELECT uploader_id FROM builds WHERE id = ?').get(buildId)).toEqual({ uploader_id: MEMBER })
    expect(db.prepare('SELECT author_id FROM comments WHERE id = ?').get(commentId)).toEqual({ author_id: MEMBER })
    expect(placeholders()).toHaveLength(0)
  })

  it('an account that already holds a removed-member-looking address is never used as the hidden row', async () => {
    // An Admin can invite any address, so one shaped like the hidden row's may belong to a real person.
    getDb().prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (4, 'removed-member@tapflow.invalid', 'Real', 'QA', 'x')").run()
    const theirs = addComment(4, 'theirs')
    addComment(MEMBER, 'mine')

    expect((await remove(MEMBER)).status).toBe(204)
    const [stand] = placeholders()
    expect(stand.id).not.toBe(4)
    expect(getDb().prepare('SELECT author_id FROM comments WHERE id = ?').get(theirs)).toEqual({ author_id: 4 })
  })

  describe('the hidden row is not a member', () => {
    let standId: number
    beforeEach(async () => {
      addComment(MEMBER, 'c')
      expect((await remove(MEMBER)).status).toBe(204)
      standId = placeholders()[0].id
    })

    it('is not in the team list', async () => {
      const res = await fetch(url('/api/v1/team/members'), { headers: admin })
      const members = await res.json() as { id: number }[]
      expect(members.map((m) => m.id).sort()).toEqual([ADMIN, OTHER])
    })

    it('cannot have its role changed', async () => {
      const res = await fetch(url(`/api/v1/team/members/${standId}`), {
        method: 'PATCH', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'Admin' }),
      })
      expect(res.status).toBe(404)
      expect(placeholders()[0].role).toBe('Viewer')
    })

    it('cannot be removed', async () => {
      expect((await remove(standId)).status).toBe(404)
      expect(placeholders()).toHaveLength(1)
    })

    it('cannot be sent a password reset link', async () => {
      const res = await fetch(url(`/api/v1/team/members/${standId}/send-reset`), { method: 'POST', headers: admin })
      expect(res.status).toBe(404)
      expect(getDb().prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get()).toEqual({ n: 0 })
    })

    it('has no password, so it cannot sign in', async () => {
      const [stand] = placeholders()
      expect(stand).toMatchObject({ display_name: 'Removed member', role: 'Viewer', password_hash: null })
      const res = await fetch(url('/api/v1/auth/login'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: stand.email, password: 'anything-at-all' }),
      })
      expect(res.status).toBe(401)
      expect(res.headers.get('set-cookie')).toBeNull()
    })

    it('the schema holds at most one', () => {
      expect(() => getDb().prepare("INSERT INTO users (email, role, placeholder) VALUES ('x@tapflow.invalid', 'Viewer', 1)").run())
        .toThrow(/UNIQUE/)
    })
  })

  it('removing yourself and an unknown id are refused as before', async () => {
    expect((await remove(ADMIN)).status).toBe(400)
    expect((await remove(999)).status).toBe(404)
    expect((await remove('abc')).status).toBe(404)
  })

  it('removing yourself is refused however the id is written', async () => {
    // Number('0x1') and Number('01') are 1; the self check used to compare the raw text.
    for (const spelled of ['0x1', '01', '1.0']) expect((await remove(spelled)).status).toBe(400)
    expect(getDb().prepare('SELECT id FROM users WHERE id = ?').get(ADMIN)).toEqual({ id: ADMIN })
  })

  describe('what runs after the database', () => {
    // The relay closes the member's sockets and seals their capture in the callback, so it must run only once the
    // removal has committed — a failed one would otherwise sign out a member who is still on the team.
    let side: http.Server
    let sidePort: number
    const changed = vi.fn()
    beforeAll(async () => {
      side = http.createServer((req, res) => {
        try {
          handleDeleteMember(req, res, { id: (req.url ?? '').split('/').pop() ?? '' }, changed)
        } catch {
          res.writeHead(500).end()
        }
      })
      await new Promise<void>((resolve) => side.listen(0, '127.0.0.1', resolve))
      sidePort = (side.address() as { port: number }).port
    })
    afterAll(async () => { await new Promise((resolve) => side.close(resolve)) })
    beforeEach(() => { changed.mockClear() })
    const removeVia = (id: number) => fetch(`http://127.0.0.1:${sidePort}/${id}`, { method: 'DELETE', headers: admin })

    it('a removal that fails does not report an auth change', async () => {
      getDb().prepare(`CREATE TRIGGER refuse_user_delete BEFORE DELETE ON users WHEN OLD.id = ${MEMBER}
        BEGIN SELECT RAISE(ABORT, 'refused by test'); END`).run()
      expect((await removeVia(MEMBER)).status).toBe(500)
      expect(changed).not.toHaveBeenCalled()
    })

    it('a removal that commits reports the member it removed', async () => {
      expect((await removeVia(MEMBER)).status).toBe(204)
      expect(changed).toHaveBeenCalledWith({ userId: MEMBER })
    })
  })

  it('the placeholder column refuses anything but 0 and 1', () => {
    expect(() => getDb().prepare("INSERT INTO users (email, role, placeholder) VALUES ('y@test.local', 'QA', 2)").run()).toThrow(/CHECK/)
    expect(getDb().prepare('SELECT placeholder FROM users WHERE id = ?').get(ADMIN)).toEqual({ placeholder: 0 })
  })
})
