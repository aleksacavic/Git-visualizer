// The turn of the hour beyond the tracker's assumptions (src/web/app/github/rate.ts; Codex review 6 round 10, BR-73).
// The old hour's counts are carried into the new one on the assumption that it holds at least what the old had left
// (GitHub's limit doesn't drop between the hours), and the first probe after the turn fits only when no request
// started before any count has spent the new hour. Neither holds always: the limit can change between hours, and
// requests started before any count (the startup exception) can exhaust the new hour while their answers name only
// its reset. The probe is then best effort. These sweeps run the order model (test/helpers/rate-model.ts) in its
// best-effort mode: GitHub may refuse one request once a probe has gone in the new hour (the probe, or a request still
// out that the probe overtook), and the scan must then stop with `rate-limit`, read from that 403: nothing more sent,
// no second refusal. Without that mode, each sweep fails (the refusals are counted below), as the model did before.
// The review's two cases run through the real client. Since round 11 (BR-76, BR-77) requests started before any count
// that GitHub refuses are counted, not dropped from the sweep: several may be refused, each from its own 403, and once
// any refusal is read the tracker must admit nothing more (the client closes admission first). Orders where a request
// was to start while a refusal's body was out run again with its headers read first. Since round 12 (BR-79) a request
// admitted before admission closed, but not yet sent, isn't sent. Offline.
import { describe, expect, it } from "vitest";
import { Client, newShared } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { FORMS, interleavings, named, NEXT, R, run, stats, type Case, type Event, type Form, type Opening } from "./helpers/rate-model.ts";

/**
 * Runs every case `cases` yields; returns the first failures, the runs, the refusals the mode let through, the
 * refusals of requests started before any count, the orders with several of those, and the orders run again (split).
 */
function sweep(cases: Iterable<Case>) {
  const failures = new Map<string, string>();
  let runs = 0;
  const before = { ...stats };
  for (const k of cases) {
    const r = run(k);
    runs++;
    if (r !== null && r !== "skip" && failures.size < 5) failures.set(named(k), r);
  }
  return { failures: Object.fromEntries(failures), runs, refused: stats.refused - before.refused, startup: stats.startup - before.startup, several: stats.several - before.several, split: stats.split - before.split };
}

const OPENINGS: Opening[] = ["dated", "undated", "reset", "none"];

describe("a limit that changes between hours: at most one refusal of a request sent after a count, then the scan stops (BR-73)", () => {
  // [the old hour's limit, what GitHub has left of it, the new hour's limit]: the new hour holds at least what the old
  // had left (the assumption the carried counts rest on), but may be smaller or larger than the old limit.
  const ALLOWANCES = [[4, 2, 2], [4, 3, 3], [3, 2, 2], [6, 3, 4], [3, 2, 5]] as const;
  const byReach = new Map<string, Event[][]>();
  for (const opening of OPENINGS) {
    it(`over every interleaving of three requests and every form of answer, after the opening "${opening}"`, () => {
      function* cases(): Generator<Case> {
        for (const [limit, first, nextLimit] of ALLOWANCES)
          for (const a of FORMS) for (const b of FORMS) for (const c of FORMS) {
            const forms = [a, b, c];
            const key = forms.map((f) => f !== "dropped").join();
            const orders = byReach.get(key) ?? byReach.set(key, interleavings(forms.map((f) => f !== "dropped"))).get(key)!;
            for (const order of orders) yield { limit, first, opening, forms, withLimit: [true, true, true, true], order, nextLimit, bestEffort: true };
          }
      }
      const { failures, runs, refused } = sweep(cases());
      expect(runs).toBeGreaterThan(2_000_000);
      expect(failures).toEqual({});
      if (opening !== "undated") expect(refused).toBeGreaterThan(1_000); // the case is exercised (an undated count starts no probe)
      else expect(refused).toBe(0);
    });
  }
});

