-- Settings the site and the hourly Worker share (docs/architecture.md §9; audit P6-11). One row now: `owner_hash`, the
-- SHA-256 (hex) of the owner's canonical email, written by the site when the owner, signed in through Access, uses
-- the portal. The hourly Worker rewrites the sign-in list only when its own OWNER_EMAIL hashes to it, so a Worker set
-- up with another email can't write a list without the real owner. Permanent; never touched by retention.
CREATE TABLE settings (
  key     TEXT PRIMARY KEY NOT NULL,
  value   TEXT NOT NULL,
  updated TEXT NOT NULL
);
