// D-29, the architecture map's model (docs/architecture.md §7 "As built"): each drawn line knows the links it carries
// (Edge.rels), so the side panel lists exactly what its count counts; the panel's content (map-lines.ts) groups them
// by calling file with kind, target, certainty and evidence, and flags only the snapshot's own findings; the legend's
// kinds keep only those links on the map; a row of the panel can mark a file without losing the kinds or isolation;
// the layer views (map-layer.ts) show a code tier's folders joined by their imports, in columns by import depth, and
// the database tier's tables, functions and buckets, with what isn't in the snapshot listed as not read.
import { describe, expect, it } from "vitest";
import { buildMap, TIERS, type MapModel } from "../src/report/draw-map.ts";
import { actionOf, apply, emptyState, modelFor, ofKinds, reveal, type MapState, type RelKind } from "../src/web/viewer/map-view.ts";
import { KINDS, linesOf, reportOf, targetOf } from "../src/web/viewer/map-lines.ts";
import { codeLayer, dbLayer, NOT_READ } from "../src/web/viewer/map-layer.ts";
import { readSnapshot } from "./helpers/hostile-snapshot.ts";
import type { Snapshot } from "../src/core/schema.ts";
import { where } from "../src/report/parts.ts";

const F02 = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
const F03 = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");
const F05 = readSnapshot("fixture-05-edge-functions/commit/snapshot.json");
const F06 = readSnapshot("fixture-06-import-graph/commit/snapshot.json");
const ALL = [F02, F03, F05, F06];

function allOpen(s: Snapshot): MapState {
  let st = emptyState();
  for (let round = 0; round < 3; round++)
    for (const n of modelFor(s, st).nodes) {
      const a = actionOf(n);
      if (a && a.kind !== "close") st = apply(st, a);
    }
  return st;
}

const KIND_EDGE: Record<RelKind, string> = { imports: "imports", "accesses-table": "data", "accesses-bucket": "data", "calls-rpc": "data", "invokes-function": "invokes" };

describe("D-29: a drawn line knows the links it carries", () => {
  it("counts exactly its links, on the command line's map, an opened map and a bundled one", () => {
    for (const s of ALL)
      for (const m of [buildMap(s), modelFor(s, allOpen(s)), buildMap(s, { unfold: new Set(TIERS.map((t) => t.key)) })]) {
        const ids = new Set(s.relationships.map((r) => r.id));
        for (const e of [...m.edges, ...(m.detail ?? [])]) {
          expect(e.rels).toHaveLength(e.count);
          for (const id of e.rels!) expect(ids.has(id)).toBe(true);
          for (const id of e.rels!) expect(KIND_EDGE[s.relationships.find((r) => r.id === id)!.kind]).toBe(e.kind);
          expect([...e.rels!].sort()).toEqual(e.rels);
        }
      }
  });

  it("lists a line's links both ways, as the side panel groups them by calling file", () => {
    for (const s of ALL) {
      const m = buildMap(s);
      for (const e of m.edges) {
        const ids = linesOf(m, e.from, e.to, e.kind);
        const back = m.edges.find((x) => x.from === e.to && x.to === e.from && x.kind === e.kind);
        expect(ids.length).toBe(e.count + (back?.count ?? 0));
        const r = reportOf(s, ids);
        expect(r.count).toBe(ids.length);
        expect(r.groups.flatMap((g) => g.rows)).toHaveLength(ids.length);
        for (const g of r.groups)
          for (const row of g.rows) {
            const rel = s.relationships.find((x) => ids.includes(x.id) && x.from.type === "file" && x.from.path === g.file && targetOf(s, x) === row.target && x.kind === row.kind)!;
            expect(rel).toBeDefined();
            expect(row.where).toEqual(rel.evidence.map(where));
            expect(row.certainty).toBe(rel.certainty);
          }
        expect(r.groups.map((g) => g.file)).toEqual([...r.groups.map((g) => g.file)].sort());
      }
    }
  });

  it("names each target: a file's path, a table, bucket, RPC, edge function, or what couldn't be read", () => {
    const named = F02.relationships.map((r) => targetOf(F02, r));
    expect(named).toEqual(expect.arrayContaining(["bucket avatars", "table orders", "RPC get_totals()", "src/lib/supabase.ts", "(not read)"]));
    const fn = F05.relationships.find((r) => r.kind === "invokes-function" && r.to?.type === "fact")!;
    expect(targetOf(F05, fn)).toMatch(/^edge function /);
  });

  it("gives a table call its operations, read from the access facts on the same lines", () => {
    const r = reportOf(F02, ["accesses-table:src/hooks/useOrders.ts:public.orders"]);
    expect(r.groups[0]!.rows[0]!.ops).toEqual(["insert", "select"]);
  });

  it("flags only the snapshot's own findings: RLS on a line's table, a cycle on its imports; and browser code reaching Supabase", () => {
    const m = buildMap(F03);
    const toProfiles = m.edges.find((e) => e.to === "supabase:supabase.table:public.profiles")!;
    const r = reportOf(F03, linesOf(m, toProfiles.from, toProfiles.to, toProfiles.kind));
    expect(r.flags.map((f) => F03.findings[f.finding]!.id)).toEqual(["SB-RLS-BROWSER:public.profiles"]);
    expect(r.direct).toBe(true);
    const imports = m.edges.find((e) => e.kind === "imports")!;
    expect(reportOf(F03, linesOf(m, imports.from, imports.to, "imports")).direct).toBe(false);
    // A server line to a table is not "the browser reaching the database".
    const server = m.edges.find((e) => e.from.startsWith("server:") && e.kind === "data")!;
    expect(reportOf(F03, server.rels!).direct).toBe(false);
    // Every flag is one of the snapshot's findings that needs attention; none is made up.
    for (const s of ALL)
      for (const e of buildMap(s).edges)
        for (const f of reportOf(s, e.rels!).flags) expect(["fail", "warn", "unknown"]).toContain(s.findings[f.finding]!.status);
    const cycle = F06.findings.find((f) => f.ruleId === "CYCLE")!;
    expect(reportOf(F06, cycle.relationshipIds).flags.map((f) => F06.findings[f.finding]!.ruleId)).toContain("CYCLE");
  });

  it("sketches the files on each side, at most 12 a side with the rest counted", () => {
    const s = structuredClone(F02);
    const base = s.relationships.find((r) => r.kind === "imports")!;
    for (let i = 0; i < 20; i++) s.relationships.push({ ...base, id: `imports:x${String(i).padStart(2, "0")}`, from: { type: "file", path: `src/x${String(i).padStart(2, "0")}.ts` } });
    const r = reportOf(s, s.relationships.filter((x) => x.kind === "imports").map((x) => x.id));
    expect(r.froms).toHaveLength(12);
    expect(r.rest.froms).toBe(r.groups.length - 12);
    for (const p of r.pairs) expect(p.from < 12 && p.to < 12).toBe(true);
  });
});