describe("four requests started before any count: each may be refused, and nothing starts once a refusal is read (BR-73, BR-76)", () => {
  // Three an hour. Four requests start before any count; the first may spend the old hour's last and report 0 with its
  // reset, the others exhaust the new hour and name only its reset. The forms are the review's (a count with its reset,
  // a reset alone), to keep the sweep within its time.
  const F: Form[] = ["dated", "reset"];
  const orders = interleavings([true, true, true, true]);
  for (const opening of ["none", "reset"] as Opening[]) {
    for (const first of [1, 2]) {
      it(`over every interleaving of four requests, with ${first} left in the old hour, after the opening "${opening}"`, () => {
        function* cases(): Generator<Case> {
          for (const a of F) for (const b of F) for (const c of F) for (const d of F)
            for (const order of orders) yield { limit: 3, first, opening, forms: [a, b, c, d], withLimit: [true, true, true, true, true], order, bestEffort: true };
        }
        const { failures, runs, refused, startup, several, split } = sweep(cases());
        expect(runs).toBe(16 * orders.length);
        expect(failures).toEqual({});
        expect(refused).toBeGreaterThan(1_000);
        expect(startup).toBeGreaterThan(100_000); // requests started before any count, refused (BR-76) ...
        expect(several).toBeGreaterThan(10_000); // ... several in one order
        expect(split).toBeGreaterThan(10_000); // a request was to start while a refusal's body was out (BR-77)
      });
    }
  }
});

