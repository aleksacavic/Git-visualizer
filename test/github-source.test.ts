// The GitHub source's checks, limits and failures (docs/architecture.md §5, §10 "GitHub source"), against a fake
// GitHub serving a small repository's real objects: tampered trees and files rejected, truncated listings, each limit,
// each failure class and its retries, rate limits, the anonymous allowance, Stop, and the token: sent only to
// api.github.com in the Authorization header, never in an error, a snapshot, the metadata or the progress.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { scan } from "../src/node/scan.ts";
import { ERROR_KINDS, GitHubError, scanGitHub, scanGitHubJob, TIME_CHOICES_MS, timeLimitMs, type Clock, type GitHubScanOptions } from "../src/web/app/github.ts";
import { FakeGitHub, type FakeOptions, type FakeRequest } from "./helpers/fake-github.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";
import { Client } from "../src/web/app/github/client.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";

const TOKEN = "ghp_SECRET0123456789abcdefTOKEN";
const NOW = new Date("2026-12-16T12:00:00.000Z");
const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

let repo: Repo;
let sha: string;
let expected: string;

function testClock(): Clock & { sleeps: number[] } {
  let t = 0;
  const sleeps: number[] = [];
  return { sleeps, now: () => t, sleep: async (ms) => {
    sleeps.push(ms);
    t += ms;
  } };
}

/** One scan against a fresh fake; resolves to the outcome, a snapshot or an error, never throws. */
async function run(fake: FakeOptions = {}, o: Partial<GitHubScanOptions> = {}) {
  const gh = new FakeGitHub(repo.dir, { name: "repo", ...fake });
  const clock = testClock();
  const progress: unknown[] = [];
  try {
    const res = await scanGitHub({ owner: "owner", repo: "repo", ref: sha, token: TOKEN, fetch: gh.fetch, clock, now: () => NOW, onProgress: (p) => progress.push(p), ...o });
    return { gh, clock, progress, snapshot: res.snapshot, meta: res.meta, error: undefined };
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return { gh, clock, progress, snapshot: undefined, meta: undefined, error: e };
  }
}

const isBlob = (r: FakeRequest) => r.path.includes("/git/blobs/");
const isTree = (r: FakeRequest) => r.path.includes("/git/trees/");
const answer = (gh: FakeGitHub, status: number, message: string, headers: Record<string, string> = {}) => gh.json(status, { message, documentation_url: "https://docs.github.com" }, headers);
/** Intercepts the first `times` requests matching `when` with `make`. */
function failing(when: (r: FakeRequest) => boolean, times: number, make: (gh: FakeGitHub) => Response | never): FakeOptions & { bind: (gh: FakeGitHub) => void } {
  let gh: FakeGitHub;
  let n = 0;
  return { bind: (g) => (gh = g), intercept: (r) => (when(r) && n++ < times ? make(gh) : undefined) };
}
async function runWith(f: ReturnType<typeof failing>, o: Partial<GitHubScanOptions> = {}) {
  const { bind, ...fake } = f;
  const gh = new FakeGitHub(repo.dir, { name: "repo", ...fake });
  bind(gh);
  const clock = testClock();
  try {
    const res = await scanGitHub({ owner: "owner", repo: "repo", ref: sha, token: TOKEN, fetch: gh.fetch, clock, now: () => NOW, ...o });
    return { gh, clock, snapshot: res.snapshot, error: undefined };
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return { gh, clock, snapshot: undefined, error: e };
  }
}

beforeAll(() => {
  repo = makeRepo({
    "package.json": '{"name":"small","devDependencies":{"vite":"7.0.0"}}\n',
    "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
    "src/b.ts": "export const b = 1;\n",
    "src/deep/c.ts": "export const c = 2;\n",
    "docs/readme.md": "# small\n",
  });
  sha = repo.commit("init");
  const cli = scan({ dir: repo.dir, commit: sha, now: NOW });
  expected = json({ ...cli, source: { ...cli.source, repoName: "repo" } });
});
afterAll(() => repo.cleanup());

