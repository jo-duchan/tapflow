import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb, hashStoredTokens } from '../db'
import { signJwt } from '../middleware/auth'
import { hashToken } from '../lib/tokenHash'

// #1378 — an invitation and a password-reset token are stored as sha256(token), so the value in the
// database is not the one that accepts an invitation or resets a password. The raw token exists only
// in the link that is mailed or copied, and a lookup hashes what the link carries, so a link issued
// before the upgrade keeps working after the rows are rewritten.
describe('invitation and reset tokens at rest', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string

  // `signJwt` reads the per-install secret from the database, so the cookie is built once the DB is up.
  let adminCookie: string

  const invite = (email: string) =>
    fetch(`http://127.0.0.1:${port}/api/v1/team/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ email, role: 'QA' }),
    })

  const accept = (token: string, password: string) => {
    const boundary = 'token-at-rest-boundary'
    const body = [`--${boundary}\r\nContent-Disposition: form-data; name="token"\r\n\r\n${token}\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="password"\r\n\r\n${password}\r\n`,
      `--${boundary}--\r\n`].join('')
    return fetch(`http://127.0.0.1:${port}/api/v1/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
    })
  }

  const resetPassword = (token: string, password: string) =>
    fetch(`http://127.0.0.1:${port}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password }),
    })

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-token-at-rest-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, 'admin@test.local', 'Admin', 'Admin', 'x')").run()
    db.prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (2, 'member@test.local', 'Member', 'QA', 'x')").run()
    adminCookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@test.local', role: 'Admin' })}`
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1' })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('an invitation row holds sha256 of the token, and the link still verifies', async () => {
    const res = await invite('invited@test.local')
    expect(res.status).toBe(201)
    const { token } = await res.json() as { token: string }

    const stored = getDb().prepare('SELECT token FROM invitations WHERE email = ?').get('invited@test.local') as { token: string }
    expect(stored.token).toBe(hashToken(token))
    expect(stored.token).not.toBe(token)

    const verify = await fetch(`http://127.0.0.1:${port}/api/v1/invitations/verify?token=${token}`)
    expect(verify.status).toBe(200)
    expect(await verify.json()).toEqual({ role: 'QA' })
  })

  it('accepting an invitation completes the flow with the token from the link', async () => {
    const res = await invite('joiner@test.local')
    const { token } = await res.json() as { token: string }

    const accepted = await accept(token, 'password123')
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ ok: true })
    expect(getDb().prepare('SELECT role FROM users WHERE email = ?').get('joiner@test.local')).toEqual({ role: 'QA' })
    expect(getDb().prepare('SELECT used_at FROM invitations WHERE email = ?').get('joiner@test.local')).not.toEqual({ used_at: null })
  })

  it('an invitation stored raw by the previous version is hashed in place, and its link still accepts', async () => {
    const raw = 'invite-token-written-by-the-old-code'
    const db = getDb()
    const id = db.prepare("INSERT INTO invitations (token, email, role, expires_at) VALUES (?, 'legacy@test.local', 'QA', datetime('now', '+1 day'))").run(raw).lastInsertRowid

    // An upgrade runs the rewrite once; drop its marker and run it the way a database from the old code would.
    db.prepare('DELETE FROM _migrations WHERE name = ?').run('hash_invite_and_reset_tokens')
    hashStoredTokens()

    expect(db.prepare('SELECT token FROM invitations WHERE id = ?').get(id)).toEqual({ token: hashToken(raw) })
    const accepted = await accept(raw, 'password123')
    expect(accepted.status).toBe(200)
    expect(db.prepare('SELECT role FROM users WHERE email = ?').get('legacy@test.local')).toEqual({ role: 'QA' })
  })

  it('a password-reset row holds sha256 of the token, and resetting with the link works', async () => {
    const before = getDb().prepare('SELECT password_hash FROM users WHERE id = 2').get()
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/team/members/2/send-reset`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    })
    expect(res.status).toBe(200)
    const { token } = await res.json() as { token: string }

    const stored = getDb().prepare('SELECT token FROM password_reset_tokens WHERE user_id = 2 ORDER BY id DESC LIMIT 1').get() as { token: string }
    expect(stored.token).toBe(hashToken(token))
    expect(stored.token).not.toBe(token)

    const done = await resetPassword(token, 'a-new-password-1')
    expect(done.status).toBe(200)
    expect(getDb().prepare('SELECT password_hash FROM users WHERE id = 2').get()).not.toEqual(before)
  })

  it('a reset token stored raw by the previous version is hashed in place, and its link still resets', async () => {
    const raw = 'reset-token-written-by-the-old-code'
    const db = getDb()
    db.prepare('DELETE FROM password_reset_tokens').run()
    // The member, not the Admin: a session is bound to its user's password (`pwv`), so resetting user 1 would
    // turn `adminCookie` away from any test that runs after this one.
    const before = db.prepare('SELECT password_hash FROM users WHERE id = 2').get()
    const id = db.prepare("INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES (2, ?, datetime('now', '+1 hour'))").run(raw).lastInsertRowid

    db.prepare('DELETE FROM _migrations WHERE name = ?').run('hash_invite_and_reset_tokens')
    hashStoredTokens()

    expect(db.prepare('SELECT token FROM password_reset_tokens WHERE id = ?').get(id)).toEqual({ token: hashToken(raw) })
    const done = await resetPassword(raw, 'another-password-1')
    expect(done.status).toBe(200)
    expect(db.prepare('SELECT password_hash FROM users WHERE id = 2').get()).not.toEqual(before)
  })
})
