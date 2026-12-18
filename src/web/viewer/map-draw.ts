// The parts of the viewer's map that only draw (docs/architecture.md §7, "As built"), for map.ts: the tools above the
// map, each box's two small buttons, the boxes' glide to their new places, and lookups in the drawn SVG. Attributes
// and classes only, no inline style (the hash-only CSP); repository text goes in with textContent or setAttribute.
// Split from map.ts for length. Runs in the viewer (DOM).
import { mapButtons, type MapGeometry, type MapModel } from "../../report/draw-map.ts";
import { actionOf, type MapState } from "./map-view.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const MOVE_MS = 260; // how long boxes take to reach their new places
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export type Rect = { x: number; y: number; w: number; h: number };
/** The map as drawn: its SVG and the model it was drawn from (a box's index there is its `data-node`). */
export type Drawn = { svg: SVGSVGElement; model: MapModel };
type Before = { pos: Map<string, Rect>; paths: Map<string, string> };

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function button(text: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "map-tool";
  b.textContent = text;
  return b;
}

function group(label: string, ...items: HTMLElement[]): HTMLElement {
  const g = document.createElement("div");
  g.className = "map-tool-group";
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", label);
  g.append(...items);
  return g;
}

export type Tools = Record<"in" | "out" | "fit" | "all" | "close" | "full" | "showAll", HTMLButtonElement> & { iso: HTMLElement; isoText: HTMLElement };

/** The tools, the isolation line and a line of help, put above the map in its card. "All folders" only if any fold. */
export function tools(card: HTMLElement, folds: boolean): Tools {
  const t = {
    in: button("Zoom in"), out: button("Zoom out"), fit: button("Fit"), all: button("All folders"), close: button("Close all"),
    full: button("Full screen"), showAll: button("Show all"), iso: document.createElement("div"), isoText: document.createElement("span"),
  };
  t.all.setAttribute("aria-pressed", "false");
  t.all.title = "Show every folder, none folded into a \"more\" box";
  const bar = document.createElement("div");
  bar.className = "map-tools";
  bar.append(group("Zoom", t.in, t.out, t.fit), group("What the map shows", ...(folds ? [t.all] : []), t.close, t.full));
  t.iso.className = "map-iso";
  t.iso.setAttribute("role", "status");
  t.isoText.className = "map-iso-text";
  t.iso.append(t.isoText, t.showAll);
  const hint = document.createElement("p");
  hint.className = "map-hint";
  hint.textContent = "Click a box to open it out on the map, again to close it; a line or its count to see its links beside the map; a tier's name to see how its parts connect; a kind in the legend to show only that kind. Each box's ◎ isolates it, its ≡ opens its files. Drag to move; Ctrl or ⌘ + wheel zooms.";
  card.prepend(bar, t.iso, hint);
  return t;
}

/** Each box in a group of its own with its two small buttons, and what a click on it does, for assistive tech. */
export function decorate(d: Drawn, g: MapGeometry, st: MapState, pinned: string | null): void {
  const s = mapButtons(g).size; // the buttons: the smallest things on a box
  for (const node of d.svg.querySelectorAll<SVGGElement>("g[data-node]")) {
    const i = Number(node.getAttribute("data-node"));
    const n = d.model.nodes[i]!;
    const r = node.querySelector("rect")!;
    const x = Number(r.getAttribute("x")), y = Number(r.getAttribute("y")), w = Number(r.getAttribute("width"));
    const item = el("g", { class: "map-item" });
    node.replaceWith(item);
    item.append(node);
    const a = actionOf(n);
    if (a) node.setAttribute("aria-expanded", String(a.kind === "close"));
    else node.setAttribute("aria-pressed", String(pinned === n.id));
    node.setAttribute("aria-label", `${n.label}${n.detail ? `, ${n.detail}` : ""}${a?.kind === "unfold" ? ": show them" : ""}`);
    const top = y + 2 * g.line - s + g.pad / 4;
    const files = x + w - g.pad - s, iso = files - g.pad / 2 - s;
    const isolated = st.isolate.has(n.id);
    if (a?.kind !== "unfold")
      item.append(smallButton(g, "isolate", i, iso, top, s, isolated ? `Stop isolating ${n.label}` : `Isolate ${n.label}: show only it and what it connects to`, isolated));
    item.append(smallButton(g, "files", i, files, top, s, `Open the page of ${n.label}: its files and connections`, null));
  }
}

