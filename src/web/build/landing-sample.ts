// The landing page's sample (D-34, docs/architecture.md §9 "As built for D-34"): a real scan, made when the site is
// built, of acme-billing (site/sample-repo/), a small made-up invoicing app written for this page: a Vite web app, a
// shared billing package, an API server, three Supabase edge functions and the migrations of its tables. The core's
// own analysis reads it from memory, exactly as a scan reads a repository, and the core's map model (buildMap) groups
// it into boxes and lines. The page shows that model, curated only by leaving out the boxes with no line to another
// tier (a folder whose links all stay inside its own tier); it never adds a box, a line or a finding the scan didn't
// make. From it the build draws the graph (landing-graph.ts) and hands the hero's script what it says about each box
// and line (site/hero-data.ts), every text set as text.
// Deterministic: the files are sorted and the scan's time and commit are fixed, so the page is the same on every build.
// Immutable (Codex BR-17, BR-34, BR-46, BR-53): the build never opens the sample's folder. It scans the committed
// module sample-files.ts, every file's path and text, made from a commit's Git tree by sample-bundle.ts (`npm run
// sample:bundle`) and checked against HEAD's by a test, so no symlink, swapped folder or change made during a build can
// reach the page.
import type { Finding, Snapshot } from "../../core/schema.ts";
import { analyse, DEFAULTS } from "../../core/analyse/analyse.ts";
import { NO_OUTSIDE, type GatheredFile } from "../../core/analyse/gather.ts";
import { blobId } from "../../core/analyse/content.ts";
import { TIERS, TIER_INDEX, buildMap, type EdgeKind, type MapModel, type Node as MapNode } from "../../report/draw-map.ts";
import { plural } from "../../report/labels.ts";
import { reportOf } from "../viewer/map-lines.ts";
import { SAMPLE_FILES } from "./sample-files.ts";
import type { HeroData } from "../../../site/hero-data.ts";

export const SAMPLE_NAME = "acme-billing";

let cached: Snapshot | null = null;

/** The sample's snapshot, scanned once per build. */
export const sampleSnapshot = (): Snapshot => (cached ??= scanSample());

/** A scan of the sample (or of `files`, path to text, for the tests), read as one repository by the core's analysis. */
export function scanSample(files: Readonly<Record<string, string>> = SAMPLE_FILES): Snapshot {
  const utf8 = new TextEncoder();
  const gathered: GatheredFile[] = Object.keys(files).sort().map((p) => {
    const bytes = utf8.encode(files[p]!);
    return { path: p, size: bytes.length, bytes, blobId: blobId(bytes) };
  });
  return analyse({ files: gathered, skipped: [], dirty: false, outside: NO_OUTSIDE }, {
    repoId: null, repoName: SAMPLE_NAME, mode: "commit", commitSha: "0".repeat(40), baseCommitSha: null,
    includesUntracked: false, scope: ".", scannedAt: "2026-12-17T00:00:00.000Z",
    config: { maxFileBytes: DEFAULTS.maxFileBytes, maxFiles: DEFAULTS.maxFiles, maxTotalBytes: DEFAULTS.maxTotalBytes, largeFileLines: DEFAULTS.largeFileLines },
  });
}

/** The RPC box opened out, so each database function is a box of its own, by its name (as the viewer's map can). */
const RPC = "supabase:rpc";

/** A box of the graph: its tier's index (0 to 4), its words, and how many files it holds (none for Supabase's). */
export type ShowNode = { id: string; tier: number; label: string; detail: string; title: string; files: string[]; tone: MapNode["tone"] | null };
/** A place where a line's links are made: what the code does there, and its file and line (`path:line`). */
export type Evidence = { what: string; at: string };
/**
 * A line: its two boxes (indexes into nodes), its kind, how many links it carries, the ids of those links, and its
 * evidence: one entry per Supabase call, each matched to its own target, when `calls` (Codex BR-22, BR-38: a line of 2
 * links can hold 3 calls, and one source line two); else one per distinct place, by full path and line (imports, edge
 * function calls; BR-49), naming what each link does there.
 */
export type ShowEdge = { from: number; to: number; kind: EdgeKind; count: number; rels: string[]; evidence: Evidence[]; calls: boolean };
/** The finding the graph ends on: the most urgent the scan raised on a box of the graph. */
export type ShowFinding = { node: number; status: Finding["status"]; ruleId: string; title: string };
export type Showcase = { nodes: ShowNode[]; edges: ShowEdge[]; finding: ShowFinding | null; data: HeroData; model: MapModel; left: string[] };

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
    detail: n.group === RPC ? "RPC function" : n.detail, tone: n.tone ?? null, // a table's RLS tone, as the report has it (BR-29)
  }));
  const edges = model.edges.map((e): ShowEdge => ({ from: index.get(e.from)!, to: index.get(e.to)!, kind: e.kind, count: e.count, rels: e.rels ?? [], ...evidenceOf(s, e.rels ?? [], e.kind) }));
  // Every line of the model is drawn: none touches a box left out, since a box is left out only when it has no line.
  if (edges.some((e) => e.from === undefined || e.to === undefined)) throw new Error("The sample's graph lost an end of a line.");
  const tableOf = new Map(nodes.map((n, i) => [n.id.replace(/^supabase:/, ""), i]));
  const urgent = s.findings.filter((f) => f.status === "fail" || f.status === "warn")
    .map((f) => ({ f, node: f.refs.flatMap((r) => (r.type === "fact" && tableOf.has(r.id) ? [tableOf.get(r.id)!] : []))[0] }))
    .filter((x): x is { f: Finding; node: number } => x.node !== undefined)
    .sort((a, b) => (a.f.status === b.f.status ? 0 : a.f.status === "fail" ? -1 : 1))[0];
  const finding = urgent ? { node: urgent.node, status: urgent.f.status, ruleId: urgent.f.ruleId, title: urgent.f.title } : null;
  return { nodes, edges, finding, data: heroData(nodes, edges), model, left: drawn.filter((n) => !linked.has(n.id)).map((n) => n.title) };
}

