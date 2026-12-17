// The landing page graph's motion (D-34), only for a reader who hasn't asked for reduced motion (hero.ts checks):
// - the scan: a beam sweeps across the drawing, from the screens to the database (down the rows on a phone); each tier
//   lights as it passes, its boxes come up, the lines leaving it draw themselves to their heads; the graph ends on its
//   finding, under its box;
// - then the pulses: a short light travels each line its way, tier after tier, so the app's requests are seen flowing
//   from the screens through the server to the database, again and again.
// Everything is the Web Animations API, paused while the graph is off screen or the tab is hidden. The page's own
// drawing is the finished state: every animation fills only before it starts, so a paused, cancelled or finished
// animation leaves the graph as the page has it. Attributes and the Web Animations API only: the site's CSP holds.

const SVG_NS = "http://www.w3.org/2000/svg";
const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
// When each part starts and how long it takes (ms); a pulse's speed in the drawing's units a second.
const MS = { lead: 500, sweep: 2600, rise: 420, draw: 520, settle: 700, cycle: 5200 } as const;
const PULSE_SPEED = 420;
const PULSE = 34; // a pulse's length, in the drawing's units

type Axis = { pos: (b: DOMRect) => number; size: (b: DOMRect) => number; move: (d: number) => string };
const ACROSS: Axis = { pos: (b) => b.x, size: (b) => b.width, move: (d) => `translateX(${d}px)` };
const DOWN: Axis = { pos: (b) => b.y, size: (b) => b.height, move: (d) => `translateY(${d}px)` };

/** The scan's sweep across one drawing; resolves when it has ended on the finding. */
function scan(svg: SVGSVGElement, axis: Axis, length: number): Promise<unknown> {
  const all: Animation[] = [];
  const beam = svg.querySelector<SVGGElement>(".g-beam");
  // Where the beam is at a point of the drawing, in ms from the start.
  const at = (p: number) => MS.lead + (Math.max(0, Math.min(length, p)) / length) * MS.sweep;
  svg.classList.add("is-scanning");
  if (beam)
    all.push(beam.animate([{ opacity: 0, transform: axis.move(0) }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.92 }, { opacity: 0, transform: axis.move(length) }],
      { duration: MS.sweep, delay: MS.lead, easing: "linear" }));
  for (const tier of svg.querySelectorAll<SVGGElement>(".g-tier")) {
    const band = tier.querySelector<SVGGraphicsElement>(".g-band");
    if (!band) continue;
    const b = band.getBBox() as DOMRect;
    const t = at(axis.pos(b) + axis.size(b) * 0.15);
    const a = tier.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: MS.rise, delay: t, easing: EASE, fill: "backwards" });
    all.push(a);
    void a.finished.then(() => tier.classList.add("is-scanned"), () => undefined);
  }
  for (const n of svg.querySelectorAll<SVGGElement>("g.g-node")) {
    const box = n.querySelector<SVGGraphicsElement>(".g-box")!.getBBox() as DOMRect;
    all.push(n.animate([{ opacity: 0.15, transform: axis.move(-6) }, { opacity: 1, transform: axis.move(0) }], { duration: MS.rise, delay: at(axis.pos(box)), easing: EASE, fill: "backwards" }));
  }
  for (const e of svg.querySelectorAll<SVGGElement>("g.g-edge")) {
    const line = e.querySelector<SVGPathElement>(".g-line");
    if (!line) continue;
    const len = line.getTotalLength(), b = line.getBBox() as DOMRect;
    const head = line.getPointAtLength(0), tail = line.getPointAtLength(len);
    const forward = axis === ACROSS ? head.x <= tail.x : head.y <= tail.y;
    const t0 = at(axis.pos(b)), t1 = at(axis.pos(b) + axis.size(b));
    const marker = line.getAttribute("marker-end");
    line.removeAttribute("marker-end"); // the head comes when the line has reached it
    const d = line.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: forward ? len : -len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }],
      { duration: Math.max(MS.draw, t1 - t0), delay: t0, easing: "ease-in-out", fill: "backwards" });
    all.push(d);
    const back = () => marker && line.setAttribute("marker-end", marker);
    void d.finished.then(back, back);
    const halo = svg.querySelector(`.g-halo[data-line="${e.getAttribute("data-line")}"]`);
    if (halo) all.push(halo.animate([{ opacity: 0 }, { opacity: getComputedStyle(halo).opacity }], { duration: MS.settle, delay: t1, easing: EASE, fill: "backwards" }));
  }
  const callout = svg.querySelector<SVGGElement>(".g-callout");
  const end = MS.lead + MS.sweep;
  if (callout) all.push(callout.animate([{ opacity: 0, transform: axis.move(8) }, { opacity: 1, transform: axis.move(0) }], { duration: MS.settle, delay: end, easing: EASE, fill: "backwards" }));
  const warn = svg.querySelector<SVGGElement>("g.g-warn .g-box");
  if (warn) all.push(warn.animate([{ strokeWidth: "1px" }, { strokeWidth: "4px" }, { strokeWidth: "1px" }], { duration: MS.settle * 2, delay: end - MS.rise, easing: EASE }));
  return Promise.all(all.map((a) => a.finished)).then(() => svg.classList.remove("is-scanning"));
}