function smallButton(g: MapGeometry, what: "files" | "isolate", i: number, x: number, y: number, s: number, label: string, pressed: boolean | null): SVGGElement {
  const b = el("g", { class: `map-btn map-btn-${what}`, [`data-${what}`]: i, tabindex: 0, role: "button", "aria-label": label });
  if (pressed !== null) b.setAttribute("aria-pressed", String(pressed));
  const title = el("title", {});
  title.textContent = label;
  const pad = g.pad / 4;
  b.append(title, el("rect", { class: "map-btn-hit", x: x - pad, y: y - pad, width: s + 2 * pad, height: s + 2 * pad }), el("rect", { x, y, width: s, height: s, rx: s / 4 }));
  const u = s / 14; // the icons are drawn on a 14-unit square: a list (files), a target (isolate)
  const at = (dx: number, dy: number) => `${x + dx * u} ${y + dy * u}`;
  const ring = (r: number) => `a${r * u} ${r * u} 0 1 0 ${2 * r * u} 0 a${r * u} ${r * u} 0 1 0 ${-2 * r * u} 0`;
  const d = what === "files"
    ? `M${at(4, 4.5)} H${x + 10 * u} M${at(4, 7)} H${x + 10 * u} M${at(4, 9.5)} H${x + 10 * u}`
    : `M${at(3.5, 7)} ${ring(3.5)} M${at(6, 7)} ${ring(1)}`;
  b.append(el("path", { d, "stroke-linecap": "round" }));
  return b;
}

// ---------- lookups in the drawn map ----------

export function nodeEl(d: Drawn | null, id: string): SVGGElement | null {
  const i = d ? d.model.nodes.findIndex((n) => n.id === id) : -1;
  return i === -1 ? null : d!.svg.querySelector<SVGGElement>(`g[data-node="${i}"]`);
}

const rectAttrs = (r: Element | null | undefined): Rect | null => {
  if (!r) return null;
  const n = (a: string) => Number(r.getAttribute(a));
  return { x: n("x"), y: n("y"), w: n("width"), h: n("height") };
};

export const rectOf = (d: Drawn | null, id: string): Rect | null => rectAttrs(nodeEl(d, id)?.querySelector("rect"));

const edgeKey = (d: Drawn, e: Element): string => {
  const id = (a: string) => d.model.nodes[Number(e.getAttribute(a))]?.id ?? "";
  return `${id("data-from")}\u0000${id("data-to")}\u0000${e.getAttribute("class")}`;
};

// ---------- the glide ----------

/** Where every box, arrow and frame is before the map is drawn again. */
export function measure(d: Drawn | null): Before {
  const pos = new Map<string, Rect>(), paths = new Map<string, string>();
  if (!d) return { pos, paths };
  for (const n of d.model.nodes) {
    const r = rectOf(d, n.id);
    if (r) pos.set(n.id, r);
  }
  for (const e of d.svg.querySelectorAll("g[data-from]")) paths.set(edgeKey(d, e), e.querySelector(".map-line")?.getAttribute("d") ?? "");
  return { pos, paths };
}

/**
 * Boxes glide from where they were (a box that appears, from the box it came out of, or its tier's "more" box) and
 * arrows that changed fade in. None under reduced motion. Returns what stops it.
 */
