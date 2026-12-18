// GitHub's hourly allowance as a job sees it (src/web/app/github/rate.ts; Codex review 6 round 3, BR-18): an older
// observation never gives back allowance already spent. A count without a reset header can't raise the count, a reset
// older than the one seen is ignored, and only a newer reset (a new hour) raises it. Both orders of two answers, with
// the real client and a fake GitHub that counts each request on arrival. A newer reset that comes without a count
// doesn't tie the old count to the new hour: the new hour's first count replaces it (round 4, BR-37). Since round 6
// (BR-52) these hold through the tracker's proof (rate.ts), and every order is checked in github-rate-orders.test.ts;
// requests end by their number (`end(s, id)`), so the tests name it. Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { admit, begin, end, leftOf, newShared, observe } from "../src/web/app/github/rate.ts";

const R = 1_900_000_000;
/** One request on its own: started, answered with `h`, ended. */
const ask = (s: ReturnType<typeof newShared>, h: Headers) => {
  const id = begin(s);
  observe(s, id, h);
  end(s, id);
};
const headers = (remaining: number, reset: number | null) => {
  const h = new Headers({ "x-ratelimit-limit": "5000", "x-ratelimit-remaining": String(remaining) });
  if (reset !== null) h.set("x-ratelimit-reset", String(reset));
  return h;
};

describe("an older observation can't restore spent allowance (BR-18)", () => {
  it("keeps the lower count when an answer without a reset arrives after one with it, and in the other order", () => {
    for (const order of [["with", "without"], ["without", "with"]] as const) {
      const s = newShared();
      ask(s, headers(2, R));
      const a = begin(s), b = begin(s); // the last two: GitHub counts both
      const answers = { with: () => (observe(s, b, headers(0, R)), b), without: () => (observe(s, a, headers(1, null)), a) };
      for (const k of order) end(s, answers[k]());
      expect(s.rate.remaining, order.join(" then ")).toBe(0);
      expect(s.rate.resetAt).toBe(R);
      expect(admit(s, 0)).toBe("no");
    }
  });

  it("ignores a count from an older window, and never moves the window back", () => {
    const s = newShared();
    ask(s, headers(4, R + 3600));
    ask(s, headers(4000, R)); // an answer from the hour before, arriving late
    expect(s.rate).toMatchObject({ remaining: 4, resetAt: R + 3600 });
  });

  it("before any reset is known, a count still can't give back allowance spent", () => {
    // Round 7 (BR-58): a count made before any reset was seen may be the hour before's, so the first dated count
    // replaces it as the count shown. The proof still charges a's count for b, which may have followed it: nothing is
    // left to start (until round 6 the test asked for the shown count to stay 0).
    const s = newShared();
    const a = begin(s), b = begin(s);
    observe(s, b, headers(0, null));
    end(s, b);
    observe(s, a, headers(1, R));
    end(s, a);
    expect(s.rate).toMatchObject({ remaining: 1, resetAt: R });
    expect(leftOf(s)).toBe(0);
    expect(admit(s, 0)).toBe("no");
  });

  it("takes a higher count from a newer window: the hour has turned", () => {
    const s = newShared();
    ask(s, headers(0, R));
    ask(s, headers(5000, R + 3600));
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
      ask(s, headers(3, R));
      const a = begin(s), b = begin(s);
      const answers = { reset: () => (observe(s, a, headersOnly(R + 3600)), a), count: () => (observe(s, b, headers(4998, R + 3600)), b) };
      for (const k of order) end(s, answers[k]());
      expect(s.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
      // A scan that needs four requests isn't refused on the old hour's three.
      for (let i = 0; i < 4; i++) begin(s);
      expect(admit(s, 0)).toBe("yes");
    });
  }

  it("still keeps the lower count within the new window", () => {
    const s = newShared();
    ask(s, headers(3, R));
    ask(s, headersOnly(R + 3600));
    ask(s, headers(4998, R + 3600));
    ask(s, headers(4999, R + 3600)); // a late answer of the same hour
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
    ask(s, headers(3, R));
    const a = begin(s), b = begin(s); // a started in the old hour
    observe(s, b, headers(4998, R + 3600));
    end(s, b);
    observe(s, a, headers(2, null)); // a's answer: the old hour's count, no reset
    end(s, a);
    expect(s.rate).toMatchObject({ remaining: 4998, resetAt: R + 3600 });
    for (let i = 0; i < 4; i++) begin(s);
    expect(admit(s, 0)).toBe("yes");
    // Round 8 (BR-63): b's answer names a newer hour than the first's, so the new hour holds the limit, 5000, less the
    // two requests that may be in it (a and b; a is still charged, once). Until round 7, 4997: b's count less a.
    expect(leftOf(s)).toBe(4998);
  });

  it("before any reset is seen, and within one window, a count without a reset still only lowers", () => {
    const s = newShared();
    ask(s, headers(10, null));
    ask(s, headers(12, null));
    expect(s.rate.remaining).toBe(10);
    ask(s, headers(9, R));
    ask(s, headers(11, null));
    expect(s.rate).toMatchObject({ remaining: 9, resetAt: R });
  });
});

