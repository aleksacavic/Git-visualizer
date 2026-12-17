// GitHub's hourly allowance as a job sees it (src/web/app/github/rate.ts; Codex review 6 round 3, BR-18): an older
// observation never gives back allowance already spent. A count without a reset header can't raise the count, a reset
// older than the one seen is ignored, and only a newer reset (a new hour) raises it. Both orders of two answers, with
// the real client and a fake GitHub that counts each request on arrival. A newer reset that comes without a count
// doesn't tie the old count to the new hour: the new hour's first count replaces it (round 4, BR-37). Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { admit, begin, end, leftOf, newShared, observe } from "../src/web/app/github/rate.ts";

const R = 1_900_000_000;
const headers = (remaining: number, reset: number | null) => {
  const h = new Headers({ "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(remaining) });
  if (reset !== null) h.set("x-ratelimit-reset", String(reset));
  return h;
};

describe("an older observation can't restore spent allowance (BR-18)", () => {
  it("keeps the lower count when an answer without a reset arrives after one with it, and in the other order", () => {
    for (const order of [["with", "without"], ["without", "with"]] as const) {
      const s = newShared();
      observe(s, begin(s), headers(2, R));
      end(s, true);
      const a = begin(s), b = begin(s); // the last two: GitHub counts both
      const answers = { with: () => observe(s, b, headers(0, R)), without: () => observe(s, a, headers(1, null)) };
      for (const k of order) {
        answers[k]();
        end(s, true);
      }
      expect(s.rate.remaining, order.join(" then ")).toBe(0);
      expect(s.rate.resetAt).toBe(R);
      expect(admit(s, 0)).toBe("no");
    }
  });

  it("ignores a count from an older window, and never moves the window back", () => {
    const s = newShared();
    observe(s, begin(s), headers(4, R + 3600));
    end(s, true);
    observe(s, begin(s), headers(4000, R)); // an answer from the hour before, arriving late
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 4, resetAt: R + 3600 });
  });

  it("before any reset is known, only lowers the count", () => {
    const s = newShared();
    const a = begin(s), b = begin(s);
    observe(s, b, headers(0, null));
    end(s, true);
    observe(s, a, headers(1, R));
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 0, resetAt: R });
  });

  it("takes a higher count from a newer window: the hour has turned", () => {
    const s = newShared();
    observe(s, begin(s), headers(0, R));
    end(s, true);
    observe(s, begin(s), headers(5000, R + 3600));
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 5000, resetAt: R + 3600 });
    expect(admit(s, 0)).toBe("yes");
  });

  it("with the real client: two requests take the last two, the second answers first, the first then without a reset; no third request is sent", async () => {
    let left = 3; // GitHub's own count, spent on arrival
    let sent = 0, refused = 0;
    const held: (() => void)[] = [];
    const reply = (n: number, reset: number | null) => new Response("{}", { status: 200, headers: headers(n, reset) });
    const fetch = async (): Promise<Response> => {
      const k = ++sent;
      if (left <= 0) {
        refused++;
        return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: headers(0, R) });
      }
      const after = --left;
      if (k === 1) return reply(after, R); // the first answer: 2 left
      if (k === 2) { // the first of the two: held until the second is in, then answered without a reset
        await new Promise<void>((r) => held.push(r));
        return reply(after, null);
      }
      setTimeout(() => held.splice(0).forEach((f) => f()), 10);
      return reply(after, R); // the second of the two: 0 left
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock: { now: () => 0, sleep: async () => undefined } });
    await client.json("/repos/o/r", 10_000);
    await Promise.all([client.json("/repos/o/r/a", 10_000), client.json("/repos/o/r/b", 10_000)]);
    expect(client.rate.remaining).toBe(0);
    const third = await client.json("/repos/o/r/c", 10_000).then(() => null, (e: unknown) => e);
    expect(third).toBeInstanceOf(GitHubError);
    expect((third as GitHubError).kind).toBe("rate-limit");
    expect(sent).toBe(3);
    expect(refused).toBe(0);
  });
});