describe("the review's two cases through the real client (BR-73)", () => {
  const clock = { now: () => 0, sleep: async () => undefined };
  const which = (url: string) => url.slice(url.lastIndexOf("/") + 1);
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: h });
  const refusal = (limit: number) => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { "x-ratelimit-limit": String(limit), "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } });
  const kind = (p: Promise<unknown>) => p.then(() => "sent", (e: unknown) => e as GitHubError);

  it("the limit drops between hours to what the old had left: the probe is refused, the scan stops with rate-limit, and nothing more is sent", async () => {
    // Four an hour, two left in the old (dated). A and B start on them; the hour turns with a limit of two, which A and
    // B spend, naming only the new reset. C goes as the probe and is refused; D is not sent.
    let left = 2, sent = 0, refused = 0, turned = false;
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      sent++;
      if (p === "r") return reply({ "x-ratelimit-limit": "4", "x-ratelimit-remaining": "2", "x-ratelimit-reset": String(R) });
      if (p === "a" || p === "b") {
        if (!turned) (turned = true), (left = 2);
        left--;
        return reply({ "x-ratelimit-limit": "2", "x-ratelimit-reset": String(NEXT) });
      }
      if (left <= 0) return (refused++, refusal(2));
      left--;
      return reply({ "x-ratelimit-limit": "2", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await client.json("/repos/o/r", 10_000);
    await Promise.all([client.json("/repos/o/r/a", 10_000), client.json("/repos/o/r/b", 10_000)]);
    const c = await kind(client.json("/repos/o/r/c", 10_000));
    expect((c as GitHubError).kind).toBe("rate-limit");
    expect((c as GitHubError).resetAt).toBe(new Date(NEXT * 1000).toISOString()); // the refusal's own reset (BR-74)
    expect([sent, refused]).toEqual([4, 1]);
    const d = await kind(client.json("/repos/o/r/d", 10_000));
    expect((d as GitHubError).kind).toBe("rate-limit");
    expect([sent, refused]).toEqual([4, 1]); // refused by the scan itself: GitHub isn't asked again
  });

  it("four requests start before any count and exhaust the new hour: the probe is refused, the scan stops with rate-limit, and nothing more is sent", async () => {
    // Three an hour, one left in the old. A spends it and reports 0 with the old reset; the hour turns, and B, C and D
    // spend the new hour's three, naming only its reset. E, started after a count arrived, goes as the probe and is
    // refused; F is not sent.
    let left = 1, sent = 0, refused = 0;
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      sent++;
      if (p === "a") return (left--, reply({ "x-ratelimit-limit": "3", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) }));
      if (p === "b") left = 3; // the hour turns as B arrives
      if (left <= 0) return (refused++, refusal(3));
      left--;
      return p === "e" || p === "f"
        ? reply({ "x-ratelimit-limit": "3", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) })
        : reply({ "x-ratelimit-limit": "3", "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await Promise.all(["a", "b", "c", "d"].map((p) => client.json(`/repos/o/r/${p}`, 10_000)));
    expect([sent, refused, left]).toEqual([4, 0, 0]);
    const e = await kind(client.json("/repos/o/r/e", 10_000));
    expect((e as GitHubError).kind).toBe("rate-limit");
    expect([sent, refused]).toEqual([5, 1]);
    const f = await kind(client.json("/repos/o/r/f", 10_000));
    expect((f as GitHubError).kind).toBe("rate-limit");
    expect([sent, refused]).toEqual([5, 1]);
  });
});

describe("a refusal's body, and requests sent before any count, through the real client (Codex review 6 round 11)", () => {
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
  const which = (url: string) => url.slice(url.lastIndexOf("/") + 1);
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: h });
  const refusal = (limit: number) => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { "x-ratelimit-limit": String(limit), "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } });
  const kind = (p: Promise<unknown>) => p.then(() => "sent", (e: unknown) => (e as GitHubError).kind);
  const clock = { now: () => 0, sleep: async () => undefined };

  it("BR-77: a refused probe keeps its place while its 403's body is read, and once it is classified nothing more is sent", async () => {
    // The documented drop from four an hour to two: two left in the old hour (dated); A and B spend the new hour's two,
    // naming only its reset. C goes as the probe and D, started with it, waits. C's 403 names the new reset with no
    // count, and its body is held. D must wait for it, and once C is read as the hourly allowance, D is not sent.
    let left = 2, sent = 0, refused = 0, turned = false;
    let release = () => undefined as void;
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      sent++;
      if (p === "r") return reply({ "x-ratelimit-limit": "4", "x-ratelimit-remaining": "2", "x-ratelimit-reset": String(R) });
      if (p === "a" || p === "b") {
        if (!turned) (turned = true), (left = 2);
        left--;
        return reply({ "x-ratelimit-limit": "2", "x-ratelimit-reset": String(NEXT) });
      }
      if (left > 0) return (left--, reply({ "x-ratelimit-limit": "2", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) }));
      refused++;
      if (p !== "c") return refusal(2);
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (release = () => (c.enqueue(new TextEncoder().encode('{"message":"API rate limit exceeded"}')), c.close())) });
      return new Response(body, { status: 403, headers: { "x-ratelimit-limit": "2", "x-ratelimit-reset": String(NEXT) } });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await client.json("/repos/o/r", 10_000);
    await Promise.all([client.json("/repos/o/r/a", 10_000), client.json("/repos/o/r/b", 10_000)]);
    const c = kind(client.json("/repos/o/r/c", 10_000)), d = kind(client.json("/repos/o/r/d", 10_000));
    await tick();
    expect([sent, refused]).toEqual([4, 1]); // C's headers are in, its body isn't: D waits
    release();
    expect([await c, await d]).toEqual(["rate-limit", "rate-limit"]);
    await tick();
    expect([sent, refused]).toEqual([4, 1]); // D was refused by the scan itself
  });

  it("BR-76: five requests start before any count; the first probe overtakes two, GitHub refuses both, and nothing is sent after the first refusal is read", async () => {
    // Three an hour, one left in the old. A to E start before any count, each held. A spends the old hour's last (0, its
    // reset). The hour turns; B and C spend two of the new three, naming only its reset. F goes as the probe and spends
    // the last. D and E then reach GitHub, each refused with a complete 403: requests already sent can't be called
    // back, so both refusals stand. G, started after, is refused by the scan itself.
    let left = 1, sent = 0, refused = 0;
    const gate: Record<string, () => void> = {};
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      sent++;
      if ("abcde".includes(p)) await new Promise<void>((r) => (gate[p] = r));
      if (p === "b") left = 3; // the hour turns as B arrives
      if (left <= 0) return (refused++, refusal(3));
      left--;
      if (p === "a") return reply({ "x-ratelimit-limit": "3", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) });
      if (p === "b" || p === "c") return reply({ "x-ratelimit-limit": "3", "x-ratelimit-reset": String(NEXT) });
      return reply({ "x-ratelimit-limit": "3", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    const five = ["a", "b", "c", "d", "e"].map((p) => kind(client.json(`/repos/o/r/${p}`, 10_000)));
    await tick();
    for (const p of ["a", "b", "c"]) (gate[p]!(), await tick());
    expect(await kind(client.json("/repos/o/r/f", 10_000))).toBe("sent"); // the probe
    expect([sent, refused, left]).toEqual([6, 0, 0]);
    gate["d"]!();
    gate["e"]!();
    expect(await Promise.all(five)).toEqual(["sent", "sent", "sent", "rate-limit", "rate-limit"]);
    expect([sent, refused]).toEqual([6, 2]);
    expect(await kind(client.json("/repos/o/r/g", 10_000))).toBe("rate-limit");
    expect([sent, refused]).toEqual([6, 2]);
  });
});

