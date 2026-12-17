// The layer views of the viewer's map drawn (D-29, docs/architecture.md §7 "As built"; the model is map-layer.ts): a
// code tier as folders joined by their imports, in columns by import depth, a folder opening into its files; the
// database tier as its tables, functions and buckets. Every box, line and item is a button, by mouse and keyboard; a
// line, a file or a database item opens its links in the side panel, and "System map" goes back. Built with the DOM,
// repository text as text only, attributes and classes only (the hash-only CSP). Runs in the viewer (DOM).
import type { Snapshot } from "../../core/schema.ts";
import { DETAIL_CHAR, DIGIT_WIDTH, LABEL_CHAR, TIERS, type MapGeometry, type TierKey } from "../../report/draw-map.ts";
import { plural } from "../../report/labels.ts";
import { codeLayer, dbLayer, type CodeLayer, type DbItem } from "./map-layer.ts";
import { reportOf } from "./map-lines.ts";
import { clip, h, s as svgEl, type PanelContent } from "./map-panel.ts";

export type LayerHooks = {
  back(): void;
  /** Opens the side panel; focus goes back to what `returnTo` finds when it closes. */
  panel(c: PanelContent, returnTo: () => Element | null): void;
};

type Sel = { edge: number } | { node: string } | null;

export class LayerView {
  readonly el: HTMLElement;
  tier: TierKey | null = null;
  private open = new Set<string>();
  private layer: CodeLayer | null = null;
  private sel: Sel = null;
  private picked: string | null = null;
  private dbItems: DbItem[] = [];
  /** Each folder's label, by its box's id, for the open folders' buttons. */
  private labels = new Map<string, string>();
  private readonly s: Snapshot;
  private readonly g: MapGeometry;
  private readonly hooks: LayerHooks;

  constructor(s: Snapshot, g: MapGeometry, hooks: LayerHooks) {
    this.s = s;
    this.g = g;
    this.hooks = hooks;
    this.el = h("div", { class: "map-layer", hidden: true });
    this.el.addEventListener("click", (e) => this.act(e.target as Element));
    this.el.addEventListener("keydown", (e) => {
      const on = (e.target as Element).closest("g[data-lnode],g[data-ledge]");
      if (on && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        this.act(on);
      }
    });
    const over = (e: Event) => this.light((e.target as Element).closest("g[data-lnode],g[data-ledge]"));
    this.el.addEventListener("pointerover", over);
    this.el.addEventListener("focusin", over);
    this.el.addEventListener("pointerleave", () => this.light(null));
  }

  /** Shows tier `tier` from inside, every folder closed. */
  show(tier: TierKey): void {
    this.tier = tier;
    this.open = new Set();
    this.sel = null;
    this.picked = null;
    this.el.hidden = false;
    if (tier !== "supabase") {
      const all = codeLayer(this.s, tier, new Set());
      this.labels = new Map([...all.nodes, ...all.alone].map((n) => [n.id, n.label]));
    }
    this.draw();
    this.el.querySelector<HTMLElement>(".map-layer-back")?.focus({ preventScroll: true });
  }

  hide(): void {
    this.tier = null;
    this.el.hidden = true;
    this.el.replaceChildren();
  }

  /** Marks a file of the panel's links in this view (its folder's box, or its own box in an open folder). */
  mark(file: string): boolean {
    const n = this.layer?.nodes.find((x) => x.files.includes(file));
    this.picked = n?.id ?? null;
    this.light(null);
    if (n) this.nodeG(n.id)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return n !== undefined;
  }

  /** The panel closed: nothing is chosen any more. */
  unchoose(): void {
    this.sel = null;
    this.picked = null;
    this.light(null);
  }

