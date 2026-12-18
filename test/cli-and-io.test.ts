// The command line end to end, and reading snapshots back (spec §2; AGENTS.md P1: snapshots validate).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli.ts";
import { readSnapshot } from "../src/io.ts";
import { FIXTURES, makeRepo, readTree, tempDir, type Repo } from "./helpers/repo.ts";

describe("UnderGit CLI", () => {
  let repo: Repo;
  let v1: string, v2: string;
  let out: string;
  beforeAll(() => {
    repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    v1 = repo.commit("v1");
    v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "v2");
    out = tempDir("undergit-out-");
  });
  afterAll(() => repo.cleanup());

  const run = (...args: string[]) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const code = main(args);
      return { code, stdout: log.mock.calls.join("\n"), stderr: err.mock.calls.join("\n") };
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  };

  it("scans into --out and writes a valid snapshot", () => {
    const r = run("scan", repo.dir, "--out", join(out, "before"));
    expect(r.code).toBe(0);
    const s = readSnapshot(join(out, "before", "snapshot.json"));
    expect(s.source.baseCommitSha).toBe(v2);
  });

  it("compares two commits directly", () => {
    const r = run("compare", v1, v2, "--repo", repo.dir, "--out", join(out, "cmp"));
    expect(r.code).toBe(0);
    const cmp = JSON.parse(readFileSync(join(out, "cmp", "compare.json"), "utf8"));
    expect(cmp.files.converted).toEqual([{ from: "src/a.js", to: "src/a.ts" }]);
    expect(existsSync(join(out, "cmp", "a.snapshot.json"))).toBe(true);
    expect(r.stdout).toContain("1 converted JS→TS");
  });

  it("compares a snapshot file with a commit", () => {
    run("scan", repo.dir, "--commit", v1, "--out", join(out, "v1"));
    const r = run("compare", join(out, "v1", "snapshot.json"), v2, "--repo", repo.dir, "--out", join(out, "mixed"));
    expect(r.code).toBe(0);
  });

  it("refuses snapshots of unrelated repositories unless told to go ahead", () => {
    const other = makeRepo({ "x.ts": "export {};\n" });
    other.commit("other");
    run("scan", other.dir, "--out", join(out, "other"));
    const a = join(out, "before", "snapshot.json"), b = join(out, "other", "snapshot.json");
    expect(run("compare", a, b, "--out", join(out, "red")).code).toBe(1);
    expect(run("compare", a, b, "--out", join(out, "red2"), "--allow-unrelated").code).toBe(0);
    other.cleanup();
  });

  it("lists recent commits", () => {
    const r = run("commits", repo.dir, "--count", "5");
    expect(r.stdout).toContain(v2.slice(0, 7));
    expect(r.stdout).toContain(v1.slice(0, 7));
  });

  it("explains a usage mistake with exit code 2", () => {
    expect(run("scan", "--bogus").code).toBe(2);
    expect(run("compare", "only-one").code).toBe(2);
    expect(run("nope").code).toBe(2);
  });
});

describe("readSnapshot", () => {
  const dir = tempDir("undergit-io-");
  const write = (name: string, value: unknown) => {
    const p = join(dir, name);
    writeFileSync(p, typeof value === "string" ? value : JSON.stringify(value));
    return p;
  };
  it("refuses a file that is not JSON, has another schema version, or carries unknown fields", () => {
    expect(() => readSnapshot(write("bad.json", "{nope"))).toThrow(/not valid JSON/);
    expect(() => readSnapshot(write("v2.json", { schemaVersion: 2 }))).toThrow(/schema 2/);
    const repo = makeRepo({ "a.ts": "export {};\n" });
    repo.commit("x");
    const tmp = tempDir();
    main(["scan", repo.dir, "--out", tmp]);
    const good = JSON.parse(readFileSync(join(tmp, "snapshot.json"), "utf8"));
    expect(readSnapshot(write("good.json", good)).inventory).toHaveLength(1);
    expect(() => readSnapshot(write("extra.json", { ...good, injected: "<script>" }))).toThrow(/not a valid UnderGit snapshot/);
    repo.cleanup();
  });
});
