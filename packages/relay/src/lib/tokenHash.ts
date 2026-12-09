import crypto from 'crypto'

/**
 * Invitation and password-reset tokens are stored as their SHA-256, the way personal access tokens are
 * (`hashPat` in `middleware/auth.ts`). A copy of the database then holds nothing that can be replayed:
 * the raw token exists only in the link that is mailed or copied (#1378).
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}
