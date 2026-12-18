// GitHub's hourly allowance as one job sees it (docs/architecture.md §5 "As built for D-24"): the rate headers as last
// seen, the requests still out, and what GitHub's answers prove is left. Shared by a comparison's two clients (Codex
// BR-1, BR-2), so its commits count against one allowance.
//
// The proof (Codex review 6 round 6, BR-52). An answer that says GitHub had `c` left once it counted request `r`
// proves that GitHub has at least `c` less the requests that may have reached it after `r`: every request started but
// `r` and the ones whose answers had come back before `r` started (an answer proves its request was counted before).
// A request whose answer never came stays charged against every count for good: GitHub may count it at any time.
//
// The hour (round 7, BR-58, BR-60, simplified). The tracker keeps the counts of one hour: the newest it has a count
// from. A count's hour is its reset or, without one, the newest reset seen when its request started (a request can't
// be counted in an hour already over); a count made before any reset was seen has no hour, and stands only until a
// count with one arrives (it may be the hour before's: BR-58). A count from a newer hour replaces the hour's counts,
// one from the same hour joins them, one from an older hour is left out. A reset alone changes nothing but the reset
// shown: until the newer hour has a count of its own, the last hour's counts stand for it (an hour starts afresh with
// at least what the last had left, so their proof still holds; BR-60).
//
// A fresh hour (round 8, BR-63). Once answers have named two hours, the newer began while this job ran (an answer
// counted in the older came first), so GitHub started it with its limit (x-ratelimit-limit) and, the token being this
// job's alone, has counted in it only this job's requests: it has at least the limit less every request that may have
// been counted in it, which is every request started but those whose answers named an older hour. That allowance
// joins the newer hour's proof, or opens the hour, as a count of it would, when none is in yet; so a reset alone no
// longer leaves the last hour's cap to strand the scan. Without a known limit, or before two hours are named, the
// evidence is short and the last hour's counts stand, as before (BR-60).
//
// The floor is the hour's best proof, capped by its lowest count less the requests started after that count's answer
// came back (the lowest count in the hour is the truth, BR-18: a defence against counts that disagree). Leaving a
// count out, or capping, only lowers the floor. A request starts when the floor covers it and what is kept in hand
// (every request still out charged). Otherwise it waits for an answer still out, which may prove more (BR-12, BR-57)
// or open a fresh hour (round 8, BR-64: the tracker has no clock, so any request still out may have reached GitHub
// after the turn); it fails at once only when no request is out, as nothing can then change the answer. Before any
// count, admission is optimistic: nothing is known to refuse on (docs/architecture.md §5).

/**
 * GitHub's rate headers, as last seen: `remaining` is the lowest count of the hour the tracker keeps (until a fresh
 * hour has a count of its own, the last hour's).
 */
export type Rate = { limit: number | null; remaining: number | null; resetAt: number | null };

/** What the tracker knew when a request started: how many answers had come back, and the newest reset seen. */
type Start = { answered: number; seen: number | null };

/**
 * The counts of one hour (`key`, its reset; null for counts made before any reset was seen): their best proof (a count
 * plus the answers back when its request started, plus one: the floor is `proof` less the requests started), their
 * lowest cap (`cap`: a count plus the requests started when its answer came back, so the cap is `cap` less the
 * requests started; `from`: the first request it charges) and their lowest count (`low`; null for a fresh hour with no
 * count yet).
 */
type Hour = { key: number | null; proof: number; cap: number; from: number; low: number | null };

/**
 * What a job's clients share: GitHub's rate headers as last seen; when the requests of the last second started (the
 * pace); the requests out (by number), how many have started (each request's number) and how many have been answered;
 * what was known when each request still to be answered started; the hour's counts; who waits for an answer; and, by
 * reset, how many answers named it (round 8, BR-63).
 */
export type Shared = {
  rate: Rate; starts: number[]; out: Set<number>; started: number; answered: number; pending: Map<number, Start>;
  hour: Hour | null; waiting: (() => void)[]; named: Map<number, number>;
};
export const newShared = (): Shared => ({
  rate: { limit: null, remaining: null, resetAt: null }, starts: [], out: new Set(), started: 0, answered: 0,
  pending: new Map(), hour: null, waiting: [], named: new Map(),
});

