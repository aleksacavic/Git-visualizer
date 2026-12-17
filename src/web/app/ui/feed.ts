// Draws the live feed (docs/architecture.md §6, D-24; the model is `../feed.ts`): the phase, the counts and time,
// and the last files, newest last. Paths come from the visitor's own repository and are set only as text (`el` sets
// no markup).
import type { FeedLine, FeedView } from "../feed.ts";
import { el } from "./dom.ts";

const MARK: Record<FeedLine["state"], string> = { fetching: "fetching", done: "done", skipped: "skipped" };

/** Draws the feed: the phase line, the counts and time, and the lines, newest last; text only. */
export function drawFeed(view: FeedView, parts: { phase: HTMLElement; totals: HTMLElement; list: HTMLElement }): void {
  parts.phase.textContent = `${view.phase}…`;
  parts.totals.textContent = [view.counts, view.time].filter(Boolean).join(" · ");
  parts.list.replaceChildren(...view.lines.map((l) => el("li", { class: "app-feed-line", "data-state": l.state },
    el("span", { class: "app-feed-state" }, MARK[l.state]), el("span", { class: "app-feed-path" }, l.path))));
}
