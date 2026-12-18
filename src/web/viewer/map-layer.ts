// The layer views of the viewer's map (D-29, docs/architecture.md §7 "As built"): one tier of the system map seen from
// inside, with how its parts connect as far as the snapshot records it, and no further.
// - A code tier (App UI, shared code, server, edge functions): its folders, joined by the imports between them (the
//   same folders as the system map's boxes, every one, none folded); a folder opens into its files. Laid out in
//   columns by import depth: a folder sits right of every folder that imports it (cycles set aside). Only imports are
//   read: how parts talk while running (state, context, events) can't be known without running the code.
// - The database tier: its tables with their RLS, its RPC functions and its buckets, each with the code that calls
//   it; foreign keys, triggers and what a function touches aren't in the snapshot, and are listed as not read.
// Platform-free: map-layer-draw.ts draws it, with repository text as text only.
import type { Fact, Snapshot } from "../../core/schema.ts";
import { CONTEXT_WORD, plural, rlsLabel } from "../../report/labels.ts";
import { buildMap, type TierKey } from "../../report/draw-map.ts";
import { accessesByTable } from "../../report/draw-report.ts";
import { flagsOf, type Flag } from "./map-lines.ts";

export type LayerNode = {
  id: string; label: string; detail: string; title: string; files: string[];
  /** A file's box (its folder is open): the file's path, and the folder box it came out of. */
  path?: string; folder?: string;
  col: number; row: number;
};
export type LayerEdge = { a: string; b: string; count: number; rels: string[] };
export type CodeLayer = {
  tier: TierKey; nodes: LayerNode[]; edges: LayerEdge[];
  /** Folders (or files) that no import inside the tier joins to another: listed, not drawn. */
  alone: LayerNode[];
  /** Imports between files of one folder (a closed one), not drawn as lines. */
  inside: number;
  cols: number; rows: number;
};

/** Tier `tier` seen from inside: its folders, those in `open` as their files, and the imports between them. */
export function codeLayer(s: Snapshot, tier: TierKey, open: ReadonlySet<string>): CodeLayer {
  const boxes = buildMap(s, { unfold: new Set([tier]) }).nodes.filter((n) => n.tier === tier && n.group === undefined && (n.files?.length ?? 0) > 0);
  const nodeOf = new Map<string, string>();
  const all: LayerNode[] = [];
  for (const b of boxes) {
    if (!open.has(b.id)) {
      all.push({ id: b.id, label: b.label, detail: b.detail, title: b.title, files: b.files!, col: 0, row: 0 });
      for (const f of b.files!) nodeOf.set(f, b.id);
      continue;
    }
    for (const f of [...b.files!].sort()) {
      const id = `${b.id}\u0001${f}`;
      all.push({ id, label: f.slice(f.lastIndexOf("/") + 1), detail: b.label, title: f, files: [f], path: f, folder: b.id, col: 0, row: 0 });
      nodeOf.set(f, id);
    }
  }
  const edges = new Map<string, LayerEdge>();
  let inside = 0;
  for (const r of s.relationships) {
    if (r.kind !== "imports" || r.from.type !== "file" || r.to?.type !== "file") continue;
    const a = nodeOf.get(r.from.path), b = nodeOf.get(r.to.path);
    if (!a || !b) continue;
    if (a === b) {
      inside++;
      continue;
    }
    const e = edges.get(`${a}\u0000${b}`) ?? { a, b, count: 0, rels: [] };
    e.count++;
    e.rels.push(r.id);
    edges.set(`${a}\u0000${b}`, e);
  }
  const list = [...edges.values()].sort((x, y) => (`${x.a}\u0000${x.b}` < `${y.a}\u0000${y.b}` ? -1 : 1));
  const joined = new Set(list.flatMap((e) => [e.a, e.b]));
  const byLabel = (x: LayerNode, y: LayerNode) => (x.label < y.label ? -1 : x.label > y.label ? 1 : x.id < y.id ? -1 : 1);
  const nodes = all.filter((n) => joined.has(n.id)).sort(byLabel);
  const { cols, rows } = layout(nodes, list);
  return { tier, nodes, edges: list, alone: all.filter((n) => !joined.has(n.id)).sort(byLabel), inside, cols, rows };
}

/**
 * Columns by import depth: a box with no importer in the tier is in column 0, every other one column past its
 * deepest importer, the imports that close a cycle set aside. Rows: within a column, by the average row of the boxes
 * it connects to, a few sweeps (ties by label), so connected boxes sit level.
 */