  private draw(): void {
    const t = TIERS.find((x) => x.key === this.tier)!;
    const back = h("button", { type: "button", class: "map-tool map-layer-back" }, "← System map");
    back.addEventListener("click", () => this.hooks.back());
    const head = h("div", { class: "map-layer-head" }, back, h("h3", { class: "map-layer-title" }, `${t.name}: how its parts connect`));
    if (this.tier === "supabase") return this.el.replaceChildren(head, ...this.database());
    const L = (this.layer = codeLayer(this.s, this.tier!, this.open));
    const hint = h("p", { class: "map-hint" }, `Each box is a folder in ${t.name}; a line carries the imports from one folder into another${L.inside ? ` (${plural(L.inside, "import")} inside a folder ${L.inside === 1 ? "is" : "are"} not drawn)` : ""}. Click a folder to open it into its files; a file or a line shows its imports beside the map. Only imports are read: how parts talk while running (state, context, events) can't be known without running the code, so it isn't shown.`);
    const chips = [...this.open].map((id) => {
      const b = h("button", { type: "button", class: "map-tool", "data-close": id, "aria-label": `Close the folder ${this.labelOf(id)}` }, `${this.labelOf(id)} ×`);
      return b;
    });
    const opened = chips.length ? h("div", { class: "map-layer-open" }, h("span", {}, "Open folders:"), ...chips) : "";
    const alone = L.alone.length ? h("div", { class: "map-layer-alone" }, h("p", { class: "map-hint" }, "No import inside this layer joins these to the rest:"),
      h("ul", { class: "map-chips" }, ...L.alone.map((n) => h("li", {}, n.path === undefined
        ? h("button", { type: "button", class: "map-tool", "data-open": n.id, "aria-label": `Open the folder ${n.label} into its files` }, `${n.label} (${n.detail})`)
        : h("code", {}, n.title))))) : "";
    const body = L.nodes.length ? h("div", { class: "map-layer-scroll" }, this.svg(L)) : h("p", { class: "note" }, `No imports join the parts of ${t.name} to each other.`);
    this.el.replaceChildren(head, hint, opened, body, alone);
    this.light(null);
  }

  private labelOf(id: string): string {
    return this.labels.get(id) ?? id;
  }

  /** The folders (or files) in columns by import depth, the imports between them as lines. */
  private svg(L: CodeLayer): SVGSVGElement {
    const { column: W, node: H, pad: P, line: LINE } = this.g, GX = this.g.gapX, GY = this.g.gapY;
    const at = new Map(L.nodes.map((n) => [n.id, { x: P + n.col * (W + GX), y: P + n.row * (H + GY) }]));
    const width = 2 * P + L.cols * W + (L.cols - 1) * GX, height = 2 * P + L.rows * H + (L.rows - 1) * GY;
    const svg = svgEl("svg", { class: "map-svg map-layer-svg", viewBox: `0 0 ${width} ${height}`, width, height, role: "group", "aria-label": "How the parts of this layer import each other" });
    const a = this.g.arrow;
    svg.append(svgEl("defs", {}, svgEl("marker", { id: "gv-layer-arrow", class: "map-arrow-imports", viewBox: `0 0 ${a} ${a}`, refX: a, refY: a / 2, markerUnits: "userSpaceOnUse", markerWidth: a, markerHeight: a, orient: "auto" }, svgEl("path", { d: `M0 0 L${a} ${a / 2} L0 ${a} z` }))));
    // Ports: the lines leaving a box's right side, or entering its left, spread over its height, ordered by the
    // other end's height, so lines from one box don't start at one point.
    const ports = new Map<string, number>();
    const spread = (key: (e: CodeLayer["edges"][number]) => string, other: (e: CodeLayer["edges"][number]) => string, end: string) => {
      const sides = new Map<string, number[]>();
      L.edges.forEach((e, i) => sides.set(key(e), [...(sides.get(key(e)) ?? []), i]));
      for (const [id, list] of sides) {
        list.sort((p, q) => at.get(other(L.edges[p]!))!.y - at.get(other(L.edges[q]!))!.y || p - q);
        list.forEach((i, k) => ports.set(`${i}${end}`, at.get(id)!.y + ((k + 1) * H) / (list.length + 1)));
      }
    };
    spread((e) => e.a, (e) => e.b, "a");
    spread((e) => e.b, (e) => e.a, "b");
    const col = new Map(L.nodes.map((n) => [n.id, n.col]));
    L.edges.forEach((e, i) => {
      const p = at.get(e.a)!, q = at.get(e.b)!, ya = ports.get(`${i}a`)!, yb = ports.get(`${i}b`)!;
      const fwd = col.get(e.b)! > col.get(e.a)!;
      // Forward: out of the right side into the left of a later column. Back (a cycle) or within a column: out of the
      // right side and into the target's right side, bowing out into the gap.
      const x1 = p.x + W, x2 = fwd ? q.x - 1 : q.x + W + 1, bow = fwd ? (x2 - x1) / 2 : GX / 2;
      const c1 = x1 + bow, c2 = fwd ? x2 - bow : x2 + bow;
      const d = `M${x1} ${ya} C${c1} ${ya} ${c2} ${yb} ${x2} ${yb}`;
      const said = `${this.nodeOf(e.a)!.label} → ${this.nodeOf(e.b)!.label}: ${plural(e.count, "import")}`;
      const g = svgEl("g", { class: "map-edge map-edge-imports", "data-ledge": i, tabindex: 0, role: "button", "aria-label": `${said}. Show these imports beside the map` },
        svgEl("title", {}, said), svgEl("path", { class: "map-hit", d }), svgEl("path", { class: "map-line", d, "marker-end": "url(#gv-layer-arrow)" }));
      if (e.count > 1) { // as on the system map: a count only from 2
        const mx = 0.125 * x1 + 0.375 * c1 + 0.375 * c2 + 0.125 * x2, my = (ya + yb) / 2;
        const w = this.g.countPad + String(e.count).length * DIGIT_WIDTH;
        g.append(svgEl("rect", { class: "map-count-bg", x: Math.round(mx - w / 2), y: Math.round(my - LINE / 2), width: w, height: LINE, rx: LINE / 2 }), svgEl("text", { class: "map-count", x: Math.round(mx), y: Math.round(my) + P / 2, "text-anchor": "middle" }, String(e.count)));
      }
      svg.append(g);
    });
    for (const n of L.nodes) {
      const { x, y } = at.get(n.id)!;
      const folder = n.path === undefined;
      const g = svgEl("g", { class: `map-node map-node-${L.tier}${folder ? "" : " map-node-inside"}`, "data-lnode": n.id, tabindex: 0, role: "button",
        "aria-label": folder ? `${n.label}, ${n.detail}: open it into its files` : `${n.title}: show its imports beside the map` },
        svgEl("title", {}, n.title), svgEl("rect", { x, y, width: W, height: H, rx: this.g.radius }),
        svgEl("text", { class: "map-node-label", x: x + this.g.inset, y: y + LINE + 1 }, clip(n.label, Math.floor((W - 2 * this.g.inset) / LABEL_CHAR))),
        svgEl("text", { class: "map-node-detail", x: x + this.g.inset, y: y + 2 * LINE }, clip(n.detail, Math.floor((W - 2 * this.g.inset) / DETAIL_CHAR))));
      if (folder) g.setAttribute("aria-expanded", "false");
      else g.setAttribute("aria-pressed", "false");
      svg.append(g);
    }
    return svg;
  }

