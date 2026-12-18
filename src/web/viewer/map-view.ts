// What the viewer's map shows (docs/architecture.md §7, "As built"): which boxes are open, which tiers are shown whole,
// which boxes are isolated, and the map model that follows from them. A box opens out in place into what it holds
// (a folder's files, the RPC box's functions), a folded "more" box unfolds its tier, and isolating keeps only the
// chosen boxes and the boxes they connect to. Built on the core's model (buildMap's MapView), so the boxes and arrows
// are counted by the same rules as the command line's map. Platform-free.
import type { Relationship, Snapshot } from "../../core/schema.ts";
import { INSIDE, buildMap, bundle, folderOf, moreInside, type MapModel, type Node, type TierKey } from "../../report/draw-map.ts";

export { bundle };

/** How many boxes an open box shows at first; its "more" box shows the rest. */
export const FIRST_LIMIT = 16;

export type RelKind = Relationship["kind"];

/** `kinds`: the kinds of link the legend keeps on the map (D-29); none chosen shows every kind. */
export type MapState = { expand: Map<string, number>; unfold: Set<TierKey>; isolate: Set<string>; kinds: Set<RelKind> };

export const emptyState = (): MapState => ({ expand: new Map(), unfold: new Set(), isolate: new Set(), kinds: new Set() });

/** The snapshot with only the links of the chosen kinds (all of them when none is chosen). */
export function ofKinds(s: Snapshot, kinds: ReadonlySet<RelKind>): Snapshot {
  return kinds.size ? { ...s, relationships: s.relationships.filter((r) => kinds.has(r.kind)) } : s;
}

/**
 * The map for a state: the core's model, counted from the links of the chosen kinds only, with the open boxes and
 * whole tiers; with kinds chosen, only the boxes those links join (and what an open one holds); then the isolation,
 * if any; then the lines of the boxes inside open boxes bundled.
 */
export function modelFor(s: Snapshot, st: MapState): MapModel {
  let m = buildMap(ofKinds(s, st.kinds), { expand: st.expand, unfold: st.unfold });
  if (st.kinds.size) m = linked(m);
  for (const id of [...st.isolate]) if (!m.nodes.some((n) => n.id === id)) st.isolate.delete(id);
  return bundle(st.isolate.size ? isolate(m, st.isolate) : m);
}

/** Only the boxes some arrow joins, the open boxes holding them, and all that a kept open box holds. */
function linked(m: MapModel): MapModel {
  const keep = new Set(m.edges.flatMap((e) => [e.from, e.to]));
  for (const n of m.nodes) if (keep.has(n.id) && n.group !== undefined) keep.add(n.group);
  return { ...m, nodes: m.nodes.filter((n) => keep.has(n.id) || (n.group !== undefined && keep.has(n.group))), isolated: true };
}

/**
 * Only the boxes in `ids` (an open one with what it holds) and the boxes they connect to, with only their arrows; a
 * box inside an open box keeps that box, so it is shown where it belongs.
 */
export function isolate(m: MapModel, ids: ReadonlySet<string>): MapModel {
  const focus = new Set(m.nodes.filter((n) => ids.has(n.id) || (n.group !== undefined && ids.has(n.group))).map((n) => n.id));
  const edges = m.edges.filter((e) => focus.has(e.from) || focus.has(e.to));
  const keep = new Set([...focus, ...edges.flatMap((e) => [e.from, e.to])]);
  for (const n of m.nodes) if (keep.has(n.id) && n.group !== undefined) keep.add(n.group);
  return { ...m, nodes: m.nodes.filter((n) => keep.has(n.id)), edges, isolated: true };
}

/** What a click on a box does: open it out, close it, unfold its tier, show all it holds, or nothing (a leaf). */
export type Action = { kind: "open" | "close" | "unfold" | "all"; id: string; tier: TierKey } | null;

export function actionOf(n: Node): Action {
  const at = { id: n.id, tier: n.tier };
  if (n.open) return { kind: "close", ...at };
  if (n.group !== undefined) return n.id === moreInside(n.group) ? { kind: "all", ...at, id: n.group } : null;
  if (n.id.endsWith(":(more)")) return { kind: "unfold", ...at };
  if (n.tier !== "supabase" && (n.files?.length ?? 0) > 0) return { kind: "open", ...at };
  if (n.id === "supabase:rpc") return { kind: "open", ...at };
  return null;
}

/** The state after an action (a new state: the old one is left as it was). */
export function apply(st: MapState, a: Action): MapState {
  const next: MapState = { ...copy(st), isolate: new Set(st.isolate) };
  if (!a) return next;
  if (a.kind === "open") next.expand.set(a.id, FIRST_LIMIT);
  if (a.kind === "all") next.expand.set(a.id, Infinity);
  if (a.kind === "unfold") next.unfold.add(a.tier);
  if (a.kind === "close") {
    next.expand.delete(a.id);
    for (const id of next.isolate) if (id.startsWith(`${a.id}${INSIDE}`)) next.isolate.delete(id);
  }
  return next;
}

const copy = (st: MapState): MapState => ({ expand: new Map(st.expand), unfold: new Set(st.unfold), isolate: new Set(), kinds: new Set(st.kinds) });

/** What search can find on the map: a file (by its path) or a fact (a table, bucket or edge function, by its id). */
export type Wanted = { file: string } | { fact: string };

/**
 * Where a file or fact is on the map, and the state that shows it: its tier unfolded if it was folded away, its
 * folder open (whole, if the file was gathered in the "more" box). With `keep` (a row of the side panel), the
 * isolation and the kinds shown stay when the thing can be shown with them; otherwise, as for search, both are
 * cleared. Null if the map doesn't show it.
 */
export function reveal(s: Snapshot, st: MapState, w: Wanted, keep = false): { state: MapState; id: string } | null {
  const kept = keep ? find(s, { ...copy(st), isolate: new Set(st.isolate) }, w) : null;
  return kept ?? find(s, { ...copy(st), kinds: new Set() }, w);
}

function find(s: Snapshot, start: MapState, w: Wanted): { state: MapState; id: string } | null {
  let next = start;
  for (let round = 0; round < 4; round++) { // at most: unfold the tier, open the folder, show all it holds, find
    const m = modelFor(s, { ...next, isolate: new Set(next.isolate) });
    if ("fact" in w) {
      const fact = s.facts.find((f) => f.id === w.fact);
      const id = fact?.kind === "supabase.edge-function" ? `edge:${folderOf(`${fact.data.path}/index.ts`)}` : `supabase:${w.fact}`;
      if (m.nodes.some((n) => n.id === id)) return { state: next, id };
      const tier: TierKey = fact?.kind === "supabase.edge-function" ? "edge" : "supabase";
      if (next.unfold.has(tier) || !m.nodes.some((n) => n.id === `${tier}:(more)`)) return null;
      next = apply(next, { kind: "unfold", id: "", tier });
      continue;
    }
    const inside = m.nodes.find((n) => n.path === w.file);
    if (inside) return { state: next, id: inside.id };
    const box = m.nodes.find((n) => !n.open && n.files?.includes(w.file) && (n.group === undefined || n.id === moreInside(n.group)));
    if (!box) return null;
    if (box.group !== undefined) next = apply(next, { kind: "all", id: box.group, tier: box.tier });
    else if (box.id.endsWith(":(more)")) next = apply(next, { kind: "unfold", id: box.id, tier: box.tier });
    else next = apply(next, { kind: "open", id: box.id, tier: box.tier });
  }
  return null;
}
