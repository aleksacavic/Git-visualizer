// Draws the live feed (docs/architecture.md §6, D-24, D-28; the model is `../feed.ts`): the phase, the progress bar
// (a <progress>: files done of the total while fetching, with the bytes as its value text; no value, so indeterminate,
// for the other phases), the countdown, and one row per top folder. A row is a disclosure button (aria-expanded,
// aria-controls) with the folder's name, its files done of the total and its state, then its files when open, newest
// first. Rows are kept by folder and changed in place, never rebuilt, so a focused button keeps the focus across
// drawings. Paths come from the visitor's own repository and are set only as text (`el` sets no markup).
import type { Countdown, FeedBar, FeedGroup, FeedView, GroupState } from "../feed.ts";
import { el } from "./dom.ts";

export type FeedParts = { phase: HTMLElement; bar: HTMLProgressElement; totals: HTMLElement; countdown: HTMLElement; list: HTMLElement };

type Row = { li: HTMLElement; button: HTMLButtonElement; count: HTMLElement; state: HTMLElement; files: HTMLElement };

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

  draw(v: FeedView): void {
    const p = this.#parts;
    p.phase.textContent = `${v.phase}…`;
    drawBar(p.bar, v.bar);
    p.totals.textContent = v.bar.kind === "files" ? v.bar.text : "";
    drawCountdown(p.countdown, v.countdown);
    const keys = new Set(v.groups.map((g) => g.key));
    for (const [key, row] of this.#rows) if (!keys.has(key)) {
      row.li.remove();
      this.#rows.delete(key);
    }
    v.groups.forEach((g, i) => {
      const row = this.#row(g);
      update(row, g);
      // Moved only when out of place, so a focused row stays where it is.
      if (p.list.children[i] !== row.li) p.list.insertBefore(row.li, p.list.children[i] ?? null);
    });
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
    const row: Row = { li: el("li", { class: "app-feed-group", "data-folder": g.key }, button, files), button, count, state, files };
    this.#rows.set(g.key, row);
    return row;
  }
}

function update(row: Row, g: FeedGroup): void {
  row.li.dataset["state"] = g.state;
  row.count.textContent = `${g.done.toLocaleString("en-US")} of ${g.total.toLocaleString("en-US")}`;
  row.state.textContent = g.state;
  row.state.className = BADGE[g.state];
  row.button.setAttribute("aria-expanded", String(g.open));
  row.files.hidden = !g.open;
  if (!g.open) return void (row.files.firstChild && row.files.replaceChildren());
  // Newest first, so what is happening now is in view; the older ones it doesn't show are "N more", at the end.
  row.files.replaceChildren(...[...g.lines].reverse().map((l) => el("li", { class: "app-feed-line", "data-state": l.state },
    el("span", { class: "app-feed-state" }, l.state), el("span", { class: "app-feed-path" }, l.path))),
  ...(g.more ? [el("li", { class: "app-feed-more" }, `and ${g.more.toLocaleString("en-US")} more`)] : []));
}

function drawBar(bar: HTMLProgressElement, b: FeedBar): void {
  if (b.kind === "files") {
    bar.max = Math.max(1, b.total);
    bar.value = b.total === 0 ? 1 : b.done;
  } else bar.removeAttribute("value"); // indeterminate: a phase, not a count
  bar.setAttribute("aria-valuetext", b.text);
}

function drawCountdown(e: HTMLElement, c: Countdown): void {
  const which = c.sides > 1 ? ` for commit ${c.side + 1} of ${c.sides}` : "";
  e.textContent = `Time left${which}: ${c.left} of ${c.limit}${c.near ? " · under a minute" : ""}`;
  e.toggleAttribute("data-near", c.near);
}