  private nodeOf(id: string) {
    return this.layer?.nodes.find((n) => n.id === id);
  }

  private nodeG(id: string): SVGGElement | null {
    return [...this.el.querySelectorAll<SVGGElement>("g[data-lnode]")].find((g) => g.getAttribute("data-lnode") === id) ?? null;
  }

  /** The database tier: its tables, functions and buckets as buttons, and what the snapshot doesn't hold yet. */
  private database(): Node[] {
    const db = dbLayer(this.s);
    const hint = h("p", { class: "map-hint" }, "Tables with their row level security, database functions called with .rpc() and storage buckets, each with the code that calls it. Click one to see its calls beside the map.");
    const items: DbItem[] = [];
    const part = (title: string, list: DbItem[], empty: string) => h("div", { class: "map-db-part" }, h("h4", { class: "map-panel-h" }, title),
      list.length ? h("ul", { class: "map-db-list" }, ...list.map((it) => {
        const i = items.push(it) - 1;
        return h("li", {}, h("button", { type: "button", class: "map-db-item", "data-db": i, "aria-label": `${it.name}: ${it.detail}. Show its calls beside the map` },
          h("code", { class: "map-db-name" }, it.name), " ", h("span", { class: `badge badge-${it.tone}` }, it.detail),
          it.flags.length ? h("span", { class: "map-db-flags" }, ` ${plural(it.flags.length, "finding")}`) : "",
          h("span", { class: "map-db-sub" }, it.rels.length ? plural(it.rels.length, "file calls it", "files call it") : "No code calls it")));
      })) : h("p", { class: "note" }, empty));
    const out = [hint,
      part("Tables", db.tables, "No table in the migrations."),
      part("Database functions (RPC)", db.functions, "No .rpc() call found."),
      part("Storage buckets", db.buckets, "No storage bucket used."),
      h("div", { class: "map-db-part" }, h("h4", { class: "map-panel-h" }, "Not read yet"), h("ul", { class: "plain" }, ...db.notRead.map((n) => h("li", {}, n))))];
    this.dbItems = items;
    return out;
  }

