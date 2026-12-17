// The landing page's map (D-33, docs/architecture.md §9 "The landing page's map"), from /site/hero.js, on that page
// only. The map itself is in the page, drawn at build time by the core's renderer from a real sample scan
// (src/web/build/landing-sample.ts); this script makes it work:
// - hovering or focusing a box lights up its lines and the boxes at their other ends, and steps the rest back;
//   a tier's name does the same for its boxes;
// - clicking a line (or Enter on it) opens its links in the panel beside the map; clicking a box opens its lines and
//   files there; the panel's lines open in turn; Escape or Close closes it;
// - each kind in the legend shows or hides that kind of line;
// - unless the reader asked for reduced motion, the map draws itself in and pulses travel along its lines
//   (hero-motion.ts). With reduced motion it stays as the page has it: fully drawn, still.
// __HERO__ is the build's data: each line's links and each box's files (site/hero-data.ts), set as text only.
// Nothing is fetched. Classes and attributes only, and the Web Animations API: no inline style, so the CSP holds.
import type { HeroData } from "./hero-data.ts";
import { HeroPanel } from "./hero-panel.ts";
import { DRAW_MS, drawIn, pulses, restWhenAway } from "./hero-motion.ts";

declare const __HERO__: HeroData;

const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

function start(): void {
  const scroll = document.getElementById("hero-scroll");
  const svg = scroll?.querySelector<SVGSVGElement>("svg.map-svg");
  const panelEl = document.getElementById("hero-panel");
  if (!scroll || !svg || !panelEl) return;
  const data = __HERO__;
  svg.setAttribute("role", "group"); // it holds buttons: its boxes and lines
  svg.setAttribute("aria-label", "Map of the sample, from the app's UI to Supabase. Each box and line is a button; the same lines are in the table under the map.");
  svg.classList.add("site-live");

  const edges = [...svg.querySelectorAll<SVGGElement>("g.map-edge")];
  const nodeEls = new Map<number, SVGGElement>();
  for (const g of svg.querySelectorAll<SVGGElement>("g[data-node]")) nodeEls.set(Number(g.getAttribute("data-node")), g);
  // Each drawn line's entry in the data: the same two boxes and kind, either way round.
  const lineOf = new Map<SVGGElement, number>();
  edges.forEach((g) => {
    const a = Number(g.getAttribute("data-from")), b = Number(g.getAttribute("data-to"));
    const kind = (["imports", "data", "invokes"] as const).find((k) => g.classList.contains(`map-edge-${k}`));
    const i = data.lines.findIndex((l) => l.kind === kind && ((l.from === a && l.to === b) || (l.from === b && l.to === a)));
    if (i === -1) return;
    lineOf.set(g, i);
    const title = g.querySelector("title")?.textContent ?? "";
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `${title}. Show its links`);
  });
  const edgeOfLine = new Map([...lineOf].map(([g, i]) => [i, g]));
  for (const [i, g] of nodeEls) g.setAttribute("aria-label", `${data.nodes[i]?.label ?? ""}, ${data.nodes[i]?.detail ?? ""}. Show its lines and files`);
  const tierHeads = [...svg.querySelectorAll<SVGTextElement>("text.map-tier")];
  for (const t of tierHeads) {
    t.setAttribute("tabindex", "0");
    t.setAttribute("role", "button");
    t.setAttribute("aria-label", `${t.textContent ?? ""}: light up its boxes`);
  }

  // ---------- lighting: a set of boxes, or one line ----------
  type Lit = { nodes: Set<number> } | { line: SVGGElement } | null;
  let pinned: Lit = null;
  const light = (lit: Lit) => {
    const ends = new Set<number>();
    const on = new Set<SVGGElement>();
    if (lit && "nodes" in lit) {
      for (const g of edges) {
        const a = Number(g.getAttribute("data-from")), b = Number(g.getAttribute("data-to"));
        if (lit.nodes.has(a) || lit.nodes.has(b)) {
          on.add(g);
          ends.add(a).add(b);
        }
      }
    } else if (lit) {
      on.add(lit.line);
      ends.add(Number(lit.line.getAttribute("data-from"))).add(Number(lit.line.getAttribute("data-to")));
    }
    svg.classList.toggle("site-focus", lit !== null);
    for (const g of edges) g.classList.toggle("is-lit", on.has(g));
    for (const [i, g] of nodeEls) {
      g.classList.toggle("is-lit", lit !== null && "nodes" in lit && lit.nodes.has(i));
      g.classList.toggle("is-end", ends.has(i));
    }
    for (const g of edges) g.classList.toggle("is-picked", pinned !== null && "line" in pinned && pinned.line === g);
  };
  const tierOf = (name: string) => new Set([...nodeEls.keys()].filter((i) => data.nodes[i]?.tier === name));

  // ---------- the panel ----------
  const stage = scroll.parentElement!;
  // Beside the map on a wide screen: the map keeps its height and shrinks into the room left, so the page doesn't move.
  const roomFor = () => {
    if (stage.classList.contains("site-map-open")) return;
    if (window.matchMedia("(min-width: 761px)").matches) scroll.style.height = `${scroll.offsetHeight}px`;
    stage.classList.add("site-map-open");
  };
  const panel = new HeroPanel(panelEl, data, {
    line: (i, from) => openLine(i, from),
    closed: () => {
      pinned = null;
      stage.classList.remove("site-map-open");
      scroll.style.removeProperty("height");
      light(null);
    },
  });
  const openLine = (i: number, from: Element) => {
    const g = edgeOfLine.get(i);
    if (!g) return;
    pinned = { line: g };
    roomFor();
    panel.showLine(i, g.querySelector("title")?.textContent ?? "", from);
    light(pinned);
  };
  const openNode = (n: number, from: Element) => {
    pinned = { nodes: new Set([n]) };
    roomFor();
    const lines = data.lines.map((l, i) => (l.from === n || l.to === n ? i : -1)).filter((i) => i !== -1 && edgeOfLine.has(i));
    panel.showNode(n, lines, from);
    light(pinned);
  };

  type Target = { node: number; el: Element } | { line: number; el: Element } | { tier: string; el: Element } | null;
  const target = (e: Event): Target => {
    const t = e.target as Element;
    const node = t.closest?.<SVGGElement>("g[data-node]");
    if (node) return { node: Number(node.getAttribute("data-node")), el: node };
    const edge = t.closest?.<SVGGElement>("g.map-edge");
    if (edge && lineOf.has(edge)) return { line: lineOf.get(edge)!, el: edge };
    const tier = t.closest?.<SVGTextElement>("text.map-tier");
    if (tier) return { tier: tier.textContent ?? "", el: tier };
    return null;
  };
  const act = (e: Event) => {
    const t = target(e);
    if (!t) return;
    if ("node" in t) openNode(t.node, t.el);
    else if ("line" in t) openLine(t.line, t.el);
    else {
      pinned = { nodes: tierOf(t.tier) };
      light(pinned);
    }
  };
  svg.addEventListener("click", act);
  svg.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && target(e)) {
      e.preventDefault();
      act(e);
    } else if (e.key === "Escape" && pinned && !panel.isOpen) {
      pinned = null;
      light(null);
    }
  });
  const hover = (e: Event) => {
    const t = target(e);
    if (!t) return light(pinned);
    if ("node" in t) light({ nodes: new Set([t.node]) });
    else if ("line" in t) light({ line: t.el as SVGGElement });
    else light({ nodes: tierOf(t.tier) });
  };
  svg.addEventListener("mouseover", hover);
  svg.addEventListener("focusin", hover);
  svg.addEventListener("mouseleave", () => light(pinned));
  svg.addEventListener("focusout", (e) => {
    if (!svg.contains((e as FocusEvent).relatedTarget as Node | null)) light(pinned);
  });

  // ---------- the legend: each kind shown or hidden ----------
  for (const b of document.querySelectorAll<HTMLButtonElement>("#hero-map .site-legend-item[data-kind]")) {
    b.addEventListener("click", () => {
      const kind = b.getAttribute("data-kind")!;
      const shown = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", String(shown));
      svg.classList.toggle(`site-hide-${kind}`, !shown);
      if (!shown && pinned && "line" in pinned && pinned.line.classList.contains(`map-edge-${kind}`)) panel.close();
    });
  }

  // ---------- motion ----------
  if (still || typeof svg.animate !== "function") return;
  drawIn(svg);
  pulses(svg, DRAW_MS);
  restWhenAway(svg);
}

start();
