// The side panel of the viewer's map (D-29, docs/architecture.md §7 "As built"): beside the map, which stays on screen,
// it lists the links of a line (or of a table, function or bucket of the database's layer view): a small "from → to"
// sketch, the flags, and the links grouped by calling file. A click on a file or a link marks that file on the map.
// Escape or Close closes it, and focus goes back to what opened it. Built with the DOM: repository text is set as
// text only, and what a button acts on is a number into a list kept here, never a path. Runs in the viewer (DOM).
import type { Ref } from "../../core/schema.ts";
import { KIND_OF, type Report } from "./map-lines.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

/** An HTML element with its attributes and children; strings become text nodes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | number | boolean> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false) e.setAttribute(k, v === true ? "" : String(v));
  e.append(...kids);
  return e;
}

/** An SVG element with its attributes and children; strings become text nodes. */
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}

/** Cuts a label to `max` characters (code points), as the map does. */
export const clip = (t: string, max: number) => (Array.from(t).length <= max ? t : `${Array.from(t).slice(0, max - 1).join("")}…`);
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** What a click in the panel points at on the map: a file, or a table, bucket, RPC or edge function. */
export type Pick = { file: string } | { ref: Ref };

export type PanelContent = {
  eyebrow: string;
  title: string;
  /** One line under the title: what the line carries, or what a table is. */
  summary: string;
  report: Report;
  /** More lines of plain text (a table's RLS note, how the code uses it). */
  notes?: string[];
};

const ROW_CAP = 200; // links listed at most; the rest are counted

export class SidePanel {
  readonly el: HTMLElement;
  private picks: Pick[] = [];
  private returnTo: () => Element | null = () => null;
  private readonly hooks: { pick(p: Pick): void; closed(): void };
  private readonly row: number;

