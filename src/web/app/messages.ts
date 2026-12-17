// UnderGit's own words for a failed scan (docs/architecture.md §6): GitHub's text is never shown. When GitHub says
// when its allowance comes back, so does the message; when the scan ran out of time, it says what to do about it
// (D-24: a longer time limit, or fewer folders). Platform-free.
import { GitHubError } from "./github/errors.ts";

/** A date as the visitor's browser shows it, from an ISO time; an unreadable one shows as given. */
export function when(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function describeFailure(e: unknown, timeMs?: number): string {
  if (!(e instanceof GitHubError)) return "Something went wrong. Try again.";
  const back = e.resetAt ? ` GitHub's allowance comes back at ${when(e.resetAt)}.` : "";
  const time = e.kind === "limit" && e.limit === "time"
    ? ` ${timeMs ? `It had ${Math.round(timeMs / 60_000)} minutes. ` : ""}Choose a longer time limit, or untick folders you don't need, and scan again.`
    : "";
  return e.message + back + time;
}
