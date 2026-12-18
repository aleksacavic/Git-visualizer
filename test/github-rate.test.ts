// GitHub's hourly allowance as a job sees it (src/web/app/github/rate.ts; Codex review 6 round 3, BR-18): an older
// observation never gives back allowance already spent. A count without a reset header can't raise the count, a reset
// older than the one seen is ignored, and only a newer reset (a new hour) raises it. Both orders of two answers, with
// the real client and a fake GitHub that counts each request on arrival. A newer reset that comes without a count
// doesn't tie the old count to the new hour: the new hour's first count replaces it (round 4, BR-37). Since round 6
// (BR-52) these hold through the tracker's proof (rate.ts), and every order is checked in github-rate-orders.test.ts;
// requests end by their number (`end(s, id)`), so the tests name it. Since round 11 (BR-76, BR-77) an answer read but
// not yet ended (an error's body still being classified) holds the probe back, and a refusal closes admission. Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { admit, begin, close, end, leftOf, newShared, observe, stale } from "../src/web/app/github/rate.ts";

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
    // b's count less a, which may have followed it (rounds 6 and 7, and again since round 9: round 8's 4998 came from the
    // limit, 5000, less a and b, an allowance worked out from x-ratelimit-limit, which the tracker no longer counts on).
    expect(leftOf(s)).toBe(4997);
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
    // A fourth request in the new hour fits (one left): it waits for C's answer, then is sent (round 7, and again since
    // round 9: round 8 sent it before C's answer on an allowance worked out from the limit, which is gone, BR-69).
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
    expect(order).toEqual(["r", "a", "b", "c"]); // D waits for C's answer, and isn't refused
    gate.c!();
    await c;
    expect(await d).toBe("sent");
    expect(order).toEqual(["r", "a", "b", "c", "d"]);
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
    const s = newShared();
    const answers: Record<string, string>[] = [
      { "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(R) },
      { "x-ratelimit-remaining": "100", "x-ratelimit-reset": String(R) }, // disagrees: the lowest count holds
      { "x-ratelimit-reset": String(NEXT) }, // a newer reset alone
      { "x-ratelimit-remaining": "4998", "x-ratelimit-reset": String(NEXT) },
    ];
    const fetch = async (): Promise<Response> => reply(answers[k++]!);
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock, shared: s });
    for (const p of ["a", "b", "c"]) await client.json(`/repos/o/r/${p}`, 10_000);
    // Three less the two requests after it: one, not the 99 the higher count would give. Since round 9 the newer hour
    // named without a count of its own lets one probe at a time go beyond it (and the check before the files no longer
    // refuses on the old hour's counts, which say nothing of the newer hour's); never 99 at once.
    expect(leftOf(s)).toBe(1);
    expect(stale(s)).toBe(true);
    expect(() => client.ensureAllowance(2)).not.toThrow(); // until round 9: "(1 requests)"
    const one = begin(s); // the floor's one
    expect(admit(s, 0)).toBe("probe");
    const probe = begin(s, true);
    expect(admit(s, 0)).toBe("wait"); // one probe at a time
    end(s, one);
    end(s, probe);
    await client.json("/repos/o/r/d", 10_000); // the newer hour's first count replaces the old hour's
    expect(client.rate).toMatchObject({ remaining: 4998, resetAt: NEXT });
    expect(() => client.ensureAllowance(4000)).not.toThrow();
  });
});

describe("a refusal's answer, while it is classified and after (Codex review 6 round 11, BR-76, BR-77)", () => {
  /** A dated count of the old hour, spent, and an answer naming the next hour with no count: the old hour is over. */
  const overHour = () => {
    const s = newShared();
    ask(s, headers(0, R));
    ask(s, new Headers({ "x-ratelimit-reset": String(R + 3600) }));
    expect(stale(s)).toBe(true);
    return s;
  };

  it("an answer whose headers are read but whose request hasn't ended holds the probe back, whatever they said", () => {
    const s = overHour();
    const probe = begin(s, admit(s, 0) === "probe");
    expect(s.probe).toBe(probe);
    end(s, probe); // the probe came back without a count (the probe exception): another may go
    const a = begin(s, admit(s, 0) === "probe");
    observe(s, a, new Headers({ "x-ratelimit-reset": String(R + 3600) })); // a 403's headers; its body still out
    expect(admit(s, 0)).toBe("wait");
    s.probe = null; // even were the probe's place given up while the body is read, no probe goes before it is classified
    expect(admit(s, 0)).toBe("wait");
    end(s, a);
    expect(admit(s, 0)).toBe("probe");
  });

  it("once a refusal is classified, admission is closed: nothing starts, whatever the counts say", () => {
    for (const before of ["none", "room", "over"] as const) {
      const s = before === "over" ? overHour() : newShared();
      if (before === "room") ask(s, headers(10, R));
      const a = begin(s);
      observe(s, a, headers(0, R + 3600));
      close(s); // the client closes admission before the refused request ends, so no one it wakes is admitted
      expect(admit(s, 0), before).toBe("no");
      end(s, a);
      expect(admit(s, 0), before).toBe("no");
      ask(s, headers(4999, R + 7200)); // a later answer, even from a newer hour, doesn't open it again
      expect(admit(s, 0), before).toBe("no");
    }
  });
});
