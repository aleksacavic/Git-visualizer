// The server's reads and writes of D1 (docs/architecture.md §9), each one statement: the approval check, the daily
// counters (one atomic upsert), the usage log, access requests, and the retention clean-up of the hourly Worker.
// The reads go to D1's primary: UnderGit opens no read-replica session, and read replication stays off.
import type { D1Database } from "./env.ts";

const DAY_MS = 86_400_000;

/** The UTC day of a time, as D1's `counters.day` holds it. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

/** The grant's state for a canonical email, or null when there is no row. Throws on a D1 error (the caller refuses). */
export async function grantState(db: D1Database, email: string): Promise<"active" | "removed" | null> {
  const row = await db.prepare("SELECT state FROM grants WHERE email = ?").bind(email).first<{ state: string }>();
  if (!row) return null;
  return row.state === "active" ? "active" : "removed";
}

/** Adds one to today's counter for `key` and returns the new count: one atomic upsert, so concurrent requests can't share a place. */
export async function count(db: D1Database, now: Date, key: string): Promise<number> {
  const row = await db
    .prepare("INSERT INTO counters (day, key, n) VALUES (?, ?, 1) ON CONFLICT (day, key) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(dayOf(now), key)
    .first<{ n: number }>();
  if (!row) throw new Error("counter");
  return row.n;
}

export type UsageRow = { kind: string; errorKind: string | null; files: number; bytes: number; ms: number };

export async function logUsage(db: D1Database, email: string, now: Date, u: UsageRow): Promise<void> {
  await db
    .prepare("INSERT INTO usage (email, at, kind, files, bytes, ms, error_kind) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(email, now.toISOString(), u.kind, u.files, u.bytes, u.ms, u.errorKind)
    .run();
}

/** Stores a request unless the email already has a pending one (the unique index). True if a row was added. */
export async function addRequest(db: D1Database, email: string, note: string, ipHash: string, now: Date): Promise<boolean> {
  const r = await db
    .prepare("INSERT INTO requests (email, note, status, created, ip_hash) VALUES (?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING")
    .bind(email, note, now.toISOString(), ipHash)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** The retention periods of §9's table, in days. `membership` is never touched. */
export const RETENTION = { requests: 90, usage: 365, counters: 2, removedGrants: 90 } as const;

/** Deletes the rows past their retention period, as one batch. */
export async function retention(db: D1Database, now: Date): Promise<void> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
  await db.batch([
    db.prepare("DELETE FROM requests WHERE created < ?").bind(before(RETENTION.requests)),
    db.prepare("DELETE FROM usage WHERE at < ?").bind(before(RETENTION.usage)),
    // Today and yesterday are kept: the two days the counters cover.
    db.prepare("DELETE FROM counters WHERE day < ?").bind(dayOf(new Date(now.getTime() - (RETENTION.counters - 1) * DAY_MS))),
    db.prepare("DELETE FROM grants WHERE state = 'removed' AND updated < ?").bind(before(RETENTION.removedGrants)),
  ]);
}

// The owner, as the site knows it (audit P6-11): the hash of the email Access signed in to the portal with. Written
// only when it differs, so a portal visit costs a write once.

/** Records the owner's email hash; true when it changed. */
export async function recordOwner(db: D1Database, hash: string, now: Date): Promise<boolean> {
  const r = await db
    .prepare("INSERT INTO settings (key, value, updated) VALUES ('owner_hash', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated = excluded.updated WHERE settings.value <> excluded.value")
    .bind(hash, now.toISOString())
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** The owner's email hash as the site recorded it, or null before the owner's first portal visit. */
export async function ownerHash(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'owner_hash'").first<{ value: string }>();
  return row?.value ?? null;
}

// Membership (§9 "Seats are budgeted, not promised", AR-27): the grants, the one revision row, and the two
// conditional batches. Each batch writes the grant first, guarded by the revision read at the start, the person's
// version as the portal showed it, and (for an approval) the allocation re-checked against the rows as they are now;
// then advances the revision only if that write happened (the grant's new version is there and the revision is still
// the one read, and `changes() = 1`: the grant statement just before it, in this batch, wrote a row, Codex CR-11).
// Every grant write advances the revision in the same batch, so the second statement can't fire without the first.
// Nothing is written when any check fails.

export type Grant = { email: string; state: "active" | "removed"; version: number; updated: string };
export type Membership = { revision: number; grants: Grant[] };

/** The revision and every grant, read in one batch (one transaction), so the two agree. */
export async function readMembership(db: D1Database): Promise<Membership> {
  const [rev, grants] = await db.batch([
    db.prepare("SELECT revision FROM membership WHERE id = 1"),
    db.prepare("SELECT email, state, version, updated FROM grants ORDER BY email"),
  ]);
  const revision = (rev?.results[0] as { revision?: unknown } | undefined)?.revision;
  if (typeof revision !== "number") throw new Error("membership row missing");
  return { revision, grants: (grants?.results ?? []) as Grant[] };
}

export type Approval = { email: string; version: number; revision: number; owner: string; allocation: number; now: Date; requestId?: number };

/**
 * One conditional batch: the grant becomes `active`, the revision advances, and the request (if any) is approved. True
 * if written. For a request, the grant itself is also conditional on the request being still pending, for this email,
 * at the time of the write (Codex CR-1): a request declined while the approval read Cloudflare grants nothing.
 */
export async function commitApproval(db: D1Database, a: Approval): Promise<boolean> {
  const at = a.now.toISOString();
  const pending = a.requestId === undefined ? "" : "AND EXISTS (SELECT 1 FROM requests WHERE id = ?7 AND email = ?1 AND status = 'pending')";
  const binds: unknown[] = [a.email, a.version, at, a.revision, a.owner, a.allocation];
  if (a.requestId !== undefined) binds.push(a.requestId);
  const statements = [
    db
      .prepare(
        `INSERT INTO grants (email, state, version, updated)
         SELECT ?1, 'active', ?2 + 1, ?3
         WHERE (SELECT revision FROM membership WHERE id = 1) = ?4
           AND COALESCE((SELECT version FROM grants WHERE email = ?1), 0) = ?2
           AND NOT EXISTS (SELECT 1 FROM grants WHERE email = ?1 AND state = 'active')
           AND (SELECT COUNT(*) FROM grants WHERE state = 'active' AND email NOT IN (?1, ?5)) + 2 <= ?6
           ${pending}
         ON CONFLICT (email) DO UPDATE SET state = 'active', version = grants.version + 1, updated = excluded.updated`,
      )
      .bind(...binds),
    db
      .prepare("UPDATE membership SET revision = revision + 1 WHERE id = 1 AND revision = ?1 AND (SELECT version FROM grants WHERE email = ?2 AND state = 'active') = ?3 AND changes() = 1")
      .bind(a.revision, a.email, a.version + 1),
  ];
  if (a.requestId !== undefined)
    statements.push(
      db
        .prepare("UPDATE requests SET status = 'approved' WHERE id = ?1 AND email = ?2 AND status = 'pending' AND (SELECT revision FROM membership WHERE id = 1) = ?3 AND (SELECT version FROM grants WHERE email = ?2) = ?4 AND changes() = 1")
        .bind(a.requestId, a.email, a.revision + 1, a.version + 1),
    );
  const r = await db.batch(statements);
  // All three or none (Codex CR-11): each statement after the first also requires `changes() = 1`, SQLite's count of
  // rows the statement just before it changed, in this batch's transaction. So the revision advances only if this
  // batch wrote the grant, and the request is marked approved only if this batch advanced the revision: a batch that
  // lost to another change with the same resulting numbers changes nothing.
  return statements.every((_, i) => (r[i]?.meta?.changes ?? 0) === 1);
}

export type Removal = { email: string; version: number; revision: number; now: Date };

/** One conditional batch: the grant becomes `removed` and the revision advances. True if written. Never blocked by the allocation (AR-28). */
export async function commitRemoval(db: D1Database, a: Removal): Promise<boolean> {
  const r = await db.batch([
    db
      .prepare("UPDATE grants SET state = 'removed', version = version + 1, updated = ?1 WHERE email = ?2 AND state = 'active' AND version = ?3 AND (SELECT revision FROM membership WHERE id = 1) = ?4")
      .bind(a.now.toISOString(), a.email, a.version, a.revision),
    db
      .prepare("UPDATE membership SET revision = revision + 1 WHERE id = 1 AND revision = ?1 AND (SELECT version FROM grants WHERE email = ?2 AND state = 'removed') = ?3 AND changes() = 1")
      .bind(a.revision, a.email, a.version + 1),
  ]);
  return (r[0]?.meta?.changes ?? 0) === 1 && (r[1]?.meta?.changes ?? 0) === 1;
}

/** The emails with an `active` grant now (canonical, sorted). */
export async function activeEmails(db: D1Database): Promise<string[]> {
  const r = await db.prepare("SELECT email FROM grants WHERE state = 'active' ORDER BY email").all<{ email: string }>();
  return r.results.map((x) => x.email);
}

export type RequestRow = { id: number; email: string; note: string; status: "pending" | "approved" | "declined"; created: string };

export async function listRequests(db: D1Database): Promise<RequestRow[]> {
  const r = await db.prepare("SELECT id, email, note, status, created FROM requests ORDER BY created DESC, id DESC").all<RequestRow>();
  return r.results;
}

export async function pendingRequest(db: D1Database, id: number): Promise<RequestRow | null> {
  return db.prepare("SELECT id, email, note, status, created FROM requests WHERE id = ? AND status = 'pending'").bind(id).first<RequestRow>();
}

/** Declines a pending request. True if it was pending. Grants nothing and removes nothing. */
export async function declineRequest(db: D1Database, id: number): Promise<boolean> {
  const r = await db.prepare("UPDATE requests SET status = 'declined' WHERE id = ? AND status = 'pending'").bind(id).run();
  return (r.meta?.changes ?? 0) === 1;
}

export type UsageDay = { day: string; scans: number; compares: number; failed: number; files: number; bytes: number; ms: number };
export type UsagePerson = { email: string; scans: number; compares: number; failed: number; files: number; bytes: number; ms: number; last: string };

const USAGE_SUMS = `SUM(kind = 'scan') AS scans, SUM(kind = 'compare') AS compares, SUM(kind = 'failed') AS failed,
  SUM(files) AS files, SUM(bytes) AS bytes, SUM(ms) AS ms`;

/** Usage since a time: counts by UTC day and by person. */
export async function usageSince(db: D1Database, since: Date): Promise<{ byDay: UsageDay[]; byPerson: UsagePerson[] }> {
  const from = since.toISOString();
  const [days, people] = await db.batch([
    db.prepare(`SELECT substr(at, 1, 10) AS day, ${USAGE_SUMS} FROM usage WHERE at >= ? GROUP BY day ORDER BY day DESC`).bind(from),
    db.prepare(`SELECT email, ${USAGE_SUMS}, MAX(at) AS last FROM usage WHERE at >= ? GROUP BY email ORDER BY email`).bind(from),
  ]);
  return { byDay: (days?.results ?? []) as UsageDay[], byPerson: (people?.results ?? []) as UsagePerson[] };
}
