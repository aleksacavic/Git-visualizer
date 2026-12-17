// What the side panel of the viewer's map says about a line (D-29, docs/architecture.md §7 "As built"): the links a
// drawn line carries, read back from the snapshot by their ids (the core's Edge.rels), grouped by the file that makes
// them, each with its kind, target, certainty and evidence; the "from → to" sketch of the files on each side; and the
// flags, which are the snapshot's own findings on those links or their tables, never new ones. Also the legend's kinds.
// Platform-free: the panel (map-panel.ts) sets all of it as text.
import type { Finding, Ref, Relationship, Snapshot } from "../../core/schema.ts";
import { RULE_TEXT, STATUS_TONE, STATUS_WORD, byUrgency } from "../../report/labels.ts";
import { where } from "../../report/parts.ts";
import type { EdgeKind, MapModel } from "../../report/draw-map.ts";
import type { RelKind } from "./map-view.ts";

/** The legend's kinds, in its order: the word for one link and for many, and the colour of its line on the map. */
export const KINDS: { kind: RelKind; one: string; many: string; edge: EdgeKind }[] = [
  { kind: "imports", one: "import", many: "imports", edge: "imports" },
  { kind: "accesses-table", one: "table call", many: "table calls", edge: "data" },
  { kind: "calls-rpc", one: "RPC call", many: "RPC calls", edge: "data" },
  { kind: "accesses-bucket", one: "storage call", many: "storage calls", edge: "data" },
  { kind: "invokes-function", one: "edge function call", many: "edge function calls", edge: "invokes" },
];
export const KIND_OF = new Map(KINDS.map((k) => [k.kind, k]));

/** The ids of the links on the drawn line between boxes `a` and `b` of one kind, both ways. */
export function linesOf(m: MapModel, a: string, b: string, kind: EdgeKind): string[] {
  return m.edges.filter((e) => e.kind === kind && ((e.from === a && e.to === b) || (e.from === b && e.to === a))).flatMap((e) => e.rels ?? []).sort();
}

/** One link: `ops` are the operations at all its places together, `opsAt` each place's own (by `where`'s order). */
export type Row = { kind: RelKind; word: string; target: string; to: Ref | null; certainty: Relationship["certainty"]; ops: string[]; where: string[]; opsAt: string[][] };
export type Group = { file: string; rows: Row[] };
export type Flag = { finding: number; tone: string; word: string; name: string; title: string };
export type Side = { label: string; title: string; ref: Ref | null };
export type Report = {
  count: number;
  groups: Group[];
  /** The sketch: the files on the calling side, the targets on the other, and which pairs are linked, how often. */
  froms: Side[];
  tos: Side[];
  pairs: { from: number; to: number; count: number; kind: RelKind }[];
  /** How many files and targets the sketch leaves out on each side. */
  rest: { froms: number; tos: number };
  flags: Flag[];
  /** Browser code calling Supabase on this line: the database reached straight from the browser. */
  direct: boolean;
};

/** A link's target in words: a file's path, a table, bucket, RPC or edge function by name, or what couldn't be read. */
export function targetOf(s: Snapshot, r: Relationship): string {
  if (r.to === null) return r.kind === "calls-rpc" ? "RPC (name not read)" : r.kind === "invokes-function" ? "edge function (name not read)" : "(not read)";
  if (r.to.type === "file") return r.to.path;
  const id = r.to.id;
  const f = s.facts.find((x) => x.id === id);
  if (f?.kind === "supabase.table") return `table ${f.data.schema === "public" ? f.data.name : `${f.data.schema}.${f.data.name}`}`;
  if (f?.kind === "supabase.bucket") return `bucket ${f.data.name}`;
  if (f?.kind === "supabase.rpc") return `RPC ${f.data.name}()`;
  if (f?.kind === "supabase.edge-function") return `edge function ${f.data.name}`;
  return id;
}