describe("D-29: the legend keeps only the kinds chosen", () => {
  it("counts the map from those links only, keeps only the boxes they join, and says so in empty tiers", () => {
    for (const s of ALL)
      for (const k of KINDS) {
        const st = { ...emptyState(), kinds: new Set([k.kind]) };
        const m = modelFor(s, st);
        for (const e of m.edges) for (const id of e.rels!) expect(s.relationships.find((r) => r.id === id)!.kind).toBe(k.kind);
        expect(m.edges).toEqual(buildMap(ofKinds(s, new Set([k.kind]))).edges);
        const ends = new Set(m.edges.flatMap((e) => [e.from, e.to]));
        for (const n of m.nodes.filter((x) => x.group === undefined)) expect(ends.has(n.id)).toBe(true);
        expect(m.isolated).toBe(true);
      }
  });

  it("combines several kinds, and none chosen is the whole map", () => {
    const both = modelFor(F02, { ...emptyState(), kinds: new Set<RelKind>(["accesses-table", "calls-rpc"]) });
    const kinds = new Set(both.edges.flatMap((e) => e.rels!).map((id) => F02.relationships.find((r) => r.id === id)!.kind));
    expect(kinds).toEqual(new Set(["accesses-table", "calls-rpc"]));
    expect(modelFor(F02, emptyState())).toEqual(buildMap(F02));
  });

  it("keeps the kinds while boxes open and close", () => {
    const st = { ...emptyState(), kinds: new Set<RelKind>(["imports"]) };
    const box = modelFor(F03, st).nodes.find((n) => actionOf(n)?.kind === "open")!;
    const opened = apply(st, actionOf(box));
    expect(opened.kinds).toEqual(new Set(["imports"]));
    expect(modelFor(F03, opened).edges.every((e) => e.kind === "imports")).toBe(true);
  });
});

describe("D-29: a row of the side panel marks its file on the map", () => {
  it("keeps the kinds and isolation when the file can be shown with them; search clears them as before", () => {
    const st = { ...emptyState(), kinds: new Set<RelKind>(["accesses-table"]) };
    const file = "app/client-widget.tsx";
    const kept = reveal(F03, st, { file }, true)!;
    expect(kept.state.kinds).toEqual(st.kinds);
    expect(modelFor(F03, kept.state).nodes.find((n) => n.id === kept.id)!.path).toBe(file);
    expect(reveal(F03, st, { file })!.state.kinds.size).toBe(0);
    // A file the kinds hide: shown, with the kinds let go.
    const hidden = F03.inventory.find((f) => f.context === "server" && !modelFor(F03, st).nodes.some((n) => n.files?.includes(f.path)))!;
    const shown = reveal(F03, st, { file: hidden.path }, true)!;
    expect(shown.state.kinds.size).toBe(0);
  });
});

