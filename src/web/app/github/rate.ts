// GitHub's hourly allowance as one job sees it (docs/architecture.md §5 "As built for D-24"): the rate headers as last
// seen, the requests still out, and the requests whose answer never said what they cost. Shared by a comparison's two
// clients (Codex BR-1, BR-2), so its commits count against one allowance.
//
// What GitHub really has left is at least its latest count, less the requests it may have counted since: those still
// out, and those that ended without a count (the connection broke, or the answer had no rate header; Codex review 6
// round 2, BR-3). A request ended that way stays counted until an answer to a request started after it ends brings a
// newer count, which includes it. A request starts only if that floor covers it and what is kept in hand. When only the
// requests still out stand in the way and the latest count alone would cover it, it waits for an answer and looks again
// rather than failing (BR-12): answers in flight together arrive in any order.

/** GitHub's rate headers, as last seen. */
export type Rate = { limit: number | null; remaining: number | null; resetAt: number | null };

/**
 * What a job's clients share: GitHub's rate headers as last seen, the window (reset) the count in them is from (Codex
 * BR-37: the newest reset seen can be newer than the count, when an answer brought a reset and no count), the number
 * of the first request started after the newest reset was seen (BR-47: a request from then on is in that window or a
 * later one), when the requests of the last second started (the pace), how many requests are out without an answer,
 * how many have started (each request's number), the requests that ended without a count (each kept as the number the
 * next request to start would have), and who waits for an answer.
 */
export type Shared = { rate: Rate; countWindow: number | null; windowFrom: number; starts: number[]; out: number; started: number; uncounted: number[]; waiting: (() => void)[] };
export const newShared = (): Shared => ({ rate: { limit: null, remaining: null, resetAt: null }, countWindow: null, windowFrom: 0, starts: [], out: 0, started: 0, uncounted: [], waiting: [] });

/** What GitHub's latest count leaves once the requests that ended without a count are taken off; null if it never said. */
export function leftOf(s: Shared): number | null {
  return s.rate.remaining === null ? null : s.rate.remaining - s.uncounted.length;
}

/**
 * Whether a request may start now, `keep` requests kept in hand: "yes"; "wait" for one of the requests still out to be
 * answered, when only they stand in the way; or "no", when what GitHub has said already shows it can't.
 */
export function admit(s: Shared, keep: number): "yes" | "wait" | "no" {
  const left = leftOf(s);
  if (left === null || left - s.out >= 1 + keep) return "yes";
  return s.out > 0 && left >= 1 + keep ? "wait" : "no";
}

/** A request starts: its number. */
export function begin(s: Shared): number {
  s.out++;
  return s.started++;
}

/** A request ends, with GitHub's count in its answer (`counted`) or without it; anyone waiting looks again. */
export function end(s: Shared, counted: boolean): void {
  s.out--;
  if (!counted) s.uncounted.push(s.started);
  for (const wake of s.waiting.splice(0)) wake();
}

/** Waits until a request still out ends, or `signal` is aborted. */
export function answered(s: Shared, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      signal?.removeEventListener("abort", done);
      resolve();
    };
    if (signal?.aborted) return resolve();
    s.waiting.push(done);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Whether an answer carries GitHub's remaining count. */
export const hasCount = (h: Headers) => whole(h.get("x-ratelimit-remaining")) !== null;

/**
 * Reads the rate headers of the answer to request number `id`. Answers in flight together arrive in any order, so a
 * count raises what was seen only on positive evidence of a newer window than the stored count's own (Codex review 6
 * rounds 3 to 5, BR-18, BR-37, BR-47). The window a count is from: its own reset; without one, the newest reset seen
 * if its request started after that reset was seen (it can't be from an hour already over); else it can't be placed,
 * and is never tied to a window. So an answer with a newer reset and no count doesn't tie the old count to the new
 * hour, and neither does a count without a reset: the new hour's first placed count replaces the old one, in
 * whichever order they arrive. Within the count's window, or before any window is known, the lowest count is the
 * truth. A count that can't be placed lowers only an old count still waiting for its new hour; once the newest hour
 * has a count of its own, it may be from the hour before, so it is left out, and its request stays counted (as one
 * that ended without a count, BR-3) until a later request's count includes it. A count from an older window than the
 * newest seen is ignored, and the window never moves back.
 */
export function observe(s: Shared, id: number, h: Headers): void {
  const limit = whole(h.get("x-ratelimit-limit"));
  const remaining = whole(h.get("x-ratelimit-remaining"));
  const reset = whole(h.get("x-ratelimit-reset"));
  const rate = s.rate;
  if (reset !== null && rate.resetAt !== null && reset < rate.resetAt) return; // an hour already over says nothing about this one
  if (limit !== null) rate.limit = limit;
  if (reset !== null && (rate.resetAt === null || reset > rate.resetAt)) {
    rate.resetAt = reset;
    s.windowFrom = s.started; // requests started from now on are in this hour or a later one
  }
  if (remaining === null) return;
  const hour = reset ?? (rate.resetAt !== null && id >= s.windowFrom ? rate.resetAt : null);
  if (hour === null && rate.resetAt !== null && s.countWindow === rate.resetAt) {
    s.uncounted.push(s.started); // may have cost one this hour: counted until a later request's count includes it
    return;
  }
  // Newer only against the count's own known window: before any reset, a count is only ever lowered.
  const newer = hour !== null && s.countWindow !== null && hour > s.countWindow;
  rate.remaining = newer || rate.remaining === null ? remaining : Math.min(rate.remaining, remaining);
  if (hour !== null) s.countWindow = hour;
  // A request started after one that ended without a count: its count includes that one.
  s.uncounted = s.uncounted.filter((after) => after > id);
}

export function whole(v: string | null): number | null {
  if (v === null || !/^\d{1,15}$/.test(v.trim())) return null;
  return Number(v.trim());
}
