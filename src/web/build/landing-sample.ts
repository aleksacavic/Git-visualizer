// The landing page's sample (D-34, docs/architecture.md §9 "As built for D-34"): a real scan, made when the site is
// built, of acme-billing (site/sample-repo/), a small made-up invoicing app written for this page: a Vite web app, a
// shared billing package, an API server, three Supabase edge functions and the migrations of its tables. The core's
// own analysis reads it from memory, exactly as a scan reads a repository, and the core's map model (buildMap) groups
// it into boxes and lines. The page shows that model, curated only by leaving out the boxes with no line to another
// tier (a folder whose links all stay inside its own tier); it never adds a box, a line or a finding the scan didn't
// make. From it the build draws the graph (landing-graph.ts) and hands the hero's script what it says about each box
// and line (site/hero-data.ts), every text set as text.
// Deterministic: the files are sorted and the scan's time and commit are fixed, so the page is the same on every build.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Finding, Snapshot } from "../../core/schema.ts";
import { analyse, DEFAULTS } from "../../core/analyse/analyse.ts";
import { NO_OUTSIDE, type GatheredFile } from "../../core/analyse/gather.ts";
import { blobId } from "../../core/analyse/content.ts";
import { TIERS, TIER_INDEX, buildMap, type EdgeKind, type MapModel } from "../../report/draw-map.ts";
import { plural } from "../../report/labels.ts";
import { reportOf, linesOf } from "../viewer/map-lines.ts";
import type { HeroData } from "../../../site/hero-data.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
/** The sample repository: UnderGit's own files, read only, never run. */
export const SAMPLE_REPO = join(ROOT, "site", "sample-repo");
export const SAMPLE_NAME = "acme-billing";

const walk = (dir: string, pre = ""): string[] =>
  readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), `${pre}${n}/`) : [`${pre}${n}`]));

let cached: Snapshot | null = null;

/** The sample's snapshot: its files, read as one repository by the core's analysis. */
export function sampleSnapshot(): Snapshot {
  if (cached) return cached;
  const files: GatheredFile[] = walk(SAMPLE_REPO).map((p) => {
    const bytes = new Uint8Array(readFileSync(join(SAMPLE_REPO, p)));
    return { path: p, size: bytes.length, bytes, blobId: blobId(bytes) };
  });
  cached = analyse({ files, skipped: [], dirty: false, outside: NO_OUTSIDE }, {
    repoId: null, repoName: SAMPLE_NAME, mode: "commit", commitSha: "0".repeat(40), baseCommitSha: null,
    includesUntracked: false, scope: ".", scannedAt: "2026-12-17T00:00:00.000Z",
    config: { maxFileBytes: DEFAULTS.maxFileBytes, maxFiles: DEFAULTS.maxFiles, maxTotalBytes: DEFAULTS.maxTotalBytes, largeFileLines: DEFAULTS.largeFileLines },
  });
  return cached;
}

/** The RPC box opened out, so each database function is a box of its own, by its name (as the viewer's map can). */
const RPC = "supabase:rpc";

/** A box of the graph: its tier's index (0 to 4), its words, and how many files it holds (none for Supabase's). */
export type ShowNode = { id: string; tier: number; label: string; detail: string; title: string; files: string[]; tone: "ok" | "warn" | "fail" | "neutral" | null };
/** A line: its two boxes (indexes into nodes), its kind, how many links it carries, and the ids of those links. */
export type ShowEdge = { from: number; to: number; kind: EdgeKind; count: number; rels: string[] };
/** The finding the graph ends on: the most urgent the scan raised on a box of the graph. */
export type ShowFinding = { node: number; status: Finding["status"]; ruleId: string; title: string };
export type Showcase = { nodes: ShowNode[]; edges: ShowEdge[]; finding: ShowFinding | null; data: HeroData; model: MapModel; left: string[] };

const tone = (detail: string): ShowNode["tone"] =>
  /^Protected/.test(detail) ? "ok" : /^(No RLS|RLS off)/.test(detail) ? "warn" : /^(Enabled|RLS status)/.test(detail) ? "neutral" : null;

