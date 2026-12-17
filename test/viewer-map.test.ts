// The viewer's map as the visitor changes it (docs/architecture.md §7 "As built", src/web/viewer/map-view.ts): a box
// opens out in place into what it holds, counted by the core's own rules; a folded tier unfolds; isolating keeps only
// the chosen boxes and what they connect to; search finds a file in a closed or folded box. The command line's map is
// the same as before (the goldens, test/golden.test.ts); its drawing of an opened map keeps the layout's guarantees.
import { describe, expect, it } from "vitest";
import { buildMap, renderMap, INSIDE, moreInside, type MapModel } from "../src/report/map.ts";
import { actionOf, apply, bundle, emptyState, isolate, modelFor, reveal, FIRST_LIMIT } from "../src/web/viewer/map-view.ts";
import { mapGeometry } from "../src/report/map.ts";
import { renderMap as renderWith } from "../src/report/draw-map.ts";
import { readSnapshot } from "./helpers/hostile-snapshot.ts";
import { mapProblems } from "./helpers/map-geometry.ts";
import type { Snapshot } from "../src/core/schema.ts";

const F03 = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");
const F05 = readSnapshot("fixture-05-edge-functions/commit/snapshot.json");
const F06 = readSnapshot("fixture-06-import-graph/commit/snapshot.json");
const F02 = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
const ALL = [F02, F03, F05, F06];

/** Every arrow's count, by the pair of top-level boxes it joins: opening a box must not change what is counted. */
const totals = (m: MapModel) => {
  const top = (id: string) => m.nodes.find((n) => n.id === id)?.group ?? id;
  const out = new Map<string, number>();
  for (const e of m.edges) {
    const k = `${top(e.from)} ${top(e.to)} ${e.kind}`;
    out.set(k, (out.get(k) ?? 0) + e.count);
  }
  return [...out].sort();
};

/** The state with every box that can open, opened (as often as opening shows more). */
function allOpen(s: Snapshot) {
  let st = emptyState();
  for (let round = 0; round < 3; round++)
    for (const n of modelFor(s, st).nodes) {
      const a = actionOf(n);
      if (a && a.kind !== "close") st = apply(st, a);
    }
  return st;
}

