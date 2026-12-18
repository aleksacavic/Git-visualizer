// The layered map's drawing (spec §7): arrows run at right angles through the gaps between columns and rows, never
// through a box or on top of another arrow, and the counts on them never cover a box or each other.
import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { buildMap, renderMap, TIERS, type MapModel } from "../src/report/map.ts";
import { FIXTURES, makeRepo, readTree } from "./helpers/repo.ts";
import { mapProblems, nums } from "./helpers/map-geometry.ts";
import { expectSafe } from "./helpers/html-safety.ts";
import { renderReport } from "../src/report/report.ts";

const fixtureMap = (name: string) => {
  const repo = makeRepo(readTree(join(FIXTURES, name, "files")));
  return buildMap(scan({ dir: repo.dir, commit: repo.commit("x") }));
};

/** A crowded map: every tier full, and many crossing connections, the kind a real monorepo gives. */
function crowded(): MapModel {
  const nodes: MapModel["nodes"] = [];
  const per: Record<string, number> = { browser: 9, shared: 9, server: 9, edge: 3, supabase: 9 };
  for (const t of TIERS)
    for (let i = 0; i < per[t.key]!; i++) nodes.push({ id: `${t.key}:${i}`, tier: t.key, label: `${t.key} ${i}`, detail: "", title: "", weight: 1 });
  const edges: MapModel["edges"] = [];
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const pairs = new Set<string>();
  const code = ["browser", "shared", "server", "edge"];
  while (edges.length < 60) {
    const a = code[rnd(4)]!, b = [...code, "supabase", "supabase"][rnd(6)]!;
    if (a === b) continue;
    const from = `${a}:${rnd(per[a]!)}`, to = `${b}:${rnd(per[b]!)}`;
    const kind = b === "supabase" ? "data" : b === "edge" ? "invokes" : "imports";
    if (pairs.has(`${from}>${to}`)) continue;
    pairs.add(`${from}>${to}`);
    edges.push({ from, to, kind, count: 1 + rnd(40) });
  }
  edges.sort((p, q) => (`${p.from}>${p.to}` < `${q.from}>${q.to}` ? -1 : 1));
  return { nodes, edges, offMap: 0 };
}

describe("the layered map's drawing", () => {
  for (const name of ["03-next-boundaries", "05-edge-functions", "06-import-graph"])
    it(`fixture ${name}: right-angle arrows through the gaps, none on another, no count on a box or a count`, () => {
      const svg = renderMap(fixtureMap(name)).text;
      expect(mapProblems(svg)).toEqual([]);
    });

  it("a crowded map stays clean too", () => {
    const m = crowded();
    const svg = renderMap(m).text;
    expect([...svg.matchAll(/class="map-line"/g)]).toHaveLength(new Set(m.edges.map((e) => [e.from, e.to].sort().join(">") + e.kind)).size);
    expect(mapProblems(svg)).toEqual([]);
    expect([...svg.matchAll(/class="map-count-bg"/g)]).toHaveLength([...svg.matchAll(/class="map-line"/g)].length); // every line has its count
  });

  it("a report with a map, two-way lines included, passes the page safety check", () => {
    const repo = makeRepo(readTree(join(FIXTURES, "03-next-boundaries", "files")));
    const page = renderReport(scan({ dir: repo.dir, commit: repo.commit("x") }));
    expect(page).toContain("marker-start=");
    expectSafe(page);
  });

  it("every arrow ends at its target box's side, pointing into it", () => {
    const m = fixtureMap("03-next-boundaries");
    const svg = renderMap(m).text;
    const boxes = [...svg.matchAll(/<g class="map-node[^"]*"><title>([^<]*)<\/title><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
      .map((x) => ({ title: x[1]!, rect: x.slice(2).map(Number) }));
    const ends = [...svg.matchAll(/<title>[^<]*→ ([^:<]*):[^<]*<\/title><path class="map-hit" d="[^"]*"\/><path class="map-line" d="([^"]+)"/g)];
    // A connection both ways is one line with a head at each end.
    const pairs = new Set(m.edges.map((e) => [e.from, e.to].sort().join("\u0000") + e.kind));
    expect(ends.length).toBe(pairs.size);
    expect(pairs.size).toBeLessThan(m.edges.length);
    for (const [, target, d] of ends) {
      const pts = nums(d!.replace(/[MLQ]/g, " "));
      const [ex, ey] = [pts.at(-2)!, pts.at(-1)!];
      // Two boxes can share a label (an `app` folder in two tiers): the arrow must end at one of them.
      const titles = new Set(m.nodes.filter((n) => n.label === target).map((n) => n.title));
      const at = boxes.filter((b) => titles.has(b.title)).map((b) => b.rect)
        .filter(([x, y, w, h]) => ey > y! && ey < y! + h! && Math.min(Math.abs(ex - x!), Math.abs(ex - (x! + w!))) <= 8);
      expect(at, `${target}: ${d}`).toHaveLength(1);
    }
  });
});
