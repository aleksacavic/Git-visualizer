// A comparison's shared accounting, the request cap on every attempt, and the time limit on a request in flight
// (docs/architecture.md §5 "As built for D-24", Codex review 6: BR-1, BR-2, BR-3, BR-4, BR-8), against the fake GitHub.
// Offline: every request is answered by the fake or by the test itself.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GitHubError, scanGitHub, scanGitHubJob, type Clock, type GitHubScanOptions } from "../src/web/app/github.ts";
import { estimate, folderTotals, readListing } from "../src/web/app/folders.ts";
import { FakeGitHub, type FakeRequest } from "./helpers/fake-github.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const TOKEN = "ghp_SECRET0123456789abcdefTOKEN";
const NOW = new Date("2026-12-16T12:00:00.000Z");
const isBlob = (r: FakeRequest) => r.path.includes("/git/blobs/");

/** A clock that moves only when the scan waits, so tests needn't wait (and has no alarm: no request is cut short). */
function testClock(): Clock {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
}
const files = (prefix: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/${prefix}${String(i).padStart(2, "0")}.ts`, `export const ${prefix}${i} = "${prefix}${i}";\n`]));
const outcome = <T,>(p: Promise<T>) => p.then((v) => ({ value: v, error: undefined }), (e: unknown) => {
  if (!(e instanceof GitHubError)) throw e;
  return { value: undefined, error: e };
});

describe("a comparison shares GitHub's allowance and the pace (BR-1, BR-2)", () => {
  let two: Repo;
  let a: string;
  let b: string;
  beforeAll(() => {
    two = makeRepo(files("f", 12));
    a = two.commit("a");
    two.write({ "src/f00.ts": "export const f0 = 100;\n", "docs/new.md": "# new\n" });
    b = two.commit("b");
  });
  afterAll(() => two.cleanup());
  const job = (gh: FakeGitHub, clock: Clock = testClock()) =>
    outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [a, b], token: TOKEN, fetch: gh.fetch, clock, now: () => NOW }));

  // Opening each commit takes 3 requests (the repository, the first history page, the tree). The first commit fetches
  // its 12 files, the second only its 2 changed ones: with room for retries 15 and 5, so 20 in all.
  it("checks both plans against what GitHub said after both commits were opened: one request short is refused before any file", async () => {
    const enough = new FakeGitHub(two.dir, { name: "repo", remaining: 6 + 20 });
    const ok = await job(enough);
    expect(ok.error).toBeUndefined();
    // Opening the second commit takes the allowance from 22 to 19, under the 20 needed: the first commit's own answer
    // (22) is out of date by then.
    const short = new FakeGitHub(two.dir, { name: "repo", remaining: 6 + 20 - 1 });
    const r = await job(short);
    expect(r.error?.kind).toBe("rate-limit");
    expect(r.error?.message).toMatch(/\(19 requests\) doesn't cover the 20 this comparison needs/);
    expect(short.count("blob")).toBe(0);
  });

  it("starts at most 12 requests in any one second across both commits: both openings and both commits' files", async () => {
    // The real clock, as the scan's own pace test has it: a test clock moves for every lane that waits.
    const gh = new FakeGitHub(two.dir, { name: "repo" });
    const starts: number[] = [];
    const fetch = (u: string, i: RequestInit) => {
      starts.push(performance.now());
      return gh.fetch(u, i);
    };
    const r = await outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [a, b], token: TOKEN, fetch, now: () => NOW }));
    expect(r.error).toBeUndefined();
    expect(starts.length).toBe(6 + 14);
    for (let i = 0; i + 12 < starts.length; i++) expect(starts[i + 12]! - starts[i]!, `requests ${i} to ${i + 12}`).toBeGreaterThanOrEqual(990);
  }, 20_000);

  it("walks both commits' histories for their identity before the first file", async () => {
    // The second commit is 101 commits after the first: its first-parent walk needs a second page of history.
    const long = makeRepo(files("g", 3));
    try {
      const first = long.commit("first");
      for (let i = 0; i < 100; i++) long.git("commit", "-q", "--allow-empty", "-m", `c${i}`);
      const head = long.git("rev-parse", "HEAD");
      const gh = new FakeGitHub(long.dir, { name: "repo" });
      const r = await outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [first, head], token: TOKEN, fetch: gh.fetch, clock: testClock(), now: () => NOW }));
      expect(r.error).toBeUndefined();
      expect(r.value![1]!.snapshot.source.repoId).toBe(r.value![0]!.snapshot.source.repoId);
      const kinds = gh.requests.map((q) => (isBlob(q) ? "blob" : q.path.endsWith("/commits") ? "commits" : "other"));
      expect(kinds.filter((k) => k === "commits").length).toBe(3);
      expect(kinds.lastIndexOf("commits")).toBeLessThan(kinds.indexOf("blob"));
    } finally {
      long.cleanup();
    }
  });
});

describe("the estimate is the worker's own count (BR-8)", () => {
  let two: Repo;
  let a: string;
  let b: string;
  beforeAll(() => {
    // Ten files each, none shared: one retry margin over the union (23) is fewer than one for each commit (13 + 13).
    two = makeRepo(files("a", 10));
    a = two.commit("a");
    b = two.replaceAndCommit(files("b", 10), "b");
  });
  afterAll(() => two.cleanup());

  it("a comparison the page says fits is never refused by the worker for GitHub's allowance, and one less is", async () => {
    const probe = new FakeGitHub(two.dir, { name: "repo" });
    const listings = await Promise.all([a, b].map((commit) => readListing({ owner: "owner", repo: "repo", commit, token: TOKEN, fetch: probe.fetch })));
    const e = estimate(listings, [])!;
    expect(e.files).toBe(20);
    expect(e.requests).toBe(13 + 13 + 6);
    const run = (remaining: number) => {
      const gh = new FakeGitHub(two.dir, { name: "repo", remaining });
      return outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [a, b], token: TOKEN, fetch: gh.fetch, clock: testClock(), now: () => NOW })).then((r) => ({ ...r, gh }));
    };
    expect((await run(e.requests)).error).toBeUndefined();
    const short = await run(e.requests - 1);
    expect(short.error?.kind).toBe("rate-limit");
    expect(short.gh.count("blob")).toBe(0);
  });
});

describe("the request cap holds on every attempt, retries included (BR-3)", () => {
  let eight: Repo;
  let head: string;
  beforeAll(() => {
    eight = makeRepo(files("h", 8));
    head = eight.commit("eight");
  });
  afterAll(() => eight.cleanup());

  // Opening: 3 requests. The 8 files with room for retries: 8 + 1 + 2 = 11. So 14 requests in all fit, and the first
  // attempt at each of the 8 files fails with a 500, so all 8 retry together with only 3 requests left.
  const failFirstEight = (gh: () => FakeGitHub, spend = false) => {
    let n = 0;
    return (q: FakeRequest) => {
      if (!isBlob(q) || n++ >= 8) return undefined;
      if (spend) gh().remaining--;
      return gh().json(500, { message: "Server Error" });
    };
  };
  const scan = async (o: Partial<GitHubScanOptions>, remaining?: number) => {
    let gh!: FakeGitHub;
    gh = new FakeGitHub(eight.dir, { name: "repo", intercept: failFirstEight(() => gh, remaining !== undefined), ...(remaining !== undefined ? { remaining } : {}) });
    const r = await outcome(scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch: gh.fetch, clock: testClock(), now: () => NOW, ...o }));
    return { ...r, gh };
  };

  it("with a token: 8 lanes retrying together never pass the scan's cap", async () => {
    const r = await scan({ limits: { requests: 14 } });
    expect(r.error?.kind).toBe("limit");
    expect(r.error?.limit).toBe("requests");
    expect(r.gh.requests.length).toBe(14);
  });

  it("without a token: never past the anonymous cap", async () => {
    const r = await scan({ token: null, limits: { anonymousRequests: 14 } });
    expect(r.error?.kind).toBe("token-needed");
    expect(r.gh.requests.length).toBe(14);
  });

  it("never asks past what GitHub said is left of the hour, the answers still out counted", async () => {
    const r = await scan({}, 14);
    expect(r.error?.kind).toBe("rate-limit");
    expect(r.gh.requests.length).toBe(14);
    expect(r.gh.remaining).toBe(0);
  });
});

describe("the time limit interrupts a request in flight (BR-4)", () => {
  let small: Repo;
  let head: string;
  beforeAll(() => {
    small = makeRepo(files("s", 2));
    head = small.commit("small");
  });
  afterAll(() => small.cleanup());

  /** A request that never answers, until its signal is aborted (as a browser's fetch does). */
  const never = (signals: AbortSignal[]) => (_u: string, i: RequestInit) => new Promise<Response>((_res, rej) => {
    const s = i.signal!;
    signals.push(s);
    s.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")), { once: true });
  });
  /** Settles the scan, or says it is still hanging after `ms`. */
  const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<"hung">((res) => setTimeout(() => res("hung"), ms))]);
  const opts = (fetch: GitHubScanOptions["fetch"], o: Partial<GitHubScanOptions> = {}): GitHubScanOptions =>
    ({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, now: () => NOW, limits: { timeMs: 300 }, ...o });

  it("a request that never answers ends at the time limit, as the time limit, its request aborted", async () => {
    const signals: AbortSignal[] = [];
    const r = await within(outcome(scanGitHub(opts(never(signals)))), 3000);
    expect(r).not.toBe("hung");
    expect((r as { error: GitHubError }).error?.kind).toBe("limit");
    expect((r as { error: GitHubError }).error?.limit).toBe("time");
    expect(signals.length).toBe(1);
    expect(signals[0]!.aborted).toBe(true);
  });

  it("an answer whose body stops arriving ends at the time limit", async () => {
    const gh = new FakeGitHub(small.dir, { name: "repo" });
    const fetch = async (u: string, i: RequestInit) => {
      if (!u.includes("/git/trees/")) return gh.fetch(u, i);
      const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('{"sha":')) }); // and nothing more
      return new Response(body, { status: 200, headers: gh.rateHeaders() });
    };
    const r = await within(outcome(scanGitHub(opts(fetch))), 3000);
    expect(r).not.toBe("hung");
    expect((r as { error: GitHubError }).error?.limit).toBe("time");
  });

  it("Stop during a request that never answers is Stop, not the time limit", async () => {
    const signals: AbortSignal[] = [];
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    const r = await within(outcome(scanGitHub(opts(never(signals), { signal: stop.signal, limits: { timeMs: 60_000 } }))), 3000);
    expect(r).not.toBe("hung");
    expect((r as { error: GitHubError }).error?.kind).toBe("stopped");
  });

  it("in a comparison, the second commit's stalled file ends at its own limit", async () => {
    const two = makeRepo(files("t", 2));
    try {
      const c1 = two.commit("one");
      two.write({ "src/new.ts": "export const n = 1;\n" });
      const c2 = two.commit("two");
      const gh = new FakeGitHub(two.dir, { name: "repo" });
      let blobs = 0;
      const signals: AbortSignal[] = [];
      const fetch = (u: string, i: RequestInit) => (u.includes("/git/blobs/") && ++blobs === 3 ? never(signals)(u, i) : gh.fetch(u, i));
      const r = await within(outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [c1, c2], token: TOKEN, fetch, now: () => NOW, limits: { timeMs: 300 } })), 3000);
      expect(r).not.toBe("hung");
      expect((r as { error: GitHubError }).error?.limit).toBe("time");
      expect(signals[0]?.aborted).toBe(true);
    } finally {
      two.cleanup();
    }
  });
});

describe("an answer that never arrives keeps its request counted against the hour (Codex review 6 round 2, BR-3)", () => {
  let eight: Repo;
  let head: string;
  beforeAll(() => {
    eight = makeRepo(files("l", 8));
    head = eight.commit("eight");
  });
  afterAll(() => eight.cleanup());

  // Opening: 3 requests. The 8 files with room for retries: 11. GitHub has exactly 14, so 11 after the opening. The
  // first attempt at every file reaches GitHub and is counted, and then its answer is lost: only 3 are really left.
  const run = async (lose: (gh: FakeGitHub) => Promise<Response>) => {
    const gh = new FakeGitHub(eight.dir, { name: "repo", remaining: 14 });
    let blobs = 0;
    let overdrawn = 0;
    const fetch = async (u: string, i: RequestInit) => {
      if (!u.includes("/git/blobs/")) return gh.fetch(u, i);
      if (++blobs <= 8) {
        gh.remaining--;
        return lose(gh);
      }
      const res = await gh.fetch(u, i);
      if (res.status === 403) overdrawn++; // asked when GitHub had nothing left
      return res;
    };
    const r = await outcome(scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, clock: testClock(), now: () => NOW }));
    return { ...r, overdrawn, blobs };
  };

  it("a request GitHub counted whose connection broke before any answer is never asked again against the same allowance", async () => {
    const r = await run(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(r.error?.kind).toBe("rate-limit");
    expect(r.overdrawn).toBe(0);
    expect(r.blobs).toBe(8 + 3); // the 3 retries GitHub really had room for
  });

  it("nor one whose answer came without GitHub's rate headers", async () => {
    const r = await run(async () => new Response(JSON.stringify({ message: "Server Error" }), { status: 500, headers: { "content-type": "application/json" } }));
    expect(r.error?.kind).toBe("rate-limit");
    expect(r.overdrawn).toBe(0);
    expect(r.blobs).toBe(8 + 3);
  });
});

describe("answers arriving out of order don't fail a scan that fits (Codex review 6 round 2, BR-12)", () => {
  let ten: Repo;
  let head: string;
  beforeAll(() => {
    ten = makeRepo(files("o", 10));
    head = ten.commit("ten");
  });
  afterAll(() => ten.cleanup());

  it("holds the first seven answers and delivers the eighth, with the lowest count, first: the scan waits, finishes, and never overdraws", async () => {
    // Opening: 3. Ten files with room for retries: 13. So 16 in all: exactly enough.
    const gh = new FakeGitHub(ten.dir, { name: "repo", remaining: 3 + 13 });
    let blobs = 0;
    let overdrawn = 0;
    let answered = 0;
    const answeredAtStart: number[] = [];
    const held: (() => void)[] = [];
    const fetch = async (u: string, i: RequestInit) => {
      if (!u.includes("/git/blobs/")) {
        // The opening's answers carry no count (round 6, BR-52: with one, the tree's count alone proves room for the
        // ninth, all eight files charged, and nothing need wait), so only the files' counts can let the ninth start.
        const res = await gh.fetch(u, i);
        const headers = new Headers(res.headers);
        headers.delete("x-ratelimit-remaining");
        return new Response(await res.arrayBuffer(), { status: res.status, headers });
      }
      const k = ++blobs;
      answeredAtStart.push(answered);
      const res = await gh.fetch(u, i); // GitHub counts it on arrival
      if (res.status === 403) overdrawn++;
      if (k <= 7) {
        await new Promise<void>((resolve, reject) => {
          held.push(resolve);
          i.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
        });
      }
      if (k === 8) setTimeout(() => held.splice(0).forEach((f) => f()), 50); // the eighth first (5 left), then the seven
      answered++;
      return res;
    };
    const r = await outcome(scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, clock: testClock(), now: () => NOW }));
    expect(r.error).toBeUndefined();
    expect(blobs).toBe(10);
    expect(overdrawn).toBe(0);
    expect(gh.remaining).toBe(3);
    // It waited (Codex BR-33): the eighth answer left 5, but all seven still out may have come after it, so it proves
    // nothing for a ninth. The ninth started only once one of the seven was in: its count (12 or less), with at most
    // the other seven after it, proves 5 (round 6, BR-52: each count charged for every request that may follow it).
    expect(answeredAtStart.slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(answeredAtStart[8]).toBeGreaterThanOrEqual(2);
  });

  it("still fails, by its own admission, when the answers already show the allowance can't cover the next request: once the answers out are in (round 8, BR-64)", async () => {
    // Something else spent the hour meanwhile: the first file's answer says none is left. GitHub refuses nothing here,
    // and every other answer is held, so the scan can fail only by its own admission (Codex BR-33: a fake that answered
    // 403 let a refusal from GitHub pass for it). Until round 7 it failed at once. Since round 8 (BR-64) it waits for
    // the answers still out, any of which may open a fresh hour, and sends nothing more meanwhile; once they are in
    // (the same hour, none left), it fails.
    const gh = new FakeGitHub(ten.dir, { name: "repo", remaining: 3 + 13 });
    let blobs = 0;
    const held: (() => void)[] = [];
    const none = async (res: Response) => {
      const headers = new Headers(res.headers);
      headers.set("x-ratelimit-remaining", "0");
      return new Response(await res.arrayBuffer(), { status: res.status, headers });
    };
    const fetch = async (u: string, i: RequestInit) => {
      const res = await gh.fetch(u, i);
      if (!u.includes("/git/blobs/")) return res;
      if (++blobs === 1) return none(res);
      await new Promise<void>((r) => held.push(r));
      return none(res);
    };
    const scan = outcome(scanGitHub({ owner: "owner", repo: "repo", ref: head, token: TOKEN, fetch, clock: testClock(), now: () => NOW }));
    const early = await Promise.race([scan, new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 300))]);
    expect(early).toBe("waited");
    const out = blobs;
    expect(out).toBeLessThanOrEqual(8); // only the requests already out when the count came in
    held.splice(0).forEach((r) => r());
    const r = await scan;
    expect(r.error?.kind).toBe("rate-limit");
    expect(r.error?.message).toMatch(/\(0 requests\) doesn't cover/);
    expect(blobs).toBe(out); // nothing more was sent
  });
});

describe("the worker names each folder's files to fetch, from its own read plan (Codex review 6 round 2, BR-14)", () => {
  it("gives the feed the same totals the folder screen computes from a full listing, and gives them on a cut one too", async () => {
    const repo = makeRepo({ "package.json": '{"name":"p"}\n', "docs/a.md": "# a\n", "src/a.ts": "export const a = 1;\n", "src/lib/b.ts": "export const b = 2;\n", "web/x.ts": "export const x = 1;\n" });
    try {
      const c1 = repo.commit("one");
      repo.write({ "src/c.ts": "export const c = 3;\n", "web/x.ts": "export const x = 2;\n" });
      const c2 = repo.commit("two");
      const full = new FakeGitHub(repo.dir, { name: "repo" });
      const listings = await Promise.all([c1, c2].map((commit) => readListing({ owner: "owner", repo: "repo", commit, token: TOKEN, fetch: full.fetch })));
      const want = folderTotals(listings, ["docs/"])!;
      expect(Object.fromEntries(want)).toEqual({ "": 1, "src/": 3, "web/": 2 });
      // The worker reads the whole tree itself, even when GitHub cuts the folder screen's listing short.
      const cut = new FakeGitHub(repo.dir, { name: "repo", truncateOver: 2 });
      const plans: Map<string, number>[] = [];
      const r = await outcome(scanGitHubJob({ owner: "owner", repo: "repo", refs: [c1, c2], token: TOKEN, leftOut: ["docs/"], fetch: cut.fetch, clock: testClock(), now: () => NOW, onPlan: (t) => plans.push(new Map(t)) }));
      expect(r.error).toBeUndefined();
      expect(plans).toHaveLength(1);
      expect(Object.fromEntries(plans[0]!)).toEqual(Object.fromEntries(want));
    } finally {
      repo.cleanup();
    }
  });
});
