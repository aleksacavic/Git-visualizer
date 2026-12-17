// The layered map (spec §7): a fixed tier grid, App UI (browser or phone) → shared code → server/API → edge functions → Supabase,
// at folder level, with counts on the arrows. This file builds the map's model from a snapshot (boxes, arrows, folding);
// draw-map-svg.ts draws it as a static SVG (no script) and as a table. draw-map.ts is the one place both are imported
// from. Split from one file only for length (audit P6-13): the output is the same (the goldens).
import type { Context, Fact, Snapshot } from "../core/schema.ts";
import { isConversionEligible } from "../core/analyse/metrics.ts";
import { num, plural, rlsLabel } from "./labels.ts";

export const TIERS = [
  { key: "browser", name: "App UI", note: "runs in the browser or on a phone" },
  { key: "shared", name: "Shared code", note: "hooks, lib: used by both sides" },
  { key: "server", name: "Server & API", note: "runs on your server" },
  { key: "edge", name: "Edge functions", note: "run on Supabase" },
  { key: "supabase", name: "Supabase", note: "tables, buckets, RPC" },
] as const;
export type TierKey = (typeof TIERS)[number]["key"];
const TIER_OF: Partial<Record<Context, TierKey>> = { browser: "browser", shared: "shared", server: "server", edge: "edge" };
export const TIER_INDEX = new Map(TIERS.map((t, i) => [t.key as TierKey, i]));

export type EdgeKind = "imports" | "data" | "invokes";
export const EDGE_WORD: Record<EdgeKind, [string, string]> = {
  imports: ["import", "imports"],
  data: ["Supabase call", "Supabase calls"],
  invokes: ["function call", "function calls"],
};

/**
 * A box. `files` are the application files drawn in it (the viewer opens them on a click); none for Supabase's.
 * The viewer's map can open a box out into its contents (MapView): the box is then `open`, and each of its files (or
 * RPC functions) is a box of its own whose `group` is the open box's id; a file's box has its `path`. A table's box has
 * its RLS label's `tone` (rlsLabel), so a drawing never reads it back from the words.
 */
export type Node = {
  id: string; tier: TierKey; label: string; detail: string; title: string; weight: number; files?: string[];
  group?: string; open?: boolean; path?: string; tone?: ReturnType<typeof rlsLabel>["tone"];
};
/**
 * An arrow. `rels`: the ids of the relationships it carries, one per counted link (so `count` is their number), for
 * the viewer's side panel (D-29); the command line's map draws only the count.
 */
export type Edge = { from: string; to: string; kind: EdgeKind; count: number; rels?: string[] };

const MAX_PER_TIER = 9;
/** Between an open box's id and what it holds, in the id of a box inside it. */
export const INSIDE = "\u0001";
/** The id of the box that gathers what doesn't fit in an open box (MapView's limit). */
export const moreInside = (group: string) => `${group}${INSIDE}(more)`;

/**
 * What the viewer's map shows beyond the command line's (docs/architecture.md §7): the boxes opened out into their
 * contents, each to at most its number of boxes (the rest gathered in one), and the tiers shown whole, not folded.
 * Without it the map is the command line's, unchanged.
 */
export type MapView = { expand?: ReadonlyMap<string, number>; unfold?: ReadonlySet<TierKey> };

/** The workspace a path is in: the deepest of `workspaces` (folders holding a package.json) above it, or null. */
function workspaceOf(path: string, workspaces: ReadonlySet<string>): string | null {
  const parts = path.split("/");
  for (let i = parts.length - 1; i > 0; i--) {
    const dir = parts.slice(0, i).join("/");
    if (workspaces.has(dir)) return dir;
  }
  return null;
}

/**
 * The folder a file is drawn in: the function's own folder under supabase/functions/; in a workspace of a monorepo
 * (a folder below the root holding a package.json), one folder into its code, past src/ (apps/web/src/features);
 * otherwise two levels deep.
 */
export function folderOf(path: string, workspaces: ReadonlySet<string> = new Set()): string {
  const parts = path.split("/").slice(0, -1);
  const fn = parts.findIndex((p, i) => p === "functions" && parts[i - 1] === "supabase");
  if (fn !== -1) return parts.slice(0, Math.min(parts.length, fn + 2)).join("/");
  if (parts.length === 0) return "(top level)";
  const ws = workspaceOf(path, workspaces);
  if (ws) {
    const depth = ws.split("/").length;
    return parts.slice(0, depth + (parts[depth] === "src" ? 2 : 1)).join("/");
  }
  return parts.slice(0, 2).join("/");
}

