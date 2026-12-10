-- #1327: the one row a removed member's comments move to. `comments.author_id` is NOT NULL and the table cannot be
-- rebuilt to change that (comment_attachments references it), so a removal hands the comments to this row instead.
-- It is not a person: it has no password and is left out wherever members are listed or managed (lib/removedMember.ts).
ALTER TABLE users ADD COLUMN placeholder INTEGER NOT NULL DEFAULT 0 CHECK (placeholder IN (0, 1));
CREATE UNIQUE INDEX users_one_placeholder ON users(placeholder) WHERE placeholder = 1;
