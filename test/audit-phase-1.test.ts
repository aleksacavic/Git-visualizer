// Regression tests for the phase 1 audit (docs/audits/phase-1.md). Each test names the finding it covers, and each
// failed before its fix.
import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots, compatibilityOf } from "../src/compare/compare.ts";
import { gitErrorLine, recentCommits } from "../src/git.ts";
import { Snapshot } from "../src/schema.ts";
import { makeRepo, tempDir } from "./helpers/repo.ts";

const ROOT = join(import.meta.dirname, "..");
const CLI = join(ROOT, "src", "cli.ts");
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@example.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1", HOME: tempDir("undergit-home-"),
};
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
/** Runs the CLI in a child process. */
function cli(args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: opts.cwd ?? ROOT, env: opts.env ?? process.env, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe("phase 1 audit", () => {
  it("F1 (P0): `commits` never runs gpg.program, even with log.showSignature on", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    const outside = tempDir("undergit-gpg-");
    try {
      repo.commit("init");
      const tree = repo.git("rev-parse", "HEAD^{tree}");
      const parent = repo.git("rev-parse", "HEAD");
      const body = `tree ${tree}\nparent ${parent}\nauthor F <f@x.invalid> 1767225600 +0000\ncommitter F <f@x.invalid> 1767225600 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEE\n -----END PGP SIGNATURE-----\n\nsigned\n`;
      writeFileSync(join(outside, "c.txt"), body);
      const sha = repo.git("hash-object", "-t", "commit", "-w", join(outside, "c.txt"));
      repo.git("update-ref", "refs/heads/main", sha);
      const marker = join(outside, "GPG_EXECUTED");
      writeFileSync(join(outside, "gpg.sh"), `#!/bin/sh\ntouch "${marker}"\ncat >/dev/null\nexit 1\n`, { mode: 0o755 });
      repo.git("config", "log.showSignature", "true");
      repo.git("config", "gpg.program", join(outside, "gpg.sh"));
      const rows = recentCommits(repo.dir, 5);
      expect(existsSync(marker)).toBe(false);
      expect(rows.map((r) => r.subject)).toEqual(["signed", "init"]);
    } finally {
      repo.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("F2 (P0): a partial clone is scanned without fetching; missing blobs are a limitation", () => {
    const base = tempDir("undergit-pc-");
    try {
      const src = join(base, "src");
      mkdirSync(src);
      sh(src, "init", "-q", "-b", "main");
      writeFileSync(join(src, "a.ts"), "export const x = 1;\n");
      writeFileSync(join(src, "b.js"), "b\n");
      sh(src, "add", ".");
      sh(src, "commit", "-qm", "init");
      sh(src, "config", "uploadpack.allowFilter", "true");
      sh(base, "clone", "-q", "--no-checkout", "--filter=blob:none", `file://${src}`, "pc");
      const pc = join(base, "pc");
      const marker = join(base, "UPLOADPACK_EXECUTED");
      writeFileSync(join(base, "up.sh"), `#!/bin/sh\ntouch "${marker}"\nexec git-upload-pack "$@"\n`, { mode: 0o755 });
      sh(pc, "config", "remote.origin.uploadpack", join(base, "up.sh"));
      const s = scan({ dir: pc, commit: "HEAD" });
      expect(existsSync(marker)).toBe(false);
      expect(sh(pc, "rev-list", "--objects", "--missing=print", "HEAD")).toMatch(/^\?/m); // still missing: nothing fetched
      expect(s.inventory).toEqual([]);
      expect(s.limitations).toEqual([{ kind: "missing-object", count: 2, examples: ["a.ts", "b.js"] }]);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F3 (P0): output never follows a symlink committed in the repository", () => {
    const base = tempDir("undergit-out-");
    try {
      const victim = join(base, "important.txt");
      writeFileSync(victim, "precious user data\n");
      const repo = makeRepo({ "a.ts": "export {};\n" });
      mkdirSync(join(repo.dir, ".undergit", "before"), { recursive: true });
      symlinkSync(victim, join(repo.dir, ".undergit", "before", "snapshot.json"));
      repo.git("add", "-f", ".");
      repo.commit("init");
      const r = cli(["scan", repo.dir, "--out", join(repo.dir, ".undergit", "before")]);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/symlink/i);
      expect(readFileSync(victim, "utf8")).toBe("precious user data\n");

      const victimDir = join(base, "victimdir");
      mkdirSync(victimDir);
      const repo2 = makeRepo({ "a.ts": "export {};\n" });
      symlinkSync(victimDir, join(repo2.dir, ".undergit"));
      repo2.git("add", "-f", ".");
      repo2.commit("init");
      const r2 = cli(["scan", repo2.dir]);
      expect(r2.code).toBe(1);
      expect(execFileSync("find", [victimDir, "-type", "f"], { encoding: "utf8" })).toBe("");
      repo.cleanup();
      repo2.cleanup();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F4: a `git` inside the scanned repository is never run, even with `.` on PATH", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    const base = tempDir("undergit-path-");
    try {
      const marker = join(base, "REPO_GIT_EXECUTED");
      const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      writeFileSync(join(repo.dir, "git"), `#!/bin/sh\ntouch "${marker}"\nexec ${realGit} "$@"\n`, { mode: 0o755 });
      repo.commit("init");
      const r = cli(["scan", repo.dir, "--out", join(base, "out")], { cwd: base, env: { ...process.env, PATH: `.:${process.env.PATH}` } });
      expect(r.code).toBe(0);
      expect(existsSync(marker)).toBe(false);
    } finally {
      repo.cleanup();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F5: a tracked file replaced by a symlink or a folder makes the scan dirty, with a limitation", () => {
    const repo = makeRepo({ "a.ts": "export {};\n", "b.ts": "export {};\n", "c.ts": "export {};\n" });
    try {
      repo.commit("init");
      rmSync(join(repo.dir, "b.ts"));
      symlinkSync("a.ts", join(repo.dir, "b.ts"));
      rmSync(join(repo.dir, "c.ts"));
      mkdirSync(join(repo.dir, "c.ts"));
      const s = scan({ dir: repo.dir });
      expect(s.source.dirty).toBe(true);
      expect(s.limitations.find((l) => l.kind === "symlink-skipped")?.examples).toEqual(["b.ts"]);
      expect(s.limitations.find((l) => l.kind === "excluded")?.examples).toEqual(["c.ts"]);
    } finally {
      repo.cleanup();
    }
  });

  it("F6: eol conversion and sparse checkouts don't make a clean tree dirty; hashes match git's", () => {
    const base = tempDir("undergit-eol-");
    try {
      const src = join(base, "src");
      mkdirSync(join(src, "apps", "a"), { recursive: true });
      mkdirSync(join(src, "apps", "b"), { recursive: true });
      sh(src, "init", "-q", "-b", "main");
      writeFileSync(join(src, ".gitattributes"), "*.ts text eol=crlf\n");
      writeFileSync(join(src, "apps", "a", "x.ts"), "export const a = 1;\nexport const b = 2;\n");
      writeFileSync(join(src, "apps", "b", "y.ts"), "export const y = 1;\n");
      sh(src, "add", ".");
      sh(src, "commit", "-qm", "init");
      sh(base, "clone", "-q", src, "clone");
      const clone = join(base, "clone");
      expect(sh(clone, "status", "--porcelain")).toBe("");
      const wt = scan({ dir: clone });
      const ct = scan({ dir: clone, commit: "HEAD" });
      expect(wt.source.dirty).toBe(false);
      expect(wt.inventory).toEqual(ct.inventory);
      expect(compareSnapshots(ct, wt).files.modified).toEqual([]);
      // A real change is still seen.
      writeFileSync(join(clone, "apps", "a", "x.ts"), "export const a = 2;\r\nexport const b = 2;\r\n");
      expect(scan({ dir: clone }).source.dirty).toBe(true);
      sh(clone, "checkout", "-q", "--", ".");

      sh(clone, "sparse-checkout", "set", "apps/a");
      expect(sh(clone, "status", "--porcelain")).toBe("");
      const sparse = scan({ dir: clone });
      expect(sparse.source.dirty).toBe(false);
      expect(sparse.inventory.map((f) => f.path)).toEqual(ct.inventory.map((f) => f.path));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F6: files with a filter attribute (LFS) are a limitation, not a change", () => {
    const repo = makeRepo({ ".gitattributes": "*.bin filter=lfs\n", "a.bin": "pointer\n", "a.ts": "export {};\n" });
    try {
      repo.commit("init");
      writeFileSync(join(repo.dir, "a.bin"), "the real, smudged content\n");
      const s = scan({ dir: repo.dir });
      expect(s.source.dirty).toBe(false);
      expect(s.limitations.find((l) => l.kind === "filtered")?.examples).toEqual(["a.bin"]);
    } finally {
      repo.cleanup();
    }
  });

  it("F7: non-UTF-8 file names are a limitation, never dropped silently or duplicated", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      for (const b of [0xff, 0xfe]) writeFileSync(Buffer.concat([Buffer.from(repo.dir + "/bad"), Buffer.from([b]), Buffer.from(".ts")]), "x\n");
      repo.commit("init");
      for (const s of [scan({ dir: repo.dir, commit: "HEAD" }), scan({ dir: repo.dir })]) {
        expect(s.inventory.map((f) => f.path)).toEqual(["a.ts"]);
        expect(s.limitations.find((l) => l.kind === "excluded")).toEqual({ kind: "excluded", count: 2, examples: ["bad%FE.ts", "bad%FF.ts"] });
        expect(s.source.dirty).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("F8: a path longer than the schema allows is a limitation, not a failed scan", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      repo.commit("init");
      const blob = repo.git("hash-object", "-w", join(repo.dir, "a.ts"));
      const long = Array.from({ length: 30 }, () => "d".repeat(150)).join("/") + "/x.ts";
      repo.git("update-index", "--add", "--cacheinfo", `100644,${blob},${long}`);
      repo.git("commit", "-qm", "long");
      const s = scan({ dir: repo.dir, commit: "HEAD" });
      expect(s.inventory.map((f) => f.path)).toEqual(["a.ts"]);
      expect(s.limitations.find((l) => l.kind === "excluded")?.count).toBe(1);
      const wt = scan({ dir: repo.dir });
      expect(wt.limitations.find((l) => l.kind === "excluded")?.count).toBe(1);
    } finally {
      repo.cleanup();
    }
  });

  it("F9: the repository id is the first-parent root; merging an unrelated history or a shallow clone doesn't make it red", () => {
    const base = tempDir("undergit-root-");
    try {
      const repo = makeRepo({ "a.ts": "export {};\n" });
      const first = repo.commit("first");
      const before = scan({ dir: repo.dir, commit: "HEAD" });
      expect(before.source.repoId).toBe(first);
      // Unrelated histories, one of them with a lower root SHA than ours, merged in.
      for (let i = 0; i < 6; i++) {
        repo.git("checkout", "-q", "--orphan", `side${i}`);
        repo.git("rm", "-rqf", ".");
        writeFileSync(join(repo.dir, `side${i}.ts`), `export const s = ${i};\n`);
        repo.git("add", ".");
        repo.git("commit", "-qm", `side ${i}`);
        repo.git("checkout", "-q", "main");
        repo.git("merge", "-q", "--allow-unrelated-histories", "-m", `merge ${i}`, `side${i}`);
      }
      const after = scan({ dir: repo.dir, commit: "HEAD" });
      expect(after.source.repoId).toBe(first);
      expect(compatibilityOf(before, after).level).not.toBe("red");

      sh(base, "clone", "-q", "--depth", "1", `file://${repo.dir}`, "shallow");
      const shallow = scan({ dir: join(base, "shallow"), commit: "HEAD" });
      expect(shallow.source.repoId).toBeNull();
      expect(compatibilityOf(before, shallow).level).toBe("amber");
      repo.cleanup();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F10: --out never removes committed files from a commit scan; a working-tree --out over tracked files is refused", () => {
    const repo = makeRepo({ "src/a.ts": "export const a = 1;\n", "docs/x.md": "# d\n" });
    try {
      repo.commit("init");
      const s = scan({ dir: repo.dir, commit: "HEAD", outputDirs: [join(repo.dir, "src")] });
      expect(s.inventory.map((f) => f.path)).toEqual(["docs/x.md", "src/a.ts"]);
      expect(() => scan({ dir: repo.dir, outputDirs: [join(repo.dir, "src")] })).toThrow(/tracked/);
    } finally {
      repo.cleanup();
    }
  });

  it("F11: only a leading comment marks a file as generated", () => {
    const repo = makeRepo({
      "src/Form.tsx": "export const F = () => <p>Do not edit this field after submitting.</p>;\n",
      "src/ids.ts": "export const isAutoGenerated = (id: string) => id.startsWith('auto');\n",
      "src/gen.ts": "#!/usr/bin/env node\n// Code generated by tool. DO NOT EDIT.\nexport {};\n",
      "src/gen2.ts": "/**\n * @generated by supabase\n */\nexport {};\n",
      "src/late.ts": "export const a = 1;\n// @generated\n",
    });
    try {
      const s = scan({ dir: repo.dir, commit: repo.commit("init") });
      const cat = Object.fromEntries(s.inventory.map((f) => [f.path, f.category]));
      expect(cat).toEqual({ "src/Form.tsx": "source", "src/ids.ts": "source", "src/gen.ts": "generated", "src/gen2.ts": "generated", "src/late.ts": "source" });
    } finally {
      repo.cleanup();
    }
  });

  it("F12: a total-size cap stops a scan from reading without limit", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 10; i++) files[`f${i}.ts`] = "x".repeat(100) + "\n";
    const repo = makeRepo(files);
    try {
      repo.commit("init");
      for (const s of [scan({ dir: repo.dir, commit: "HEAD", maxTotalBytes: 505 }), scan({ dir: repo.dir, maxTotalBytes: 505 })]) {
        expect(s.inventory.filter((f) => f.status === "ok").length).toBe(5);
        expect(s.limitations.find((l) => l.kind === "too-large")?.count).toBe(5);
        expect(s.source.dirty).toBe(false);
      }
      expect(scan({ dir: repo.dir, commit: "HEAD", maxTotalBytes: 505 }).source.configHash).not.toBe(scan({ dir: repo.dir, commit: "HEAD" }).source.configHash);
    } finally {
      repo.cleanup();
    }
  });

  it("F13: commit messages can't forge rows, and control characters never reach the terminal", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      repo.commit("innocent\x1b]0;PWNED-TITLE\x07\x1b[2J");
      repo.write({ "b.ts": "export {};\n" });
      repo.commit("part1\x1efakesha\x1fdate\x1fEVIL AUTHOR\x1ffake subject\x1f");
      expect(recentCommits(repo.dir, 10).length).toBe(2);
      const r = cli(["commits", repo.dir]);
      expect(r.code).toBe(0);
      expect(r.out.trim().split("\n").length).toBe(2);
      expect(r.out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
      expect(r.out).not.toContain("EVIL AUTHOR  ");
    } finally {
      repo.cleanup();
    }
  });

  it("F14: conversions follow the metric's own definition of JS and TS application files", () => {
    const entry = (path: string, contentHash = path, lines = 3) => ({
      path, category: (path.startsWith("test/") ? "test" : path.includes(".config.") ? "config" : "source") as "source",
      language: (/\.(ts)$/i.test(path) ? "ts" : /\.tsx$/i.test(path) ? "tsx" : /\.jsx$/i.test(path) ? "jsx" : "js") as "ts",
      context: "unknown" as const, status: "ok" as const, lines, bytes: 10, contentHash,
    });
    const r = makeRepo({ "x.ts": "export {};\n" });
    const base = scan({ dir: r.dir, commit: r.commit("init") });
    r.cleanup();
    const snap = (inventory: ReturnType<typeof entry>[]) => ({ ...base, inventory });
    const conv = (a: ReturnType<typeof entry>[], b: ReturnType<typeof entry>[]) => compareSnapshots(snap(a), snap(b)).files.converted;
    expect(conv([entry("src/Old.JS")], [entry("src/Old.ts")])).toEqual([{ from: "src/Old.JS", to: "src/Old.ts" }]);
    expect(conv([entry("vite.config.js"), entry("test/x.test.js")], [entry("vite.config.ts"), entry("test/x.test.ts")])).toEqual([]);
    expect(conv([entry("src/a.js", "same")], [entry("lib/a.js", "same"), entry("src/a.ts", "new")])).toEqual([]);
    expect(conv([entry("src/a.jsx")], [entry("src/a.ts"), entry("src/a.tsx")])).toEqual([{ from: "src/a.jsx", to: "src/a.tsx" }]);
  });

  it("F16: a tampered snapshot is refused", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    const good = scan({ dir: repo.dir, commit: repo.commit("init") });
    repo.cleanup();
    expect(Snapshot.safeParse(good).success).toBe(true);
    const bad = (mutate: (s: Snapshot) => void) => {
      const s = structuredClone(good);
      mutate(s);
      return Snapshot.safeParse(s).success;
    };
    const f0 = (s: Snapshot) => s.inventory[0]!;
    expect(bad((s) => s.inventory.push(structuredClone(f0(s))))).toBe(false);
    for (const p of ["../../etc/passwd", "/abs/x.ts", "C:\\win\\x.ts", "nul\u0000.ts", "a/./b.ts", "a//b.ts"]) expect(bad((s) => (f0(s).path = p))).toBe(false);
    expect(bad((s) => Object.assign(f0(s), { status: "too-large", lines: 5000 }))).toBe(false);
    expect(bad((s) => (f0(s).contentHash = "not-a-hash"))).toBe(false);
    expect(bad((s) => (s.source.scannedAt = "whenever"))).toBe(false);
    expect(bad((s) => (s.source.repoName = "<script>".repeat(4000)))).toBe(false);
    expect(bad((s) => s.limitations.push({ kind: "excluded", count: 1, examples: ["x".repeat(10_000_000)] }))).toBe(false);
  });

  it("F17: an --out given through a symlinked path to the repository is still excluded", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    const base = tempDir("undergit-link-");
    try {
      repo.commit("init");
      const link = join(base, "link");
      symlinkSync(repo.dir, link);
      const out = join(link, "reports", "r2");
      expect(cli(["scan", link, "--include-untracked", "--out", out]).code).toBe(0);
      const s = scan({ dir: link, includeUntracked: true, outputDirs: [out] });
      expect(s.inventory.map((f) => f.path)).toEqual(["a.ts"]);
      expect(s.source.dirty).toBe(false);
    } finally {
      repo.cleanup();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F18: a scope that isn't a folder of the repository is refused; compare takes --scope", () => {
    const repo = makeRepo({ "src/a.ts": "export {};\n", "x/y/b.ts": "export {};\n" });
    try {
      const sha = repo.commit("init");
      for (const scope of ["srcc", "src/a.ts", "x/./y"]) expect(() => scan({ dir: repo.dir, commit: "HEAD", scope })).toThrow(/scope/i);
      expect(scan({ dir: repo.dir, commit: "HEAD", scope: "x/y" }).inventory.map((f) => f.path)).toEqual(["x/y/b.ts"]);
      const out = tempDir("undergit-cmp-");
      const r = cli(["compare", sha, sha, "--repo", repo.dir, "--scope", "src", "--out", out]);
      expect(r.code).toBe(0);
      expect(JSON.parse(readFileSync(join(out, "compare.json"), "utf8")).compatibility.level).toBe("green");
      rmSync(out, { recursive: true, force: true });
    } finally {
      repo.cleanup();
    }
  });

  it("F19: a git error shows the fatal line, not a warning before it", () => {
    expect(gitErrorLine("warning: lazy fetching disabled\nfatal: bad object abc\n")).toBe("fatal: bad object abc");
    expect(gitErrorLine("warning: x\nsomething odd\n")).toBe("something odd");
  });

  it("F20: GIT_* variables from the caller's environment don't leak into UnderGit's git commands", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    const other = makeRepo({});
    const base = tempDir("undergit-env-");
    try {
      repo.commit("init");
      const env = { ...process.env, GIT_COMMON_DIR: join(other.dir, ".git"), GIT_OBJECT_DIRECTORY: join(other.dir, ".git", "objects") };
      const r = cli(["scan", repo.dir, "--out", join(base, "o")], { env });
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
    } finally {
      repo.cleanup();
      other.cleanup();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("F21: the package's bin points at a file that runs", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const bin = join(ROOT, pkg.bin.undergit);
    expect(existsSync(bin)).toBe(true);
    expect(readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node")).toBe(true);
  });

  it("F22: two scans of one commit are byte-identical apart from scannedAt", () => {
    const repo = makeRepo({ "a.ts": "export {};\n", "b.js": "module.exports = 1;\n" });
    try {
      const sha = repo.commit("init");
      const now = new Date(0);
      expect(JSON.stringify(scan({ dir: repo.dir, commit: sha, now }))).toBe(JSON.stringify(scan({ dir: repo.dir, commit: sha, now })));
      expect(JSON.stringify(scan({ dir: repo.dir, now }).inventory)).toBe(JSON.stringify(scan({ dir: repo.dir, commit: sha, now }).inventory));
    } finally {
      repo.cleanup();
    }
  });
});
