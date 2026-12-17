// The map you can work with (docs/architecture.md §7, "As built"). The core lays it out (renderMap's `indexed` SVG:
// boxes carry their index, arrows the indexes of their two ends, numbers only); this module keeps what the visitor
// did to it (map-view.ts) and draws it again after each change, in place:
// - a click (or Enter) on a box opens it out into what it holds, on the map, and a second click closes it; a folded
//   "more" box unfolds its tier; boxes move to their new places in a short animation (none under reduced motion);
// - each box has two small buttons: one isolates it (the map then shows only the isolated boxes and what they connect
//   to, until "Show all"), the other opens its page (its files, tables and calls); Shift+click and the I key isolate;
// - pan (drag), zoom (buttons, the + and - keys, Ctrl or Cmd + wheel, and the wheel in full screen), Fit, and full
//   screen (the Fullscreen API where the frame may use it, else the whole frame), left with Escape;
// - hover or focus lights a box's arrows; a click on a box that holds nothing keeps them lit;
// - D-29 (map-choose.ts): a line or its count opens its links in a side panel, the legend's kinds keep only those
//   kinds, and a tier's name opens its layer view.
// Changes only attributes of the SVG (viewBox, transform, opacity) and classes: no inline style, so the hash-only CSP
// holds. Repository text goes in with textContent or setAttribute only. Runs in the viewer (DOM).
import type { Snapshot } from "../../core/schema.ts";
import { buildMap, renderMap, TIERS, type MapGeometry, type MapModel, type TierKey } from "../../report/draw-map.ts";
import { actionOf, apply, modelFor, reveal, type Action, type MapState, type Wanted } from "./map-view.ts";
import { animate, clamp, decorate, light, measure, nodeEl, rectOf, tools, type Drawn, type Rect, type Tools } from "./map-draw.ts";
import { Choices } from "./map-choose.ts";
const FOUND_MS = 1600; // how long a box found by search stays marked

export type MapHost = {
  s: Snapshot;
  g: MapGeometry;
  state: MapState;
  /** Opens the page of box `i` of model `m` (its files, tables and calls). */
  page(m: MapModel, i: number): void;
  /** Keeps the state, so the map comes back as it was when the view is drawn again. */
  saved(st: MapState): void;
};

/** What a click or key acts on: a box, its two buttons, a line (D-29) or a tier's name (D-29). */
const PRESSABLE = "[data-files],[data-isolate],[data-node],[data-from],[data-tier]";
let current: LiveMap | null = null; // the map on screen: the one the window's keys and resizes go to
let listening = false;

function listenOnce(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && current?.isFull() && !current.choices.escape()) {
      e.preventDefault();
      current.leaveFull();
    }
  });
  document.addEventListener("fullscreenchange", () => current?.fullscreenChanged());
  window.addEventListener("resize", () => current?.resized());
}

export class LiveMap {
  model!: MapModel;
  private state: MapState;
  private readonly host: MapHost;
  private readonly card: HTMLElement;
  private readonly scroll: HTMLElement;
  private svg: SVGSVGElement | null = null;
  private home: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private vb: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private fitted = true;
  private full = false;
  private usedApi = false;
  private pinned: string | null = null;
  private keyboard = false; // the last thing the visitor did was a key: focus follows a box redrawn, with its ring
  private stop = () => {};
  private foundTimer = 0;
  private readonly tools: Tools;
  private readonly folds: boolean;
  readonly choices: Choices;

  /** Null when the panel has no map to work with (nothing to draw). */
  static wire(panel: HTMLElement, host: MapHost): LiveMap | null {
    const card = panel.querySelector<HTMLElement>(".map-card");
    const scroll = card?.querySelector<HTMLElement>(".map-scroll");
    if (!card || !scroll || !scroll.querySelector("svg.map-svg")) return null;
    return new LiveMap(card, scroll, host);
  }

  private constructor(card: HTMLElement, scroll: HTMLElement, host: MapHost) {
    this.card = card;
    this.scroll = scroll;
    this.host = host;
    this.state = host.state;
    this.folds = buildMap(host.s).nodes.some((n) => n.id.endsWith(":(more)"));
    current = this;
    listenOnce();

    const t = tools(card, this.folds);
    this.tools = t;
    t.in.addEventListener("click", () => this.zoom(0.8));
    t.out.addEventListener("click", () => this.zoom(1.25));
    t.fit.addEventListener("click", () => this.fit());
    t.all.addEventListener("click", () => {
      const unfold = new Set<TierKey>(this.state.unfold.size ? [] : TIERS.map((x) => x.key));
      this.change({ ...this.state, unfold }, null, true);
    });
    t.close.addEventListener("click", () => this.change({ ...this.state, expand: new Map() }, null, true));
    t.full.addEventListener("click", () => (this.full ? this.leaveFull() : this.enterFull()));
    t.showAll.addEventListener("click", () => this.change({ ...this.state, isolate: new Set() }, null, true));
    this.choices = new Choices(card, scroll, host.s, host.g, { drawn: () => this.drawn(), state: () => this.state,
      change: (n, a, r) => this.change(n, a, r), reveal: (w, k) => this.reveal(w, k), resized: () => this.resized(), light: () => this.light(null) });
    this.wireEvents();
    this.draw();
    this.fit();
  }

