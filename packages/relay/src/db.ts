import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import { PlatformError } from '@tapflowio/agent-core'
import { hashToken } from './lib/tokenHash.js'

let db: Database.Database | null = null

export function getDb(): Database.Database {
  if (!db) throw new PlatformError('DB not initialized — call initDb() first')
  return db
}

/** Whether `initDb` has run — for a socket handler that touches the database when one is there. */
export function isDbOpen(): boolean {
  return db !== null
}

export function closeDb(): void {
  db?.close()
  db = null
}

export function initDb(dbPath: string): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  runMigrations()
}

function runMigrations(): void {
  const d = getDb()
  d.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      name    TEXT NOT NULL UNIQUE,
      run_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `)

  const migrationsDir = path.join(import.meta.dirname, 'migrations')
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()

  const ran = new Set(
    (d.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name)
  )

  for (const file of files) {
    if (ran.has(file)) continue
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8')
    d.transaction(() => {
      d.exec(sql)
      d.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file)
    })()
  }

  hashStoredTokens(d)
}

/**
 * 025 — until #1378 an invitation and a password-reset token were stored as the raw bearer value, so a
 * copied database file could accept a pending invite or reset a password. SQLite has no sha256, so the
 * rewrite is here rather than in a `.sql` file, recorded in `_migrations` under its own name so it runs
 * once. Hashing the value already stored keeps links that were sent valid: a lookup hashes what the
 * link carries, which is the same string.
 *
 * Exported for the test that starts from a database written by the old code.
 */
export function hashStoredTokens(d: Database.Database = getDb()): void {
  const name = '025_hash_invite_and_reset_tokens'
  if (!d.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(name)) {
    d.transaction(() => {
      for (const table of ['invitations', 'password_reset_tokens']) {
        const rows = d.prepare(`SELECT id, token FROM ${table}`).all() as { id: number; token: string }[]
        const update = d.prepare(`UPDATE ${table} SET token = ? WHERE id = ?`)
        for (const row of rows) update.run(hashToken(row.token), row.id)
      }
      d.prepare('INSERT INTO _migrations (name) VALUES (?)').run(name)
    })()
  }
  checkpointTokenRewrite(d)
}

/**
 * The rewrite lands in the WAL first, and the database file keeps the pages the raw tokens were on until
 * a checkpoint copies them across. A copy of that file taken before one would still hold a token that
 * accepts an invitation or resets a password (#1378).
 *
 * This runs on every start until a checkpoint completes, not once with the rewrite: a checkpoint that
 * reports busy has already committed the rewrite marker, so tying the two together would skip it on the
 * next start and leave the raw values in the file. The rewrite marker stays as it is, so the hashes are
 * never hashed twice and a link already sent keeps working. A checkpoint that cannot finish stops
 * startup rather than serve requests from a database that still holds them.
 */
function checkpointTokenRewrite(d: Database.Database): void {
  const done = '025_hash_invite_and_reset_tokens_checkpointed'
  if (d.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(done)) return
  const [{ busy }] = d.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[]
  if (busy) {
    throw new PlatformError(
      'WAL checkpoint did not complete after hashing the stored invitation and reset tokens; ' +
      'old token values may remain in the database file. Close any other connection to the database and start the relay again.',
    )
  }
  d.prepare('INSERT INTO _migrations (name) VALUES (?)').run(done)
}
