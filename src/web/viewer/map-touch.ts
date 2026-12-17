// What makes every part of the viewer's map clickable (D-29, docs/architecture.md §7 "As built"), for map.ts: the
// legend's kinds as toggles that keep only those kinds on the map, each line (its count included) as a button that
// opens its links in the side panel, each tier's name as a button into its layer view, and the lighting of a chosen
// line (its two ends lit, the rest stepped back, as isolating does). Attributes and classes only, no inline style;
// repository text goes in with textContent or setAttribute. Runs in the viewer (DOM).
import type { Snapshot } from "../../core/schema.ts";
import { buildMap, TIERS, type EdgeKind } from "../../report/draw-map.ts";
import { light, nodeEl, type Drawn } from "./map-draw.ts";
import { KINDS } from "./map-lines.ts";
import { h } from "./map-panel.ts";
import { ofKinds, type RelKind } from "./map-view.ts";

/** A chosen line: its two boxes (ids, as drawn), its kind, and the file a row of the panel marked, if any. */
export type Chosen = { a: string; b: string; kind: EdgeKind; picked: string | null };

export type Legend = { kinds: Map<RelKind, HTMLButtonElement>; all: HTMLButtonElement; sync(on: ReadonlySet<RelKind>): void };

/**
 * The legend as toggles: one per kind of link, pressed when the map keeps only the pressed kinds; several combine; a
 * kind no line on the map carries can't be pressed. "Show all kinds" lets every kind back.
 */
export function legend(card: HTMLElement, s: Snapshot): Legend {
  const box = card.querySelector<HTMLElement>(".map-legend") ?? card.appendChild(h("div", { class: "map-legend" }));
  const kinds = new Map<RelKind, HTMLButtonElement>();
  const buttons = KINDS.map((k) => {
    const none = buildMap(ofKinds(s, new Set([k.kind]))).edges.length === 0;
    const b = h("button", { type: "button", class: "map-kind", "aria-pressed": "false", disabled: none, title: none ? `No ${k.many} cross a layer on this map` : `Show only ${k.many} (choose more to combine)` },
      h("span", { class: `swatch swatch-${k.edge}`, "aria-hidden": "true" }), k.many);
    kinds.set(k.kind, b);
    return b;
  });
  const all = h("button", { type: "button", class: "map-tool map-kind-all" }, "Show all kinds");
  box.classList.add("map-legend-live");
  box.replaceChildren(h("div", { class: "map-tool-group", role: "group", "aria-label": "Kinds of line: press one or more to show only those" }, ...buttons), all);
  return {
    kinds, all,
    sync(on) {
      for (const [k, b] of kinds) b.setAttribute("aria-pressed", String(on.has(k)));
      all.disabled = on.size === 0;
    },
  };
}

const kindOf = (g: Element): EdgeKind => (/map-edge-(imports|data|invokes)/.exec(g.getAttribute("class") ?? "")?.[1] ?? "imports") as EdgeKind;

/** The line a drawn arrow is: its two boxes' ids and its kind. */
export function lineOf(d: Drawn, g: Element): Chosen {
  const id = (a: string) => d.model.nodes[Number(g.getAttribute(a))]?.id ?? "";
  return { a: id("data-from"), b: id("data-to"), kind: kindOf(g), picked: null };
}

/** The drawn arrow of line `c`, either way round, or null when the map no longer draws it. */
export function edgeOf(d: Drawn | null, c: Chosen | null): SVGGElement | null {
  if (!d || !c) return null;
  const i = (id: string) => d.model.nodes.findIndex((n) => n.id === id);
  const a = i(c.a), b = i(c.b);
  return d.svg.querySelector<SVGGElement>(`g.map-edge-${c.kind}[data-from="${a}"][data-to="${b}"]`) ?? d.svg.querySelector<SVGGElement>(`g.map-edge-${c.kind}[data-from="${b}"][data-to="${a}"]`);
}

/** Every arrow a button (its count is part of it), named by what it carries; the chosen one marked expanded. */
export function decorateLines(d: Drawn, chosen: Chosen | null): void {
  const on = edgeOf(d, chosen);
  for (const g of d.svg.querySelectorAll<SVGGElement>("g.map-edge[data-from]")) {
    const said = g.querySelector("title")?.textContent ?? "";
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `${said}. Show these links beside the map`);
    g.setAttribute("aria-expanded", String(g === on));
  }
}

/** Each tier's name and note, one button that opens the tier's layer view. */
export function decorateTiers(svg: SVGSVGElement): void {
  for (const name of svg.querySelectorAll<SVGTextElement>("text.map-tier")) {
    const note = name.nextElementSibling;
    const t = TIERS.find((x) => x.name === name.textContent);
    if (!t) continue;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "map-tier-head");
    g.setAttribute("data-tier", t.key);
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `${t.name}: open its layer view, how its parts connect`);
    name.replaceWith(g);
    g.append(name);
    if (note?.classList.contains("map-tier-note")) g.append(note);
    const b = g.getBBox(); // one target over both lines, so the gap between them is part of the button
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [k, v] of Object.entries({ class: "map-tier-hit", x: b.x, y: b.y, width: b.width, height: b.height })) hit.setAttribute(k, String(v));
    g.prepend(hit);
  }
}

/** Lights line `c`: the arrow and the boxes at its two ends (and a marked file), everything else stepped back. */
export function lightLine(d: Drawn | null, c: Chosen): void {
  if (!d) return;
  light(d, null, null);
  const g = edgeOf(d, c), picked = c.picked ? nodeEl(d, c.picked) : null;
  if (!g && !picked) return;
  d.svg.classList.add("map-focus");
  g?.classList.add("map-lit");
  if (g) for (const id of [c.a, c.b]) nodeEl(d, id)?.classList.add("map-end");
  picked?.classList.add("map-lit");
}
