// Compare rules that need findings and facts, built by hand since phase 1 produces none (spec §5).
import { describe, expect, it } from "vitest";
import { compareSnapshots, compatibilityOf } from "../src/compare/compare.ts";
import type { FileEntry, Finding, Snapshot } from "../src/schema.ts";

const file = (path: string, over: Partial<FileEntry> = {}): FileEntry => ({
  path, category: "source", language: "ts", context: "unknown", status: "ok", lines: 1, bytes: 10, contentHash: "h-" + path, ...over,
});

const snap = (over: Partial<Snapshot> = {}, source: Partial<Snapshot["source"]> = {}): Snapshot => ({
  schemaVersion: 1,
  analyser: { version: "0.1.0", rulesetVersion: "1" },
  source: {
    repoId: "root", repoName: "r", mode: "working-tree", commitSha: null, baseCommitSha: "c1", dirty: false,
    includesUntracked: false, scope: ".", configHash: "cfg", scannedAt: "2026-01-01T00:00:00.000Z", ...source,
  },
  inventory: [], facts: [], relationships: [], findings: [], limitations: [], ...over,
});

const finding = (id: string, file: string, status: Finding["status"] = "fail"): Finding => ({
  id, ruleId: id.split(":")[0]!, status, confidence: "high", title: id, refs: [{ type: "file", path: file }],
  relationshipIds: [], evidence: [], unknowns: [],
});

describe("findings across two snapshots", () => {
  it("calls a gone finding resolved only if its file was still analysed", () => {
    const a = snap({ inventory: [file("x.ts"), file("y.ts"), file("z.ts")], findings: [finding("R:x", "x.ts"), finding("R:y", "y.ts"), finding("R:z", "z.ts")] });
    const b = snap({ inventory: [file("x.ts"), file("y.ts", { status: "unparsed" })] }); // z.ts deleted
    const c = compareSnapshots(a, b).findings;
    expect(c.resolved.map((f) => f.id)).toEqual(["R:x"]);
    expect(c.noLongerDetected.map((f) => f.id)).toEqual(["R:y", "R:z"]);
  });

  it("reports new and changed findings", () => {
    const a = snap({ inventory: [file("x.ts")], findings: [finding("R:x", "x.ts", "warn")] });
    const b = snap({ inventory: [file("x.ts")], findings: [finding("R:x", "x.ts", "fail"), finding("R:n", "x.ts")] });
    const c = compareSnapshots(a, b).findings;
    expect(c.new.map((f) => f.id)).toEqual(["R:n"]);
    expect(c.changed.map((x) => [x.before.status, x.after.status])).toEqual([["warn", "fail"]]);
  });

  it("treats a finding resting on no file as no longer detected, never resolved", () => {
    const f = { ...finding("R:x", "x.ts"), refs: [] };
    const c = compareSnapshots(snap({ findings: [f] }), snap()).findings;
    expect(c.noLongerDetected).toHaveLength(1);
    expect(c.resolved).toHaveLength(0);
  });
});

describe("facts across two snapshots", () => {
  it("matches facts by id and ignores evidence that only moved", () => {
    const dep = (version: string, line: number) => ({
      id: "dependency:.:react", kind: "dependency" as const,
      data: { workspace: ".", name: "react", version, dev: false }, evidence: [{ file: "package.json", line }],
    });
    expect(compareSnapshots(snap({ facts: [dep("18", 3)] }), snap({ facts: [dep("18", 9)] })).facts.changed).toEqual([]);
    expect(compareSnapshots(snap({ facts: [dep("18", 3)] }), snap({ facts: [dep("19", 3)] })).facts.changed).toHaveLength(1);
  });
});

describe("compatibility (spec §5)", () => {
  it("is red for different repositories", () => {
    expect(compatibilityOf(snap(), snap({}, { repoId: "other" })).level).toBe("red");
  });
  it("is amber for a different analyser, ruleset, scope, config or mode", () => {
    expect(compatibilityOf(snap(), snap({ analyser: { version: "0.2.0", rulesetVersion: "1" } })).level).toBe("amber");
    expect(compatibilityOf(snap(), snap({ analyser: { version: "0.1.0", rulesetVersion: "2" } })).level).toBe("amber");
    expect(compatibilityOf(snap(), snap({}, { scope: "src", configHash: "x" })).reasons).toHaveLength(1);
    expect(compatibilityOf(snap(), snap({}, { configHash: "x" })).level).toBe("amber");
    expect(compatibilityOf(snap(), snap({}, { mode: "commit", commitSha: "c2", baseCommitSha: null })).level).toBe("amber");
  });
  it("is green for the before/after routine", () => {
    expect(compatibilityOf(snap(), snap({}, { baseCommitSha: "c2", dirty: true }))).toEqual({ level: "green", reasons: [] });
  });
});

describe("file pairing", () => {
  it("never pairs two empty files as a rename, and pairs duplicates deterministically", () => {
    const a = snap({ inventory: [file("a/one.ts", { contentHash: "same" }), file("a/two.ts", { contentHash: "same" }), file("e1.ts", { bytes: 0, contentHash: "empty" })] });
    const b = snap({ inventory: [file("b/one.ts", { contentHash: "same" }), file("b/two.ts", { contentHash: "same" }), file("e2.ts", { bytes: 0, contentHash: "empty" })] });
    const f = compareSnapshots(a, b).files;
    expect(f.renamed).toEqual([{ from: "a/one.ts", to: "b/one.ts" }, { from: "a/two.ts", to: "b/two.ts" }]);
    expect(f.added).toEqual(["e2.ts"]);
    expect(f.removed).toEqual(["e1.ts"]);
  });

  it("does not treat a .d.ts appearing as a conversion", () => {
    const f = compareSnapshots(snap({ inventory: [file("x.js", { language: "js" })] }), snap({ inventory: [file("x.d.ts", { language: "dts" })] })).files;
    expect(f.converted).toEqual([]);
  });
});