describe("the review's replays through the real client (Codex review 6 round 7, BR-57, BR-58, BR-60)", () => {
  const NEXT = R + 3600;
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: h });
  const clock = { now: () => 0, sleep: async () => undefined };

  it("before any count, admission is optimistic (the startup exception, docs/architecture.md §5)", () => {
    const s = newShared();
    for (let i = 0; i < 10; i++) begin(s);
    expect(admit(s, 0)).toBe("yes");
    expect(leftOf(s)).toBeNull();
    observe(s, 0, new Headers({ "x-ratelimit-reset": String(R) })); // a reset alone is no count
    expect(admit(s, 0)).toBe("yes");
    observe(s, 1, headers(0, R));
    // Round 8 (BR-64): a request still out may yet open a fresh hour, so it waits; once none is out, it is refused.
    expect(admit(s, 0)).toBe("wait");
    for (let i = 0; i < 10; i++) end(s, i);
    expect(admit(s, 0)).toBe("no");
  });

  it("BR-57: a fourth request that fits isn't refused while an answer is still out; it is sent", async () => {
    // An allowance of four, no other user. The old hour has three left. In the new hour A leaves three (no reset), C
    // reaches GitHub before B and leaves two (its answer held), B leaves one and its dated answer comes back first.
    // A fourth request in the new hour fits (one left): in round 7 it waited for C's answer. Since round 8 it is sent
    // at once, safely: A's proof (three, less B and C) now carries into the hour B opens, and B's reset with the limit
    // shows a fresh hour holding four less A, B and C (BR-63). The wait itself is pinned by BR-64's replay below.
    let sent = 0, refused = 0, left = 0;
    const gate: Record<string, () => void> = {};
    const held = (k: string) => new Promise<void>((r) => (gate[k] = r));
    const order: string[] = [];
    const fetch = async (url: string): Promise<Response> => {
      const p = url.slice(url.lastIndexOf("/") + 1);
      sent++;
      order.push(p);
      const lim = { "x-ratelimit-limit": "4" };
      if (p === "r") return reply({ ...lim, "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(R) });
      if (p === "a") { left = 4 - 3; return reply({ ...lim, "x-ratelimit-remaining": "3" }); } // A; C and B counted later
      if (p === "b") { await held("b"); return reply({ ...lim, "x-ratelimit-remaining": "1", "x-ratelimit-reset": String(NEXT) }); }
      if (p === "c") { await held("c"); return reply({ ...lim, "x-ratelimit-remaining": "2", "x-ratelimit-reset": String(NEXT) }); }
      if (left <= 0) { refused++; return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { ...lim, "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } }); }
      left--;
      return reply({ ...lim, "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await client.json("/repos/o/r", 10_000);
    const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000);
    await a; // A's answer is in before C starts
    const c = client.json("/repos/o/r/c", 10_000);
    await new Promise((r) => setTimeout(r, 5));
    gate.b!(); // B's dated answer comes back first, C's is held
    await b;
    const d = client.json("/repos/o/r/d", 10_000).then(() => "sent", (e: unknown) => (e as GitHubError).kind);
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(["r", "a", "b", "c", "d"]); // sent before C's answer; GitHub has room for it
    gate.c!();
    await c;
    expect(await d).toBe("sent");
    expect(sent).toBe(5);
    expect(refused).toBe(0);
  });

  it("BR-58: an undated count just before the hour turns doesn't cap the new hour's first dated count", async () => {
    let k = 0;
    const answers: Record<string, string>[] = [
      { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "1" },
      { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4999", "x-ratelimit-reset": String(NEXT) },
      { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4998", "x-ratelimit-reset": String(NEXT) },
    ];
    const fetch = async (): Promise<Response> => reply(answers[k++]!);
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await client.json("/repos/o/r", 10_000);
    await client.json("/repos/o/r/commits/x", 10_000);
    expect(client.rate).toMatchObject({ remaining: 4999, resetAt: NEXT });
    await expect(client.json("/repos/o/r/git/trees/x", 10_000)).resolves.toEqual({});
    expect(k).toBe(3);
  });

  it("BR-60: a reset-only answer keeps the cap of disagreeing counts until the newer hour has a count of its own", async () => {
    let k = 0;
    const answers: Record<string, string>[] = [
      { "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(R) },
      { "x-ratelimit-remaining": "100", "x-ratelimit-reset": String(R) }, // disagrees: the lowest count holds
      { "x-ratelimit-reset": String(NEXT) }, // a newer reset alone
      { "x-ratelimit-remaining": "4998", "x-ratelimit-reset": String(NEXT) },
    ];
    const fetch = async (): Promise<Response> => reply(answers[k++]!);
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    for (const p of ["a", "b", "c"]) await client.json(`/repos/o/r/${p}`, 10_000);
    // Three less the two requests after it: one, not the 99 the higher count would give.
    expect(() => client.ensureAllowance(2)).toThrow(/\(1 requests\)/);
    expect(() => client.ensureAllowance(1)).not.toThrow();
    await client.json("/repos/o/r/d", 10_000); // the newer hour's first count replaces the old hour's
    expect(client.rate).toMatchObject({ remaining: 4998, resetAt: NEXT });
    expect(() => client.ensureAllowance(4000)).not.toThrow();
  });
});

describe("the review's replays through the real client (Codex review 6 round 8, BR-63, BR-64)", () => {
  const NEXT = R + 3600;
  const lim = { "x-ratelimit-limit": "4" }; // an allowance of four an hour, the token used by nothing else
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: { ...lim, ...h } });
  const refusal = () => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { ...lim, "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } });
  const clock = { now: () => 0, sleep: async () => undefined };
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

  for (const first of ["count", "reset"] as const) {
    it(`BR-63: a reset confirming a fresh hour lets the scan go on, from the limit less the requests that may be in it (the ${first} answer first)`, async () => {
      // The old hour has two left. A and B reach GitHub in the new hour: A answers 3 without a reset, B the new reset
      // without a count. GitHub then has two left: a third request fits, and must be sent.
      let left = 3, sent = 0, refused = 0, turned = false;
      const gate: Record<string, () => void> = {};
      const fetch = async (url: string): Promise<Response> => {
        const p = url.slice(url.lastIndexOf("/") + 1);
        sent++;
        if (p === "r") return (left--, reply({ "x-ratelimit-remaining": "2", "x-ratelimit-reset": String(R) })); // 2 left after it
        if (p === "a" || p === "b") {
          if (!turned) (turned = true), (left = 4); // the hour turns before either arrives
          left--;
          const h: Record<string, string> = p === "a" ? { "x-ratelimit-remaining": "3" } : { "x-ratelimit-reset": String(NEXT) };
          await new Promise<void>((r) => (gate[p] = r));
          return reply(h);
        }
        if (left <= 0) return (refused++, refusal());
        left--;
        return reply({ "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
      };
      const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
      await client.json("/repos/o/r", 10_000);
      const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000);
      await tick();
      expect(left).toBe(2);
      const [one, two] = first === "count" ? ["a", "b"] : ["b", "a"];
      gate[one!]!();
      await tick();
      gate[two!]!();
      await Promise.all([a, b]);
      const c = await client.json("/repos/o/r/c", 10_000).then(() => "sent", (e: unknown) => (e as GitHubError).kind);
      expect(c).toBe("sent");
      expect(sent).toBe(4);
      expect(refused).toBe(0);
      expect(left).toBe(1);
    });
  }

  it("BR-64: a request out that may open a fresh hour is waited for, not refused at once", async () => {
    // Two requests start before any count. A spends the old hour's last request and answers 0; B reaches GitHub after
    // the hour turns, its answer held. C must wait for B's answer, then be sent.
    let left = 1, sent = 0, refused = 0;
    const order: string[] = [];
    let release = () => undefined as void;
    const fetch = async (url: string): Promise<Response> => {
      const p = url.slice(url.lastIndexOf("/") + 1);
      sent++;
      order.push(p);
      if (p === "a") return (left--, reply({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) }));
      if (p === "b") {
        await new Promise<void>((r) => (release = r));
        left = 4 - 1; // the hour turned; B is its first request
        return reply({ "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
      }
      if (left <= 0) return (refused++, refusal());
      left--;
      return reply({ "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000);
    await a;
    const c = client.json("/repos/o/r/c", 10_000).then(() => "sent", (e: unknown) => (e as GitHubError).kind);
    await tick(10);
    expect(order).toEqual(["a", "b"]); // C waits for B's answer
    release();
    await b;
    expect(await c).toBe("sent");
    expect(order).toEqual(["a", "b", "c"]);
    expect(refused).toBe(0);
    expect(left).toBe(2);
  });
});
