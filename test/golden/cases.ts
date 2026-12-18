// The golden baseline's cases (docs/architecture.md §4 "Two baselines", AR-3): the 8 public fixtures and synthetic
// repositories modelled on the regression tests in test/, each run through the real command line. Nothing here comes
// from a private repository (D-10).
//
// Everything a case builds is deterministic: repositories live in folders with fixed names (the snapshot's
// `repoName`), commits have a fixed author, committer and date (so commit SHAs and `repoId` are the same on every
// machine), symlinks point by relative paths, and no file content holds a temporary path.
import { execFileSync } from "node:child_process";
import { gitBinary } from "../../src/node/git.ts";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FIXTURES, readTree } from "../helpers/repo.ts";

export type Files = Record<string, string | Buffer>;

export type GoldenRepo = {
  dir: string;
  git: (...args: string[]) => string;
  /** Runs git with bytes on stdin (for paths that aren't UTF-8). */
  gitInput: (input: Buffer, ...args: string[]) => string;
  write: (files: Files) => void;
  remove: (path: string) => void;
  symlink: (target: string, path: string) => void;
  commit: (message: string) => string;
  /** Replaces every tracked file with `files`, then commits. */
  replaceAndCommit: (files: Files, message: string) => string;
};

export type Ctx = {
  /** The folder the case builds its repositories in. */
  work: string;
  /** A git repository at <work>/<name>, made with the fixed identity, holding `files` (not committed yet). */
  repo: (name: string, files?: Files) => GoldenRepo;
  /** Runs git with the fixed identity in any folder (clones). */
  git: (cwd: string, ...args: string[]) => string;
  /** Where the CLI writes one run's files: <case>/<sub>/. */
  out: (sub: string) => string;
  /** Runs `undergit <args...> --out <out(sub)>` in the CLI, from `cwd`. */
  cli: (sub: string, args: string[], cwd: string) => Promise<void>;
};

export type GoldenCase = { name: string; variants: string[]; run: (ctx: Ctx) => Promise<void> };

/** git's environment while building: a fixed identity and date, and no user or system config. */
export function gitEnv(home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, "gitconfig"),
    LANG: "C",
    LC_ALL: "C",
    TZ: "UTC",
    GIT_AUTHOR_NAME: "Golden", GIT_AUTHOR_EMAIL: "golden@example.invalid",
    GIT_COMMITTER_NAME: "Golden", GIT_COMMITTER_EMAIL: "golden@example.invalid",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00+00:00", GIT_COMMITTER_DATE: "2026-01-01T00:00:00+00:00",
  };
}

/** git with the building environment; its warnings (line endings…) are not shown. */
export function runGit(cwd: string, env: NodeJS.ProcessEnv, args: string[], input?: Buffer): string {
  return execFileSync(gitBinary(), args, { cwd, env, input, encoding: "utf8", stdio: "pipe" }).trim();
}

export function makeGoldenRepo(dir: string, env: NodeJS.ProcessEnv, files: Files = {}): GoldenRepo {
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => runGit(dir, env, args);
  const gitInput = (input: Buffer, ...args: string[]) => runGit(dir, env, args, input);
  const write = (fs: Files) => {
    for (const [p, c] of Object.entries(fs)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), c);
    }
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "--no-verify", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write(files);
  return {
    dir, git, gitInput, write, commit,
    remove: (p) => rmSync(join(dir, p), { recursive: true, force: true }),
    symlink: (target, p) => {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      symlinkSync(target, join(dir, p));
    },
    replaceAndCommit: (fs, message) => {
      for (const p of git("ls-files", "-z").split("\0").filter(Boolean)) rmSync(join(dir, p), { force: true });
      write(fs);
      return commit(message);
    },
  };
}

const fixture = (name: string, sub = "files") => readTree(join(FIXTURES, name, sub));

const VITE = JSON.stringify({ name: "app", dependencies: { "@supabase/supabase-js": "2.50.0" }, devDependencies: { vite: "7.0.0" } }, null, 2) + "\n";
const CLIENT = 'import { createClient } from "@supabase/supabase-js";\n';
const READS_ORDERS = `${CLIENT}const s = createClient("u", import.meta.env.VITE_SUPABASE_ANON_KEY);\nexport const go = () => s.from("orders").select("*");\n`;
const BOM = "\uFEFF";
const big = (bytes: number, line = "x".repeat(79)) => (line + "\n").repeat(Math.ceil(bytes / (line.length + 1)));

