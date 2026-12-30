import http from 'http'
import fs from 'fs'
import { pipeline } from 'stream'
import { pipeUpload, pipeRequest, removeAfterWrite, unlinkSafe, StorageFullError } from '../lib/uploads.js'
import { trackBuildUse } from '../lib/buildUsage.js'
import path from 'path'
import { randomUUID } from 'crypto'
import busboy from 'busboy'
import { requireAuth, requireViewAuth, getAuth } from '../middleware/auth.js'
import { getDb } from '../db.js'
import { json } from '../router.js'

const TTL_MS = 72 * 60 * 60 * 1000

/**
 * The dashboard records a whole session into one file and sets no limit of its own, so this is sized for a long
 * session (an hour is about 1 GB at the browser's default bitrate), not for a typical one.
 */
function maxRecordingBytes(): number {
  const v = Number(process.env.TAPFLOW_MAX_RECORDING_BYTES)
  return Number.isFinite(v) && v > 0 ? v : 2 * 1024 * 1024 * 1024
}

function expiresAt(): string {
  return new Date(Date.now() + TTL_MS).toISOString().replace('T', ' ').slice(0, 19)
}

export function handleUploadRecording(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  recordingsDir: string,
): void {
  // Cookie or a `view` API token (#1065): the MCP server records with the same token it drives
  // the device with, and it has no browser session. `view` is the scope that already lets that
  // token watch the screen live, so an upload of the same screen grants it nothing new. Listing
  // and downloading stay cookie-only below: the person opens the returned link signed in.
  const auth = requireViewAuth(req, res)
  if (!auth) return

  const u = new URL(req.url ?? '/', 'http://x')
  const sessionId = u.searchParams.get('sessionId') ?? null
  // Validate buildId before anything is written: a non-integer or a negative one is a bad request,
  // and an unknown id must not reach the INSERT — the foreign key would fail there, answering 500
  // and leaving the file on disk with no row naming it. 0 is a valid id and continues to the lookup.
  const buildIdParam = u.searchParams.get('buildId')
  let buildId: number | null = null
  if (buildIdParam) {
    const parsed = Number(buildIdParam)
    if (!Number.isInteger(parsed) || parsed < 0) return json(res, 400, { error: 'Invalid buildId' })
    buildId = parsed
    const build = getDb().prepare('SELECT id FROM builds WHERE id = ?').get(buildId) as { id: number } | undefined
    if (!build) return json(res, 404, { error: 'Build not found' })
  }

  fs.mkdirSync(recordingsDir, { recursive: true })

  const release = buildId !== null ? trackBuildUse(buildId, 'recording-upload') : () => {}
  res.once('close', release)

  let filePath = ''
  let filename = ''
  let mime = 'video/webm'
  let writeDone: Promise<void> | null = null
  let sizeError = false

  // One file: a second part would be written to disk with no row naming it, so the TTL purge would never remove it.
  let bb: ReturnType<typeof busboy>
  try {
    bb = busboy({ headers: req.headers as Record<string, string | string[]>, limits: { files: 1, fileSize: maxRecordingBytes() } })
  } catch (err) {
    release()
    throw err
  }
  // Set at the parser's error. A file part that starts after it is never fed its end, so it is not written.
  let failed = false
  bb.on('file', (_field, fileStream, info) => {
    // busboy destroys a file's stream with an error when the body ends inside it, and a stream with no
    // `'error'` listener throws. The response is `bb`'s own `'error'` handler's job.
    fileStream.on('error', () => {})
    // Answered already: busboy reports a malformed part header and parses on, so a part after it can start.
    if (failed) { fileStream.resume(); return }
    const ext = path.extname(info.filename || '.webm') || '.webm'
    mime = info.mimeType || mime
    filename = `${randomUUID()}-${Date.now()}${ext}`
    filePath = path.join(recordingsDir, filename)
    // busboy stops at the size limit rather than erroring; the cut file must not be kept as the recording.
    fileStream.on('limit', () => { sizeError = true })
    writeDone = pipeUpload(fileStream, filePath, 'failed recording upload')
  })
  bb.on('finish', () => {
    if (failed) return // answered by 'error', which also released; see pipeRequest
    // The body is parsed: the file write and the row insert run without the client, and release when they end.
    res.off('close', release)
    if (!writeDone) { release(); res.writeHead(400); res.end('No file'); return }
    writeDone
      .then(() => {
        if (sizeError) {
          unlinkSafe(filePath, 'oversized recording')
          return json(res, 413, { error: `A recording is at most ${maxRecordingBytes()} bytes` })
        }
        const db = getDb()
        // Recheck after the async body write: a force delete may have removed the build while bytes arrived.
        if (buildId !== null && !db.prepare('SELECT id FROM builds WHERE id = ?').get(buildId)) {
          unlinkSafe(filePath, 'orphaned recording upload')
          return json(res, 404, { error: 'Build not found' })
        }
        const stat = fs.statSync(filePath)
        db.prepare(`
          INSERT INTO recordings (filename, session_id, build_id, uploader_id, file_size, mime, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(filename, sessionId, buildId, auth.userId, stat.size, mime, expiresAt())
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ url: `/api/v1/recordings/${filename}` }))
      })
      .catch((err: unknown) => {
        if (err instanceof StorageFullError) return json(res, 507, { error: err.message })
        // The file is on disk but the row is not (e.g. the build was deleted after the check
        // above): remove it, as the oversize path does, so a failed upload leaves nothing behind.
        unlinkSafe(filePath, 'failed recording upload')
        res.writeHead(500); res.end('Write failed')
      })
      .finally(release)
  })
  bb.once('error', () => {
    failed = true
    removeAfterWrite(writeDone, filePath, 'abandoned recording upload')
    release()
    if (!res.headersSent) { res.writeHead(500); res.end('Upload failed') }
  })
  pipeRequest(req, bb)
}

export function handleListRecordings(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  const auth = requireAuth(req, res)
  if (!auth) return

  const u = new URL(req.url ?? '/', 'http://x')
  const buildId = u.searchParams.get('buildId')

  const db = getDb()
  const rows = buildId
    ? db.prepare(`
        SELECT id, filename, session_id, file_size, mime, created_at, expires_at
        FROM recordings
        WHERE expires_at > datetime('now') AND build_id = ?
        ORDER BY created_at DESC
      `).all(Number(buildId))
    : db.prepare(`
        SELECT id, filename, session_id, file_size, mime, created_at, expires_at
        FROM recordings
        WHERE expires_at > datetime('now')
        ORDER BY created_at DESC
      `).all()

  const result = (rows as {
    id: number
    filename: string
    session_id: string | null
    file_size: number
    mime: string
    created_at: string
    expires_at: string
  }[]).map((r) => ({
    id: r.id,
    url: `/api/v1/recordings/${r.filename}`,
    sessionId: r.session_id,
    fileSize: r.file_size,
    mime: r.mime,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }))

  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(result))
}

export function handleDownloadRecording(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  recordingsDir: string,
): void {
  const auth = getAuth(req)
  if (!auth) { res.writeHead(401); res.end('Unauthorized'); return }

  const filename = (req.url ?? '/').split('/').pop() ?? ''
  if (!filename || filename.includes('..') || filename.includes('/')) {
    res.writeHead(400); res.end('Invalid filename'); return
  }

  const db = getDb()
  const row = db.prepare(`
    SELECT expires_at, mime FROM recordings WHERE filename = ?
  `).get(filename) as { expires_at: string; mime: string } | undefined

  if (!row) { res.writeHead(404); res.end('Not found'); return }

  // `expires_at` is UTC in SQLite's `YYYY-MM-DD HH:MM:SS` form. `new Date` would read that as the host's
  // local time, and expire a recording hours early east of UTC, and late west of it.
  if (Date.parse(`${row.expires_at.replace(' ', 'T')}Z`) < Date.now()) {
    db.prepare(`DELETE FROM recordings WHERE filename = ?`).run(filename)
    fs.unlink(path.join(recordingsDir, filename), () => {})
    res.writeHead(404); res.end('Expired'); return
  }

  const filePath = path.join(recordingsDir, filename)
  if (!fs.existsSync(filePath)) {
    db.prepare(`DELETE FROM recordings WHERE filename = ?`).run(filename)
    res.writeHead(404); res.end('Not found'); return
  }

  const stat = fs.statSync(filePath)
  res.writeHead(200, {
    'Content-Type': row.mime,
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename="${filename}"`,
  })
  // .pipe() does not pass a read error on: a file purged or unreadable after the stat would crash the relay.
  pipeline(fs.createReadStream(filePath), res, () => {})
}

export function purgeExpiredRecordings(recordingsDir: string): void {
  if (!fs.existsSync(recordingsDir)) return

  try {
    const db = getDb()
    const expired = db.prepare(`
      SELECT filename FROM recordings
      WHERE expires_at < datetime('now')
    `).all() as { filename: string }[]

    for (const { filename } of expired) {
      fs.unlink(path.join(recordingsDir, filename), () => {})
    }
    if (expired.length > 0) {
      const placeholders = expired.map(() => '?').join(',')
      db.prepare(`DELETE FROM recordings WHERE filename IN (${placeholders})`).run(...expired.map((r) => r.filename))
    }

    // orphan 파일 정리 (DB row 없는 파일)
    // Prepared once: a statement made inside a synchronous loop is not freed until the loop ends (better-sqlite3#1535).
    const byFilename = db.prepare(`SELECT id FROM recordings WHERE filename = ?`)
    for (const file of fs.readdirSync(recordingsDir)) {
      const row = byFilename.get(file)
      if (!row) fs.unlink(path.join(recordingsDir, file), () => {})
    }
  } catch {
    // DB 미초기화 시 (테스트 등) — 파일명 기반 TTL fallback
    for (const file of fs.readdirSync(recordingsDir)) {
      const match = file.match(/-(\d+)\.[^.]+$/)
      if (match && Date.now() - Number(match[1]) > TTL_MS) {
        fs.unlink(path.join(recordingsDir, file), () => {})
      }
    }
  }
}
