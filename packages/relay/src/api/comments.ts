import http from 'http'
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import busboy from 'busboy'
import { getDb } from '../db.js'
import { currentRole, requireAuth, requireBuildAuth } from '../middleware/auth.js'
import { json } from '../router.js'
import { pipeUpload, pipeRequest, removeAfterWrite, unlinkSafe, storedAttachmentName, StorageFullError } from '../lib/uploads.js'
import { isWholeImage } from '../lib/imageCheck.js'

export function handleListComments(req: http.IncomingMessage, res: http.ServerResponse): void {
  const auth = requireAuth(req, res)
  if (!auth) return

  const buildId = new URL(req.url ?? '/', 'http://x').searchParams.get('build_id')
  if (!buildId) return json(res, 400, { error: 'build_id required' })

  const db = getDb()
  const comments = db.prepare(`
    SELECT c.id, c.body, c.created_at,
           COALESCE(u.display_name, substr(u.email, 1, instr(u.email, '@') - 1)) as author,
           u.avatar_url as authorAvatarUrl
    FROM comments c
    JOIN users u ON u.id = c.author_id
    WHERE c.build_id = ?
    ORDER BY c.created_at ASC
  `).all(buildId)

  const attachments = db.prepare(`
    SELECT ca.id, ca.comment_id, ca.file_path, ca.mime
    FROM comment_attachments ca
    JOIN comments c ON c.id = ca.comment_id
    WHERE c.build_id = ?
  `).all(buildId) as { id: number; comment_id: number; file_path: string; mime: string }[]

  const attachMap = new Map<number, typeof attachments>()
  for (const a of attachments) {
    if (!attachMap.has(a.comment_id)) attachMap.set(a.comment_id, [])
    attachMap.get(a.comment_id)!.push(a)
  }

  const result = (comments as { id: number; body: string; created_at: string; author: string; authorAvatarUrl: string | null }[])
    .map((c) => ({
      ...c,
      attachments: (attachMap.get(c.id) ?? []).map((a) => ({
        id: a.id,
        file_path: `/uploads/comments/${storedAttachmentName(a.file_path)}`,
        mime: a.mime,
      })),
    }))

  json(res, 200, result)
}

// 첨부 크기 상한(바이트). 기본 5 MB, TAPFLOW_MAX_COMMENT_BYTES로 조정 가능.
function maxCommentAttachmentBytes(): number {
  const v = Number(process.env.TAPFLOW_MAX_COMMENT_BYTES)
  return Number.isFinite(v) && v > 0 ? v : 5 * 1024 * 1024
}

