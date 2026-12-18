// GitHub's hourly allowance, checked over every order (src/web/app/github/rate.ts; Codex review 6 rounds 6 to 8, BR-52,
// BR-57, BR-58, BR-63, BR-64). A fake GitHub keeps the true count, window by window: each request it receives costs one
// in the window it arrives in, and an hour turning gives a fresh allowance of the limit (the token is the job's alone).
// Three requests after a first answer (a count with its reset; a count alone made before any reset is seen; since
// round 8 a reset alone), or with none (round 8: the three may start before any count), every interleaving of their
// starts, their arrivals at GitHub, the hour turning and their answers coming back, in every form an answer can take
// (a count with its reset, a count alone, a reset alone, no rate header, an answer lost after GitHub counted it, a
// request that never reached GitHub). The client starts a request only when the tracker admits it; GitHub must never
// have nothing left when one arrives, but for a request started before any count (the documented startup exception).
// The tracker may refuse at once only when no answer still out can change that: a refusal followed by an admission,
// answers only having come in, should have been a wait (BR-57), a newer reset seen or not (round 8, BR-64). Once
// everything is in, the floor holds at least what a fresh hour proves (the limit less the requests not shown to be the
// old hour's, once answers name both hours: BR-63); a probe is refused only if nothing the answers say proves room
// (round 8: a refused probe was unchecked); and a clean answer (one request on its own) must let the tracker see
// GitHub's count again, less at most the requests whose answers were lost. Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { admit, begin, end, leftOf, newShared, observe, type Shared } from "../src/web/app/github/rate.ts";

const R = 1_900_000_000; // the first hour's reset
const NEXT = R + 3600; // the next hour's
const FORMS = ["dated", "undated", "reset", "bare", "lost", "dropped"] as const;
type Form = (typeof FORMS)[number];

const cache = new Map<string, Headers>();
/** The rate headers of an answer in `form`, GitHub having `left` after it in the hour ending at `reset`. */
function headersOf(form: Form, left: number, reset: number, limit: number): Headers {
  const key = `${form} ${left} ${reset} ${limit}`;
  let h = cache.get(key);
  if (!h) {
    h = new Headers({ "x-ratelimit-limit": String(limit) });
    if (form === "dated" || form === "undated") h.set("x-ratelimit-remaining", String(left));
    if (form === "dated" || form === "reset") h.set("x-ratelimit-reset", String(reset));
    if (form === "bare") h.delete("x-ratelimit-limit");
    cache.set(key, h);
  }
  return h;
}

/** An event: request j starts ("S"), arrives at GitHub ("P"), or its answer (or failure) comes back ("D"); "X", the hour turns. */
type Event = { k: "S" | "P" | "D"; j: number } | { k: "X" };

/** Every order of the events of three requests (P only for those that reach GitHub), started in order, the hour turning at most once. */
function interleavings(reach: boolean[]): Event[][] {
  const out: Event[][] = [];
  const next = reach.map(() => 0); // 0: S next, 1: P (or D if it never reaches GitHub), 2: D, 3: done
  const walk = (seq: Event[], turned: boolean) => {
    let any = false;
    for (let j = 0; j < 3; j++) {
      const n = next[j]!;
      if (n === 3) continue;
      if (n === 0 && j > 0 && next[j - 1] === 0) continue; // started in order
      any = true;
      const k = n === 0 ? "S" : n === 1 && reach[j] ? "P" : "D";
      next[j] = k === "D" ? 3 : n + 1;
      walk([...seq, { k, j }], turned);
      next[j] = n;
    }
    if (!turned) walk([...seq, { k: "X" }], true);
    if (!any) out.push(seq);
  };
  walk([], false);
  return out;
}

const byReach = new Map<string, Event[][]>();

/** How the job opens: one answer before the three requests (a count with its reset, a count alone, a reset alone), or none. */
type Opening = "dated" | "undated" | "reset" | "none";