describe("requests", () => {
  it("scans with a token: the command line's snapshot, every request to api.github.com with the token as a Bearer header", async () => {
    const r = await run();
    expect(json(r.snapshot)).toBe(expected);
    expect(r.gh.refused).toEqual([]);
    for (const q of r.gh.requests) {
      expect(q.auth).toBe(`Bearer ${TOKEN}`);
      expect(q.redirect).toBe("manual");
      expect(q.credentials).toBe("omit");
    }
    expect(r.meta!.requests).toBe(r.gh.requests.length);
    expect(r.meta).toMatchObject({ fullName: "owner/repo", githubRepoId: 4242, commitSha: sha, repoIdReason: null });
    // The commit's own date, which orders saved scans for "since the last scan" (audit P6-9).
    const date = execFileSync("git", ["-C", repo.dir, "log", "-1", "--format=%cI", sha], { encoding: "utf8" }).trim();
    expect(r.meta!.commitDate).toBe(new Date(date).toISOString());
  });

  it("resolves a branch once, then uses only the commit id", async () => {
    const r = await run({}, { ref: "main" });
    expect(json(r.snapshot)).toBe(expected);
    expect(r.gh.count("ref")).toBe(1);
    expect(r.gh.requests.filter((q) => q.path.includes("main") || q.query.toString().includes("main"))).toHaveLength(1);
  });

  it("scans a small public repository without a token, within the anonymous allowance", async () => {
    const r = await run({}, { token: null });
    expect(json(r.snapshot)).toBe(expected);
    for (const q of r.gh.requests) expect(q.auth).toBeNull();
    expect(r.gh.requests.length).toBeLessThanOrEqual(40);
  });

  it("asks for a token, before fetching any file, when the anonymous allowance won't do", async () => {
    const r = await run({}, { token: null, limits: { anonymousRequests: 8 } });
    expect(r.error?.kind).toBe("token-needed");
    expect(r.gh.count("blob")).toBe(0);
  });

  it("stops before fetching files when GitHub's remaining allowance doesn't cover the plan, or the comparison's reserve", async () => {
    const low = await run({ remaining: 6 });
    expect(low.error?.kind).toBe("rate-limit");
    expect(low.error?.resetAt).toBe(new Date(1_900_000_000 * 1000).toISOString());
    expect(low.gh.count("blob")).toBe(0);
    const reserved = await run({ remaining: 30 }, { reserveRequests: 25 });
    expect(reserved.error?.kind).toBe("rate-limit");
    expect(reserved.gh.count("blob")).toBe(0);
    expect((await run({ remaining: 30 })).error).toBeUndefined();
  });

});

