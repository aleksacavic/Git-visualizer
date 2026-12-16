// The layered map (spec §7): a fixed tier grid, Browser UI → shared code → server/API → edge functions → Supabase,
// at folder level, with counts on the arrows. Drawn here as a static SVG (no script), plus the same edges as a table.
import type { Context, Fact, Snapshot } from "../schema.ts";
import { isConversionEligible } from "../analyse/metrics.ts";
import { html, join, type Html } from "./html.ts";
import { num, plural, rlsLabel } from "./labels.ts";
import { resolveTokens, tokenPx } from "./page.ts";

export const TIERS = [
  { key: "browser", name: "Browser UI", note: "runs in the visitor's browser" },
  { key: "shared", name: "Shared code", note: "hooks, lib: used by both sides" },
  { key: "server", name: "Server & API", note: "runs on your server" },
  { key: "edge", name: "Edge functions", note: "run on Supabase" },
  { key: "supabase", name: "Supabase", note: "tables, buckets, RPC" },
] as const;
type TierKey = (typeof TIERS)[number]["key"];
const TIER_OF: Partial<Record<Context, TierKey>> = { browser: "browser", shared: "shared", server: "server", edge: "edge" };
const TIER_INDEX = new Map(TIERS.map((t, i) => [t.key as TierKey, i]));

export type EdgeKind = "imports" | "data" | "invokes";
export const EDGE_WORD: Record<EdgeKind, [string, string]> = {
  imports: ["import", "imports"],
  data: ["Supabase call", "Supabase calls"],
  invokes: ["function call", "function calls"],
};

type Node = { id: string; tier: TierKey; label: string; detail: string; title: string; weight: number };
type Edge = { from: string; to: string; kind: EdgeKind; count: number };

const MAX_PER_TIER = 9;

/** The folder a file is drawn in: two levels deep, or the function's own folder under supabase/functions/. */
export function folderOf(path: string): string {
  const parts = path.split("/").slice(0, -1);
  const fn = parts.findIndex((p, i) => p === "functions" && parts[i - 1] === "supabase");
  if (fn !== -1) return parts.slice(0, Math.min(parts.length, fn + 2)).join("/");
  return parts.length === 0 ? "(top level)" : parts.slice(0, 2).join("/");
}

/** A folder under supabase/functions/ is shown by the function's own name; any other folder by its path. */
function shortName(folder: string): string {
  const m = /(?:^|\/)supabase\/functions\/([^/]+)$/.exec(folder);
  return m ? m[1]! : folder;
}

export type MapModel = { nodes: Node[]; edges: Edge[]; offMap: number };