/**
 * A folder under supabase/functions/ is shown by the function's own name; one in a workspace by the workspace's name
 * and the folder, src/ left out (web/features); any other folder by its path.
 */
export function shortName(folder: string, workspaces: ReadonlySet<string> = new Set(), keepSrc = false): string {
  const m = /(?:^|\/)supabase\/functions\/([^/]+)$/.exec(folder);
  if (m) return m[1]!;
  const ws = workspaces.has(folder) ? folder : workspaceOf(folder + "/x", workspaces);
  if (!ws) return folder;
  const rest = folder.slice(ws.length + 1).split("/").filter((p) => p && (keepSrc || p !== "src"));
  return [ws.slice(ws.lastIndexOf("/") + 1), ...rest].join("/");
}

/** The folders holding a package.json of the project, below the root: the workspaces the map goes into. */
function workspacesOf(s: Snapshot): Set<string> {
  return new Set(s.inventory.filter((f) => f.category === "config" && f.path.endsWith("/package.json")).map((f) => f.path.slice(0, -"/package.json".length)));
}

/**
 * `isolated`: the viewer shows only some boxes and what they connect to, so an empty tier may have boxes elsewhere.
 * `detail`: the viewer's own lines of the boxes inside open boxes, which `edges` draws bundled from the open box.
 */
export type MapModel = { nodes: Node[]; edges: Edge[]; offMap: number; isolated?: boolean; detail?: Edge[] };

