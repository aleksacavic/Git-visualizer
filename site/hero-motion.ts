// The landing page map's motion (D-33), only for a reader who hasn't asked for reduced motion (hero.ts checks): the
// tiers and their boxes come in from left to right, each line draws itself from its start to its head, the counts
// appear, then small pulses travel along the lines in their direction, both ways on a line that goes both ways.
// The draw-in is the Web Animations API; the pulses are SVG animations along each line (animateMotion), paused while
// the map is off screen. Attributes and the Web Animations API only: no inline style, so the site's CSP holds.

const SVG_NS = "http://www.w3.org/2000/svg";
const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
// The map's motion: when each part starts and how long it takes (ms); a pulse's speed in the map's units a second.
const MS = { tier: 90, box: 420, sweep: 900, line: 900, count: 320 } as const;
const PULSE_SPEED = 150;
const PULSE_MIN_S = 1.6, PULSE_MAX_S = 5;

/** How long the draw-in lasts, so the pulses start once the lines are drawn. */
export const DRAW_MS = 4 * MS.tier + MS.sweep + MS.line;

/** The boxes and tier names come in by column, the lines draw from left to right, then the counts appear. */
export function drawIn(svg: SVGSVGElement): Animation[] {
  const all: Animation[] = [];
  const width = svg.viewBox.baseVal.width || 1;
  const columns = [...svg.querySelectorAll<SVGTextElement>("text.map-tier")].map((t) => Number(t.getAttribute("x")));
  const column = (x: number) => Math.max(0, columns.filter((c) => c <= x + 1).length - 1);
  const rise = (el: Element, delay: number) =>
    all.push(el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: MS.box, delay, easing: EASE, fill: "backwards" }));
  for (const t of svg.querySelectorAll("text.map-tier, text.map-tier-note")) rise(t, column(Number(t.getAttribute("x"))) * MS.tier);
  for (const g of svg.querySelectorAll("g.map-node")) rise(g, column(Number(g.querySelector("rect")?.getAttribute("x") ?? 0)) * MS.tier + MS.tier / 2);
  for (const g of svg.querySelectorAll<SVGGElement>("g.map-edge")) {
    const line = g.querySelector<SVGPathElement>(".map-line");
    if (!line) continue;
    const len = line.getTotalLength();
    const delay = 2 * MS.tier + (line.getPointAtLength(0).x / width) * MS.sweep;
    // The heads would show before their line: they come back when it is drawn.
    const heads = (["marker-start", "marker-end"] as const).map((a) => [a, line.getAttribute(a)] as const).filter(([, v]) => v !== null);
    for (const [a] of heads) line.removeAttribute(a);
    line.setAttribute("stroke-dasharray", `${len} ${len}`);
    const a = line.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: MS.line, delay, easing: EASE, fill: "backwards" });
    const done = () => {
      line.removeAttribute("stroke-dasharray");
      for (const [n, v] of heads) line.setAttribute(n, v!);
    };
    a.finished.then(done, done);
    all.push(a);
    for (const c of g.querySelectorAll(".map-count-bg, .map-count"))
      all.push(c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MS.count, delay: delay + MS.line, easing: EASE, fill: "backwards" }));
  }
  return all;
}

/**
 * A pulse on each line, travelling the way the line goes (and one back on a line that goes both ways), coloured as
 * its line. They start after the draw-in, spread out, and loop.
 */
export function pulses(svg: SVGSVGElement, after: number): number {
  let n = 0;
  const now = svg.getCurrentTime();
  const size = Number(svg.querySelector("marker")?.getAttribute("markerWidth") ?? 8);
  svg.querySelectorAll<SVGGElement>("g.map-edge").forEach((g, i) => {
    const line = g.querySelector<SVGPathElement>(".map-line");
    if (!line) return;
    if (!line.id) line.id = `hero-line-${i}`;
    const dur = Math.min(PULSE_MAX_S, Math.max(PULSE_MIN_S, line.getTotalLength() / PULSE_SPEED));
    const ways = line.hasAttribute("marker-start") || g.querySelector(".map-count")?.textContent?.includes("⇄") ? [false, true] : [false];
    for (const back of ways) {
      const begin = `${(now + after / 1000 + ((i * 0.61 + (back ? 0.5 : 0)) % 1) * dur).toFixed(2)}s`;
      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("class", "site-pulse");
      dot.setAttribute("r", String(size * 0.4));
      dot.setAttribute("opacity", "0");
      const motion = document.createElementNS(SVG_NS, "animateMotion");
      for (const [k, v] of Object.entries({ dur: `${dur.toFixed(2)}s`, begin, repeatCount: "indefinite", calcMode: "linear", keyPoints: back ? "1;0" : "0;1", keyTimes: "0;1" })) motion.setAttribute(k, v);
      const path = document.createElementNS(SVG_NS, "mpath");
      path.setAttribute("href", `#${line.id}`);
      motion.append(path);
      const fade = document.createElementNS(SVG_NS, "animate");
      for (const [k, v] of Object.entries({ attributeName: "opacity", values: "0;1;1;0", keyTimes: "0;0.12;0.85;1", dur: `${dur.toFixed(2)}s`, begin, repeatCount: "indefinite" })) fade.setAttribute(k, v);
      dot.append(motion, fade);
      g.append(dot);
      n++;
    }
  });
  return n;
}

/** The pulses rest while the map is off screen or the tab is hidden, so a reader scrolling on spends nothing on them. */
export function restWhenAway(svg: SVGSVGElement): void {
  let seen = true;
  const sync = () => (seen && !document.hidden ? svg.unpauseAnimations() : svg.pauseAnimations());
  if ("IntersectionObserver" in window)
    new IntersectionObserver((es) => {
      seen = es.some((e) => e.isIntersecting);
      sync();
    }).observe(svg);
  document.addEventListener("visibilitychange", sync);
}