describe("admission closing between a request's admission and its sending (Codex review 6 round 12, BR-79)", () => {
  const which = (url: string) => url.slice(url.lastIndexOf("/") + 1);
  const kind = (p: Promise<unknown>) => p.then(() => "sent", (e: unknown) => (e as GitHubError).kind);
  const clock = { now: () => 0, sleep: async () => undefined };

  it("BR-79: A's 403 from the old hour is held, B's count in the new hour admits C, A's body closes admission before C is sent: C never calls fetch", async () => {
    // Two lanes start before any count. A gets a 403 from the old hour (0 left, its reset), its body held. B reports two
    // left in the new hour; its lane then starts C, admitted on that count. A's body is released `k` microtasks before
    // C starts, for every `k` up to 40: for some, A is classified as the hourly allowance, closing admission, after C
    // was admitted but before C reached `fetch`. Then C must not be sent (refused by the scan itself); at every `k`, no
    // request may call `fetch` once admission is closed.
    let gaps = 0;
    for (let k = 0; k <= 40; k++) {
      const shared = newShared();
      const sent: string[] = [], whileClosed: string[] = [];
      let release = () => undefined as void;
      const fetch = async (url: string): Promise<Response> => {
        const p = which(url);
        if (shared.closed) whileClosed.push(p);
        sent.push(p);
        if (p !== "a") return new Response("{}", { status: 200, headers: { "x-ratelimit-limit": "3", "x-ratelimit-remaining": "2", "x-ratelimit-reset": String(NEXT) } });
        const body = new ReadableStream<Uint8Array>({ start: (c) => void (release = () => (c.enqueue(new TextEncoder().encode('{"message":"API rate limit exceeded"}')), c.close())) });
        return new Response(body, { status: 403, headers: { "x-ratelimit-limit": "3", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) } });
      };
      const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock, shared });
      const a = kind(client.json("/repos/o/r/a", 10_000));
      const lane = (async () => {
        await client.json("/repos/o/r/b", 10_000);
        release();
        for (let i = 0; i < k; i++) await null;
        return kind(client.json("/repos/o/r/c", 10_000));
      })();
      const [ka, kc] = [await a, await lane];
      expect(ka, `k=${k}`).toBe("rate-limit");
      expect(whileClosed, `k=${k}: sent after admission closed`).toEqual([]);
      expect(client.requests, `k=${k}: requests counted against fetch calls (BR-82)`).toBe(sent.length);
      if (kc === "sent") expect(sent, `k=${k}`).toEqual(["a", "b", "c"]); // sent before A was classified: allowed
      else {
        expect(kc, `k=${k}`).toBe("rate-limit");
        expect(sent, `k=${k}`).toEqual(["a", "b"]);
        if (shared.started === 3) gaps++; // C was admitted, then refused by the scan before it was sent
      }
    }
    expect(gaps).toBeGreaterThan(0); // the gap between admission and sending is exercised
  });
});
