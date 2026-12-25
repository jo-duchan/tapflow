import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { RelayServer } from '../RelayServer'
import { initDb, getDb, closeDb } from '../db'
import { makePasswordHash } from '../api/auth'

// Images of comments deleted before #1370 stayed in uploads/comments/ with no row, and /uploads/ served them.
// The relay removes them when it starts. Mutations: drop the call in RelayServer.start() (the first case fails);
// match rows by full path instead of basename (the moved-data-dir case fails); use POSIX basename (the Windows case fails); drop the age check (the recent-file
// case fails); sweep uploads/ instead of uploads/comments/ (the other-directory case fails).

describe('a relay start removes comment images no comment refers to', () => {
  let tmpDir: string
  let uploadsDir: string
  let server: RelayServer | null = null
  let commentId: number

  const commentsDir = (): string => path.join(uploadsDir, 'comments')
  // Written two hours ago unless `recent`: a file younger than an hour may be one still being uploaded.
  const place = (name: string, { dir = commentsDir(), recent = false } = {}): string => {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, name)
    fs.writeFileSync(file, 'image')
    if (!recent) {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
      fs.utimesSync(file, twoHoursAgo, twoHoursAgo)
    }
    return file
  }
  const attach = (filePath: string): void => {
    getDb().prepare('INSERT INTO comment_attachments (comment_id, file_path, mime, size) VALUES (?, ?, ?, ?)')
      .run(commentId, filePath, 'image/png', 5)
  }
  const start = async (): Promise<void> => {
    server = new RelayServer({ port: 0, listenHost: '127.0.0.1', uploadsDir })
    await server.start()
  }

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comment-sweep-'))
    initDb(path.join(tmpDir, 'test.db'))
    const db = getDb()
    db.prepare('INSERT INTO users (email, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run('admin@example.com', 'Admin', 'Admin', makePasswordHash('password123'))
    db.prepare(`INSERT INTO apps (name, platform) VALUES ('Coffee', 'ios')`).run()
    db.prepare(`
      INSERT INTO builds (app_id, version_name, build_number, bundle_id, file_path)
      VALUES (1, '1.0.0', '1', 'com.example.coffee', ?)
    `).run(path.join(tmpDir, 'build.zip'))
    commentId = Number(db.prepare(`INSERT INTO comments (build_id, author_id, body) VALUES (1, 1, 'see shot')`).run().lastInsertRowid)
  })

  afterAll(() => {
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-comment-sweep-uploads-'))
  })

  afterEach(async () => {
    await server?.stop()
    server = null
    getDb().prepare('DELETE FROM comment_attachments').run()
    fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  it('deletes an orphaned image and keeps one a comment still has', async () => {
    const kept = place('kept.png')
    attach(kept)
    const orphan = place('1733700000000.png')

    await start()

    expect(fs.existsSync(orphan)).toBe(false)
    expect(fs.existsSync(kept)).toBe(true)
  })

  it('keeps an image whose row was written under another data directory', async () => {
    // A row keeps the absolute path it was written with; a moved data dir (a Docker volume) changes the prefix.
    const kept = place('moved.png')
    attach(path.join('/old/data/uploads/comments', 'moved.png'))

    await start()

    expect(fs.existsSync(kept)).toBe(true)
  })

  it('keeps an image whose row was written by a relay on Windows', async () => {
    // A Windows backup restored on macOS or Linux: POSIX basename would return the whole string.
    const kept = place('windows.png')
    attach('C:\\data\\uploads\\comments\\windows.png')

    await start()

    expect(fs.existsSync(kept)).toBe(true)
  })

  it('keeps an unreferenced image written in the last hour', async () => {
    // Another relay on the same data dir may be mid-upload: its file is on disk, its row not yet written.
    const uploading = place('uploading.png', { recent: true })

    await start()

    expect(fs.existsSync(uploading)).toBe(true)
  })

  it('leaves files outside comments/ alone', async () => {
    // Anything under uploads/ outside comments/ belongs to another feature, and no comment row names it.
    const build = place('app.zip', { dir: uploadsDir })

    await start()

    expect(fs.existsSync(build)).toBe(true)
  })

  it('starts when there is no comments directory', async () => {
    await start()
    expect(fs.existsSync(commentsDir())).toBe(false)
  })
})
