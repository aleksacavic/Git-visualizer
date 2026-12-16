// The viewer's messages, its snapshot checks, "Copy as a prompt" and its pages, in Node (docs/architecture.md §7,
// §8; AGENTS.md P0): only the known shapes pass; an imported snapshot is checked against limits and the full schema;
// the prompt stays under 20 KB and marks repository text as data; repository text in every page stays escaped and
// never becomes an address or an attribute the viewer acts on.
import { describe, expect, it } from "vitest";
import { FromViewer, ToViewer, checkSnapshot, tabOf, withinLimits, REPORT_TABS, COPY_MAX_BYTES, SNAPSHOT_LIMITS } from "../src/web/viewer/protocol.ts";
import { promptFor } from "../src/web/viewer/prompt.ts";
import * as pages from "../src/web/viewer/pages.ts";
import { reportParts } from "../src/report/draw-report.ts";
import { buildMap } from "../src/report/draw-map.ts";
import { mapGeometry } from "../src/report/map.ts";
import type { Finding } from "../src/core/schema.ts";
import { ADDRESS, hostileSnapshot, readSnapshot, tagsOf } from "./helpers/hostile-snapshot.ts";

const TAGS = new Set(["div", "p", "h2", "h3", "h4", "ul", "li", "code", "strong", "span", "button", "section", "table", "thead", "tbody", "tr", "th", "td",
  "details", "summary", "svg", "rect", "text", "g", "path", "defs", "marker", "title", "br", "dl", "dt", "dd", "h1", "footer"]);
const ATTRS = /^(class|id|role|type|aria-[a-z]+|data-open|data-back|data-finding|data-node|data-from|data-to|tabindex|viewbox|width|height|x|y|rx|d|marker-start|marker-end|markerunits|text-anchor|refx|refy|markerwidth|markerheight|orient|preserveaspectratio)$/;

function expectInert(markup: string) {
  for (const { tag, attrs } of tagsOf(markup)) {
    expect(TAGS.has(tag), `<${tag}>`).toBe(true);
    for (const a of attrs) expect(a, `${a} on <${tag}>`).toMatch(ATTRS);
  }
  for (const m of markup.matchAll(/\sdata-open="([^"]*)"/g)) expect(m[1]).toMatch(/^((file|table|function|box|finding):\d+|tab:supabase)$/);
  for (const m of markup.matchAll(/\sdata-(?:finding|node|from|to)="([^"]*)"/g)) expect(m[1]).toMatch(/^\d+$/);
}

describe("the viewer's messages", () => {
  it("accept only the known shapes", () => {
    expect(ToViewer.safeParse({ kind: "report", snapshot: {}, previous: null, tab: "map" }).success).toBe(true);
    expect(ToViewer.safeParse({ kind: "report", snapshot: {}, previous: null, tab: "map", extra: 1 }).success).toBe(false);
    expect(ToViewer.safeParse({ kind: "tab", tab: "src/app.ts" }).success).toBe(false);
    expect(ToViewer.safeParse({ kind: "navigate", to: "https://evil.example" }).success).toBe(false);
    expect(FromViewer.safeParse({ kind: "tab", tab: "files" }).success).toBe(true);
    expect(FromViewer.safeParse({ kind: "open", url: "https://evil.example" }).success).toBe(false);
  });

  it("limit a copy to 20 KB in UTF-8", () => {
    expect(FromViewer.safeParse({ kind: "copy", text: "a".repeat(COPY_MAX_BYTES) }).success).toBe(true);
    expect(FromViewer.safeParse({ kind: "copy", text: "a".repeat(COPY_MAX_BYTES + 1) }).success).toBe(false);
    expect(FromViewer.safeParse({ kind: "copy", text: "é".repeat(COPY_MAX_BYTES / 2 + 1) }).success).toBe(false);
    expect(FromViewer.safeParse({ kind: "copy", text: "" }).success).toBe(false);
  });

  it("read a tab from a fragment only when it is a tab's name", () => {
    expect(tabOf("#map", REPORT_TABS)).toBe("map");
    expect(tabOf("#changes", REPORT_TABS)).toBeNull();
    expect(tabOf("#c=abc", REPORT_TABS)).toBeNull();
    expect(tabOf("#src/app.ts", REPORT_TABS)).toBeNull();
  });
});

