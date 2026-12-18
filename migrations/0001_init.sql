-- UnderGit's D1 database (docs/architecture.md §9 "D1 tables"). Times are ISO 8601 UTC strings, so they sort as text.
-- Emails are stored in their canonical form: trimmed and lower-cased.

-- Who may use UnderGit: D1 alone decides (§9). One row per person; `removed` rows go 90 days after removal.
CREATE TABLE grants (
  email   TEXT PRIMARY KEY NOT NULL,
  state   TEXT NOT NULL CHECK (state IN ('active', 'removed')),
  version INTEGER NOT NULL DEFAULT 1,
  updated TEXT NOT NULL
);

-- Access requests from the public form: one pending request per email (the unique index). Kept 90 days.
CREATE TABLE requests (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  email   TEXT NOT NULL,
  note    TEXT NOT NULL DEFAULT '',
  status  TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  created TEXT NOT NULL,
  ip_hash TEXT NOT NULL
);
CREATE UNIQUE INDEX requests_one_pending ON requests (email) WHERE status = 'pending';
CREATE INDEX requests_created ON requests (created);

-- The usage log: closed values and bounded numbers only, never a repository, path, code or token. Kept 12 months.
CREATE TABLE usage (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  at         TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('scan', 'compare', 'failed')),
  files      INTEGER NOT NULL CHECK (files >= 0),
  bytes      INTEGER NOT NULL CHECK (bytes >= 0),
  ms         INTEGER NOT NULL CHECK (ms >= 0),
  error_kind TEXT
);
CREATE INDEX usage_at ON usage (at);

-- Daily limits, each one atomic upsert. Kept 2 days.
CREATE TABLE counters (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (day, key)
);

-- The one revision row that serializes approvals and removals (AR-27). Permanent; never touched by retention.
CREATE TABLE membership (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
);
INSERT INTO membership (id, revision) VALUES (1, 0);
