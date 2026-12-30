-- 028_oidc_identities.sql
-- The provider identity behind an OIDC SSO sign-in (#1594): one row per (issuer, subject)
-- pair, linked to the tapflow account it signs in to. The pair is the identity, so a person
-- who changes email at the provider keeps landing on the same account. Removing a member
-- deletes their users row, and the cascade takes the identity with it.
CREATE TABLE IF NOT EXISTS oidc_identities (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer     TEXT NOT NULL,
  subject    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (issuer, subject)
);

CREATE INDEX IF NOT EXISTS oidc_identities_user_id ON oidc_identities (user_id);
