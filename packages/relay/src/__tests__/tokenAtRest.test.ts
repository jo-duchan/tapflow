import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb, hashStoredTokens } from '../db'
import { signJwt } from '../middleware/auth'
import { hashToken } from '../lib/tokenHash'

// #1378 — an invitation and a password-reset token are stored as sha256(token), so a copied database
// file holds nothing that can be replayed. The raw token exists only in the link that is mailed or
// copied, and a lookup hashes what the link carries.
describe('invitation and reset tokens at rest', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string

  // `signJwt` reads the per-install secret from the database, so the cookie is built once the DB is up.
  let adminCookie: string

  const invite = (email: string) =>
    fetch(`http://localhost:${port}/api/v1/team/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({ email, role: 'QA' }),
    })

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-token-at-rest-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, 'admin@test.local', 'Admin', 'Admin', 'x')").run()
    db.prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (2, 'member@test.local', 'Member', 'QA', 'x')").run()
    adminCookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@test.local', role: 'Admin' })}`
    server = new RelayServer({ port: 0 })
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

    const verify = await fetch(`http://localhost:${port}/api/v1/invitations/verify?token=${token}`)
    expect(verify.status).toBe(200)
    expect(await verify.json()).toEqual({ role: 'QA' })
  })

  it('a password-reset row holds sha256 of the token, and the link still verifies', async () => {
    const res = await fetch(`http://localhost:${port}/api/v1/team/members/2/send-reset`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    })
    expect(res.status).toBe(200)
    const { token } = await res.json() as { token: string }

    const stored = getDb().prepare('SELECT token FROM password_reset_tokens WHERE user_id = 2').get() as { token: string }
    expect(stored.token).toBe(hashToken(token))
    expect(stored.token).not.toBe(token)

    const verify = await fetch(`http://localhost:${port}/api/v1/auth/reset-password/verify?token=${token}`)
    expect(verify.status).toBe(200)
  })

  it('a token the previous version stored raw is hashed in place, and the link already sent still works', async () => {
    const raw = 'invite-token-written-by-the-old-code'
    const db = getDb()
    db.prepare('DELETE FROM invitations').run()
    db.prepare('DELETE FROM password_reset_tokens').run()
    const id = db.prepare("INSERT INTO invitations (token, email, role, expires_at) VALUES (?, NULL, 'QA', datetime('now', '+1 day'))").run(raw).lastInsertRowid

    // An upgrade runs the step once; drop its marker and run it the way a database from the old code would.
    db.prepare("DELETE FROM _migrations WHERE name = '025_hash_invite_and_reset_tokens'").run()
    hashStoredTokens()

    expect(db.prepare('SELECT token FROM invitations WHERE id = ?').get(id)).toEqual({ token: hashToken(raw) })
    const verify = await fetch(`http://localhost:${port}/api/v1/invitations/verify?token=${raw}`)
    expect(verify.status).toBe(200)
  })

  it('a checkpoint that has not completed yet is retried on the next start without hashing the stored values twice', () => {
    const raw = 'token-written-by-the-old-code-before-a-failed-checkpoint'
    const db = getDb()
    db.prepare('DELETE FROM invitations').run()
    db.prepare('DELETE FROM password_reset_tokens').run()
    const id = db.prepare("INSERT INTO invitations (token, email, role, expires_at) VALUES (?, NULL, 'QA', datetime('now', '+1 day'))").run(raw).lastInsertRowid

    db.prepare("DELETE FROM _migrations WHERE name LIKE '025_%'").run()
    hashStoredTokens()
    expect(db.prepare('SELECT token FROM invitations WHERE id = ?').get(id)).toEqual({ token: hashToken(raw) })

    // The rewrite committed and the checkpoint did not. The next start must checkpoint the file again
    // and must not hash the value a second time, which would leave the link that was sent dead.
    db.prepare("DELETE FROM _migrations WHERE name = '025_hash_invite_and_reset_tokens_checkpointed'").run()
    hashStoredTokens()
    expect(db.prepare('SELECT token FROM invitations WHERE id = ?').get(id)).toEqual({ token: hashToken(raw) })
    expect(db.prepare("SELECT name FROM _migrations WHERE name = '025_hash_invite_and_reset_tokens_checkpointed'").get())
      .toEqual({ name: '025_hash_invite_and_reset_tokens_checkpointed' })
  })
})
