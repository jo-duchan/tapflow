-- Build ids are never reused across manual delete, TTL purge, or app delete.
-- Rebuilding `builds` with AUTOINCREMENT is unsafe here: every .sql migration runs inside a
-- transaction with foreign_keys = ON (PRAGMA foreign_keys = OFF is a no-op inside a transaction),
-- so DROP TABLE builds would cascade-delete comments and fail on recordings/flow_runs FKs.
CREATE TABLE build_id_high_water (
  only INTEGER PRIMARY KEY CHECK (only = 1),
  high_water INTEGER NOT NULL
);

INSERT INTO build_id_high_water VALUES (1, COALESCE((SELECT MAX(id) FROM builds), 0));

CREATE TRIGGER builds_id_never_reused AFTER INSERT ON builds BEGIN
  SELECT RAISE(ABORT, 'build id already used') WHERE NEW.id <= (SELECT high_water FROM build_id_high_water);
  UPDATE build_id_high_water SET high_water = NEW.id;
END;

CREATE TRIGGER builds_id_immutable BEFORE UPDATE OF id ON builds WHEN NEW.id <> OLD.id BEGIN
  SELECT RAISE(ABORT, 'build id cannot change');
END;