const DATA: ReadonlySet<RelKind> = new Set(["accesses-table", "accesses-bucket", "calls-rpc"]);
const ATTENTION = new Set(["fail", "warn", "unknown"]);
const MAX_SIDE = 12; // files on each side of the sketch; the rest are counted

/** The panel's content for links `ids` of snapshot `s`. */
export function reportOf(s: Snapshot, ids: readonly string[]): Report {
  const want = new Set(ids);
  const rels = s.relationships.filter((r) => want.has(r.id));
  const context = new Map(s.inventory.map((f) => [f.path, f.context]));
  // A table or bucket call's operations: the access facts made on the same lines.
  const ops = new Map<string, Set<string>>();
  for (const f of s.facts)
    if (f.kind === "supabase.table-access" || f.kind === "supabase.bucket-access")
      for (const e of f.evidence) ops.set(where(e), (ops.get(where(e)) ?? new Set()).add(f.data.operation));
  const byFile = new Map<string, Row[]>();
  const froms: Side[] = [], tos: Side[] = [];
  const fromAt = new Map<string, number>(), toAt = new Map<string, number>();
  const pairs = new Map<string, { from: number; to: number; count: number; kind: RelKind }>();
  for (const r of rels) {
    const file = r.from.type === "file" ? r.from.path : r.from.id;
    const target = targetOf(s, r);
    const at = r.evidence.map(where);
    const row: Row = { kind: r.kind, word: KIND_OF.get(r.kind)!.one, target, to: r.to, certainty: r.certainty, ops: [...new Set(at.flatMap((w) => [...(ops.get(w) ?? [])]))].sort(), where: at, opsAt: at.map((w) => [...(ops.get(w) ?? [])].sort()) };
    byFile.set(file, [...(byFile.get(file) ?? []), row]);
    if (!fromAt.has(file)) fromAt.set(file, froms.push({ label: file, title: file, ref: r.from }) - 1);
    if (!toAt.has(target)) toAt.set(target, tos.push({ label: target, title: target, ref: r.to }) - 1);
    const key = `${fromAt.get(file)} ${toAt.get(target)} ${r.kind}`;
    const p = pairs.get(key) ?? { from: fromAt.get(file)!, to: toAt.get(target)!, count: 0, kind: r.kind };
    p.count++;
    pairs.set(key, p);
  }
  const groups = [...byFile].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, rows]) => ({ file, rows: rows.sort((x, y) => (x.target < y.target ? -1 : x.target > y.target ? 1 : 0)) }));
  const targets = new Set(rels.flatMap((r) => (r.to?.type === "fact" ? [r.to.id] : [])));
  return {
    count: rels.length,
    groups,
    froms: froms.slice(0, MAX_SIDE),
    tos: tos.slice(0, MAX_SIDE),
    pairs: [...pairs.values()].filter((p) => p.from < MAX_SIDE && p.to < MAX_SIDE),
    rest: { froms: Math.max(0, froms.length - MAX_SIDE), tos: Math.max(0, tos.length - MAX_SIDE) },
    flags: flagsOf(s, (f) => f.relationshipIds.some((id) => want.has(id)) || (f.ruleId === "SB-RLS-BROWSER" && f.refs.some((x) => x.type === "fact" && targets.has(x.id)))),
    direct: rels.some((r) => DATA.has(r.kind) && r.from.type === "file" && context.get(r.from.path) === "browser"),
  };
}

/** The findings that need attention and `match`, most urgent first, as the panel shows them. */
export function flagsOf(s: Snapshot, match: (f: Finding) => boolean): Flag[] {
  return s.findings.map((f, i) => ({ f, i })).filter(({ f }) => ATTENTION.has(f.status) && match(f)).sort((a, b) => byUrgency(a.f, b.f))
    .map(({ f, i }) => ({ finding: i, tone: STATUS_TONE[f.status], word: STATUS_WORD[f.status], name: RULE_TEXT[f.ruleId]?.name ?? f.ruleId, title: f.title }));
}
