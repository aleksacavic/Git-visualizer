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
