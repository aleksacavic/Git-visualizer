// GitHub's hourly allowance as one job sees it (docs/architecture.md §5 "As built for D-24"): the rate headers as last
// seen, the requests still out, and what GitHub's answers prove is left. Shared by a comparison's two clients (Codex
// BR-1, BR-2), so its commits count against one allowance.
//
// The floor (Codex review 6 round 6, BR-52; it replaces rounds 2 to 5's rules, BR-3, BR-18, BR-37, BR-47). An answer
// that says GitHub had `c` left once it counted request `r`, in some hour, proves that while that hour lasts GitHub has
// at least `c` less the requests that may have reached it after `r`. Those are every request started but `r` and the
// ones whose answers had come back before `r` started (an answer proves its request was counted before). A request
// whose answer never came (its connection broke) is never back, so it stays charged against every count: GitHub may
// count it at any time. Each count is charged for every request that may follow it, whatever order the answers arrive
// in, so none can be stale; the floor is the best of them.
//
// Which counts: those of the newest hour seen. A count belongs to it when its reset says so or, without a reset, when
// its request started after that hour's reset was seen (it can't be from an hour already over); counts made before
// any reset was seen join the first hour seen. A count from an older hour than the newest is ignored. A count that
// can't be placed (no reset, its request started before the newest hour was seen) may be the hour before's, so it
// counts only while the newest hour has no count of its own, as do the older hours' counts: until then, the last
// hour's floor stands for the new one (an hour starts afresh, from at least what the last one had left).
//
// A defence against GitHub's counts disagreeing with one another: within the newest hour, a count also caps the floor
// at `c` less the requests started after its answer came back, and the lowest cap holds ("the lowest count in the
// window is the truth", BR-18). Ignoring a count, or capping by one, only lowers the floor, so the proof still holds.
//
// A request starts only if the floor, every request still out charged, covers it and what is kept in hand. When only
// the requests still out stand in the way, it waits for an answer and looks again rather than failing (BR-12).

/** GitHub's rate headers, as last seen: `remaining` is the lowest count GitHub gave for the newest hour. */
export type Rate = { limit: number | null; remaining: number | null; resetAt: number | null };

/** What the tracker knew when a request started: how many answers had come back, and the newest reset seen. */
type Start = { answered: number; seen: number | null };

/**
 * What a job's clients share: GitHub's rate headers as last seen; when the requests of the last second started (the
 * pace); the requests out (by number), how many have started (each request's number) and how many have been
 * answered; what was known when each request still to be answered started; the newest hour (`hour`, its reset), its
 * best proof (`proof`: a count plus the answers back when its request started, plus one, so the floor is `proof` less
 * the requests started) and its lowest cap (`cap.at`: a count plus the requests started when its answer came back, so
 * the cap is `cap.at` less the requests started; `cap.from`: the first request it charges); the best proof of the
 * counts that aren't the newest hour's (`carried`), which stands while that hour has none; and who waits for an answer.
 */
export type Shared = {
  rate: Rate; starts: number[]; out: Set<number>; started: number; answered: number; pending: Map<number, Start>;
  hour: number | null; proof: number | null; cap: { at: number; from: number } | null; carried: number | null;
  waiting: (() => void)[];
};
export const newShared = (): Shared => ({
  rate: { limit: null, remaining: null, resetAt: null }, starts: [], out: new Set(), started: 0, answered: 0,
  pending: new Map(), hour: null, proof: null, cap: null, carried: null, waiting: [],
});

/** The best proof, and the lowest cap, each as what it leaves for a new request now; null if GitHub never said. */
function bounds(s: Shared): { proof: number; cap: number } | null {
  const best = s.proof ?? s.carried;
  return best === null ? null : { proof: best - s.started, cap: s.cap === null ? Infinity : s.cap.at - s.started };
}

/** How many of the requests still out the lowest cap charges: those started after its answer came back. */
function outAfterCap(s: Shared): number {
  let n = 0;
  if (s.cap) for (const id of s.out) if (id >= s.cap.from) n++;
  return n;
}

/**
 * What GitHub has left apart from the requests still out: the floor if none of them was counted after the counts in
 * hand. The cap gives back only the requests out it charged (those started after its answer came back); no answer can
 * raise it.
 */
export function leftOf(s: Shared): number | null {
  const b = bounds(s);
  return b === null ? null : Math.min(b.proof + s.out.size, b.cap + outAfterCap(s));
}

/**
 * Whether a request may start now, `keep` requests kept in hand: "yes", when the floor (every request still out
 * charged) covers it; "wait" for one of the requests still out to be answered, when only they stand in the way; or
 * "no", when what GitHub has said already shows it can't.
 */
export function admit(s: Shared, keep: number): "yes" | "wait" | "no" {
  const b = bounds(s);
  if (b === null || Math.min(b.proof, b.cap) >= 1 + keep) return "yes";
  return s.out.size > 0 && leftOf(s)! >= 1 + keep ? "wait" : "no";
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
  if (reset !== null && rate.resetAt !== null && reset < rate.resetAt) return; // an hour already over: ignored
  if (limit !== null) rate.limit = limit;
  if (reset !== null && (rate.resetAt === null || reset > rate.resetAt)) {
    rate.resetAt = reset;
    if (s.hour !== null) { // a new hour (counts made before any reset was seen join the first)
      s.carried = most(s.carried, s.proof);
      s.proof = s.cap = null;
    }
    s.hour = reset;
  }
  if (remaining === null) return;
  const proof = remaining + start.answered + 1;
  if ((reset ?? start.seen) !== s.hour) { // not placed in the newest hour: it counts only while that hour has no count
    s.carried = most(s.carried, proof);
    return;
  }
  s.proof = most(s.proof, proof);
  const cap = remaining + s.started;
  const fresh = s.cap === null;
  if (fresh || cap < s.cap!.at) s.cap = { at: cap, from: s.started };
  rate.remaining = fresh || rate.remaining === null ? remaining : Math.min(rate.remaining, remaining);
}

const most = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));

export function whole(v: string | null): number | null {
  if (v === null || !/^\d{1,15}$/.test(v.trim())) return null;
  return Number(v.trim());
}
