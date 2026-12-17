// Draws the live feed (docs/architecture.md §6, D-24, D-28; the model is `../feed.ts`): the phase, the progress bar
// (a <progress>: files done of the total while fetching, with the bytes as its value text; no value, so indeterminate,
// for the other phases, and empty once the scan failed), the countdown, and one row per top folder. A row is a
// disclosure button (aria-expanded, aria-controls) with the folder's name, its files done of the total and its state,
// then its files when open, newest first. Rows are kept by folder and changed in place, never rebuilt, so a focused
// button keeps the focus across drawings. A drawing carries only the rows that changed, and a row writes only what
// differs from what it shows, so the countdown's own drawing changes no row (Codex review 6 round 2, BR-16). Paths come
// from the visitor's own repository and are set only as text (`el` sets no markup).
import type { Countdown, FeedBar, FeedGroup, FeedView, GroupState } from "../feed.ts";
import { el } from "./dom.ts";

export type FeedParts = { phase: HTMLElement; bar: HTMLProgressElement; totals: HTMLElement; countdown: HTMLElement; list: HTMLElement };

/** A row's elements, and what it shows now (its count, state, whether open, and its lines), so a drawing writes only what differs. */
type Row = { li: HTMLElement; button: HTMLButtonElement; count: HTMLElement; state: HTMLElement; files: HTMLElement; shown: { count: string; state: string; open: boolean; lines: string } };

/** The state word's look: the report's badges for what is under way, done or failed; quiet text otherwise. */
const BADGE: Record<GroupState, string> = { waiting: "app-feed-state", fetching: "badge badge-info", done: "badge badge-ok", failed: "badge badge-fail", "left out": "app-feed-state" };

export class FeedDrawing {
  readonly #parts: FeedParts;
  readonly #toggle: (key: string) => void;
  readonly #rows = new Map<string, Row>();
  #ids = 0;

  constructor(parts: FeedParts, toggle: (key: string) => void) {
    this.#parts = parts;
    this.#toggle = toggle;
  }

  /** Empties the list, for a new scan. */
  clear(): void {
    this.#rows.clear();
    this.#parts.list.replaceChildren();
  }

  /** Draws a view: the whole one, or a drawing's changes (the rows given, and the order when it is given). */
  draw(v: FeedView): void {
    const p = this.#parts;
    text(p.phase, v.failed ? `${v.phase}.` : `${v.phase}…`);
    drawBar(p.bar, v.bar, v.failed);
    text(p.totals, v.bar.kind === "files" ? v.bar.text : "");
    drawCountdown(p.countdown, v.countdown);
    for (const g of v.groups) update(this.#row(g), g);
    if (v.order) this.#place(v.order);
  }

  /** Puts the rows in this order, dropping any not in it; a row is moved only when out of place, so its focus stays. */
  #place(order: readonly string[]): void {
    const list = this.#parts.list;
    const keys = new Set(order);
    for (const [key, row] of this.#rows) if (!keys.has(key)) {
      row.li.remove();
      this.#rows.delete(key);
    }
    let i = 0;
    for (const key of order) {
      const row = this.#rows.get(key);
      if (!row) continue;
      if (list.children[i] !== row.li) list.insertBefore(row.li, list.children[i] ?? null);
      i++;
    }
  }

  #row(g: FeedGroup): Row {
    const had = this.#rows.get(g.key);
    if (had) return had;
    const id = `feed-folder-${++this.#ids}`;
    const count = el("span", { class: "app-feed-count" });
    const state = el("span", { class: "app-feed-state" });
    const button = el("button", { type: "button", class: "app-feed-toggle", "aria-expanded": "false", "aria-controls": id },
      el("span", { class: "app-feed-caret", "aria-hidden": "true" }), el("span", { class: "app-feed-name" }, g.name), count, state) as HTMLButtonElement;
    button.addEventListener("click", () => this.#toggle(g.key));
    const files = el("ol", { class: "app-feed-files", id });
    files.hidden = true;
    const row: Row = { li: el("li", { class: "app-feed-group", "data-folder": g.key }, button, files), button, count, state, files, shown: { count: "", state: "", open: false, lines: "" } };
    this.#rows.set(g.key, row);
    if (!this.#parts.list.contains(row.li)) this.#parts.list.append(row.li); // in place once the order comes
    return row;
  }
}

/** Sets an element's text only when it differs, so an unchanged one isn't touched. */
function text(e: HTMLElement, t: string): void {
  if (e.textContent !== t) e.textContent = t;
}

function update(row: Row, g: FeedGroup): void {
  const was = row.shown;
  const count = g.total === null ? `${g.done.toLocaleString("en-US")} so far` : `${g.done.toLocaleString("en-US")} of ${g.total.toLocaleString("en-US")}`;
  if (count !== was.count) row.count.textContent = was.count = count;
  if (g.state !== was.state) {
    row.li.dataset["state"] = row.state.textContent = was.state = g.state;
    row.state.className = BADGE[g.state];
  }
  if (g.open !== was.open) {
    row.button.setAttribute("aria-expanded", String(g.open));
    row.files.hidden = !g.open;
    was.open = g.open;
  }
  const lines = g.open ? `${g.more}\n${g.lines.map((l) => `${l.state}\u0000${l.path}`).join("\n")}` : "";
  if (lines === was.lines) return;
  was.lines = lines;
  // Newest first, so what is happening now is in view; the older ones it doesn't show are "N more", at the end.
  row.files.replaceChildren(...[...g.lines].reverse().map((l) => el("li", { class: "app-feed-line", "data-state": l.state },
    el("span", { class: "app-feed-state" }, l.state), el("span", { class: "app-feed-path" }, l.path))),
  ...(g.more ? [el("li", { class: "app-feed-more" }, `and ${g.more.toLocaleString("en-US")} more`)] : []));
}

function drawBar(bar: HTMLProgressElement, b: FeedBar, failed: boolean): void {
  if (b.kind === "files") {
    bar.max = Math.max(1, b.total);
    bar.value = b.total === 0 ? 1 : b.done;
  } else if (failed) {
    bar.max = 1;
    bar.value = 0; // nothing under way: not the moving indeterminate bar
  } else bar.removeAttribute("value"); // indeterminate: a phase, not a count
  if (bar.getAttribute("aria-valuetext") !== b.text) bar.setAttribute("aria-valuetext", b.text);
}

function drawCountdown(e: HTMLElement, c: Countdown): void {
  const which = c.sides > 1 ? ` for commit ${c.side + 1} of ${c.sides}` : "";
  text(e, `Time left${which}: ${c.left} of ${c.limit}${c.near ? " · under a minute" : ""}`);
  e.toggleAttribute("data-near", c.near);
}