/** A plain commit scan of one stored fixture (01–06). */
function fixtureCommit(name: string): GoldenCase {
  return {
    name: `fixture-${name}`,
    variants: ["commit"],
    run: async (ctx) => {
      const repo = ctx.repo(name, fixture(name));
      repo.commit(name);
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
    },
  };
}

export const CASES: GoldenCase[] = [
  {
    name: "fixture-01-mixed-ts-js",
    variants: ["commit", "working-tree", "compare"],
    run: async (ctx) => {
      const repo = ctx.repo("01-mixed-ts-js", fixture("01-mixed-ts-js"));
      repo.commit("01");
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
      // A dirty working tree: a change, a deletion and an untracked file.
      repo.write({ "src/util.js": "export const util = () => 2;\n", "src/added.ts": 'import { util } from "./util.js";\nexport const added = util();\n' });
      repo.remove("src/legacy/old.jsx");
      await ctx.cli("working-tree", ["scan", ".", "--include-untracked"], repo.dir);
      await ctx.cli("compare-head-to-working-tree", ["compare", "HEAD", join(ctx.out("working-tree"), "snapshot.json"), "--repo", "."], repo.dir);
    },
  },
  fixtureCommit("02-vite-supabase"),
  fixtureCommit("03-next-boundaries"),
  fixtureCommit("04-supabase-migrations"),
  fixtureCommit("05-edge-functions"),
  fixtureCommit("06-import-graph"),
  {
    name: "fixture-07-two-versions",
    variants: ["commit", "compare"],
    run: async (ctx) => {
      const repo = ctx.repo("07-two-versions", fixture("07-two-versions", "v1"));
      const v1 = repo.commit("v1");
      const v2 = repo.replaceAndCommit(fixture("07-two-versions", "v2"), "v2");
      await ctx.cli("v1", ["scan", ".", "--commit", v1], repo.dir);
      await ctx.cli("v2", ["scan", ".", "--commit", v2], repo.dir);
      await ctx.cli("compare-commits", ["compare", v1, v2, "--repo", "."], repo.dir);
      await ctx.cli("compare-snapshots", ["compare", join(ctx.out("v1"), "snapshot.json"), join(ctx.out("v2"), "snapshot.json")], repo.dir);
    },
  },
  {
    // Built as test/fixture-08-hostile.test.ts builds it, with relative paths so nothing depends on where it runs.
    name: "fixture-08-hostile",
    variants: ["commit", "working-tree", "skipped-file", "size-limit", "filtered"],
    run: async (ctx) => {
      const outside = join(ctx.work, "outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret.txt"), "TOP SECRET\n");
      writeFileSync(join(outside, "secret.ts"), "export default 'TOP SECRET';\n");
      writeFileSync(join(outside, "base.json"), JSON.stringify({ compilerOptions: { paths: { "@out/*": ["../outside/*"] } } }));
      const marker = join(outside, "EXECUTED");
      const evil = join(outside, "evil.sh");
      writeFileSync(evil, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 });
      writeFileSync(join(outside, "post-checkout"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
      const repo = ctx.repo("08-hostile", {
        "package.json": JSON.stringify({ name: "hostile", scripts: { postinstall: "touch ../outside/EXECUTED" } }),
        "vite.config.js": 'require("fs").writeFileSync("../outside/EXECUTED", "x");\n',
        "src/broken.ts": "export const = ;{{\n",
        "src/escape.ts": 'import "../../../../../../etc/passwd";\nimport x from "@out/secret";\nexport default x;\n',
        "tsconfig.json": JSON.stringify({ extends: "./../outside/base.json", compilerOptions: { paths: { "@out/*": ["../outside/*"] } } }),
        [`src/"><img src=x onerror=alert(1)>.ts`]: "export {};\n",
        "big.js": Buffer.alloc(1_500_000, "a"),
        ".gitattributes": "* filter=evil\n",
      });
      repo.symlink("../outside/secret.txt", "secret-link.txt");
      repo.symlink("../outside", "outside-dir");
      const sha = repo.commit("hostile");
      repo.git("update-index", "--add", "--cacheinfo", `160000,${sha},vendor-sub`);
      repo.git("commit", "-q", "--no-verify", "-m", "add gitlink");
      repo.git("config", "core.fsmonitor", evil);
      repo.git("config", "filter.evil.clean", evil);
      repo.git("config", "filter.evil.smudge", evil);
      repo.git("config", "core.hooksPath", outside);
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
      await ctx.cli("working-tree", ["scan", ".", "--include-untracked"], repo.dir);
      if (existsSync(marker)) throw new Error("fixture 08: something from the repository ran");
    },
  },
  {
    // audit-phase-2 P2-5 (configs above the scope), audit-phase-3 P3-10 (a migration outside the scope fixes RLS).
    name: "synthetic-scoped",
    variants: ["scoped", "commit", "working-tree", "compare"],
    run: async (ctx) => {
      const repo = ctx.repo("scoped", {
        "tsconfig.json": '{"compilerOptions":{"baseUrl":".","paths":{"@web/*":["apps/web/src/*"]}}}\n',
        "apps/web/package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.50.0" }, devDependencies: { vite: "7.0.0" } }) + "\n",
        "apps/web/src/lib/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
        "apps/web/src/lib/b.ts": 'import { a } from "@web/lib/a";\nexport const b = a;\n',
        "apps/web/src/data.ts": READS_ORDERS,
        "apps/other/x.ts": "export {};\n",
        "supabase/migrations/1.sql": "create table orders (id int);\n",
      });
      const a = repo.commit("a");
      repo.write({ "supabase/migrations/2.sql": "alter table orders enable row level security;\n" });
      const b = repo.commit("b");
      await ctx.cli("scan-a", ["scan", ".", "--commit", a, "--scope", "apps/web"], repo.dir);
      await ctx.cli("compare", ["compare", a, b, "--repo", ".", "--scope", "apps/web"], repo.dir);
      // A change outside the scope doesn't make a scoped working tree dirty.
      repo.write({ "apps/other/x.ts": "export const changed = 1;\n", "apps/other/new.ts": "export {};\n" });
      await ctx.cli("working-tree-scope-src", ["scan", ".", "--scope", "apps/web/src", "--include-untracked"], repo.dir);
    },
  },
  {
    // audit-phase-1 F6 (eol conversion, sparse checkout) and audit-phase-5 (a sparse entry over the size cap).
    name: "synthetic-sparse",
    variants: ["sparse", "working-tree", "size-limit"],
    run: async (ctx) => {
      const origin = ctx.repo("sparse-origin", {
        ".gitattributes": "*.ts text eol=crlf\n",
        "package.json": '{"name":"sparse","devDependencies":{"vite":"7.0.0"}}\n',
        "apps/a/x.ts": 'import { y } from "../b/y";\nexport const a = 1;\nexport const b = y;\n',
        "apps/b/y.ts": "export const y = 1;\n",
        "apps/b/big.txt": big(1_100_000),
      });
      origin.commit("init");
      ctx.git(ctx.work, "clone", "-q", "sparse-origin", "sparse");
      const clone = join(ctx.work, "sparse");
      ctx.git(clone, "sparse-checkout", "set", "apps/a");
      await ctx.cli("working-tree", ["scan", "."], clone);
    },
  },
  {
    // audit-phase-1 F6 (a filter attribute is a limitation, not a change) and audit-phase-3 (an LFS pointer migration).
    name: "synthetic-filtered",
    variants: ["filtered", "commit", "working-tree"],
    run: async (ctx) => {
      const repo = ctx.repo("filtered", {
        ".gitattributes": "*.bin filter=lfs\nsupabase/migrations/2.sql filter=lfs\n",
        "a.bin": "pointer\n",
        "package.json": VITE,
        "src/d.ts": READS_ORDERS,
        "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security;\n",
        "supabase/migrations/2.sql": `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 123\n`,
      });
      repo.commit("init");
      repo.write({ "a.bin": "the real, smudged content\n" });
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
      await ctx.cli("working-tree", ["scan", "."], repo.dir);
    },
  },
  {
    // audit-phase-2 P2-11 (a binary package.json), content.test.ts (git's NUL test).
    name: "synthetic-binary",
    variants: ["binary", "commit"],
    run: async (ctx) => {
      const repo = ctx.repo("binary", {
        "package.json": VITE,
        "apps/web/package.json": '{"a":"\u0000"}',
        "assets/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]),
        "src/blob.ts": "export const a = 1;\u0000\n",
        "src/d.ts": READS_ORDERS,
        "supabase/migrations/1.sql": "create table orders (id int);\u0000\nalter table orders enable row level security;\n",
      });
      repo.commit("init");
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
    },
  },
  {
    // audit-phase-1 F7 (file names that aren't UTF-8), and file contents that aren't UTF-8 in code, SQL and JSON.
    name: "synthetic-invalid-utf8",
    variants: ["invalid-utf8", "commit", "skipped-file"],
    run: async (ctx) => {
      const latin1 = (s: string) => Buffer.from(s, "latin1");
      const repo = ctx.repo("invalid-utf8", {
        "package.json": Buffer.concat([latin1('{"name":"caf\xe9","dependencies":{"@supabase/supabase-js":"2.50.0"},"devDependencies":{"vite":"7.0.0"}}\n')]),
        "src/latin1.ts": latin1("// Caf\xe9 \xff\xfe\nexport const name = 'Caf\xe9';\n"),
        "src/mid.ts": Buffer.concat([Buffer.from('import { name } from "./latin1";\nconst junk = "'), Buffer.from([0xc3, 0x28, 0xa0, 0xa1, 0xf0, 0x28, 0x8c, 0xbc]), Buffer.from('";\nexport const both = [name, junk];\n')]),
        "src/d.ts": READS_ORDERS,
        "supabase/migrations/1.sql": latin1("-- caf\xe9\ncreate table orders (id int);\nalter table orders enable row level security;\n"),
      });
      const blob = repo.git("hash-object", "-w", "src/d.ts");
      repo.commit("init");
      for (const b of [0xff, 0xfe]) {
        const line = Buffer.concat([Buffer.from(`100644 ${blob}\t`), Buffer.from("bad"), Buffer.from([b]), Buffer.from(".ts\n")]);
        repo.gitInput(line, "update-index", "--index-info");
      }
      repo.git("commit", "-q", "--no-verify", "-m", "names");
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
    },
  },
  {
    // audit-phase-2 P2-3 (a package.json with a byte-order mark), and a BOM in code, a tsconfig and a migration.
    name: "synthetic-bom",
    variants: ["bom", "commit", "working-tree"],
    run: async (ctx) => {
      const repo = ctx.repo("bom", {
        "package.json": BOM + '{"dependencies":{"next":"15.0.0","@supabase/supabase-js":"2.50.0"}}\n',
        "tsconfig.json": BOM + '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}\n',
        "app/page.tsx": BOM + 'import { a } from "@/a";\nexport default function Page() { return a; }\n',
        "src/a.ts": BOM + 'import { b } from "@/b";\nexport const a = b;\n',
        "src/b.ts": BOM + 'import { a } from "./a";\nexport const b = () => a;\n',
        "src/d.ts": BOM + `"use client";\n${READS_ORDERS}`,
        "supabase/migrations/1.sql": BOM + "create table orders (id int);\nalter table orders enable row level security;\n",
      });
      repo.commit("init");
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
      await ctx.cli("working-tree", ["scan", "."], repo.dir);
    },
  },
  {
    // fixture 08's size cap, audit-phase-2 P2-11 (a too-large package.json), supabase-units (a too-large migration),
    // and --large-file-lines; compared, the two settings are amber.
    name: "synthetic-size-limit",
    variants: ["size-limit", "commit", "compare"],
    run: async (ctx) => {
      const repo = ctx.repo("size-limit", {
        "package.json": VITE,
        "apps/big/package.json": '{"name":"big"}' + " ".repeat(1_100_000),
        "src/huge.ts": big(1_100_000, `export const x${"0".repeat(60)} = 1; // padding`),
        "src/long.ts": Array.from({ length: 12 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n",
        "src/d.ts": READS_ORDERS,
        "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security;\n" + big(1_100_000, "-- padding"),
      });
      repo.commit("init");
      await ctx.cli("default", ["scan", ".", "--commit", "HEAD"], repo.dir);
      await ctx.cli("large-file-lines-10", ["scan", ".", "--commit", "HEAD", "--large-file-lines", "10"], repo.dir);
      await ctx.cli("compare", ["compare", join(ctx.out("default"), "snapshot.json"), join(ctx.out("large-file-lines-10"), "snapshot.json")], repo.dir);
    },
  },
  {
    // Skipped entries: audit-phase-1 F5 (a tracked file replaced by a symlink or a folder), F8 (a path too long), a
    // backslash in a path, a submodule, a committed symlink, and audit-phase-3 P3-7 (a migration that is a symlink).
    name: "synthetic-skipped",
    variants: ["skipped-file", "commit", "working-tree"],
    run: async (ctx) => {
      const repo = ctx.repo("skipped", {
        "package.json": VITE,
        "src/a.ts": "export {};\n",
        "src/b.ts": "export {};\n",
        "src/c.ts": "export {};\n",
        "src/d.ts": READS_ORDERS,
        "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security; create policy p on orders using (true);\n",
        "db/shared/2.sql": "alter table orders disable row level security;\n",
      });
      repo.symlink("../../db/shared/2.sql", "supabase/migrations/2.sql");
      repo.symlink("src/a.ts", "link-to-a.ts");
      const first = repo.commit("init");
      const blob = repo.git("hash-object", "-w", "src/a.ts");
      const long = Array.from({ length: 30 }, () => "d".repeat(150)).join("/") + "/x.ts";
      repo.git("update-index", "--add", "--cacheinfo", `100644,${blob},${long}`);
      repo.git("update-index", "--add", "--cacheinfo", `100644,${blob},src\\windows.ts`);
      repo.git("update-index", "--add", "--cacheinfo", `160000,${first},vendor/sub`);
      repo.git("commit", "-q", "--no-verify", "-m", "skipped entries");
      await ctx.cli("commit", ["scan", ".", "--commit", "HEAD"], repo.dir);
      repo.remove("src/b.ts");
      repo.symlink("a.ts", "src/b.ts");
      repo.remove("src/c.ts");
      mkdirSync(join(repo.dir, "src/c.ts"));
      await ctx.cli("working-tree", ["scan", "."], repo.dir);
    },
  },
  {
    // audit-phase-1 F9: a shallow clone has no repository id, and the comparison says why (amber). AR-4 changes
    // this reason's wording in a separate commit.
    name: "synthetic-shallow",
    variants: ["commit", "compare"],
    run: async (ctx) => {
      const origin = ctx.repo("shallow-origin", { "src/a.ts": "export const a = 1;\n", "package.json": '{"name":"shallow"}\n' });
      const first = origin.commit("first");
      origin.write({ "src/b.ts": "export const b = 2;\n" });
      origin.commit("second");
      ctx.git(ctx.work, "clone", "-q", "--depth", "1", "file://" + origin.dir, "shallow");
      const shallow = join(ctx.work, "shallow");
      await ctx.cli("shallow", ["scan", ".", "--commit", "HEAD"], shallow);
      await ctx.cli("compare", ["compare", first, join(ctx.out("shallow"), "snapshot.json"), "--repo", "."], origin.dir);
    },
  },
  {
    // Two unrelated repositories: red, compared only with --allow-unrelated.
    name: "synthetic-unrelated",
    variants: ["commit", "compare"],
    run: async (ctx) => {
      const left = ctx.repo("left", { "src/a.ts": "export const a = 1;\n" });
      left.commit("left");
      const right = ctx.repo("right", { "src/a.js": "export const a = 1;\n", "src/b.ts": "export const b = 2;\n" });
      right.commit("right");
      await ctx.cli("right", ["scan", ".", "--commit", "HEAD"], right.dir);
      await ctx.cli("compare", ["compare", "HEAD", join(ctx.out("right"), "snapshot.json"), "--repo", ".", "--allow-unrelated"], left.dir);
    },
  },
];
