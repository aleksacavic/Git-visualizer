// The folder screen and the live feed, in Node (docs/architecture.md §6, D-24): the page's own tree read (one request
// per commit; the top level only when GitHub cuts the listing), the folder list for one or two commits, the left-out
// list and its warnings, the estimate from the scan's own read plan, and the words for a scan that ran out of time (the
// live feed: test/scan-feed.test.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { estimate, folderList, leftOutOf, leftOutWarnings, readListing, tooManyLeftOut, type Listing } from "../src/web/app/folders.ts";
import { GitHubError } from "../src/web/app/github/errors.ts";
import { LIMITS } from "../src/web/app/github/limits.ts";
import type { TreeEntry } from "../src/web/app/github/tree.ts";
import { describeFailure } from "../src/web/app/messages.ts";
import { jobTimeMs } from "../src/web/app/scan-protocol.ts";
import { FakeGitHub } from "./helpers/fake-github.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const oid = (n: number) => n.toString(16).padStart(40, "0");
const blob = (path: string, n: number, size = 100): TreeEntry => ({ path, mode: "100644", type: "blob", oid: oid(n), size });
const listing = (entries: TreeEntry[], remaining: number | null = 5000): Listing =>
  ({ entries, topFolders: [...new Set(entries.filter((e) => e.path.includes("/")).map((e) => e.path.slice(0, e.path.indexOf("/") + 1)))].sort(), rate: { limit: null, remaining, resetAt: remaining === null ? null : 1_900_000_000 } });

const ONE = [
  blob("package.json", 1), blob("src/a.ts", 2), blob("src/b.ts", 3), blob("docs/readme.md", 4, 1000), blob("docs/arch/one.md", 5),
  blob("supabase/migrations/0001_init.sql", 6), blob("web/package.json", 7), blob("web/tsconfig.json", 8),
];

describe("the folder list", () => {
  it("lists the top folders with their sub-folders, counts, sizes and a note from the core's rules", () => {
    const list = folderList([listing(ONE)]);
    expect(list.sizesKnown).toBe(true);
    expect(list.rootFiles).toBe(1);
    expect(list.folders.map((f) => [f.path, f.files, f.bytes, f.note])).toEqual([
      ["docs/", 2, 1100, "not analysed: only counted"],
      ["src/", 2, 200, "code"],
      ["supabase/", 1, 100, "migrations"],
      ["web/", 2, 200, "config"],
    ]);
    expect(list.folders[0]!.children.map((c) => c.path)).toEqual(["docs/arch/"]);
  });

  it("for a comparison, counts a path once across both commits and lists a folder only one side has", () => {
    const two = [blob("src/a.ts", 20), blob("src/c.ts", 21), blob("lib/x.ts", 22)];
    const list = folderList([listing(ONE), listing(two)]);
    expect(list.folders.find((f) => f.path === "src/")!.files).toBe(3);
    expect(list.folders.map((f) => f.path)).toContain("lib/");
  });

  it("with a cut listing, names the top folders without counts", () => {
    const list = folderList([{ entries: null, topFolders: ["b/", "a/"], rate: { remaining: null, resetAt: null } as never }, listing(ONE)]);
    expect(list.sizesKnown).toBe(false);
    expect(list.folders.map((f) => [f.path, f.files])).toEqual([["a/", null], ["b/", null], ["docs/", null], ["src/", null], ["supabase/", null], ["web/", null]]);
  });

  it("turns unticked folders into the smallest sorted left-out list, and says when it is too long", () => {
    expect(leftOutOf(["docs/arch/", "web/", "docs/", "web/"])).toEqual(["docs/", "web/"]);
    expect(tooManyLeftOut(Array.from({ length: 10 }, (_, i) => `f${i}/`))).toBe(false);
    expect(tooManyLeftOut(Array.from({ length: 11 }, (_, i) => `f${i}/`))).toBe(true);
  });

  it("warns when a left-out folder holds migrations, a package.json or a tsconfig", () => {
    const list = folderList([listing(ONE)]);
    expect(leftOutWarnings(list, ["docs/"])).toEqual([]);
    const w = leftOutWarnings(list, ["supabase/", "web/"]);
    expect(w).toHaveLength(3);
    expect(w[0]).toMatch(/^supabase\/: the database section/);
    expect(w[1]).toMatch(/^web\/: its package\.json/);
    expect(w[2]).toMatch(/^web\/: its tsconfig/);
  });
});

