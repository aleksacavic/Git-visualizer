// The landing page's graph (D-34, docs/architecture.md §9 "As built for D-34"), from /site/hero.js, on that page only.
// The graph is in the page, finished, drawn at build time from a real scan of the sample app
// (src/web/build/landing-graph.ts); this script makes it answer:
// - hovering or focusing a box traces its lines and the boxes at their other ends, and steps the rest back; a line
//   traces itself; the readout over the graph's foot says what is traced, in the scan's words;
// - pressing a box (a click, a tap, Enter or Space) keeps it traced; pressing it again, or Escape, lets it go;
// - each kind in the legend shows or hides that kind of line, in both drawings;
// - unless the reader asked for reduced motion, the scan sweeps across and the pulses run (hero-motion.ts); asked for
//   while the page is open, the motion stops at once and the finished drawing stays (Codex BR-27).
// __HERO__ is the build's data: what to say about each box and line (site/hero-data.ts), set as text only. Nothing is
// fetched. Classes and attributes only: no inline style, so the site's CSP holds.
import type { HeroData } from "./hero-data.ts";
import { animate, type Motion } from "./hero-motion.ts";

declare const __HERO__: HeroData;

const KINDS = ["imports", "data", "invokes"] as const;

/** One drawing's tracing: its boxes, its lines and its readout. */
function wire(figure: HTMLElement, svg: SVGSVGElement, readout: HTMLElement, data: HeroData): void {
  const nodes = [...svg.querySelectorAll<SVGGElement>("g.g-node")];
  const edges = [...svg.querySelectorAll<SVGGElement>("g.g-edge")];
  const halos = [...svg.querySelectorAll<SVGPathElement>(".g-halo")];
  const callout = svg.querySelector<SVGGElement>(".g-callout");
  const num = (el: Element, name: string) => Number(el.getAttribute(name));
  let pinned: number | null = null;

  /** Lights a box (`node`) or a line (`line`), or nothing; says what it is over the graph's foot. */
  const trace = (node: number | null, line: number | null = null) => {
    const on = node !== null || line !== null;
    const lit = new Set<number>(), ends = new Set<number>();
    edges.forEach((e, k) => {
      const a = num(e, "data-from"), b = num(e, "data-to");
      if (k === line || (node !== null && (a === node || b === node))) {
        lit.add(k);
        ends.add(a).add(b);
      }
    });
    for (const e of edges) e.classList.toggle("is-lit", lit.has(num(e, "data-line")));
    for (const h of halos) h.classList.toggle("is-lit", lit.has(num(h, "data-line")));
    for (const n of nodes) {
      const i = num(n, "data-node");
      n.classList.toggle("is-lit", i === node);
      n.classList.toggle("is-end", i !== node && ends.has(i));
    }
    callout?.classList.toggle("is-end", callout !== null && (ends.has(num(callout, "data-node")) || num(callout, "data-node") === node));
    svg.classList.toggle("is-tracing", on);
    figure.classList.toggle("is-reading", on);
    const said = node !== null ? data.nodes[node] : line !== null ? data.lines[line] : null;
    readout.textContent = said ?? "";
  };
  const rest = () => trace(pinned);
  const press = (n: SVGGElement) => {
    const i = num(n, "data-node");
    pinned = pinned === i ? null : i;
    for (const m of nodes) m.setAttribute("aria-pressed", String(num(m, "data-node") === pinned));
    rest();
  };

  for (const n of nodes) {
    const i = num(n, "data-node");
    n.addEventListener("pointerenter", () => trace(i));
    n.addEventListener("pointerleave", rest);
    n.addEventListener("focus", () => trace(i));
    n.addEventListener("blur", rest);
    n.addEventListener("click", (e) => {
      e.stopPropagation();
      press(n);
    });
    n.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      press(n);
    });
  }
  for (const e of edges) {
    const k = num(e, "data-line");
    e.addEventListener("pointerenter", () => trace(null, k));
    e.addEventListener("pointerleave", rest);
  }
  const letGo = () => {
    if (pinned === null) return;
    pinned = null;
    for (const m of nodes) m.setAttribute("aria-pressed", "false");
    rest();
  };
  svg.addEventListener("click", letGo); // a tap on the ground, outside every box
  svg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") letGo();
  });
}

function start(): void {
  const figure = document.getElementById("hero-map");
  const wide = document.querySelector<SVGSVGElement>("#hg"), phone = document.querySelector<SVGSVGElement>("#hp");
  const wideOut = document.getElementById("hg-readout"), phoneOut = document.getElementById("hp-readout");
  if (!figure || !wide || !phone || !wideOut || !phoneOut) return;
  wire(figure, wide, wideOut, __HERO__);
  wire(figure, phone, phoneOut, __HERO__);

  for (const b of figure.querySelectorAll<HTMLButtonElement>(".site-legend-item[data-kind]")) {
    const kind = b.getAttribute("data-kind") ?? "";
    if (!(KINDS as readonly string[]).includes(kind)) continue;
    b.addEventListener("click", () => {
      const hide = b.getAttribute("aria-pressed") === "true";
      b.setAttribute("aria-pressed", String(!hide));
      for (const svg of [wide, phone]) svg.classList.toggle(`site-hide-${kind}`, hide);
    });
  }
  const stage = figure.querySelector<HTMLElement>(".site-graph-stage");
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (!stage || !still || typeof wide.animate !== "function") return;
  let motion: Motion | null = null;
  const follow = () => {
    if (still.matches) {
      motion?.stop();
      motion = null;
    } else motion ??= animate(stage, wide, phone);
  };
  follow();
  still.addEventListener("change", follow);
}

start();
