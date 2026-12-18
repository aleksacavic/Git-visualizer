// The golden baseline (docs/architecture.md §4 "Two baselines", AR-3): the command line, run again on every case of
// test/golden/cases.ts, must write exactly the files recorded in test/golden/recorded/, byte for byte. A difference
// is a change in behaviour: fix it, or, when it is intended, re-record with `npm run golden:update` and say so in the
// commit (AR-4 is the one planned change).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { CASES } from "./golden/cases.ts";
import { RECORDED, recordAll } from "./golden/record.ts";

const ROOT = join(import.meta.dirname, "..");

function filesUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(root, p).split("\\").join("/"));
    }
  };
  walk(root);
  return out.sort();
}

/** Where two texts first differ, as a few readable lines: the line number and both versions around the column. */
function firstDifference(expected: string, actual: string): string {
  let i = 0;
  while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++;
  const line = expected.slice(0, i).split("\n").length;
  const lineStart = expected.lastIndexOf("\n", i - 1) + 1;
  const col = i - lineStart;
  const around = (s: string) => {
    const end = s.indexOf("\n", i);
    const text = s.slice(lineStart, end === -1 ? s.length : end);
    const from = Math.max(0, col - 80);
    return (from > 0 ? "…" : "") + JSON.stringify(text.slice(from, col + 80)).slice(1, -1) + (col + 80 < text.length ? "…" : "");
  };
  const eLines = expected.split("\n"), aLines = actual.split("\n");
  let differing = 0;
  for (let n = 0; n < Math.max(eLines.length, aLines.length); n++) if (eLines[n] !== aLines[n]) differing++;
  return [
    `first difference at line ${line}, column ${col + 1} (${differing} line(s) differ; ${expected.length} → ${actual.length} characters)`,
    `  recorded: ${around(expected)}`,
    `  now:      ${around(actual)}`,
  ].join("\n");
}

describe("golden baseline: the command line reproduces its recorded outputs byte for byte", () => {
  let fresh: string;
  beforeAll(async () => {
    fresh = realpathSync(mkdtempSync(join(tmpdir(), "undergit-golden-check-")));
    await recordAll(fresh);
  }, 600_000);
  afterAll(() => {
    if (fresh) rmSync(fresh, { recursive: true, force: true });
  });

  for (const c of CASES) {
    it(c.name, () => {
      const want = filesUnder(join(RECORDED, c.name));
      const got = filesUnder(join(fresh, c.name));
      expect(got, "the files the CLI wrote").toEqual(want);
      const problems: string[] = [];
      for (const f of want) {
        const a = readFileSync(join(RECORDED, c.name, f));
        const b = readFileSync(join(fresh, c.name, f));
        if (!a.equals(b)) problems.push(`${c.name}/${f}: ${firstDifference(a.toString("utf8"), b.toString("utf8"))}`);
      }
      if (problems.length) expect.fail(`${problems.length} file(s) differ from test/golden/recorded:\n\n${problems.join("\n\n")}`);
    });
  }

  it("holds no machine detail: no temporary folder, no checkout path, no host name", () => {
    const host = hostname();
    for (const f of filesUnder(RECORDED)) {
      const text = readFileSync(join(RECORDED, f), "utf8");
      for (const leak of [tmpdir(), realpathSync(tmpdir()), ROOT, "undergit-golden"]) expect(text.includes(leak), `${f} holds ${leak}`).toBe(false);
      // A short host name ("vm", "dev") turns up by chance, in base64 fonts or in words: check longer ones, as words.
      if (host.length >= 6) expect(new RegExp(`\\b${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text), `${f} holds the host name`).toBe(false);
    }
  });

  it("covers every fixture in commit mode and every variant of architecture §4", () => {
    const fixtures = readdirSync(join(ROOT, "test", "fixtures")).sort();
    for (const fx of fixtures) expect(CASES.find((c) => c.name === `fixture-${fx}`)?.variants, fx).toContain("commit");
    const variants = new Set(CASES.flatMap((c) => c.variants));
    for (const v of ["commit", "working-tree", "scoped", "sparse", "filtered", "binary", "invalid-utf8", "bom", "size-limit", "skipped-file", "compare"])
      expect(variants.has(v), v).toBe(true);
  });
});
