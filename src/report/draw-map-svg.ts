// The layered map drawn (spec §7): the model of draw-map-model.ts as a static SVG (no script), with counts on the
// arrows, and the same edges as a table. Platform-free; the geometry is given (src/report/map.ts reads it from the
// design tokens). Split from draw-map.ts for length only (audit P6-13).
import { html, join, type Html } from "./html.ts";
import { num } from "./labels.ts";
import { EDGE_WORD, TIER_INDEX, TIERS, type Edge, type MapModel, type Node } from "./draw-map-model.ts";

// Geometry, in the SVG's own units (it scales to the width of its card). It comes from the design tokens (D-9):
// mapGeometry in src/report/map.ts reads them; the renderer takes the result as one of its prepared assets.
export type MapGeometry = {
  column: number; gapX: number; node: number; gapY: number; head: number; line: number;
  pad: number; inset: number; radius: number; countPad: number; arrow: number;
};
// A digit's width in the count's font (--type-chart-marker), to size the pill behind it: an estimate of how wide text
// renders, not a design value.
const DIGIT_WIDTH = 7;

/** Cuts a label to `max` characters (code points, so a character outside the BMP is never split). */
function clip(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join("")}…`;
}

type Pt = { x: number; y: number };

/** A polyline drawn with rounded corners: straight runs (L) joined by quarter turns (Q). */
function roundedPath(points: Pt[], radius: number): string {
  const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  const keep = pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const a = pts[i - 1]!, c = pts[i + 1]!;
    return !((a.x === p.x && p.x === c.x) || (a.y === p.y && p.y === c.y));
  });
  const f = (n: number) => String(Math.round(n * 2) / 2);
  let d = `M${f(keep[0]!.x)} ${f(keep[0]!.y)}`;
  for (let i = 1; i < keep.length - 1; i++) {
    const a = keep[i - 1]!, b = keep[i]!, c = keep[i + 1]!;
    const inLen = Math.abs(b.x - a.x) + Math.abs(b.y - a.y), outLen = Math.abs(c.x - b.x) + Math.abs(c.y - b.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const p = { x: b.x - Math.sign(b.x - a.x) * r, y: b.y - Math.sign(b.y - a.y) * r };
    const q = { x: b.x + Math.sign(c.x - b.x) * r, y: b.y + Math.sign(c.y - b.y) * r };
    d += ` L${f(p.x)} ${f(p.y)} Q${f(b.x)} ${f(b.y)} ${f(q.x)} ${f(q.y)}`;
  }
  const last = keep[keep.length - 1]!;
  return `${d} L${f(last.x)} ${f(last.y)}`;
}

/**
 * Gives each run a place in its channel so that no two overlap: `runs` are spans along the channel (a vertical run's
 * y range in a gap, a horizontal run's gap range in a corridor); runs whose spans come within `space` share no slot.
 */
function assignSlots(runs: { lo: number; hi: number }[], space: number): number[] {
  const order = runs.map((_, i) => i).sort((a, b) => runs[a]!.lo - runs[b]!.lo || runs[a]!.hi - runs[b]!.hi);
  const ends: number[] = [];
  const slot: number[] = [];
  for (const i of order) {
    const r = runs[i]!;
    let k = ends.findIndex((end) => end + space < r.lo);
    if (k === -1) k = ends.push(r.hi) - 1;
    else ends[k] = r.hi;
    slot[i] = k;
  }
  return slot;
}

/**
 * The row of each box: within a tier, boxes are ordered by the average row of the boxes they connect to (a few sweeps
 * back and forth), so connected boxes sit level and arrows run short. Ties keep the model's order; a folded "more"
 * box stays last.
 */
function rowOrder(m: MapModel): Map<string, number> {
  const row = new Map<string, number>();
  const tiers = TIERS.map((t) => m.nodes.filter((n) => n.tier === t.key));
  tiers.forEach((list) => list.forEach((n, j) => row.set(n.id, j)));
  const links = new Map<string, { other: string; weight: number }[]>();
  for (const e of m.edges)
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]] as const) links.set(a, [...(links.get(a) ?? []), { other: b, weight: Math.log2(1 + e.count) }]);
  for (let sweep = 0; sweep < 6; sweep++) {
    const order = sweep % 2 === 0 ? tiers : [...tiers].reverse();
    for (const list of order) {
      const centre = (n: Node) => {
        const l = links.get(n.id) ?? [];
        const total = l.reduce((sum, x) => sum + x.weight, 0);
        return total ? l.reduce((sum, x) => sum + row.get(x.other)! * x.weight, 0) / total : row.get(n.id)!;
      };
      const ranked = list.filter((n) => !n.id.endsWith(":(more)")).map((n) => ({ n, c: centre(n), was: row.get(n.id)! }));
      ranked.sort((p, q) => p.c - q.c || p.was - q.was);
      ranked.forEach((r, j) => row.set(r.n.id, j));
      for (const n of list) if (n.id.endsWith(":(more)")) row.set(n.id, ranked.length);
    }
  }
  return row;
}

/**
 * The map as SVG. `indexed` (the viewer's) marks each box with its index in `m.nodes` and each arrow with the indexes of
 * its two boxes, as numbers only, so the viewer can open a box and light up its arrows; the command line's map has none.
 */
export function renderMap(m: MapModel, g: MapGeometry, indexed = false): Html {
  if (m.nodes.length === 0) return html`<p class="note">Nothing to draw: UnderGit found no application code whose context (browser, server or edge) it could tell, and no Supabase table, bucket or function.</p>`;
  const { column: COL_W, gapX: GAP_X, node: NODE_H, gapY: GAP_Y, head: HEAD, pad: PAD, line: LINE } = g;
  const STEP = PAD; // the distance between two parallel runs
  const RADIUS = (PAD * 3) / 4; // a corner's
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const indexOf = new Map(m.nodes.map((n, i) => [n.id, i]));
  const colOf = (id: string) => TIER_INDEX.get(byId.get(id)!.tier)!;
  const rowOf = rowOrder(m);
  const rows = Math.max(1, ...TIERS.map((t) => m.nodes.filter((n) => n.tier === t.key).length));

  // Every arrow runs at right angles. It leaves its box sideways into the gap next to it, turns along a lane of that
  // gap, and enters its target from the side. One that skips a tier also runs along a corridor between two rows of
  // boxes, where nothing is drawn, from a lane of the gap it left by to a lane of the gap it arrives by.
  // Two boxes that connect both ways, by one kind, share one line with a head at each end.
  type Link = Edge & { back: number };
  const links: Link[] = [];
  const linkOf = new Map<string, Link>();
  for (const e of m.edges) {
    const reverse = linkOf.get(`${e.to}\u0000${e.from}\u0000${e.kind}`);
    if (reverse) reverse.back += e.count;
    else {
      const link = { ...e, back: 0 };
      links.push(link);
      linkOf.set(`${e.from}\u0000${e.to}\u0000${e.kind}`, link);
    }
  }
  type Route = { e: Link; fwd: boolean; gapOut: number; gapIn: number; corridor: number | null; track: number };
  const corridorLoad = new Map<number, number>();
  const routes: Route[] = links.map((e) => {
    const c1 = colOf(e.from), c2 = colOf(e.to), fwd = c1 < c2;
    const gapOut = fwd ? c1 : c1 - 1, gapIn = fwd ? c2 - 1 : c2;
    let corridor: number | null = null;
    if (gapOut !== gapIn) {
      const r1 = rowOf.get(e.from)!, r2 = rowOf.get(e.to)!;
      const options = r1 === r2 ? [r1, r1 + 1] : Array.from({ length: Math.abs(r1 - r2) }, (_, k) => Math.min(r1, r2) + 1 + k);
      corridor = options.reduce((best, k) => ((corridorLoad.get(k) ?? 0) < (corridorLoad.get(best) ?? 0) ? k : best), options[0]!);
      corridorLoad.set(corridor, (corridorLoad.get(corridor) ?? 0) + 1);
    }
    return { e, fwd, gapOut, gapIn, corridor, track: 0 };
  });
  // Tracks: arrows sharing a corridor take separate tracks where their spans of gaps meet.
  const tracksIn = new Map<number, number>();
  for (const [k] of corridorLoad) {
    const inK = routes.filter((r) => r.corridor === k);
    const slots = assignSlots(inK.map((r) => ({ lo: Math.min(r.gapOut, r.gapIn), hi: Math.max(r.gapOut, r.gapIn) })), 0);
    inK.forEach((r, i) => (r.track = slots[i]!));
    tracksIn.set(k, Math.max(...slots) + 1);
  }
  // Ports: the arrows on one side of a box leave or enter at separate heights, ordered by where they head next. A box
  // grows when one side has more arrows than fit STEP apart.
  const sides = new Map<string, { i: number; end: "from" | "to"; toward: number }[]>();
  routes.forEach((r, i) => {
    for (const end of ["from", "to"] as const) {
      const node = r.e[end], other = r.e[end === "from" ? "to" : "from"];
      const side = (end === "from") === r.fwd ? "R" : "L";
      const toward = r.corridor !== null ? r.corridor - 0.5 : rowOf.get(other)!;
      const key = `${node}\u0000${side}`;
      sides.set(key, [...(sides.get(key) ?? []), { i, end, toward }]);
    }
  });
  const heightOf = new Map<string, number>(m.nodes.map((n) => [n.id, NODE_H]));
  for (const [key, list] of sides) {
    const id = key.split("\u0000")[0]!;
    heightOf.set(id, Math.max(heightOf.get(id)!, 2 * PAD + (list.length + 1) * STEP));
  }
  const rowH = Array.from({ length: rows }, () => NODE_H);
  for (const n of m.nodes) rowH[rowOf.get(n.id)!] = Math.max(rowH[rowOf.get(n.id)!]!, heightOf.get(n.id)!);

  // Rows of boxes, with each corridor as tall as its tracks need.
  const rowY: number[] = [];
  const trackY = new Map<number, number[]>();
  let y = HEAD;
  for (let k = 0; k <= rows; k++) {
    const n = tracksIn.get(k) ?? 0;
    const inner = k > 0 && k < rows;
    const h = inner ? Math.max(GAP_Y, (n + 1) * STEP) : n ? (n + 1) * STEP : k === rows ? 0 : GAP_Y / 2;
    trackY.set(k, Array.from({ length: n }, (_, t) => y + (h - (n - 1) * STEP) / 2 + t * STEP));
    y += h;
    if (k < rows) {
      rowY.push(y);
      y += rowH[k]!;
    }
  }
  const height = y + PAD;
  const topOf = (id: string) => rowY[rowOf.get(id)!]!;
  const portY = new Map<string, number>();
  for (const [key, list] of sides) {
    const id = key.split("\u0000")[0]!;
    const top = topOf(id), h = heightOf.get(id)!;
    list.sort((p, q) => p.toward - q.toward || p.i - q.i);
    // On a grid STEP apart, the left sides' half a step off the right sides': in a gap, a stub leaving one column and a
    // stub entering the next are never at one height.
    const off = key.endsWith("\u0000L") ? STEP / 2 : 0;
    list.forEach((p, k) => {
      const ideal = PAD + ((k + 1) * (h - 2 * PAD)) / (list.length + 1);
      portY.set(`${p.i}:${p.end}`, top + off + Math.round((ideal - off) / STEP) * STEP);
    });
  }

  // Lanes: the vertical runs in one gap take separate lanes where their heights meet.
  type Run = { i: number; gap: number; y1: number; y2: number; x: number };
  const runs: Run[] = [];
  routes.forEach((r, i) => {
    const yo = portY.get(`${i}:from`)!, yi = portY.get(`${i}:to`)!;
    if (r.corridor === null) {
      if (yo !== yi) runs.push({ i, gap: r.gapOut, y1: yo, y2: yi, x: 0 });
    } else {
      const ty = trackY.get(r.corridor)![r.track]!;
      runs.push({ i, gap: r.gapOut, y1: yo, y2: ty, x: 0 }, { i, gap: r.gapIn, y1: ty, y2: yi, x: 0 });
    }
  });
  // Each gap is as wide as its lanes need, STEP apart, with room on both sides; never narrower than GAP_X.
  const margin = 2 * PAD; // room for a stub and the arrow's head between a box and the nearest lane
  const laneSlots = new Map<number, { inGap: Run[]; slots: number[]; lanes: number }>();
  const gapW = Array.from({ length: TIERS.length - 1 }, () => GAP_X);
  for (let gap = 0; gap < TIERS.length - 1; gap++) {
    const inGap = runs.filter((r) => r.gap === gap);
    if (!inGap.length) continue;
    const slots = assignSlots(inGap.map((r) => ({ lo: Math.min(r.y1, r.y2), hi: Math.max(r.y1, r.y2) })), STEP / 2);
    const lanes = Math.max(...slots) + 1;
    laneSlots.set(gap, { inGap, slots, lanes });
    gapW[gap] = Math.max(GAP_X, 2 * margin + (lanes - 1) * STEP);
  }
  const colX = (c: number) => PAD + c * COL_W + gapW.slice(0, c).reduce((a, b) => a + b, 0);
  const width = colX(TIERS.length - 1) + COL_W + PAD;
  const pos = new Map(m.nodes.map((n) => [n.id, { x: colX(TIER_INDEX.get(n.tier)!), y: topOf(n.id) }]));
  for (const [gap, { inGap, slots, lanes }] of laneSlots) {
    const centre = colX(gap) + COL_W + gapW[gap]! / 2;
    inGap.forEach((r, k) => (r.x = Math.round(centre - ((lanes - 1) * STEP) / 2 + slots[k]! * STEP)));
  }

  // Count labels: each sits on its arrow as near the middle as it can without covering a box or another count.
  type Box = { x: number; y: number; w: number; h: number };
  const boxes: Box[] = m.nodes.map((n) => ({ ...pos.get(n.id)!, w: COL_W, h: heightOf.get(n.id)! }));
  const pills: Box[] = [];
  const hits = (a: Box, b: Box) => a.x < b.x + b.w + 1 && b.x < a.x + a.w + 1 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1;
  const tierHeads = TIERS.map((t, i) => {
    const x = colX(i);
    const none = m.nodes.some((n) => n.tier === t.key) ? "" : " · none found";
    return html`<text class="map-tier" x="${x}" y="${LINE}">${t.name}</text><text class="map-tier-note" x="${x}" y="${2 * LINE}">${t.note}${none}</text>`;
  });
  const edges = routes.map((r, i) => {
    const a = pos.get(r.e.from)!, b = pos.get(r.e.to)!;
    const yo = portY.get(`${i}:from`)!, yi = portY.get(`${i}:to`)!;
    const sx = r.fwd ? a.x + COL_W + (r.e.back ? 1 : 0) : a.x - (r.e.back ? 1 : 0), ex = r.fwd ? b.x - 1 : b.x + COL_W + 1;
    const mine = runs.filter((run) => run.i === i);
    const points: Pt[] = [{ x: sx, y: yo }];
    if (r.corridor === null) {
      if (mine.length) points.push({ x: mine[0]!.x, y: yo }, { x: mine[0]!.x, y: yi });
    } else {
      const ty = trackY.get(r.corridor)![r.track]!;
      points.push({ x: mine[0]!.x, y: yo }, { x: mine[0]!.x, y: ty }, { x: mine[1]!.x, y: ty }, { x: mine[1]!.x, y: yi });
    }
    points.push({ x: ex, y: yi });
    const d = roundedPath(points, RADIUS);

    const label = r.e.back ? `${num(r.e.count)} ⇄ ${num(r.e.back)}` : num(r.e.count);
    const w = g.countPad + label.length * DIGIT_WIDTH;
    const spots: { x: number; y: number; at: number }[] = [];
    let walked = 0;
    for (let k = 1; k < points.length; k++) {
      const p = points[k - 1]!, q = points[k]!;
      const len = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
      for (let t = 0; t < len; t += PAD / 2) spots.push({ x: p.x + (Math.sign(q.x - p.x) * t), y: p.y + (Math.sign(q.y - p.y) * t), at: walked + t });
      walked += len;
    }
    const usable = spots.filter((s) => s.at > w / 2 + PAD && s.at < walked - w / 2 - 2 * PAD);
    usable.sort((p, q) => Math.abs(p.at - walked / 2) - Math.abs(q.at - walked / 2));
    const box = (s: Pt): Box => ({ x: Math.round(s.x - w / 2), y: Math.round(s.y - LINE / 2), w, h: LINE });
    const spot = usable.find((s) => ![...boxes, ...pills].some((o) => hits(box(s), o))) ?? null;
    const said = (from: string, to: string, n: number) => `${byId.get(from)!.label} → ${byId.get(to)!.label}: ${num(n)} ${EDGE_WORD[r.e.kind][n === 1 ? 0 : 1]}`;
    const title = r.e.back ? `${said(r.e.from, r.e.to, r.e.count)}; ${said(r.e.to, r.e.from, r.e.back)}` : said(r.e.from, r.e.to, r.e.count);
    let pill: Html | string = "";
    if (spot) {
      const p = box(spot);
      pills.push(p);
      pill = html`<rect class="map-count-bg" x="${p.x}" y="${p.y}" width="${w}" height="${LINE}" rx="${LINE / 2}"/><text class="map-count" x="${Math.round(spot.x)}" y="${Math.round(spot.y) + PAD / 2}" text-anchor="middle">${label}</text>`;
    }
    const ends = indexed ? html` data-from="${indexOf.get(r.e.from)}" data-to="${indexOf.get(r.e.to)}"` : "";
    return html`<g class="map-edge map-edge-${r.e.kind}"${ends}><title>${title}</title><path class="map-hit" d="${d}"/><path class="map-line" d="${d}"${r.e.back ? html` marker-start="url(#gv-arrow-${r.e.kind})"` : ""} marker-end="url(#gv-arrow-${r.e.kind})"/>${pill}</g>`;
  });
  const nodes = m.nodes.map((n, i) => {
    const p = pos.get(n.id)!;
    return html`<g class="map-node map-node-${n.tier}"${indexed ? html` data-node="${i}" tabindex="0" role="button"` : ""}><title>${n.title}</title><rect x="${p.x}" y="${p.y}" width="${COL_W}" height="${heightOf.get(n.id)!}" rx="${g.radius}"/><text class="map-node-label" x="${p.x + g.inset}" y="${p.y + LINE + 1}">${clip(n.label, 22)}</text><text class="map-node-detail" x="${p.x + g.inset}" y="${p.y + 2 * LINE}">${clip(n.detail, 26)}</text></g>`;
  });
  const markers = (["imports", "data", "invokes"] as const).map((k) =>
    html`<marker id="gv-arrow-${k}" class="map-arrow-${k}" viewBox="0 0 ${g.arrow} ${g.arrow}" refX="${g.arrow}" refY="${g.arrow / 2}" markerUnits="userSpaceOnUse" markerWidth="${g.arrow}" markerHeight="${g.arrow}" orient="auto-start-reverse"><path d="M0 0 L${g.arrow} ${g.arrow / 2} L0 ${g.arrow} z"/></marker>`);
  // Boxes are drawn after the lines; no count is placed on a box, so none is hidden.
  return html`<svg class="map-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Layered map of the code, from the app's UI to Supabase. The same connections are listed in the table below."><defs>${markers}</defs>${tierHeads}${edges}${nodes}</svg>`;
}

export function renderMapTable(m: MapModel): Html {
  if (m.edges.length === 0) return html`<p class="note">No connections between tiers were found.</p>`;
  const byId = new Map(m.nodes.map((n) => [n.id, n]));
  const tierName = (id: string) => TIERS.find((t) => t.key === byId.get(id)!.tier)!.name;
  const rows = [...m.edges].sort((a, b) => b.count - a.count || (a.from < b.from ? -1 : 1)).map((e) =>
    html`<tr><td>${tierName(e.from)} · <code>${byId.get(e.from)!.label}</code></td><td>${tierName(e.to)} · <code>${byId.get(e.to)!.label}</code></td><td>${EDGE_WORD[e.kind][1]}</td><td class="num">${num(e.count)}</td></tr>`);
  return html`<table class="data"><thead><tr><th>From</th><th>To</th><th>Kind</th><th class="num">Count</th></tr></thead><tbody>${join(rows)}</tbody></table>`;
}
