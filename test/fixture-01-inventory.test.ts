// Fixture 01: categories, languages, line counts and the TS/JS conversion metric (spec §4).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { computeMetrics } from "../src/analyse/metrics.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

const dir = join(FIXTURES, "01-mixed-ts-js");
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));

describe("fixture 01: mixed TS/JS", () => {
  let repo: Repo;
  let commitSnap: Snapshot;
  let treeSnap: Snapshot;
  beforeAll(() => {
    repo = makeRepo(readTree(join(dir, "files")));
    const sha = repo.commit("fixture 01");
    commitSnap = scan({ dir: repo.dir, commit: sha });
    treeSnap = scan({ dir: repo.dir });
  });
  afterAll(() => repo.cleanup());

  it("lists exactly the fixture's files, sorted by path", () => {
    const paths = commitSnap.inventory.map((f) => f.path);
    expect(paths).toEqual(Object.keys(expected.files).sort());
    expect([...paths].sort()).toEqual(paths);
  });

  it("classifies every file as expected", () => {
    const byPath = new Map(commitSnap.inventory.map((f) => [f.path, f]));
    for (const [path, want] of Object.entries(expected.files as Record<string, object>)) {
      expect({ path, ...byPath.get(path) }).toMatchObject({ path, ...want });
    }
  });

  it("works out the conversion metric exactly", () => {
    expect(computeMetrics(commitSnap.inventory).conversion).toEqual(expected.conversion);
  });

  it("gives the same inventory from the commit and from the clean working tree", () => {
    expect(treeSnap.inventory).toEqual(commitSnap.inventory);
    expect(treeSnap.source.dirty).toBe(false);
    expect(treeSnap.source.mode).toBe("working-tree");
    expect(commitSnap.source.mode).toBe("commit");
  });

  it("uses git's blob ids as content hashes", () => {
    const main = commitSnap.inventory.find((f) => f.path === "src/main.ts")!;
    expect(main.contentHash).toBe(repo.git("rev-parse", "HEAD:src/main.ts"));
  });
});
