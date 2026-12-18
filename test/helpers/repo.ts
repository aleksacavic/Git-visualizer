// Builds throwaway git repositories for tests, with fixed authors and dates so commits are reproducible.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { gitBinary } from "../../src/node/git.ts";

// The caller's Git settings stay out (Codex review 6 rounds 13 to 16, BR-81, BR-83, BR-84, BR-91): no GIT_* variable is
// passed on, no system file is read, the user file is /dev/null, and HOME and XDG_CONFIG_HOME are /dev/null too
// (nothing is allocated for them), so a hook path, URL rewrite or other setting from the developer's machine can't
// reach a fixture's Git. Hooks are off, and only the file transport is allowed. A fixture may name its author, and
// nothing else. Every fixture Git in the tests runs through `fixtureGit`.
export type Identity = { name?: string; email?: string };

/** The Git environment for test fixtures: the caller's settings left out, hooks off, the file transport alone. */
export function fixtureEnv(identity: Identity = {}): NodeJS.ProcessEnv {
  const name = identity.name ?? "Fixture", email = identity.email ?? "fixture@example.invalid";
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
    GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email,
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", HOME: "/dev/null", XDG_CONFIG_HOME: "/dev/null",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
  };
}

/**
 * Runs Git for a test fixture, always with the shared fixture environment (rounds 15 and 16, BR-86 to BR-91): the one
 * way a test starts Git on a fixture (test/fixture-git-calls.test.ts checks no test starts it otherwise). Git is the
 * one the CLI finds (`gitBinary`: absolute PATH entries only, BR-88), so a relative entry such as `.` can't make the
 * fixture's folder supply a program named `git`.
 */
export function fixtureGit(cwd: string, args: string[], options: { input?: string | Buffer; identity?: Identity } = {}): string {
  return execFileSync(gitBinary(), args, { cwd, env: fixtureEnv(options.identity), input: options.input, encoding: "utf8" }).trim();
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