/** Runs one order; returns what went wrong, or null ("skip": the client wouldn't run this order, or GitHub refuses a request started before any count, the documented startup exception). */
function run(limit: number, first: number, opening: Opening, forms: Form[], order: Event[]): string | null {
  const s: Shared = newShared();
  // The first answer, if any: `first` left in the hour ending at R, with that reset and count, the count alone, or
  // the reset alone (round 8). With none, GitHub has `first` left as the three requests start (round 8, BR-64).
  if (opening !== "none") {
    const id0 = begin(s);
    end(s, id0);
    observe(s, id0, headersOf(opening, first, R, limit));
  }
  let window = R, left = first;
  const ids: number[] = [];
  const answer: (Headers | null)[] = [null, null, null];
  const at: number[] = []; // the hour each request reached GitHub in
  const blind = new Set<number>(); // the requests started before any count (admission is optimistic then)
  // A refusal (`admit` "no") must stand while only answers come in (BR-57), a newer reset seen or not (round 8, BR-64:
  // an answer still out may open a fresh hour).
  let refused = false;
  const premature = (): string | null => {
    const v = admit(s, 0);
    if (v === "no") refused = true;
    else if (v === "yes" && refused) return "refused at once, then admitted once answers still out came in";
    return null;
  };
  for (const e of order) {
    const p = premature();
    if (p) return p;
    if (e.k === "X") {
      window = NEXT;
      left = limit;
    } else if (e.k === "S") {
      if (admit(s, 0) !== "yes") return "skip"; // the client wouldn't start it here; another order has it later
      if (s.hour === null) blind.add(e.j);
      ids[e.j] = begin(s);
    } else if (e.k === "P") {
      if (left <= 0) return blind.has(e.j) ? "skip" : `request ${e.j} reached GitHub with nothing left`;
      left--;
      at[e.j] = window;
      answer[e.j] = headersOf(forms[e.j]!, left, window, limit);
    } else {
      const f = forms[e.j]!;
      const answered = f !== "lost" && f !== "dropped";
      end(s, ids[e.j]!);
      if (answered) observe(s, ids[e.j]!, answer[e.j]!);
    }
  }
  const p = premature();
  if (p) return p;
  if (s.hour === null) return null; // no count yet, nor a fresh hour: nothing is known, admission is optimistic
  // Everything is in: the tracker's floor is no more than GitHub has left.
  const floor = leftOf(s)! - s.out.size;
  if (floor > left) return `floor ${floor} above GitHub's ${left}`;
  // ... and no less than what the answers prove (round 8, BR-63): once answers have named both hours and the limit is
  // known, the limit less every request not shown to be the old hour's (a floor below zero refuses as zero does).
  const told = forms.map((f, j) => (f === "dated" || f === "reset" ? at[j]! : null));
  if (opening === "dated" || opening === "reset") told.push(R);
  const limitKnown = opening !== "none" || forms.some((f) => f === "dated" || f === "undated" || f === "reset");
  const fresh = limitKnown && told.includes(R) && told.includes(NEXT) ? limit - (3 + (opening === "none" ? 0 : 1) - told.filter((w) => w === R).length) : -Infinity;
  if (Math.max(floor, 0) < Math.min(fresh, left)) return `floor ${floor} below the ${fresh} a fresh hour holds (GitHub has ${left})`;
  // The probe below is refused only when the answers can't prove room (round 8: until now a refused probe went
  // unchecked): neither a fresh hour nor a dated opening count, less the three requests, shows one left. An undated
  // opening count is left out here: it stands only until the first dated count replaces it (round 7, BR-58), so its
  // proof is gone by then, by design (docs/reviews/codex-6/answers-8.md, residuals).
  const opened = opening === "dated" ? first - 3 : -Infinity;
  if (admit(s, 0) !== "yes" && Math.min(Math.max(fresh, opened), left) >= 1) return `the probe refused with ${Math.max(fresh, opened)} proven (GitHub has ${left})`;
  // A request on its own, answered with GitHub's count and reset; after it, the tracker sees GitHub's count, less at
  // most the requests whose answers were lost (round 7, BR-58: also right after the hour's first dated count).
  const lost = forms.filter((f) => f === "lost" || f === "dropped").length;
  let sent = 0;
  const clean = (): string | null => {
    if (left <= 0) return `request ${3 + sent} reached GitHub with nothing left`;
    const id = begin(s);
    left--;
    sent++;
    end(s, id);
    observe(s, id, headersOf("dated", left, window, limit));
    const now = leftOf(s)! - s.out.size;
    if (now > left) return `after a clean answer, floor ${now} above GitHub's ${left}`;
    if (now < left - lost) return `after a clean answer, floor ${now} below GitHub's ${left} less ${lost} lost`;
    return null;
  };
  if (admit(s, 0) === "yes") {
    const r = clean();
    if (r) return r;
  }
  // Then as many requests at once as the tracker admits (a scan's lanes): GitHub must have room for every one.
  const burst: number[] = [];
  while (admit(s, 0) === "yes" && burst.length <= left) burst.push(begin(s));
  if (burst.length > left) return `a burst of ${burst.length} sent with ${left} left: GitHub refuses the last`;
  for (const id of burst) {
    left--;
    sent++;
    end(s, id);
    observe(s, id, headersOf("dated", left, window, limit));
  }
  // Then requests one at a time, for as long as the tracker admits them.
  let after = 0;
  while (admit(s, 0) === "yes") {
    const r = clean();
    if (r) return r;
    after++;
  }
  // It stops only when GitHub has no more left than the requests whose answers were lost.
  if (after > 0 && left > lost) return `refused with ${left} left and ${lost} lost`;
  return null;
}

