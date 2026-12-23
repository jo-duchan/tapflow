import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'
import { signJwt } from '../middleware/auth'
import { findAppDir, validateZip } from '../api/builds'
import { readZipEntries } from '../lib/zipEntries'
import { writeZipFixture, type ZipFixtureEntry, type ZipFixtureOptions } from './helpers/zipFixture'
import { assertArchiveTools } from './helpers/archivePrereqs'

// `.app.zip` uploads were stored with no check at all, while a `.tar.gz` went through `validateTarGz` (reported in
// GHSA-qf34 by @fazralbs). These hold the zip side to the same rules: no unsafe paths, no links, a size cap.

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.zipcheck</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>`

const APP: ZipFixtureEntry[] = [
  { name: 'Demo.app/', unixMode: 0o040755 },
  { name: 'Demo.app/Info.plist', data: PLIST, unixMode: 0o100644 },
  { name: 'Demo.app/Demo', data: Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), unixMode: 0o100755 },
]

let dir: string
let n = 0
const zip = (entries: ZipFixtureEntry[], opts?: ZipFixtureOptions) =>
  writeZipFixture(path.join(dir, `z${n++}.app.zip`), entries, opts)

describe('validateZip', () => {
  beforeAll(() => {
    assertArchiveTools(['unzip'])
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-zipcheck-'))
  })
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }) })
  afterEach(() => { delete process.env.TAPFLOW_MAX_UNPACKED_BYTES })

  it('accepts an ordinary .app zip, and the finder still reads it', () => {
    const p = zip(APP)
    expect(validateZip(p)).toBeNull()
    expect(findAppDir(p)).toBe('Demo.app')
  })

  it('accepts entries with no Unix mode (MS-DOS host) and a Unix mode with no file type (Python zipfile)', () => {
    expect(validateZip(zip([{ name: 'Demo.app/' }, { name: 'Demo.app/Info.plist', data: PLIST }]))).toBeNull()
    expect(validateZip(zip([...APP, { name: 'Demo.app/script.txt', data: 'x', unixMode: 0o600 }]))).toBeNull()
  })

  it.each([
    '../escape.txt',
    'Demo.app/../../escape.txt',
    '/etc/escape.txt',
    'C:/escape.txt',
    '\\escape.txt',
    'Demo.app\\..\\..\\escape.txt',
  ])('refuses the unsafe path %s', (name) => {
    expect(validateZip(zip([...APP, { name, data: 'x' }]))).toMatch(/unsafe path/)
  })

  it('refuses an unsafe path carried only in the Unicode Path extra field', () => {
    expect(validateZip(zip([...APP, { name: 'Demo.app/ok.txt', data: 'x', unicodePath: '../escape.txt' }])))
      .toMatch(/unsafe path/)
  })

  it('refuses a top-level name that starts with "-", and accepts a dash deeper in', () => {
    expect(validateZip(zip([{ name: '-Demo.app/' }, { name: '-Demo.app/Info.plist', data: PLIST }])))
      .toMatch(/starts with "-"/)
    expect(validateZip(zip([...APP, { name: 'Demo.app/-flag.txt', data: 'x' }]))).toBeNull()
  })

  it('refuses a symbolic link, inside the bundle or as the bundle', () => {
    expect(validateZip(zip([...APP, { name: 'Demo.app/link', data: '/etc', unixMode: 0o120777 }])))
      .toMatch(/symbolic link or special file/)
    expect(validateZip(zip([{ name: 'Demo.app', data: '/Users', unixMode: 0o120755 }])))
      .toMatch(/symbolic link or special file/)
  })

  // Info-ZIP reads the upper half as a Unix mode for more hosts than 3, so the check does not ask which host wrote it.
  it('refuses a symlink mode whatever host byte the entry names', () => {
    for (const host of [0, 19]) {
      expect(validateZip(zip([...APP, { name: 'Demo.app/link', data: '/etc', host, unixMode: 0o120777 }])))
        .toMatch(/symbolic link or special file/)
    }
  })

  it.each([
    ['fifo', 0o010644],
    ['character device', 0o020644],
    ['block device', 0o060644],
    ['socket', 0o140644],
  ])('refuses a %s', (_kind, mode) => {
    expect(validateZip(zip([...APP, { name: 'Demo.app/node', unixMode: mode }]))).toMatch(/special file/)
  })

  it('refuses an archive whose declared unpacked size exceeds the cap, and accepts one at the cap', () => {
    process.env.TAPFLOW_MAX_UNPACKED_BYTES = '1000'
    expect(validateZip(zip([...APP, { name: 'Demo.app/big', data: 'x', declaredSize: 600 }, { name: 'Demo.app/big2', data: 'x', declaredSize: 600 }])))
      .toMatch(/maximum unpacked size/)
    const appBytes = Buffer.byteLength(PLIST) + 4
    expect(validateZip(zip([...APP, { name: 'Demo.app/fill', data: 'x', declaredSize: 1000 - appBytes }]))).toBeNull()
  })

  it.each([
    ['not a zip at all', Buffer.from('definitely not a zip archive, just some text that is long enough')],
    ['empty', Buffer.alloc(0)],
  ])('reports a corrupt archive: %s', (_kind, bytes) => {
    const p = path.join(dir, `bad${n++}.app.zip`)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reports a truncated archive as corrupt', () => {
    const p = zip(APP)
    const bytes = fs.readFileSync(p)
    fs.writeFileSync(p, bytes.subarray(0, bytes.length - 30))
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reports a size overflow marker with no Zip64 field to replace it as corrupt', () => {
    expect(validateZip(zip([...APP, { name: 'Demo.app/big', data: 'x', declaredSize: 0xffffffff }])))
      .toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reports a central directory that runs past where the end record starts as corrupt', () => {
    const p = zip(APP)
    const bytes = fs.readFileSync(p)
    const sizeAt = bytes.length - 22 + 12
    bytes.writeUInt32LE(bytes.readUInt32LE(sizeAt) + 10, sizeAt)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  // Info-ZIP reads central headers for as long as their signatures continue, and the end record's count only has to
  // match modulo 65536 (archives past 65535 entries without Zip64). A count written low hid a link from a parser that
  // stopped at it, while `unzip` still created the link.
  it('reads every central header, not only as many as the end record counts', () => {
    const p = zip([...APP, { name: 'Demo.app/link', data: '/etc', unixMode: 0o120777 }])
    const bytes = fs.readFileSync(p)
    const end = bytes.length - 22
    bytes.writeUInt16LE(1, end + 8)
    bytes.writeUInt16LE(1, end + 10)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip|symbolic link/)
  })

  it('reports an end record that counts more entries than the directory holds as corrupt', () => {
    const p = zip(APP)
    const bytes = fs.readFileSync(p)
    const end = bytes.length - 22
    bytes.writeUInt16LE(5, end + 8)
    bytes.writeUInt16LE(5, end + 10)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reports bytes prepended before the archive as corrupt, since unzip would read a shifted directory', () => {
    const p = zip(APP)
    fs.writeFileSync(p, Buffer.concat([Buffer.alloc(64, 0x20), fs.readFileSync(p)]))
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reports bytes between the directory and the end record as corrupt', () => {
    const p = zip(APP)
    const bytes = fs.readFileSync(p)
    const end = bytes.length - 22
    fs.writeFileSync(p, Buffer.concat([bytes.subarray(0, end), Buffer.alloc(46, 0x20), bytes.subarray(end)]))
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('refuses an end record that points the directory at the start of the file before reading it', () => {
    const p = zip(APP)
    const bytes = fs.readFileSync(p)
    const end = bytes.length - 22
    bytes.writeUInt32LE(end, end + 12)
    bytes.writeUInt32LE(0, end + 16)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reads an archive comment, including one that contains an end-of-central-directory signature', () => {
    expect(validateZip(zip(APP, { comment: 'built by CI' }))).toBeNull()
    expect(validateZip(zip(APP, { comment: 'PK\u0005\u0006 looks like a record' }))).toBeNull()
  })

  it('reads Zip64 records, with every field overflowed or only the offset', () => {
    for (const zip64 of ['full', 'offset-only'] as const) {
      const p = zip([...APP, { name: 'Demo.app/link', data: '/etc', unixMode: 0o120777 }], { zip64 })
      expect(readZipEntries(p).map((e) => e.names[0])).toEqual([
        'Demo.app/', 'Demo.app/Info.plist', 'Demo.app/Demo', 'Demo.app/link',
      ])
      expect(readZipEntries(p).map((e) => e.uncompressedSize)).toEqual([0, Buffer.byteLength(PLIST), 4, 4])
      expect(validateZip(p)).toMatch(/symbolic link/)
    }
    process.env.TAPFLOW_MAX_UNPACKED_BYTES = '100'
    expect(validateZip(zip([...APP, { name: 'Demo.app/big', data: 'x', declaredSize: 500 }], { zip64: 'full' })))
      .toMatch(/maximum unpacked size/)
  })

  // Info-ZIP takes a Zip64 value only for a field whose 32-bit value is the overflow marker, and keeps the 32-bit
  // value otherwise. Python writes the marker only in the count, with real size and offset beside it.
  it('takes a Zip64 value only where the end record holds the marker, and refuses one that disagrees', () => {
    const p = zip([...APP, { name: 'Demo.app/link', data: '/etc', unixMode: 0o120777 }], { zip64: 'full' })
    const bytes = fs.readFileSync(p)
    const end = bytes.length - 22
    const record = bytes.readUInt32LE(bytes.length - 22 - 20 + 8)
    const cdSize = Number(bytes.readBigUInt64LE(record + 40))
    const cdOffset = Number(bytes.readBigUInt64LE(record + 48))

    bytes.writeUInt32LE(cdSize, end + 12)
    bytes.writeUInt32LE(cdOffset, end + 16)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/symbolic link/)

    bytes.writeUInt32LE(cdOffset + 46, end + 16)
    fs.writeFileSync(p, bytes)
    expect(validateZip(p)).toMatch(/Corrupt or invalid \.app\.zip/)
  })

  it('reads an archive of exactly 65535 entries, whose count is the marker with no Zip64 record (Python)', () => {
    const many: ZipFixtureEntry[] = [...APP]
    while (many.length < 0xffff) many.push({ name: `Demo.app/f${many.length}` })
    const p = zip(many)
    expect(readZipEntries(p)).toHaveLength(0xffff)
    expect(validateZip(p)).toBeNull()
  })
})

// ── the upload route ─────────────────────────────────────────────────────────

function postZip(port: number, filename: string, data: Buffer, cookie: string): Promise<{ status: number; body: { error?: string } }> {
  const boundary = 'ZIPCHECK'
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`),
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

