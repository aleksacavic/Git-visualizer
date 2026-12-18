// The review's replays of the rate tracker through the real client (src/web/app/github/rate.ts, client.ts; Codex
// review 6 rounds 8 to 10: BR-63, BR-64, BR-68, BR-69, BR-70, BR-74), each against a fake GitHub that keeps its own
// count. Moved from test/github-rate.test.ts in round 9, to keep both files short; round 10's BR-73 replays are in
// test/github-rate-turn.test.ts. Offline.
import { describe, expect, it } from "vitest";
import { Client } from "../src/web/app/github/client.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import { describeFailure } from "../src/web/app/messages.ts";

const R = 1_900_000_000;
const NEXT = R + 3600;
const clock = { now: () => 0, sleep: async () => undefined };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
/** The path's last part: which request this is. */
const which = (url: string) => url.slice(url.lastIndexOf("/") + 1);

describe("the review's replays through the real client (Codex review 6 round 8, BR-63, BR-64)", () => {
  const lim = { "x-ratelimit-limit": "4" }; // an allowance of four an hour, the token used by nothing else
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: { ...lim, ...h } });
  const refusal = () => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { ...lim, "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) } });

  for (const first of ["count", "reset"] as const) {
    it(`BR-63: a reset confirming a newer hour lets the scan go on (the ${first} answer first)`, async () => {
      // The old hour has two left. A and B reach GitHub in the new hour: A answers 3 without a reset, B the new reset
      // without a count. GitHub then has two left: a third request fits, and must be sent. Since round 9 it goes as the
      // probe (the old hour's counts are spent, the newer hour has none), not on an allowance worked out from the limit.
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

describe("the review's replays through the real client (Codex review 6 round 9, BR-68, BR-69, BR-70)", () => {
  const reply = (h: Record<string, string>) => new Response("{}", { status: 200, headers: h });
  const refusal = (h: Record<string, string> = {}) => new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT), ...h } });

  // BR-68: four an hour, the quota the job's alone. A and B start before any count. A spends the old hour's last
  // request and answers 0 with the old reset (and the limit, or not); B is the new hour's first request and answers
  // the new reset alone. GitHub then has three: C must be sent, in either delivery order, whichever answer carries the
  // limit header.
  for (const late of ["A", "B"] as const) {
    for (const limitOnA of [true, false]) {
      it(`BR-68: C is sent once A (0, the old reset${limitOnA ? ", the limit" : ""}) and B (the new reset alone) are in, ${late === "A" ? "B's answer first" : "A's answer first"}`, async () => {
        let left = 1, sent = 0, refused = 0;
        const gate: Record<string, () => void> = {};
        const fetch = async (url: string): Promise<Response> => {
          const p = which(url);
          sent++;
          if (p === "a" || p === "b") {
            if (p === "a") left--; // the old hour's last
            else left = 4 - 1; // the hour has turned: B is its first
            await new Promise<void>((r) => (gate[p] = r));
            return reply(p === "a" ? { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R), ...(limitOnA ? { "x-ratelimit-limit": "4" } : {}) } : { "x-ratelimit-reset": String(NEXT) });
          }
          if (left <= 0) return (refused++, refusal());
          left--;
          return reply({ "x-ratelimit-limit": "4", "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
        };
        const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
        const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000);
        await tick();
        const [one, two] = late === "A" ? ["b", "a"] : ["a", "b"];
        gate[one!]!();
        await tick();
        gate[two!]!();
        await Promise.all([a, b]);
        const c = await client.json("/repos/o/r/c", 10_000).then(() => "sent", (e: unknown) => (e as GitHubError).kind);
        expect(c).toBe("sent");
        expect(sent).toBe(3);
        expect(refused).toBe(0);
        expect(left).toBe(2);
      });
    }
  }

  it("BR-69: with the quota shared, a measured count isn't overridden: C waits for B's answer and is refused by the scan, not by GitHub", async () => {
    // Four an hour. The old hour has three left, so A and B start. The hour turns; another client spends two of the
    // new hour; A reports one left (with the new reset and the limit); B spends the last, its answer held. C must not
    // be sent: it waits for B, then fails by the scan's own admission. Round 8 sent it on the limit less A and B.
    let left = 4, sent = 0, refused = 0;
    const order: string[] = [];
    let release = () => undefined as void;
    const lim = { "x-ratelimit-limit": "4" };
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      sent++;
      order.push(p);
      if (left <= 0) return (refused++, refusal(lim));
      left--;
      if (p === "r") return reply({ ...lim, "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(R) });
      if (p === "a") {
        left = 4 - 2 - 1; // the hour turned; another client spent two of it; A is counted
        return reply({ ...lim, "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
      }
      if (p === "b") await new Promise<void>((r) => (release = r));
      return reply({ ...lim, "x-ratelimit-remaining": String(left), "x-ratelimit-reset": String(NEXT) });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    await client.json("/repos/o/r", 10_000); // three left
    const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000); // both on the old hour's three
    await a; // A is counted first (one left); B spends the last, its answer held
    const c = client.json("/repos/o/r/c", 10_000).then(() => "sent", (e: unknown) => (e as GitHubError).kind);
    await tick(10);
    expect(order).toEqual(["r", "a", "b"]); // C waits for B's answer
    release();
    await b;
    expect(await c).toBe("rate-limit");
    expect(order).toEqual(["r", "a", "b"]);
    expect(refused).toBe(0);
  });

  it("BR-70: a 403 without any sign of a rate limit is a permission error, whatever an earlier answer counted", async () => {
    // A reports 0 in the old hour; B's answer opens a newer one with room (the new reset alone). C is sent and gets a
    // 403 saying the token can't reach the resource, with no rate headers: the token's access, not the hour's allowance.
    const gate: Record<string, () => void> = {};
    const lim = { "x-ratelimit-limit": "4" };
    const fetch = async (url: string): Promise<Response> => {
      const p = which(url);
      if (p === "a" || p === "b") {
        await new Promise<void>((r) => (gate[p] = r));
        return reply(p === "a" ? { ...lim, "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) } : { ...lim, "x-ratelimit-reset": String(NEXT) });
      }
      return new Response('{"message":"Resource not accessible by personal access token"}', { status: 403 });
    };
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    const a = client.json("/repos/o/r/a", 10_000), b = client.json("/repos/o/r/b", 10_000);
    await tick();
    gate.a!();
    await tick();
    gate.b!();
    await Promise.all([a, b]);
    expect(client.rate.remaining).toBe(0); // the old hour's count, still shown
    const c = await client.json("/repos/o/r/c", 10_000).then(() => null, (e: unknown) => e as GitHubError);
    expect(c?.kind).toBe("permission");
  });

  it("BR-70: a refusal is read from its own answer: a 403 or 429 with its count at 0, or GitHub's message, is the hourly allowance", async () => {
    const cases: [number, string, Record<string, string>, string][] = [
      [403, "API rate limit exceeded for user ID 1.", {}, "rate-limit"], // the message alone
      [403, "Forbidden", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) }, "rate-limit"], // its own count
      [429, "Too many", { "x-ratelimit-remaining": "0" }, "rate-limit"],
      [403, "Forbidden", { "x-ratelimit-remaining": "12" }, "permission"], // room left: not the allowance
      [403, "Forbidden", {}, "permission"],
    ];
    for (const [status, message, headers, kind] of cases) {
      const fetch = async (): Promise<Response> => new Response(JSON.stringify({ message }), { status, headers });
      const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
      const e = await client.json("/repos/o/r", 10_000).then(() => null, (x: unknown) => x as GitHubError);
      expect(e?.kind, `${status} ${message} ${JSON.stringify(headers)}`).toBe(kind);
    }
  });
});

describe("a refusal's wait is its own (Codex review 6 round 10, BR-74)", () => {
  const iso = (t: number) => new Date(t * 1000).toISOString();
  /** A 403 for the hourly allowance with `headers`, its body held until `release` is called. */
  const held = (headers: Record<string, string>) => {
    let release = () => undefined as void;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        release = () => (c.enqueue(new TextEncoder().encode('{"message":"API rate limit exceeded"}')), c.close());
      },
    });
    return { res: new Response(body, { status: 403, headers }), release: () => release() };
  };

  it("BR-74: a 403 whose body is read after a newer hour's answer showed room tells no wait, not the newer hour's end", async () => {
    // A is refused in the old hour (its own reset R); its body is held. B, counted in the new hour, reports three left
    // with the new reset. Then A's body arrives: the allowance is already back, so no time is given.
    const a = held({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) });
    const fetch = async (url: string): Promise<Response> =>
      which(url) === "a" ? a.res : new Response("{}", { status: 200, headers: { "x-ratelimit-remaining": "3", "x-ratelimit-reset": String(NEXT) } });
    const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
    const ea = client.json("/repos/o/r/a", 10_000).then(() => null, (e: unknown) => e as GitHubError);
    await client.json("/repos/o/r/b", 10_000);
    expect(client.rate).toMatchObject({ remaining: 3, resetAt: NEXT });
    a.release();
    const e = await ea;
    expect(e?.kind).toBe("rate-limit");
    expect(e?.resetAt).toBeNull();
    expect(describeFailure(e)).not.toMatch(/comes back/);
  });

  it("BR-74: otherwise the refusal carries its own reset, and none when it gives none", async () => {
    const cases: [Record<string, string>, string | null][] = [
      [{ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NEXT) }, iso(NEXT)], // its own, after an answer of R
      [{ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(R) }, iso(R)], // the same hour
      [{}, null], // GitHub's message alone: no time of its own, and R's isn't borrowed
    ];
    for (const [headers, back] of cases) {
      const fetch = async (url: string): Promise<Response> =>
        which(url) === "r"
          ? new Response("{}", { status: 200, headers: { "x-ratelimit-remaining": "9", "x-ratelimit-reset": String(R) } })
          : new Response('{"message":"API rate limit exceeded"}', { status: 403, headers });
      const client = new Client({ fetch, token: "ghp_test", limits: LIMITS, clock });
      await client.json("/repos/o/r", 10_000);
      const e = await client.json("/repos/o/r/a", 10_000).then(() => null, (x: unknown) => x as GitHubError);
      expect(e?.kind, JSON.stringify(headers)).toBe("rate-limit");
      expect(e?.resetAt, JSON.stringify(headers)).toBe(back);
    }
  });
});