  private drawn(): Drawn | null {
    return this.svg ? { svg: this.svg, model: this.model } : null;
  }

  isFull(): boolean {
    return this.full;
  }

  // ---------- drawing ----------

  private draw(): void {
    this.model = modelFor(this.host.s, this.state);
    this.scroll.innerHTML = renderMap(this.model, this.host.g, true).text;
    const svg = this.scroll.querySelector<SVGSVGElement>("svg.map-svg");
    this.svg = svg;
    if (!svg) return;
    svg.setAttribute("role", "group"); // it holds buttons: its boxes
    svg.classList.add("map-live");
    const b = svg.viewBox.baseVal;
    this.home = { x: b.x, y: b.y, w: b.width, h: b.height };
    decorate({ svg, model: this.model }, this.host.g, this.state, this.pinned);
    this.choices.drawn({ svg, model: this.model });
    this.sync();
    this.light(this.pinned);
  }

  /** The tools' state: what is pressed, what can't be used now, the isolation line. */
  private sync(): void {
    const t = this.tools;
    t.all.setAttribute("aria-pressed", String(this.state.unfold.size > 0));
    t.close.disabled = this.state.expand.size === 0;
    t.full.textContent = this.full ? "Exit full screen" : "Full screen";
    t.full.setAttribute("aria-pressed", String(this.full));
    const names = this.model.nodes.filter((n) => this.state.isolate.has(n.id)).map((n) => n.label);
    this.tools.iso.hidden = names.length === 0;
    this.tools.isoText.textContent = names.length ? `Isolated: ${names.join(", ")}. Shown with what connects to ${names.length === 1 ? "it" : "them"}.` : "";
  }

  // ---------- changes, drawn again in place ----------

  /**
   * Draws the map for `next`. With an anchor (the box clicked), the view keeps that box where it was on screen and
   * the zoom as it was; with `refit`, the map is fitted to its new size. Boxes then move from where they were.
   */
  private change(next: MapState, anchor: string | null, refit = false): void {
    const before = measure(this.drawn());
    const svg = this.svg;
    const box = anchor ? nodeEl(this.drawn(), anchor)?.querySelector("rect")?.getBoundingClientRect() : undefined;
    const r = svg?.getBoundingClientRect();
    const scale = r && r.width ? this.vb.w / r.width : 1;
    const focused = anchor !== null && this.keyboard && this.card.contains(document.activeElement);
    this.state = next;
    this.host.saved(next);
    this.draw();
    if (refit || (this.fitted && !anchor)) this.fit();
    else if (this.fitted && !this.full) {
      this.fit();
      const now = anchor ? nodeEl(this.drawn(), anchor)?.querySelector("rect")?.getBoundingClientRect() : undefined;
      if (box && now) window.scrollBy(0, now.top - box.top);
    } else this.keep(anchor, box, scale);
    this.stop();
    this.stop = animate(this.drawn(), before);
    if (anchor && focused) nodeEl(this.drawn(), anchor)?.focus({ preventScroll: true });
  }

  /** Keeps the zoom, and the anchor box where it was on screen; then makes room for what it opened into. */
  private keep(anchor: string | null, was: DOMRect | undefined, scale: number): void {
    const svg = this.svg;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const rect = anchor ? rectOf(this.drawn(), anchor) : null;
    const vb = { ...this.vb, w: r.width * scale, h: r.height * scale };
    if (rect && was) {
      vb.x = rect.x + rect.w / 2 - (was.left + was.width / 2 - r.left) * scale;
      vb.y = rect.y + rect.h / 2 - (was.top + was.height / 2 - r.top) * scale;
    }
    this.vb = vb;
    this.apply();
    const group = anchor ? rectOf(this.drawn(), anchor) : null;
    if (group) this.show(group);
  }

