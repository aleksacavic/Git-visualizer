// The app's platform-free parts (docs/architecture.md §5, §6, §9), in Node: the pasted link, the usage report's
// closed values, loading a snapshot file (refused over 20 MB before it is read; checked against the limits and the
// schema), the commit list against the fake GitHub, the reserve a comparison's first scan keeps for the second, the
// theme messages between the app and the viewer, and the app's response headers.
import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { scan } from "../src/node/scan.ts";
import { listCommits } from "../src/web/app/commits.ts";
import { scanGitHub, type GitHubError } from "../src/web/app/github.ts";
import { parseRepoLink } from "../src/web/app/link.ts";
import { loadSnapshotFile, snapshotFileName, snapshotText, SNAPSHOT_FILE_MAX } from "../src/web/app/snapshot-file.ts";
import { usageBody, USAGE_MAX } from "../src/web/app/usage.ts";
import { oldestFirst, previousOf, type SavedLike } from "../src/web/app/previous.ts";
import { appHeaders, APP_CSP, WORKER_CSP } from "../src/web/build/app.ts";
import { FromViewer, ToViewer } from "../src/web/viewer/protocol.ts";
import { FakeGitHub } from "./helpers/fake-github.ts";
import { parseHeaders } from "./helpers/static-site.ts";
import { FIXTURES, makeRepo, readTree } from "./helpers/repo.ts";

describe("the pasted link", () => {
  it("names a repository, with a branch or commit if the address has one", () => {
    expect(parseRepoLink("https://github.com/acme/shop")).toEqual({ owner: "acme", repo: "shop", ref: null });
    expect(parseRepoLink("  github.com/acme/shop.git/ ")).toEqual({ owner: "acme", repo: "shop", ref: null });
    expect(parseRepoLink("acme/shop")).toEqual({ owner: "acme", repo: "shop", ref: null });
    expect(parseRepoLink("https://github.com/acme/shop/tree/feature/x")).toEqual({ owner: "acme", repo: "shop", ref: "feature/x" });
    expect(parseRepoLink(`https://www.github.com/acme/shop/commit/${"a".repeat(40)}`)).toEqual({ owner: "acme", repo: "shop", ref: "a".repeat(40) });
  });

  it("refuses anything else", () => {
    for (const bad of ["", "acme", "https://gitlab.com/acme/shop", "https://github.com.evil.example/acme/shop", "https://user:pw@github.com/acme/shop",
      "https://github.com/acme/shop/issues/1", "https://github.com/-acme/shop", "https://github.com/acme/..", "javascript:alert(1)", "https://github.com/acme/shop/tree/%E0%A4%A"])
      expect(parseRepoLink(bad), bad).toBeNull();
  });
});

describe("the usage report", () => {
  it("carries only the closed fields, bounded whole numbers, and an error kind only for a failure", () => {
    expect(JSON.parse(usageBody({ kind: "scan", errorKind: "network", files: 12.4, bytes: -5, ms: 1e20 }))).toEqual({ kind: "scan", errorKind: null, files: 12, bytes: 0, ms: USAGE_MAX });
    expect(JSON.parse(usageBody({ kind: "failed", errorKind: "rate-limit", files: 0, bytes: 0, ms: 3 }))).toEqual({ kind: "failed", errorKind: "rate-limit", files: 0, bytes: 0, ms: 3 });
    const forged = { kind: "acme/shop", errorKind: "src/secret.ts", files: NaN, bytes: 1, ms: 1, repo: "acme/shop" } as never;
    expect(JSON.parse(usageBody(forged))).toEqual({ kind: "failed", errorKind: "unexpected", files: 0, bytes: 1, ms: 1 });
  });
});

