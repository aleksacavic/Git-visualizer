// The landing page graph's layout (D-34): where each box goes and the path of each line, worked out when the site is
// built, so the page carries a finished drawing and its script only animates and lights it. Two layouts of the same
// boxes and lines:
// - `layered`, for a wide screen: the five tiers as columns, left to right. A line that skips a tier passes through
//   it in a lane of its own between the boxes (a layered drawing, after Sugiyama: placeholders in the tiers it
//   crosses, the order in each tier chosen to cross as few lines as it can, then each box drawn as near as it can to
//   the boxes it is linked to). Lines are smooth curves, level where they leave and reach a box, so no line runs
//   through a box or its words.
// - `arcs`, for a phone: the tiers as rows, top to bottom, one box under another, and every line an arc in the gutter
//   at their right, as `git log --graph` draws branches. Shorter arcs run inside longer ones, so they cross little.
// Sizes come from the design tokens (landing-graph.ts reads them); nothing here measures text.
// Deterministic: every order is decided by indexes, never by chance.

export type Box = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };
export type LayoutNode = { tier: number };
export type LayoutEdge = { from: number; to: number; kind: string };
/** A finished layout: the boxes, the finding's callout, each line's path and its two ends, the tiers' bands. */
export type Laid = { nodes: Box[]; callout: Box | null; paths: string[]; ends: [Point, Point][]; bands: Box[]; width: number; height: number; order: number[][] };

export type LayeredGeometry = {
  pad: number; head: number; column: number; gapX: number; node: number; gapY: number; lane: number; port: number;
  callout: number; calloutGap: number;
};
export type ArcGeometry = {
  pad: number; head: number; row: number; gapY: number; tierGap: number; width: number; lane: number; arcPad: number;
  port: number; radius: number; callout: number; calloutGap: number;
};

const TIERS = 5;
const SWEEPS = 24;
const SETTLE = 60;
const LEAN = 0.3;

type Item = { node: number | null; edge: number | null; rank: number; size: number; pos: number };

/** Positions in order, each as near its target as can be, keeping each pair at least `gap[i]` apart (pool adjacent violators). */
function place(targets: number[], gaps: number[]): number[] {
  const offsets = targets.map(() => 0);
  for (let i = 1; i < targets.length; i++) offsets[i] = offsets[i - 1]! + gaps[i - 1]!;
  const blocks: { sum: number; n: number }[] = [];
  for (let i = 0; i < targets.length; i++) {
    blocks.push({ sum: targets[i]! - offsets[i]!, n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2]!.sum / blocks[blocks.length - 2]!.n > blocks[blocks.length - 1]!.sum / blocks[blocks.length - 1]!.n) {
      const b = blocks.pop()!;
      blocks[blocks.length - 1]!.sum += b.sum;
      blocks[blocks.length - 1]!.n += b.n;
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.n; k++) out.push(b.sum / b.n + offsets[out.length]!);
  return out;
}

/** A smooth path through points: level where it leaves and reaches each point, straight within a tier. */
function curve(points: Point[]): string {
  const f = (n: number) => String(Math.round(n * 10) / 10);
  let d = `M${f(points[0]!.x)} ${f(points[0]!.y)}`;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    if (Math.abs(a.y - b.y) < 0.05 || i % 2 === 0) d += ` L${f(b.x)} ${f(b.y)}`;
    else {
      const half = (b.x - a.x) / 2;
      d += ` C${f(a.x + half)} ${f(a.y)} ${f(b.x - half)} ${f(b.y)} ${f(b.x)} ${f(b.y)}`;
    }
  }
  return d;
}

