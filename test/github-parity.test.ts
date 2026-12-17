// Parity (docs/architecture.md §4 point 3, §5, §10): the browser's GitHub source plus the core gives the command
// line's commit snapshot byte for byte, apart from `source.repoName` (the folder's name there, the repository's here)
// and `source.scannedAt`. Every commit scan of the golden cases (test/golden/cases.ts) is replayed through a fake
// GitHub that serves the case's own git objects, and compared with the snapshot the command line recorded. Also:
// repository identity (a merged unrelated history, the identity budget of AR-4, a repeat scan in one page),
// comparisons with the command line's snapshots, and names in two Unicode normalization forms.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CASES, gitEnv, makeGoldenRepo, runGit, type Ctx } from "./golden/cases.ts";
import { GOLDEN_NOW } from "./golden/fixed-clock.ts";
import { RECORDED } from "./golden/record.ts";
import { scan } from "../src/node/scan.ts";
import { compatibilityOf } from "../src/core/compare/compare.ts";
import type { Snapshot } from "../src/core/schema.ts";
import { GitHubError, scanGitHub, type HistoryCache } from "../src/web/app/github.ts";
import { FakeGitHub } from "./helpers/fake-github.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

const NOW = new Date(GOLDEN_NOW);
const json = (s: Snapshot) => JSON.stringify(s, null, 2) + "\n";
const NAME = "from-github";

type Replayed = { label: string; golden: string; github?: string; error?: GitHubError; requests?: number };

async function viaGitHub(dir: string, ref: string, extra: { scope?: string; largeFileLines?: number; history?: HistoryCache } = {}, fake = new FakeGitHub(dir, { name: NAME })) {
  return scanGitHub({
    owner: fake.owner, repo: fake.name, ref, token: "t", fetch: fake.fetch, now: () => NOW, scope: extra.scope, history: extra.history,
    limits: { perSecond: 10_000 }, // the fake answers at once; the pace has its own test (github-source.test.ts)
    config: extra.largeFileLines ? { largeFileLines: extra.largeFileLines } : undefined,
  });
}

describe("parity: the GitHub source gives the command line's commit snapshots", () => {
  const replayed: Replayed[] = [];
  let root: string;

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "undergit-gh-parity-")));
    const home = join(root, "home");
    mkdirSync(home);
    const env = gitEnv(home);
    for (const c of CASES) {
      const work = join(root, c.name);
      mkdirSync(work);
      const ctx: Ctx = {
        work,
        repo: (name, files) => makeGoldenRepo(join(work, name), env, files),
        git: (cwd, ...args) => runGit(cwd, env, args),
        out: (sub) => join(work, "out", sub),
        cli: async (sub, args, cwd) => {
          const at = args.indexOf("--commit");
          if (args[0] !== "scan" || at === -1) return; // working-tree scans and comparisons are the command line's
          if (runGit(cwd, env, ["rev-parse", "--is-shallow-repository"]) === "true") return; // GitHub has no shallow repositories
          const commit = runGit(cwd, env, ["rev-parse", `${args[at + 1]}^{commit}`]);
          const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
          const lfl = opt("--large-file-lines");
          const r: Replayed = { label: `${c.name}/${sub}`, golden: readFileSync(join(RECORDED, c.name, sub, "snapshot.json"), "utf8") };
          const fake = new FakeGitHub(cwd, { name: NAME });
          try {
            const res = await viaGitHub(cwd, commit, { scope: opt("--scope"), largeFileLines: lfl ? Number(lfl) : undefined }, fake);
            r.github = json(res.snapshot);
            r.requests = res.meta.requests;
          } catch (e) {
            if (!(e instanceof GitHubError)) throw e;
            r.error = e;
          }
          expect(fake.refused).toEqual([]);
          replayed.push(r);
        },
      };
      await c.run(ctx);
    }
  }, 300_000);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("replays every commit scan of the golden cases", () => {
    expect(replayed.map((r) => r.label)).toEqual([
      "fixture-01-mixed-ts-js/commit", "fixture-02-vite-supabase/commit", "fixture-03-next-boundaries/commit",
      "fixture-04-supabase-migrations/commit", "fixture-05-edge-functions/commit", "fixture-06-import-graph/commit",
      "fixture-07-two-versions/v1", "fixture-07-two-versions/v2", "fixture-08-hostile/commit", "synthetic-scoped/scan-a",
      "synthetic-filtered/commit", "synthetic-binary/commit", "synthetic-invalid-utf8/commit", "synthetic-bom/commit",
      "synthetic-size-limit/default", "synthetic-size-limit/large-file-lines-10", "synthetic-skipped/commit", "synthetic-unrelated/right",
    ]);
  });

  it("matches each recorded snapshot byte for byte, apart from repoName", () => {
    for (const r of replayed) {
      if (r.label === "synthetic-invalid-utf8/commit") continue;
      expect(r.error, r.label).toBeUndefined();
      const golden = JSON.parse(r.golden) as Snapshot;
      expect(json(golden), `${r.label}: the recording is the command line's own JSON`).toBe(r.golden);
      expect(golden.source.scannedAt).toBe(NOW.toISOString()); // the same fixed time, so only repoName differs
      const expected = json({ ...golden, source: { ...golden.source, repoName: NAME } });
      expect(r.github, r.label).toBe(expected);
      expect(golden.source.repoName).not.toBe(NAME);
    }
  });

  it("declines a commit whose file names aren't UTF-8, where the command line leaves them out (AR-16)", () => {
    const r = replayed.find((x) => x.label === "synthetic-invalid-utf8/commit")!;
    expect(r.error?.kind).toBe("names");
    expect(r.golden).toContain('"kind": "excluded"'); // the command line's limitation for the same names
  });
});