  /** `row`: the height of one line of the map's text (the map's geometry), one name of the sketch's. */
  constructor(hooks: { pick(p: Pick): void; closed(): void }, row: number) {
    this.hooks = hooks;
    this.row = row;
    this.el = h("section", { class: "map-panel", "aria-labelledby": "map-panel-title", hidden: true });
    this.el.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation(); // the panel closes first; full screen and isolation stay
      this.close();
    });
    this.el.addEventListener("click", (e) => {
      const b = (e.target as Element).closest("[data-pick]");
      if (b) this.pick(Number(b.getAttribute("data-pick")), b);
    });
    this.el.addEventListener("keydown", (e) => {
      const b = (e.target as Element).closest("g[data-pick]");
      if (b && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        this.pick(Number(b.getAttribute("data-pick")), b);
      }
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Shows `c`; focus moves to the panel's title, and comes back to what `returnTo` finds when it closes. */
  open(c: PanelContent, returnTo: () => Element | null): void {
    this.returnTo = returnTo;
    this.picks = [];
    const close = h("button", { type: "button", class: "map-tool map-panel-close", "aria-label": "Close the side panel" }, "Close");
    close.addEventListener("click", () => this.close());
    const r = c.report;
    const body: (Node | string)[] = [
      h("div", { class: "map-panel-head" }, h("p", { class: "eyebrow" }, c.eyebrow), close),
      h("h3", { id: "map-panel-title", class: "map-panel-title", tabindex: -1 }, c.title),
      h("p", { class: "map-panel-sum" }, c.summary),
      ...(c.notes ?? []).map((n) => h("p", { class: "map-panel-note" }, n)),
    ];
    if (r.direct) body.push(h("p", { class: "map-panel-note" }, "Browser code calls Supabase directly here, with the key every visitor gets: row level security is what guards this data."));
    if (r.flags.length)
      body.push(h("ul", { class: "map-flags", "aria-label": "Findings on these links" }, ...r.flags.map((f) =>
        h("li", { class: "map-flag" }, h("span", { class: `badge badge-${f.tone}` }, f.word), " ", h("strong", {}, f.name), " ", f.title))));
    if (r.count) body.push(this.sketch(r), ...this.groups(r));
    else body.push(h("p", { class: "note" }, "No code calls it."));
    this.el.replaceChildren(...body);
    this.el.hidden = false;
    this.el.scrollTop = 0;
    this.el.querySelector<HTMLElement>(".map-panel-title")!.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.el.hidden = true;
    this.el.replaceChildren();
    this.hooks.closed();
    (this.returnTo() as HTMLElement | SVGElement | null)?.focus({ preventScroll: true });
  }

  private pickOf(p: Pick): number {
    return this.picks.push(p) - 1;
  }

  private pick(i: number, from: Element): void {
    const p = this.picks[i];
    if (!p) return;
    for (const x of this.el.querySelectorAll("[aria-current]")) x.removeAttribute("aria-current");
    from.setAttribute("aria-current", "true");
    this.hooks.pick(p);
  }

  /** The files on each side, as two columns of names joined by lines (one per pair, in its kind's colour). */
  private sketch(r: Report): SVGSVGElement {
    const ROW = this.row, W = 320, MID = 26, rows = Math.max(r.froms.length + (r.rest.froms ? 1 : 0), r.tos.length + (r.rest.tos ? 1 : 0));
    const H = rows * ROW + 4, left = W / 2 - MID, right = W / 2 + MID;
    const y = (k: number) => 2 + k * ROW + ROW / 2;
    const svg = s("svg", { class: "map-sketch", viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "The files on each side of these links" });
    for (const p of r.pairs) {
      const a = y(p.from), b = y(p.to);
      svg.append(s("path", { class: `map-sketch-line map-edge-${KIND_OF.get(p.kind)!.edge}`, d: `M${left} ${a} C${W / 2} ${a} ${W / 2} ${b} ${right} ${b}` }));
    }
    const side = (list: Report["froms"], x: number, anchor: "start" | "end", file: boolean) => list.forEach((f, k) => {
      const label = f.ref?.type === "file" ? base(f.ref.path) : f.label;
      const pick = f.ref === null ? null : this.pickOf(f.ref.type === "file" ? { file: f.ref.path } : { ref: f.ref });
      const g = s("g", pick === null ? { class: "map-sketch-item" } : { class: "map-sketch-item", "data-pick": pick, tabindex: 0, role: "button", "aria-label": `Show ${f.title} on the map` },
        s("title", {}, f.title), s("circle", { cx: anchor === "end" ? left : right, cy: y(k), r: 3 }),
        s("text", { x, y: y(k) + 4, "text-anchor": anchor }, clip(label, 22)));
      if (file) g.classList.add("map-sketch-from");
      svg.append(g);
    });
    side(r.froms, left - 8, "end", true);
    side(r.tos, right + 8, "start", false);
    if (r.rest.froms) svg.append(s("text", { class: "map-sketch-more", x: left - 8, y: y(r.froms.length) + 4, "text-anchor": "end" }, `and ${r.rest.froms} more`));
    if (r.rest.tos) svg.append(s("text", { class: "map-sketch-more", x: right + 8, y: y(r.tos.length) + 4, "text-anchor": "start" }, `and ${r.rest.tos} more`));
    return svg;
  }

  /** The links, under the file that makes them: each a button that marks that file on the map. */
  private groups(r: Report): Node[] {
    let shown = 0;
    const out: Node[] = [h("h4", { class: "map-panel-h" }, "By calling file")];
    for (const g of r.groups) {
      if (shown >= ROW_CAP) break;
      const at = this.pickOf({ file: g.file });
      const rows = g.rows.slice(0, ROW_CAP - shown).map((x) => {
        shown++;
        const meta = [x.ops.join(", "), x.certainty].filter(Boolean).join(" · ");
        return h("li", {}, h("button", { type: "button", class: "map-row", "data-pick": at },
          h("span", { class: `map-row-kind map-row-${KIND_OF.get(x.kind)!.edge}` }, x.word), " ",
          h("span", { class: "map-row-target" }, x.target), " ",
          h("span", { class: "map-row-meta" }, meta), " ",
          ...x.where.flatMap((w) => [h("code", { class: "map-row-where" }, w), " "])));
      });
      out.push(h("div", { class: "map-group" }, h("button", { type: "button", class: "link-button map-group-file", "data-pick": at }, h("code", {}, g.file)), h("ul", { class: "map-rows" }, ...rows)));
    }
    if (shown < r.count) out.push(h("p", { class: "note" }, `And ${r.count - shown} more links (all of them are in the snapshot).`));
    return out;
  }
}