describe("the viewer's map: opening a box out in place", () => {
  it("leaves the command line's map as it was when nothing is opened", () => {
    for (const s of ALL) expect(modelFor(s, emptyState())).toEqual(buildMap(s));
  });

  it("opens a folder into its files, each with its own arrows, and keeps every count", () => {
    for (const s of ALL) {
      const base = buildMap(s);
      for (const box of base.nodes.filter((n) => actionOf(n)?.kind === "open")) {
        const m = modelFor(s, apply(emptyState(), actionOf(box)));
        const open = m.nodes.find((n) => n.id === box.id)!;
        const inside = m.nodes.filter((n) => n.group === box.id);
        expect(open.open).toBe(true);
        if (box.tier !== "supabase") expect(inside.map((n) => n.path).sort()).toEqual([...box.files!].sort().slice(0, inside.length));
        // What it holds follows it, in the model's order: the box, then its contents.
        const at = m.nodes.indexOf(open);
        expect(m.nodes.slice(at + 1, at + 1 + inside.length)).toEqual(inside);
        expect(totals(m)).toEqual(totals(base));
      }
    }
  });

  it("closes again, back to the map it was", () => {
    const box = buildMap(F06).nodes.find((n) => n.files!.length > 1)!;
    const opened = apply(emptyState(), actionOf(box));
    const closed = apply(opened, actionOf(modelFor(F06, opened).nodes.find((n) => n.id === box.id)!));
    expect(modelFor(F06, closed)).toEqual(buildMap(F06));
  });

  it("shows at most FIRST_LIMIT boxes inside at first; the rest gather in one box, which shows them all", () => {
    const s = structuredClone(F06);
    const base = s.inventory.find((f) => f.path.startsWith("src/") && f.context === "browser")!;
    for (let i = 0; i < FIRST_LIMIT + 5; i++) s.inventory.push({ ...base, path: `src/extra-${String(i).padStart(2, "0")}.ts` });
    const box = buildMap(s).nodes.find((n) => n.id === "browser:src")!;
    const st = apply(emptyState(), actionOf(box));
    const m = modelFor(s, st);
    const inside = m.nodes.filter((n) => n.group === box.id);
    expect(inside).toHaveLength(FIRST_LIMIT);
    const more = inside.at(-1)!;
    expect(more.id).toBe(moreInside(box.id));
    expect(more.files!.length + FIRST_LIMIT - 1).toBe(box.files!.length);
    expect(actionOf(more)).toMatchObject({ kind: "all", id: box.id });
    expect(modelFor(s, apply(st, actionOf(more))).nodes.filter((n) => n.group === box.id)).toHaveLength(box.files!.length);
  });

  it("unfolds a folded tier, and a table, bucket or file is a leaf", () => {
    const s = structuredClone(F06);
    const base = s.inventory.find((f) => f.path.startsWith("src/") && f.context === "browser")!;
    for (let i = 0; i < 12; i++) s.inventory.push({ ...base, path: `src/f${i}/a.ts` }, { ...base, path: `src/f${i}/b.ts` });
    const more = buildMap(s).nodes.find((n) => n.id === "browser:(more)")!;
    const m = modelFor(s, apply(emptyState(), actionOf(more)));
    expect(m.nodes.some((n) => n.id.endsWith(":(more)"))).toBe(false);
    expect(m.nodes.filter((n) => n.tier === "browser").length).toBe(buildMap(s).nodes.filter((n) => n.tier === "browser").length - 1 + more.title.split(", ").length);
    for (const n of buildMap(F02).nodes.filter((x) => x.tier === "supabase" && x.id !== "supabase:rpc")) expect(actionOf(n)).toBeNull();
    const file = modelFor(F06, allOpen(F06)).nodes.find((n) => n.path !== undefined)!;
    expect(actionOf(file)).toBeNull();
  });

  it("opens the RPC box into its functions", () => {
    const st = apply(emptyState(), { kind: "open", id: "supabase:rpc", tier: "supabase" });
    const m = modelFor(F02, st);
    const fns = m.nodes.filter((n) => n.group === "supabase:rpc");
    expect(fns.length).toBeGreaterThan(0);
    expect(fns.every((n) => n.id.startsWith(`supabase:rpc${INSIDE}`))).toBe(true);
    expect(totals(m)).toEqual(totals(buildMap(F02)));
  });

  it("draws an opened map with the layout's guarantees: no arrow through a box or on another, no count on a box", () => {
    for (const s of ALL) {
      const svg = renderMap(modelFor(s, allOpen(s))).text;
      expect(mapProblems(svg)).toEqual([]);
      expect(svg).toMatch(/class="map-node map-node-[a-z]+ map-node-open"/);
    }
  });
});