export function handleCreateComment(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  uploadsDir: string
): void {
  // Build auth, not cookie-only: CI posts build metadata here with the same PAT it uploaded with
  // (docs/operate/ci-distribution.md), so a `builds:write` PAT has to be accepted.
  const auth = requireBuildAuth(req, res)
  if (!auth) return

  const bb = busboy({ headers: req.headers, limits: { fileSize: maxCommentAttachmentBytes() } })
  const fields: Record<string, string> = {}
  let attachmentPath = ''
  let attachmentMime = ''
  let sizeError = false
  let writePromise: Promise<void> = Promise.resolve()

  bb.on('field', (name, val) => { fields[name] = val })

  // Set at the parser's error. A file part that starts after it is never fed its end, so it is not written.
  let failed = false
  bb.on('file', (_field, stream, info) => {
    // busboy destroys a file's stream with an error when the body ends inside it, and a stream with no
    // `'error'` listener throws. The response is `bb`'s own `'error'` handler's job.
    stream.on('error', () => {})
    // Answered already: busboy reports a malformed part header and parses on, so a part after it can start.
    if (failed) { stream.resume(); return }
    const allowed = ['image/png', 'image/jpeg', 'image/webp']
    if (!allowed.includes(info.mimeType)) { stream.resume(); return }
    // One attachment a comment. A second part replaced the first in this state, so the first stayed on disk with no
    // row and nothing to remove it.
    if (attachmentPath) { stream.resume(); return }
    const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[info.mimeType]!
    // `Date.now()` collided for two uploads of the same type in the same millisecond, and since deleting a
    // comment now removes its file, one deletion could take the other comment's image with it.
    const fileName = `${randomUUID()}${ext}`
    attachmentPath = path.join(uploadsDir, 'comments', fileName)
    attachmentMime = info.mimeType
    fs.mkdirSync(path.dirname(attachmentPath), { recursive: true })

    // 크기 상한 초과 시 busboy가 스트림을 잘라 보내므로, 잘린 첨부를 저장하면 안 된다.
    stream.on('limit', () => { sizeError = true })
    writePromise = pipeUpload(stream, attachmentPath, 'failed comment attachment')
  })

  bb.on('finish', async () => {
    if (failed) return // answered by 'error'; see pipeRequest
    // 쓰기 완료를 기다린 뒤 삭제해야 잘린 파일이 디스크에 남지 않는다.
    const writeError = await writePromise.then(() => null, (err: unknown) => err)
    if (writeError instanceof StorageFullError) return json(res, 507, { error: writeError.message })
    // Any other failed write: `pipeUpload` removed the file. Said here, or the comment would be saved without the image
    // the person attached (and, image-only, refused as if nothing had been sent).
    if (writeError) return json(res, 500, { error: 'Could not save the attachment' })
    if (sizeError) {
      if (attachmentPath) unlinkSafe(attachmentPath, 'rejected attachment')
      return json(res, 400, { error: 'Attachment exceeds the upload size limit' })
    }
    // Only a whole image counts as one (`isWholeImage`): the type a client names is its word, and an image-only comment
    // of anything else (an empty file, a signature with anything behind it) is a broken picture (#1306, CodeRabbit). Not
    // an image, it goes as a refused type does. Read without throwing: this listener is async, and a throw in it is an unhandled rejection,
    // which exits the relay.
    if (attachmentPath && !(await isWholeImage(attachmentPath))) {
      unlinkSafe(attachmentPath, 'attachment that is not an image')
      attachmentPath = ''
    }
    // Text, an image, or both: a screenshot is often the whole comment (#1306). An attachment of a type
    // not allowed above was never saved, so it does not count as one here.
    const body = (fields.body ?? '').trim()
    if (!fields.build_id || (!body && !attachmentPath)) {
      if (attachmentPath) unlinkSafe(attachmentPath, 'rejected attachment')
      return json(res, 400, { error: 'build_id and a body or an image attachment required' })
    }

    const db = getDb()
    // Checked here rather than left to the FK, so an unknown build gets a 404 rather than the 500 below.
    if (!db.prepare('SELECT 1 FROM builds WHERE id = ?').get(fields.build_id)) {
      if (attachmentPath) unlinkSafe(attachmentPath, 'rejected attachment')
      return json(res, 404, { error: 'Build not found' })
    }

    // This listener is async, so anything thrown in it is an unhandled rejection, and the CLI exits the
    // relay on one. It can throw: author_id is a FK too, and a member an Admin removed keeps a valid
    // cookie until it expires. One transaction, so a failed attachment row leaves no comment behind.
    try {
      const commentId = db.transaction(() => {
        const id = db.prepare(
          "INSERT INTO comments (build_id, author_id, body, created_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
        ).run(fields.build_id, auth.userId, body).lastInsertRowid as number
        if (attachmentPath) {
          const size = fs.statSync(attachmentPath).size
          db.prepare(
            'INSERT INTO comment_attachments (comment_id, file_path, mime, size) VALUES (?, ?, ?, ?)'
          ).run(id, attachmentPath, attachmentMime, size)
        }
        return id
      })()

      const comment = db.prepare(`
        SELECT c.id, c.body, c.created_at,
               COALESCE(u.display_name, substr(u.email, 1, instr(u.email, '@') - 1)) as author
        FROM comments c JOIN users u ON u.id = c.author_id
        WHERE c.id = ?
      `).get(commentId)

      json(res, 201, comment)
    } catch (err) {
      console.warn('[tapflow] comment insert failed', (err as Error).message)
      if (attachmentPath) unlinkSafe(attachmentPath, 'failed comment attachment')
      if (!res.headersSent) json(res, 500, { error: 'Could not save the comment' })
    }
  })

  bb.once('error', () => {
    failed = true
    removeAfterWrite(writePromise, attachmentPath, 'abandoned comment attachment')
    if (!res.headersSent) json(res, 500, { error: 'Upload failed' })
  })
  pipeRequest(req, bb)
}

