import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import net from 'net'
import { RelayServer } from '../RelayServer'
import { initDb, closeDb, getDb } from '../db'
import { signJwt } from '../middleware/auth'
import { makeAppTarGz } from './helpers/tarFixture'
import { assertArchiveTools } from './helpers/archivePrereqs'

// `req.pipe(bb)` does not tell busboy when the request closes before its body ends, so a client that went away
// mid-upload (the dashboard's Cancel, a closed tab, a killed CI job) left the part it had sent on disk and the
// write stream holding its descriptor. A body that ended after the file part had finished left the whole file,
// with no row naming it, because busboy's `'error'` listeners only answered.
//
// Every assertion of absence below is preceded by a check that the file was there, so a route that never wrote
// cannot pass by writing nothing.
//
// Mutations: drop the destroy in `pipeRequest` → the mid-file cases keep their file. Drop the removal in a
// route's `'error'` listener → that route's after-the-file case keeps it. Destroying on a complete request's close
// too survives here, since these uploads have finished by then; `pipeUpload.test.ts` holds that condition.

const B = 'XBOUNDARY'
const filePart = (name: string, filename: string, type: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`

async function waitFor(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  const until = Date.now() + ms
  while (!cond()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

const list = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])

describe('a multipart upload the client abandons', () => {
  let dbDir: string
  let root: string
  let uploadsDir: string
  let recordingsDir: string
  let server: RelayServer
  let port: number
  const cookie = () => `tapflow_token=${signJwt({ userId: 1, email: 'u1@test.local', role: 'Admin' })}`
  let writers: fs.WriteStream[] = []
  // `stop()` waits for open requests, so a test that fails before ending its own would otherwise hang the teardown.
  let sockets: net.Socket[] = []

  beforeAll(() => {
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-upload-abort-db-'))
    initDb(path.join(dbDir, 'test.db'))
    getDb().prepare("INSERT INTO users (id, email, display_name, role, password_hash) VALUES (1, 'u1@test.local', 'U', 'Admin', 'x')").run()
  })
  afterAll(() => {
    closeDb()
    fs.rmSync(dbDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    // Nested, because recordings go beside uploads (`<uploads>/../recordings`).
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-upload-abort-'))
    uploadsDir = path.join(root, 'uploads')
    recordingsDir = path.join(root, 'recordings')
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
    port = (server.address() as { port: number }).port
    writers = []
    const realCreateWriteStream = fs.createWriteStream
    vi.spyOn(fs, 'createWriteStream').mockImplementation(((p: fs.PathLike, o?: Parameters<typeof fs.createWriteStream>[1]) => {
      const w = realCreateWriteStream(p, o)
      if (String(p).startsWith(root)) writers.push(w)
      return w
    }) as typeof fs.createWriteStream)
  })
  afterEach(async () => {
    for (const s of sockets) s.destroy()
    sockets = []
    vi.restoreAllMocks()
    await server.stop()
    fs.rmSync(root, { recursive: true, force: true })
  })

  /** Opens a request that declares `declared` bytes and sends `head`; the socket is left open for the test. */
  async function open(method: string, url: string, declared: number, head: Buffer | string): Promise<net.Socket> {
    const sock = net.connect(port, '127.0.0.1')
    sockets.push(sock)
    sock.on('error', () => {})
    await new Promise((r) => sock.once('connect', r))
    sock.write(`${method} ${url} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie()}\r\n` +
      `Content-Type: multipart/form-data; boundary=${B}\r\nContent-Length: ${declared}\r\n\r\n`)
    sock.write(head)
    return sock
  }

  /** Sends a whole body and resolves with the status line's code. */
  async function send(method: string, url: string, body: Buffer): Promise<number> {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, headers: { cookie: cookie(), 'Content-Type': `multipart/form-data; boundary=${B}` }, body: new Uint8Array(body),
    })
    await res.arrayBuffer()
    return res.status
  }

  const midFile = [
    { route: 'build', method: 'POST', url: '/api/v1/builds', dir: () => path.join(uploadsDir, 'builds'),
      part: filePart('file', 'a.apk', 'application/octet-stream') },
    { route: 'recording', method: 'POST', url: '/api/v1/recordings/upload', dir: () => recordingsDir,
      part: filePart('file', 'r.webm', 'video/webm') },
    { route: 'comment attachment', method: 'POST', url: '/api/v1/comments', dir: () => path.join(uploadsDir, 'comments'),
      part: filePart('file', 'c.png', 'image/png') },
    { route: 'team logo', method: 'PATCH', url: '/api/v1/settings', dir: () => path.join(uploadsDir, 'team'),
      part: filePart('logo', 'l.png', 'image/png') },
    { route: 'avatar', method: 'PATCH', url: '/api/v1/profile', dir: () => path.join(uploadsDir, 'avatars'),
      part: filePart('avatar', 'a.png', 'image/png') },
  ]

  for (const c of midFile) {
    it(`${c.route}: a client that leaves inside the file leaves no file and no open writer`, async () => {
      const sock = await open(c.method, c.url, 10 * 1024 * 1024, Buffer.concat([Buffer.from(c.part), Buffer.alloc(200 * 1024, 1)]))
      await waitFor(() => list(c.dir()).length === 1 && fs.statSync(path.join(c.dir(), list(c.dir())[0])).size > 0, 'the partial file')
      sock.destroy()
      await waitFor(() => list(c.dir()).length === 0, 'the partial file to be removed')
      await waitFor(() => writers.length > 0 && writers.every((w) => w.closed), 'the writer to close')
    })
  }

  it('team logo: an abandoned replacement leaves the current logo as it was', async () => {
    const team = path.join(uploadsDir, 'team')
    fs.mkdirSync(team, { recursive: true })
    fs.writeFileSync(path.join(team, 'logo.png'), 'CURRENT')
    const sock = await open('PATCH', '/api/v1/settings', 10 * 1024 * 1024,
      Buffer.concat([Buffer.from(filePart('logo', 'l.png', 'image/png')), Buffer.alloc(200 * 1024, 1)]))
    await waitFor(() => list(team).some((f) => f.endsWith('.part')), 'the staged logo')
    sock.destroy()
    await waitFor(() => !list(team).some((f) => f.endsWith('.part')), 'the staged logo to be removed')
    expect(list(team)).toEqual(['logo.png'])
    expect(fs.readFileSync(path.join(team, 'logo.png'), 'utf8')).toBe('CURRENT')
  })

  // The file part is complete and its write has finished; the request then goes away inside a later field.
  // busboy has no file stream to fail, so only the route can remove what it wrote.
  it('build: a client that leaves after the file part leaves no file and no row', async () => {
    const dir = path.join(uploadsDir, 'builds')
    const bytes = Buffer.alloc(64 * 1024, 1)
    const sock = await open('POST', '/api/v1/builds', 10 * 1024 * 1024, Buffer.concat([
      Buffer.from(filePart('file', 'a.apk', 'application/octet-stream')), bytes,
      Buffer.from(`\r\n--${B}\r\nContent-Disposition: form-data; name="label"\r\n\r\nhalf`),
    ]))
    await waitFor(() => list(dir).length === 1 && fs.statSync(path.join(dir, list(dir)[0])).size === bytes.length
      && writers.every((w) => w.closed), 'the whole file to be written')
    sock.destroy()
    await waitFor(() => list(dir).length === 0, 'the written file to be removed')
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM builds').get()).toEqual({ n: 0 })
  })

  // The same leftover from a body that arrives whole but is not a whole form: busboy reports it as an error.
  const unterminated = [
    { route: 'build', method: 'POST', url: '/api/v1/builds', dir: () => path.join(uploadsDir, 'builds'),
      part: filePart('file', 'a.apk', 'application/octet-stream') },
    { route: 'recording', method: 'POST', url: '/api/v1/recordings/upload', dir: () => recordingsDir,
      part: filePart('file', 'r.webm', 'video/webm') },
    { route: 'comment attachment', method: 'POST', url: '/api/v1/comments', dir: () => path.join(uploadsDir, 'comments'),
      part: filePart('file', 'c.png', 'image/png') },
    { route: 'team logo', method: 'PATCH', url: '/api/v1/settings', dir: () => path.join(uploadsDir, 'team'),
      part: filePart('logo', 'l.png', 'image/png') },
    { route: 'avatar', method: 'PATCH', url: '/api/v1/profile', dir: () => path.join(uploadsDir, 'avatars'),
      part: filePart('avatar', 'a.png', 'image/png') },
  ]

  for (const c of unterminated) {
    it(`${c.route}: a form that ends without its closing boundary is refused and leaves no file`, async () => {
      const seen: string[] = []
      const realUnlink = fs.unlinkSync
      vi.spyOn(fs, 'unlinkSync').mockImplementation((p: fs.PathLike) => { seen.push(String(p)); realUnlink(p) })
      const body = Buffer.concat([
        Buffer.from(c.part), Buffer.alloc(1024, 1),
        Buffer.from(`\r\n--${B}\r\nContent-Disposition: form-data; name="label"\r\n\r\nno end`),
      ])
      const status = await send(c.method, c.url, body)
      expect(status).toBe(500)
      // Written, then removed: the file existed for the route to clean up. The removal follows the answer.
      await waitFor(() => seen.some((p) => p.startsWith(c.dir())), 'the written file to be removed')
      expect(list(c.dir())).toEqual([])
    })
  }

  // busboy emits 'Malformed part header' itself, without destroying, and the route answers 500. A reset then closes
  // the request incomplete; destroying the parser there emitted 'error' a second time, and the route's second
  // answer threw ERR_HTTP_HEADERS_SENT out of the relay. The invitation route needs no sign-in.
  for (const c of [
    { route: 'invitation', url: '/api/v1/invitations/accept' },
    { route: 'build', url: '/api/v1/builds' },
  ]) {
    it(`${c.route}: a reset after a malformed part answers once and the relay keeps serving`, async () => {
      // The reset is sent with the malformed part, so it lands before the answer has gone out.
      for (let i = 0; i < 5; i++) {
        const sock = await open('POST', c.url, 10 * 1024 * 1024, `--${B}\r\nno colon here\r\n\r\n`)
        sock.resetAndDestroy()
      }
      await new Promise((r) => setTimeout(r, 100))
      expect((await fetch(`http://127.0.0.1:${port}/api/v1/auth/status`)).status).toBe(200)
    })
  }

  // busboy reports a malformed part header and goes on parsing what it already holds, so a file part after it still
  // starts. The route answered at the error, before that part named a file, and the request no longer feeds busboy,
  // so the part never ends: its file stayed, open, whether the client then left or sent the rest.
  for (const c of [
    { route: 'build', url: '/api/v1/builds', method: 'POST', dir: () => path.join(uploadsDir, 'builds'),
      part: filePart('file', 'a.apk', 'application/octet-stream') },
    { route: 'avatar', url: '/api/v1/profile', method: 'PATCH', dir: () => path.join(uploadsDir, 'avatars'),
      part: filePart('avatar', 'a.png', 'image/png') },
    { route: 'recording', url: '/api/v1/recordings/upload', method: 'POST', dir: () => recordingsDir,
      part: filePart('file', 'r.webm', 'video/webm') },
    { route: 'comment attachment', url: '/api/v1/comments', method: 'POST', dir: () => path.join(uploadsDir, 'comments'),
      part: filePart('file', 'c.png', 'image/png') },
    { route: 'team logo', url: '/api/v1/settings', method: 'PATCH', dir: () => path.join(uploadsDir, 'team'),
      part: filePart('logo', 'l.png', 'image/png') },
  ]) {
    for (const ending of ['leaves', 'sends the closing boundary'] as const) {
      it(`${c.route}: a file part after a malformed part header is not written when the client ${ending}`, async () => {
        const sock = await open(c.method, c.url, 10 * 1024 * 1024, Buffer.concat([
          Buffer.from(`--${B}\r\nno colon here\r\n\r\n\r\n`), Buffer.from(c.part), Buffer.alloc(1000, 1),
        ]))
        await new Promise<void>((resolve) => sock.on('data', () => resolve()))
        if (ending === 'leaves') sock.destroy()
        else sock.write(`\r\n--${B}--\r\n`)
        await new Promise((r) => setTimeout(r, 100))
        sock.destroy()
        expect(list(c.dir())).toEqual([])
        expect(writers.every((w) => w.closed)).toBe(true)
      })
    }
  }

  // A second file part used to replace the first in the route's state, so the first stayed on disk whatever
  // happened next. Only the first is taken.
  for (const c of [
    { route: 'build', method: 'POST', url: '/api/v1/builds', dir: () => path.join(uploadsDir, 'builds'),
      part: filePart('file', 'a.apk', 'application/octet-stream') },
    { route: 'team logo', method: 'PATCH', url: '/api/v1/settings', dir: () => path.join(uploadsDir, 'team'),
      part: filePart('logo', 'l.png', 'image/png') },
    { route: 'avatar', method: 'PATCH', url: '/api/v1/profile', dir: () => path.join(uploadsDir, 'avatars'),
      part: filePart('avatar', 'a.png', 'image/png') },
  ]) {
    it(`${c.route}: an abandoned form with two file parts leaves neither`, async () => {
      const sock = await open(c.method, c.url, 10 * 1024 * 1024, Buffer.concat([
        Buffer.from(c.part), Buffer.alloc(1024, 1), Buffer.from('\r\n'),
        Buffer.from(c.part), Buffer.alloc(200 * 1024, 2),
      ]))
      await waitFor(() => list(c.dir()).length >= 1 && writers.length >= 1 && writers[0].bytesWritten > 0, 'the first file')
      await new Promise((r) => setTimeout(r, 50))
      sock.destroy()
      await waitFor(() => list(c.dir()).length === 0, 'every file to be removed')
    })
  }

  describe('uploads that complete', () => {
    it('a recording is kept and answered 200', async () => {
      const status = await send('POST', '/api/v1/recordings/upload', Buffer.concat([
        Buffer.from(filePart('file', 'r.webm', 'video/webm')), Buffer.from('WEBM'), Buffer.from(`\r\n--${B}--\r\n`),
      ]))
      expect(status).toBe(200)
      expect(list(recordingsDir)).toHaveLength(1)
    })

    it('a build is kept and answered 201', async () => {
      assertArchiveTools(['tar'])
      const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.abort</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>`
      const tar = fs.readFileSync(makeAppTarGz(root, 'Abort', plist))
      const status = await send('POST', '/api/v1/builds', Buffer.concat([
        Buffer.from(filePart('file', 'Abort.tar.gz', 'application/gzip')), tar, Buffer.from(`\r\n--${B}--\r\n`),
      ]))
      expect(status).toBe(201)
      expect(list(path.join(uploadsDir, 'builds'))).toHaveLength(1)
    })
  })
})
