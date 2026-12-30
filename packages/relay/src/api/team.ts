import http from 'http'
import crypto from 'crypto'
import { getDb } from '../db.js'
import { requireRole } from '../middleware/auth.js'
import { json, readJson } from '../router.js'
import type { AuthChange } from '../lib/connectionAuth.js'
import { sendMail } from '../lib/mailer.js'
import { config } from '../lib/config.js'
import { normalizeEmail } from '../lib/email.js'
import { isMemberEmail } from './invitations.js'
import { buildInviteBaseUrl, forTeammates, resolvePublicBaseUrl, type TunnelRuntime } from '../lib/publicUrl.js'
import { hashToken } from '../lib/tokenHash.js'
import { removeMember } from '../lib/removedMember.js'
import { revokePendingInvitationsFrom } from '../lib/pendingInvitations.js'

export function handleListMembers(req: http.IncomingMessage, res: http.ServerResponse): void {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  const db = getDb()
  const members = db.prepare(
    'SELECT id, email, display_name, role, joined_at FROM users WHERE placeholder = 0 ORDER BY joined_at ASC'
  ).all()
  json(res, 200, members)
}

export async function handleInvite(req: http.IncomingMessage, res: http.ServerResponse, tunnel?: TunnelRuntime): Promise<void> {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  const body = await readJson<{ email?: string; role?: string }>(req)
  // Checked again once the body is in: a request can hold its body back while the caller is demoted or
  // removed, and the invitation would still be written. Nothing awaits between this check and the INSERT.
  const checked = requireRole(req, res, ['Admin'])
  if (!checked) return
  const email = body.email ? normalizeEmail(body.email) : ''
  // Inviting a member would only produce a link that is refused on accept.
  if (email && isMemberEmail(email)) return json(res, 409, { error: 'Already a member' })
  const role = ['Admin', 'Developer', 'QA', 'Viewer'].includes(body.role ?? '')
    ? body.role!
    : 'QA'

  const token = crypto.randomBytes(32).toString('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString()

  const db = getDb()
  // The row holds sha256(token), not the token: the link below is the only place the raw value exists (#1378).
  // The inviter is the caller the second check just confirmed, so a demotion that landed while the body
  // was held back cannot leave an invitation recorded under someone who was no longer an Admin (#1252).
  db.prepare('INSERT INTO invitations (token, email, role, expires_at, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), email || null, role, expiresAt, checked.userId, now.toISOString())

  // The dashboard copies the same link the mail carries (#788). It gets null when the only address is
  // the mail's localhost fallback or a loopback relay.url, and builds from the browser's origin instead.
  const inviteUrl = `${buildInviteBaseUrl(config, tunnel)}/invite?token=${token}`
  const offered = forTeammates(resolvePublicBaseUrl(config, tunnel)) === null ? null : inviteUrl

  let emailSent = false
  if (email) {
    const html = `<p>You've been invited to join tapflow as <strong>${role}</strong>.</p>
<p><a href="${inviteUrl}">Accept invitation</a></p>
<p>This link expires in 7 days.</p>`
    emailSent = await sendMail(email, 'You have been invited to tapflow', html)
  }

  json(res, 201, { token, emailSent, inviteUrl: offered })
}

export async function handleUpdateMember(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>,
  onAuthChanged: (affected?: AuthChange) => void = () => {},
): Promise<void> {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  const body = await readJson<{ role?: string }>(req)
  // Checked again once the body is in, as in handleInvite: a demoted Admin must not restore their own role
  // or change another's. Nothing awaits between this check and the UPDATE.
  if (!requireRole(req, res, ['Admin'])) return
  if (!body.role || !['Admin', 'Developer', 'QA', 'Viewer'].includes(body.role)) {
    return json(res, 400, { error: 'Valid role required' })
  }

  const db = getDb()
  const role = body.role
  const changed = db.transaction(() => {
    const result = db.prepare('UPDATE users SET role = ? WHERE id = ? AND placeholder = 0').run(role, params.id)
    if (result.changes === 0) return false
    // Losing Admin revokes the pending invitations they sent, in the same transaction, so the links
    // never outlive the authority that issued them. See lib/pendingInvitations.ts for the decision.
    if (role !== 'Admin') revokePendingInvitationsFrom(db, Number(params.id))
    return true
  })()
  if (!changed) return json(res, 404, { error: 'Member not found' })
  // A demoted Admin's agent tokens stop working now, including on sockets already open.
  onAuthChanged({ userId: Number(params.id) })
  json(res, 200, { ok: true })
}

export function handleDeleteMember(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>,
  onAuthChanged: (affected?: AuthChange) => void = () => {},
): void {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  // Parsed once and used by both checks: comparing the raw segment while removing by `Number()` let
  // `0x1` or `01` past the self check and remove the caller.
  const id = Number(params.id)
  if (!Number.isSafeInteger(id)) return json(res, 404, { error: 'Member not found' })
  if (id === auth.userId) return json(res, 400, { error: 'Cannot remove yourself' })

  // Their builds, recordings and comments stay (#1327); see lib/removedMember.ts.
  if (!removeMember(getDb(), id)) return json(res, 404, { error: 'Member not found' })
  // Their cookie and PATs (cascaded) stop working on HTTP at once; this closes their open sockets too.
  onAuthChanged({ userId: id })
  json(res, 204, null)
}

/**
 * Pending invitations for the Team page (#1252): unused, unrevoked and unexpired, soonest to expire
 * first. The token and its hash never leave the relay; an Admin revokes by id. `invited_by` and the
 * inviter fields are null for invitations made before the inviter was recorded.
 */
export function handleListPendingInvitations(req: http.IncomingMessage, res: http.ServerResponse): void {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  const db = getDb()
  const invitations = db.prepare(`
    SELECT invitations.id, invitations.email, invitations.role, invitations.created_at,
           invitations.expires_at, invitations.invited_by,
           inviter.email AS inviter_email, inviter.display_name AS inviter_display_name
    FROM invitations
    LEFT JOIN users AS inviter ON inviter.id = invitations.invited_by
    WHERE invitations.used_at IS NULL AND invitations.revoked_at IS NULL
      AND datetime(invitations.expires_at) > datetime('now')
    ORDER BY datetime(invitations.expires_at) ASC, invitations.id ASC
  `).all()
  json(res, 200, invitations)
}

/**
 * Revoke one pending invitation by id. Only a pending row can be revoked, so a used, expired,
 * already revoked or unknown id all answer the same 404 and change nothing.
 */
export function handleRevokeInvitation(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  params: Record<string, string>,
): void {
  const auth = requireRole(req, res, ['Admin'])
  if (!auth) return

  const id = Number(params.id)
  if (!Number.isSafeInteger(id)) return json(res, 404, { error: 'Invitation not found' })

  const result = getDb().prepare(`
    UPDATE invitations SET revoked_at = datetime('now')
    WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
      AND datetime(expires_at) > datetime('now')
  `).run(id)
  if (result.changes === 0) return json(res, 404, { error: 'Invitation not found' })
  json(res, 204, null)
}
