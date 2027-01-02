import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WebSocket } from 'ws'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt, hashPat } from '../middleware/auth'
import { purgeExpiredBuilds } from '../api/builds'
import { startedFlowRunCount } from '../api/runs'
import { buildBlockers, inFlightBuildUseCount } from '../lib/buildUsage'
import type { Session } from '../SessionManager'
import { barrier, waitForOpen, waitForType, waitForTypeOrNull } from '@tapflowio/test-utils'
import type { AgentRegistered, AppInstallDone, AppInstallError } from '@tapflowio/protocol'

type AgentInstall = {
  type: 'app:install'
  requestId: string
  sessionId: string
  payload: { filePath: string; buildTicket?: string }
}

interface HttpResult {
  status: number
  text: string
  body: Record<string, unknown>
}

function httpRequest(
  port: number,
  method: string,
  urlPath: string,
  headers: Record<string, string> = {},
  body?: Buffer | object,
  contentType?: string,
): Promise<HttpResult> {
  const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  const h: Record<string, string | number> = { ...headers }
  if (payload) {
    h['Content-Type'] = contentType ?? 'application/json'
    h['Content-Length'] = payload.length
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: h }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf-8')
        let parsed: Record<string, unknown> = {}
        try { parsed = JSON.parse(text || '{}') as Record<string, unknown> } catch { parsed = {} }
        resolve({ status: res.statusCode!, text, body: parsed })
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function multipart(boundary: string, fields: Record<string, string>, file?: { name: string; filename: string; data: Buffer; mime?: string }): Buffer {
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  }
  if (file) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\n` +
      `Content-Type: ${file.mime ?? 'application/octet-stream'}\r\n\r\n`,
    ))
    parts.push(file.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return Buffer.concat(parts)
}

function uploadApk(port: number, headers: Record<string, string>, filename = 'sample.apk'): Promise<HttpResult> {
  const boundary = 'BUILD435'
  const body = multipart(boundary, {}, {
    name: 'file',
    filename,
    data: Buffer.from('PK not a real apk'),
    mime: 'application/vnd.android.package-archive',
  })
  return httpRequest(port, 'POST', '/api/v1/builds', headers, body, `multipart/form-data; boundary=${boundary}`)
}

function insertBuildDirect(uploadsDir: string, name = 'demo.app.zip', appId?: number): { buildId: number; appId: number; filePath: string } {
  const db = getDb()
  let resolvedAppId = appId
  if (resolvedAppId === undefined) {
    resolvedAppId = Number(db.prepare(`INSERT INTO apps (name, platform) VALUES ('Coffee', 'ios')`).run().lastInsertRowid)
  }
  const dir = path.join(uploadsDir, 'builds')
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}_${name}`)
  fs.writeFileSync(filePath, 'fake build bytes')
  const buildId = Number(db.prepare(`
    INSERT INTO builds (id, app_id, version_name, build_number, bundle_id, file_path, platform)
    VALUES ((SELECT high_water FROM build_id_high_water WHERE only = 1) + 1, ?, '1.0.0', '1', 'com.example.coffee', ?, 'ios')
  `).run(resolvedAppId, filePath).lastInsertRowid)
  return { buildId, appId: resolvedAppId, filePath }
}

// ── Migration 026 from a 025 database ────────────────────────────────────────

describe('Migration 026: build_id_high_water from a 025 database', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-mig026-'))
  })

  afterEach(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('keeps every build, comment, recording and run row and seeds high_water to MAX(id)', () => {
    const dbPath = path.join(tmpDir, 'from025.db')
    const raw = new Database(dbPath)
    raw.pragma('journal_mode = WAL')
    raw.pragma('foreign_keys = ON')
    raw.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        name    TEXT NOT NULL UNIQUE,
        run_at  TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    const migrationsDir = path.join(import.meta.dirname, '../migrations')
    const pre026 = fs.readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql') && f < '026_')
      .sort()
    for (const file of pre026) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8')
      raw.transaction(() => {
        raw.exec(sql)
        raw.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file)
      })()
    }

    raw.prepare('INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, ?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    raw.prepare(`INSERT INTO apps (id, name, platform) VALUES (1, 'Coffee', 'ios')`).run()
    raw.prepare(`INSERT INTO builds (id, app_id, version_name, build_number, bundle_id, file_path, platform) VALUES (3, 1, '1.0', '1', 'com.example.a', '/tmp/a.zip', 'ios')`).run()
    raw.prepare(`INSERT INTO builds (id, app_id, version_name, build_number, bundle_id, file_path, platform) VALUES (17, 1, '2.0', '2', 'com.example.a', '/tmp/b.zip', 'ios')`).run()
    raw.prepare(`INSERT INTO comments (id, build_id, author_id, body) VALUES (10, 3, 1, 'keep me'), (11, 17, 1, 'keep me too')`).run()
    raw.prepare(`INSERT INTO recordings (id, filename, build_id, uploader_id, file_size, mime, expires_at) VALUES (20, 'r1.webm', 3, 1, 100, 'video/webm', datetime('now', '+1 day'))`).run()
    raw.prepare(`INSERT INTO flow_runs (id, build_id, holder_client, created_by, flows_json, flows_total) VALUES ('run-1', 17, 'cli-1', 1, '[{"name":"f1","file":null}]', 1)`).run()
    raw.close()

    initDb(dbPath)
    const db = getDb()
    expect((db.prepare('SELECT id FROM builds ORDER BY id').all() as { id: number }[]).map((r) => r.id)).toEqual([3, 17])
    expect((db.prepare('SELECT id FROM comments ORDER BY id').all() as { id: number }[]).map((r) => r.id)).toEqual([10, 11])
    expect((db.prepare('SELECT id FROM recordings ORDER BY id').all() as { id: number }[]).map((r) => r.id)).toEqual([20])
    expect((db.prepare('SELECT id FROM flow_runs ORDER BY id').all() as { id: string }[]).map((r) => r.id)).toEqual(['run-1'])
    expect(db.prepare('SELECT high_water FROM build_id_high_water WHERE only = 1').get()).toEqual({ high_water: 17 })
  })

  it('rejects an implicit insert reusing a deleted id and rejects updating a build id', () => {
    initDb(path.join(tmpDir, 'trigger.db'))
    const db = getDb()
    const appId = Number(db.prepare(`INSERT INTO apps (name, platform) VALUES ('Coffee', 'ios')`).run().lastInsertRowid)
    const b1 = Number(db.prepare(`
      INSERT INTO builds (id, app_id, file_path, platform)
      VALUES ((SELECT high_water FROM build_id_high_water WHERE only = 1) + 1, ?, '/tmp/1.zip', 'ios')
    `).run(appId).lastInsertRowid)
    const b2 = Number(db.prepare(`
      INSERT INTO builds (id, app_id, file_path, platform)
      VALUES ((SELECT high_water FROM build_id_high_water WHERE only = 1) + 1, ?, '/tmp/2.zip', 'ios')
    `).run(appId).lastInsertRowid)
    expect(b2).toBe(b1 + 1)

    db.prepare('DELETE FROM builds WHERE id = ?').run(b2)
    // Without explicit allocation from build_id_high_water, SQLite assigns MAX(id)+1 == b2, which the trigger rejects.
    expect(() => {
      db.prepare(`INSERT INTO builds (app_id, file_path, platform) VALUES (?, '/tmp/reused.zip', 'ios')`).run(appId)
    }).toThrow(/build id already used/)

    expect(() => {
      db.prepare('UPDATE builds SET id = ? WHERE id = ?').run(b2 + 10, b1)
    }).toThrow(/build id cannot change/)
  })
})

