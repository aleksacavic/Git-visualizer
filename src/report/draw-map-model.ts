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

/** A box. `files` are the application files drawn in it (the viewer opens them on a click); none for Supabase's. */
export type Node = { id: string; tier: TierKey; label: string; detail: string; title: string; weight: number; files?: string[] };
export type Edge = { from: string; to: string; kind: EdgeKind; count: number };

const MAX_PER_TIER = 9;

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

export type MapModel = { nodes: Node[]; edges: Edge[]; offMap: number };

export function buildMap(s: Snapshot): MapModel {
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
          const rls = rlsLabel(fact.data.rls).text.replace(" (deny all)", "");
          nodes.set(id, { id, tier: "supabase", label: name, detail: rls, title: `Table ${fact.data.schema}.${fact.data.name}: ${rls}`, weight: 0, files: [] });
        }
        return id;
      }
      case "supabase.bucket": {
        const id = `supabase:${fact.id}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: fact.data.name, detail: "Storage bucket", title: `Storage bucket ${fact.data.name}`, weight: 0, files: [] });
        return id;
      }
      case "supabase.rpc":
        return rpcNode();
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
    if (to === "supabase:rpc") rpcCalls += r.evidence.length;
    const kind: EdgeKind = r.kind === "imports" ? "imports" : r.kind === "invokes-function" ? "invokes" : "data";
    if (nodes.get(to)!.tier === nodes.get(from)!.tier) continue; // inside one tier: not drawn (spec §7)
    const key = `${from}\u0000${to}\u0000${kind}`;
    const e = edges.get(key) ?? { from, to, kind, count: 0 };
    e.count++;
    edges.set(key, e);
    nodes.get(to)!.weight += nodes.get(to)!.tier === "supabase" ? 1 : 0;
  }
  for (const n of nodes.values()) {
    if (n.tier === "supabase") continue;
    n.detail = plural(n.weight, "file");
  }
  for (const n of nodes.values()) {
    if (n.id !== "supabase:rpc") continue;
    n.detail = plural(rpcCalls, "call") + (unnamedRpc === 0 ? "" : `, ${num(unnamedRpc)} unnamed`);
    if (unnamedRpc > 0) n.title += `; ${plural(unnamedRpc, "call")} by a name UnderGit couldn't read`;
  }
  // Two code boxes never share a label (apps/web/lib and apps/web/src/lib): keep src/, then show the whole path.
  for (const longer of [(n: Node) => shortName(n.title, workspaces, true), (n: Node) => n.title]) {
    const seen = new Map<string, Node[]>();
    for (const n of nodes.values()) if (n.tier !== "supabase") seen.set(n.label, [...(seen.get(n.label) ?? []), n]);
    for (const same of seen.values()) if (same.length > 1) for (const n of same) n.label = longer(n);
  }
  return fold({ nodes: [...nodes.values()], edges: [...edges.values()], offMap });
}

/** Keeps the busiest folders of each tier and folds the rest into one "more" node, so the map stays readable. */
function fold(m: MapModel): MapModel {
  const keep = new Map<string, string>();
  const out: Node[] = [];
  for (const t of TIERS) {
    const tier = m.nodes.filter((n) => n.tier === t.key).sort((a, b) => b.weight - a.weight || (a.label < b.label ? -1 : 1));
    const shown = tier.length > MAX_PER_TIER ? tier.slice(0, MAX_PER_TIER - 1) : tier;
    for (const n of shown) keep.set(n.id, n.id);
    out.push(...shown.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)));
    const rest = tier.slice(shown.length);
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
    const x = edges.get(key) ?? { from, to, kind: e.kind, count: 0 };
    x.count += e.count;
    edges.set(key, x);
  }
  const order = (e: Edge) => `${e.from}\u0000${e.to}\u0000${e.kind}`;
  return { nodes: out, edges: [...edges.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1)), offMap: m.offMap };
}