export function buildMap(s: Snapshot): MapModel {
  const nodeOfFile = new Map<string, string>();
  const nodes = new Map<string, Node>();
  let offMap = 0;
  for (const f of s.inventory) {
    if (!isConversionEligible(f)) continue; // application code (spec §4), the same files the metrics count
    const tier = f.context ? TIER_OF[f.context] : undefined;
    if (!tier) {
      offMap++;
      continue;
    }
    const folder = folderOf(f.path);
    const id = `${tier}:${folder}`;
    const n = nodes.get(id) ?? { id, tier, label: shortName(folder), detail: "", title: folder, weight: 0 };
    n.weight++;
    nodes.set(id, n);
    nodeOfFile.set(f.path, id);
  }
  const facts = new Map(s.facts.map((f) => [f.id, f]));
  const nodeOfFact = (fact: Fact): string | null => {
    switch (fact.kind) {
      case "supabase.table": {
        const id = `supabase:${fact.id}`;
        if (!nodes.has(id)) {
          const name = fact.data.schema === "public" ? fact.data.name : `${fact.data.schema}.${fact.data.name}`;
          const rls = rlsLabel(fact.data.rls).text.replace(" (deny all)", "");
          nodes.set(id, { id, tier: "supabase", label: name, detail: rls, title: `Table ${fact.data.schema}.${fact.data.name}: ${rls}`, weight: 0 });
        }
        return id;
      }
      case "supabase.bucket": {
        const id = `supabase:${fact.id}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: fact.data.name, detail: "Storage bucket", title: `Storage bucket ${fact.data.name}`, weight: 0 });
        return id;
      }
      case "supabase.rpc": {
        const id = "supabase:rpc";
        if (!nodes.has(id)) nodes.set(id, { id, tier: "supabase", label: "RPC functions", detail: "", title: "Database functions called with .rpc()", weight: 0 });
        return id;
      }
      case "supabase.edge-function": {
        const id = `edge:${folderOf(`${fact.data.path}/index.ts`)}`;
        if (!nodes.has(id)) nodes.set(id, { id, tier: "edge", label: shortName(folderOf(`${fact.data.path}/index.ts`)), detail: "", title: folderOf(`${fact.data.path}/index.ts`), weight: 0 });
        return id;
      }
      default:
        return null;
    }
  };
  const edges = new Map<string, Edge>();
  for (const r of s.relationships) {
    if (r.from.type !== "file" || r.to === null) continue;
    const from = nodeOfFile.get(r.from.path);
    if (!from) continue;
    let to: string | null | undefined;
    if (r.to.type === "file") to = nodeOfFile.get(r.to.path);
    else {
      const fact = facts.get(r.to.id);
      to = fact ? nodeOfFact(fact) : null;
    }
    if (!to || to === from) continue;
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
  for (const n of nodes.values()) if (n.id === "supabase:rpc") n.detail = plural([...edges.values()].filter((e) => e.to === n.id).reduce((a, e) => a + e.count, 0), "call");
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
      out.push({ id, tier: t.key, label: `${plural(rest.length, `more ${what}`, `more ${what}s`)}`, detail: "", title: rest.map((n) => n.label).join(", "), weight: 0 });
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

// Geometry, in the SVG's own units (it scales to the width of its card), from the design tokens (D-9).
export type MapGeometry = {
  column: number; gapX: number; node: number; gapY: number; head: number; line: number;
  pad: number; inset: number; radius: number; countPad: number; arrow: number;
};
export function mapGeometry(tokens: Map<string, string> = resolveTokens()): MapGeometry {
  const px = (name: string) => tokenPx(tokens, `--map-${name}`);
  return {
    column: px("column-width"), gapX: px("column-gap"), node: px("row-height"), gapY: px("row-gap"), head: px("head-height"),
    line: px("line-height"), pad: px("pad"), inset: px("node-inset"), radius: px("node-radius"), countPad: px("count-pad"),
    arrow: px("arrow-size"),
  };
}
let geometry: MapGeometry | null = null;
// A digit's width in the count's font (--type-chart-marker), to size the pill behind it: an estimate of how wide text
// renders, not a design value.
const DIGIT_WIDTH = 7;

/** Cuts a label to `max` characters (code points, so a character outside the BMP is never split). */
function clip(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("")}…`;
}

export function renderMap(m: MapModel, g: MapGeometry = (geometry ??= mapGeometry())): Html {
  const { column: COL_W, gapX: GAP_X, node: NODE_H, gapY: GAP_Y, head: HEAD, pad: PAD, line: LINE } = g;
  const arrowGap = (g.arrow * 3) / 4; // the arrow's head stops this short of the box
  if (m.nodes.length === 0) return html`<p class="note">Nothing to draw: gitviz found no application code whose context (browser, server or edge) it could tell, and no Supabase table, bucket or function.</p>`;
  const pos = new Map<string, { x: number; y: number }>();
  let height = HEAD;
  TIERS.forEach((t, i) => {
    const x = PAD + i * (COL_W + GAP_X);
    m.nodes.filter((n) => n.tier === t.key).forEach((n, j) => pos.set(n.id, { x, y: HEAD + j * (NODE_H + GAP_Y) }));
    height = Math.max(height, HEAD + m.nodes.filter((n) => n.tier === t.key).length * (NODE_H + GAP_Y));
  });
  const width = PAD * 2 + TIERS.length * COL_W + (TIERS.length - 1) * GAP_X;
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const heads = TIERS.map((t, i) => {
    const x = PAD + i * (COL_W + GAP_X);
    const none = m.nodes.some((n) => n.tier === t.key) ? "" : " · none found";
    return html`<text class="map-tier" x="${x}" y="${LINE}">${t.name}</text><text class="map-tier-note" x="${x}" y="${2 * LINE}">${t.note}${none}</text>`;
  });
  // Count labels sit near the arrow's head; one that would overlap a label already placed slides back along its curve.
  const placed: { x: number; y: number }[] = [];
  const free = (x: number, y: number) => placed.every((p) => Math.abs(p.x - x) > LINE + PAD || Math.abs(p.y - y) > LINE + PAD / 4);
  const isForward = (e: Edge) => TIER_INDEX.get(byId.get(e.from)!.tier)! < TIER_INDEX.get(byId.get(e.to)!.tier)!;
  // Each arrow leaves and enters a box at its own point along the side, ordered by where its other end is, so arrows
  // that share a box (or a row) don't run on top of each other.
  const sides = new Map<string, { edge: number; end: "from" | "to"; other: { x: number; y: number } }[]>();
  m.edges.forEach((e, i) => {
    const fwd = isForward(e);
    for (const [end, node, other, side] of [["from", e.from, e.to, fwd ? "R" : "L"], ["to", e.to, e.from, fwd ? "L" : "R"]] as const) {
      const key = `${node}\u0000${side}`;
      sides.set(key, [...(sides.get(key) ?? []), { edge: i, end, other: pos.get(other)! }]);
    }
  });
  const portY = new Map<string, number>();
  for (const [key, list] of sides) {
    const node = pos.get(key.split("\u0000")[0]!)!;
    list.sort((p, q) => p.other.y - q.other.y || p.other.x - q.other.x);
    list.forEach((p, k) => portY.set(`${p.edge}:${p.end}`, node.y + PAD + ((k + 1) * (NODE_H - 2 * PAD)) / (list.length + 1)));
  }
  // An arrow between neighbouring tiers is one curve. One that skips a tier leaves its box, runs along the gap between
  // two rows (a corridor) past the tiers it skips, and curves into its target, so it never passes under a box.
  const rows = Math.max(1, ...TIERS.map((t) => m.nodes.filter((n) => n.tier === t.key).length));
  const corridors = Array.from({ length: rows + 1 }, (_, j) => HEAD - GAP_Y / 2 + j * (NODE_H + GAP_Y));
  const corridorUse = new Map<number, number>();
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = (x2 - x1) / 2;
    return {
      d: `C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`,
      at: (t: number) => {
        const u = 1 - t;
        return { x: u * u * u * x1 + 3 * u * u * t * (x1 + dx) + 3 * u * t * t * (x2 - dx) + t * t * t * x2, y: u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2 };
      },
    };
  };
  const edges = m.edges.map((e, i) => {
    const a = pos.get(e.from)!, b = pos.get(e.to)!;
    const forward = isForward(e);
    const dir = forward ? 1 : -1;
    const span = Math.abs(TIER_INDEX.get(byId.get(e.from)!.tier)! - TIER_INDEX.get(byId.get(e.to)!.tier)!);
    const x1 = forward ? a.x + COL_W : a.x, x2 = forward ? b.x - arrowGap : b.x + COL_W + arrowGap;
    const y1 = Math.round(portY.get(`${i}:from`)!), y2 = Math.round(portY.get(`${i}:to`)!);
    // Where the count label may go, nearest the arrow's head first.
    const spots: { x: number; y: number }[] = [];
    let d: string;
    if (span <= 1) {
      const c = curve(x1, y1, x2, y2);
      d = `M${x1} ${y1} ${c.d}`;
      for (let t = 1 - LINE / Math.max(Math.abs(x2 - x1), 2 * LINE); t > 0.1; t -= 0.06) spots.push(c.at(t));
    } else {
      const mid = (y1 + y2) / 2;
      const j = corridors.reduce((best, y, k) => (Math.abs(y - mid) < Math.abs(corridors[best]! - mid) ? k : best), 0);
      const used = corridorUse.get(j) ?? 0;
      corridorUse.set(j, used + 1);
      const yc = Math.round(corridors[j]! + ((used % 3) - 1) * (PAD / 2));
      const xa = x1 + (dir * GAP_X) / 2, xb = x2 - dir * (GAP_X / 2 - arrowGap);
      const first = curve(x1, y1, xa, yc), last = curve(xb, yc, x2, y2);
      d = `M${x1} ${y1} ${first.d} L${xb} ${yc} ${last.d}`;
      for (let t = 0.6; t > 0.1; t -= 0.1) spots.push(last.at(t));
      for (let x = xb; dir * (xa - x) < 0; x -= dir * (GAP_X / 4)) spots.push({ x, y: yc });
    }
    const spot = spots.find((p) => free(p.x, p.y)) ?? spots[0] ?? { x: x2, y: y2 };
    placed.push(spot);
    const lx = Math.round(spot.x), ly = Math.round(spot.y);
    const word = EDGE_WORD[e.kind][e.count === 1 ? 0 : 1];
    const title = `${byId.get(e.from)!.label} → ${byId.get(e.to)!.label}: ${num(e.count)} ${word}`;
    const label = num(e.count);
    const w = g.countPad + label.length * DIGIT_WIDTH;
    return html`<g class="map-edge map-edge-${e.kind}"><title>${title}</title><path class="map-hit" d="${d}"/><path class="map-line" d="${d}" marker-end="url(#gv-arrow-${e.kind})"/><rect class="map-count-bg" x="${lx - w / 2}" y="${ly - LINE / 2}" width="${w}" height="${LINE}" rx="${LINE / 2}"/><text class="map-count" x="${lx}" y="${ly + PAD / 2}" text-anchor="middle">${label}</text></g>`;
  });
  const nodes = m.nodes.map((n) => {
    const p = pos.get(n.id)!;
    return html`<g class="map-node map-node-${n.tier}"><title>${n.title}</title><rect x="${p.x}" y="${p.y}" width="${COL_W}" height="${NODE_H}" rx="${g.radius}"/><text class="map-node-label" x="${p.x + g.inset}" y="${p.y + LINE + 1}">${clip(n.label, 22)}</text><text class="map-node-detail" x="${p.x + g.inset}" y="${p.y + 2 * LINE}">${clip(n.detail, 26)}</text></g>`;
  });
  const markers = (["imports", "data", "invokes"] as const).map((k) =>
    html`<marker id="gv-arrow-${k}" class="map-arrow-${k}" viewBox="0 0 ${g.arrow} ${g.arrow}" refX="${g.arrow - 1}" refY="${g.arrow / 2}" markerWidth="${g.arrow}" markerHeight="${g.arrow}" orient="auto-start-reverse"><path d="M0 0 L${g.arrow} ${g.arrow / 2} L0 ${g.arrow} z"/></marker>`);
  return html`<svg class="map-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Layered map of the code, from browser to Supabase. The same connections are listed in the table below."><defs>${markers}</defs>${heads}${edges}${nodes}</svg>`;
}

export function renderMapTable(m: MapModel): Html {
  if (m.edges.length === 0) return html`<p class="note">No connections between tiers were found.</p>`;
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const tierName = (id: string) => TIERS.find((t) => t.key === byId.get(id)!.tier)!.name;
  const rows = [...m.edges].sort((a, b) => b.count - a.count || (a.from < b.from ? -1 : 1)).map((e) =>
    html`<tr><td>${tierName(e.from)} · <code>${byId.get(e.from)!.label}</code></td><td>${tierName(e.to)} · <code>${byId.get(e.to)!.label}</code></td><td>${EDGE_WORD[e.kind][1]}</td><td class="num">${num(e.count)}</td></tr>`);
  return html`<table class="data"><thead><tr><th>From</th><th>To</th><th>Kind</th><th class="num">Count</th></tr></thead><tbody>${join(rows)}</tbody></table>`;
}