describe("the pool, the pace and comparisons (docs/architecture.md §24.7, D-24)", () => {
  /** A repository of `n` small files under src/. */
  const manyFiles = (n: number) => makeRepo(Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, `export const f${i} = ${i};\n`])));

  it("keeps 8 requests in flight, never 9, and starts the next as soon as one ends, not when the slowest of a batch does", async () => {
    const many = manyFiles(40);
    try {
      const head = many.commit("many");
      const gh = new FakeGitHub(many.dir, { name: "repo" });
      let inFlight = 0;
      let most = 0;
      let slowDone = false;
      let startedWhileSlow = 0;
      let blobs = 0;
      const fetch = async (u: string, i: RequestInit) => {
        const blob = u.includes("/git/blobs/");
        const first = blob && blobs++ === 0;
        inFlight++;
        most = Math.max(most, inFlight);
        if (blob && !first && !slowDone) startedWhileSlow++;
        await new Promise((res) => setTimeout(res, first ? 150 : 2)); // the first file is slow
        if (first) slowDone = true;
        try {
          return await gh.fetch(u, i);
        } finally {
          inFlight--;
        }
      };
      await scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, clock: testClock() });
      expect(most).toBe(8);
      // In batches of 8, only the 7 others of the first batch could start while its slowest was out.
      expect(startedWhileSlow).toBeGreaterThan(20);
    } finally {
      many.cleanup();
    }
  });

  it("starts at most 12 requests in any one second", async () => {
    const many = manyFiles(30);
    try {
      const head = many.commit("many");
      const gh = new FakeGitHub(many.dir, { name: "repo" });
      const starts: number[] = [];
      const fetch = (u: string, i: RequestInit) => {
        starts.push(performance.now());
        return gh.fetch(u, i);
      };
      await scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch });
      expect(starts.length).toBeGreaterThan(30);
      for (let i = 0; i + 12 < starts.length; i++) expect(starts[i + 12]! - starts[i]!).toBeGreaterThanOrEqual(990);
    } finally {
      many.cleanup();
    }
  }, 20_000);

  it("stops the pool at the first failure: no queued file starts, and the requests still out are aborted", async () => {
    // Far more files than lanes: 7 requests held open, the 8th fails; the 32 still queued must never start, even once
    // the held ones are let go.
    const many = manyFiles(40);
    try {
      const head = many.commit("many");
      const gh = new FakeGitHub(many.dir, { name: "repo" });
      let blobs = 0;
      const held: { signal: AbortSignal; release: () => void }[] = [];
      const fetch = (u: string, i: RequestInit): Promise<Response> => {
        if (!u.includes("/git/blobs/")) return gh.fetch(u, i);
        const n = ++blobs;
        if (n === LIMITS.concurrency) return gh.fetch(u, i).then(() => answer(gh, 401, "Bad credentials", gh.rateHeaders()));
        if (n > LIMITS.concurrency) return gh.fetch(u, i);
        return new Promise((res, rej) => {
          const signal = i.signal!;
          held.push({ signal, release: () => void gh.fetch(u, i).then(res, rej) });
          signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")), { once: true });
        });
      };
      const err = await scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, clock: testClock() }).catch((e: GitHubError) => e);
      expect((err as GitHubError).kind).toBe("permission");
      expect(held).toHaveLength(LIMITS.concurrency - 1);
      for (const h of held) expect(h.signal.aborted, "a request still out wasn't aborted").toBe(true);
      for (const h of held) h.release();
      await new Promise((res) => setTimeout(res, 50));
      expect(blobs).toBe(LIMITS.concurrency);
    } finally {
      many.cleanup();
    }
  });

  it("has a 10-minute time limit, 4,500 requests a scan, and the visitor's choice of 5, 10, 20 or 30 minutes", async () => {
    expect(LIMITS).toMatchObject({ timeMs: 600_000, requests: 4_500, concurrency: 8, perSecond: 12 });
    expect(TIME_CHOICES_MS).toEqual([300_000, 600_000, 1_200_000, 1_800_000]);
    expect(timeLimitMs(1_200_000)).toBe(1_200_000);
    for (const bad of [1, -5, "600000", null, undefined, 3_600_000]) expect(timeLimitMs(bad)).toBe(600_000);
    // The time limit counts from the scan's own start, at the chosen length.
    let t = 0;
    const clock: Clock = { now: () => (t += 1000), sleep: async () => undefined };
    const r = await run({}, { clock, limits: { timeMs: TIME_CHOICES_MS[0]! } });
    expect(r.error).toBeUndefined();
  });
});