describe("loading a snapshot file", () => {
  const repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
  const sha = repo.commit("v1");
  const s = scan({ dir: repo.dir, commit: sha, now: new Date("2026-12-16T12:00:00Z") });
  repo.cleanup();
  const file = (text: string, size = text.length) => ({ size, read: 0, text() { this.read++; return Promise.resolve(text); } });

  it("accepts a snapshot the command line wrote", async () => {
    expect(await loadSnapshotFile(file(snapshotText(s)))).toEqual({ ok: true, snapshot: s });
  });

  it("refuses a file over 20 MB before reading it", async () => {
    const f = file("{}", SNAPSHOT_FILE_MAX + 1);
    expect(await loadSnapshotFile(f)).toEqual({ ok: false, message: "That file is larger than 20 MB, so it wasn't read." });
    expect(f.read).toBe(0);
  });

  it("refuses what isn't JSON, a tampered snapshot, another schema version, and one past the size limits", async () => {
    const refused = async (text: string) => ((await loadSnapshotFile(file(text))) as { message: string }).message;
    expect(await refused("{")).toBe("That file isn't a snapshot: it isn't valid JSON.");
    for (const t of [{ ...s, schemaVersion: "0" }, { ...s, extra: 1 }, { ...s, inventory: [...s.inventory, s.inventory[0]] }, { ...s, source: { ...s.source, repoName: 5 } }])
      expect(await refused(JSON.stringify(t))).toBe("That file isn't a snapshot this version of UnderGit can read.");
    expect(await refused(JSON.stringify({ ...s, findings: Array(500_001).fill(0) }))).toBe("That snapshot is too large to show.");
  });

  it("names a download from plain characters only", () => {
    expect(snapshotFileName("shop", "0123456789abcdef0123456789abcdef01234567")).toBe("shop-0123456.snapshot.json");
    expect(snapshotFileName("../<x>\u202e", null)).toBe("x.snapshot.json");
    expect(snapshotFileName("", "zz")).toBe("repository.snapshot.json");
  });
});

describe("the commit list and a comparison's reserve, against the fake GitHub", () => {
  const repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
  const v1 = repo.commit("<b>first</b>\n\nmore text");
  const v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "second");

  it("lists the recent commits on the default branch in two requests, newest first, the message's first line only", async () => {
    const fake = new FakeGitHub(repo.dir, { owner: "acme", name: "shop", id: 9 });
    const r = await listCommits({ owner: "acme", repo: "shop", ref: null, token: "t0k", fetch: fake.fetch });
    expect(r.info).toEqual({ fullName: "acme/shop", githubRepoId: 9, defaultBranch: "main", private: false });
    expect(r.ref).toBe("main");
    expect(r.commits.map((c) => [c.sha, c.subject, c.author])).toEqual([[v2, "second", "Fixture"], [v1, "<b>first</b>", "Fixture"]]);
    expect(r.commits[0]!.date).toBe("2026-01-01T00:00:00.000Z");
    expect(fake.requests.map((q) => [q.path, q.auth, q.redirect, q.credentials])).toEqual([
      ["/repos/acme/shop", "Bearer t0k", "manual", "omit"], ["/repos/acme/shop/commits", "Bearer t0k", "manual", "omit"]]);
    expect(fake.requests[1]!.query.get("sha")).toBe("main");
  });

  it("a comparison's first scan keeps its own plan in hand for the second, and stops before any file if that won't fit", async () => {
    const fake = new FakeGitHub(repo.dir, { owner: "acme", name: "shop" });
    const one = await scanGitHub({ owner: "acme", repo: "shop", ref: v1, token: null, fetch: fake.fetch });
    const used = one.meta.requests;
    const files = fake.count("blob");
    const tight = new FakeGitHub(repo.dir, { owner: "acme", name: "shop", remaining: used + files });
    const err = await scanGitHub({ owner: "acme", repo: "shop", ref: v1, token: "t", fetch: tight.fetch, reserveRequests: (n) => n }).catch((e: GitHubError) => e);
    expect((err as GitHubError).kind).toBe("rate-limit");
    expect(tight.count("blob")).toBe(0);
  });
});

describe("the theme between the app and the viewer", () => {
  it("is one of three words, both ways", () => {
    for (const theme of ["system", "light", "dark"]) {
      expect(ToViewer.safeParse({ kind: "theme", theme }).success).toBe(true);
      expect(FromViewer.safeParse({ kind: "theme", theme }).success).toBe(true);
    }
    expect(ToViewer.safeParse({ kind: "theme", theme: "url(x)" }).success).toBe(false);
    expect(FromViewer.safeParse({ kind: "theme", theme: "dark", extra: 1 }).success).toBe(false);
  });
});

describe("the worker's TypeScript", () => {
  it("is the very TypeScript ts-morph gives the command line", async () => {
    // @ts-expect-error: a plain JavaScript module without types
    const browser = (await import("../src/web/build/ts-browser.js")).ts;
    const { ts } = await import("ts-morph");
    expect(browser.version).toBe(ts.version);
    expect(browser.createSourceFile).toBe(ts.createSourceFile);
  });
});

