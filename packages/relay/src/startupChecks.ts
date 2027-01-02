import { createLogger } from '@tapflowio/agent-core'
import { getDb } from './db.js'
import type { LaunchDefaults } from './lib/config.js'
import { AGENT_SCOPE } from './lib/connectionAuth.js'
import { EMAIL_KEY_SQL } from './lib/email.js'
import { unmatchedLaunchKeys } from './lib/launchDefaults.js'

const logger = createLogger('relay')

/**
 * What an operator should hear once, at start: a setting or a stored row that will not do what it looks like. Each
 * check reads and warns, and what it finds never stops the relay from starting.
 */
export function runStartupChecks(launchDefaults: LaunchDefaults | undefined): void {
  warnOrphanedAgentTokens()
  warnDuplicateEmails()
  warnUnmatchedLaunchDefaults(launchDefaults)
}

/**
 * An install upgrading to a relay that checks an agent token's owner stops connecting agents whose
 * token belongs to a since-demoted Admin. Say how many at boot, with the fix, rather than leaving the
 * operator to read 1008s off each agent.
 */
function warnOrphanedAgentTokens(): void {
  const row = getDb().prepare(`
    SELECT COUNT(*) AS n FROM personal_access_tokens pat JOIN users u ON u.id = pat.user_id
    WHERE u.role <> 'Admin'
      AND (',' || REPLACE(pat.scope, ' ', '') || ',') LIKE '%,${AGENT_SCOPE},%'
      AND (pat.expires_at IS NULL OR datetime(pat.expires_at) > datetime('now'))
  `).get() as { n: number }
  if (row.n > 0) {
    logger.warn(`${row.n} agent token(s) belong to a member who is no longer an Admin and will be refused. An Admin must issue a new agent token (Dashboard → Settings → Tokens) for each agent that uses one.`)
  }
}

/**
 * Migration 014 normalizes stored addresses but leaves alone any two that normalize to the same one —
 * rewriting them would break `UNIQUE(email)` and the migration with it. Each still signs in by its
 * exact address; name them so an Admin can remove the duplicate.
 */
function warnDuplicateEmails(): void {
  const groups = getDb().prepare(`
    SELECT ${EMAIL_KEY_SQL} AS email, GROUP_CONCAT(id) AS ids FROM users
    GROUP BY ${EMAIL_KEY_SQL} HAVING COUNT(*) > 1
  `).all() as { email: string; ids: string }[]
  for (const g of groups) {
    logger.warn(`Accounts ${g.ids} differ only in letter case or spaces (${g.email}). Each signs in only with its exact address; remove the duplicate in Dashboard → Settings → Team.`)
  }
}

function warnUnmatchedLaunchDefaults(launchDefaults: LaunchDefaults | undefined): void {
  const keys = launchDefaults?.keys()
  if (!keys) return
  const uploaded = (getDb().prepare('SELECT DISTINCT bundle_id FROM builds WHERE bundle_id IS NOT NULL').all() as { bundle_id: string }[]).map((r) => r.bundle_id)
  for (const warning of unmatchedLaunchKeys(keys, uploaded)) logger.warn(warning)
}