describe("D-29: a layer view", () => {
  it("shows a code tier's folders joined by the imports between them, every import counted once", () => {
    for (const s of ALL)
      for (const t of TIERS.filter((x) => x.key !== "supabase")) {
        const L = codeLayer(s, t.key, new Set());
        const tierFiles = new Set(buildMap(s, { unfold: new Set([t.key]) }).nodes.filter((n) => n.tier === t.key).flatMap((n) => n.files ?? []));
        const inTier = s.relationships.filter((r) => r.kind === "imports" && r.from.type === "file" && r.to?.type === "file" && tierFiles.has(r.from.path) && tierFiles.has(r.to.path));
        expect(L.edges.reduce((a, e) => a + e.count, 0) + L.inside).toBe(inTier.length);
        for (const e of L.edges) expect(e.rels).toHaveLength(e.count);
        const joined = new Set(L.edges.flatMap((e) => [e.a, e.b]));
        expect(L.nodes.every((n) => joined.has(n.id))).toBe(true);
        expect(L.alone.some((n) => joined.has(n.id))).toBe(false);
      }
  });

  it("puts a folder right of the folders that import it, unless the import closes a cycle", () => {
    for (const s of ALL)
      for (const t of TIERS.filter((x) => x.key !== "supabase")) {
        const L = codeLayer(s, t.key, new Set());
        const col = new Map(L.nodes.map((n) => [n.id, n.col]));
        const backward = L.edges.filter((e) => col.get(e.b)! <= col.get(e.a)!);
        // Each backward import closes a cycle: the folder it imports reaches back to it.
        for (const e of backward) {
          const seen = new Set([e.b]), todo = [e.b];
          while (todo.length) for (const x of L.edges.filter((y) => y.a === todo.pop()!)) if (!seen.has(x.b)) seen.add(x.b), todo.push(x.b);
          expect(seen.has(e.a)).toBe(true);
        }
        const cells = L.nodes.map((n) => `${n.col} ${n.row}`);
        expect(new Set(cells).size).toBe(cells.length);
      }
    expect(codeLayer(F06, "browser", new Set())).toEqual(codeLayer(F06, "browser", new Set())); // the same every time
  });

  it("opens a folder into its files, each with its own imports", () => {
    const L = codeLayer(F02, "browser", new Set());
    const folder = [...L.nodes, ...L.alone].find((n) => n.files.length > 1)!;
    const open = codeLayer(F02, "browser", new Set([folder.id]));
    const files = [...open.nodes, ...open.alone].filter((n) => n.folder === folder.id);
    expect(files.map((n) => n.path).sort()).toEqual([...folder.files].sort());
    expect(open.edges.reduce((a, e) => a + e.count, 0) + open.inside).toBe(L.edges.reduce((a, e) => a + e.count, 0) + L.inside);
  });

  it("shows the database tier's tables, functions and buckets with their callers, and lists foreign keys as not read", () => {
    const db = dbLayer(F02);
    expect(db.tables.map((t) => t.name)).toEqual(["orders"]);
    expect(db.tables[0]!.uses).toEqual(["Browser: insert × 2", "Browser: select × 1"]);
    expect(db.tables[0]!.rels).toEqual(["accesses-table:src/hooks/useOrders.ts:public.orders"]);
    expect(db.functions[0]).toMatchObject({ name: "get_totals()", note: "Declared in supabase/migrations/20260101000000_init.sql", rels: ["calls-rpc:src/uploads.ts:get_totals"] });
    expect(db.buckets[0]).toMatchObject({ name: "avatars", rels: ["accesses-bucket:src/uploads.ts:avatars"] });
    expect(db.notRead).toBe(NOT_READ);
    expect(NOT_READ[0]).toMatch(/^Foreign keys/);
    const f03 = dbLayer(F03);
    expect(f03.tables.find((t) => t.name === "profiles")!.flags.map((f) => F03.findings[f.finding]!.ruleId)).toEqual(["SB-RLS-BROWSER"]);
  });

  it("claims no link inside the database: no line between its parts", () => {
    const m: MapModel = buildMap(F02);
    expect(m.edges.some((e) => e.from.startsWith("supabase:") && e.to.startsWith("supabase:"))).toBe(false);
  });
});