  private act(target: Element): void {
    const close = target.closest("[data-close]"), open = target.closest("[data-open]"), db = target.closest("[data-db]");
    const node = target.closest("g[data-lnode]"), edge = target.closest("g[data-ledge]");
    if (close) {
      this.open.delete(close.getAttribute("data-close")!);
      return this.draw();
    }
    if (open) {
      this.open.add(open.getAttribute("data-open")!);
      return this.draw();
    }
    if (db) {
      const i = Number(db.getAttribute("data-db")), it = this.dbItems[i]!;
      return this.hooks.panel({ eyebrow: "Database", title: it.name, summary: it.detail, notes: [it.note, ...it.uses], report: reportOf(this.s, it.rels) },
        () => this.el.querySelector(`[data-db="${i}"]`));
    }
    if (edge && this.layer) {
      const i = Number(edge.getAttribute("data-ledge")), e = this.layer.edges[i]!;
      this.sel = { edge: i };
      this.picked = null;
      this.light(null);
      return this.hooks.panel({ eyebrow: "Imports", title: `${this.nodeOf(e.a)!.label} → ${this.nodeOf(e.b)!.label}`, summary: plural(e.count, "import"), report: reportOf(this.s, e.rels) },
        () => this.el.querySelector(`g[data-ledge="${i}"]`));
    }
    if (node && this.layer) {
      const id = node.getAttribute("data-lnode")!, n = this.nodeOf(id)!;
      if (n.path === undefined) {
        this.open.add(id);
        return this.draw();
      }
      this.sel = { node: id };
      this.picked = null;
      this.light(null);
      const rels = this.layer.edges.filter((e) => e.a === id || e.b === id).flatMap((e) => e.rels).sort();
      return this.hooks.panel({ eyebrow: "File", title: n.title, summary: `${plural(rels.length, "import")} to or from the rest of this layer`, report: reportOf(this.s, rels) },
        () => this.nodeG(id));
    }
  }

  /** Lights what is pointed at, else what is chosen: a line and its two ends, or a file and its lines. */
  private light(on: Element | null): void {
    const svg = this.el.querySelector("svg.map-layer-svg");
    const L = this.layer;
    if (!svg || !L) return;
    let lit: Set<number>, nodes: Set<string>;
    const hover = on?.getAttribute("data-ledge") ?? null, hoverNode = on?.getAttribute("data-lnode") ?? null;
    const sel: Sel = hover !== null ? { edge: Number(hover) } : hoverNode !== null ? { node: hoverNode } : this.sel;
    if (sel && "edge" in sel) {
      lit = new Set([sel.edge]);
      nodes = new Set([L.edges[sel.edge]!.a, L.edges[sel.edge]!.b]);
    } else if (sel) {
      lit = new Set(L.edges.flatMap((e, i) => (e.a === sel.node || e.b === sel.node ? [i] : [])));
      nodes = new Set([...lit].flatMap((i) => [L.edges[i]!.a, L.edges[i]!.b]));
    } else lit = new Set(), nodes = new Set();
    svg.classList.toggle("map-focus", sel !== null || this.picked !== null);
    for (const g of svg.querySelectorAll("g[data-ledge]")) {
      const i = Number(g.getAttribute("data-ledge"));
      g.classList.toggle("map-lit", lit.has(i));
      g.setAttribute("aria-expanded", String(this.sel !== null && "edge" in this.sel && this.sel.edge === i));
    }
    for (const g of svg.querySelectorAll("g[data-lnode]")) {
      const id = g.getAttribute("data-lnode")!;
      g.classList.toggle("map-end", nodes.has(id));
      g.classList.toggle("map-lit", id === this.picked || (sel !== null && "node" in sel && sel.node === id));
      if (g.hasAttribute("aria-pressed")) g.setAttribute("aria-pressed", String(this.sel !== null && "node" in this.sel && this.sel.node === id));
    }
  }
}