/** The order of the boxes and lanes in each tier, with as few crossings as the sweeps find. */
function order(ranks: Item[][], segs: [Item, Item][]): Item[][] {
  const right = new Map<Item, Item[]>(), left = new Map<Item, Item[]>();
  for (const [a, b] of segs) {
    right.set(a, [...(right.get(a) ?? []), b]);
    left.set(b, [...(left.get(b) ?? []), a]);
  }
  const index = (rs: Item[][]) => new Map(rs.flatMap((r) => r.map((it, i) => [it, i] as const)));
  const crossings = (rs: Item[][]) => {
    const at = index(rs);
    let n = 0;
    for (let i = 0; i < segs.length; i++)
      for (let j = i + 1; j < segs.length; j++) {
        const [a1, b1] = segs[i]!, [a2, b2] = segs[j]!;
        if (a1.rank === a2.rank && a1 !== a2 && b1 !== b2 && (at.get(a1)! - at.get(a2)!) * (at.get(b1)! - at.get(b2)!) < 0) n++;
      }
    return n;
  };
  let cur = ranks.map((r) => [...r]);
  let best = cur.map((r) => [...r]), bestN = crossings(cur);
  for (let s = 0; s < SWEEPS; s++) {
    const down = s % 2 === 0;
    for (let k = 0; k < TIERS; k++) {
      const r = down ? k : TIERS - 1 - k;
      const at = index(cur);
      const bary = (it: Item) => {
        const ns = (down ? left : right).get(it) ?? [];
        return ns.length ? ns.reduce((a, n) => a + at.get(n)!, 0) / ns.length : at.get(it)!;
      };
      const keyed = cur[r]!.map((it, i) => ({ it, key: bary(it), i }));
      keyed.sort((a, b) => a.key - b.key || a.i - b.i);
      cur[r] = keyed.map((x) => x.it);
    }
    // Then swap neighbours while that removes a crossing.
    for (let changed = true, rounds = 0; changed && rounds < 8; rounds++) {
      changed = false;
      for (const r of cur)
        for (let i = 0; i + 1 < r.length; i++) {
          const before = crossings(cur);
          [r[i], r[i + 1]] = [r[i + 1]!, r[i]!];
          if (crossings(cur) < before) changed = true;
          else [r[i], r[i + 1]] = [r[i + 1]!, r[i]!];
        }
    }
    const n = crossings(cur);
    if (n < bestN) [best, bestN] = [cur.map((r) => [...r]), n];
  }
  return best;
}

/** Spreads `n` ports along a side of length `room`, centred on `centre`, at most `step` apart. */
const spread = (n: number, centre: number, room: number, step: number) =>
  Array.from({ length: n }, (_, j) => centre + (j - (n - 1) / 2) * (n > 1 ? Math.min(step, room / (n - 1)) : 0));

