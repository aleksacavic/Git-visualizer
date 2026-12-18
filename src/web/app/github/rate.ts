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
// shown: until the newer hour has a count of its own, the last hour's counts stand for it (BR-60). Carrying them is
// sound only on an assumption: that the newer hour starts with at least what the last had left, as it does when
// GitHub's limit doesn't change between the hours (round 10, BR-73). If the newer hour's limit is below what the last
// had left, the carried counts can admit requests it can't take, and more than one may be refused at once.
//
// A probe (round 9, BR-68, BR-69; it replaces round 8's fresh hour, which counted on x-ratelimit-limit). The tracker
// never infers a count: admission rests only on the counts GitHub reported. When an answer names a newer reset than
// the hour of the counts kept, and one of them came with that hour's own reset (a count without one may have been
// made in the newer hour), that hour is over: its counts stand for the newer one (it holds at least what the last had
// left) but say nothing of what it holds beyond them. When they are spent and no count of the newer hour is in yet,
// one request at a time may go as a probe: its answer brings a count of the hour GitHub is in. The probe is the one
// request beyond what the counts prove, and it is best effort (round 10, BR-73). It fits when the quota is this job's
// alone, the limit is the same in both hours, and every request of the job came after a count of the old hour (that
// count bounds them, and so the job's requests in the newer hour, below the limit). It may be refused when an earlier
// probe of that hour came back without a count and may have spent the last; when the newer hour's limit is lower;
// when requests started before any count (the startup exception) have already spent the newer hour, their answers
// naming only its reset; or when the quota is shared. A refused probe (or a request still out that it overtook) is
// the one refusal of the requests sent after a count: it is read from its own answer (client.ts, BR-70), the scan
// stops with `rate-limit`, and nothing more is sent. test/github-rate-orders.test.ts checks the probe over every order;
// test/github-rate-turn.test.ts the best-effort cases.
//
// A refusal closes admission (round 11, BR-76, BR-77). An error's answer is read in two steps: its headers, then its
// body, whose text says whether it is the hourly allowance. Until it is classified, the request stays out (others
// wait for it) and no probe may go, whatever its headers said (a 403 naming the newer reset with no count would
// otherwise let a second probe go while its body is read). Once it is classified as the hourly allowance, the client
// closes admission (`close`) before the request ends and wakes anyone waiting: no request starts after it. Requests
// already sent can still be refused, each from its own answer: requests started before any count can't be prevented
// from going (nothing is known to refuse on), so at the turn of the hour several of them may be refused before the
// scan halts.
//
// The floor is the hour's best proof, capped by its lowest count less the requests started after that count's answer
// came back (the lowest count in the hour is the truth, BR-18: a defence against counts that disagree). Leaving a
// count out, or capping, only lowers the floor. A request starts when the floor covers it and what is kept in hand
// (every request still out charged), or as the probe. Otherwise it waits for an answer still out, which may prove more
// (BR-12, BR-57) or name a newer reset (round 8, BR-64: the tracker has no clock, so any request still out may have
// reached GitHub after the turn); it fails at once only when no request is out, as nothing can then change the answer.
// Before any count, admission is optimistic: nothing is known to refuse on (docs/architecture.md §5).
//
// What it assumes (docs/architecture.md §5): that no one else spends the quota between a count and the requests it
// admits (a token used elsewhere, or another client on the same address without one), as the proof always has, and
// that GitHub's limit doesn't drop within an hour, nor between hours (BR-73). If another client spends it, or the limit
// drops, GitHub may refuse a request; the refusal is read from that answer's own headers and text, and the scan stops
// with it.

/**
 * GitHub's rate headers, as last seen: `remaining` is the lowest count of the hour the tracker keeps (until a newer
 * hour has a count of its own, the last hour's). `limit` is shown, never counted on (round 9, BR-68, BR-69).
 */
export type Rate = { limit: number | null; remaining: number | null; resetAt: number | null };

/** What the tracker knew when a request started: how many answers had come back, and the newest reset seen. */
type Start = { answered: number; seen: number | null };

/**
 * The counts of one hour (`key`, its reset; null for counts made before any reset was seen): their best proof (a count
 * plus the answers back when its request started, plus one: the floor is `proof` less the requests started), their
 * lowest cap (`cap`: a count plus the requests started when its answer came back, so the cap is `cap` less the
 * requests started; `from`: the first request it charges), their lowest count (`low`), and whether a count came with
 * the hour's reset itself (`dated`: one placed by the reset seen when its request started may be a later hour's).
 */
type Hour = { key: number | null; proof: number; cap: number; from: number; low: number; dated: boolean };