describe("a newer reset without a count doesn't carry the old count into the new window (BR-37)", () => {
  /** Three left in this hour; then, in the next hour, an answer with only a reset and one with a count. */
  const headersOnly = (reset: number) => new Headers({ "x-ratelimit-reset": String(reset) });
  for (const order of [["reset", "count"], ["count", "reset"]] as const) {
    it(`takes the new window's first count, ${order.join(" then ")}`, () => {
      const s = newShared();
      observe(s, begin(s), headers(3, R));
      end(s, true);
      const a = begin(s), b = begin(s);
      const answers = { reset: () => observe(s, a, headersOnly(R + 3600)), count: () => observe(s, b, headers(4998, R + 3600)) };
      for (const k of order) {
        answers[k]();
        end(s, true);
      }
      expect(s.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
      // A scan that needs four requests isn't refused on the old hour's three.
      for (let i = 0; i < 4; i++) begin(s);
      expect(admit(s, 0)).toBe("yes");
    });
  }

  it("still keeps the lower count within the new window", () => {
    const s = newShared();
    observe(s, begin(s), headers(3, R));
    end(s, true);
    observe(s, begin(s), headersOnly(R + 3600));
    end(s, true);
    observe(s, begin(s), headers(4998, R + 3600));
    end(s, true);
    observe(s, begin(s), headers(4999, R + 3600)); // a late answer of the same hour
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
  });
});

describe("a count without a reset stays apart from the window of the stored count (BR-47)", () => {
  const headersOnly = (reset: number) => new Headers({ "x-ratelimit-reset": String(reset) });
  /** The real client against a GitHub that answers each request in turn with `answers`, then 200s with no headers. */
  const clientOf = (answers: Headers[]) => {
    let k = 0;
    const fetch = async (): Promise<Response> => new Response("{}", { status: 200, headers: answers[k++] ?? new Headers() });
    return new Client({ fetch, token: "ghp_test", limits: LIMITS, clock: { now: () => 0, sleep: async () => undefined } });
  };

  it("with the real client: three left, a new reset alone, 4999 without a reset, then 4998 with the new reset; a scan needing four is let through", async () => {
    const client = clientOf([headers(3, R), headersOnly(R + 3600), headers(4999, null), headers(4998, R + 3600)]);
    for (const p of ["a", "b", "c", "d"]) await client.json(`/repos/o/r/${p}`, 10_000);
    expect(client.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
    expect(() => client.ensureAllowance(4)).not.toThrow();
  });

  it("keeps the within-window minimum: a count without a reset, made in the new window, lowers that window's count", async () => {
    const client = clientOf([headers(3, R), headersOnly(R + 3600), headers(4990, null), headers(4998, R + 3600)]);
    for (const p of ["a", "b", "c", "d"]) await client.json(`/repos/o/r/${p}`, 10_000);
    expect(client.rate).toMatchObject({ remaining: 4990, resetAt: R + 3600 });
  });

  it("an old window's count without a reset, from a request started before the new hour was seen, can't lower the new hour's count; it stays counted as one", () => {
    const s = newShared();
    observe(s, begin(s), headers(3, R));
    end(s, true);
    const a = begin(s), b = begin(s); // a started in the old hour
    observe(s, b, headers(4998, R + 3600));
    end(s, true);
    observe(s, a, headers(2, null)); // a's answer: the old hour's count, no reset
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
    for (let i = 0; i < 4; i++) begin(s);
    expect(admit(s, 0)).toBe("yes");
    expect(leftOf(s)).toBe(4997);
  });

  it("before any reset is seen, and within one window, a count without a reset still only lowers", () => {
    const s = newShared();
    observe(s, begin(s), headers(10, null));
    end(s, true);
    observe(s, begin(s), headers(12, null));
    end(s, true);
    expect(s.rate.remaining).toBe(10);
    observe(s, begin(s), headers(9, R));
    end(s, true);
    observe(s, begin(s), headers(11, null));
    end(s, true);
    expect(s.rate).toMatchObject({ remaining: 9, resetAt: R });
  });
});