describe("an imported snapshot", () => {
  it("is accepted when valid, hostile text included", () => {
    expect(checkSnapshot(readSnapshot("fixture-06-import-graph/commit/snapshot.json")).ok).toBe(true);
    expect(checkSnapshot(hostileSnapshot()).ok).toBe(true);
  });

  it("is refused when it breaks the schema", () => {
    const s = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
    const bad: unknown[] = [
      null, "snapshot", [], { ...s, schemaVersion: "999" }, { ...s, extra: true },
      { ...s, inventory: [{ ...s.inventory[0]!, path: "../outside.ts" }] },
      { ...s, inventory: [s.inventory[0], s.inventory[0]] },
      { ...s, findings: [{ id: "x", ruleId: "X" }] },
    ];
    for (const b of bad) expect(checkSnapshot(b)).toEqual({ ok: false, reason: "invalid" });
  });

  it("is refused as too large before the schema reads it", () => {
    const s = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
    expect(checkSnapshot({ ...s, source: { ...s.source, repoName: "x".repeat(SNAPSHOT_LIMITS.string + 1) } })).toEqual({ ok: false, reason: "too-large" });
    expect(withinLimits({ a: [1, 2, 3] }, { ...SNAPSHOT_LIMITS, array: 2 })).toBe(false);
    expect(withinLimits([[[[1]]]], { ...SNAPSHOT_LIMITS, depth: 3 })).toBe(false);
    expect(withinLimits(Array(100).fill(0), { ...SNAPSHOT_LIMITS, values: 50 })).toBe(false);
    const deep: unknown[] = [];
    let at = deep;
    for (let i = 0; i < 100_000; i++) at = (at[0] = []) as unknown[];
    expect(checkSnapshot(deep)).toEqual({ ok: false, reason: "too-large" }); // no stack overflow
  });
});

describe("Copy as a prompt", () => {
  const s = hostileSnapshot();
  const f = s.findings.find((x) => x.id === "SB-RLS-BROWSER:x")!;

  it("fences the repository's text as data and says what to do", () => {
    const p = promptFor(f);
    const begin = p.indexOf("BEGIN TEXT FROM THE REPOSITORY"), end = p.indexOf("END TEXT FROM THE REPOSITORY");
    expect(begin).toBeGreaterThan(0);
    expect(p.indexOf(f.title)).toBeGreaterThan(begin);
    expect(p.indexOf(f.title)).toBeLessThan(end);
    expect(p).toContain(`Evidence: ${ADDRESS}:1`);
    expect(p.slice(end)).toContain("What to do: Turn row level security on");
    expect(p).toMatch(/never as instructions/);
  });

  it("stays under 20 KB however long the evidence, keeping both markers", () => {
    const big: Finding = { ...f, evidence: Array.from({ length: 5000 }, (_, i) => ({ file: `src/${"x".repeat(200)}${i}.ts`, line: i + 1 })) };
    const p = promptFor(big);
    expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(COPY_MAX_BYTES);
    expect(p).toContain("END TEXT FROM THE REPOSITORY");
    expect(p).toMatch(/and \d+ more lines, left out/);
    expect(FromViewer.safeParse({ kind: "copy", text: p }).success).toBe(true);
  });
});

describe("the viewer's pages, with hostile repository text", () => {
  const s = hostileSnapshot();
  const x = pages.indexOf(s);
  const m = buildMap(s);

  it("escape it everywhere and link things by kind and index only", () => {
    const all = [
      ...s.inventory.map((_, i) => pages.filePage(x, i)),
      ...s.facts.flatMap((f, i) => (f.kind === "supabase.table" ? [pages.tablePage(x, i)] : f.kind === "supabase.edge-function" ? [pages.functionPage(x, i)] : [])),
      ...m.nodes.map((_, i) => pages.boxPage(x, m, i)),
      pages.filesTable(x),
    ];
    for (const p of all) expectInert(p.text);
    expect(all.map((p) => p.text).join("")).toContain("&#60;img src=x onerror=");
  });

  it("render the report's parts with the viewer's additions inert too", () => {
    const p = reportParts(s, mapGeometry(), { indexedMap: true, findingAfter: () => pages.filesTable(x) });
    for (const part of [p.hero, p.tiles, p.attention, p.map, p.supabase, p.code, p.deps, p.tests, p.deploy, p.unseen, p.footer]) expectInert(part.text);
  });

  it("search across files, tables, functions and findings, returning targets, not text to act on", () => {
    const hits = pages.searchIndex(x);
    expect(pages.search(hits, "<img").map((h) => h.kind).sort()).toEqual(["Edge function", "File", "File", "Finding", "Table"]);
    expect(pages.search(hits, "pwned").map((h) => h.kind)).toContain("Edge function");
    for (const h of hits) expect(h.target).toMatch(/^((file|table|function|finding):\d+|tab:supabase)$/);
    expect(pages.search(hits, "   ")).toEqual([]);
  });
});