export function buildMap(s: Snapshot, view: MapView = {}): MapModel {
  const expand = view.expand ?? new Map<string, number>();
  const nodeOfFile = new Map<string, string>();
  const nodes = new Map<string, Node>();
  let offMap = 0;
  const workspaces = workspacesOf(s);
  for (const f of s.inventory) {
    if (!isConversionEligible(f)) continue; // application code (spec §4), the same files the metrics count
    const tier = f.context ? TIER_OF[f.context] : undefined;
    if (!tier) {
      offMap++;
      continue;
    }
    const folder = folderOf(f.path, workspaces);
    const id = `${tier}:${folder}`;
    const n = nodes.get(id) ?? { id, tier, label: shortName(folder, workspaces), detail: "", title: folder, weight: 0, files: [] };
    n.weight++;
    (n.files ??= []).push(f.path);
    nodes.set(id, n);
    nodeOfFile.set(f.path, id);
    if (expand.has(id)) {
      n.open = true;
      const child = `${id}${INSIDE}${f.path}`;
      nodes.set(child, { id: child, tier, label: f.path.startsWith(`${folder}/`) ? f.path.slice(folder.length + 1) : f.path, detail: plural(f.lines, "line"), title: f.path, weight: 0, files: [f.path], group: id, path: f.path });
      nodeOfFile.set(f.path, child);
    }
  }
  const facts = new Map(s.facts.map((f) => [f.id, f]));
  const rpcNode = () => {
    const id = "supabase:rpc";
    if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: "RPC functions", detail: "", title: "Database functions called with .rpc()", weight: 0, files: [] });
    return id;
  };
  // Call sites (one evidence line each) of .rpc(), and those whose function name UnderGit couldn't read: still calls to
  // a database function.
  let rpcCalls = 0, unnamedRpc = 0;
  const nodeOfFact = (fact: Fact): string | null => {
    switch (fact.kind) {
      case "supabase.table": {
        const id = `supabase:${fact.id}`;
        if (!nodes.has(id)) {
          const name = fact.data.schema === "public" ? fact.data.name : `${fact.data.schema}.${fact.data.name}`;
          const label = rlsLabel(fact.data.rls), rls = label.text.replace(" (deny all)", "");
          nodes.set(id, { id, tier: "supabase", label: name, detail: rls, title: `Table ${fact.data.schema}.${fact.data.name}: ${rls}`, weight: 0, files: [], tone: label.tone });
        }
        return id;
      }
      case "supabase.bucket": {
        const id = `supabase:${fact.id}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: fact.data.name, detail: "Storage bucket", title: `Storage bucket ${fact.data.name}`, weight: 0, files: [] });
        return id;
      }
      case "supabase.rpc": {
        const rpc = rpcNode();
        if (!expand.has(rpc)) return rpc;
        nodes.get(rpc)!.open = true;
        const id = `${rpc}${INSIDE}${fact.id}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: fact.data.name, detail: "", title: `Database function ${fact.data.name}, called with .rpc()`, weight: 0, files: [], group: rpc });
        return id;
      }
      case "supabase.edge-function": {
        const id = `edge:${folderOf(`${fact.data.path}/index.ts`)}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "edge", label: shortName(folderOf(`${fact.data.path}/index.ts`)), detail: "", title: folderOf(`${fact.data.path}/index.ts`), weight: 0, files: [] });
        return id;
      }
      default:
        return null;
    }
  };
  const edges = new Map<string, Edge>();
  const callsTo = new Map<string, number>(); // call sites of each RPC function, when the RPC box is open
  for (const r of s.relationships) {
    if (r.from.type !== "file") continue;
    const from = nodeOfFile.get(r.from.path);
    if (!from) continue;
    let to: string | null | undefined;
    if (r.to === null) {
      if (r.kind !== "calls-rpc") continue;
      to = rpcNode();
      unnamedRpc += r.evidence.length;
    } else if (r.to.type === "file") to = nodeOfFile.get(r.to.path);
    else {
      const fact = facts.get(r.to.id);
      to = fact ? nodeOfFact(fact) : null;
    }
    if (!to || to === from) continue;
    if (to === "supabase:rpc" || nodes.get(to)!.group === "supabase:rpc") rpcCalls += r.evidence.length;
    if (nodes.get(to)!.group === "supabase:rpc") callsTo.set(to, (callsTo.get(to) ?? 0) + r.evidence.length);
    const kind: EdgeKind = r.kind === "imports" ? "imports" : r.kind === "invokes-function" ? "invokes" : "data";
    if (nodes.get(to)!.tier === nodes.get(from)!.tier) continue; // inside one tier: not drawn (spec §7)
    const key = `${from}\u0000${to}\u0000${kind}`;
    const e = edges.get(key) ?? { from, to, kind, count: 0, rels: [] };
    e.count++;
    e.rels!.push(r.id);
    edges.set(key, e);
    nodes.get(to)!.weight += nodes.get(to)!.tier === "supabase" ? 1 : 0;
    for (const end of [from, to]) if (nodes.get(end)!.path !== undefined) nodes.get(end)!.weight++; // a file's: its arrows
  }
  for (const n of nodes.values()) {
    if (n.group !== undefined) n.detail = n.path === undefined ? plural(callsTo.get(n.id) ?? 0, "call") : n.detail;
    else if (n.tier !== "supabase") n.detail = plural(n.weight, "file");
  }
  for (const n of nodes.values()) {
    if (n.id !== "supabase:rpc") continue;
    n.detail = plural(rpcCalls, "call") + (unnamedRpc === 0 ? "" : `, ${num(unnamedRpc)} unnamed`);
    if (unnamedRpc > 0) n.title += `; ${plural(unnamedRpc, "call")} by a name UnderGit couldn't read`;
  }
  // Two code boxes never share a label (apps/web/lib and apps/web/src/lib): keep src/, then show the whole path.
  for (const longer of [(n: Node) => shortName(n.title, workspaces, true), (n: Node) => n.title]) {
    const seen = new Map<string, Node[]>();
    for (const n of nodes.values()) if (n.tier !== "supabase" && n.group === undefined) seen.set(n.label, [...(seen.get(n.label) ?? []), n]);
    for (const same of seen.values()) if (same.length > 1) for (const n of same) n.label = longer(n);
  }
  return fold({ nodes: [...nodes.values()], edges: [...edges.values()], offMap }, view);
}

/** Two arrows' relationship ids as one sorted list, as the snapshot sorts them. */
const merged = (a: string[] | undefined, b: string[] | undefined): string[] => [...(a ?? []), ...(b ?? [])].sort();

/**
 * Keeps the busiest folders of each tier and folds the rest into one "more" node, so the map stays readable; a tier
 * the view unfolds keeps them all. An open box is never folded away; what it holds follows it, at most its view's
 * limit of boxes, the busiest, the rest gathered in one "more" box inside it.
 */
