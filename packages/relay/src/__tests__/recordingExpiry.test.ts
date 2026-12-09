import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'

// `recordings.expires_at` is UTC in SQLite's `YYYY-MM-DD HH:MM:SS` form, with no zone marker. The download
// route used to hand that string to `new Date`, which reads it as the host's local time: on a host ahead
// of UTC a recording was refused, and deleted, hours before its 72 hours were up (#1364), while the list,
// which compares in SQL, still showed it; on a host behind UTC it stayed downloadable for as long after.
//
// Mutation: read the stored value as local time again → both zone tests fail, the UTC control still passes.

// Node reads `process.env.TZ` again each time it is assigned, so a test picks its host zone by setting it.
const TZ_BEFORE = process.env.TZ

/** Fails the test instead of passing it by accident when the zone did not take effect in this process. */
function expectZoneOffsetHours(hours: number): void {
  // A wall-clock midnight read as local time sits that many hours behind the same wall-clock time in UTC.
  const read = new Date('2000-01-01 00:00:00').getTime()
  expect(read).toBe(Date.UTC(2000, 0, 1) - hours * 3_600_000)
}

/** What the upload route writes to `expires_at`: UTC, to the second, with no zone marker. */
function storedExpiry(msFromNow: number): string {
  return new Date(Date.now() + msFromNow).toISOString().replace('T', ' ').slice(0, 19)
}

function get(port: number, urlPath: string, cookie: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, headers: { Cookie: cookie } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end()
  })
}

const HOUR = 60 * 60 * 1000

describe('a recording download against expires_at', () => {
  let tmpDir: string
  let server: RelayServer
  let port: number
  let recordingsDir: string
  const cookie = () => `tapflow_token=${signJwt({ userId: 1, email: 'admin@test.local', role: 'Admin' })}`

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-recording-expiry-'))
    initDb(path.join(tmpDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, role, password_hash) VALUES (1, 'admin@test.local', 'Admin', 'x')").run()
    const uploadsDir = path.join(tmpDir, 'uploads')
    fs.mkdirSync(uploadsDir, { recursive: true })
    recordingsDir = path.join(tmpDir, 'recordings')
    fs.mkdirSync(recordingsDir, { recursive: true })
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as net.AddressInfo).port
  })
  afterAll(async () => {
    await server.stop()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  /** A recording as the upload route leaves it: its file, and a row that expires `msFromNow` from now. */
  function seedRecording(filename: string, msFromNow: number): void {
    fs.writeFileSync(path.join(recordingsDir, filename), 'webm')
    getDb().prepare("INSERT INTO recordings (filename, file_size, mime, expires_at) VALUES (?, 4, 'video/webm', ?)")
      .run(filename, storedExpiry(msFromNow))
  }

  beforeEach(() => { getDb().prepare('DELETE FROM recordings').run() })
  afterEach(() => {
    if (TZ_BEFORE === undefined) delete process.env.TZ
    else process.env.TZ = TZ_BEFORE
  })

  it('is served while its expiry is ahead (UTC host, control)', async () => {
    process.env.TZ = 'UTC'
    expectZoneOffsetHours(0)
    seedRecording('fresh.webm', 5 * HOUR)
    expect(await get(port, '/api/v1/recordings/fresh.webm', cookie())).toEqual({ status: 200, body: 'webm' })
  })

  it('is listed, served and kept while its expiry is 5 hours ahead on a UTC+9 host', async () => {
    process.env.TZ = 'Asia/Seoul'
    expectZoneOffsetHours(9)
    seedRecording('hours.webm', 5 * HOUR)
    const listed = await get(port, '/api/v1/recordings', cookie())
    expect(JSON.parse(listed.body).map((r: { url: string }) => r.url)).toEqual(['/api/v1/recordings/hours.webm'])
    expect(await get(port, '/api/v1/recordings/hours.webm', cookie())).toEqual({ status: 200, body: 'webm' })
    expect(getDb().prepare('SELECT 1 FROM recordings WHERE filename = ?').get('hours.webm')).toBeDefined()
    expect(fs.existsSync(path.join(recordingsDir, 'hours.webm'))).toBe(true)
  })

  it('is refused, and removed, once its expiry has passed on a UTC-5 host', async () => {
    process.env.TZ = 'America/New_York'
    expectZoneOffsetHours(-5)
    seedRecording('gone.webm', -HOUR)
    expect(await get(port, '/api/v1/recordings/gone.webm', cookie())).toEqual({ status: 404, body: 'Expired' })
    expect(getDb().prepare('SELECT 1 FROM recordings WHERE filename = ?').get('gone.webm')).toBeUndefined()
  })
})
