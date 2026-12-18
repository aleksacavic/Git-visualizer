// The order model behind test/github-rate-orders.test.ts and test/github-rate-shared.test.ts (src/web/app/github/
// rate.ts; Codex review 6 rounds 6 to 10). A fake GitHub keeps the true count, window by window: each request it
// receives costs one in the window it arrives in, and an hour turning gives a fresh allowance of the limit (or, since
// round 10, of another limit: BR-73). Three requests (four in round 10's startup sweep) after a first answer (a count with its reset, a count alone, a reset alone) or with none; every
// interleaving of their starts, their arrivals at GitHub, the hour turning and their answers coming back; every form
// an answer can take (a count with its reset, a count alone, a reset alone, no rate header, an answer lost after
// GitHub counted it, a request that never reached GitHub). Since round 9 the limit header can be left out of any answer
// on its own (BR-68), and another client can spend from the same quota at any point ("O", BR-69). Round 10's
// best-effort mode (BR-73) lets GitHub refuse one request after a probe has gone, read from its own 403, and then
// checks that the scan stops there: nothing more is admitted, and no other request is refused. Since round 11 (BR-76,
// BR-77) a request started before any count that GitHub refuses is counted, not the end of the order: several may be
// refused, and once any refusal is classified the tracker must admit nothing more (the client closes admission before
// the refused request ends). A refusal's headers come back with its body or, in a second run of every order where a
// request was to start while a refusal's answer was out, as soon as it reaches GitHub, the request staying out until
// its body is read (`split`). Offline.
import { admit, begin, close, end, leftOf, newShared, observe, type Shared } from "../../src/web/app/github/rate.ts";

export const R = 1_900_000_000; // the first hour's reset
export const NEXT = R + 3600; // the next hour's
export const FORMS = ["dated", "undated", "reset", "bare", "lost", "dropped"] as const;
export type Form = (typeof FORMS)[number];
/** How the job opens: one answer before the three requests (a count with its reset, a count alone, a reset alone), or none. */
export type Opening = "dated" | "undated" | "reset" | "none";

/**
 * Rate headers as `observe` reads them. A stand-in for `Headers` with only `get`: the sweeps read millions, and the
 * real class's normalising is most of their time.
 */
const cache = new Map<number, Headers>();
/** The rate headers of an answer in `form`, GitHub having `left` after it in the hour ending at `reset`; `limit` null leaves its header out. */
export function headersOf(form: Form | "dated", left: number, reset: number, limit: number | null): Headers {
  const key = ((FORMS.indexOf(form) * 1024 + left) * 1024 + (limit ?? 1023)) * 4 + (reset - R) / 3600; // a number: the sweeps ask millions of times
  let h = cache.get(key);
  if (!h) {
    const v: Record<string, string> = {};
    if (limit !== null && form !== "bare") v["x-ratelimit-limit"] = String(limit);
    if (form === "dated" || form === "undated") v["x-ratelimit-remaining"] = String(left);
    if (form === "dated" || form === "reset") v["x-ratelimit-reset"] = String(reset);
    h = { get: (name: string) => v[name] ?? null } as unknown as Headers;
    cache.set(key, h);
  }
  return h;
}

/**
 * An event: request j starts ("S"), arrives at GitHub ("P"), or its answer (or failure) comes back ("D"); "X", the hour
 * turns; "O", another client spends one request of the quota.
 */
export type Event = { k: "S" | "P" | "D"; j: number } | { k: "X" } | { k: "O" };

/** Every order of the events of the requests (P only for those that reach GitHub), started in order, the hour turning at most once, with `others` spends by another client. */
export function interleavings(reach: boolean[], others = 0): Event[][] {
  const out: Event[][] = [];
  const next = reach.map(() => 0); // 0: S next, 1: P (or D if it never reaches GitHub), 2: D, 3: done
  const walk = (seq: Event[], turned: boolean, spent: number) => {
    let any = false;
    for (let j = 0; j < reach.length; j++) {
      const n = next[j]!;
      if (n === 3) continue;
      if (n === 0 && j > 0 && next[j - 1] === 0) continue; // started in order
      any = true;
      const k = n === 0 ? "S" : n === 1 && reach[j] ? "P" : "D";
      next[j] = k === "D" ? 3 : n + 1;
      walk([...seq, { k, j }], turned, spent);
      next[j] = n;
    }
    if (!turned) walk([...seq, { k: "X" }], true, spent);
    if (spent < others) walk([...seq, { k: "O" }], turned, spent + 1);
    if (!any) out.push(seq);
  };
  walk([], false, 0);
  return out;
}

