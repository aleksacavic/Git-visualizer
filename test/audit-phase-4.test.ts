// Phase 4 audit (docs/audits/phase-4.md): one test per finding, written to fail before its fix.
import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import { renderReport } from "../src/report/report.ts";
import { renderCompare } from "../src/report/compare-page.ts";
import { buildMap, mapGeometry, renderMap } from "../src/report/map.ts";
import { LIMITATION_TEXT, rlsLabel } from "../src/report/labels.ts";
import { escapeText } from "../src/report/html.ts";
import { findingCard } from "../src/report/parts.ts";
import { buildAssets, resolveTokens } from "../src/report/page.ts";
import { main } from "../src/cli.ts";
import type { Fact, Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, tempDir } from "./helpers/repo.ts";

const run = (...args: string[]) => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return { code: main(args), out: log.mock.calls.join("\n"), err: err.mock.calls.join("\n") };
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
};

function scanOf(files: Record<string, string>): Snapshot {
  const repo = makeRepo(files);
  try {
    return scan({ dir: repo.dir, commit: repo.commit("x") });
  } finally {
    repo.cleanup();
  }
}

const tileValue = (page: string, label: string) => new RegExp(`<div class="tile-label">${label}</div><div class="tile-value">([^<]*)</div>`).exec(page)?.[1];
const VITE = JSON.stringify({ dependencies: { vite: "7.0.0", "@supabase/supabase-js": "2.50.0" } });