describe("the viewer's map: an open box's lines, bundled", () => {
  it("draws one line per target from the open box, its count the sum; each file's own lines are kept for hovering", () => {
    for (const s of ALL) {
      const st = allOpen(s);
      const raw = buildMap(s, { expand: st.expand, unfold: st.unfold });
      const m = modelFor(s, st);
      const inside = new Set(m.nodes.filter((n) => n.group !== undefined).map((n) => n.id));
      expect(m.edges.filter((e) => inside.has(e.from) || inside.has(e.to))).toEqual([]); // no line from a box inside
      expect(totals(m)).toEqual(totals(raw)); // the same counts, between the same top-level boxes
      const keys = m.edges.map((e) => `${e.from} ${e.to} ${e.kind}`);
      expect(new Set(keys).size).toBe(keys.length); // one line per target and kind
      expect(m.detail).toEqual(raw.edges.filter((e) => inside.has(e.from) || inside.has(e.to)));
    }
  });

  it("draws each file's own lines from that file's card (shown when it is lit), through no other box", () => {
    for (const s of ALL) {
      const m = modelFor(s, allOpen(s));
      const svg = renderWith(m, mapGeometry(), true).text;
      const cards = new Map([...svg.matchAll(/<g class="(map-node[^"]*)" data-node="(\d+)"[^>]*><title>[^<]*<\/title><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
        .map((x) => [Number(x[2]), { open: x[1]!.includes("map-node-open"), x: +x[3]!, y: +x[4]!, w: +x[5]!, h: +x[6]! }]));
      const own = [...svg.matchAll(/<path class="map-line map-own" data-own="([\d ]+)" d="([^"]+)"/g)].map((x) => ({ kids: x[1]!.split(" ").map(Number), d: x[2]! }));
      const index = new Map(m.nodes.map((n, i) => [n.id, i]));
      const kidsOf = (e: { from: string; to: string }) => [e.from, e.to].filter((id) => m.nodes[index.get(id)!]!.group !== undefined).map((id) => index.get(id)!);
      const said = (k: number[][]) => k.map((x) => x.join(" ")).sort();
      expect(said(own.map((o) => o.kids))).toEqual(said(m.detail!.map(kidsOf))); // one for each of a file's own lines
      for (const o of own) {
        const pts = [...o.d.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map((x) => ({ x: +x[1]!, y: +x[2]! }));
        const onEdge = (p: { x: number; y: number }, c: { x: number; y: number; w: number; h: number }) =>
          (Math.abs(p.x - (c.x + c.w)) <= 1 || Math.abs(p.x - c.x) <= 1) && p.y > c.y && p.y < c.y + c.h;
        for (const k of o.kids) expect(onEdge(pts[0]!, cards.get(k)!) || onEdge(pts.at(-1)!, cards.get(k)!), `${o.d} leaves card ${k}`).toBe(true);
        for (let i = 1; i < pts.length; i++)
          for (const c of cards.values())
            for (let t = 0; !c.open && t <= 1; t += 0.05) {
              const x = pts[i - 1]!.x + (pts[i]!.x - pts[i - 1]!.x) * t, y = pts[i - 1]!.y + (pts[i]!.y - pts[i - 1]!.y) * t;
              expect(x > c.x + 0.5 && x < c.x + c.w - 0.5 && y > c.y + 0.5 && y < c.y + c.h - 0.5, `${o.d} runs through a box`).toBe(false);
            }
      }
    }
    // The command line's map draws none.
    for (const s of ALL) expect(renderMap(buildMap(s)).text).not.toContain("map-own");
  });

  it("bundles nothing when no box is open", () => {
    for (const s of ALL) expect(bundle(buildMap(s))).toEqual(buildMap(s));
  });
});

describe("the viewer's map: count badges", () => {
  it("shows a count only when it is 2 or more on the viewer's map; the command line's map keeps every count", () => {
    const m: MapModel = {
      nodes: [
        { id: "browser:a", tier: "browser", label: "a", detail: "", title: "a", weight: 1 },
        { id: "browser:b", tier: "browser", label: "b", detail: "", title: "b", weight: 1 },
        { id: "supabase:t", tier: "supabase", label: "t", detail: "", title: "t", weight: 1 },
        { id: "supabase:u", tier: "supabase", label: "u", detail: "", title: "u", weight: 1 },
      ],
      edges: [{ from: "browser:a", to: "supabase:t", kind: "data", count: 1 }, { from: "browser:b", to: "supabase:u", kind: "data", count: 3 }],
      offMap: 0,
    };
    const counts = (svg: string) => [...svg.matchAll(/<text class="map-count"[^>]*>([^<]*)</g)].map((x) => x[1]);
    expect(counts(renderWith(m, mapGeometry(), true).text)).toEqual(["3"]);
    expect(counts(renderWith(m, mapGeometry(), false).text)).toEqual(["1", "3"]);
  });
});

describe("the viewer's map: isolating", () => {
  it("keeps only the isolated boxes and the boxes they connect to, with only their arrows", () => {
    const m = buildMap(F03);
    for (const n of m.nodes) {
      const iso = isolate(m, new Set([n.id]));
      const edges = m.edges.filter((e) => e.from === n.id || e.to === n.id);
      expect(iso.edges).toEqual(edges);
      expect(new Set(iso.nodes.map((x) => x.id))).toEqual(new Set([n.id, ...edges.flatMap((e) => [e.from, e.to])]));
      expect(iso.isolated).toBe(true);
    }
  });

  it("isolates several boxes at once, and an open box with what it holds", () => {
    const m = buildMap(F03);
    const [a, b] = [m.nodes[0]!, m.nodes.at(-1)!];
    const both = isolate(m, new Set([a.id, b.id]));
    expect(both.edges).toEqual(m.edges.filter((e) => [a.id, b.id].some((id) => e.from === id || e.to === id)));
    const st = apply(emptyState(), actionOf(m.nodes.find((n) => n.files!.length > 1)!));
    const open = modelFor(F03, st).nodes.find((n) => n.open)!;
    const iso = modelFor(F03, { ...st, isolate: new Set([open.id]) });
    expect(iso.nodes.filter((n) => n.group === open.id).length).toBe(modelFor(F03, st).nodes.filter((n) => n.group === open.id).length);
  });

  it("says a tier with nothing isolated in it has none connected, not none found", () => {
    const m = buildMap(F03);
    const svg = renderMap(isolate(m, new Set([m.nodes.find((n) => n.tier === "supabase")!.id]))).text;
    expect(svg).toContain(" · none connected");
    expect(svg).not.toContain(" · none found");
  });

  it("forgets an isolated box that is no longer drawn (its folder closed)", () => {
    const box = buildMap(F06).nodes.find((n) => n.files!.length > 1)!;
    const st = apply(emptyState(), actionOf(box));
    const file = modelFor(F06, st).nodes.find((n) => n.group === box.id)!;
    const closed = apply({ ...st, isolate: new Set([file.id]) }, { kind: "close", id: box.id, tier: box.tier });
    expect(closed.isolate.size).toBe(0);
    expect(modelFor(F06, closed).isolated).toBeUndefined();
  });
});

describe("the viewer's map: search finds a thing on it", () => {
  it("opens the folder of a file, unfolding its tier and showing the whole folder when it must", () => {
    const s = structuredClone(F06);
    const base = s.inventory.find((f) => f.path.startsWith("src/") && f.context === "browser")!;
    for (let i = 0; i < 12; i++) for (let j = 0; j < FIRST_LIMIT + 2; j++) s.inventory.push({ ...base, path: `src/f${i}/x${String(j).padStart(2, "0")}.ts` });
    const wanted = "src/f0/x40.ts".replace("40", String(FIRST_LIMIT + 1));
    const found = reveal(s, { ...emptyState(), isolate: new Set(["browser:src"]) }, { file: wanted })!;
    expect(found).not.toBeNull();
    expect(found.state.isolate.size).toBe(0);
    const node = modelFor(s, found.state).nodes.find((n) => n.id === found.id)!;
    expect(node.path).toBe(wanted);
  });

  it("finds a table or an edge function by its fact, and nothing the map doesn't show", () => {
    const table = F02.facts.find((f) => f.kind === "supabase.table")!;
    expect(reveal(F02, emptyState(), { fact: table.id })).toMatchObject({ id: `supabase:${table.id}` });
    const fn = F05.facts.find((f) => f.kind === "supabase.edge-function")!;
    const at = reveal(F05, emptyState(), { fact: fn.id })!;
    expect(buildMap(F05).nodes.some((n) => n.id === at.id && n.tier === "edge")).toBe(true);
    expect(reveal(F02, emptyState(), { file: "no/such/file.ts" })).toBeNull();
  });
});