  /** Moves (and zooms out, if it must) so that `want` is in view. */
  private show(want: Rect): void {
    const vb = this.vb, m = this.host.g.pad * 2;
    const w = want.w + 2 * m, h = want.h + 2 * m;
    if (w > vb.w || h > vb.h) {
      const k = Math.min(Math.max(w / vb.w, h / vb.h), this.limits().max / vb.w);
      this.vb = { ...vb, w: vb.w * k, h: vb.h * k };
    }
    const v = this.vb;
    const x = want.x - m < v.x ? want.x - m : want.x + want.w + m > v.x + v.w ? want.x + want.w + m - v.w : v.x;
    const y = want.y - m < v.y ? want.y - m : want.y + want.h + m > v.y + v.h ? Math.min(want.y - m, want.y + want.h + m - v.h) : v.y;
    this.vb = { ...v, x, y };
    this.apply();
  }

  // ---------- what the visitor does ----------

  private act(target: Element, shift: boolean): void {
    if (this.choices.act(target)) return;
    const files = target.getAttribute("data-files"), iso = target.getAttribute("data-isolate"), node = target.getAttribute("data-node");
    if (files !== null) {
      if (this.full) this.leaveFull();
      return this.host.page(this.model, Number(files));
    }
    const n = this.model.nodes[Number(iso ?? node)];
    if (!n) return;
    if (iso !== null || shift) {
      this.isolate(n.id);
      if (iso !== null && this.keyboard) nodeEl(this.drawn(), n.id)?.parentElement?.querySelector<SVGGElement>("[data-isolate]")?.focus({ preventScroll: true });
      return;
    }
    const a: Action = actionOf(n);
    if (a) return this.change(apply(this.state, a), a.kind === "all" ? a.id : a.kind === "unfold" ? null : n.id);
    this.pinned = this.pinned === n.id ? null : n.id;
    nodeEl(this.drawn(), n.id)?.setAttribute("aria-pressed", String(this.pinned === n.id));
    this.light(this.pinned);
  }

  /** Adds a box to the isolated ones, or takes it out; the map is fitted to what it then shows. */
  private isolate(id: string): void {
    const isolate = new Set(this.state.isolate);
    if (isolate.has(id)) isolate.delete(id);
    else isolate.add(id);
    this.change({ ...this.state, isolate }, id, true);
  }

  /**
   * Shows a file, table, bucket or edge function on the map (search; `keep`, a row of the side panel: keeping the
   * isolation and kinds if it can); its box's id, or null if the map doesn't show it.
   */
  reveal(w: Wanted, keep = false): string | null {
    const found = reveal(this.host.s, this.state, w, keep);
    if (!found) return null;
    this.change(found.state, null, this.state.isolate.size > 0);
    const rect = rectOf(this.drawn(), found.id), node = nodeEl(this.drawn(), found.id);
    if (!rect || !node) return null;
    if (this.fitted && !this.full) node.scrollIntoView({ block: "center" });
    else this.show(rect);
    node.classList.add("map-found");
    clearTimeout(this.foundTimer);
    this.foundTimer = window.setTimeout(() => node.classList.remove("map-found"), FOUND_MS);
    return found.id;
  }