describe("the estimate (the scan's own read plan)", () => {
  it("counts distinct blobs, leaves out folders, and adds each commit's metadata", () => {
    const all = estimate([listing(ONE)], [])!;
    expect(all.files).toBe(8);
    const less = estimate([listing(ONE)], ["docs/"])!;
    expect(less.files).toBe(6);
    expect(less.bytes).toBe(600);
    expect(less.requests).toBe(6 + 1 + 2 + 3);
    expect(less.seconds).toBe(Math.ceil(less.requests / LIMITS.perSecond));
  });

  it("for a comparison, fetches a blob both commits share once", () => {
    const two = [...ONE.slice(0, 6), blob("src/new.ts", 30)];
    const e = estimate([listing(ONE), listing(two)], [])!;
    expect(e.files).toBe(9); // 8 + the one new blob
    expect(e.requests).toBe((8 + 1 + 2) + (1 + 1 + 2) + 6); // each commit's own files with its own room for retries, as the scan reserves them
  });

  it("applies the scan's budgets: a file over the size limit isn't fetched", () => {
    const e = estimate([listing([blob("src/a.ts", 1), blob("src/huge.ts", 2, 2 * 1024 * 1024)])], [])!;
    expect(e.files).toBe(1);
  });

  it("says whether it fits what GitHub has left this hour", () => {
    expect(estimate([listing(ONE, 5)], [])!.fits).toBe(false);
    expect(estimate([listing(ONE, 5000)], [])!.fits).toBe(true);
    expect(estimate([listing(ONE, null)], [])!.fits).toBeNull();
  });

  it("without a token, says when the scan needs more than GitHub's anonymous allowance", () => {
    expect(estimate([listing(ONE)], [], false)!.needsToken).toBe(false); // 8 files: about 22 requests
    const many = Array.from({ length: 60 }, (_, i) => blob(`src/f${i}.ts`, 100 + i));
    expect(estimate([listing(many)], [], false)!.needsToken).toBe(true);
    expect(estimate([listing(many)], [], true)!.needsToken).toBe(false);
  });

  it("gives no estimate for a cut listing", () => {
    expect(estimate([{ entries: null, topFolders: ["a/"], rate: { remaining: 10, resetAt: null } as never }], [])).toBeNull();
  });
});

describe("the page's tree read", () => {
  let repo: Repo;
  let sha: string;
  beforeAll(() => {
    repo = makeRepo({ "a.ts": "1\n", "src/b.ts": "2\n", "src/c.ts": "3\n", "docs/d.md": "4\n", "docs/e.md": "5\n" });
    sha = repo.commit("init");
  });
  afterAll(() => repo.cleanup());

  it("reads the tree in one request", async () => {
    const gh = new FakeGitHub(repo.dir);
    const l = await readListing({ owner: gh.owner, repo: gh.name, commit: sha, token: null, fetch: gh.fetch });
    expect(gh.requests).toHaveLength(1);
    expect(l.entries!.map((e) => e.path)).toEqual(["a.ts", "docs/d.md", "docs/e.md", "src/b.ts", "src/c.ts"]);
    expect(l.topFolders).toEqual(["docs/", "src/"]);
    expect(l.rate.remaining).toBe(4999);
  });

  it("when GitHub cuts the listing, reads the top level only (one more request) and gives no entries", async () => {
    const gh = new FakeGitHub(repo.dir, { truncateOver: 2 });
    const l = await readListing({ owner: gh.owner, repo: gh.name, commit: sha, token: null, fetch: gh.fetch });
    expect(gh.requests).toHaveLength(2);
    expect(l.entries).toBeNull();
    expect(l.topFolders).toEqual(["docs/", "src/"]);
  });

  it("refuses anything but a commit id", async () => {
    const gh = new FakeGitHub(repo.dir);
    await expect(readListing({ owner: gh.owner, repo: gh.name, commit: "main", token: null, fetch: gh.fetch })).rejects.toBeInstanceOf(GitHubError);
    expect(gh.requests).toHaveLength(0);
  });
});

describe("the time limit", () => {
  it("gives the worker each side's limit and two minutes more", () => {
    expect(jobTimeMs(1, 10 * 60_000)).toBe(12 * 60_000);
    expect(jobTimeMs(2, 20 * 60_000)).toBe(42 * 60_000);
  });

  it("says, when a scan runs out of time, what it had and what to do", () => {
    const e = new GitHubError("limit", "The scan took longer than its time limit.", { limit: "time" });
    const text = describeFailure(e, 5 * 60_000);
    expect(text).toContain("It had 5 minutes.");
    expect(text).toContain("Choose a longer time limit, or untick folders you don't need, and scan again.");
    expect(describeFailure(new GitHubError("network", "No connection."), 5 * 60_000)).not.toContain("time limit");
  });
});
