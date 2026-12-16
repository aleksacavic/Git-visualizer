// The map you can work with (docs/architecture.md §7): the core's layout, plus pan (drag), zoom (wheel and buttons),
// hover or focus on a box to light up its arrows, and a click (or Enter) on a box to open what's behind it. Works on
// the indexed map (renderMap's `indexed`): boxes carry their index, arrows the indexes of their two ends, numbers only.
// Changes only the SVG's viewBox and classes: no inline style, so the hash-only CSP holds. Runs in the viewer (DOM).

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function wireMap(panel: HTMLElement, open: (box: number) => void): void {
  const svg = panel.querySelector<SVGSVGElement>("svg.map-svg");
  if (!svg) return;
  svg.setAttribute("role", "group"); // it holds buttons now: its boxes
  svg.classList.add("map-live");
  const b = svg.viewBox.baseVal;
  const home = { x: b.x, y: b.y, w: b.width, h: b.height };
  let vb = { ...home };
  const apply = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const toSvg = (clientX: number, clientY: number) => {
    const r = svg.getBoundingClientRect();
    return { x: vb.x + ((clientX - r.left) * vb.w) / r.width, y: vb.y + ((clientY - r.top) * vb.h) / r.height };
  };
  const zoom = (factor: number, cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2) => {
    const w = clamp(vb.w * factor, home.w / 8, home.w * 2);
    const k = w / vb.w;
    vb = { x: cx - (cx - vb.x) * k, y: cy - (cy - vb.y) * k, w, h: vb.h * k };
    apply();
  };

  const tools = document.createElement("div");
  tools.className = "map-tools";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Zoom");
  for (const [what, label] of [["in", "Zoom in"], ["out", "Zoom out"], ["reset", "Reset"]] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "map-tool";
    button.textContent = label;
    button.addEventListener("click", () => {
      if (what === "reset") {
        vb = { ...home };
        apply();
      } else zoom(what === "in" ? 0.8 : 1.25);
    });
    tools.append(button);
  }
  svg.closest(".map-card")?.prepend(tools);

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = toSvg(e.clientX, e.clientY);
    zoom(e.deltaY < 0 ? 0.85 : 1 / 0.85, p.x, p.y);
  }, { passive: false });

  let drag: { x: number; y: number; vb: typeof vb; moved: boolean; box: Element | null } | null = null;
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, vb: { ...vb }, moved: false, box: (e.target as Element).closest("[data-node]") };
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const r = svg.getBoundingClientRect();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    vb = { ...vb, x: drag.vb.x - (dx * vb.w) / r.width, y: drag.vb.y - (dy * vb.h) / r.height };
    apply();
  });
  const end = (e: PointerEvent) => {
    if (!drag) return;
    const { moved, box } = drag;
    drag = null;
    if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    if (!moved && box && e.type === "pointerup") open(Number(box.getAttribute("data-node")));
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("keydown", (e) => {
    const box = (e.target as Element).closest("[data-node]");
    if (box && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      open(Number(box.getAttribute("data-node")));
    }
  });

  const light = (box: string | null) => {
    svg.classList.toggle("map-focus", box !== null);
    for (const g of svg.querySelectorAll("[data-node]")) g.classList.toggle("map-lit", g.getAttribute("data-node") === box);
    for (const g of svg.querySelectorAll("[data-from]"))
      g.classList.toggle("map-lit", box !== null && (g.getAttribute("data-from") === box || g.getAttribute("data-to") === box));
  };
  const over = (e: Event) => light((e.target as Element).closest("[data-node]")?.getAttribute("data-node") ?? null);
  svg.addEventListener("pointerover", over);
  svg.addEventListener("focusin", over);
  svg.addEventListener("pointerleave", () => light(null));
  svg.addEventListener("focusout", () => light(null));
}