/**
 * The evidence of a line, from its own links (Codex BR-48: the arrow from a to b never takes the links of the arrow from
 * b to a), as the viewer's panel reads them (map-lines.ts): a data line's every call, one entry each with its operation,
 * matched to the link's own table, bucket or RPC (Codex BR-38: calls on a shared source line go to their own targets,
 * and two calls on one line are two); an import or edge function line's distinct places, which is all the snapshot keeps
 * of those, one entry per place by its full path and line, naming every target imported there (BR-49: two imports on
 * one line are one place), each target told apart by its full path and named by as much of it as keeps it apart from
 * the line's other targets (BR-55: a/index.ts and b/index.ts are two). `calls`: whether every entry is a call (else
 * the entries are places).
 */
function evidenceOf(s: Snapshot, rels: string[], kind: EdgeKind): { evidence: Evidence[]; calls: boolean } {
  const rows = reportOf(s, rels).groups.flatMap((g) => g.rows);
  const calls = kind === "data" && rows.every((x) => x.callsAt !== null);
  if (calls) return { evidence: rows.flatMap((x) => x.where.flatMap((at, k) => x.callsAt![k]!.map((what) => ({ at, what })))), calls };
  const at = new Map<string, string[]>(); // place → what is done there (an import's full target path), each once, in the rows' order
  for (const x of rows) x.where.forEach((w, k) => {
    const what = kind === "imports" ? x.target : kind === "invokes" ? "invoked" : x.opsAt[k]!.join(", ") || x.word;
    const here = at.get(w) ?? at.set(w, []).get(w)!;
    if (!here.includes(what)) here.push(what);
  });
  const name = tails(kind === "imports" ? [...at.values()].flat() : []);
  return { evidence: [...at].map(([w, what]) => ({ at: w, what: kind === "imports" ? `imports ${what.map((t) => name.get(t)!).join(", ")}` : what.join(", ") })), calls };
}

/** What a line's count is of: Supabase calls, where the snapshot keeps each one; else places, all it keeps (BR-38). */
const countWords = (e: ShowEdge): [string, string] => (e.calls ? ["Supabase call", "Supabase calls"] : ["place", "places"]);
/** The legend's words for each kind, as the report's legend has them. */
export const KIND_WORDS: Record<EdgeKind, string> = { imports: "imports", data: "Supabase calls", invokes: "edge function calls" };
export const kindCount = (edges: ShowEdge[], kind: EdgeKind): number => edges.filter((e) => e.kind === kind).length;

/**
 * Each path named as briefly as keeps it apart from the others (Codex BR-55): its file name, or as many of its last
 * folders as it takes for no other path to end the same way. The readout names files so; the table has whole paths.
 */
export function tails(paths: readonly string[]): Map<string, string> {
  const all = [...new Set(paths)].map((p) => ({ p, parts: p.split("/") }));
  const tail = (parts: string[], n: number) => parts.slice(-n).join("/");
  return new Map(all.map(({ p, parts }) => {
    let n = 1;
    while (n < parts.length && all.some((o) => o.p !== p && tail(o.parts, n) === tail(parts, n))) n++;
    return [p, tail(parts, n)];
  }));
}
/** A place (`path:line`) as the readout names it, by `names` (tails of the line's places). */
const placeName = (at: string, names: Map<string, string>) => names.get(at.slice(0, at.lastIndexOf(":")))! + at.slice(at.lastIndexOf(":"));

/**
 * What the readout under the graph says about each box and line: plain sentences, set as text by the script. A data
 * line counts its Supabase calls, each once, so "3 Supabase calls" lists three calls (Codex BR-22, BR-38); an import or
 * edge function line counts its places, since the snapshot keeps only those.
 */
function heroData(nodes: ShowNode[], edges: ShowEdge[]): HeroData {
  const lineSay = edges.map((e) => {
    const said = new Map<string, string[]>();
    const names = tails(e.evidence.map((x) => x.at.slice(0, x.at.lastIndexOf(":"))));
    for (const x of e.evidence) said.set(x.what, [...(said.get(x.what) ?? []), placeName(x.at, names)]);
    const how = [...said].map(([verb, where]) => `${verb} in ${where.join(", ")}`).join("; ");
    return `${nodes[e.from]!.label} → ${nodes[e.to]!.label} · ${plural(e.evidence.length, ...countWords(e))} · ${how}`;
  });
  const nodeSay = nodes.map((n, i) => {
    const out = edges.filter((e) => e.from === i).map((e) => nodes[e.to]!.label);
    const into = edges.filter((e) => e.to === i).map((e) => nodes[e.from]!.label);
    const names = tails(n.files);
    const what = n.files.length ? `${plural(n.files.length, "file")}: ${n.files.map((f) => names.get(f)!).join(", ")}` : n.detail;
    return [`${n.label} · ${TIERS[n.tier]!.name} · ${what}`, out.length ? `uses ${out.join(", ")}` : "", into.length ? `used by ${into.join(", ")}` : ""].filter(Boolean).join(" · ");
  });
  return { nodes: nodeSay, lines: lineSay };
}