/**
 * One order: GitHub's limit, what the opening leaves, the opening, each request's form, whether each answer (the
 * requests', then the opening's) carries the limit header, and the events. `nextLimit`: the new hour's limit, if it
 * differs (round 10, BR-73). `bestEffort`: one refusal after a probe has gone is the documented outcome, not a failure,
 * so long as the scan then stops (round 10, BR-73).
 */
export type Case = { limit: number; first: number; opening: Opening; forms: Form[]; withLimit: boolean[]; order: Event[]; nextLimit?: number; bestEffort?: boolean };

/**
 * What the sweeps exercised: probes started, repeated probes GitHub refused (the probe exception), refusals excused by
 * another client's spending, best-effort refusals (round 10), refusals of requests started before any count, orders
 * with two or more of those, and orders run again with a refusal's headers read before its body (round 11).
 */
export const stats = { probes: 0, repeats: 0, excused: 0, refused: 0, startup: 0, several: 0, split: 0 };

/** Starts a request if the tracker admits it ("yes", or "probe" for the probe): its number, or null. */
export function go(s: Shared): { id: number; probe: boolean } | null {
  const v = admit(s, 0);
  if (v !== "yes" && v !== "probe") return null;
  if (v === "probe") stats.probes++;
  return { id: begin(s, v === "probe"), probe: v === "probe" };
}

/**
 * Runs one order; returns what went wrong, or null; "skip" when the client wouldn't run this order, or GitHub refuses a
 * probe sent after an earlier probe came back without a count (the documented probe exception), or refuses a request
 * started before any count whose answer is then lost (the client retries it, which the model doesn't follow);
 * "excused" when GitHub refuses a request because another client spent the quota where nothing the tracker held could
 * show it (see below). An order in which a request was to start while a refusal's answer was out runs twice: with the
 * refusal's headers read with its body, then read as soon as it reaches GitHub (round 11, BR-77).
 */
export function run(c: Case): string | null {
  const r = once(c, false);
  if (r !== null || !overlap) return r;
  stats.split++;
  return once(c, true);
}

/**
 * Whether, in the last order run, a request was to start while a refusal's answer was still out (round 11): only then
 * can reading its headers early change what the tracker admits (after its body, admission is closed).
 */
let overlap = false;