export function handleDeleteComment(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>,
  uploadsDir: string
): void {
  const auth = requireAuth(req, res)
  if (!auth) return

  const db = getDb()
  const comment = db.prepare('SELECT author_id FROM comments WHERE id = ?').get(params.id) as { author_id: number } | undefined
  if (!comment) return json(res, 404, { error: 'Comment not found' })

  // A removed member's cookie outlives their row; `currentRole` answers 401 for that instead of the
  // TypeError a missing row used to throw here.
  const role = currentRole(res, auth.userId)
  if (role === null) return
  if (comment.author_id !== auth.userId && role !== 'Admin') {
    return json(res, 403, { error: 'Forbidden' })
  }

  // The row takes its attachment rows with it (ON DELETE CASCADE), but not the file they point at: it
  // would stay on disk and stay downloadable at its /uploads URL (#1370). Read the paths first, delete
  // the row, then the files, as `deleteBuildsWithDependents` does.
  const attachments = db
    .prepare('SELECT file_path FROM comment_attachments WHERE comment_id = ?')
    .all(params.id) as { file_path: string }[]

  db.prepare('DELETE FROM comments WHERE id = ?').run(params.id)
  for (const attachment of attachments) {
    // Resolved under this install's uploads directory, not the stored path: the data directory can move,
    // and then the absolute path a row was written with points at a file that is no longer there.
    unlinkSafe(path.join(uploadsDir, 'comments', storedAttachmentName(attachment.file_path)), 'comment attachment')
  }
  json(res, 204, null)
}

/**
 * Deletes files in `uploads/comments/` that no attachment row names: images of comments deleted before #1370,
 * and a write that a crash cut off before its row. `/uploads/` serves any file that exists, so these stayed
 * downloadable by URL, and the older names were millisecond timestamps.
 *
 * An upload writes its file before it inserts its row (`handleCreateComment`), so a file with no row may be one being
 * uploaded right now: by this process if the sweep ran while serving, or by another relay on the same data dir when a
 * second `tapflow start` reaches this before failing to bind its port. Files written in the last hour are left alone.
 * Run at startup, before this relay serves a request; run videos insert the row first and are swept on the daily tick.
 *
 * Matched by file name (`storedAttachmentName`), as the delete paths and the list URL are: a row's path prefix may
 * be another machine's.
 */
const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000

export function sweepOrphanCommentAttachments(uploadsDir: string, now: () => number = Date.now): void {
  const dir = path.join(uploadsDir, 'comments')
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[tapflow] could not read comment attachments to sweep', (err as Error).message)
    }
    return
  }
  const live = new Set(
    (getDb().prepare('SELECT file_path FROM comment_attachments').all() as { file_path: string }[])
      .map((r) => storedAttachmentName(r.file_path))
  )
  for (const name of names) {
    if (live.has(name)) continue
    const file = path.join(dir, name)
    let mtimeMs: number
    try { mtimeMs = fs.statSync(file).mtimeMs } catch { continue }
    if (now() - mtimeMs >= ORPHAN_MIN_AGE_MS) unlinkSafe(file, 'orphaned comment attachment')
  }
}