  private wireEvents(): void {
    const sc = this.scroll;
    sc.addEventListener("wheel", (e) => {
      if (!this.svg || !(this.full || e.ctrlKey || e.metaKey)) return; // outside full screen the wheel scrolls the page
      e.preventDefault();
      const p = this.toSvg(e.clientX, e.clientY);
      this.zoom(e.deltaY < 0 ? 0.85 : 1 / 0.85, p.x, p.y);
    }, { passive: false });

    let drag: { x: number; y: number; vb: Rect; moved: boolean; on: Element | null; id: number } | null = null;
    this.card.addEventListener("keydown", () => (this.keyboard = true), true);
    this.card.addEventListener("pointerdown", () => (this.keyboard = false), true);
    sc.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !this.svg) return;
      drag = { x: e.clientX, y: e.clientY, vb: { ...this.vb }, moved: false, on: (e.target as Element).closest(PRESSABLE), id: e.pointerId };
    });
    sc.addEventListener("pointermove", (e) => {
      if (!drag || !this.svg) return;
      const r = this.svg.getBoundingClientRect();
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) sc.setPointerCapture(drag.id);
      drag.moved = true;
      this.fitted = false;
      this.vb = { ...this.vb, x: drag.vb.x - (dx * this.vb.w) / r.width, y: drag.vb.y - (dy * this.vb.h) / r.height };
      this.apply();
    });
    const end = (e: PointerEvent) => {
      if (!drag) return;
      const { moved, on } = drag;
      drag = null;
      if (sc.hasPointerCapture(e.pointerId)) sc.releasePointerCapture(e.pointerId);
      if (!moved && on && e.type === "pointerup") this.act(on, e.shiftKey);
    };
    sc.addEventListener("pointerup", end);
    sc.addEventListener("pointercancel", end);
    sc.addEventListener("keydown", (e) => {
      const on = (e.target as Element).closest(PRESSABLE);
      if (on && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        this.act(on, e.shiftKey);
      } else if (e.key === "Escape" && this.choices.escape()) e.stopPropagation(); // the panel closes first
      else if (on?.matches("[data-files],[data-isolate],[data-node]") && (e.key === "i" || e.key === "I")) {
        e.preventDefault();
        this.isolate(this.model.nodes[Number(on.getAttribute("data-node") ?? on.getAttribute("data-isolate") ?? on.getAttribute("data-files"))]!.id);
      } else if (e.key === "+" || e.key === "=") this.zoom(0.8);
      else if (e.key === "-") this.zoom(1.25);
      else if (e.key === "0") this.fit();
      else if (e.key === "Escape" && !this.full && this.state.isolate.size) this.change({ ...this.state, isolate: new Set() }, null, true);
    });
    const over = (e: Event) => {
      const n = (e.target as Element).closest("[data-node],[data-files],[data-isolate]");
      const i = n ? n.getAttribute("data-node") ?? n.getAttribute("data-files") ?? n.getAttribute("data-isolate") : null;
      this.light(i === null ? this.pinned : this.model.nodes[Number(i)]?.id ?? null);
    };
    sc.addEventListener("pointerover", over);
    sc.addEventListener("focusin", over);
    sc.addEventListener("pointerleave", () => this.light(this.pinned));
    sc.addEventListener("focusout", () => this.light(this.pinned));
  }

  /** Lights box `id`'s lines; with none, the kept-lit box, else the chosen line (D-29). */
  private light(id: string | null): void {
    if (id === null && this.pinned === null && this.choices.relight()) return;
    light(this.drawn(), id, this.pinned);
  }

  // ---------- the view: zoom, fit, full screen ----------

  private apply(): void {
    const v = this.vb;
    this.svg?.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
  }

  private toSvg(clientX: number, clientY: number) {
    const r = this.svg!.getBoundingClientRect();
    return { x: this.vb.x + ((clientX - r.left) * this.vb.w) / r.width, y: this.vb.y + ((clientY - r.top) * this.vb.h) / r.height };
  }

  /** The whole map in view, at the shape of the space it has (the page's width, or the full screen). */
  fit(): void {
    if (!this.svg) return;
    const r = this.svg.getBoundingClientRect(), h = this.home;
    this.fitted = true;
    if (!r.width || !r.height) {
      this.vb = { ...h };
      return this.apply();
    }
    const k = Math.max(h.w / r.width, h.h / r.height);
    const w = r.width * k, ht = r.height * k;
    this.vb = { x: h.x - (w - h.w) / 2, y: h.y - (ht - h.h) / 2, w, h: ht };
    this.apply();
  }

  private limits() {
    const r = this.svg?.getBoundingClientRect();
    const k = r && r.width && r.height ? Math.max(this.home.w / r.width, this.home.h / r.height) * r.width : this.home.w;
    return { min: k / 12, max: k * 2 };
  }

  private zoom(factor: number, cx = this.vb.x + this.vb.w / 2, cy = this.vb.y + this.vb.h / 2): void {
    const v = this.vb, l = this.limits();
    const w = clamp(v.w * factor, l.min, l.max);
    const k = w / v.w;
    this.vb = { x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k, w, h: v.h * k };
    this.fitted = false;
    this.apply();
  }

  enterFull(): void {
    if (this.full) return;
    this.full = true;
    this.card.classList.add("map-full");
    document.documentElement.classList.add("map-full-open");
    this.usedApi = false;
    if (document.fullscreenEnabled && this.card.requestFullscreen)
      this.card.requestFullscreen().then(() => (this.usedApi = true), () => {}); // else the frame's whole window
    this.sync();
    this.fit();
    this.tools.full.focus();
  }

  leaveFull(): void {
    if (!this.full) return;
    this.full = false;
    this.card.classList.remove("map-full");
    document.documentElement.classList.remove("map-full-open");
    if (document.fullscreenElement === this.card) document.exitFullscreen().catch(() => {});
    this.usedApi = false;
    this.sync();
    this.fit();
  }

  fullscreenChanged(): void {
    if (this.full && this.usedApi && document.fullscreenElement !== this.card) this.leaveFull();
    else if (this.fitted) this.fit();
  }

  resized(): void {
    if (this.fitted) return this.fit();
    const r = this.svg?.getBoundingClientRect();
    if (!r || !r.width) return;
    this.vb = { ...this.vb, h: (this.vb.w * r.height) / r.width };
    this.apply();
  }
}
