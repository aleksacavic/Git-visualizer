// Fixture 06: the import graph, cycles, large files, limitations and the project facts (spec §4, §6).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

const dir = join(FIXTURES, "06-import-graph");
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));

describe("fixture 06: import graph", () => {
  let repo: Repo;
  let snap: Snapshot;
  beforeAll(() => {
    repo = makeRepo(readTree(join(dir, "files")));
    snap = scan({ dir: repo.dir, commit: repo.commit("fixture 06") });
  });
  afterAll(() => repo.cleanup());

  it("resolves relative imports, .js → .ts, index files, require() and tsconfig aliases (with extends)", () => {
    const resolved = snap.relationships.filter((r) => r.certainty === "resolved").map((r) => r.id);
    expect(resolved).toEqual(expected.relationships.resolved);
  });

  it("marks a missing module, a missing alias target and non-literal imports as unresolved", () => {
    const unresolved = snap.relationships.filter((r) => r.certainty === "unresolved");
    expect(unresolved.map((r) => r.id)).toEqual(expected.relationships.unresolved);
    for (const r of unresolved) expect(r.to).toBeNull();
  });

  it("leaves out type-only imports, stylesheets and packages", () => {
    const ids = new Set(snap.relationships.map((r) => r.id));
    for (const pair of expected.mustNotImport) expect(ids.has(`imports:${pair}`)).toBe(false);
  });

  it("gives evidence lines but never puts a line number in an id", () => {
    const main = snap.relationships.find((r) => r.id === "imports:src/main.ts:src/lazy.ts");
    expect(main?.evidence).toEqual([{ file: "src/main.ts", line: 10 }]);
    for (const r of snap.relationships) expect(r.id).not.toMatch(/:\d+$/);
  });

  it("finds the 2-file and 3-file cycles, not the lazy import() loop, and the large file", () => {
    expect(snap.findings.map((f) => f.id)).toEqual(expected.findings);
    const three = snap.findings.find((f) => f.id === "CYCLE:src/c.ts,src/d.ts,src/e.ts");
    expect(three).toMatchObject({ status: "warn", ruleId: "CYCLE" });
    expect(three?.relationshipIds).toEqual(["imports:src/c.ts:src/d.ts", "imports:src/d.ts:src/e.ts", "imports:src/e.ts:src/c.ts"]);
  });

  it("records an unparsed file and dynamic imports as limitations, and marks the file unparsed", () => {
    expect(snap.limitations).toEqual(expected.limitations);
    expect(snap.inventory.find((f) => f.path === "src/broken.ts")?.status).toBe("unparsed");
  });

  it("reads dependencies, frameworks, tests, deploy and env files", () => {
    const byId = new Map(snap.facts.map((f) => [f.id, f.data]));
    for (const [id, data] of Object.entries(expected.facts as Record<string, object>)) expect(byId.get(id)).toMatchObject(data);
    // And nothing else: no fact may appear that the fixture doesn't call for.
    expect(snap.facts.map((f) => f.id)).toEqual(expected.allFactIds);
  });

  it("assigns contexts: Vite src/** is browser, tests and stray scripts stay unknown", () => {
    const byPath = new Map(snap.inventory.map((f) => [f.path, f.context]));
    for (const [path, ctx] of Object.entries(expected.contexts)) expect([path, byPath.get(path)]).toEqual([path, ctx]);
  });

  it("keeps every array sorted by id", () => {
    for (const arr of [snap.facts, snap.relationships, snap.findings]) {
      const ids = arr.map((x) => x.id);
      expect(ids).toEqual([...ids].sort());
    }
  });

  it("is deterministic, and a comment above an import does not change any id", () => {
    const again = scan({ dir: repo.dir, commit: repo.git("rev-parse", "HEAD") });
    expect({ ...again, source: null }).toEqual({ ...snap, source: null });
    repo.write({ "src/main.ts": "// a new comment\n" + readFileSync(join(dir, "files/src/main.ts"), "utf8") });
    const moved = scan({ dir: repo.dir, commit: repo.commit("comment") });
    expect(moved.relationships.map((r) => r.id)).toEqual(snap.relationships.map((r) => r.id));
    expect(moved.findings.map((f) => f.id)).toEqual(snap.findings.map((f) => f.id));
  });

  it("the large-file threshold is an option and part of the config hash", () => {
    const sha = repo.git("rev-parse", "HEAD");
    const strict = scan({ dir: repo.dir, commit: sha, largeFileLines: 2 });
    expect(strict.findings.filter((f) => f.ruleId === "LARGE-FILE").length).toBeGreaterThan(1);
    expect(strict.source.configHash).not.toBe(scan({ dir: repo.dir, commit: sha }).source.configHash);
  });
});