describe('POST /api/v1/builds — .app.zip validation', () => {
  let server: RelayServer
  let port: number
  let dbDir: string
  let uploadsDir: string
  let cookie: string

  beforeAll(() => {
    assertArchiveTools(['unzip'])
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-zipcheck-up-fix-'))
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-zipcheck-db-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    cookie = `tapflow_token=${signJwt({ userId: 1, email: 'admin@example.com', role: 'Admin' })}`
  })

  afterAll(() => {
    closeDb()
    if (dbDir) fs.rmSync(dbDir, { recursive: true, force: true })
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-zipcheck-up-'))
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
  })

  afterEach(async () => {
    await server.stop()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  const leftover = () => {
    const builds = path.join(uploadsDir, 'builds')
    return fs.existsSync(builds) ? fs.readdirSync(builds) : []
  }

  it('refuses a zip with a symbolic link and keeps no file', async () => {
    const p = zip([...APP, { name: 'Demo.app/link', data: '/etc', unixMode: 0o120777 }])
    const r = await postZip(port, 'Demo.app.zip', fs.readFileSync(p), cookie)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/symbolic link/)
    expect(leftover()).toEqual([])
  })

  it('still stores an ordinary zip', async () => {
    const r = await postZip(port, 'Demo.app.zip', fs.readFileSync(zip(APP)), cookie)
    expect(r.status).toBe(201)
    expect(leftover()).toHaveLength(1)
  })
})
