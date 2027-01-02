import crypto from 'crypto'
import type Database from 'better-sqlite3'
import { revokePendingInvitationsFrom } from './pendingInvitations.js'

/**
 * The row a removed member's comments are handed to (#1327). `comments.author_id` is NOT NULL and
 * `comments` cannot be rebuilt (`comment_attachments` references it), so a comment needs some author once
 * its writer is gone. There is one such row, marked `placeholder = 1`; the schema refuses a second.
 *
 * **Found by the flag, never by the address.** An Admin may invite any address, so one shaped like this
 * row's may belong to a real person — looked up by email, a removal would hand them someone else's comments,
 * and they could then delete them. The random suffix keeps a person from holding it before the row exists.
 *
 * It is not a member: `password_hash` is NULL, which is what keeps it from signing in, and the team routes
 * that list members or act on one by an id from the request (list; role, remove, reset link) leave it out — a reset link is the only way it
 * could be given a password.
 */
export function removedMemberId(db: Database.Database): number {
  const row = db.prepare('SELECT id FROM users WHERE placeholder = 1').get() as { id: number } | undefined
  if (row) return row.id
  const email = `removed-member-${crypto.randomBytes(4).toString('hex')}@tapflow.invalid`
  return Number(db.prepare(
    "INSERT INTO users (email, display_name, role, password_hash, placeholder) VALUES (?, 'Removed member', 'Viewer', NULL, 1)",
  ).run(email).lastInsertRowid)
}

/**
 * Remove a member and keep what they made: builds and recordings stay with no uploader, comments move to the
 * removed-member row (created only when there is a comment to move), and the pending invitations they sent
 * are revoked (#1252; see lib/pendingInvitations.ts). One transaction, so a failure leaves the
 * member and everything that pointed at them as they were. Returns false when no member has that id.
 */
export function removeMember(db: Database.Database, userId: number): boolean {
  return db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND placeholder = 0').get(userId)) return false
    db.prepare('UPDATE builds SET uploader_id = NULL WHERE uploader_id = ?').run(userId)
    db.prepare('UPDATE recordings SET uploader_id = NULL WHERE uploader_id = ?').run(userId)
    if (db.prepare('SELECT 1 FROM comments WHERE author_id = ? LIMIT 1').get(userId)) {
      db.prepare('UPDATE comments SET author_id = ? WHERE author_id = ?').run(removedMemberId(db), userId)
    }
    revokePendingInvitationsFrom(db, userId)
    db.prepare('DELETE FROM users WHERE id = ?').run(userId)
    return true
  })()
}
