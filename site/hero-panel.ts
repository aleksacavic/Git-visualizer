// The landing page map's panel (D-33): a lighter version of the viewer's side panel (D-29, src/web/viewer/
// map-panel.ts) beside the map, which stays on screen. For a line: its kind, its two ends, the findings on its links,
// and its links under the file that makes each. For a box: its tier, its words, its lines (each a button that opens
// that line) and its files. Escape or Close closes it, and focus goes back to what opened it. Built with the DOM:
// every text from the snapshot is set as text, never as HTML.
import type { HeroData, HeroLine } from "./hero-data.ts";

/** An HTML element with its attributes and children; strings become text nodes. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

export const KIND_WORD: Record<HeroLine["kind"], [string, string]> = {
  imports: ["import", "imports"],
  data: ["Supabase call", "Supabase calls"],
  invokes: ["edge function call", "edge function calls"],
};
const FILES_SHOWN = 12;

export class HeroPanel {
  readonly el: HTMLElement;
  private returnTo: Element | null = null;
  private readonly data: HeroData;
  private readonly hooks: { line(i: number, from: Element): void; closed(): void };

  constructor(el: HTMLElement, data: HeroData, hooks: { line(i: number, from: Element): void; closed(): void }) {
    this.el = el;
    this.data = data;
    this.hooks = hooks;
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      this.close();
    });
    el.addEventListener("click", (e) => {
      const b = (e.target as Element).closest("[data-line]");
      if (b) this.hooks.line(Number(b.getAttribute("data-line")), b);
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** The panel of line `i`; `summary` is the line's own title on the map. */
  showLine(i: number, summary: string, from: Element): void {
    const l = this.data.lines[i];
    if (!l) return;
    const a = this.data.nodes[l.from]!, b = this.data.nodes[l.to]!;
    const body: Node[] = [
      h("p", { class: "site-panel-sum" }, summary),
      ...(l.direct ? [h("p", { class: "site-panel-note" }, "Browser code calls Supabase directly here, with the key every visitor gets: row-level security is what guards this data.")] : []),
    ];
    if (l.flags.length)
      body.push(h("ul", { class: "site-panel-flags", "aria-label": "Findings on these links" }, ...l.flags.map((f) =>
        h("li", {}, h("span", { class: `badge badge-${f.tone}` }, f.word), " ", h("b", {}, f.name), h("span", {}, f.title)))));
    body.push(h("h4", { class: "site-panel-h" }, "By calling file"));
    for (const g of l.groups)
      body.push(h("div", { class: "site-panel-group" }, h("code", { class: "site-panel-file" }, g.file),
        h("ul", { class: "site-panel-rows" }, ...g.rows.map((r) =>
          h("li", {}, h("span", { class: "site-panel-kind" }, r.word), " ", h("span", {}, r.target), ...r.where.map((w) => h("code", { class: "site-panel-where" }, w)))))));
    this.open(h("span", { class: `swatch swatch-${l.kind}`, "aria-hidden": "true" }), KIND_WORD[l.kind][l.count === 1 ? 0 : 1], `${a.label} → ${b.label}`, body, from);
  }

  /** The panel of box `n`: its lines (`lines`: their indexes) and its files. */
  showNode(n: number, lines: number[], from: Element): void {
    const node = this.data.nodes[n];
    if (!node) return;
    const body: Node[] = [h("p", { class: "site-panel-sum" }, node.detail), h("p", { class: "site-panel-note" }, node.title)];
    if (lines.length) {
      body.push(h("h4", { class: "site-panel-h" }, "Its lines"));
      body.push(h("ul", { class: "site-panel-lines" }, ...lines.map((i) => {
        const l = this.data.lines[i]!;
        const out = l.from === n, other = this.data.nodes[out ? l.to : l.from]!;
        return h("li", {}, h("button", { type: "button", class: "site-panel-line", "data-line": String(i) },
          h("span", { class: `swatch swatch-${l.kind}`, "aria-hidden": "true" }), `${out ? "→" : "←"} ${other.label}`,
          h("span", { class: "site-panel-meta" }, `${l.count} ${KIND_WORD[l.kind][l.count === 1 ? 0 : 1]}`)));
      })));
    } else body.push(h("p", { class: "site-panel-note" }, "No line to or from another tier."));
    if (node.files.length) {
      body.push(h("h4", { class: "site-panel-h" }, node.files.length === 1 ? "Its file" : `Its ${node.files.length} files`));
      body.push(h("ul", { class: "site-panel-files" }, ...node.files.slice(0, FILES_SHOWN).map((f) => h("li", {}, h("code", {}, f)))));
      if (node.files.length > FILES_SHOWN) body.push(h("p", { class: "site-panel-note" }, `and ${node.files.length - FILES_SHOWN} more`));
    }
    this.open(null, node.tier, node.label, body, from);
  }

  private open(mark: Node | null, eyebrow: string, title: string, body: Node[], from: Element): void {
    if (!this.isOpen) this.returnTo = from;
    const close = h("button", { type: "button", class: "site-panel-close", "aria-label": "Close the panel" }, "×");
    close.addEventListener("click", () => this.close());
    this.el.replaceChildren(
      h("div", { class: "site-panel-head" }, h("p", { class: "site-panel-eyebrow" }, ...(mark ? [mark] : []), eyebrow), close),
      h("h3", { class: "site-panel-title", id: "hero-panel-title", tabindex: "-1" }, title),
      ...body,
    );
    this.el.hidden = false;
    this.el.scrollTop = 0;
    this.el.querySelector<HTMLElement>(".site-panel-title")!.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.el.hidden = true;
    this.el.replaceChildren();
    this.hooks.closed();
    const back = this.returnTo as HTMLElement | SVGElement | null;
    this.returnTo = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
}
