// The hourly Worker's work (docs/architecture.md §9 "Retention and the sign-in list"): every hour it rewrites the
// sign-in list from D1, and once a day (the run at 03:00 UTC) deletes the rows past their retention period. It runs
// whether or not anyone uses the site.
//
// As built in step E: the sign-in list rewrite is step F's. It needs CF_API_TOKEN (Access apps and policies edit),
// which step F creates and checks first; until then the "UnderGit members" policy holds the owner only, written once
// at deployment, and this run reports the rewrite as skipped. Retention is complete.
import type { Env } from "./env.ts";
import { retention } from "./store.ts";

/** The UTC hour of the daily clean-up. */
export const RETENTION_HOUR = 3;

export type HourlyResult = { signInList: "skipped-until-step-f"; retention: "ran" | "not-this-hour" };

export async function hourly(env: Env, now: Date): Promise<HourlyResult> {
  const signInList = "skipped-until-step-f" as const;
  if (now.getUTCHours() !== RETENTION_HOUR) return { signInList, retention: "not-this-hour" };
  await retention(env.DB, now);
  return { signInList, retention: "ran" };
}
