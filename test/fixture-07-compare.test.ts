// Fixture 07: two versions of one repository, scanned and compared (spec §5). Phase 1's "done when".
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

const dir = join(FIXTURES, "07-two-versions");
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));

describe("fixture 07: two versions", () => {
  let repo: Repo;
  let v1: string, v2: string;
  let a: Snapshot, b: Snapshot;
  beforeAll(() => {
    repo = makeRepo(readTree(join(dir, "v1")));
    v1 = repo.commit("v1");
    v2 = repo.replaceAndCommit(readTree(join(dir, "v2")), "v2");
    a = scan({ dir: repo.dir, commit: v1 });
    b = scan({ dir: repo.dir, commit: v2 });
  });
  afterAll(() => repo.cleanup());

  it("finds exactly the expected file changes", () => {
    expect(compareSnapshots(a, b).files).toEqual(expected.files);
  });

  it("reports the conversion progress on both sides", () => {
    const c = compareSnapshots(a, b);
    expect(c.metrics.a.conversion).toMatchObject(expected.conversion.a);
    expect(c.metrics.b.conversion).toMatchObject(expected.conversion.b);
  });

  it("calls two scans of the same repository with the same options compatible", () => {
    expect(compareSnapshots(a, b).compatibility).toEqual({ level: expected.compatibility, reasons: [] });
  });

  it("identifies the repository by its first commit, the same in both snapshots", () => {
    expect(a.source.repoId).toBe(v1);
    expect(b.source.repoId).toBe(v1);
  });

  it("is deterministic: two scans of one commit are identical apart from scannedAt", () => {
    const again = scan({ dir: repo.dir, commit: v2, now: new Date(0) });
    expect({ ...again, source: { ...again.source, scannedAt: "" } }).toEqual({ ...b, source: { ...b.source, scannedAt: "" } });
  });

  it("reports the dependency change (react 18.3.1 → 19.2.0) as a changed fact", () => {
    const c = compareSnapshots(a, b);
    const changed = c.facts.changed.map((x) => [x.before.id, (x.before.data as { version: string }).version, (x.after.data as { version: string }).version]);
    expect(changed).toEqual(expected.factsChanged);
  });

  it("shows the new unguarded .from() in browser code as new facts and a new SB-RLS-BROWSER finding", () => {
    const c = compareSnapshots(a, b);
    expect(c.facts.added.map((f) => f.id)).toEqual(expected.factsAdded);
    expect(c.findings.new.map((f) => f.id)).toEqual(expected.findings.new);
  });

  it("tells a fixed cycle (resolved) from one whose file is gone (no longer detected)", () => {
    const c = compareSnapshots(a, b);
    expect(c.findings.resolved.map((f) => f.id)).toEqual(expected.findings.resolved);
    expect(c.findings.noLongerDetected.map((f) => f.id)).toEqual(expected.findings.noLongerDetected);
    expect(c.findings.changed).toEqual(expected.findings.changed);
  });

  it("compares a snapshot with itself as no change", () => {
    const c = compareSnapshots(b, b);
    expect(c.files).toEqual({ added: [], removed: [], modified: [], renamed: [], converted: [] });
  });
});
