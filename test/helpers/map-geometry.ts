// The layered map's geometry, read back from the rendered SVG (test/map-layout.test.ts, audit-phase-4 P4-7).
type Rect = { x: number; y: number; w: number; h: number };
type Seg = { edge: number; x1: number; y1: number; x2: number; y2: number };

export const nums = (s: string) => s.trim().split(/[\s,]+/).map(Number);

/** Everything wrong with a rendered map's geometry, as readable lines (empty when it is clean). */
export function mapProblems(svg: string): string[] {
  const problems: string[] = [];
  const boxes: Rect[] = [...svg.matchAll(/<g class="map-node[^"]*"><title>[^<]*<\/title><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => ({ x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! }));
  const pills: Rect[] = [...svg.matchAll(/<rect class="map-count-bg" x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((m) => ({ x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! }));
  const paths = [...svg.matchAll(/<path class="map-line" d="([^"]+)"/g)].map((m) => m[1]!);
  const segs: Seg[] = [];
  paths.forEach((d, edge) => {
    if (!/^M[^A-Z]+(?:[LQ][^A-Z]+)*$/.test(d)) problems.push(`path ${edge} is not made of straight runs and corners: ${d}`);
    let at: number[] = [];
    for (const [, cmd, args] of d.matchAll(/([MLQ])([^MLQ]+)/g)) {
      const n = nums(args!);
      if (cmd === "M") at = n;
      else if (cmd === "L") {
        segs.push({ edge, x1: at[0]!, y1: at[1]!, x2: n[0]!, y2: n[1]! });
        at = n;
      } else at = [n[2]!, n[3]!];
    }
  });
  const inside = (r: Rect, x: number, y: number, m = 0) => x > r.x + m && x < r.x + r.w - m && y > r.y + m && y < r.y + r.h - m;
  const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const s of segs) {
    if (s.x1 !== s.x2 && s.y1 !== s.y2) problems.push(`edge ${s.edge} has a slanted run ${JSON.stringify(s)}`);
    for (const b of boxes)
      for (let t = 0; t <= 1; t += 0.05)
        if (inside(b, s.x1 + (s.x2 - s.x1) * t, s.y1 + (s.y2 - s.y1) * t, 0.5)) {
          problems.push(`edge ${s.edge} runs through the box at ${b.x},${b.y}`);
          t = 2;
        }
  }
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i]!, b = segs[j]!;
      if (a.edge === b.edge) continue;
      const along = (p: number, q: number, r: number, s: number) => Math.min(Math.max(p, q), Math.max(r, s)) - Math.max(Math.min(p, q), Math.min(r, s));
      if (a.x1 === a.x2 && b.x1 === b.x2 && Math.abs(a.x1 - b.x1) < 2 && along(a.y1, a.y2, b.y1, b.y2) > 0)
        problems.push(`edges ${a.edge} and ${b.edge} run on top of each other at x=${a.x1}`);
      if (a.y1 === a.y2 && b.y1 === b.y2 && Math.abs(a.y1 - b.y1) < 2 && along(a.x1, a.x2, b.x1, b.x2) > 0)
        problems.push(`edges ${a.edge} and ${b.edge} run on top of each other at y=${a.y1}`);
    }
  pills.forEach((p, i) => {
    for (const b of boxes) if (overlap(p, b)) problems.push(`count ${i} covers the box at ${b.x},${b.y}`);
    pills.forEach((q, j) => j > i && overlap(p, q) && problems.push(`counts ${i} and ${j} overlap`));
  });
  return problems;
}

