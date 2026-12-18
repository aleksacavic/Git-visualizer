// Every Git the tests run on a fixture goes through one wrapper, `fixtureGit` in test/helpers/repo.ts, with the shared
// fixture environment (Codex review 6 rounds 15 and 16, BR-86 to BR-91): the caller's GIT_* variables, files and hooks
// left out, the file transport alone, and Git found at an absolute path, never through a relative PATH entry. A
// developer's shared hook or an inherited GIT_DIR can't reach a fixture, and a wrapper that drops its environment, or
// a test that starts Git some other way, can't pass unseen.
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitSpawns } from "./helpers/spawn-guard.ts";

/** When set, `execFileSync` only records what it is given and returns an empty result: nothing is started. */
const record = vi.hoisted(() => ({ on: false, calls: [] as { file: string; args: readonly string[]; env?: NodeJS.ProcessEnv }[] }));
vi.mock("node:child_process", async (original) => {
  const cp = await original<typeof import("node:child_process")>();
  const execFileSync = ((file: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv }) => {
    if (!record.on) return cp.execFileSync(file, args, options as never);
    record.calls.push({ file, args, env: options?.env });
    return "";
  }) as typeof cp.execFileSync;
  return { ...cp, execFileSync, default: { ...cp, execFileSync } };
});

const saved: Record<string, string | undefined> = {};
const temps: string[] = [];
function setEnv(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) {
    if (!(k in saved)) saved[k] = process.env[k];
    process.env[k] = v;
  }
}
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const k of Object.keys(saved)) delete saved[k];
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true });
  record.on = false;
  record.calls.length = 0;
});
async function fresh() {
  vi.resetModules();
  return await import("./helpers/repo.ts");
}

