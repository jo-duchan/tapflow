import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { spawnSync } from 'child_process'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { findAppDir, readTarEntry, validateTarGz } from '../api/builds'
import { writeRawTarGz } from './helpers/tarFixture'
import { writeZipFixture } from './helpers/zipFixture'
import { assertArchiveTools } from './helpers/archivePrereqs'

// Passthrough: every call still runs the real binary; the spy only records the argv.
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

// The `.app` folder name comes from the uploaded archive and reaches `tar`/`unzip` as an argument after the archive
// path. A name starting with `-` must never be read there as an option.

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.dash</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>`

const DASH_APP = '-DashApp.app'

function dashTar(dir: string, appDir = DASH_APP): string {
  const p = path.join(dir, `${appDir.replace(/^-+/, 'dash')}-${Math.random().toString(36).slice(2)}.tar.gz`)
  fs.writeFileSync(p, writeRawTarGz([
    { name: `${appDir}/`, type: '5' },
    { name: `${appDir}/Info.plist`, data: Buffer.from(PLIST) },
  ]))
  return p
}

function dashZip(dir: string, appDir = DASH_APP): string {
  return writeZipFixture(path.join(dir, `dash-${Math.random().toString(36).slice(2)}.app.zip`), [
    { name: `${appDir}/` },
    { name: `${appDir}/Info.plist`, data: PLIST },
  ])
}

describe('archive helpers and a .app folder whose name starts with "-"', () => {
  let dir: string
  beforeAll(() => {
    assertArchiveTools(['tar', 'unzip'])
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-optnames-'))
  })
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }) })

  it('validateTarGz refuses it, naming the reason', async () => {
    expect(await validateTarGz(dashTar(dir))).toMatch(/starts with "-"/)
  })

  it('validateTarGz still accepts a dash later in the name or deeper in the tree', async () => {
    const p = path.join(dir, 'ok.tar.gz')
    fs.writeFileSync(p, writeRawTarGz([
      { name: 'My-App.app/', type: '5' },
      { name: 'My-App.app/Info.plist', data: Buffer.from(PLIST) },
      { name: 'My-App.app/-resource', data: Buffer.from('x') },
    ]))
    expect(await validateTarGz(p)).toBeNull()
  })

  it.each([
    ['tar', (d: string) => dashTar(d)],
    ['zip', (d: string) => dashZip(d)],
  ])('findAppDir does not hand a dash-leading folder name on (%s)', (_kind, make) => {
    expect(findAppDir(make(dir))).toBeNull()
  })

  it.each([
    ['tar', (d: string) => dashTar(d, 'My-App.app')],
    ['zip', (d: string) => dashZip(d, 'My-App.app')],
  ])('findAppDir still finds a folder with a dash inside its name (%s)', (_kind, make) => {
    expect(findAppDir(make(dir))).toBe('My-App.app')
  })

  // The output alone does not show this: without `--` the bare name fails as an unknown option and the `./` retry
  // still reads the entry, so the read succeeds either way. A name that is a real option is acted on first, which
  // is the flaw. So the argv is what is checked.
  it('readTarEntry passes the entry after "--", on every attempt', () => {
    const tar = dashTar(dir)
    vi.mocked(spawnSync).mockClear()
    const buf = readTarEntry(tar, `${DASH_APP}/Info.plist`)
    expect(buf?.toString()).toBe(PLIST)
    const reads = vi.mocked(spawnSync).mock.calls.filter(([cmd, args]) => cmd === 'tar' && args?.[0] === '-xzOf')
    expect(reads.length).toBeGreaterThan(0)
    for (const [, args] of reads) expect(args).toEqual(['-xzOf', tar, '--', expect.any(String)])
  })
})

describe('POST /api/v1/builds with a dash-leading .app folder', () => {
  let server: RelayServer
  let port: number
  let dbDir: string
  let fixtureDir: string
  let uploadsDir: string
  let cookie: string

  beforeAll(() => {
    assertArchiveTools(['tar', 'unzip'])
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-optnames-db-'))
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-optnames-fix-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    if (dbDir) fs.rmSync(dbDir, { recursive: true, force: true })
    if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-optnames-up-'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  const leftover = () => {
    const d = path.join(uploadsDir, 'builds')
    return fs.existsSync(d) ? fs.readdirSync(d) : []
  }

  function upload(filename: string, data: Buffer): Promise<{ status: number; body: { error?: string } }> {
    const boundary = 'OPT'
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    return new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, path: '/api/v1/builds', method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length, Cookie: cookie } },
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

  it('refuses the .tar.gz and keeps no file', async () => {
    const r = await upload('dash.tar.gz', fs.readFileSync(dashTar(fixtureDir)))
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/starts with "-"/)
    expect(leftover()).toEqual([])
  })

  it('refuses the .app.zip and keeps no file', async () => {
    const r = await upload('dash.app.zip', fs.readFileSync(dashZip(fixtureDir)))
    expect(r.status).toBe(400)
    expect(leftover()).toEqual([])
  })
})