// ── DELETE /api/v1/builds/:id — HTTP, blockers, force, concurrency ───────────

describe('DELETE /api/v1/builds/:id', () => {
  let server: RelayServer
  let port: number
  let tmpDir: string
  let uploadsDir: string
  let recordingsDir: string
  let runScreenshotsDir: string
  let runVideosDir: string
  let adminCookie: string
  let viewerCookie: string
  const ADMIN_PAT = 'tflw_pat_delete435_admin'
  const CI_PAT = 'tflw_pat_delete435_ci'
  const openSockets: WebSocket[] = []
  let seq = 0
  const rid = () => `del435-${++seq}`

  async function connectWs(query = ''): Promise<WebSocket> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${query}`)
    openSockets.push(ws)
    await waitForOpen(ws)
    return ws
  }

  /** Waits for the relay to register an upload's build use, read in process so no request can change the build. */
  async function waitUntilTracked(buildId: number, kind: 'video-upload' | 'recording-upload'): Promise<void> {
    for (let i = 0; i < 200 && inFlightBuildUseCount(buildId, kind) === 0; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(inFlightBuildUseCount(buildId, kind)).toBeGreaterThan(0)
  }

  async function registerAgent(name = `agent-${++seq}`): Promise<{ ws: WebSocket; sessionId: string }> {
    const ws = await connectWs()
    ws.send(JSON.stringify({
      type: 'agent:register',
      platform: 'ios',
      agentName: name,
      capabilities: ['build-download'],
      devices: [{ id: `dev-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }],
    }))
    const registered = await waitForType<AgentRegistered>(ws, 'agent:registered')
    return { ws, sessionId: registered.registeredSessions[0]!.sessionId }
  }

  async function joinSession(
    sessionId: string,
    opts: { client?: string; kind?: 'dashboard' | 'mcp' | 'flow-runner'; cookie?: string } = {},
  ): Promise<WebSocket> {
    const qs = opts.client ? `?client=${encodeURIComponent(opts.client)}` : ''
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}${qs}`,
      opts.cookie ? { headers: { Cookie: opts.cookie } } : undefined,
    )
    openSockets.push(ws)
    await waitForOpen(ws)
    ws.send(JSON.stringify({
      type: 'session:start',
      sessionId,
      ...(opts.kind ? { clientKind: opts.kind } : {}),
    }))
    await waitForType(ws, 'session:joined')
    return ws
  }

  function sendInstall(ws: WebSocket, sessionId: string, buildId: number, requestId: string, keepIfInstalled = false): void {
    ws.send(JSON.stringify({
      type: 'app:install',
      sessionId,
      requestId,
      buildId,
      ...(keepIfInstalled ? { keepIfInstalled: true } : {}),
    }))
  }

  beforeAll(() => {
    tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-del435-')))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare('INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, ?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    db.prepare('INSERT INTO users (id, email, display_name, role, password_hash) VALUES (2, ?, ?, ?, ?)')
      .run('viewer@example.com', 'Viewer', 'Viewer', makePasswordHash('password123'))
    db.prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (1, ?, ?, ?)')
      .run('admin-ci', hashPat(ADMIN_PAT), 'view,builds:write')
    db.prepare('INSERT INTO personal_access_tokens (user_id, name, token_hash, scope) VALUES (1, ?, ?, ?)')
      .run('ci-runner', hashPat(CI_PAT), 'view,builds:write')
    adminCookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
    viewerCookie = `tapflow_token=${signJwt({ userId: 2, email: 'viewer@example.com', role: 'Viewer' })}`
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    const installDir = fs.mkdtempSync(path.join(tmpDir, 'run-'))
    uploadsDir = path.join(installDir, 'uploads')
    recordingsDir = path.join(installDir, 'recordings')
    runScreenshotsDir = path.join(installDir, 'run-screenshots')
    runVideosDir = path.join(installDir, 'run-videos')
    fs.mkdirSync(path.join(uploadsDir, 'builds'), { recursive: true })
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir, agentGraceMs: 2_000 })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    for (const ws of openSockets.splice(0)) ws.terminate()
    await server.stop()
    getDb().exec('DELETE FROM flow_runs; DELETE FROM recordings; DELETE FROM comments; DELETE FROM builds; DELETE FROM app_bundle_ids; DELETE FROM apps')
  })

  it('returns 204 and removes the build row, comments, attachments, recordings, runs, videos and all files', async () => {
    const db = getDb()
    const { buildId, filePath } = insertBuildDirect(uploadsDir)

    // Comment + attachment file
    const commentsDir = path.join(uploadsDir, 'comments')
    fs.mkdirSync(commentsDir, { recursive: true })
    const attachFile = path.join(commentsDir, 'shot.png')
    fs.writeFileSync(attachFile, 'png')
    const commentId = Number(db.prepare(`INSERT INTO comments (build_id, author_id, body) VALUES (?, 1, 'bug')`).run(buildId).lastInsertRowid)
    db.prepare(`INSERT INTO comment_attachments (comment_id, file_path, mime, size) VALUES (?, ?, 'image/png', 3)`).run(commentId, attachFile)

    // Recording + file
    fs.mkdirSync(recordingsDir, { recursive: true })
    const recName = 'rec-delete-now.webm'
    const recFile = path.join(recordingsDir, recName)
    fs.writeFileSync(recFile, 'webm')
    db.prepare(`INSERT INTO recordings (filename, build_id, uploader_id, file_size, mime, expires_at) VALUES (?, ?, 1, 4, 'video/webm', datetime('now', '+1 day'))`)
      .run(recName, buildId)

    // Finished run + screenshot + ended video
    fs.mkdirSync(runScreenshotsDir, { recursive: true })
    fs.mkdirSync(runVideosDir, { recursive: true })
    const shotName = 'flow-shot.png'
    const shotFile = path.join(runScreenshotsDir, shotName)
    fs.writeFileSync(shotFile, 'png')
    const vidName = 'flow-vid.tfv'
    const vidFile = path.join(runVideosDir, vidName)
    fs.writeFileSync(vidFile, 'tfv')
    const runSeq = Number(db.prepare(`
      INSERT INTO flow_runs (id, build_id, holder_client, created_by, status, finished_by, flows_json, flows_total, finished_at)
      VALUES ('run-done', ?, 'c1', 1, 'passed', 'client', '[{"name":"f","file":null}]', 1, datetime('now', '-5 minutes'))
    `).run(buildId).lastInsertRowid)
    db.prepare(`
      INSERT INTO flow_run_flows (run_seq, idx, name, status, duration_ms, steps_json, screenshot_file, screenshot_mime)
      VALUES (?, 0, 'f', 'passed', 10, '[]', ?, 'image/png')
    `).run(runSeq, shotName)
    db.prepare(`
      INSERT INTO flow_run_videos (run_seq, idx, file, meta_json, bytes, ended_at, end_reason)
      VALUES (?, 0, ?, '{"formatVersion":1}', 3, datetime('now', '-5 minutes'), 'done')
    `).run(runSeq, vidName)

    const r = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(r.status).toBe(204)
    expect(r.text).toBe('')

    expect(db.prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeUndefined()
    expect(db.prepare('SELECT id FROM comments WHERE build_id = ?').get(buildId)).toBeUndefined()
    expect(db.prepare('SELECT id FROM comment_attachments').all()).toHaveLength(0)
    expect(db.prepare('SELECT id FROM recordings WHERE build_id = ?').get(buildId)).toBeUndefined()
    expect(db.prepare('SELECT seq FROM flow_runs WHERE build_id = ?').get(buildId)).toBeUndefined()
    expect(db.prepare('SELECT run_seq FROM flow_run_videos').all()).toHaveLength(0)

    expect(fs.existsSync(filePath)).toBe(false)
    expect(fs.existsSync(attachFile)).toBe(false)
    expect(fs.existsSync(recFile)).toBe(false)
    expect(fs.existsSync(shotFile)).toBe(false)
    expect(fs.existsSync(vidFile)).toBe(false)
  })

  it('returns 404 when build does not exist, 400 for invalid id or bad force, 403 for Viewer, and 401 for PAT', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)

    const notFound = await httpRequest(port, 'DELETE', '/api/v1/builds/999999', { Cookie: adminCookie })
    expect(notFound.status).toBe(404)
    expect(notFound.body).toEqual({ error: 'Build not found' })

    for (const badId of ['abc', '-1', '0', '1.5']) {
      const r = await httpRequest(port, 'DELETE', `/api/v1/builds/${badId}`, { Cookie: adminCookie })
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'Invalid build id' })
    }

    for (const q of ['?force=yes', '?force=1', '?force=', '?force=TRUE', '?force=true&force=false']) {
      const r = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}${q}`, { Cookie: adminCookie })
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ error: 'force must be true or false' })
    }

    // Viewer → 403, row and file kept
    const viewer = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: viewerCookie })
    expect(viewer.status).toBe(403)
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeDefined()
    expect(fs.existsSync(filePath)).toBe(true)

    // PAT (even Admin's builds:write) → 401, cookie only
    const patRes = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Authorization: `Bearer ${ADMIN_PAT}` })
    expect(patRes.status).toBe(401)
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeDefined()

    // force=false works when unused
    const ok = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=false`, { Cookie: adminCookie })
    expect(ok.status).toBe(204)
  })

  it('blocks with 409 install-pending while install is in flight, session-active while held, and allows 204 after release', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })

    const reqId = rid()
    sendInstall(browser, sessionId, buildId, reqId)
    const dispatched = await waitForType<AgentInstall>(agent, 'app:install')
    expect(dispatched.requestId).toBe(reqId)

    // Agent reply withheld → 409 install-pending, row and file kept
    const rPending = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(rPending.status).toBe(409)
    expect(rPending.body.error).toBe('Build is in use')
    expect(rPending.body.reason).toBe('build-in-use')
    expect((rPending.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['install-pending'])
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeDefined()
    expect(fs.existsSync(filePath)).toBe(true)

    // Agent reply arrives → still 409 session-active while session is held
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')

    const rActive = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(rActive.status).toBe(409)
    expect((rActive.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['session-active'])
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeDefined()
    expect(fs.existsSync(filePath)).toBe(true)

    // Browser leaves (no waitingOwner on explicit session:leave) → device is idle and unheld → 204
    browser.send(JSON.stringify({ type: 'session:leave', sessionId }))
    await barrier(browser)

    const rDeleted = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(rDeleted.status).toBe(204)
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeUndefined()
    expect(fs.existsSync(filePath)).toBe(false)
  })

  it('blocks with 409 install-pending even for a superseded install still in flight, and force delete answers its original requester without forwarding late success', async () => {
    const { buildId: buildA } = insertBuildDirect(uploadsDir, 'a.app.zip')
    const { buildId: buildB } = insertBuildDirect(uploadsDir, 'b.app.zip')
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })

    const reqA = rid()
    sendInstall(browser, sessionId, buildA, reqA)
    await waitForType<AgentInstall>(agent, 'app:install')

    // Supersede with buildB before agent answers reqA
    const reqB = rid()
    sendInstall(browser, sessionId, buildB, reqB)
    await waitForType<AgentInstall>(agent, 'app:install')

    const blocked = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildA}`, { Cookie: adminCookie })
    expect(blocked.status).toBe(409)
    expect((blocked.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['install-pending'])

    const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildA}?force=true`, { Cookie: adminCookie })
    expect(forced.status).toBe(204)

    const errA = await waitForType<AppInstallError>(browser, 'app:install-error')
    expect(errA).toEqual({ type: 'app:install-error', sessionId, requestId: reqA, message: 'Build was deleted' })

    // Late success for reqA must NOT be forwarded as app:install-done
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqA }))
    await barrier(agent)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-done', 0)).toBeNull()

    // Meanwhile buildB's install finishes normally
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqB }))
    const doneB = await waitForType<AppInstallDone>(browser, 'app:install-done')
    expect(doneB.requestId).toBe(reqB)
  })

  it('force delete answers pending requester and keepIfInstalled waiters with Build was deleted and swallows late success', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })

    const reqFirst = rid()
    sendInstall(browser, sessionId, buildId, reqFirst)
    const dispatched = await waitForType<AgentInstall>(agent, 'app:install')
    const ticket = dispatched.payload.buildTicket!

    const reqWaiter = rid()
    sendInstall(browser, sessionId, buildId, reqWaiter, true)
    await barrier(browser)

    const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })
    expect(forced.status).toBe(204)
    expect(fs.existsSync(filePath)).toBe(false)

    const errors = [
      await waitForType<AppInstallError>(browser, 'app:install-error'),
      await waitForType<AppInstallError>(browser, 'app:install-error'),
    ]
    expect(errors.map((e) => e.requestId).sort()).toEqual([reqFirst, reqWaiter].sort())
    for (const e of errors) expect(e.message).toBe('Build was deleted')

    // Late agent app:install-done is NOT forwarded as success
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqFirst }))
    await barrier(agent)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-done', 0)).toBeNull()

    // Ticket minted before deletion now answers 404 on redemption, from the row check: the file is put back so the
    // file check alone would serve it.
    fs.writeFileSync(filePath, 'left behind')
    const dl = await httpRequest(port, 'GET', '/api/v1/build-download', { 'X-Tapflow-Build-Ticket': ticket })
    expect(dl.status).toBe(404)
    expect(dl.body).toEqual({ error: 'Build not found' })
  })

  it('force delete clears session.installed so a follow-up keepIfInstalled install fails with Build not found', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'active-force.app.zip')
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })

    const reqId = rid()
    sendInstall(browser, sessionId, buildId, reqId)
    await waitForType<AgentInstall>(agent, 'app:install')
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')

    const installedOf = () => (server as unknown as { sessions: { get(id: string): { installed?: unknown } } }).sessions.get(sessionId)!.installed
    expect(installedOf()).toBeDefined()
    const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })
    expect(forced.status).toBe(204)
    expect(installedOf()).toBeUndefined()

    const followUp = rid()
    sendInstall(browser, sessionId, buildId, followUp, true)
    const err = await waitForType<AppInstallError>(browser, 'app:install-error')
    expect(err).toEqual({ type: 'app:install-error', sessionId, requestId: followUp, message: 'Build not found' })
  })

  it('refuses a second install under a request id still running, so the first build stays in use', async () => {
    const first = insertBuildDirect(uploadsDir, 'dup-first.app.zip')
    const second = insertBuildDirect(uploadsDir, 'dup-second.app.zip')
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })

    const reqId = rid()
    sendInstall(browser, sessionId, first.buildId, reqId)
    await waitForType<AgentInstall>(agent, 'app:install')
    sendInstall(browser, sessionId, second.buildId, reqId)
    const err = await waitForType<AppInstallError>(browser, 'app:install-error')
    expect(err).toEqual({ type: 'app:install-error', sessionId, requestId: reqId, message: 'This install request id is already in use' })
    expect(await waitForTypeOrNull(agent, 'app:install', 50)).toBeNull()

    const refused = await httpRequest(port, 'DELETE', `/api/v1/builds/${first.buildId}`, { Cookie: adminCookie })
    expect(refused.status).toBe(409)
    expect(refused.body.blockers).toEqual([expect.objectContaining({ reason: 'install-pending' })])
  })

  it('tells a capture the install ended when the agent answers an install whose build was force-deleted', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'capture-noted.app.zip')
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard' })
    const noteAppDone = vi.spyOn((server as unknown as { captures: { noteAppDone: (...args: unknown[]) => void } }).captures, 'noteAppDone')

    const reqId = rid()
    sendInstall(browser, sessionId, buildId, reqId)
    await waitForType<AgentInstall>(agent, 'app:install')
    const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })
    expect(forced.status).toBe(204)
    await waitForType<AppInstallError>(browser, 'app:install-error')

    agent.send(JSON.stringify({ type: 'app:install-error', sessionId, requestId: reqId, message: 'gone' }))
    await barrier(agent)
    expect(noteAppDone.mock.calls.some((call) => call[0] === sessionId && call[2] === reqId)).toBe(true)
  })

  it('names both an active holder and a waiting tester when an AI client borrows a waiting device', () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'borrowed.app.zip')
    const borrowed = { id: 's-borrowed', installed: { buildId }, owner: 'u2:mcp', waitingOwner: 'u1' } as unknown as Session
    const waiting = { id: 's-waiting', installed: { buildId }, owner: null, waitingOwner: 'u3' } as unknown as Session
    const reasons = (sessions: Session[]) => buildBlockers(buildId, { sessions, watchersOf: () => [], hasInFlightInstall: () => false })
      .map((b) => b.reason)
    expect(reasons([borrowed])).toEqual(['session-active', 'session-waiting'])
    expect(reasons([waiting])).toEqual(['session-waiting'])
  })

  it('keeps a force-deleted install\'s late success from the requester after the agent reconnects', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'reconnect.app.zip')
    const name = `agent-reconnect-${++seq}`
    const device = { id: `dev-reconnect-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const register = async () => {
      const ws = await connectWs()
      ws.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: name, capabilities: ['build-download'], devices: [device] }))
      const registered = await waitForType<AgentRegistered>(ws, 'agent:registered')
      return { ws, sessionId: registered.registeredSessions[0]!.sessionId }
    }
    const first = await register()
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })

    const reqId = rid()
    sendInstall(browser, first.sessionId, buildId, reqId)
    await waitForType<AgentInstall>(first.ws, 'app:install')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })).status).toBe(204)
    expect((await waitForType<AppInstallError>(browser, 'app:install-error')).message).toBe('Build was deleted')

    // The same agent comes back on a new socket and finishes the install it was running.
    const second = await register()
    expect(second.sessionId).toBe(first.sessionId)
    // A new install may not take the deleted install's id: the agent's late reply would be read as its answer.
    const other = insertBuildDirect(uploadsDir, 'reconnect-other.app.zip')
    sendInstall(browser, first.sessionId, other.buildId, reqId)
    expect((await waitForType<AppInstallError>(browser, 'app:install-error')).message).toBe('This install request id is already in use')
    expect(await waitForTypeOrNull(second.ws, 'app:install', 50)).toBeNull()
    second.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: reqId }))
    await barrier(second.ws)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-done', 0)).toBeNull()
  })

  it('releases in-flight install tracking on session removal and on agent disconnect', async () => {
    // 1. Session removal via session:end
    const b1 = insertBuildDirect(uploadsDir, 'end.app.zip')
    const a1 = await registerAgent()
    const br1 = await joinSession(a1.sessionId, { kind: 'dashboard' })
    sendInstall(br1, a1.sessionId, b1.buildId, rid())
    await waitForType<AgentInstall>(a1.ws, 'app:install')

    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${b1.buildId}`, { Cookie: adminCookie })).status).toBe(409)

    br1.send(JSON.stringify({ type: 'session:end', sessionId: a1.sessionId }))
    await barrier(br1)

    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${b1.buildId}`, { Cookie: adminCookie })).status).toBe(204)

    // 2. Agent disconnect (agent loss)
    const b2 = insertBuildDirect(uploadsDir, 'lost.app.zip')
    const a2 = await registerAgent()
    const br2 = await joinSession(a2.sessionId, { kind: 'dashboard' })
    sendInstall(br2, a2.sessionId, b2.buildId, rid())
    await waitForType<AgentInstall>(a2.ws, 'app:install')

    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}`, { Cookie: adminCookie })).status).toBe(409)

    // The agent may come back within the hold and finish the install, so the build stays in use until the hold ends.
    a2.ws.close()
    await waitForType(br2, 'session:agent-away')
    const held = await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}`, { Cookie: adminCookie })
    expect(held.status).toBe(409)
    expect((held.body.blockers as { reason: string }[]).map((b) => b.reason)).toContain('install-pending')

    await waitForType(br2, 'session:terminated')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}`, { Cookie: adminCookie })).status).toBe(204)
  })

  async function registerNamed(name: string, device: { id: string; name: string; platform: string; status: string }) {
    const ws = await connectWs()
    ws.send(JSON.stringify({ type: 'agent:register', platform: 'ios', agentName: name, capabilities: ['build-download'], devices: [device] }))
    const registered = await waitForType<AgentRegistered>(ws, 'agent:registered')
    return { ws, sessionId: registered.registeredSessions[0]!.sessionId }
  }

  it('keeps an install tracked across an agent reconnect, and records its success as installed', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'carry.app.zip')
    const name = `agent-carry-${++seq}`
    const device = { id: `dev-carry-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const first = await registerNamed(name, device)
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })
    const reqId = rid()
    sendInstall(browser, first.sessionId, buildId, reqId)
    await waitForType<AgentInstall>(first.ws, 'app:install')

    first.ws.close()
    await waitForType(browser, 'session:agent-away')
    const second = await registerNamed(name, device)
    expect(second.sessionId).toBe(first.sessionId)

    const refused = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(refused.status).toBe(409)
    expect((refused.body.blockers as { reason: string }[]).map((b) => b.reason)).toContain('install-pending')

    second.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')
    // The app is on a device the browser still holds, as when no drop happened.
    const after = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(after.status).toBe(409)
    expect((after.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['session-active'])
  })

  // Not a rule anyone chose: an agent drops a reply it cannot send, so an install that finishes while its agent is away
  // is never answered, and nothing else ends it. Pinned so that moving this code changes it on purpose or not at all.
  it('keeps the build of an install whose answer was lost with the connection, until the session ends', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'lost.app.zip')
    const name = `agent-lost-${++seq}`
    const device = { id: `dev-lost-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const first = await registerNamed(name, device)
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })
    sendInstall(browser, first.sessionId, buildId, rid())
    await waitForType<AgentInstall>(first.ws, 'app:install')
    first.ws.close()
    await waitForType(browser, 'session:agent-away')
    const second = await registerNamed(name, device)
    expect(second.sessionId).toBe(first.sessionId)

    const blockers = async () => {
      const answer = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
      return answer.status === 409 ? (answer.body.blockers as { reason: string }[]).map((b) => b.reason) : answer.status
    }
    second.ws.send(JSON.stringify({ type: 'device:ready', sessionId: first.sessionId, payload: { deviceId: device.id, cold: false } }))
    await barrier(second.ws)
    expect(await blockers()).toContain('install-pending')
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-error', 0)).toBeNull()

    browser.send(JSON.stringify({ type: 'session:end', sessionId: first.sessionId }))
    await barrier(browser)
    expect(await blockers()).toBe(204)
  })

  it('releases a reconnected install that fails, and records nothing for one a later install replaced', async () => {
    const failed = insertBuildDirect(uploadsDir, 'carry-fail.app.zip')
    const replaced = insertBuildDirect(uploadsDir, 'carry-old.app.zip')
    const latest = insertBuildDirect(uploadsDir, 'carry-new.app.zip')
    const name = `agent-carry-fail-${++seq}`
    const device = { id: `dev-carry-fail-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const first = await registerNamed(name, device)
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })

    const failId = rid()
    sendInstall(browser, first.sessionId, failed.buildId, failId)
    await waitForType<AgentInstall>(first.ws, 'app:install')
    first.ws.close()
    await waitForType(browser, 'session:agent-away')
    const second = await registerNamed(name, device)
    second.ws.send(JSON.stringify({ type: 'app:install-error', sessionId: first.sessionId, requestId: failId, message: 'no space' }))
    await waitForType<AppInstallError>(browser, 'app:install-error')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${failed.buildId}`, { Cookie: adminCookie })).status).toBe(204)

    // An install dropped by the agent leaving, then replaced by another: its late success must not name the device's app.
    const oldId = rid()
    sendInstall(browser, first.sessionId, replaced.buildId, oldId)
    await waitForType<AgentInstall>(second.ws, 'app:install')
    second.ws.close()
    await waitForType(browser, 'session:agent-away')
    const third = await registerNamed(name, device)
    const latestId = rid()
    sendInstall(browser, first.sessionId, latest.buildId, latestId)
    await waitForType<AgentInstall>(third.ws, 'app:install')
    // The newer install lands first, so no pending record is left to tell the older reply apart.
    third.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: latestId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')
    third.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: oldId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${replaced.buildId}`, { Cookie: adminCookie })).status).toBe(204)
    const held = await httpRequest(port, 'DELETE', `/api/v1/builds/${latest.buildId}`, { Cookie: adminCookie })
    expect((held.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['session-active'])
  })

  it('records nothing for a reconnected install whose success arrives after a cold ready', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'carry-cold.app.zip')
    const name = `agent-carry-cold-${++seq}`
    const device = { id: `dev-carry-cold-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const first = await registerNamed(name, device)
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })
    const reqId = rid()
    sendInstall(browser, first.sessionId, buildId, reqId)
    await waitForType<AgentInstall>(first.ws, 'app:install')
    first.ws.close()
    await waitForType(browser, 'session:agent-away')
    const second = await registerNamed(name, device)

    // The device came up from off, which erases the app, before the install's late answer.
    second.ws.send(JSON.stringify({ type: 'device:ready', sessionId: first.sessionId, payload: { deviceId: device.id, cold: true } }))
    second.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })).status).toBe(204)
  })

  it('drops an install reply from a socket that is not the session\'s agent', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'foreign.app.zip')
    const owner = await registerAgent()
    const browser = await joinSession(owner.sessionId, { kind: 'dashboard' })
    const reqId = rid()
    sendInstall(browser, owner.sessionId, buildId, reqId)
    await waitForType<AgentInstall>(owner.ws, 'app:install')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })).status).toBe(204)
    expect((await waitForType<AppInstallError>(browser, 'app:install-error')).message).toBe('Build was deleted')

    const foreign = await registerAgent()
    foreign.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: owner.sessionId, requestId: reqId }))
    await barrier(foreign.ws)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-done', 0)).toBeNull()
  })

  it('answers a force delete made while the agent is away, and drops the late success it sends after reconnecting', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'away.app.zip')
    const name = `agent-away-${++seq}`
    const device = { id: `dev-away-${seq}`, name: 'iPhone 16', platform: 'ios', status: 'booted' }
    const first = await registerNamed(name, device)
    const browser = await joinSession(first.sessionId, { kind: 'dashboard' })
    const reqId = rid()
    sendInstall(browser, first.sessionId, buildId, reqId)
    await waitForType<AgentInstall>(first.ws, 'app:install')

    first.ws.close()
    await waitForType(browser, 'session:agent-away')
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })).status).toBe(204)
    expect((await waitForType<AppInstallError>(browser, 'app:install-error')).message).toBe('Build was deleted')

    const second = await registerNamed(name, device)
    second.ws.send(JSON.stringify({ type: 'app:install-done', sessionId: first.sessionId, requestId: reqId }))
    await barrier(second.ws)
    await barrier(browser)
    expect(await waitForTypeOrNull(browser, 'app:install-done', 0)).toBeNull()
  })

  it('answers 204 when the work after the delete throws, since the build is already gone', async () => {
    const { buildId } = insertBuildDirect(uploadsDir, 'throws.app.zip')
    const internals = server as unknown as { cancelInstallsForDeletedBuild: (id: number) => void }
    const spy = vi.spyOn(internals, 'cancelInstallsForDeletedBuild').mockImplementation(() => { throw new Error('boom') })
    try {
      expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })).status).toBe(204)
      expect(spy).toHaveBeenCalledWith(buildId)
      expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeUndefined()
    } finally {
      spy.mockRestore()
    }
  })

  it('blocks with 409 session-waiting when installed on a device waiting for a tester to return', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const { ws: agent, sessionId } = await registerAgent()
    const browser = await joinSession(sessionId, { kind: 'dashboard', cookie: adminCookie })

    const reqId = rid()
    sendInstall(browser, sessionId, buildId, reqId)
    await waitForType<AgentInstall>(agent, 'app:install')
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(browser, 'app:install-done')

    // Closing the browser socket abruptly (rather than session:leave) starts the idle countdown and sets waitingOwner
    const closed = new Promise<void>((r) => browser.once('close', () => r()))
    browser.close()
    await closed
    await barrier(agent)

    const r = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(r.status).toBe(409)
    expect((r.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['session-waiting'])
    expect(fs.existsSync(filePath)).toBe(true)
  })

  it('blocks with 409 session-watched when installed on a watched AI session', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const { ws: agent, sessionId } = await registerAgent()
    const aiHolder = await joinSession(sessionId, { kind: 'mcp', client: 'mcp-1', cookie: adminCookie })

    const reqId = rid()
    sendInstall(aiHolder, sessionId, buildId, reqId)
    await waitForType<AgentInstall>(agent, 'app:install')
    agent.send(JSON.stringify({ type: 'app:install-done', sessionId, requestId: reqId }))
    await waitForType<AppInstallDone>(aiHolder, 'app:install-done')

    const watcher = new WebSocket(`ws://127.0.0.1:${port}?client=watcher-1`, { headers: { Cookie: viewerCookie } })
    openSockets.push(watcher)
    await waitForOpen(watcher)
    watcher.send(JSON.stringify({ type: 'watch:start', sessionId }))
    await waitForType(watcher, 'watch:started')

    const r = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(r.status).toBe(409)
    const reasons = (r.body.blockers as { reason: string }[]).map((b) => b.reason)
    expect(reasons).toContain('session-active')
    expect(reasons).toContain('session-watched')
    expect(fs.existsSync(filePath)).toBe(true)

    // Even if the AI holder socket disconnects (entering reconnect grace where session-active is false),
    // session-watched still blocks while the watcher stays attached!
    const aiClosed = new Promise<void>((res) => aiHolder.once('close', () => res()))
    aiHolder.close()
    await aiClosed
    await barrier(watcher)

    const rWatchOnly = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(rWatchOnly.status).toBe(409)
    expect((rWatchOnly.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['session-watched'])
  })

  it('blocks with 409 run-active for a live running run, settles orphaned runs, and clears startedFlows on force', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const runnerWs = await connectWs('?client=runner-live')

    const created = await httpRequest(port, 'POST', '/api/v1/runs', { Authorization: `Bearer ${CI_PAT}` }, {
      client: 'runner-live',
      buildId,
      flows: [{ name: 'login' }],
    })
    expect(created.status).toBe(201)
    const runId = created.body.id as string

    await httpRequest(port, 'POST', `/api/v1/runs/${runId}/flows/0/start`, { Authorization: `Bearer ${CI_PAT}` }, {
      sessionId: 'sess-1',
    })
    expect(startedFlowRunCount()).toBeGreaterThanOrEqual(1)

    const blocked = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
    expect(blocked.status).toBe(409)
    expect((blocked.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['run-active'])
    expect(fs.existsSync(filePath)).toBe(true)

    const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })
    expect(forced.status).toBe(204)
    expect(startedFlowRunCount()).toBe(0)
    runnerWs.close()

    // Orphaned run (no connected socket and past grace) is settled before checking blockers → 204
    const b2 = insertBuildDirect(uploadsDir, 'orphan.app.zip')
    getDb().prepare(`
      INSERT INTO flow_runs (id, build_id, holder_client, created_by, status, flows_json, flows_total, last_activity_at)
      VALUES ('orphan-run', ?, 'gone-client', 1, 'running', '[{"name":"f","file":null}]', 1, datetime('now', '-5 minutes'))
    `).run(b2.buildId)
    const settled = await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}`, { Cookie: adminCookie })
    expect(settled.status).toBe(204)
  })

  it('blocks with 409 video-upload during the post-finish tail and while video open is held mid-body', async () => {
    // 1. Unended video within 120s grace after client finish
    const b1 = insertBuildDirect(uploadsDir, 'vid-grace.app.zip')
    const created = await httpRequest(port, 'POST', '/api/v1/runs', { Authorization: `Bearer ${CI_PAT}` }, {
      client: 'vid-runner',
      buildId: b1.buildId,
      flows: [{ name: 'flow-0' }],
    })
    const runId = created.body.id as string
    expect((await httpRequest(port, 'POST', `/api/v1/runs/${runId}/flows/0/video/open`, { Authorization: `Bearer ${CI_PAT}` }, {
      formatVersion: 1,
    })).status).toBe(201)
    expect((await httpRequest(port, 'POST', `/api/v1/runs/${runId}/finish`, { Authorization: `Bearer ${CI_PAT}` }, {
      status: 'passed',
      exitCode: 0,
    })).status).toBe(200)

    const blockedTail = await httpRequest(port, 'DELETE', `/api/v1/builds/${b1.buildId}`, { Cookie: adminCookie })
    expect(blockedTail.status).toBe(409)
    expect((blockedTail.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['video-upload'])
    expect(fs.existsSync(b1.filePath)).toBe(true)

    // Ending the video clears the blocker → 204
    expect((await httpRequest(port, 'POST', `/api/v1/runs/${runId}/flows/0/video/end`, { Authorization: `Bearer ${CI_PAT}` }, {
      lastSeq: -1,
      reason: 'done',
    })).status).toBe(200)
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${b1.buildId}`, { Cookie: adminCookie })).status).toBe(204)

    // 2. Admitted handleOpenVideo held mid-body → 409 video-upload; force → open answers 404 and leaves no file/row
    const b2 = insertBuildDirect(uploadsDir, 'vid-open-race.app.zip')
    const created2 = await httpRequest(port, 'POST', '/api/v1/runs', { Authorization: `Bearer ${CI_PAT}` }, {
      client: 'vid-runner-2',
      buildId: b2.buildId,
      flows: [{ name: 'flow-0' }],
    })
    const runId2 = created2.body.id as string
    expect((await httpRequest(port, 'POST', `/api/v1/runs/${runId2}/finish`, { Authorization: `Bearer ${CI_PAT}` }, {
      status: 'passed',
      exitCode: 0,
    })).status).toBe(200)

    let finishOpenBody!: () => void
    let openHandle!: http.ClientRequest
    const openReq = new Promise<HttpResult>((resolve, reject) => {
      const req = openHandle = http.request({
        hostname: '127.0.0.1',
        port,
        path: `/api/v1/runs/${runId2}/flows/0/video/open`,
        method: 'POST',
        headers: { Authorization: `Bearer ${CI_PAT}`, 'Content-Type': 'application/json' },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8')
          resolve({ status: res.statusCode!, text, body: JSON.parse(text || '{}') as Record<string, unknown> })
        })
      })
      req.on('error', reject)
      req.write('{"formatVersion":')
      finishOpenBody = () => { req.end('1}') }
    })
    // Cleanup after a failed assertion destroys the request; that rejection must not add an unhandled one.
    openReq.catch(() => {})

    try {
      // Admission is read in process: a DELETE sent as a probe before it would delete the build.
      await waitUntilTracked(b2.buildId, 'video-upload')
      const blocked2 = await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}`, { Cookie: adminCookie })
      expect(blocked2.status).toBe(409)
      expect((blocked2.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['video-upload'])

      const forced2 = await httpRequest(port, 'DELETE', `/api/v1/builds/${b2.buildId}?force=true`, { Cookie: adminCookie })
      expect(forced2.status).toBe(204)
      finishOpenBody()
    } finally {
      // A failed assertion leaves the body unsent, and the server's close would wait on it.
      if (!openHandle.writableEnded) openHandle.destroy()
    }
    const openRes = await openReq
    expect(openRes.status).toBe(404)
    expect(getDb().prepare('SELECT * FROM flow_run_videos').all()).toHaveLength(0)
    expect(fs.existsSync(runVideosDir) ? fs.readdirSync(runVideosDir) : []).toHaveLength(0)
  })

  it('blocks with 409 recording-upload when held mid-body; force makes upload answer 404 with no file and no row', async () => {
    const { buildId, filePath } = insertBuildDirect(uploadsDir)
    const boundary = 'RECBOUNDARY435'
    const head = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="session.webm"\r\n` +
      `Content-Type: video/webm\r\n\r\n` +
      `first-chunk-of-webm`,
    )
    const tail = Buffer.from(`second-chunk\r\n--${boundary}--\r\n`)

    let finishUpload!: () => void
    let uploadHandle!: http.ClientRequest
    const uploadPromise = new Promise<HttpResult>((resolve, reject) => {
      const req = uploadHandle = http.request({
        hostname: '127.0.0.1',
        port,
        path: `/api/v1/recordings/upload?buildId=${buildId}`,
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8')
          let parsed: Record<string, unknown> = {}
          try { parsed = JSON.parse(text || '{}') as Record<string, unknown> } catch { parsed = {} }
          resolve({ status: res.statusCode!, text, body: parsed })
        })
      })
      req.on('error', reject)
      req.write(head)
      finishUpload = () => { req.end(tail) }
    })
    uploadPromise.catch(() => {})

    try {
      await waitUntilTracked(buildId, 'recording-upload')
      const blocked = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}`, { Cookie: adminCookie })
      expect(blocked.status).toBe(409)
      expect((blocked.body.blockers as { reason: string }[]).map((b) => b.reason)).toEqual(['recording-upload'])
      expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId)).toBeDefined()
      expect(fs.existsSync(filePath)).toBe(true)

      // Force delete succeeds while recording upload is mid-body
      const forced = await httpRequest(port, 'DELETE', `/api/v1/builds/${buildId}?force=true`, { Cookie: adminCookie })
      expect(forced.status).toBe(204)

      // Complete the recording upload body → must answer 404 and leave no file and no row
      finishUpload()
    } finally {
      if (!uploadHandle.writableEnded) uploadHandle.destroy()
    }
    const recRes = await uploadPromise
    expect(recRes.status).toBe(404)
    expect(getDb().prepare('SELECT * FROM recordings').all()).toHaveLength(0)
    expect(fs.existsSync(recordingsDir) ? fs.readdirSync(recordingsDir) : []).toHaveLength(0)
  })

  it('never reuses a build id after deleting the newest build via DELETE /builds/:id, TTL purge, or DELETE /apps/:id', async () => {
    // 1. Delete via DELETE /api/v1/builds/:id
    const u1 = await uploadApk(port, { Cookie: adminCookie }, 'v1.apk')
    expect(u1.status).toBe(201)
    const id1 = u1.body.id as number
    expect((await httpRequest(port, 'DELETE', `/api/v1/builds/${id1}`, { Cookie: adminCookie })).status).toBe(204)

    const u2 = await uploadApk(port, { Cookie: adminCookie }, 'v2.apk')
    expect(u2.status).toBe(201)
    const id2 = u2.body.id as number
    expect(id2).toBeGreaterThan(id1)

    // 2. Delete via TTL purge
    getDb().prepare(`UPDATE builds SET delete_after = datetime('now', '-1 hour') WHERE id = ?`).run(id2)
    purgeExpiredBuilds({ uploadsDir, recordingsDir, runScreenshotsDir, runVideosDir })
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(id2)).toBeUndefined()

    const u3 = await uploadApk(port, { Cookie: adminCookie }, 'v3.apk')
    expect(u3.status).toBe(201)
    const id3 = u3.body.id as number
    const appId3 = u3.body.app_id as number
    expect(id3).toBeGreaterThan(id2)

    // 3. Delete via DELETE /api/v1/apps/:id
    expect((await httpRequest(port, 'DELETE', `/api/v1/apps/${appId3}`, { Cookie: adminCookie })).status).toBe(200)
    expect(getDb().prepare('SELECT id FROM builds WHERE id = ?').get(id3)).toBeUndefined()

    const u4 = await uploadApk(port, { Cookie: adminCookie }, 'v4.apk')
    expect(u4.status).toBe(201)
    const id4 = u4.body.id as number
    expect(id4).toBeGreaterThan(id3)
  })
})
