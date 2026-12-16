// Working-tree scans, scope, output folders and limits (spec §2).
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

let repo: Repo;
afterEach(() => repo?.cleanup());

const base = { "src/a.ts": "export const a = 1;\n", "src/b.js": "export const b = 2;\n", "docs/x.md": "# x\n" };

describe("working tree", () => {
  it("is clean right after a commit", () => {
    repo = makeRepo(base);
    repo.commit("init");
    expect(scan({ dir: repo.dir }).source.dirty).toBe(false);
  });

  it("is dirty when a tracked file changes, and records the base commit", () => {
    repo = makeRepo(base);
    const sha = repo.commit("init");
    writeFileSync(join(repo.dir, "src/a.ts"), "export const a = 2;\n");
    const s = scan({ dir: repo.dir });
    expect(s.source).toMatchObject({ dirty: true, mode: "working-tree", baseCommitSha: sha, commitSha: null });
  });

  it("is dirty when a tracked file is deleted, and leaves it out", () => {
    repo = makeRepo(base);
    repo.commit("init");
    rmSync(join(repo.dir, "src/b.js"));
    const s = scan({ dir: repo.dir });
    expect(s.source.dirty).toBe(true);
    expect(s.inventory.map((f) => f.path)).toEqual(["docs/x.md", "src/a.ts"]);
  });

  it("includes untracked files only when asked, and then counts as dirty", () => {
    repo = makeRepo(base);
    repo.commit("init");
    writeFileSync(join(repo.dir, "src/new.ts"), "export {};\n");
    const without = scan({ dir: repo.dir });
    expect(without.inventory.map((f) => f.path)).not.toContain("src/new.ts");
    expect(without.source).toMatchObject({ dirty: false, includesUntracked: false });
    const withIt = scan({ dir: repo.dir, includeUntracked: true });
    expect(withIt.inventory.map((f) => f.path)).toContain("src/new.ts");
    expect(withIt.source).toMatchObject({ dirty: true, includesUntracked: true });
  });

  it("ignores changes outside the scope when deciding dirty", () => {
    repo = makeRepo(base);
    repo.commit("init");
    writeFileSync(join(repo.dir, "docs/x.md"), "# changed\n");
    const s = scan({ dir: repo.dir, scope: "src" });
    expect(s.source).toMatchObject({ dirty: false, scope: "src" });
    expect(s.inventory.map((f) => f.path)).toEqual(["src/a.ts", "src/b.js"]);
  });

  it("refuses a repository with no commits", () => {
    repo = makeRepo(base);
    expect(() => scan({ dir: repo.dir })).toThrow(/no commits/);
  });
});

describe("scope, outputs and limits", () => {
  it("rejects a scope that leaves the repository", () => {
    repo = makeRepo(base);
    repo.commit("init");
    expect(() => scan({ dir: repo.dir, scope: "../x" })).toThrow(/inside the repository/);
    expect(() => scan({ dir: repo.dir, scope: "/etc" })).toThrow(/inside the repository/);
  });

  it("leaves out .undergit/ and any output folder inside the repository", () => {
    repo = makeRepo(base);
    repo.commit("init");
    for (const d of [".undergit/old", "reports/run1"]) {
      mkdirSync(join(repo.dir, d), { recursive: true });
      writeFileSync(join(repo.dir, d, "snapshot.json"), "{}");
    }
    const s = scan({ dir: repo.dir, includeUntracked: true, outputDirs: [join(repo.dir, "reports/run1")] });
    expect(s.inventory.map((f) => f.path)).toEqual(["docs/x.md", "src/a.ts", "src/b.js"]);
  });

  it("records files past the file limit as excluded", () => {
    repo = makeRepo(base);
    const sha = repo.commit("init");
    const s = scan({ dir: repo.dir, commit: sha, maxFiles: 2 });
    expect(s.inventory.map((f) => f.path)).toEqual(["docs/x.md", "src/a.ts"]);
    expect(s.limitations).toEqual([{ kind: "excluded", count: 1, examples: ["src/b.js"] }]);
  });

  it("gives a different configHash when options change what is seen", () => {
    repo = makeRepo(base);
    const sha = repo.commit("init");
    const a = scan({ dir: repo.dir, commit: sha });
    const b = scan({ dir: repo.dir, commit: sha, maxFileBytes: 10 });
    const c = scan({ dir: repo.dir, commit: sha, outputDirs: [join(repo.dir, "elsewhere")] });
    expect(a.source.configHash).not.toBe(b.source.configHash);
    expect(a.source.configHash).toBe(c.source.configHash);
  });

  it("refuses a commit argument that looks like an option", () => {
    repo = makeRepo(base);
    repo.commit("init");
    expect(() => scan({ dir: repo.dir, commit: "--output=/tmp/x" })).toThrow(/Not a commit/);
  });
});