describe("phase 4 audit", () => {
  it("P4-1: open refuses a tracked page given by its own path", () => {
    const repo = makeRepo({ ".gitviz/x/report.html": "<script>1</script>", "docs/report.html": "<script>1</script>" });
    try {
      repo.commit("x");
      for (const p of [".gitviz/x/report.html", "docs/report.html"]) {
        const r = run("open", join(repo.dir, p), "--print");
        expect(r.code, p).toBe(1);
        expect(r.err).toContain("committed to the repository");
      }
    } finally {
      repo.cleanup();
    }
  });

  it("P4-2: open refuses a page inside a submodule or behind a symlinked folder", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      repo.commit("x");
      // A nested repository at .gitviz, recorded in the outer one as a gitlink (what a submodule checkout leaves).
      const inner = join(repo.dir, ".gitviz");
      mkdirSync(join(inner, "zz"), { recursive: true });
      writeFileSync(join(inner, "zz", "report.html"), "<script>document.title='attacker'</script>");
      const g = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "x", GIT_AUTHOR_EMAIL: "x@x.invalid", GIT_COMMITTER_NAME: "x", GIT_COMMITTER_EMAIL: "x@x.invalid" } }).trim();
      g(inner, "init", "-q");
      g(inner, "add", "-A");
      g(inner, "commit", "-q", "-m", "s");
      repo.git("update-index", "--add", "--cacheinfo", `160000,${g(inner, "rev-parse", "HEAD")},.gitviz`);
      repo.git("commit", "-q", "-m", "submodule");
      expect(run("open", repo.dir, "--print").err).toContain("committed to the repository");

      const other = makeRepo({ "a.ts": "export {};\n" });
      try {
        other.commit("x");
        const elsewhere = tempDir("gitviz-elsewhere-");
        mkdirSync(join(elsewhere, "x"));
        writeFileSync(join(elsewhere, "x", "report.html"), "<script>1</script>");
        symlinkSync(elsewhere, join(other.dir, ".gitviz"));
        expect(run("open", other.dir, "--print").err).toContain("symlink");
      } finally {
        other.cleanup();
      }
    } finally {
      repo.cleanup();
    }
  });

  it("P4-3: the browser-table count counts tables, not names, and each table shows its project", () => {
    const app = (n: string) => ({
      [`apps/${n}/package.json`]: VITE,
      [`apps/${n}/supabase/migrations/1.sql`]: "create table orders (id int);\n",
      [`apps/${n}/src/a.ts`]: `import { createClient } from "@supabase/supabase-js";\nexport const go = () => createClient("u", "sb_publishable_x").from("orders").select();\n`,
    });
    const page = renderReport(scanOf({ ...app("a"), ...app("b") }));
    expect(page).toContain("2 used from browser code");
    expect(page).toContain("apps/a/supabase");
    expect(page).toContain("apps/b/supabase");
  });

  it("P4-4: application files of unknown context are counted one way everywhere (.d.ts left out)", () => {
    const page = renderReport(scanOf({ "package.json": VITE, "src/a.ts": "export {};\n", "src/types.d.ts": "export {};\n", "src/env.d.ts": "export {};\n", "scripts/tool.ts": "export {};\n" }));
    expect(page).toContain("1 application file whose context gitviz couldn't tell is not drawn");
    expect(page).toContain("1 application file whose context (browser, server or edge) couldn't be told");
    expect(page).toMatch(/<span class="ctx ctx-unknown">Unknown<\/span><\/td><td class="num">1<\/td>/);
  });

  it("P4-5: a changed fact shows what changed", () => {
    const a = scanOf({ "package.json": VITE, "supabase/migrations/1.sql": "create table t (id int);\nalter table t enable row level security;\ncreate policy p1 on t for select using (true);\n" });
    const b = structuredClone(a);
    const t = b.facts.find((f) => f.kind === "supabase.table") as Extract<Fact, { kind: "supabase.table" }>;
    t.data.rls.policyCount = 3;
    const page = renderCompare(compareSnapshots(a, b));
    expect(page).toContain("1 policy");
    expect(page).toContain("3 policies");
  });

  it("P4-6: Files changed counts conversions too", () => {
    const r = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    try {
      const x = r.commit("v1");
      const y = r.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "v2");
      const c = compareSnapshots(scan({ dir: r.dir, commit: x }), scan({ dir: r.dir, commit: y }));
      const f = c.files;
      expect(f.converted.length).toBeGreaterThan(0);
      expect(tileValue(renderCompare(c), "Files changed")).toBe(String(f.added.length + f.removed.length + f.modified.length + f.renamed.length + f.converted.length));
    } finally {
      r.cleanup();
    }
  });

  it("P4-7: no arrow inside one tier, and long arrows run between rows, not under boxes they skip", () => {
    const s = scanOf({
      "package.json": VITE,
      "supabase/functions/a/index.ts": `import { createClient } from "npm:@supabase/supabase-js";\ncreateClient("u", "k").functions.invoke("b");\n`,
      "supabase/functions/b/index.ts": "export {};\n",
      "src/a.ts": `import { createClient } from "@supabase/supabase-js";\nconst c = createClient("u", "sb_publishable_x");\nexport const go = () => c.from("t").select();\n`,
    });
    const m = buildMap(s);
    const tierOf = (id: string) => m.nodes.find((n) => n.id === id)!.tier;
    expect(m.edges.filter((e) => tierOf(e.from) === tierOf(e.to))).toEqual([]);
    // The browser → table arrow crosses the edge-function column: its straight run must sit in a gap between boxes.
    const svg = renderMap(m).text;
    const boxes = [...svg.matchAll(/<g class="map-node map-node-edge"><title>[^<]*<\/title><rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)].map((x) => x.slice(1).map(Number));
    const path = /<g class="map-edge map-edge-data">.*?<path class="map-line" d="([^"]+)"/.exec(svg)![1]!;
    const run = /L(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/.exec(path);
    expect(run, path).not.toBeNull();
    const y = Number(run![2]);
    for (const [, by, , bh] of boxes) expect(y < by! || y > by! + bh!, `run at y=${y} crosses a box`).toBe(true);
  });

  it("P4-8: inlined scripts are hashed as the browser sees them (CRLF becomes LF)", () => {
    const a = buildAssets((name) => (name.endsWith(".js") ? "'use strict';\r\nvar x = 1;\r\n" : ".a { color: var(--text); }\r\n"));
    expect(a.scripts.join("") + a.style).not.toContain("\r");
    const hash = createHash("sha256").update("'use strict';\nvar x = 1;\n").digest("base64");
    expect(a.csp).toContain(`'sha256-${hash}'`);
  });

  it("P4-9: a finding's long evidence list says how many were left out", () => {
    const evidence = Array.from({ length: 60 }, (_, i) => ({ file: `f${i}.ts`, line: 1 }));
    const card = findingCard({ id: "X", ruleId: "CYCLE", status: "warn", confidence: "high", title: "t", refs: [], relationshipIds: [], evidence, unknowns: [] }).text;
    expect(card).toContain("and 10 more");
  });

  it("P4-12: wording matches what the snapshot means, and the gaps are listed, not only counted", () => {
    expect(LIMITATION_TEXT.excluded).not.toMatch(/vendored|on purpose/i);
    expect(rlsLabel({ enabled: "yes", policyCount: null, source: "migrations" }).text).toBe("Unknown");
    const page = renderReport(scanOf({ "package.json": VITE, "src/a.ts": `import "./missing";\nexport {};\n`, "scripts/tool.ts": "export {};\n" }));
    expect(page).toContain("./missing");
    expect(page).toContain("scripts/tool.ts");
  });

  it("P4-16: a clean tree with a committed symlink is not dirty; a changed link is", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      symlinkSync("a.ts", join(repo.dir, "link"));
      repo.commit("x");
      expect(scan({ dir: repo.dir }).source.dirty).toBe(false);
      execFileSync("rm", [join(repo.dir, "link")]);
      symlinkSync("/etc/hostname", join(repo.dir, "link"));
      expect(scan({ dir: repo.dir }).source.dirty).toBe(true);
    } finally {
      repo.cleanup();
    }
  });

  it("suspected: a label is never cut inside a character, and bidi controls show as visible codes", () => {
    const s = scanOf({ "package.json": VITE, [`src/${"😀".repeat(30)}/a.ts`]: "export {};\n" });
    expect(renderMap(buildMap(s)).text).not.toContain("�");
    expect(renderMap(buildMap(s)).text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(escapeText("a‮sj.ts")).toBe("a[U+202E]sj.ts");
  });
});

