import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { makeAppTarGz, writeRawTarGz } from './helpers/tarFixture'
import { assertArchiveTools } from './helpers/archivePrereqs'
import { makeAppZip } from './helpers/zipFixture'
import { fatMacho, thinMacho, PLATFORM_IOS, PLATFORM_IOSSIMULATOR } from './helpers/machoFixture'

const XML_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.eas</string>
  <key>CFBundleShortVersionString</key><string>2.1.0</string>
  <key>CFBundleVersion</key><string>42</string>
  <key>CFBundleDisplayName</key><string>EAS App</string>
</dict></plist>`

function multipartBody(boundary: string, parts: { name: string; filename?: string; contentType?: string; data: Buffer | string }[]): Buffer {
  const chunks: Buffer[] = []
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    let disp = `Content-Disposition: form-data; name="${p.name}"`
    if (p.filename) disp += `; filename="${p.filename}"`
    chunks.push(Buffer.from(disp + '\r\n'))
    if (p.contentType) chunks.push(Buffer.from(`Content-Type: ${p.contentType}\r\n`))
    chunks.push(Buffer.from('\r\n'))
    chunks.push(Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data))
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return Buffer.concat(chunks)
}

type UploadResult = { status: number; body: { error?: string; bundle_id?: string; version_name?: string; build_number?: string; platform?: string } }

function postTar(port: number, boundary: string, filename: string, data: Buffer, cookie: string): Promise<UploadResult> {
  const body = multipartBody(boundary, [{ name: 'file', filename, contentType: 'application/gzip', data }])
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

describe('POST /api/v1/builds — .tar.gz (EAS simulator) ingest', () => {
  let server: RelayServer
  let port: number
  let dbDir: string
  let fixtureDir: string
  let uploadsDir: string
  let cookie: string

  beforeAll(() => {
    assertArchiveTools(['tar'])
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-targz-db-'))
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-targz-fix-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
  })

  // Guarded: assertArchiveTools above can throw before the dirs are assigned.
  afterAll(() => {
    closeDb()
    if (dbDir) fs.rmSync(dbDir, { recursive: true, force: true })
    if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-targz-up-'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
    delete process.env.TAPFLOW_MAX_UNPACKED_BYTES
  })

  const buildsDir = () => path.join(uploadsDir, 'builds')
  const leftover = () => (fs.existsSync(buildsDir()) ? fs.readdirSync(buildsDir()) : [])

  // #1 — 정상 tar.gz 업로드 → 201 + 메타 추출
  it('accepts a valid .tar.gz and extracts metadata (201)', async () => {
    const tarPath = makeAppTarGz(fixtureDir, 'EasApp', XML_PLIST)
    const r = await postTar(port, 'T1', 'EasApp.tar.gz', fs.readFileSync(tarPath), cookie)
    expect(r.status).toBe(201)
    expect(r.body.bundle_id).toBe('com.example.eas')
    expect(r.body.version_name).toBe('2.1.0')
    expect(r.body.build_number).toBe('42')
    expect(r.body.platform).toBe('ios')
    expect(leftover()).toHaveLength(1)
  })

  // The build's platform decides which of its app's IDs it gets (#1086), so a caller's field does not choose it.
  it('takes the platform from the file, not from a `platform` field', async () => {
    const tarPath = makeAppTarGz(fixtureDir, 'FieldApp', XML_PLIST)
    const body = multipartBody('T9', [
      { name: 'platform', data: 'android' },
      { name: 'file', filename: 'FieldApp.tar.gz', contentType: 'application/gzip', data: fs.readFileSync(tarPath) },
    ])
    const r = await new Promise<UploadResult>((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, path: '/api/v1/builds', method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=T9', 'Content-Length': body.length, Cookie: cookie } },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') }))
        },
      )
      req.on('error', reject)
      req.end(body)
    })
    expect(r.status).toBe(201)
    expect(r.body.platform).toBe('ios')
  })

  // #3 — .tgz 확장자
  it('accepts the .tgz extension', async () => {
    const tarPath = makeAppTarGz(fixtureDir, 'TgzApp', XML_PLIST, '.tgz')
    const r = await postTar(port, 'T3', 'TgzApp.tgz', fs.readFileSync(tarPath), cookie)
    expect(r.status).toBe(201)
    expect(r.body.bundle_id).toBe('com.example.eas')
  })

  // #4 — .ipa 거절, 안내에 .tar.gz 포함
  it('rejects .ipa with guidance mentioning .tar.gz', async () => {
    const r = await postTar(port, 'T4', 'app.ipa', Buffer.alloc(50, 0x41), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('.tar.gz')
  })

  // #5 — .aab 거절
  it('rejects .aab with .apk guidance', async () => {
    const r = await postTar(port, 'T5', 'app.aab', Buffer.alloc(50, 0x41), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('.apk')
  })

  // #6 — path traversal 엔트리 → 400, 잔존 파일 0
  it('rejects a tar.gz with a path-traversal entry and leaves no build file', async () => {
    const evil = writeRawTarGz([{ name: '../../etc/passwd', data: Buffer.from('pwned') }])
    const r = await postTar(port, 'T6', 'evil.tar.gz', evil, cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/unsafe path|\.\./i)
    expect(leftover()).toEqual([])
  })

  // #7 — symlink 탈출 엔트리 → 400
  it('rejects a tar.gz containing a symbolic link', async () => {
    const evil = writeRawTarGz([{ name: 'EvilApp.app', type: '5' }, { name: 'link', type: '2', linkname: '/etc' }])
    const r = await postTar(port, 'T7', 'symlink.tar.gz', evil, cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/link/i)
    expect(leftover()).toEqual([])
  })

  // #8 — gzip bomb → 해제 크기 상한 초과로 400
  it('rejects a gzip bomb that exceeds the unpacked size limit', async () => {
    process.env.TAPFLOW_MAX_UNPACKED_BYTES = '1024'
    // 2MB 의 0 → gzip 시 극히 작지만 해제 시 상한(1KB) 초과.
    const bomb = writeRawTarGz([{ name: 'MyApp.app/big.bin', data: Buffer.alloc(2 * 1024 * 1024, 0) }])
    const r = await postTar(port, 'T8', 'bomb.tar.gz', bomb, cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/unpacked size/i)
    expect(leftover()).toEqual([])
  })

  // #9 — 손상된 tar.gz → 400
  it('rejects a corrupt / truncated .tar.gz', async () => {
    const r = await postTar(port, 'T9', 'corrupt.tar.gz', Buffer.from('not a real gzip stream'), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/corrupt|invalid/i)
    expect(leftover()).toEqual([])
  })

  // #10 — .app 부재 → 400 (구조 오류)
  it('rejects a valid tar.gz that has no .app directory', async () => {
    const noApp = writeRawTarGz([{ name: 'readme.txt', data: Buffer.from('hello') }])
    const r = await postTar(port, 'T10', 'noapp.tar.gz', noApp, cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/\.app/i)
    expect(leftover()).toEqual([])
  })

  // #13 — the simulator-slice check reads the Mach-O platform in Node, so it runs with no lipo on any OS (#1338).
  // A device build is arm64 just like an Apple Silicon simulator build; only LC_BUILD_VERSION tells them apart.
  it('rejects a device-only build before storing it', async () => {
    const device = fatMacho([thinMacho({ platform: PLATFORM_IOS })])
    const tarPath = makeAppTarGz(fixtureDir, 'DeviceApp', XML_PLIST, '.tar.gz', device)
    const r = await postTar(port, 'T13', 'DeviceApp.tar.gz', fs.readFileSync(tarPath), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/device-only slices/)
    expect(leftover()).toEqual([])
  })

  it('stores a build that has a simulator slice', async () => {
    const sim = fatMacho([thinMacho({ platform: PLATFORM_IOS }), thinMacho({ platform: PLATFORM_IOSSIMULATOR })])
    const tarPath = makeAppTarGz(fixtureDir, 'SimApp', XML_PLIST, '.tar.gz', sim)
    const r = await postTar(port, 'T13b', 'SimApp.tar.gz', fs.readFileSync(tarPath), cookie)
    expect(r.status).toBe(201)
    expect(r.body.bundle_id).toBe('com.example.eas')
  })

  // The .app.zip path pulls the executable out with `unzip -p` and runs the same check.
  it('rejects a device-only .app.zip too', async () => {
    const zipPath = makeAppZip(fixtureDir, 'DeviceZip', XML_PLIST, thinMacho({ platform: PLATFORM_IOS }))
    const r = await postTar(port, 'T13c', 'DeviceZip.app.zip', fs.readFileSync(zipPath), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/device-only slices/)
    expect(leftover()).toEqual([])
  })

  // CodeRabbit #362 (critical): a large .app whose `tar -tzf`/`-tzvf` listing exceeds Node's
  // default 1 MB spawnSync maxBuffer must NOT be rejected (or silently skip the symlink check).
  // Padding entries push the listing past 1 MB; the explicit maxBuffer keeps validation intact.
  it('accepts a valid tar.gz whose listing exceeds the default spawnSync buffer', async () => {
    const entries: { name: string; data?: Buffer }[] = [
      { name: 'BigApp.app/Info.plist', data: Buffer.from(XML_PLIST) },
    ]
    // ~130-char safe paths × 12k ≈ 1.5 MB listing (> 1 MB default maxBuffer).
    for (let i = 0; i < 12000; i++) {
      entries.push({ name: `BigApp.app/pad/${String(i).padStart(6, '0')}_${'x'.repeat(100)}.bin` })
    }
    const big = writeRawTarGz(entries)
    const r = await postTar(port, 'T14', 'BigApp.tar.gz', big, cookie)
    expect(r.status).toBe(201)
    expect(r.body.bundle_id).toBe('com.example.eas')
  })
})