describe("the tracker never admits a request GitHub would refuse, in any order (BR-52, BR-57, BR-58, BR-63, BR-64)", () => {
  // GitHub's allowance an hour (small, so the turn of the hour matters), and what the first answer leaves of it.
  // Round 8: one left too (BR-64: the opening spends the old hour's last request), and four openings.
  const ALLOWANCES = [[3, 1], [3, 2], [4, 2], [4, 3], [6, 3], [6, 5]] as const;
  const OPENINGS: Record<Opening, string> = { dated: "a dated first count", undated: "a first count alone", reset: "a first answer with a reset alone (round 8)", none: "no first answer: the three start before any count (round 8, BR-64)" };
  for (const opening of Object.keys(OPENINGS) as Opening[]) {
    it(`over every interleaving of three requests, the hour turning, and every form of answer, after ${OPENINGS[opening]}`, () => {
      const failures = new Map<string, string>();
      let runs = 0, admittedAll = 0;
      for (const [limit, first] of ALLOWANCES) {
        for (const a of FORMS) for (const b of FORMS) for (const c of FORMS) {
          const forms = [a, b, c];
          const reach = forms.map((f) => f !== "dropped");
          const key = reach.join();
          const orders = byReach.get(key) ?? byReach.set(key, interleavings(reach)).get(key)!;
          for (const order of orders) {
            const r = run(limit, first, opening, forms, order);
            runs++;
            if (r === "skip") continue;
            admittedAll++;
            if (r !== null && failures.size < 5) failures.set(`${limit} an hour, ${first} left (${opening}); ${forms.join(", ")}; ${order.map((e) => (e.k === "X" ? "X" : `${e.k}${e.j}`)).join(" ")}`, r);
          }
        }
      }
      expect(runs).toBeGreaterThan(500_000);
      expect(admittedAll).toBeGreaterThan(100_000);
      expect(Object.fromEntries(failures)).toEqual({});
    });
  }

  it("with the real client, the review's case in both delivery orders: two requests cross into a new hour that had two left, the first leaving one (with the reset), the second none (without); no third request is sent", async () => {
    for (const late of ["dated", "undated"] as const) {
      let sent = 0, refused = 0, left = 0;
      const held: (() => void)[] = [];
      const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: h });
      const fetch = async (): Promise<Response> => {
        const k = ++sent;
        if (k === 1) return reply({ "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(R) }); // 3 left this hour
        if (k === 2) left = 2; // the hour turns as the two arrive; the token was used elsewhere meanwhile: 2 left
        if (left <= 0) {
          refused++;
          return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } });
        }
        left--;
        const h: Record<string, string> = k === 2 ? { "x-ratelimit-remaining": "1", "x-ratelimit-reset": String(NEXT) } : { "x-ratelimit-remaining": "0" };
        // The answer that comes back second waits for the other.
        if ((k === 2) === (late === "dated")) await new Promise<void>((r) => held.push(r));
        else setTimeout(() => held.splice(0).forEach((f) => f()), 10);
        return reply(h);
      };
      const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock: { now: () => 0, sleep: async () => undefined } });
      await client.json("/repos/o/r", 10_000);
      await Promise.all([client.json("/repos/o/r/a", 10_000), client.json("/repos/o/r/b", 10_000)]);
      const third = await client.json("/repos/o/r/c", 10_000).then(() => null, (e: unknown) => e);
      expect((third as GitHubError | null)?.kind, `the ${late} answer last`).toBe("rate-limit");
      expect(sent).toBe(3);
      expect(refused).toBe(0);
    }
  });
});