/**
 * What a job's clients share: GitHub's rate headers as last seen; when the requests of the last second started (the
 * pace); the requests out (by number), how many have started (each request's number) and how many have been answered;
 * what was known when each request still to be answered started; the hour's counts; who waits for an answer; and the
 * probe still out, if any (round 9).
 */
export type Shared = {
  rate: Rate; starts: number[]; out: Set<number>; started: number; answered: number; pending: Map<number, Start>;
  hour: Hour | null; waiting: (() => void)[]; probe: number | null; closed: boolean;
};
export const newShared = (): Shared => ({
  rate: { limit: null, remaining: null, resetAt: null }, starts: [], out: new Set(), started: 0, answered: 0,
  pending: new Map(), hour: null, waiting: [], probe: null, closed: false,
});

/** Whether hour `a` is newer than hour `b` (null, no hour, is older than any). */
const newer = (a: number | null, b: number | null) => a !== null && (b === null || a > b);

/** The cap, as what it leaves for a new request now if none of the requests still out it charges reach GitHub. */
function capLeft(s: Shared, h: Hour): number {
  let n = h.cap - s.started;
  for (const id of s.out) if (id >= h.from) n++;
  return n;
}

/** What GitHub has left apart from the requests still out, as far as the counts in show; null before any count. */
export function leftOf(s: Shared): number | null {
  const h = s.hour;
  return h === null ? null : Math.min(h.proof - s.started + s.out.size, capLeft(s, h));
}

/**
 * Whether the hour of the counts kept is over: an answer has named a newer reset, no count of that hour is in yet, and
 * a count kept came with the old hour's reset (round 9). A count without a reset was placed by the reset seen when its
 * request started, and may have been made in the newer hour; a count made before any reset was seen has no hour. So
 * counts that are all without a reset are no evidence that their hour is over.
 */
export function stale(s: Shared): boolean {
  const h = s.hour;
  return h !== null && h.dated && newer(s.rate.resetAt, h.key);
}

/**
 * Whether a request may start now, `keep` requests kept in hand: "no" once a refusal closed admission (round 11);
 * "yes", when the floor (every request still out charged) covers it; "probe", when it doesn't but the counts' hour is
 * over, no probe is out and no answer is still being classified (round 9, BR-77); "wait" for an answer still out,
 * which may prove enough or name a newer reset (BR-57, BR-64); or "no", when none is out.
 */
export function admit(s: Shared, keep: number): "yes" | "probe" | "wait" | "no" {
  if (s.closed) return "no";
  const h = s.hour;
  if (h === null || Math.min(h.proof, h.cap) - s.started >= 1 + keep) return "yes";
  if (stale(s) && s.probe === null && !classifying(s)) return "probe";
  return s.out.size === 0 ? "no" : "wait";
}

/** Whether an answer is in (its headers read) but its request hasn't ended: an error's body is still being read (BR-77). */
function classifying(s: Shared): boolean {
  for (const id of s.out) if (!s.pending.has(id)) return true;
  return false;
}

/**
 * GitHub refused a request for the hourly allowance (its answer classified): no request starts from now on (round 11,
 * BR-76, BR-77). Called before that request ends, so no one woken by its end is admitted.
 */
export function close(s: Shared): void {
  s.closed = true;
}

/** A request starts (`probe`: as the probe, admitted as "probe"): its number. */
export function begin(s: Shared, probe = false): number {
  s.pending.set(s.started, { answered: s.answered, seen: s.rate.resetAt });
  s.out.add(s.started);
  if (probe) s.probe = s.started;
  return s.started++;
}

/**
 * Request number `id` ends, answered or not; anyone waiting looks again. Its answer, if any, is read by `observe`; a
 * request that ends without one stays charged against every count (see above).
 */
export function end(s: Shared, id: number): void {
  s.out.delete(id);
  if (s.probe === id) s.probe = null;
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
  if (reset === null || !newer(rate.resetAt, reset)) { // not an hour already over
    if (limit !== null) rate.limit = limit; // shown, never counted on
    if (reset !== null) rate.resetAt = reset;
  }
  if (remaining === null) return;
  const key = reset ?? start.seen;
  const proof = remaining + start.answered + 1;
  const cap = remaining + s.started;
  const hour = s.hour;
  const dated = reset !== null;
  if (hour === null || newer(key, hour.key)) s.hour = { key, proof, cap, from: s.started, low: remaining, dated };
  else if (key === hour.key) {
    hour.proof = Math.max(hour.proof, proof);
    if (cap < hour.cap) Object.assign(hour, { cap, from: s.started });
    hour.low = Math.min(hour.low, remaining);
    hour.dated ||= dated;
  } else return; // an older hour's count: left out
  rate.remaining = s.hour!.low;
}

export function whole(v: string | null): number | null {
  if (v === null || !/^\d{1,15}$/.test(v.trim())) return null;
  return Number(v.trim());
}
