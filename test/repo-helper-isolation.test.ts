// Fixture repositories ignore the caller's Git settings (Codex review 6 round 13, BR-81): a hook path, a global or
// system file, or any GIT_* variable in the environment that runs the tests must not reach `makeRepo`'s Git. A shared
// hook that contacts a server could otherwise make an ordinary `npm test` reach the network before any guard runs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "./helpers/repo.ts";

/** `makeRepo`, loaded afresh after the caller's settings are in place, as a developer's shell would supply them. */
async function freshMakeRepo() {
  return (await fresh()).makeRepo;
}
async function fresh() {
  vi.resetModules();
  return await import("./helpers/repo.ts");
}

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
});

/** A hooks folder whose pre-commit hook leaves a marker file: proof that the caller's hook path reached Git. */
function hooks() {
  const dir = tempDir("undergit-hooks-");
  temps.push(dir);
  const marker = join(dir, "ran");
  mkdirSync(join(dir, "hooks"));
  writeFileSync(join(dir, "hooks", "pre-commit"), `#!/bin/sh\ntouch '${marker}'\n`);
  chmodSync(join(dir, "hooks", "pre-commit"), 0o755);
  return { path: join(dir, "hooks"), marker, dir };
}

describe("test fixture repositories ignore the caller's Git configuration (BR-81)", () => {
  it("a hook path passed in the environment (GIT_CONFIG_COUNT) does not run on a fixture commit", async () => {
    const h = hooks();
    setEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: h.path });
    const repo = (await freshMakeRepo())({ "a.ts": "export const a = 1;\n" });
    temps.push(repo.dir);
    repo.commit("fixture");
    expect(existsSync(h.marker)).toBe(false);
  });

  it("a hook path in the caller's global file (GIT_CONFIG_GLOBAL) does not run on a fixture commit", async () => {
    const h = hooks();
    const global = join(h.dir, "gitconfig");
    writeFileSync(global, `[core]\n\thooksPath = ${h.path}\n`);
    setEnv({ GIT_CONFIG_GLOBAL: global });
    const repo = (await freshMakeRepo())({ "a.ts": "export const a = 1;\n" });
    temps.push(repo.dir);
    repo.commit("fixture");
    expect(existsSync(h.marker)).toBe(false);
  });

  it("the fixture's Git reads no configuration file but its own repository's", async () => {
    const h = hooks();
    setEnv({ GIT_CONFIG_GLOBAL: join(h.dir, "gitconfig") });
    writeFileSync(join(h.dir, "gitconfig"), "[user]\n\tname = Caller\n");
    const repo = (await freshMakeRepo())();
    temps.push(repo.dir);
    const scopes = repo.git("config", "--list", "--show-scope").split("\n").filter(Boolean).map((l) => l.split("\t")[0]);
    expect([...new Set(scopes)].filter((s) => s !== "local" && s !== "command")).toEqual([]);
  });

  it("BR-85: a setting only the caller's environment carries can't be read by a fixture's Git", async () => {
    // Through GIT_CONFIG_PARAMETERS (what `git -c` hands down): the fixture's own settings can't overwrite or mask it.
    setEnv({ GIT_CONFIG_PARAMETERS: "'undergit.calleronly'='yes'" });
    const repo = (await freshMakeRepo())();
    temps.push(repo.dir);
    expect(() => repo.git("config", "--get", "undergit.callerOnly")).toThrow();
  });

  it("BR-84: the helper allocates no home folder for fixture Git, so loading it leaves nothing behind", async () => {
    const { HOME, XDG_CONFIG_HOME } = (await fresh()).fixtureEnv();
    for (const p of [HOME, XDG_CONFIG_HOME]) expect(existsSync(p!) && statSync(p!).isDirectory(), p).toBe(false);
  });

  it("BR-83: the shared fixture environment drops the caller's Git settings, turns hooks off and allows the file transport only", async () => {
    setEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.https://127.0.0.1:9/.insteadOf", GIT_CONFIG_VALUE_0: "file:///" });
    const env = (await fresh()).fixtureEnv();
    expect(Object.keys(env).filter((k) => k.startsWith("GIT_CONFIG_KEY") || k === "GIT_DIR")).toEqual(["GIT_CONFIG_KEY_0"]);
    expect(env.GIT_CONFIG_KEY_0).toBe("core.hooksPath");
    expect(env.GIT_ALLOW_PROTOCOL).toBe("file");
    // The caller's rewrite of file:// to a network address can't reach it: looked up only, nothing connects.
    expect(execFileSync("git", ["ls-remote", "--get-url", "file:///x"], { env, cwd: tmpdir(), encoding: "utf8" }).trim()).toBe("file:///x");
  });

  it("BR-83: the audit suites build their fixtures' Git environment from the shared one, never from the caller's", () => {
    for (const f of ["audit-phase-1.test.ts", "audit-phase-4.test.ts"]) {
      const src = readFileSync(join(import.meta.dirname, f), "utf8");
      expect(src, f).toMatch(/fixtureEnv\(/);
      expect(src, f).not.toMatch(/GIT_AUTHOR_NAME[^\n]*\.\.\.process\.env|\.\.\.process\.env,\s*\n?\s*GIT_AUTHOR_NAME/);
    }
  });
});
