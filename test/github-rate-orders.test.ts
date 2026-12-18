// GitHub's hourly allowance, checked over every order (src/web/app/github/rate.ts; Codex review 6 rounds 6 to 9, BR-52,
// BR-57, BR-58, BR-63, BR-64, BR-68), with the quota this job's alone; test/github-rate-shared.test.ts shares it with
// another client (BR-69). The model is test/helpers/rate-model.ts: three requests after a first answer, or with none,
// every interleaving of their starts, their arrivals at GitHub, the hour turning and their answers coming back, in
// every form an answer can take. Since round 9 the limit header is left out of answers on their own: each order runs
// with one of the sixteen ways to leave it out of the three answers and the opening, in turn, so every form and every
// way meet across the orders (BR-68; the tracker no longer reads the limit, so a full product would add only time).
// The client starts a request only when the tracker admits it; GitHub must never have nothing left when one arrives,
// but for a request started before any count (the documented startup exception; since round 11 the order goes on, and
// once such a refusal is read the tracker must admit nothing more: BR-76). The tracker may refuse at once only
// when no answer still out can change that (BR-57, BR-64). Once everything is in, a refusal is never one a single
// probe could have unblocked (round 9) nor one a dated opening count proves room for (round 8), and a clean answer
// lets the tracker see GitHub's count again, less at most the requests whose answers were lost. Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { FORMS, interleavings, named, NEXT, R, run, stats, type Event, type Opening } from "./helpers/rate-model.ts";

const byReach = new Map<string, Event[][]>();

describe("the tracker never admits a request GitHub would refuse, in any order (BR-52, BR-57, BR-58, BR-63, BR-64, BR-68)", () => {
  // GitHub's allowance an hour (small, so the turn of the hour matters), and what the first answer leaves of it.
  const ALLOWANCES = [[3, 1], [3, 2], [4, 2], [4, 3], [6, 3], [6, 5]] as const;
  const OPENINGS: Record<Opening, string> = { dated: "a dated first count", undated: "a first count alone", reset: "a first answer with a reset alone", none: "no first answer: the three start before any count" };
  for (const opening of Object.keys(OPENINGS) as Opening[]) {
    it(`over every interleaving of three requests, the hour turning, every form of answer and the limit header left out on its own, after ${OPENINGS[opening]}`, () => {
      const failures = new Map<string, string>();
      let runs = 0, admittedAll = 0;
      const probes = stats.probes;
      const met = new Uint8Array(FORMS.length ** 3 * 16); // each form of the three answers met with each mask
      for (const [limit, first] of ALLOWANCES) {
        for (const a of FORMS) for (const b of FORMS) for (const c of FORMS) {
          const forms = [a, b, c];
          const combo = (FORMS.indexOf(a) * FORMS.length + FORMS.indexOf(b)) * FORMS.length + FORMS.indexOf(c);
          const reach = forms.map((f) => f !== "dropped");
          const key = reach.join();
          const orders = byReach.get(key) ?? byReach.set(key, interleavings(reach)).get(key)!;
          for (const order of orders) {
            const mask = runs % 16; // which answers leave the limit header out (bit j: request j; bit 3: the opening)
            const withLimit = [0, 1, 2, 3].map((j) => ((mask >> j) & 1) === 0);
            met[combo * 16 + mask] = 1;
            const k = { limit, first, opening, forms, withLimit, order };
            const r = run(k);
            runs++;
            if (r === "skip") continue;
            admittedAll++;
            if (r !== null && failures.size < 5) failures.set(named(k), r);
          }
        }
      }
      expect(runs).toBeGreaterThan(500_000);
      expect(admittedAll).toBeGreaterThan(100_000);
      expect(met.every((m) => m === 1)).toBe(true);
      expect(Object.fromEntries(failures)).toEqual({});
      expect(stats.probes - probes).toBeGreaterThan(10_000); // the probe is exercised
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