describe("a comparison job", () => {
  let two: Repo;
  let a: string;
  let b: string;
  beforeAll(() => {
    two = makeRepo(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/f${String(i).padStart(2, "0")}.ts`, `export const f${i} = ${i};\n`])));
    a = two.commit("a");
    two.write({ "src/f00.ts": "export const f0 = 100;\n", "docs/new.md": "# new\n" });
    b = two.commit("b");
  });
  afterAll(() => two.cleanup());
  const job = (gh: FakeGitHub, o: Partial<Parameters<typeof scanGitHubJob>[0]> = {}) =>
    scanGitHubJob({ owner: "owner", repo: "repo", refs: [a, b], token: TOKEN, fetch: gh.fetch, clock: testClock(), now: () => NOW, ...o });

  it("reads both trees before any file, and fetches a file the two commits share once", async () => {
    const gh = new FakeGitHub(two.dir, { name: "repo" });
    const [ra, rb] = await job(gh);
    const kinds = gh.requests.map((q) => (isTree(q) ? "tree" : isBlob(q) ? "blob" : "other"));
    expect(kinds.lastIndexOf("tree")).toBeLessThan(kinds.indexOf("blob"));
    const oids = new Set(gh.requests.filter(isBlob).map((q) => q.path));
    expect(gh.count("blob")).toBe(oids.size); // each blob once
    expect(gh.count("blob")).toBe(12 + 2); // the first commit's 12, then only the changed and the new file
    // Each side is still the command line's snapshot.
    for (const [r, sha] of [[ra!, a], [rb!, b]] as const) {
      const cli = scan({ dir: two.dir, commit: sha, now: NOW });
      expect(json(r.snapshot)).toBe(json({ ...cli, source: { ...cli.source, repoName: "repo" } }));
    }
  });

  it("checks the hour's allowance against both commits' plans together, before any file, and says it is the comparison", async () => {
    const probe = new FakeGitHub(two.dir, { name: "repo" });
    await job(probe);
    // Enough for the first commit alone, not for both.
    const gh = new FakeGitHub(two.dir, { name: "repo", remaining: probe.requests.length - 4 });
    const err = await job(gh).catch((e: GitHubError) => e);
    expect((err as GitHubError).kind).toBe("rate-limit");
    expect((err as GitHubError).message).toMatch(/this comparison needs for both commits/);
    expect(gh.count("blob")).toBe(0);
  });

  it("leaves out the same folders on both sides, a folder only one side has included", async () => {
    const gh = new FakeGitHub(two.dir, { name: "repo" });
    const [ra, rb] = await job(gh, { leftOut: ["docs/"] });
    expect(ra!.snapshot.limitations.find((l) => l.kind === "excluded")).toBeUndefined(); // no docs/ in the first commit
    expect(rb!.snapshot.limitations.find((l) => l.kind === "excluded")).toEqual({ kind: "excluded", count: 1, examples: ["docs/"] });
    expect(rb!.snapshot.inventory.some((f) => f.path.startsWith("docs/"))).toBe(false);
    expect([ra!.meta.leftOut, rb!.meta.leftOut]).toEqual([["docs/"], ["docs/"]]);
  });

  it("gives each side its own time limit, counted only while that side runs", async () => {
    let t = 0;
    const clock: Clock = { now: () => (t += 200), sleep: async (ms) => void (t += ms) };
    const gh = new FakeGitHub(two.dir, { name: "repo" });
    // About 30 clock readings a side: 6 s each, 12 s together; a 10-second limit fits each side, not both together.
    const r = await job(gh, { clock, limits: { timeMs: 10_000 } }).catch((e: GitHubError) => e);
    expect(Array.isArray(r), String((r as GitHubError).message)).toBe(true);
  });
});

describe("git's objects are the truth", () => {
  const renamed = (q: FakeRequest, body: any) => {
    if (isTree(q)) body.tree = body.tree.map((e: any) => (e.path === "src/b.ts" ? { ...e, path: "src/x.ts" } : e));
    return body;
  };
  it.each([
    ["a name changed into another valid, unique name, its blob id still right", renamed],
    ["a replacement character", (q: FakeRequest, b: any) => (isTree(q) && b.tree.forEach((e: any) => e.path === "src/b.ts" && (e.path = "src/b\uFFFD.ts")), b)],
    ["a name with a combining mark added", (q: FakeRequest, b: any) => (isTree(q) && b.tree.forEach((e: any) => e.path === "src/b.ts" && (e.path = "src/b\u0301.ts")), b)],
    ["a duplicated entry", (q: FakeRequest, b: any) => (isTree(q) && b.tree.push({ ...b.tree.find((e: any) => e.path === "src/a.ts") }), b)],
    ["an entry left out", (q: FakeRequest, b: any) => (isTree(q) && (b.tree = b.tree.filter((e: any) => e.path !== "docs/readme.md")), b)],
    ["a mode changed", (q: FakeRequest, b: any) => (isTree(q) && b.tree.forEach((e: any) => e.path === "src/b.ts" && (e.mode = "100755")), b)],
    ["an entry's id changed", (q: FakeRequest, b: any) => (isTree(q) && b.tree.forEach((e: any) => e.path === "src/b.ts" && (e.sha = "0".repeat(40))), b)],
  ])("stops the scan when the tree has %s", async (_what, tamper) => {
    const r = await run({ tamper });
    expect(r.error?.kind).toBe("names");
    expect(r.gh.count("blob")).toBe(0);
  });

  it("rejects a file whose bytes or size don't match its git id", async () => {
    const changed = await run({ tamper: (q, b) => (isBlob(q) && (b.content = Buffer.from("export const b = 9;\n").toString("base64")), b) });
    expect(changed.error?.kind).toBe("integrity");
    const shorter = await run({ tamper: (q, b) => (isBlob(q) && (b.content = Buffer.from("x").toString("base64")), b) });
    expect(shorter.error?.kind).toBe("integrity");
    const shape = await run({ tamper: (q, b) => (isBlob(q) && (b.encoding = "utf-8"), b) });
    expect(shape.error?.kind).toBe("unexpected");
  });

  it("declines a truncated listing it can't walk: a folder GitHub won't list in full", async () => {
    const r = await run({ truncateOver: 2, truncateFlatOver: 2 });
    expect(r.error?.kind).toBe("truncated");
  });

  it("walks a truncated listing one subtree at a time, within the subtree budget", async () => {
    const ok = await run({ truncateOver: 3 });
    expect(json(ok.snapshot)).toBe(expected);
    expect(ok.gh.count("tree")).toBeGreaterThan(2);
    const over = await run({ truncateOver: 1 }, { limits: { subtreeRequests: 1 } });
    expect(over.error).toMatchObject({ kind: "limit", limit: "subtree-requests" });
  });
});

describe("limits (AR-5)", () => {
  it.each([
    ["tree-entries", { treeEntries: 4 }],
    ["tree-depth", { treeDepth: 2 }],
    ["network-bytes", { networkBytes: 1000 }],
    ["answer-size", { metadataBytes: 200 }],
    ["content-bytes", { contentBytes: 40 }],
    ["requests", { requests: 5 }],
  ])("stops at the %s limit and says so", async (name, limits) => {
    const r = await run({}, { limits });
    expect(r.error).toMatchObject({ kind: "limit", limit: name });
  });

  it("stops at the per-file cap on what arrives, not on the size GitHub declared", async () => {
    const tamper = (q: FakeRequest, b: any) => (isTree(q) && b.tree.forEach((e: any) => e.path === "src/a.ts" && (e.size = 3)), b);
    const r = await run({ tamper }, { config: { maxFileBytes: 30 } });
    expect(r.error).toMatchObject({ kind: "limit", limit: "file-bytes" });
    const huge = await run({ tamper: (q, b) => (isBlob(q) && (b.content = "A".repeat(10_000)), b) }, { config: { maxFileBytes: 100 } });
    expect(huge.error).toMatchObject({ kind: "limit", limit: "answer-size" });
  });

  it("stops at the time limit", async () => {
    let t = 0;
    const clock: Clock = { now: () => (t += 1000), sleep: async () => undefined };
    const r = await run({}, { clock, limits: { timeMs: 5000 } });
    expect(r.error).toMatchObject({ kind: "limit", limit: "time" });
  });

  it("stops when the visitor presses Stop, during the files", async () => {
    const stop = new AbortController();
    const r = await run({ intercept: (q) => (isBlob(q) ? (stop.abort(), undefined) : undefined) }, { signal: stop.signal });
    expect(r.error?.kind).toBe("stopped");
  });
});

describe("failures (AR-8)", () => {
  // One file's requests (several are in flight at once).
  const firstBlob = (r: FakeRequest) => isBlob(r) && r.path.endsWith(repo.git("rev-parse", `${sha}:src/b.ts`));
  const repoInfo = (r: FakeRequest) => r.path === "/repos/owner/repo";

  it.each([
    ["401", 401, "Bad credentials", {}, "permission"],
    ["403 for a token without access, while allowance is left", 403, "Resource not accessible by personal access token", {}, "permission"],
    ["404 for a token without access", 404, "Resource not accessible by integration", {}, "permission"],
    ["404", 404, "Not Found", {}, "not-found"],
    ["403 with the allowance used up", 403, "API rate limit exceeded for user ID 1.", { "x-ratelimit-remaining": "0" }, "rate-limit"],
  ])("classifies %s", async (_what, status, message, headers, kind) => {
    const f = failing(repoInfo, 99, (gh) => answer(gh, status, message, { ...gh.rateHeaders(), ...headers }));
    const r = await runWith(f, {});
    expect(r.error?.kind).toBe(kind);
    expect(r.gh.requests).toHaveLength(1); // no retry
  });

  it("reports the reset time when the hour's allowance is used up", async () => {
    const r = await run({ remaining: 0 });
    expect(r.error).toMatchObject({ kind: "rate-limit", resetAt: new Date(1_900_000_000 * 1000).toISOString() });
  });

  it.each([
    ["403 with Retry-After", 403, "You have exceeded a secondary rate limit.", { "retry-after": "7" }, 7000],
    ["403 saying so, without Retry-After", 403, "You have exceeded a secondary rate limit.", {}, 60_000],
    ["429", 429, "Too many requests", {}, 60_000],
  ])("waits out secondary throttling (%s), then carries on", async (_w, status, message, headers, wait) => {
    const f = failing(firstBlob, 1, (gh) => answer(gh, status, message, { ...gh.rateHeaders(), ...headers }));
    const r = await runWith(f, {});
    expect(json(r.snapshot)).toBe(expected);
    expect(r.clock.sleeps).toEqual([wait]);
  });

  it("gives up on secondary throttling after two retries, or when the wait won't fit the time limit", async () => {
    const f = failing(firstBlob, 3, (gh) => answer(gh, 429, "slow down", gh.rateHeaders()));
    const r = await runWith(f, {});
    expect(r.error?.kind).toBe("secondary-limit");
    expect(r.clock.sleeps).toEqual([60_000, 60_000]);
    const g = failing(firstBlob, 1, (gh) => answer(gh, 429, "slow down", { ...gh.rateHeaders(), "retry-after": "600" }));
    const short = await runWith(g, { limits: { timeMs: 120_000 } });
    expect(short.error?.kind).toBe("secondary-limit");
    expect(short.clock.sleeps).toEqual([]);
  });

  it("retries a network failure twice, then stops", async () => {
    const twice = failing(firstBlob, 2, () => {
      throw new TypeError("Failed to fetch");
    });
    const ok = await runWith(twice, {});
    expect(json(ok.snapshot)).toBe(expected);
    expect(ok.clock.sleeps).toEqual([1000, 2000]);
    const thrice = failing(firstBlob, 3, () => {
      throw new TypeError("Failed to fetch");
    });
    expect((await runWith(thrice, {})).error?.kind).toBe("network");
  });

  it("retries an ambiguous answer once, then fails plainly", async () => {
    const once = failing(firstBlob, 1, (gh) => answer(gh, 502, "Server Error", gh.rateHeaders()));
    expect(json((await runWith(once, {})).snapshot)).toBe(expected);
    const twice = failing(firstBlob, 2, (gh) => answer(gh, 500, "Server Error", gh.rateHeaders()));
    const r = await runWith(twice, {});
    expect(r.error?.kind).toBe("github-error");
    expect(r.error?.message).not.toContain("Server Error"); // GitHub's text is never shown
  });

  it("refuses a redirect without following it", async () => {
    const moved = failing(repoInfo, 1, (gh) => new Response(null, { status: 301, headers: { location: "https://api.github.com/repositories/1", ...gh.rateHeaders() } }));
    const r = await runWith(moved, {});
    expect(r.error?.kind).toBe("redirect");
    expect(r.gh.requests).toHaveLength(1);
    // What a browser gives for redirect: "manual": an opaque answer.
    const opaque = failing(repoInfo, 1, () => ({ type: "opaqueredirect", status: 0, ok: false, headers: new Headers(), body: null }) as unknown as Response);
    expect((await runWith(opaque, {})).error?.kind).toBe("redirect");
  });

  it("refuses an owner, repository or branch that isn't one", async () => {
    for (const o of [{ owner: "../x" }, { repo: "a/b" }, { repo: ".." }, { ref: "-x" }, { ref: "a..b" }, { scope: "../up" }]) {
      const r = await run({}, o);
      expect(r.error?.kind, JSON.stringify(o)).toBe("input");
      expect(r.gh.requests).toHaveLength(0);
    }
    expect((await run({}, { scope: "nowhere" })).error?.kind).toBe("scope");
  });
});

describe("GitHub's rate headers", () => {
  it("keeps the lowest remaining count seen within one window, whatever order answers arrive in", async () => {
    const seq = [["10", "100"], ["50", "100"], ["40", "200"]];
    let i = 0;
    const fetch = async () => {
      const [remaining, reset] = seq[i++]!;
      return new Response("{}", { status: 200, headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": remaining!, "x-ratelimit-reset": reset! } });
    };
    const client = new Client({ fetch, token: null, limits: LIMITS, clock: testClock() });
    await client.json("/a", 100);
    await client.json("/b", 100);
    expect(client.rate.remaining).toBe(10);
    await client.json("/c", 100); // a new window
    expect(client.rate).toEqual({ limit: 60, remaining: 40, resetAt: 200 });
  });
});

describe("the token", () => {
  it("never appears in an error, a snapshot, the metadata or the progress", async () => {
    const outcomes = [
      await run(),
      await run({ remaining: 0 }),
      await run({ truncateOver: 1, truncateFlatOver: 1 }),
      await run({ tamper: (q, b) => (isBlob(q) && (b.content = "eA=="), b) }),
      await run({ intercept: (q, n) => (n === 1 ? new Response(JSON.stringify({ message: `Bad credentials ${q.auth}` }), { status: 401 }) : undefined) }),
      await run({ intercept: (q) => (isBlob(q) ? new Response(JSON.stringify({ message: `oops ${q.auth}` }), { status: 500 }) : undefined) }),
      await run({}, { limits: { networkBytes: 100 } }),
    ];
    for (const o of outcomes) {
      const e = o.error;
      for (const text of [e?.message, e?.stack, String(e), JSON.stringify(e), JSON.stringify(o.snapshot), JSON.stringify(o.meta), JSON.stringify(o.progress)])
        expect(text ?? "").not.toContain(TOKEN.slice(4));
    }
    expect(outcomes.filter((o) => o.error).map((o) => o.error!.kind)).toEqual(["rate-limit", "truncated", "integrity", "permission", "github-error", "limit"]);
  });

  it("has a fixed list of error kinds, which is all the usage log may get", () => {
    expect(ERROR_KINDS).toContain("rate-limit");
    expect(new Set(ERROR_KINDS).size).toBe(ERROR_KINDS.length);
  });
});

describe("the GitHub source is platform-free", () => {
  it("imports no node:* module and no package, only the core and itself", () => {
    const dir = join(import.meta.dirname, "..", "src", "web", "app");
    const files = [join(dir, "github.ts"), ...readdirSync(join(dir, "github")).map((f) => join(dir, "github", f))];
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const m of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) expect(m[1]!.startsWith("."), `${f} imports ${m[1]}`).toBe(true);
      // fetch and setTimeout are the platform's in Node and in a browser's worker alike; nothing of the DOM or of Node.
      expect(code, f).not.toMatch(/(?<![\w$.])(process|Buffer|require|document|window|localStorage|indexedDB)(?![\w$])/);
    }
  });
});