/** Whether hour `a` is newer than hour `b` (null, no hour, is older than any). */
const newer = (a: number | null, b: number | null) => a !== null && (b === null || a > b);

/** The cap, as what it leaves for a new request now if none of the requests still out it charges reach GitHub. */
function capLeft(s: Shared, h: Hour): number {
  let n = h.cap - s.started;
  for (const id of s.out) if (id >= h.from) n++;
  return n;
}

/** What GitHub has left apart from the requests still out, as far as the answers in show; null before any count. */
export function leftOf(s: Shared): number | null {
  const h = s.hour;
  return h === null ? null : Math.min(h.proof - s.started + s.out.size, capLeft(s, h));
}

/**
 * Whether a request may start now, `keep` requests kept in hand: "yes", when the floor (every request still out
 * charged) covers it; "wait" for an answer still out, which may prove enough or open a fresh hour (BR-57, BR-64); or
 * "no", when none is out.
 */
export function admit(s: Shared, keep: number): "yes" | "wait" | "no" {
  const h = s.hour;
  if (h === null || Math.min(h.proof, h.cap) - s.started >= 1 + keep) return "yes";
  return s.out.size === 0 ? "no" : "wait";
}

/** A request starts: its number. */
export function begin(s: Shared): number {
  s.pending.set(s.started, { answered: s.answered, seen: s.rate.resetAt });
  s.out.add(s.started);
  return s.started++;
}

/**
 * Request number `id` ends, answered or not; anyone waiting looks again. Its answer, if any, is read by `observe`; a
 * request that ends without one stays charged against every count (see above).
 */
export function end(s: Shared, id: number): void {
  s.out.delete(id);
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

/** Reads the rate headers of the answer to request number `id` (any answer GitHub sent, whatever its status). */
export function observe(s: Shared, id: number, h: Headers): void {
  const start = s.pending.get(id);
  if (!start) return; // not a request of this job, or already read
  s.pending.delete(id);
  s.answered++; // it was counted before any request started from now on
  const limit = whole(h.get("x-ratelimit-limit"));
  const remaining = whole(h.get("x-ratelimit-remaining"));
  const reset = whole(h.get("x-ratelimit-reset"));
  const rate = s.rate;
  if (reset !== null) s.named.set(reset, (s.named.get(reset) ?? 0) + 1);
  if (reset === null || !newer(rate.resetAt, reset)) { // not an hour already over
    if (limit !== null) rate.limit = limit;
    if (reset !== null) rate.resetAt = reset;
  }
  if (remaining !== null) {
    const key = reset ?? start.seen;
    const proof = remaining + start.answered + 1;
    const cap = remaining + s.started;
    const hour = s.hour;
    if (hour === null || newer(key, hour.key)) s.hour = { key, proof, cap, from: s.started, low: remaining };
    else if (key === hour.key) {
      hour.proof = Math.max(hour.proof, proof);
      if (cap < hour.cap) Object.assign(hour, { cap, from: s.started });
      hour.low = Math.min(hour.low ?? remaining, remaining);
    } // else an older hour's count: left out
  }
  fresh(s);
  if (s.hour?.low != null) rate.remaining = s.hour.low;
}

/**
 * A fresh hour's allowance (round 8, BR-63; see above): once an answer named an hour older than the newest reset seen,
 * and the limit is known, the newest hour holds the limit less every request started but those whose answers named an
 * older hour. As a proof: the limit plus those requests (the floor is a proof less the requests started).
 */
function fresh(s: Shared): void {
  const { limit, resetAt: key } = s.rate;
  if (limit === null || key === null) return;
  let older = 0, named = false;
  for (const [reset, n] of s.named) if (reset < key) (older += n), (named = true);
  if (!named) return; // the newest hour may have begun before the job: other requests may be counted in it
  const proof = limit + older;
  const h = s.hour;
  if (h === null || newer(key, h.key)) s.hour = { key, proof, cap: limit + s.started, from: s.started, low: null };
  else if (h.key === key) h.proof = Math.max(h.proof, proof);
}

export function whole(v: string | null): number | null {
  if (v === null || !/^\d{1,15}$/.test(v.trim())) return null;
  return Number(v.trim());
}
