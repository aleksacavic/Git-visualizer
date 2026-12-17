// The hourly Worker's work (docs/architecture.md §9 "Retention and the sign-in list"): every hour it rewrites the
// sign-in list from D1, and once a day (the run at 03:00 UTC) deletes the rows past their retention period. It runs
// whether or not anyone uses the site.
// The rewrite is membership.ts's, the same one an approval or removal runs: the whole list from D1, read back, rewritten
// up to three more times. Without CF_API_TOKEN and the identifiers it reports "not-configured" and writes nothing.
// Retention runs whether or not the rewrite worked.
import type { Env } from "./env.ts";
import { rewriteSignInList, type RewriteState } from "./membership.ts";
import { retention } from "./store.ts";

/** The UTC hour of the daily clean-up. */
export const RETENTION_HOUR = 3;

export type HourlyResult = { signInList: RewriteState; writes: number; retention: "ran" | "not-this-hour" };

export async function hourly(env: Env, now: Date, f: typeof fetch = (...a) => fetch(...a)): Promise<HourlyResult> {
  const r = await rewriteSignInList(env, f);
  if (now.getUTCHours() !== RETENTION_HOUR) return { signInList: r.state, writes: r.writes, retention: "not-this-hour" };
  await retention(env.DB, now);
  return { signInList: r.state, writes: r.writes, retention: "ran" };
}