function fold(m: MapModel, view: MapView): MapModel {
  const keep = new Map<string, string>();
  const out: Node[] = [];
  const byLabel = (a: Node, b: Node) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
  const busiest = (a: Node, b: Node) => b.weight - a.weight || (a.label < b.label ? -1 : 1);
  const inside = (n: Node): Node[] => {
    const all = m.nodes.filter((c) => c.group === n.id).sort(busiest);
    const limit = Math.max(2, view.expand?.get(n.id) ?? Infinity);
    const shown = all.length > limit ? all.slice(0, limit - 1) : all;
    for (const c of shown) keep.set(c.id, c.id);
    const rest = all.slice(shown.length);
    const more: Node[] = [];
    if (rest.length) {
      const id = moreInside(n.id);
      for (const c of rest) keep.set(c.id, id);
      const what = n.tier === "supabase" ? "function" : "file";
      more.push({ id, tier: n.tier, label: plural(rest.length, `more ${what}`, `more ${what}s`), detail: "", title: rest.map((c) => c.label).join(", "), weight: 0, files: rest.flatMap((c) => c.files ?? []).sort(), group: n.id });
    }
    return [...shown.sort(byLabel), ...more];
  };
  for (const t of TIERS) {
    const tier = m.nodes.filter((n) => n.tier === t.key && n.group === undefined).sort(busiest);
    const whole = view.unfold?.has(t.key) || tier.length <= MAX_PER_TIER;
    const shown = whole ? tier : [...tier.slice(0, MAX_PER_TIER - 1), ...tier.slice(MAX_PER_TIER - 1).filter((n) => n.open)];
    for (const n of shown) keep.set(n.id, n.id);
    const rest = tier.filter((n) => !keep.has(n.id));
    out.push(...[...shown].sort(byLabel).flatMap((n) => [n, ...inside(n)]));
    if (rest.length) {
      const id = `${t.key}:(more)`;
      for (const n of rest) keep.set(n.id, id);
      const what = t.key === "supabase" ? "item" : "folder";
      out.push({ id, tier: t.key, label: `${plural(rest.length, `more ${what}`, `more ${what}s`)}`, detail: "", title: rest.map((n) => n.label).join(", "), weight: 0, files: rest.flatMap((n) => n.files ?? []).sort() });
    }
  }
  const edges = new Map<string, Edge>();
  for (const e of m.edges) {
    const from = keep.get(e.from)!, to = keep.get(e.to)!;
    if (from === to) continue;
    const key = `${from}\u0000${to}\u0000${e.kind}`;
    const x = edges.get(key) ?? { from, to, kind: e.kind, count: 0, rels: [] };
    x.count += e.count;
    x.rels = merged(x.rels, e.rels);
    edges.set(key, x);
  }
  const order = (e: Edge) => `${e.from}\u0000${e.to}\u0000${e.kind}`;
  return { nodes: out, edges: [...edges.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1)), offMap: m.offMap };
}

/**
 * One line per target and kind from each open box, its count the sum of the lines of the boxes inside it; those
 * lines are kept in `detail`, for the viewer to show one box's own when it is hovered. Unchanged (the same object)
 * with no box open, as on the command line's map.
 */
export function bundle(m: MapModel): MapModel {
  const group = new Map(m.nodes.filter((n) => n.group !== undefined).map((n) => [n.id, n.group!]));
  if (group.size === 0 || m.detail) return m; // nothing open, or bundled already
  const top = (id: string) => group.get(id) ?? id;
  const edges = new Map<string, Edge>();
  for (const e of m.edges) {
    const from = top(e.from), to = top(e.to);
    if (from === to) continue;
    const key = `${from}\u0000${to}\u0000${e.kind}`;
    const b = edges.get(key) ?? { from, to, kind: e.kind, count: 0, rels: [] };
    b.count += e.count;
    b.rels = merged(b.rels, e.rels);
    edges.set(key, b);
  }
  const order = (e: Edge) => `${e.from}\u0000${e.to}\u0000${e.kind}`;
  return { ...m, edges: [...edges.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1)), detail: m.edges.filter((e) => group.has(e.from) || group.has(e.to)) };
}
