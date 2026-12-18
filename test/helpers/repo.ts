// Builds throwaway git repositories for tests, with fixed authors and dates so commits are reproducible.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

// The caller's Git settings stay out (Codex review 6 rounds 13 and 14, BR-81 and BR-83): no GIT_* variable is passed
// on, no system file is read, the user file is /dev/null, and HOME and XDG_CONFIG_HOME are /dev/null too (nothing is
// allocated for them, BR-84), so a hook path, URL rewrite or other setting from the developer's machine can't reach a
// fixture's Git. Hooks are off, and only the file transport is allowed. Every fixture Git in the tests uses this.
/** The Git environment for test fixtures: the caller's settings left out, hooks off, the file transport alone. */
export function fixtureEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
    GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", HOME: "/dev/null", XDG_CONFIG_HOME: "/dev/null",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
    ...extra,
  };
}
const ENV = fixtureEnv();

/**
 * Runs Git for a test fixture, always with the shared fixture environment (round 15, BR-86 and BR-87): the one way
 * a test starts Git on a fixture (test/fixture-git-calls.test.ts checks no test starts it otherwise). `extra` adds
 * settings such as the author; it can't bring the caller's environment back.
 */
export function fixtureGit(
  cwd: string,
  args: string[],
  options: { input?: string | Buffer; extra?: Record<string, string> } = {},
): string {
  return execFileSync("git", args, { cwd, env: fixtureEnv(options.extra), input: options.input, encoding: "utf8" }).trim();
}

export type Repo = {
  dir: string;
  git: (...args: string[]) => string;
  write: (files: Record<string, string | Buffer>) => void;
  commit: (message: string) => string;
  /** Replaces the whole working tree (all tracked files) with `files`, then commits. */
  replaceAndCommit: (files: Record<string, string | Buffer>, message: string) => string;
  cleanup: () => void;
};

export function tempDir(prefix = "undergit-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function makeRepo(files: Record<string, string | Buffer> = {}): Repo {
  const dir = tempDir();
  const git = (...args: string[]) => fixtureGit(dir, args);
  git("init", "-q", "-b", "main");
  const write = (fs: Record<string, string | Buffer>) => {
    for (const [p, c] of Object.entries(fs)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), c);
    }
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const repo: Repo = {
    dir, git, write, commit,
    replaceAndCommit: (fs, message) => {
      const tracked = git("ls-files", "-z").split("\0").filter(Boolean);
      for (const p of tracked) rmSync(join(dir, p), { force: true });
      write(fs);
      return commit(message);
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
  if (Object.keys(files).length) write(files);
  return repo;
}

/** Reads a fixture folder into { relativePath: content }. */
export function readTree(root: string): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p).split("\\").join("/")] = readFileSync(p);
    }
  };
  walk(root);
  return out;
}

export const FIXTURES = join(dirname(new URL(import.meta.url).pathname), "..", "fixtures");
