-- #1252: a pending invitation can be listed and revoked, and it records who sent it. Until now the row
-- held only the hashed token, so no Admin could see another Admin's invitations or turn one off, and a
-- removed or demoted Admin's links kept working for their seven days.
-- `invited_by` is NULL for invitations made before this migration: nobody recorded who sent those, and
-- they stay listable and revocable by any Admin until they expire. ON DELETE SET NULL follows
-- flow_runs.created_by (015): removing a member must not fail on the invitations they sent, which are
-- revoked in the same transaction (lib/removedMember.ts).
-- `created_at` is NULL for those older rows too. It has no DEFAULT because SQLite refuses a
-- non-constant default on an added column; the invite handler writes it.
ALTER TABLE invitations ADD COLUMN invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE invitations ADD COLUMN created_at TEXT;
ALTER TABLE invitations ADD COLUMN revoked_at TEXT;
