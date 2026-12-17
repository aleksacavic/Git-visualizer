// The hourly Worker's work (docs/architecture.md §9 "Retention and the sign-in list"): every hour it rewrites the
// sign-in list from D1, and once a day (the run at 03:00 UTC) deletes the rows past their retention period. It runs
// whether or not anyone uses the site.
// The rewrite is membership.ts's, the same one an approval or removal runs: the whole list from D1, read back, rewritten
// up to three more times. Without CF_API_TOKEN and the identifiers it reports "not-configured" and writes nothing.
// It writes only when D1 confirms that its own OWNER_EMAIL is the owner the site knows (audit P6-11): the site records
// the owner's email hash when the owner uses the portal. Before that it reports "owner-unconfirmed"; with another
// email, "owner-mismatch"; either way it writes nothing, so a Worker set up with the wrong secret can't lock the owner
// out. Retention runs whether or not the rewrite worked.
import { cfConfig } from "./cloudflare.ts";
import { emailHash } from "./email.ts";
import type { Env } from "./env.ts";
import { rewriteSignInList, type RewriteState } from "./membership.ts";
import { ownerHash, retention } from "./store.ts";

/** The UTC hour of the daily clean-up. */
export const RETENTION_HOUR = 3;

export type HourlyResult = { signInList: RewriteState | "owner-unconfirmed" | "owner-mismatch"; writes: number; retention: "ran" | "not-this-hour" };

/** Whether D1 confirms the Worker's OWNER_EMAIL; "unset" when the rewrite isn't configured (it then writes nothing). */
async function ownerCheck(env: Env): Promise<"confirmed" | "unset" | "owner-unconfirmed" | "owner-mismatch"> {
  if (!cfConfig(env) || !env.OWNER_EMAIL?.trim()) return "unset";
  const known = await ownerHash(env.DB);
  if (known === null) return "owner-unconfirmed";
  return known === (await emailHash(env.OWNER_EMAIL)) ? "confirmed" : "owner-mismatch";
}

export async function hourly(env: Env, now: Date, f: typeof fetch = (...a) => fetch(...a)): Promise<HourlyResult> {
  const owner = await ownerCheck(env);
  const r = owner === "owner-unconfirmed" || owner === "owner-mismatch" ? { state: owner, writes: 0 } : await rewriteSignInList(env, f);
  if (now.getUTCHours() !== RETENTION_HOUR) return { signInList: r.state, writes: r.writes, retention: "not-this-hour" };
  await retention(env.DB, now);
  return { signInList: r.state, writes: r.writes, retention: "ran" };
}