describe("the app's response headers", () => {
  it("give the page its CSP and the worker its own, with no header set twice for one address", () => {
    const rules = parseHeaders(appHeaders());
    const forPath = (p: string) => rules.filter((r) => r.pattern.test(p)).flatMap((r) => r.headers.map(([k]) => k.toLowerCase()));
    for (const p of ["/app/", "/app/worker.js", "/app/app.js"]) {
      const names = forPath(p);
      expect(new Set(names).size, p).toBe(names.length);
    }
    expect(rules.find((r) => r.pattern.test("/app/") && r.headers.some(([k]) => k.toLowerCase() === "content-security-policy"))!.headers).toEqual([["content-security-policy", APP_CSP]]);
    expect(WORKER_CSP).toBe("default-src 'none'; connect-src https://api.github.com");
    expect(APP_CSP.split("; ")).toEqual(expect.arrayContaining(["script-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"]));
  });
});

describe("since the last scan (audit P6-9)", () => {
  const scan = (id: number, commitSha: string, scannedAt: string, commitDate: string | null, from: "github" | "file" = "github"): SavedLike => ({
    id, githubRepoId: from === "github" ? 7 : null, commitSha, scannedAt, repoId: "r00t", commitDate,
  });
  // Newest saved first, as the list is kept.
  const c3 = scan(3, "c3", "2026-12-03T00:00:00.000Z", "2026-11-03T00:00:00.000Z");
  const c2 = scan(2, "c2", "2026-12-02T00:00:00.000Z", "2026-11-02T00:00:00.000Z");
  const c1 = scan(1, "c1", "2026-12-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");

  it("is the newest saved scan of the same repository from before the shown one, never a later one", () => {
    const list = [c3, c2, c1];
    expect(previousOf(list, c3)?.id).toBe(2);
    expect(previousOf(list, c2)?.id).toBe(1);
    expect(previousOf(list, c1)).toBeNull(); // the oldest has nothing before it: no "fixed later" shown as new
  });

  it("goes by the commit's date when it is known, else by when the scan was made", () => {
    const old = scan(4, "c0", "2026-12-04T00:00:00.000Z", "2026-10-01T00:00:00.000Z"); // scanned last, but the oldest commit
    expect(previousOf([old, c3, c2, c1], c1)?.id).toBe(4);
    expect(previousOf([old, c3, c2, c1], old)).toBeNull();
    const file = scan(5, "c5", "2026-11-02T12:00:00.000Z", null, "file"); // a loaded snapshot: its scan time
    expect(previousOf([file, c3, c2, c1], c3)?.id).toBe(5);
    expect(previousOf([file, c3, c2, c1], file)?.id).toBe(2);
    const legacy = (x: SavedLike) => ({ ...x, commitDate: undefined }); // saved before commit dates were kept
    expect(previousOf([legacy(c3), legacy(c2), legacy(c1)], legacy(c3))?.id).toBe(2);
    expect(previousOf([legacy(c3), legacy(c2), legacy(c1)], legacy(c1))).toBeNull();
    const sameSecond = (x: SavedLike) => ({ ...x, commitDate: "2026-11-01T00:00:00.000Z" }); // commits made in one second
    expect(previousOf([sameSecond(c3), sameSecond(c2), sameSecond(c1)], sameSecond(c2))?.id).toBe(1);
  });
});

describe("the order of a comparison (Codex CR-5)", () => {
  const shown = (sha: string, scannedAt: string, commitDate: string | null | undefined) => ({ commitSha: sha, commitDate, snapshot: { source: { scannedAt } } });
  it("puts the older state first, by commit date, whatever order the scans were made in; scan time where the date isn't known", () => {
    const friday = shown("fri", "2026-12-14T09:00:00.000Z", "2026-12-11T17:00:00.000Z"); // scanned first
    const earlier = shown("thu", "2026-12-14T10:00:00.000Z", "2026-12-10T12:00:00.000Z"); // an earlier commit, scanned second
    expect(oldestFirst(friday, earlier).map((x) => x.commitSha)).toEqual(["thu", "fri"]);
    expect(oldestFirst(earlier, friday).map((x) => x.commitSha)).toEqual(["thu", "fri"]);
    const file = shown("file", "2026-12-10T18:00:00.000Z", null); // a loaded snapshot: its scan time
    expect(oldestFirst(friday, file).map((x) => x.commitSha)).toEqual(["file", "fri"]);
    expect(oldestFirst(file, earlier).map((x) => x.commitSha)).toEqual(["thu", "file"]);
    const sameSecond = shown("same", "2026-12-14T08:00:00.000Z", "2026-12-11T17:00:00.000Z"); // one second, scanned earlier
    expect(oldestFirst(friday, sameSecond).map((x) => x.commitSha)).toEqual(["same", "fri"]);
  });
});
