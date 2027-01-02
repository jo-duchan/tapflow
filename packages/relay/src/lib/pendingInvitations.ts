import type Database from 'better-sqlite3'

/**
 * Revoke every pending invitation one member sent (#1252).
 *
 * The safer default, chosen over letting them run out their seven days: an invitation is a bearer
 * credential that can grant Admin, issued under authority the sender no longer holds once they are
 * demoted or removed. The cost of revoking is that another Admin sends a fresh invitation, which
 * takes seconds; the cost of keeping one is a week in which a link nobody on the team may even know
 * about still creates an account. Revoking is final: promoting the sender back does not revive the
 * link, because the person holding it may not be the person it was sent to.
 *
 * Callers run this in the same transaction as the role change or the removal, so there is no moment
 * where the member has lost Admin and their invitations still work. Invitations made before the
 * inviter was recorded have `invited_by` NULL and cannot be matched to a sender; they stay pending
 * until they expire or an Admin revokes them from the list.
 */
export function revokePendingInvitationsFrom(db: Database.Database, userId: number): void {
  db.prepare(`
    UPDATE invitations SET revoked_at = datetime('now')
    WHERE invited_by = ? AND used_at IS NULL AND revoked_at IS NULL
      AND datetime(expires_at) > datetime('now')
  `).run(userId)
}