/** The pulses: on each line, a short light and its glow, leaving tier after tier through one cycle. */
function pulses(svg: SVGSVGElement): void {
  for (const e of svg.querySelectorAll<SVGGElement>("g.g-edge")) {
    const line = e.querySelector<SVGPathElement>(".g-line");
    if (!line) continue;
    const len = line.getTotalLength();
    const tier = Number(svg.querySelector(`g.g-node[data-node="${e.getAttribute("data-from")}"]`)?.getAttribute("data-tier") ?? 0);
    const travel = Math.min(0.5, (len / PULSE_SPEED) * 1000 / MS.cycle);
    const from = Math.min(1 - travel, tier * 0.14 + (Number(e.getAttribute("data-line")) % 3) * 0.03);
    for (const [kind, share] of [["glow", 2.2], ["core", 1]] as const) {
      const dash = Math.min(len, PULSE * share);
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("class", `g-pulse g-pulse-${kind}`);
      p.setAttribute("d", line.getAttribute("d") ?? "");
      p.setAttribute("stroke-dasharray", `${dash} ${len + dash}`);
      p.setAttribute("stroke-dashoffset", String(dash));
      p.setAttribute("aria-hidden", "true");
      e.append(p);
      p.animate([{ strokeDashoffset: dash, offset: 0 }, { strokeDashoffset: dash, offset: from }, { strokeDashoffset: -len, offset: from + travel, easing: "linear" }, { strokeDashoffset: -len, offset: 1 }],
        { duration: MS.cycle, iterations: Infinity, easing: "ease-in-out" });
    }
  }
}

/** Plays the scan, then the pulses, on the drawing that is shown; pauses both while the graph can't be seen. */
export function animate(figure: HTMLElement, wide: SVGSVGElement, phone: SVGSVGElement): void {
  const narrow = window.matchMedia("(max-width: 760px)");
  const svg = narrow.matches ? phone : wide;
  const length = Number(svg.getAttribute("data-length")) || 1;
  let seen = true;
  const run = () => {
    const on = seen && !document.hidden;
    for (const a of figure.getAnimations({ subtree: true })) on ? a.play() : a.pause();
  };
  void scan(svg, svg === phone ? DOWN : ACROSS, length).then(() => {
    pulses(svg);
    run();
  });
  // The other drawing, if the window is turned or resized past the phone's width: its pulses, without a scan.
  const other = svg === phone ? wide : phone;
  narrow.addEventListener("change", function once() {
    narrow.removeEventListener("change", once);
    pulses(other);
    run();
  });
  if ("IntersectionObserver" in window)
    new IntersectionObserver((es) => {
      seen = es.some((e) => e.isIntersecting);
      run();
    }).observe(figure);
  document.addEventListener("visibilitychange", run);
}