/** The graph, from the core's map model of the sample. */
export function showcase(s: Snapshot = sampleSnapshot()): Showcase {
  const model = buildMap(s, { expand: new Map([[RPC, 9]]) });
  const drawn = model.nodes.filter((n) => n.id !== RPC);
  const linked = new Set(model.edges.flatMap((e) => [e.from, e.to]));
  const kept = drawn.filter((n) => linked.has(n.id));
  // Within a tier: the order buildMap gives (by name), so the layout starts from a stable, readable order.
  kept.sort((a, b) => TIER_INDEX.get(a.tier)! - TIER_INDEX.get(b.tier)!);
  const index = new Map(kept.map((n, i) => [n.id, i]));
  const nodes = kept.map((n): ShowNode => ({
    id: n.id, tier: TIER_INDEX.get(n.tier)!, label: n.label, title: n.title, files: n.files ?? [],
    detail: n.group === RPC ? "RPC function" : n.detail, tone: n.tier === "supabase" ? tone(n.detail) : null,
  }));
  const edges = model.edges.map((e): ShowEdge => ({ from: index.get(e.from)!, to: index.get(e.to)!, kind: e.kind, count: e.count, rels: e.rels ?? [] }));
  // Every line of the model is drawn: none touches a box left out, since a box is left out only when it has no line.
  if (edges.some((e) => e.from === undefined || e.to === undefined)) throw new Error("The sample's graph lost an end of a line.");
  const tableOf = new Map(nodes.map((n, i) => [n.id.replace(/^supabase:/, ""), i]));
  const urgent = s.findings.filter((f) => f.status === "fail" || f.status === "warn")
    .map((f) => ({ f, node: f.refs.flatMap((r) => (r.type === "fact" && tableOf.has(r.id) ? [tableOf.get(r.id)!] : []))[0] }))
    .filter((x): x is { f: Finding; node: number } => x.node !== undefined)
    .sort((a, b) => (a.f.status === b.f.status ? 0 : a.f.status === "fail" ? -1 : 1))[0];
  const finding = urgent ? { node: urgent.node, status: urgent.f.status, ruleId: urgent.f.ruleId, title: urgent.f.title } : null;
  return { nodes, edges, finding, data: heroData(s, model, nodes, edges), model, left: drawn.filter((n) => !linked.has(n.id)).map((n) => n.title) };
}

const KIND_WORD: Record<EdgeKind, [string, string]> = { imports: ["import", "imports"], data: ["Supabase call", "Supabase calls"], invokes: ["edge function call", "edge function calls"] };
/** The legend's words for each kind, as the report's legend has them. */
export const KIND_WORDS: Record<EdgeKind, string> = { imports: "imports", data: "Supabase calls", invokes: "edge function calls" };
export const kindCount = (edges: ShowEdge[], kind: EdgeKind): number => edges.filter((e) => e.kind === kind).length;

/** A file's name without its folders, for the readout: the table under the graph has the whole paths. */
const base = (where: string) => where.slice(where.lastIndexOf("/") + 1);

/** What the readout under the graph says about each box and line: plain sentences, set as text by the script. */
function heroData(s: Snapshot, model: MapModel, nodes: ShowNode[], edges: ShowEdge[]): HeroData {
  const lineSay = edges.map((e) => {
    const r = reportOf(s, linesOf(model, nodes[e.from]!.id, nodes[e.to]!.id, e.kind));
    const said = new Map<string, string[]>();
    for (const x of r.groups.flatMap((g) => g.rows)) {
      const verb = e.kind === "imports" ? `imports ${base(x.target)}` : e.kind === "invokes" ? "invoked" : [...new Set(x.ops)].join(", ") || x.word;
      said.set(verb, [...(said.get(verb) ?? []), ...x.where.map(base)]);
    }
    const how = [...said].map(([verb, where]) => `${verb} in ${where.join(", ")}`).join("; ");
    return `${nodes[e.from]!.label} → ${nodes[e.to]!.label} · ${plural(e.count, KIND_WORD[e.kind][0], KIND_WORD[e.kind][1])} · ${how}`;
  });
  const nodeSay = nodes.map((n, i) => {
    const out = edges.filter((e) => e.from === i).map((e) => nodes[e.to]!.label);
    const into = edges.filter((e) => e.to === i).map((e) => nodes[e.from]!.label);
    const what = n.files.length ? `${plural(n.files.length, "file")}: ${n.files.map(base).join(", ")}` : n.detail;
    return [`${n.label} · ${TIERS[n.tier]!.name} · ${what}`, out.length ? `uses ${out.join(", ")}` : "", into.length ? `used by ${into.join(", ")}` : ""].filter(Boolean).join(" · ");
  });
  return { nodes: nodeSay, lines: lineSay };
}
