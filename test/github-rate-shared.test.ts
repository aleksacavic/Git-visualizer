// GitHub's hourly allowance with the quota shared (src/web/app/github/rate.ts; Codex review 6 round 9, BR-69): the
// order model of test/helpers/rate-model.ts, with another client spending one request of the same quota at any point
// of the order ("O": another program using the token, or another client on the same address without one). Nothing can
// see that spending until a count made after it comes back, so GitHub may then refuse a request the tracker admits; the
// sweep excuses a refusal only when the other client spent after the arrival of a count of the newest hour the tracker
// had when the request started (the proof may rest on any of them: it assumes the quota is the job's alone from then),
// or when the refused request was the probe and the other client had spent. Any other refusal fails it: the tracker
// must rest on the counts GitHub reported, charged for every request that may have followed them, never on an
// allowance worked out from the limit (round 8's fresh hour, which sent BR-69's request). The rest of the order model's checks hold too, but those that compare the floor with
// GitHub's count once everything is in are skipped when the other client spent after such a count. Fewer forms and
// allowances than the exclusive sweep (test/github-rate-orders.test.ts), to stay within the time. Offline.
import { describe, expect, it } from "vitest";
import { interleavings, named, run, stats, type Event, type Form, type Opening } from "./helpers/rate-model.ts";

const FORMS: Form[] = ["dated", "undated", "reset"];
const ALLOWANCES = [[3, 1], [3, 2], [4, 3]] as const;
const byReach = new Map<string, Event[][]>();

describe("with the quota shared, the tracker admits only what the counts GitHub reported allow (BR-69)", () => {
  for (const opening of ["dated", "undated", "reset", "none"] as Opening[]) {
    it(`over every interleaving of three requests, the hour turning and another client spending one, after the opening "${opening}"`, () => {
      const failures = new Map<string, string>();
      let runs = 0, admittedAll = 0;
      const excused = stats.excused;
      for (const [limit, first] of ALLOWANCES) {
        for (const a of FORMS) for (const b of FORMS) for (const c of FORMS) {
          const forms = [a, b, c];
          const key = forms.map((f) => f !== "dropped").join();
          const orders = byReach.get(key) ?? byReach.set(key, interleavings([true, true, true], 1)).get(key)!;
          for (const order of orders) {
            const mask = runs % 16; // the limit header left out of answers in turn, as in the exclusive sweep
            const k = { limit, first, opening, forms, withLimit: [0, 1, 2, 3].map((j) => ((mask >> j) & 1) === 0), order };
            const r = run(k);
            runs++;
            if (r === "skip" || r === "excused") continue;
            admittedAll++;
            if (r !== null && failures.size < 5) failures.set(named(k), r);
          }
        }
      }
      expect(runs).toBeGreaterThan(200_000);
      expect(admittedAll).toBeGreaterThan(50_000);
      expect(Object.fromEntries(failures)).toEqual({});
      expect(stats.excused - excused).toBeGreaterThan(100); // the other client's spending does reach the checks
    });
  }
});