function layout(nodes: LayerNode[], edges: LayerEdge[]): { cols: number; rows: number } {
  const out = new Map<string, string[]>(), into = new Map<string, string[]>();
  for (const e of edges) {
    out.set(e.a, [...(out.get(e.a) ?? []), e.b]);
    into.set(e.b, [...(into.get(e.b) ?? []), e.a]);
  }
  // Imports that close a cycle, found by a depth-first walk in a fixed order.
  const state = new Map<string, 1 | 2>(), back = new Set<string>();
  for (const start of nodes) {
    if (state.has(start.id)) continue;
    const stack: { id: string; next: number }[] = [{ id: start.id, next: 0 }];
    state.set(start.id, 1);
    while (stack.length) {
      const top = stack.at(-1)!, kids = out.get(top.id) ?? [];
      if (top.next >= kids.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const k = kids[top.next++]!;
      if (state.get(k) === 1) back.add(`${top.id}\u0000${k}`);
      else if (!state.has(k)) {
        state.set(k, 1);
        stack.push({ id: k, next: 0 });
      }
    }
  }
  const col = new Map(nodes.map((n) => [n.id, 0]));
  const forward = edges.filter((e) => !back.has(`${e.a}\u0000${e.b}`));
  for (let pass = 0, moved = true; moved && pass <= nodes.length; pass++) {
    moved = false;
    for (const e of forward) if (col.get(e.b)! < col.get(e.a)! + 1) col.set(e.b, col.get(e.a)! + 1), (moved = true);
  }
  const cols = Math.max(0, ...col.values()) + 1;
  const byCol = Array.from({ length: cols }, (_, c) => nodes.filter((n) => col.get(n.id) === c));
  const row = new Map<string, number>();
  byCol.forEach((list) => list.forEach((n, j) => row.set(n.id, j)));
  for (let sweep = 0; sweep < 4; sweep++)
    for (const list of sweep % 2 ? [...byCol].reverse() : byCol) {
      const centre = (n: LayerNode) => {
        const near = [...(out.get(n.id) ?? []), ...(into.get(n.id) ?? [])];
        return near.length ? near.reduce((a, id) => a + row.get(id)!, 0) / near.length : row.get(n.id)!;
      };
      const ranked = list.map((n) => ({ n, c: centre(n), was: row.get(n.id)! })).sort((p, q) => p.c - q.c || p.was - q.was);
      ranked.forEach((r, j) => row.set(r.n.id, j));
    }
  for (const n of nodes) {
    n.col = col.get(n.id)!;
    n.row = row.get(n.id)!;
  }
  return { cols, rows: Math.max(0, ...byCol.map((l) => l.length)) };
}

type Table = Extract<Fact, { kind: "supabase.table" }>;
export type DbItem = { fact: string | null; name: string; detail: string; note: string; tone: string; uses: string[]; rels: string[]; flags: Flag[] };
export type DbLayer = { tables: DbItem[]; functions: DbItem[]; buckets: DbItem[]; notRead: string[] };

/** What the database tier holds, as the snapshot records it, and what it doesn't record yet. */
export const NOT_READ = [
  "Foreign keys between tables: the migrations are read for tables and their RLS only, so how tables refer to each other isn't in the snapshot yet.",
  "Triggers, and which tables a database function reads or writes: function bodies aren't read.",
  "What each RLS policy allows: only how many policies a table has is recorded.",
];

export function dbLayer(s: Snapshot): DbLayer {
  const callsTo = (id: string | null, kind: string) => s.relationships.filter((r) => r.kind === kind && r.from.type === "file" && (id === null ? r.to === null : r.to?.type === "fact" && r.to.id === id));
  // How the code uses a table or bucket: each context's operations, with how many call sites make them.
  const uses = (accesses: Fact[]) => {
    const count = new Map<string, number>();
    for (const f of accesses) {
      if (f.kind !== "supabase.table-access" && f.kind !== "supabase.bucket-access") continue;
      const k = `${CONTEXT_WORD[f.data.context]}: ${f.data.operation}`;
      count.set(k, (count.get(k) ?? 0) + f.evidence.length);
    }
    return [...count].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, n]) => `${k} × ${n}`);
  };
  const tableUses = accessesByTable(s);
  const tables = s.facts.filter((f): f is Table => f.kind === "supabase.table").map((t) => {
    const l = rlsLabel(t.data.rls), rels = callsTo(t.id, "accesses-table").map((r) => r.id);
    return {
      fact: t.id, name: t.data.schema === "public" ? t.data.name : `${t.data.schema}.${t.data.name}`, detail: l.text, note: l.note, tone: l.tone,
      uses: uses(tableUses.get(t.id) ?? []),
      rels, flags: flagsOf(s, (f) => f.refs.some((x) => x.type === "fact" && x.id === t.id)),
    };
  });
  const functions: DbItem[] = s.facts.flatMap((f) => (f.kind === "supabase.rpc" ? [f] : [])).map((f) => {
    const rels = callsTo(f.id, "calls-rpc").map((r) => r.id);
    return { fact: f.id, name: `${f.data.name}()`, detail: plural(rels.length, "call"), note: f.data.declaredIn ? `Declared in ${f.data.declaredIn}` : "Not declared in the migrations", tone: "neutral", uses: [], rels, flags: [] };
  });
  const unnamed = callsTo(null, "calls-rpc").map((r) => r.id);
  if (unnamed.length) functions.push({ fact: null, name: "Called by a name UnderGit couldn't read", detail: plural(unnamed.length, "call"), note: "The function's name is computed at run time.", tone: "neutral", uses: [], rels: unnamed, flags: [] });
  const buckets = s.facts.flatMap((f) => (f.kind === "supabase.bucket" ? [f] : [])).map((b) => {
    const rels = callsTo(b.id, "accesses-bucket").map((r) => r.id);
    return { fact: b.id, name: b.data.name, detail: plural(rels.length, "call"), note: "Storage bucket", tone: "neutral", uses: uses(s.facts.filter((f) => f.kind === "supabase.bucket-access" && f.data.bucket === b.data.name)), rels, flags: [] };
  });
  return { tables, functions, buckets, notRead: NOT_READ };
}
