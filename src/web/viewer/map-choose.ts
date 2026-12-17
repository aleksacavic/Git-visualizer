// The clickable map of D-29 (docs/architecture.md §7 "As built"), wired into map.ts's LiveMap: a line (or its count)
// opens its links in the side panel and stays lit with its two ends while the map stays on screen; a row of the panel
// marks its file on the map; the legend's kinds keep only those kinds on the map; a tier's name opens its layer view,
// and "System map" comes back. Runs in the viewer (DOM).
import type { Snapshot } from "../../core/schema.ts";
import type { MapGeometry, TierKey } from "../../report/draw-map.ts";
import { plural } from "../../report/labels.ts";
import type { Drawn } from "./map-draw.ts";
import { KIND_OF, linesOf, reportOf } from "./map-lines.ts";
import { LayerView } from "./map-layer-draw.ts";
import { SidePanel, h, type PanelContent, type Pick } from "./map-panel.ts";
import { decorateLines, decorateTiers, edgeOf, legend, lightLine, lineOf, type Chosen, type Legend } from "./map-touch.ts";
import type { MapState, RelKind, Wanted } from "./map-view.ts";

/** What of LiveMap this needs. */
export type Live = {
  drawn(): Drawn | null;
  state(): MapState;
  change(next: MapState, anchor: string | null, refit?: boolean): void;
  /** Shows a file or fact on the map; `keep`: without clearing isolation or kinds if it can. The box's id, or null. */
  reveal(w: Wanted, keep?: boolean): string | null;
  resized(): void;
  /** Lights the map as it is when nothing is pointed at. */
  light(): void;
};

export class Choices {
  private chosen: Chosen | null = null;
  private readonly panel: SidePanel;
  private readonly layers: LayerView;
  private readonly legend: Legend;
  private readonly card: HTMLElement;
  private readonly s: Snapshot;
  private readonly live: Live;

  constructor(card: HTMLElement, scroll: HTMLElement, s: Snapshot, g: MapGeometry, live: Live) {
    this.card = card;
    this.s = s;
    this.live = live;
    this.panel = new SidePanel({ pick: (p) => this.pick(p), closed: () => this.unchoose() }, g.line);
    this.layers = new LayerView(s, g, { back: () => this.back(), panel: (c, back) => this.open(c, back) });
    card.classList.add("map-fill"); // D-31: the map takes the whole screen (viewer.css)
    const stage = h("div", { class: "map-stage" });
    scroll.replaceWith(stage);
    stage.append(scroll, this.layers.el, this.panel.el);
    this.legend = legend(card, s);
    for (const [k, b] of this.legend.kinds) b.addEventListener("click", () => this.kinds(k));
    this.legend.all.addEventListener("click", () => this.live.change({ ...this.live.state(), kinds: new Set() }, null, true));
  }

  /** After each drawing: lines and tier names are buttons, the legend shows the kinds kept, the chosen line is lit. */
  drawn(d: Drawn): void {
    decorateLines(d, this.chosen);
    decorateTiers(d.svg);
    this.legend.sync(this.live.state().kinds);
  }

  /** Lights the chosen line, if there is one (then true): what the map shows when nothing is pointed at. */
  relight(): boolean {
    if (!this.chosen) return false;
    lightLine(this.live.drawn(), this.chosen);
    return true;
  }

  /** A click or key on a line or a tier's name (then true); anything else is LiveMap's. */
  act(target: Element): boolean {
    const tier = target.getAttribute("data-tier");
    if (tier !== null) {
      this.layer(tier as TierKey);
      return true;
    }
    if (!target.hasAttribute("data-from")) return false;
    const d = this.live.drawn();
    if (!d) return true;
    const c = lineOf(d, target);
    const same = this.chosen && this.chosen.a === c.a && this.chosen.b === c.b && this.chosen.kind === c.kind;
    if (same && this.panel.isOpen) {
      this.panel.close();
      return true;
    }
    this.chosen = c;
    const ids = linesOf(d.model, c.a, c.b, c.kind);
    const report = reportOf(this.s, ids);
    const count = new Map<RelKind, number>();
    for (const g of report.groups) for (const r of g.rows) count.set(r.kind, (count.get(r.kind) ?? 0) + 1);
    const words = [...count].map(([k, n]) => plural(n, KIND_OF.get(k)!.one, KIND_OF.get(k)!.many));
    const label = (id: string) => d.model.nodes.find((n) => n.id === id)?.label ?? id;
    const both = d.model.edges.some((e) => e.from === c.b && e.to === c.a && e.kind === c.kind) && d.model.edges.some((e) => e.from === c.a && e.to === c.b && e.kind === c.kind);
    this.open({ eyebrow: "Line", title: `${label(c.a)} ${both ? "⇄" : "→"} ${label(c.b)}`, summary: words.join(", "), report }, () => edgeOf(this.live.drawn(), c));
    decorateLines(d, c);
    lightLine(d, c);
    return true;
  }

  /** Escape: closes the panel if it is open (then true). */
  escape(): boolean {
    if (!this.panel.isOpen) return false;
    this.panel.close();
    return true;
  }

  /** Opens the side panel; the map gives it room and is fitted to what is left, so all of it stays on screen. */
  private open(c: PanelContent, back: () => Element | null): void {
    this.card.classList.add("map-with-panel");
    this.panel.open(c, back);
    this.live.resized();
  }

  private unchoose(): void {
    this.card.classList.remove("map-with-panel");
    this.live.resized();
    this.chosen = null;
    this.layers.unchoose();
    const d = this.live.drawn();
    if (d) decorateLines(d, null);
    this.live.light();
  }

  /** A row of the panel: marks its file (or table, bucket, function) where it is shown, in the layer or on the map. */
  private pick(p: Pick): void {
    if (this.layers.tier !== null && this.layers.tier !== "supabase" && "file" in p && this.layers.mark(p.file)) return;
    if (this.layers.tier !== null) this.back(false);
    const w: Wanted | null = "file" in p ? { file: p.file } : p.ref.type === "file" ? { file: p.ref.path } : { fact: p.ref.id };
    const id = this.live.reveal(w, true);
    this.chosen = { ...(this.chosen ?? { a: "", b: "", kind: "imports" }), picked: id };
    this.relight();
  }

  private kinds(k: RelKind): void {
    const st = this.live.state(), kinds = new Set(st.kinds);
    if (kinds.has(k)) kinds.delete(k);
    else kinds.add(k);
    this.live.change({ ...st, kinds }, null, true);
  }

  private layer(tier: TierKey): void {
    if (this.panel.isOpen) this.panel.close();
    this.card.classList.add("map-in-layer");
    this.layers.show(tier);
  }

  /** Back to the system map; focus to the tier's name it was opened from. */
  private back(focus = true): void {
    const tier = this.layers.tier;
    if (focus && this.panel.isOpen) this.panel.close();
    this.layers.hide();
    this.card.classList.remove("map-in-layer");
    this.live.resized();
    if (focus) this.live.drawn()?.svg.querySelector<SVGElement>(`[data-tier="${tier}"]`)?.focus({ preventScroll: true });
  }
}