export function animate(d: Drawn | null, before: Before): () => void {
  if (!d || before.pos.size === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const moving: { g: Element; dx: number; dy: number; fade: boolean }[] = [];
  for (const n of d.model.nodes) {
    const now = rectOf(d, n.id), item = nodeEl(d, n.id)?.parentElement;
    if (!now || !item) continue;
    const was = before.pos.get(n.id) ?? (n.group !== undefined ? before.pos.get(n.group) : undefined) ?? before.pos.get(`${n.tier}:(more)`);
    const fade = !before.pos.has(n.id);
    if (!was && !fade) continue;
    moving.push({ g: item, dx: was ? was.x - now.x : 0, dy: was ? was.y - now.y : 0, fade });
  }
  const fading: Element[] = [];
  for (const e of d.svg.querySelectorAll("g[data-from]")) if (before.paths.get(edgeKey(d, e)) !== e.querySelector(".map-line")?.getAttribute("d")) fading.push(e);
  const start = performance.now();
  let frame = 0;
  const step = (time: number) => {
    const t = clamp((time - start) / MOVE_MS, 0, 1), e = 1 - (1 - t) ** 3;
    for (const m of moving) {
      if (t < 1) m.g.setAttribute("transform", `translate(${m.dx * (1 - e)} ${m.dy * (1 - e)})`);
      else m.g.removeAttribute("transform");
      if (m.fade) t < 1 ? m.g.setAttribute("opacity", String(e)) : m.g.removeAttribute("opacity");
    }
    for (const f of fading) t < 1 ? f.setAttribute("opacity", String(clamp((t - 0.4) / 0.6, 0, 1))) : f.removeAttribute("opacity");
    if (t < 1) frame = requestAnimationFrame(step);
  };
  step(start);
  return () => cancelAnimationFrame(frame);
}

// ---------- lighting ----------

/**
 * Lights box `id`'s lines and the boxes at their other ends, and steps the rest back; null lights nothing. A box
 * inside an open box has its lines bundled with its neighbours': lit, its own lines show, drawn from its card (hidden
 * until then), the bundles they join show its own count, and the boxes at their other ends are marked.
 */
export function light(d: Drawn | null, id: string | null, pinned: string | null): void {
  if (!d) return;
  const { svg, model } = d;
  const index = new Map(model.nodes.map((n, i) => [n.id, i]));
  const n = id === null ? undefined : model.nodes[index.get(id) ?? -1];
  for (const c of svg.querySelectorAll(".map-count[data-was]")) {
    c.textContent = c.getAttribute("data-was");
    c.removeAttribute("data-was");
  }
  const lit = new Map<Element, { out: number; back: number }>(), ends = new Set<string>();
  const edgeEl = (a: number, b: number, kind: string) =>
    svg.querySelector(`g.map-edge-${kind}[data-from="${a}"][data-to="${b}"]`) ?? svg.querySelector(`g.map-edge-${kind}[data-from="${b}"][data-to="${a}"]`);
  if (n && n.group !== undefined) {
    const top = (x: string) => model.nodes[index.get(x)!]?.group ?? x;
    for (const e of model.detail ?? []) {
      if (e.from !== n.id && e.to !== n.id) continue;
      const g = edgeEl(index.get(top(e.from))!, index.get(top(e.to))!, e.kind);
      if (!g) continue;
      const mine = lit.get(g) ?? { out: 0, back: 0 };
      if (g.getAttribute("data-from") === String(index.get(top(e.from)))) mine.out += e.count;
      else mine.back += e.count;
      lit.set(g, mine);
      ends.add(e.from === n.id ? e.to : e.from);
    }
  } else if (n) {
    const at = String(index.get(n.id));
    for (const g of svg.querySelectorAll("g[data-from]"))
      if (g.getAttribute("data-from") === at || g.getAttribute("data-to") === at) {
        lit.set(g, { out: 0, back: 0 });
        ends.add(model.nodes[Number(g.getAttribute(g.getAttribute("data-from") === at ? "data-to" : "data-from"))]!.id);
      }
  }
  const at = n?.group !== undefined ? String(index.get(n.id)) : null; // a file inside an open box: its own lines show
  for (const p of svg.querySelectorAll(".map-own")) p.classList.toggle("map-own-on", at !== null && (p.getAttribute("data-own") ?? "").split(" ").includes(at));
  svg.classList.toggle("map-focus", n !== undefined);
  for (const g of svg.querySelectorAll("g[data-from]")) {
    const mine = lit.get(g);
    g.classList.toggle("map-lit", mine !== undefined);
    g.classList.toggle("map-via", mine !== undefined && at !== null);
    const count = g.querySelector(".map-count");
    const own = mine && n?.group !== undefined ? (mine.back ? `${mine.out} ⇄ ${mine.back}` : String(mine.out)) : null;
    g.classList.toggle("map-count-off", own !== null && mine!.out + mine!.back < 2);
    if (count && own !== null) {
      count.setAttribute("data-was", count.textContent ?? "");
      count.textContent = own;
    }
  }
  for (const g of svg.querySelectorAll("g[data-node]")) {
    const nid = model.nodes[Number(g.getAttribute("data-node"))]?.id ?? "";
    g.classList.toggle("map-lit", nid === n?.id);
    g.classList.toggle("map-end", ends.has(nid));
    g.classList.toggle("map-pinned", pinned !== null && nid === pinned);
  }
}
