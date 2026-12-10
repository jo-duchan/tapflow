import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../lib/adminAccount'
import { signJwt } from '../middleware/auth'
import { makeAppTarGz } from './helpers/tarFixture'
import { assertArchiveTools } from './helpers/archivePrereqs'

// A build upload is authorised when it starts and inserts its row when the body has arrived, so its uploader
// can be removed in between — which #1327 made possible for anyone who has uploaded before. The insert then
// fails on the uploader foreign key inside busboy's async `finish` listener, where an uncaught throw is an
// unhandled rejection and the CLI exits the relay on one. It is answered with 500 and the file removed.
//
// The removal is made to land at the last moment by a trigger on the insert, so the test needs no timing.
// Mutation: drop the try/catch around the insert transaction → the run reports an unhandled error.

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.removed</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>`

describe('a build upload whose uploader is removed before it finishes', () => {
  let tmpDir: string
  let uploadsDir: string
  let server: RelayServer
  let port: number

  beforeAll(async () => {
    assertArchiveTools(['tar'])
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-upload-removed-'))
    uploadsDir = path.join(tmpDir, 'uploads')
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (2, 'qa@test.local', 'QA', 'QA', ?)").run(makePasswordHash('qa-password'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })
  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('is answered with 500, leaves no file, and the relay keeps serving', async () => {
    const cookie = `tapflow_token=${signJwt({ userId: 2, email: 'qa@test.local', role: 'QA' })}`
    getDb().prepare(`CREATE TRIGGER remove_uploader BEFORE INSERT ON builds
      BEGIN DELETE FROM users WHERE id = NEW.uploader_id; END`).run()

    const tar = fs.readFileSync(makeAppTarGz(tmpDir, 'Removed', plist))
    const body = Buffer.concat([
      Buffer.from('--B\r\nContent-Disposition: form-data; name="file"; filename="Removed.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n'),
      tar,
      Buffer.from('\r\n--B--\r\n'),
    ])
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/builds`, {
      method: 'POST', headers: { cookie, 'Content-Type': 'multipart/form-data; boundary=B' }, body,
    })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Could not save the build' })

    expect(getDb().prepare('SELECT COUNT(*) AS n FROM builds').get()).toEqual({ n: 0 })
    const stored = path.join(uploadsDir, 'builds')
    expect(fs.existsSync(stored) ? fs.readdirSync(stored) : []).toEqual([])
    expect((await fetch(`http://127.0.0.1:${port}/api/v1/auth/status`)).status).toBe(200)
  })
})
