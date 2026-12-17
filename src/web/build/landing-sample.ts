// The landing page's sample (D-33, docs/architecture.md §9 "The landing page's map"): a real scan, made at build time,
// of three of UnderGit's own test fixtures put side by side as one small monorepo (02 as apps/shop, 03 as apps/web,
// 05 as apps/checkout). The core's own analysis reads them from memory, exactly as a scan reads a repository: nothing
// is made up, and the page says it is a sample. From it the build draws:
// - the map, with the core's renderer (renderMap, the viewer's indexed SVG), escaped like every report;
// - what the hero's script shows in its panel when a line or a box is clicked: the links each line carries, read back
//   from the snapshot (reportOf, the viewer's D-29 panel), and each box's files. Handed to the script as data, which
//   it sets as text only;
// - the counts under the map, and the table of the same lines.
// Deterministic: the files are sorted and the scan's time and commit are fixed, so the page is the same on every build.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Snapshot } from "../../core/schema.ts";
import { analyse, DEFAULTS } from "../../core/analyse/analyse.ts";
import { NO_OUTSIDE, type GatheredFile } from "../../core/analyse/gather.ts";
import { blobId } from "../../core/analyse/content.ts";
import { TIERS, buildMap, renderMap, renderMapTable, type MapGeometry, type MapModel } from "../../report/draw-map.ts";
import { mapGeometry } from "../../report/map.ts";
import { reportOf, linesOf } from "../viewer/map-lines.ts";
import type { HeroData, HeroLine, HeroNode } from "../../../site/hero-data.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FIXTURES = join(ROOT, "test", "fixtures");

/** Which fixture goes where in the sample: each a workspace of its own, with its package.json. */
export const SAMPLE_PARTS = [
  { fixture: "02-vite-supabase", at: "apps/shop" },
  { fixture: "03-next-boundaries", at: "apps/web" },
  { fixture: "05-edge-functions", at: "apps/checkout" },
] as const;

export type { HeroData, HeroLine, HeroNode };

const walk = (dir: string, pre = ""): string[] =>
  readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), `${pre}${n}/`) : [`${pre}${n}`]));

let cached: Snapshot | null = null;

/** The sample's snapshot: the fixtures' files, read as one repository by the core's analysis. */
export function sampleSnapshot(): Snapshot {
  if (cached) return cached;
  const files: GatheredFile[] = [];
  for (const part of SAMPLE_PARTS) {
    const base = join(FIXTURES, part.fixture, "files");
    for (const p of walk(base)) {
      const bytes = new Uint8Array(readFileSync(join(base, p)));
      files.push({ path: `${part.at}/${p}`, size: bytes.length, bytes, blobId: blobId(bytes) });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  cached = analyse({ files, skipped: [], dirty: false, outside: NO_OUTSIDE }, {
    repoId: null, repoName: "undergit-sample", mode: "commit", commitSha: "0".repeat(40), baseCommitSha: null,
    includesUntracked: false, scope: ".", scannedAt: "2026-12-17T00:00:00.000Z",
    config: { maxFileBytes: DEFAULTS.maxFileBytes, maxFiles: DEFAULTS.maxFiles, maxTotalBytes: DEFAULTS.maxTotalBytes, largeFileLines: DEFAULTS.largeFileLines },
  });
  return cached;
}

/** The lines as renderMap draws them: one per pair of boxes and kind, both directions on one line. */
function drawnLines(m: MapModel): { from: string; to: string; kind: HeroLine["kind"] }[] {
  const seen = new Set<string>();
  const out: { from: string; to: string; kind: HeroLine["kind"] }[] = [];
  for (const e of m.edges) {
    if (seen.has(`${e.to}\u0000${e.from}\u0000${e.kind}`)) continue;
    seen.add(`${e.from}\u0000${e.to}\u0000${e.kind}`);
    out.push({ from: e.from, to: e.to, kind: e.kind });
  }
  return out;
}

export type HeroMap = {
  /** The map's SVG: the core's renderer, every text escaped. */
  svg: string;
  /** The same lines as a table. */
  table: string;
  data: HeroData;
  stats: { tiers: number; boxes: number; lines: number; links: number; attention: number };
  model: MapModel;
};

/** A dotted ground under the map, drawn first, on the map's own grid (three pads apart): UnderGit's markup only. */
function ground(svg: string, g: MapGeometry): string {
  const step = 3 * g.pad;
  const pattern = `<pattern id="site-map-dots" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle class="site-map-dot" cx="${step / 2}" cy="${step / 2}" r="${g.pad / 8}"/></pattern>`;
  const out = svg.replace("<defs>", `<defs>${pattern}`).replace("</defs>", `</defs><rect class="site-map-ground" width="100%" height="100%" fill="url(#site-map-dots)"/>`);
  if (out === svg) throw new Error("The map has no <defs> for its ground.");
  return out;
}

export function heroMap(): HeroMap {
  const s = sampleSnapshot();
  const model = buildMap(s);
  const geometry = mapGeometry();
  const index = new Map(model.nodes.map((n, i) => [n.id, i]));
  const tierName = new Map(TIERS.map((t) => [t.key as string, t.name]));
  const lines = drawnLines(model).map((l): HeroLine => {
    const r = reportOf(s, linesOf(model, l.from, l.to, l.kind));
    return {
      from: index.get(l.from)!, to: index.get(l.to)!, kind: l.kind, count: r.count, direct: r.direct,
      flags: r.flags.map((f) => ({ tone: f.tone, word: f.word, name: f.name, title: f.title })),
      groups: r.groups.map((g) => ({ file: g.file, rows: g.rows.map((x) => ({ word: x.word, target: x.target, where: x.where })) })),
    };
  });
  const nodes = model.nodes.map((n): HeroNode => ({ tier: tierName.get(n.tier) ?? n.tier, label: n.label, detail: n.detail, title: n.title, files: n.files ?? [] }));
  const attention = s.findings.filter((f) => f.status === "fail" || f.status === "warn").length;
  return {
    svg: ground(renderMap(model, geometry, true).text, geometry),
    table: renderMapTable(model).text,
    data: { nodes, lines },
    stats: { tiers: TIERS.length, boxes: model.nodes.length, lines: lines.length, links: model.edges.reduce((a, e) => a + e.count, 0), attention },
    model,
  };
}

/** The legend's kinds, in the report's words (draw-report.ts), with how many lines of each the sample draws. */
export const KIND_WORDS = { imports: "imports", data: "Supabase calls", invokes: "edge function calls" } as const;
export function kindsOf(data: HeroData): { kind: HeroLine["kind"]; word: string; lines: number }[] {
  return (["imports", "data", "invokes"] as const).map((kind) => ({ kind, word: KIND_WORDS[kind], lines: data.lines.filter((l) => l.kind === kind).length }));
}