function once(c: Case, split: boolean): string | null {
  const { limit, first, opening, forms, withLimit, order } = c;
  overlap = false;
  const n = forms.length;
  const lim = (j: number) => (withLimit[j] ? limit : null);
  const s: Shared = newShared();
  if (opening !== "none") {
    const id0 = begin(s);
    end(s, id0);
    observe(s, id0, headersOf(opening, first, R, lim(n)));
  }
  let window = R, left = first;
  const ids: number[] = [];
  const answer: (Headers | null)[] = forms.map(() => null);
  const at: number[] = []; // the hour each request reached GitHub in
  const blind = new Set<number>(); // the requests started before any count (admission is optimistic then)
  // Shared quota (BR-69): where each request reached GitHub, the counts in hand (the hour each was made in, and when
  // its request arrived), and when another client spent. The proof rests on any count of the newest hour it has (it
  // assumes the quota is the job's alone from that count on), so a refusal is excused only if another client spent
  // after the arrival of one of the counts of the newest hour in hand when the request started; the probe, the one
  // request beyond what the counts prove, is excused whenever another client has spent.
  const arrived: number[] = [];
  const inHand: { hour: number; arrival: number }[] = opening === "dated" || opening === "undated" ? [{ hour: R, arrival: -1 }] : [];
  const anchor = () => {
    const newest = Math.max(...inHand.map((c) => c.hour));
    return Math.min(...inHand.filter((c) => c.hour === newest).map((c) => c.arrival)); // Infinity with none
  };
  const countAt: number[] = []; // per request: the anchor when it started
  const spends: number[] = [];
  const spentAfter = (from: number, to = Infinity) => spends.some((i) => i > from && i < to);
  // The probe (round 9): which requests started as one, and whether one ended without bringing a count. A probe after
  // that one may find the hour spent by it (the documented probe exception); the first never does.
  const probes = new Set<number>();
  let blankProbe = false;
  // A refusal (`admit` "no") must stand while only answers come in (BR-57), a newer reset seen or not (BR-64).
  let refused = false;
  // Best effort (round 10, BR-73): the one request sent after a count that GitHub refused, once a probe had gone.
  // Requests started before any count may each be refused (round 11, BR-76: nothing is known to refuse on). Once a
  // refusal's 403 is read, the client throws `rate-limit` (GitHub's message says so, whatever headers it kept), having
  // closed admission first: the tracker must admit nothing more (BR-77), and the scan halts. A 403 whose answer was lost
  // is a network failure to the client, as in the main sweep: the request is charged for good, and a later probe falls
  // under the probe exception.
  let refusal: number | null = null, stopped: number | null = null, unread = 0;
  const refusals = new Set<number>();
  const unsent = new Set<number>();
  const more = () => {
    const v = admit(s, 0);
    return v === "yes" || v === "probe" ? `admitted a request after GitHub refused request ${stopped ?? refusal}` : null;
  };
  /** GitHub refuses request j with a 403 carrying its own count, 0; with `split`, its headers are read at once. */
  const refuse = (j: number, i: number) => {
    refusals.add(j);
    unread++;
    at[j] = window;
    arrived[j] = i;
    answer[j] = headersOf(forms[j]!, 0, window, lim(j));
    if (split && forms[j] !== "lost") observe(s, ids[j]!, answer[j]!);
  };
  const premature = (): string | null => {
    const v = admit(s, 0);
    if (v === "no") refused = true;
    else if ((v === "yes" || v === "probe") && refused) return "refused at once, then admitted once answers still out came in";
    return null;
  };
  for (let i = 0; i < order.length; i++) {
    const e = order[i]!;
    const p = premature();
    if (p) return p;
    if (e.k !== "X" && e.k !== "O" && unsent.has(e.j)) continue;
    if (e.k === "X") {
      window = NEXT;
      left = c.nextLimit ?? limit;
    } else if (e.k === "O") {
      if (left > 0) (left--, spends.push(i));
    } else if (e.k === "S") {
      if (stopped !== null) {
        const m = more();
        if (m) return m;
        unsent.add(e.j);
        continue;
      }
      if (unread > 0) overlap = true;
      if (s.hour === null) blind.add(e.j);
      const started = go(s);
      if (!started) return "skip"; // the client wouldn't start it here; another order has it later
      ids[e.j] = started.id;
      if (started.probe) probes.add(e.j);
      countAt[e.j] = anchor();
    } else if (e.k === "P") {
      if (left <= 0) {
        if (blind.has(e.j)) {
          // Started before any count (the startup exception): GitHub may refuse it, and any number of them (BR-76).
          if (forms[e.j] === "lost") return "skip";
          if (!split && [...refusals].some((j) => blind.has(j))) stats.several++;
          if (!split) stats.startup++;
          refuse(e.j, i);
          continue;
        }
        if (probes.has(e.j) && blankProbe) return (stats.repeats++, "skip");
        if (spentAfter(countAt[e.j]!, i) || (probes.has(e.j) && spends.length > 0)) return (stats.excused++, "excused");
        if (c.bestEffort && refusal === null && probes.size > 0 && window === NEXT) {
          // GitHub refuses it with a 403 that carries its own count, 0 (the probe, or a request the probe overtook).
          refusal = e.j;
          if (!split) stats.refused++;
          refuse(e.j, i);
          continue;
        }
        return `request ${e.j} reached GitHub with nothing left${refusal !== null ? ` after request ${refusal} was refused` : ""}`;
      }
      left--;
      at[e.j] = window;
      arrived[e.j] = i;
      answer[e.j] = headersOf(forms[e.j]!, left, window, lim(e.j));
    } else {
      // As the client: the answer's headers are read (`observe`), and only then does the request end. A refusal's body
      // is read before it ends, and once it is classified admission closes first (round 11, BR-77).
      const f = forms[e.j]!;
      if (refusals.has(e.j)) unread--;
      if (probes.has(e.j) && f !== "dated" && f !== "undated") blankProbe = true;
      if (f !== "lost" && f !== "dropped") {
        if (!(split && refusals.has(e.j))) observe(s, ids[e.j]!, answer[e.j]!);
        if (f === "dated" || f === "undated") inHand.push({ hour: at[e.j]!, arrival: arrived[e.j]! });
        if (refusals.has(e.j)) (close(s), (stopped ??= e.j)); // read: the scan stops
      }
      end(s, ids[e.j]!);
    }
  }
  if (stopped !== null) return more(); // the scan stopped at the refusal
  const p = premature();
  if (p) return p;
  if (s.hour === null) return null; // no count yet: nothing is known, admission is optimistic
  // Another client spent after a count the proof may rest on: GitHub may hold less than it shows, and nothing here can know.
  const late = spentAfter(anchor());
  const floor = leftOf(s)! - s.out.size;
  if (!late && floor > left) return `floor ${floor} above GitHub's ${left}`;
  const v = admit(s, 0);
  // A refusal is never one a single probe could have unblocked (round 9, BR-63, BR-68, BR-69): when a dated count named
  // the old hour, an answer named the new one, and no count from the new hour is in, GitHub having room, the request
  // refused would have gone through as the probe.
  const told = (w: number) => forms.some((f, j) => (f === "dated" || f === "reset") && at[j] === w);
  const counted = (w: number) => forms.some((f, j) => (f === "dated" || f === "undated") && at[j] === w);
  const datedOld = opening === "dated" || forms.some((f, j) => f === "dated" && at[j] === R);
  if (v === "no" && datedOld && told(NEXT) && !counted(NEXT) && left >= 1) return `refused with a newer hour named and no count from it, GitHub having ${left}: a probe would have gone through`;
  // ... nor one a dated opening count proves room for (round 8): it, less the three requests, shows one left.
  const opened = opening === "dated" ? first - n : -Infinity;
  if (v !== "yes" && v !== "probe" && Math.min(opened, left) >= 1) return `the probe refused with ${opened} proven (GitHub has ${left})`;
  if (late) return null;
  // A request on its own, answered with GitHub's count and reset; after it, the tracker sees GitHub's count, less at
  // most the requests whose answers were lost (round 7, BR-58).
  const lost = forms.filter((f) => f === "lost" || f === "dropped").length;
  let sent = 0;
  /** Best effort: GitHub refuses request `id` with its own count, 0; the scan stops, and must admit nothing more. */
  const refuseLate = (id: number): string => {
    stats.refused++;
    refusal = n + sent;
    observe(s, id, headersOf("dated", 0, window, limit));
    close(s);
    end(s, id);
    return more() ?? "stop";
  };
  const clean = ({ id, probe }: { id: number; probe: boolean }): string | null => {
    if (left <= 0 && probe && blankProbe) return (stats.repeats++, null);
    if (left <= 0 && probe && spends.length > 0) return (stats.excused++, null);
    if (left <= 0 && probe && c.bestEffort && window === NEXT) return refuseLate(id);
    if (left <= 0) return `request ${n + sent} reached GitHub with nothing left`;
    left--;
    sent++;
    end(s, id);
    observe(s, id, headersOf("dated", left, window, limit));
    const now = leftOf(s)! - s.out.size;
    if (now > left) return `after a clean answer, floor ${now} above GitHub's ${left}`;
    if (now < left - lost) return `after a clean answer, floor ${now} below GitHub's ${left} less ${lost} lost`;
    return null;
  };
  const one = go(s);
  if (one) {
    const r = clean(one);
    if (r) return r === "stop" ? null : r;
  }
  // Then as many requests at once as the tracker admits (a scan's lanes): GitHub must have room for every one (best
  // effort: but for one, after a probe has gone in the new hour).
  const burst: { id: number; probe: boolean }[] = [];
  for (let b = go(s); b && burst.length <= left + 1; b = go(s)) burst.push(b);
  const over = c.bestEffort && window === NEXT && burst.length === left + 1 && burst.some((b) => b.probe);
  if (burst.length > left && !over) return `a burst of ${burst.length} sent with ${left} left: GitHub refuses the last`;
  for (const [k, b] of burst.entries()) {
    if (over && k === burst.length - 1) {
      const r = refuseLate(b.id);
      return r === "stop" ? null : r;
    }
    left--;
    sent++;
    end(s, b.id);
    observe(s, b.id, headersOf("dated", left, window, limit));
  }
  // Then requests one at a time, for as long as the tracker admits them.
  let after = 0;
  for (let q = go(s); q; q = go(s)) {
    const r = clean(q);
    if (r) return r === "stop" ? null : r;
    after++;
  }
  // It stops only when GitHub has no more left than the requests whose answers were lost.
  if (after > 0 && left > lost) return `refused with ${left} left and ${lost} lost`;
  return null;
}

/** An order as text, for a failure's name. */
export const named = (c: Case) =>
  `${c.limit} an hour${c.nextLimit !== undefined ? `, then ${c.nextLimit}` : ""}, ${c.first} left (${c.opening}); ${c.forms.map((f, j) => (c.withLimit[j] ? f : `${f} (no limit)`)).join(", ")}; ${c.order.map((e) => (e.k === "X" || e.k === "O" ? e.k : `${e.k}${e.j}`)).join(" ")}`;
