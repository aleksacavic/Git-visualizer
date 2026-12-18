// Every Git the tests run on a fixture goes through one wrapper, `fixtureGit` in test/helpers/repo.ts, with the shared
// fixture environment (Codex review 6 round 15, BR-86 and BR-87): the caller's GIT_* variables, files and hooks left
// out, the file transport alone. A developer's shared hook (`reference-transaction` on `fast-import`, `pre-commit` on
// a commit) or an inherited GIT_DIR can't reach a fixture, and a wrapper that drops its environment can't pass unseen.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { file: string; args: readonly string[]; env?: NodeJS.ProcessEnv }[]);
vi.mock("node:child_process", async (original) => {
  const cp = await original<typeof import("node:child_process")>();
  const execFileSync = ((file: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv }) => {
    calls.push({ file, args, env: options?.env });
    return cp.execFileSync(file, args, options as never);
  }) as typeof cp.execFileSync;
  return { ...cp, execFileSync, default: { ...cp, execFileSync } };
});

const saved: Record<string, string | undefined> = {};
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const k of Object.keys(saved)) delete saved[k];
  calls.length = 0;
});

describe("fixture Git runs with the shared fixture environment (BR-86, BR-87)", () => {
  it("fixtureGit passes Git no caller GIT_* variable, turns hooks off and allows the file transport only", async () => {
    for (const [k, v] of Object.entries({ GIT_DIR: "/nonexistent/elsewhere.git", GIT_CONFIG_PARAMETERS: "'undergit.calleronly'='yes'" })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    vi.resetModules();
    const { fixtureGit, tempDir } = await import("./helpers/repo.ts");
    const dir = tempDir("undergit-fixture-git-");
    fixtureGit(dir, ["init", "-q", "-b", "main"]);
    const git = calls.filter((c) => c.file === "git");
    expect(git.length).toBe(1);
    const env = git[0]!.env!;
    expect(env, "an environment is passed").toBeDefined();
    expect(env.GIT_DIR).toBeUndefined();
    expect(env.GIT_CONFIG_PARAMETERS).toBeUndefined();
    expect([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0]).toEqual(["core.hooksPath", "/dev/null"]);
    expect(env.GIT_ALLOW_PROTOCOL).toBe("file");
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
  });

  it("no test runs Git directly: only the helpers with controlled environments start a git process", () => {
    // The places allowed to start Git themselves, each with its own controlled environment: the fixture helper, the
    // golden builder (a fixed environment from scratch), the sample-generator test helpers and their tests, and the
    // isolation tests, which give Git a caller's settings on purpose.
    const allowed = new Set([
      "helpers/repo.ts", "helpers/sample-git.ts", "golden/cases.ts", "landing-sample-git.test.ts",
      "repo-helper-isolation.test.ts", "fixture-git-calls.test.ts",
    ]);
    const root = import.meta.dirname;
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    const spawnsGit = /\b(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\(\s*["'`]git\b/;
    const offenders = files
      .map((f) => relative(root, join(root, f)).split("\\").join("/"))
      .filter((f) => !allowed.has(f) && spawnsGit.test(readFileSync(join(root, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
