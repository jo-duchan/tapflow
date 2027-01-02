import type { WebSocket } from 'ws'
import { getDb } from './db.js'
import type { Ownership } from './Ownership.js'

/** What people are shown for whoever is behind a connection. Nothing decides access by these: that is `Ownership`. */
export class PeopleNames {
  constructor(private readonly owners: Pick<Ownership, 'userOf'>) {}

  /** What to call a person to their teammates (#1087): their display name, else the part of the email before `@` —
   *  the rule `/auth/me` uses. `local` for a loopback client with no credential, as `holderLabel`. */
  personName(ws: WebSocket): string {
    const id = Number(this.owners.userOf(ws))
    if (!Number.isInteger(id)) return 'local'
    try {
      const row = getDb().prepare('SELECT email, display_name FROM users WHERE id = ?').get(id) as { email: string; display_name: string | null } | undefined
      if (!row) return 'unknown'
      return row.display_name ?? row.email.split('@')[0]!
    } catch {
      return 'unknown'
    }
  }

  /** Who to show behind a holder: the signed-in user's email, or `local` for a loopback client with no
   *  credential. A label for people only — nothing reads it back. */
  holderLabel(ws: WebSocket): string {
    const user = this.owners.userOf(ws)
    const id = Number(user)
    if (!Number.isInteger(id)) return 'local'
    try {
      const row = getDb().prepare('SELECT email FROM users WHERE id = ?').get(id) as { email: string } | undefined
      return row?.email ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }
}