describe("parity: a truncated tree walked one subtree at a time", () => {
  let repo: Repo;
  beforeAll(() => {
    repo = makeRepo(readTree(join(FIXTURES, "01-mixed-ts-js", "files")));
    repo.commit("01");
  });
  afterAll(() => repo.cleanup());

  it("gives the same snapshot as the untruncated listing and the command line", async () => {
    const sha = repo.git("rev-parse", "HEAD");
    const cli = scan({ dir: repo.dir, commit: sha, now: NOW });
    const fake = new FakeGitHub(repo.dir, { name: NAME, truncateOver: 4 });
    const { snapshot } = await viaGitHub(repo.dir, sha, {}, fake);
    expect(json(snapshot)).toBe(json({ ...cli, source: { ...cli.source, repoName: NAME } }));
    expect(fake.count("tree")).toBeGreaterThan(3);
  });
});

describe("repository identity (AR-4)", () => {
  const repos: Repo[] = [];
  afterAll(() => repos.forEach((r) => r.cleanup()));
  const same = (gh: Snapshot, cli: Snapshot) => json({ ...gh, source: { ...gh.source, repoName: cli.source.repoName } });

  /** A first-parent chain of `n` commits, made at once with fast-import. */
  function chain(n: number): Repo {
    const repo = makeRepo();
    repos.push(repo);
    let stream = "";
    for (let i = 1; i <= n; i++) {
      const content = `export const v = ${i};\n`;
      const msg = `c${i}`;
      stream += `commit refs/heads/main\nmark :${i}\ncommitter F <f@example.invalid> ${1_700_000_000 + i} +0000\ndata ${msg.length}\n${msg}\n`;
      if (i > 1) stream += `from :${i - 1}\n`;
      stream += `M 100644 inline src/v.ts\ndata ${Buffer.byteLength(content)}\n${content}\n`;
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: repo.dir, input: stream });
    return repo;
  }

  it("finds the root at the end of a 2,000-commit chain, the last the budget reaches", async () => {
    const repo = chain(2001);
    const at = repo.git("rev-parse", "main~1"); // 2,000 commits: 20 full pages
    const cli = scan({ dir: repo.dir, commit: at, now: NOW });
    const fake = new FakeGitHub(repo.dir, { name: NAME });
    const { snapshot, meta } = await viaGitHub(repo.dir, at, {}, fake);
    expect(snapshot.source.repoId).toBe(cli.source.repoId);
    expect(same(snapshot, cli)).toBe(json(cli));
    expect(fake.count("commits")).toBe(20);
    expect(meta.repoIdReason).toBeNull();

    // One more commit and the root is past the budget: repoId is null, everything else matches.
    const head = repo.git("rev-parse", "main");
    const cliHead = scan({ dir: repo.dir, commit: head, now: NOW });
    const fake2 = new FakeGitHub(repo.dir, { name: NAME });
    const past = await viaGitHub(repo.dir, head, {}, fake2);
    expect(cliHead.source.repoId).not.toBeNull();
    expect(past.snapshot.source.repoId).toBeNull();
    expect(past.meta.repoIdReason).toBe("history-too-long");
    expect(fake2.count("commits")).toBe(20);
    expect(json({ ...past.snapshot, source: { ...past.snapshot.source, repoId: cliHead.source.repoId, repoName: cliHead.source.repoName } })).toBe(json(cliHead));
    // Compared with the command line's snapshot, the pair is uncertain (amber), with the neutral reason of §4.
    const c = compatibilityOf(cliHead, past.snapshot);
    expect(c.level).toBe("amber");
    expect(c.reasons.join(" ")).toContain("a history too long to check");
  }, 120_000);

  it("follows first parents through a merged unrelated history, past the other root", async () => {
    const repo = makeRepo({ "src/a.ts": "export const a = 1;\n" });
    repos.push(repo);
    repo.commit("a1");
    repo.write({ "src/b.ts": "export const b = 1;\n" });
    repo.commit("a2");
    repo.git("checkout", "-q", "--orphan", "other");
    repo.git("rm", "-rq", "--cached", ".");
    repo.write({ "lib/x.ts": "export const x = 1;\n" });
    repo.git("add", "lib/x.ts");
    repo.git("-c", "user.name=O", "-c", "user.email=o@example.invalid", "commit", "-q", "--date=2026-06-01T00:00:00Z", "-m", "other root");
    repo.git("checkout", "-q", "-f", "main");
    repo.git("merge", "-q", "--allow-unrelated-histories", "--no-edit", "other");
    const head = repo.git("rev-parse", "HEAD");
    const roots = repo.git("rev-list", "--max-parents=0", "HEAD").split("\n");
    expect(roots).toHaveLength(2);
    const cli = scan({ dir: repo.dir, commit: head, now: NOW });
    const { snapshot } = await viaGitHub(repo.dir, head);
    expect(snapshot.source.repoId).toBe(cli.source.repoId);
    expect(snapshot.source.repoId).toBe(repo.git("rev-list", "--max-parents=0", "main~1"));
    expect(same(snapshot, cli)).toBe(json(cli));
  });

  it("gives the same snapshot on a repeat scan in the same page, from the pages in memory", async () => {
    const repo = makeRepo(readTree(join(FIXTURES, "06-import-graph", "files")));
    repos.push(repo);
    const sha = repo.commit("06");
    const history: HistoryCache = new Map();
    const first = await viaGitHub(repo.dir, sha, { history });
    const fake = new FakeGitHub(repo.dir, { name: NAME });
    const again = await viaGitHub(repo.dir, sha, { history }, fake);
    expect(json(again.snapshot)).toBe(json(first.snapshot));
    expect(fake.count("commits")).toBe(0);
  });

  it("compares like the command line: browser with browser and with the command line, a fork, an unrelated repository", async () => {
    const repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    repos.push(repo);
    const v1 = repo.commit("v1");
    const v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "v2");
    const fork = makeRepo();
    repos.push(fork);
    fork.git("fetch", "-q", repo.dir, "main:refs/heads/upstream");
    fork.git("checkout", "-q", "-f", "-B", "main", "upstream");
    fork.write({ "extra.ts": "export {};\n" });
    const forked = fork.commit("fork");
    const other = makeRepo({ "src/a.ts": "export {};\n" });
    repos.push(other);
    const unrelated = other.commit("other");

    const b1 = (await viaGitHub(repo.dir, v1)).snapshot;
    const b2 = (await viaGitHub(repo.dir, v2)).snapshot;
    const bf = (await viaGitHub(fork.dir, forked)).snapshot;
    const bu = (await viaGitHub(other.dir, unrelated)).snapshot;
    const c2 = scan({ dir: repo.dir, commit: v2, now: NOW });
    expect(compatibilityOf(b1, b2).level).toBe("green");
    expect(compatibilityOf(b1, c2).level).toBe("green");
    expect(compatibilityOf(b1, bf).level).toBe("green");
    expect(compatibilityOf(b1, bu).level).toBe("red");
    expect(compatibilityOf(scan({ dir: repo.dir, commit: v1, now: NOW }), c2)).toEqual(compatibilityOf(b1, b2));
  });
});

describe("file names (AR-16)", () => {
  it("keeps valid non-ASCII names, and the same name in NFC and NFD, exactly as git has them", async () => {
    const nfc = "caf\u00e9.ts", nfd = "cafe\u0301.ts";
    const repo = makeRepo({ [`src/${nfc}`]: "export const a = 1;\n", [`src/${nfd}`]: "export const b = 2;\n", "src/日本.ts": "export {};\n" });
    try {
      const sha = repo.commit("names");
      expect(repo.git("ls-tree", "-r", "--name-only", "-z", sha).split("\0").filter(Boolean)).toHaveLength(3);
      const cli = scan({ dir: repo.dir, commit: sha, now: NOW });
      const { snapshot } = await viaGitHub(repo.dir, sha);
      expect(json(snapshot)).toBe(json({ ...cli, source: { ...cli.source, repoName: NAME } }));
      expect(snapshot.inventory.map((f) => f.path)).toEqual(expect.arrayContaining([`src/${nfc}`, `src/${nfd}`]));
    } finally {
      repo.cleanup();
    }
  });
});