describe("fixture Git runs with the shared fixture environment (BR-86, BR-87, BR-89, BR-91)", () => {
  it("fixtureGit passes Git no caller GIT_* variable, turns hooks off and allows the file transport only", async () => {
    setEnv({ GIT_DIR: "/nonexistent/elsewhere.git", GIT_CONFIG_PARAMETERS: "'undergit.calleronly'='yes'" });
    const { fixtureGit } = await fresh();
    record.on = true; // BR-89: nothing is started, so nothing is left behind and a broken wrapper can't touch GIT_DIR
    fixtureGit("/nonexistent/placeholder", ["init", "-q", "-b", "main"]);
    expect(record.calls.length).toBe(1);
    const env = record.calls[0]!.env!;
    expect(env, "an environment is passed").toBeDefined();
    expect(env.GIT_DIR).toBeUndefined();
    expect(env.GIT_CONFIG_PARAMETERS).toBeUndefined();
    expect([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0]).toEqual(["core.hooksPath", "/dev/null"]);
    expect(env.GIT_ALLOW_PROTOCOL).toBe("file");
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
  });

  it("BR-91: a fixture can name its author, but can't bring the caller's environment back", async () => {
    setEnv({ GIT_DIR: "/nonexistent/elsewhere.git" });
    const { fixtureEnv } = await fresh();
    // The caller's environment first, then the identity, so a caller's own `name` or `email` can't change the expected author (BR-94).
    const env = fixtureEnv({ ...({ GIT_DIR: "/x", ...process.env } as object), name: "F", email: "f@example.invalid" });
    expect(env.GIT_DIR).toBeUndefined();
    expect([env.GIT_AUTHOR_NAME, env.GIT_COMMITTER_EMAIL]).toEqual(["F", "f@example.invalid"]);
    expect(env.GIT_CONFIG_KEY_0).toBe("core.hooksPath");
  });

  it("BR-88: Git is found at an absolute path, never through a relative PATH entry such as `.`", async () => {
    const { fixtureGit, tempDir } = await fresh();
    const dir = tempDir("undergit-relative-path-");
    temps.push(dir);
    const marker = join(dir, "ran");
    writeFileSync(join(dir, "git"), `#!/bin/sh\ntouch '${marker}'\necho fake\n`);
    chmodSync(join(dir, "git"), 0o755);
    setEnv({ PATH: `.:${process.env.PATH ?? ""}` });
    expect(fixtureGit(dir, ["--version"])).toMatch(/^git version /);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("Git is never looked up through a relative PATH entry (BR-88, BR-92)", () => {
  it("BR-92: the sample generator runs the installed Git, not a program named `git` in the repository it is given", async () => {
    const { tempDir } = await fresh();
    const dir = tempDir("undergit-relative-path-gen-");
    temps.push(dir);
    const marker = join(dir, "ran");
    writeFileSync(join(dir, "git"), `#!/bin/sh\ntouch '${marker}'\necho fake\n`);
    chmodSync(join(dir, "git"), 0o755);
    setEnv({ PATH: `.:${process.env.PATH ?? ""}` });
    vi.resetModules();
    const { readSampleTree } = await import("../src/web/build/sample-bundle.ts");
    expect(() => readSampleTree("HEAD", dir)).toThrow(); // not a repository: the real Git says so
    expect(existsSync(marker)).toBe(false);
  });
});

describe("no test starts Git except through the controlled helpers (BR-86, BR-90, BR-92, BR-93)", () => {
  const sample = (body: string) => gitSpawns(body, "sample.ts");

  it("the guard sees Git started with a space before the call, through an alias, a namespace, a variable or a shell", () => {
    expect(sample('import { execFileSync } from "node:child_process";\nexecFileSync ("git", ["init"]);')).toHaveLength(1);
    expect(sample('import { execFileSync as run } from "node:child_process";\nrun("git", ["init"]);')).toHaveLength(1);
    expect(sample('import * as cp from "node:child_process";\ncp.spawnSync("git", ["init"]);')).toHaveLength(1);
    expect(sample('import cp from "child_process";\ncp.execFileSync(`git`, []);')).toHaveLength(1);
    expect(sample('import { spawnSync } from "node:child_process";\nconst g = "git";\nspawnSync(g, ["init"]);')).toHaveLength(1);
    expect(sample('import { execFileSync } from "node:child_process";\nexecFileSync("sh", ["-c", "git init"]);')).toHaveLength(1);
    expect(sample('import { execSync } from "node:child_process";\nexecSync("git init");')).toHaveLength(1);
    expect(sample('const cp = require("node:child_process");\ncp.execFileSync("git", []);')).toHaveLength(1);
    // Round 17 (BR-93): a dynamic import, element access, and a shell command line other than Git discovery.
    expect(sample('const { execFileSync } = await import("node:child_process");\nexecFileSync("git", ["--version"]);')).toHaveLength(1);
    expect(sample('const cp = await import("node:child_process");\ncp.execFileSync("git", []);')).toHaveLength(1);
    expect(sample('import * as cp from "node:child_process";\ncp["execFileSync"]("git", []);')).toHaveLength(1);
    expect(sample('import { execSync } from "node:child_process";\nexecSync("command git --version");')).toHaveLength(1);
    expect(sample('import { execFileSync } from "node:child_process";\nexecFileSync("sh", ["-c", "ls"]);')).toHaveLength(1);
  });

  it("the guard lets other programs through", () => {
    expect(sample('import { execFileSync, spawnSync } from "node:child_process";\nexecFileSync("find", ["."]);\nspawnSync(process.execPath, ["cli.ts"]);\nexecFileSync("sh", ["-c", "command -v git"]);')).toEqual([]);
  });

  it("even where starting Git is allowed, it must be `gitBinary()`, never `git` looked up through PATH (BR-92)", () => {
    expect(gitSpawns('import { execFileSync } from "node:child_process";\nexecFileSync("git", []);', "x.ts", { allowGit: true })).toHaveLength(1);
    expect(gitSpawns('import { execFileSync } from "node:child_process";\nimport { gitBinary } from "./git.ts";\nexecFileSync(gitBinary(), []);', "x.ts", { allowGit: true })).toEqual([]);
    expect(gitSpawns('import { execFileSync } from "node:child_process";\nimport { gitBinary } from "./git.ts";\nexecFileSync(gitBinary(), []);', "x.ts")).toHaveLength(1);
  });

  it("no source file starts `git` through PATH: the CLI, the build scripts and the sample generator use `gitBinary()`", () => {
    const src = join(import.meta.dirname, "..", "src");
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(ts|js)$/.test(f));
    // Reviewed exception: the CLI's browser opener starts `open`, `explorer.exe` or `xdg-open`, found by `findProgram`
    // (absolute PATH entries only), so its program is a variable the guard can't read. It never starts Git.
    const reviewed = new Set(["src/node/open.ts: execFile with a program the guard can't read"]);
    const offenders = files
      .flatMap((f) => gitSpawns(readFileSync(join(src, f), "utf8"), `src/${f}`, { allowGit: true }))
      .filter((o) => !reviewed.has(o.replace(/:\d+:/, ":")));
    expect(offenders).toEqual([]);
  });

  it("no test file starts Git itself: only the helpers with controlled environments do", () => {
    // The places allowed to start Git themselves, each with its own controlled environment: the fixture helper, the
    // golden builder (a fixed environment from scratch), the sample-generator test helpers and their tests, and the
    // isolation tests, which give Git a caller's settings on purpose.
    const allowed = new Set([
      "helpers/repo.ts", "helpers/sample-git.ts", "golden/cases.ts", "landing-sample-git.test.ts", "repo-helper-isolation.test.ts",
    ]);
    const root = import.meta.dirname;
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    const offenders = files
      .map((f) => relative(root, join(root, f)).split("\\").join("/"))
      .flatMap((f) => gitSpawns(readFileSync(join(root, f), "utf8"), f, { allowGit: allowed.has(f) }));
    expect(offenders).toEqual([]);
  });
});