describe("P4-15 / D-9: raw sizes and fonts live in primitives.css only", () => {
  const DS = new URL("../design-system/", import.meta.url);
  const read = (name: string) => readFileSync(new URL(name, DS), "utf8");

  it("meaning.css and component.css hold no raw size, number or font name: only var() and zero", () => {
    for (const file of ["meaning.css", "component.css"]) {
      const decls = [...read(file).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)];
      const raw = decls
        .filter(([, name]) => !name!.startsWith("--layer-")) // a stacking index, not a size
        .map(([, name, value]) => [name, value!.replace(/var\(--[a-z0-9-]+\)/g, "")] as const)
        .filter(([, rest]) => /[1-9]|\.\d|'|"/.test(rest));
      expect(raw, file).toEqual([]);
    }
  });

  it("the map is laid out in the design tokens' sizes, not numbers of its own", () => {
    expect(mapGeometry(resolveTokens())).toEqual({ column: 164, gapX: 96, node: 46, gapY: 22, head: 58, line: 18, pad: 8, inset: 12, radius: 8, countPad: 10, arrow: 8 });
    const wider = resolveTokens((name) => (name === "primitives.css" ? read(name).replace("--size-164: 164px", "--size-164: 200px") : read(name)));
    const repo = makeRepo(readTree(join(FIXTURES, "03-next-boundaries")));
    const s = scan({ dir: repo.dir, commit: repo.commit("x") });
    const svgWidth = (svg: string) => Number(/<svg[^>]* width="(\d+(?:\.\d+)?)"/.exec(svg)![1]);
    expect(svgWidth(renderMap(buildMap(s), mapGeometry(wider)).text) - svgWidth(renderMap(buildMap(s)).text)).toBe(5 * 36);
    const source = readFileSync(new URL("../src/report/map.ts", import.meta.url), "utf8");
    expect(source.match(/\b(?:rx|ry|width|height|x|y)="\d/g)).toBeNull();
  });
});