/** The wide screen's drawing: the tiers as columns. `callout`: the box whose finding hangs under it, or null. */
export function layered(nodes: LayoutNode[], edges: LayoutEdge[], callout: number | null, g: LayeredGeometry): Laid {
  const extra = (i: number) => (i === callout ? g.calloutGap + g.callout : 0);
  const items: Item[] = nodes.map((n, i) => ({ node: i, edge: null, rank: n.tier, size: g.node + extra(i), pos: 0 }));
  const chains: Item[][] = edges.map((e, k) => {
    const lo = Math.min(nodes[e.from]!.tier, nodes[e.to]!.tier), hi = Math.max(nodes[e.from]!.tier, nodes[e.to]!.tier);
    const low = nodes[e.from]!.tier === lo ? e.from : e.to, high = low === e.from ? e.to : e.from;
    const mid = Array.from({ length: hi - lo - 1 }, (_, j): Item => ({ node: null, edge: k, rank: lo + 1 + j, size: 0, pos: 0 }));
    items.push(...mid);
    return [items[low]!, ...mid, items[high]!];
  });
  const segs = chains.flatMap((c) => c.slice(1).map((b, j): [Item, Item] => [c[j]!, b]));
  const ranks = order(Array.from({ length: TIERS }, (_, r) => items.filter((it) => it.rank === r)), segs);

  // Each item as near as it can be to what it is linked to, the tiers settled in turn.
  const links = new Map<Item, Item[]>();
  for (const [a, b] of segs) {
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  const gapOf = (a: Item, b: Item) => (a.size + b.size) / 2 + (a.node !== null && b.node !== null ? g.gapY : g.lane);
  const centre = (it: Item) => it.pos - extra(it.node ?? -1) / 2; // a box's own middle, above its callout
  for (const r of ranks) place(r.map(() => 0), r.slice(1).map((b, i) => gapOf(r[i]!, b))).forEach((p, i) => (r[i]!.pos = p));
  // The top of the tallest tier: each tier's boxes lean a little towards a stack from that top, so a short tier sits
  // near its title, not adrift halfway down (D-34, 2026-12-17).
  const span = (r: Item[]) => r[r.length - 1]!.pos + r[r.length - 1]!.size / 2 - (r[0]!.pos - r[0]!.size / 2);
  const tall = ranks.reduce((a, b) => (span(b) > span(a) ? b : a));
  const tallTop = tall[0]!.pos - tall[0]!.size / 2;
  for (let s = 0; s < SETTLE; s++) {
    const pass = Math.floor(s / TIERS);
    const r = ranks[pass % 2 === 0 ? s % TIERS : TIERS - 1 - (s % TIERS)]!;
    const stack = r.reduce((acc, it, i) => [...acc, i === 0 ? tallTop + it.size / 2 : acc[i - 1]! + gapOf(r[i - 1]!, it)], [] as number[]);
    const targets = r.map((it, i) => {
      const ns = links.get(it) ?? [];
      const near = ns.length ? ns.reduce((a, n) => a + centre(n), 0) / ns.length + extra(it.node ?? -1) / 2 : it.pos;
      return it.node === null ? near : near + (stack[i]! - near) * LEAN;
    });
    place(targets, r.slice(1).map((b, i) => gapOf(r[i]!, b))).forEach((p, i) => (r[i]!.pos = p));
  }
  const top = Math.min(...items.map((it) => it.pos - it.size / 2));
  const bottom = Math.max(...items.map((it) => it.pos + it.size / 2));
  const y0 = g.pad + g.head - top;
  const xOf = (r: number) => g.pad + r * (g.column + g.gapX);

  const boxes: Box[] = nodes.map((_, i) => ({ x: xOf(items[i]!.rank), y: y0 + items[i]!.pos - items[i]!.size / 2, w: g.column, h: g.node }));
  // Ports: on each side of a box, its lines in the order of their other ends, so none cross at the box.
  const portOf = new Map<string, number>();
  for (const it of items.slice(0, nodes.length)) {
    for (const side of [-1, 1]) {
      const segsHere = segs.filter(([a, b]) => (side === 1 ? a === it : b === it)).map(([a, b]) => (side === 1 ? b : a));
      const others = segsHere.map((o, j) => ({ o, j, at: centre(o) })).sort((p, q) => p.at - q.at || p.j - q.j);
      const ys = spread(others.length, y0 + centre(it), g.node - g.port * 2, g.port);
      others.forEach((x, j) => portOf.set(`${it.node}:${side}:${items.indexOf(x.o)}`, ys[j]!));
    }
  }
  const paths: string[] = [], ends: [Point, Point][] = [];
  chains.forEach((c, k) => {
    const pts: Point[] = [];
    c.forEach((it, j) => {
      const x = xOf(it.rank);
      if (it.node === null) pts.push({ x, y: y0 + it.pos }, { x: x + g.column, y: y0 + it.pos });
      else if (j === 0) pts.push({ x: x + g.column, y: portOf.get(`${it.node}:1:${items.indexOf(c[1]!)}`)! });
      else pts.push({ x, y: portOf.get(`${it.node}:-1:${items.indexOf(c[j - 1]!)}`)! });
    });
    // Drawn from the line's own start: an import from the server to shared code runs right to left.
    const forward = nodes[edges[k]!.from]!.tier < nodes[edges[k]!.to]!.tier;
    const way = forward ? pts : [...pts].reverse();
    paths.push(curve(way));
    ends.push([way[0]!, way[way.length - 1]!]);
  });
  const finding = callout === null ? null : { x: boxes[callout]!.x, y: boxes[callout]!.y + g.node + g.calloutGap, w: g.column, h: g.callout };
  const height = y0 + bottom + g.pad;
  const bands = Array.from({ length: TIERS }, (_, r) => ({ x: xOf(r), y: g.pad, w: g.column, h: height - 2 * g.pad }));
  return { nodes: boxes, callout: finding, paths, ends, bands, width: xOf(TIERS - 1) + g.column + g.pad, height, order: ranks.map((r) => r.filter((it) => it.node !== null).map((it) => it.node!)) };
}

/**
 * The phone's drawing: the tiers as rows, top to bottom, each box under the last, in the order `order` gives each
 * tier (the wide drawing's), and every line an arc in the gutter at their right: a box's lines of one kind going one
 * way share a lane, a trunk that branches off to each end.
 */
export function arcs(nodes: LayoutNode[], edges: LayoutEdge[], callout: number | null, order: number[][], g: ArcGeometry): Laid {
  const boxes: Box[] = new Array(nodes.length);
  const bands: Box[] = [];
  let y = g.pad;
  order.forEach((tier, r) => {
    const start = y;
    y += g.head;
    tier.forEach((i, j) => {
      boxes[i] = { x: g.pad, y, w: g.width, h: g.row };
      y += g.row + (i === callout ? g.calloutGap + g.callout : 0) + (j === tier.length - 1 ? 0 : g.gapY);
    });
    bands.push({ x: g.pad, y: start, w: g.width, h: y - start });
    if (r < order.length - 1) y += g.tierGap;
  });
  const mid = (i: number) => boxes[i]!.y + g.row / 2;
  // Trunks: a box's lines of one kind going one way share one lane, from one port, and branch off at their ends.
  type Trunk = { at: string; ks: number[]; lo: number; hi: number; down: boolean };
  const trunks = new Map<string, Trunk>();
  const trunkOf = edges.map((e, k) => {
    const down = mid(e.to) > mid(e.from), at = `${e.from}:${e.kind}:${down}`;
    const t = trunks.get(at) ?? { at, ks: [], lo: Infinity, hi: -Infinity, down };
    trunks.set(at, t);
    t.ks.push(k);
    t.lo = Math.min(t.lo, mid(e.from), mid(e.to));
    t.hi = Math.max(t.hi, mid(e.from), mid(e.to));
    return t;
  });
  // Lanes: the shortest trunks first, each in the innermost lane free over its whole span.
  const lanes: [number, number][][] = [];
  const laneOfTrunk = new Map<Trunk, number>();
  [...trunks.values()].sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.ks[0]! - b.ks[0]!).forEach((t) => {
    let l = lanes.findIndex((spans) => spans.every(([a, b]) => t.hi + g.port < a || t.lo - g.port > b));
    if (l === -1) l = lanes.push([]) - 1;
    lanes[l]!.push([t.lo, t.hi]);
    laneOfTrunk.set(t, l);
  });
  const laneOf = (k: number) => laneOfTrunk.get(trunkOf[k]!)!;
  const right = g.pad + g.width;
  const xLane = (l: number) => right + g.arcPad + l * g.lane;
  // Ports on each box's right side: arcs from above at the top (inner lanes highest), arcs going down below them
  // (outer lanes highest), so no two arcs cross where they meet the box. A trunk leaves its box from one port.
  const port = new Map<string, number>();
  nodes.forEach((_, i) => {
    type End = { id: string; lane: number; up: boolean; k: number };
    const outs: End[] = [...trunks.values()].filter((t) => edges[t.ks[0]!]!.from === i).map((t) => ({ id: t.at, lane: laneOfTrunk.get(t)!, up: !t.down, k: t.ks[0]! }));
    const ins: End[] = edges.flatMap((e, k) => (e.to === i ? [{ id: String(k), lane: laneOf(k), up: mid(e.from) < mid(i), k }] : []));
    const up = [...outs, ...ins].filter((x) => x.up).sort((a, b) => a.lane - b.lane || a.k - b.k);
    const down = [...outs, ...ins].filter((x) => !x.up).sort((a, b) => b.lane - a.lane || a.k - b.k);
    spread(up.length + down.length, mid(i), g.row - g.port * 2, g.port).forEach((py, j) => port.set(`${i}:${[...up, ...down][j]!.id}`, py));
  });
  const f = (n: number) => String(Math.round(n * 10) / 10);
  const paths: string[] = [], ends: [Point, Point][] = [];
  edges.forEach((e, k) => {
    const ys = port.get(`${e.from}:${trunkOf[k]!.at}`)!, yt = port.get(`${e.to}:${k}`)!, xl = xLane(laneOf(k));
    const s = yt > ys ? 1 : -1, r = Math.min(g.radius, Math.abs(yt - ys) / 2, xl - right);
    paths.push(`M${f(right)} ${f(ys)} H${f(xl - r)} Q${f(xl)} ${f(ys)} ${f(xl)} ${f(ys + s * r)} V${f(yt - s * r)} Q${f(xl)} ${f(yt)} ${f(xl - r)} ${f(yt)} H${f(right)}`);
    ends.push([{ x: right, y: ys }, { x: right, y: yt }]);
  });
  const finding = callout === null ? null : { x: g.pad, y: boxes[callout]!.y + g.row + g.calloutGap, w: g.width, h: g.callout };
  return { nodes: boxes, callout: finding, paths, ends, bands, width: xLane(Math.max(0, lanes.length - 1)) + g.pad, height: y + g.pad, order };
}
