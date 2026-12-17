// GitHub's hourly allowance, checked over every order (src/web/app/github/rate.ts; Codex review 6 round 6, BR-52).
// A fake GitHub keeps the true count, window by window: each request it receives costs one in the window it arrives
// in, and an hour turning gives a fresh allowance. Three requests after a first answer, every interleaving of their
// starts, their arrivals at GitHub, the hour turning and their answers coming back, in every form an answer can take
// (a count with its reset, a count alone, a reset alone, no rate header, an answer lost after GitHub counted it, a
// request that never reached GitHub). The client starts a request only when the tracker admits it; GitHub must never
// have nothing left when one arrives. Once everything is in, a clean answer (one request on its own) must let the
// tracker see GitHub's count again, less at most the requests whose answers were lost. Offline.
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

/** Runs one order; returns what went wrong, or null. */
function run(limit: number, first: number, forms: Form[], order: Event[]): string | null {
  const s: Shared = newShared();
  // The first answer: `first` left in the hour ending at R.
  const id0 = begin(s);
  end(s, id0);
  observe(s, id0, headersOf("dated", first, R, limit));
  let window = R, left = first;
  const ids: number[] = [];
  const answer: (Headers | null)[] = [null, null, null];
  for (const e of order) {
    if (e.k === "X") {
      window = NEXT;
      left = limit;
    } else if (e.k === "S") {
      if (admit(s, 0) !== "yes") return "skip"; // the client wouldn't start it here; another order has it later
      ids[e.j] = begin(s);
    } else if (e.k === "P") {
      if (left <= 0) return `request ${e.j} reached GitHub with nothing left`;
      left--;
      answer[e.j] = headersOf(forms[e.j]!, left, window, limit);
    } else {
      const f = forms[e.j]!;
      const answered = f !== "lost" && f !== "dropped";
      end(s, ids[e.j]!);
      if (answered) observe(s, ids[e.j]!, answer[e.j]!);
    }
  }
  // Everything is in: the tracker's floor is no more than GitHub has left.
  const floor = (leftOf(s) ?? Infinity) - s.out.size;
  const above = floor > left ? `floor ${floor} above GitHub's ${left}` : null;
  // Then as many requests at once as the tracker admits (a scan's lanes): GitHub must have room for every one.
  const burst: number[] = [];
  while (admit(s, 0) === "yes" && burst.length <= left) burst.push(begin(s));
  if (burst.length > left) return `a burst of ${burst.length} sent with ${left} left: GitHub refuses the last`;
  if (above) return above;
  for (const id of burst) {
    left--;
    end(s, id);
    observe(s, id, headersOf("dated", left, window, limit));
  }
  // Then requests one at a time, each answered with GitHub's count and reset, for as long as the tracker admits them.
  const lost = forms.filter((f) => f === "lost" || f === "dropped").length;
  let clean = 0;
  while (admit(s, 0) === "yes") {
    if (left <= 0) return `request ${3 + burst.length + clean} reached GitHub with nothing left`;
    const id = begin(s);
    left--;
    end(s, id);
    observe(s, id, headersOf("dated", left, window, limit));
    clean++;
    // After a clean answer, the tracker sees GitHub's count, less at most the requests whose answers were lost.
    const now = leftOf(s)! - s.out.size;
    if (now > left) return `after a clean answer, floor ${now} above GitHub's ${left}`;
    if (now < left - lost) return `after a clean answer, floor ${now} below GitHub's ${left} less ${lost} lost`;
  }
  // It stops only when GitHub has no more left than the requests whose answers were lost.
  if (clean > 0 && left > lost) return `refused with ${left} left and ${lost} lost`;
  return null;
}

describe("the tracker never admits a request GitHub would refuse, in any order (BR-52)", () => {
  it("over every interleaving of three requests, the hour turning, and every form of answer", () => {
    const failures = new Map<string, string>();
    let runs = 0, admittedAll = 0;
    // GitHub's allowance an hour (small, so the turn of the hour matters), and what the first answer leaves of it.
    for (const [limit, first] of [[3, 2], [4, 2], [4, 3], [6, 3], [6, 5]] as const) {
      for (const a of FORMS) for (const b of FORMS) for (const c of FORMS) {
        const forms = [a, b, c];
        const reach = forms.map((f) => f !== "dropped");
        const key = reach.join();
        const orders = byReach.get(key) ?? byReach.set(key, interleavings(reach)).get(key)!;
        for (const order of orders) {
          const r = run(limit, first, forms, order);
          runs++;
          if (r === "skip") continue;
          admittedAll++;
          if (r !== null && failures.size < 5) failures.set(`${limit} an hour, ${first} left; ${forms.join(", ")}; ${order.map((e) => (e.k === "X" ? "X" : `${e.k}${e.j}`)).join(" ")}`, r);
        }
      }
    }
    expect(runs).toBeGreaterThan(500_000);
    expect(admittedAll).toBeGreaterThan(100_000);
    expect(Object.fromEntries(failures)).toEqual({});
  });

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
