// Fixture 08: a repository that tries to make the scanner read outside it, run its code or choke (AGENTS.md P0).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { computeMetrics } from "../src/analyse/metrics.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import { renderReport } from "../src/report/report.ts";
import { renderCompare } from "../src/report/compare-page.ts";
import { expectSafe } from "./helpers/html-safety.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, tempDir, type Repo } from "./helpers/repo.ts";

const MARKUP_NAME = `src/"><img src=x onerror=alert(1)>.ts`;

describe("fixture 08: hostile repository", () => {
  let repo: Repo;
  let outside: string;
  let marker: string;
  let commitSnap: Snapshot;
  let treeSnap: Snapshot;

  beforeAll(() => {
    outside = tempDir("undergit-outside-");
    writeFileSync(join(outside, "secret.txt"), "TOP SECRET\n");
    marker = join(outside, "EXECUTED");
    const evil = join(outside, "evil.sh");
    writeFileSync(evil, `#!/bin/sh\ntouch "${marker}"\ncat\n`);
    chmodSync(evil, 0o755);

    repo = makeRepo({
      "package.json": JSON.stringify({ name: "hostile", scripts: { postinstall: `touch ${marker}` } }),
      "vite.config.js": `require("fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`,
      "src/broken.ts": "export const = ;{{\n",
      "src/escape.ts": `import "../../../../../../etc/passwd";\nimport x from "@out/secret";\nexport default x;\n`,
      "tsconfig.json": "{}", // replaced below, once the outside folder's relative path is known
      [MARKUP_NAME]: "export {};\n",
      "big.js": Buffer.alloc(1_500_000, "a"),
      ".gitattributes": "* filter=evil\n",
    });
    // A config that extends, and aliases into, a real folder outside the repository.
    const out = relative(repo.dir, outside);
    writeFileSync(join(outside, "base.json"), JSON.stringify({ compilerOptions: { paths: { "@out/*": [`${out}/*`] } } }));
    writeFileSync(join(outside, "secret.ts"), "export default 'TOP SECRET';\n");
    repo.write({ "tsconfig.json": JSON.stringify({ extends: `./${out}/base.json`, compilerOptions: { paths: { "@out/*": [`${out}/*`] } } }) });
    symlinkSync(join(outside, "secret.txt"), join(repo.dir, "secret-link.txt"));
    symlinkSync(outside, join(repo.dir, "outside-dir"));
    const sha = repo.commit("hostile");
    // A submodule entry, without a real submodule behind it.
    repo.git("update-index", "--add", "--cacheinfo", `160000,${sha},vendor-sub`);
    repo.git("commit", "-q", "-m", "add gitlink");
    // Config that would run evil.sh if UnderGit let git use it.
    repo.git("config", "core.fsmonitor", evil);
    repo.git("config", "filter.evil.clean", evil);
    repo.git("config", "filter.evil.smudge", evil);
    repo.git("config", "core.hooksPath", outside);
    writeFileSync(join(outside, "post-checkout"), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });

    const head = repo.git("rev-parse", "HEAD");
    commitSnap = scan({ dir: repo.dir, commit: head });
    treeSnap = scan({ dir: repo.dir, includeUntracked: true });
  });
  afterAll(() => repo.cleanup());

  it("never executes anything from the repository or its git config", () => {
    expect(existsSync(marker)).toBe(false);
  });

  it("skips symlinks instead of following them out of the repository", () => {
    for (const s of [commitSnap, treeSnap]) {
      const paths = s.inventory.map((f) => f.path);
      expect(paths).not.toContain("secret-link.txt");
      expect(paths.some((p) => p.startsWith("outside-dir"))).toBe(false);
      expect(JSON.stringify(s)).not.toContain("TOP SECRET");
      expect(s.limitations.find((l) => l.kind === "symlink-skipped")?.examples).toEqual(["outside-dir", "secret-link.txt"]);
    }
  });

  it("does not read files over the size cap, but still lists and hashes them", () => {
    for (const s of [commitSnap, treeSnap]) {
      const big = s.inventory.find((f) => f.path === "big.js")!;
      expect(big).toMatchObject({ status: "too-large", lines: 0, bytes: 1_500_000 });
      // In the commit, the blob id. In the working tree every file falls under `filter=evil`, which UnderGit never
      // runs, so what git would store is unknown: no hash, and a "filtered" limitation.
      if (s === commitSnap) expect(big.contentHash).toBe(repo.git("rev-parse", "HEAD:big.js"));
      else {
        expect(big.contentHash).toBeNull();
        expect(s.limitations.find((l) => l.kind === "filtered")?.examples).toContain("big.js");
      }
      expect(s.limitations.find((l) => l.kind === "too-large")).toEqual({ kind: "too-large", count: 1, examples: ["big.js"] });
      expect(computeMetrics(s.inventory).conversion.uncountedFiles).toBe(1);
    }
  });

  it("marks malformed TypeScript unparsed and never resolves an import outside the repository", () => {
    for (const s of [commitSnap, treeSnap]) {
      expect(s.inventory.find((f) => f.path === "src/broken.ts")?.status).toBe("unparsed");
      expect(s.inventory.find((f) => f.path === "tsconfig.json")?.status).toBe("unparsed"); // its extends is out of reach
      expect(s.limitations.find((l) => l.kind === "unparsed")?.examples).toContain("src/broken.ts");
      const fromEscape = s.relationships.filter((r) => r.from.type === "file" && r.from.path === "src/escape.ts");
      expect(fromEscape.map((r) => [r.id, r.certainty, r.to])).toEqual([
        ["imports:src/escape.ts:../../../../../../etc/passwd", "unresolved", null],
        ["imports:src/escape.ts:@out/secret", "unresolved", null],
      ]);
    }
  });

  it("keeps a filename containing markup verbatim (escaping is the report's job)", () => {
    expect(commitSnap.inventory.map((f) => f.path)).toContain(MARKUP_NAME);
  });

  it("matches expected.json: exactly these files and limitations, and none of the must-not strings", () => {
    const expected = JSON.parse(readFileSync(join(FIXTURES, "08-hostile", "expected.json"), "utf8"));
    for (const [name, s] of [["commit", commitSnap], ["workingTree", treeSnap]] as const) {
      expect(s.inventory.map((f) => f.path)).toEqual(expected[name].inventory);
      expect(s.limitations.map((l) => [l.kind, l.count])).toEqual(expected[name].limitations);
      const json = JSON.stringify(s);
      for (const bad of expected.mustNotContain) expect(json).not.toContain(bad);
    }
  });

  it("lists a submodule as excluded instead of descending into it", () => {
    for (const s of [commitSnap, treeSnap]) {
      expect(s.inventory.map((f) => f.path)).not.toContain("vendor-sub");
      expect(s.limitations.find((l) => l.kind === "excluded")?.examples).toEqual(["vendor-sub"]);
    }
  });

  it("renders both snapshots, and their comparison, as safe pages (audit P4-11)", () => {
    const pages = [renderReport(commitSnap), renderReport(treeSnap), renderCompare(compareSnapshots(commitSnap, treeSnap))];
    for (const page of pages) {
      expectSafe(page);
      expect(page).not.toContain("<img");
      expect(page).not.toContain(MARKUP_NAME);
      expect(page).not.toContain(outside);
    }
  });
});
