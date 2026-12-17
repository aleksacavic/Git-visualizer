// The Scanning section (docs/architecture.md §6, D-24, D-28): one live feed per scan, drawn by `FeedDrawing`, asked to
// draw once a second as well so the countdown moves while nothing else does. A scan that fails (not one stopped) leaves
// the feed on screen, frozen, with what was unfinished marked failed, under the Pick screen's message.
import { Feed, type FeedOptions } from "../feed.ts";
import { $, show } from "./dom.ts";
import { FeedDrawing } from "./feed.ts";
import type { OnFile, OnProgress } from "./scan-runner.ts";

const SECOND = 1000;

export class ScanScreen {
  #feed: Feed | null = null;
  #tick: ReturnType<typeof setInterval> | undefined;
  readonly #drawing = new FeedDrawing(
    { phase: $("progress"), bar: $<HTMLProgressElement>("scan-bar"), totals: $("progress-totals"), countdown: $("countdown"), list: $("feed") },
    (key) => this.#feed?.toggle(key),
  );

  /** Shows the section with a new feed; returns what the scan reports to. */
  start(o: Omit<FeedOptions, "schedule" | "now" | "draw">): { progress: OnProgress; file: OnFile } {
    this.end();
    this.#drawing.clear();
    const feed = new Feed({ ...o, schedule: (fn, ms) => void setTimeout(fn, ms), now: () => performance.now(), draw: (v) => this.#feed === feed && this.#drawing.draw(v) });
    this.#feed = feed;
    this.#drawing.draw(feed.view());
    show($("stop"), true);
    show($("scanning"), true);
    this.#tick = setInterval(() => feed.request(), SECOND);
    return { progress: (side, sides, p) => feed.progress(side, sides, p), file: (side, f) => feed.file(side, f) };
  }

  /** The scan failed: the feed stays, frozen, with Stop gone. */
  fail(): void {
    this.end();
    this.#feed?.fail();
    show($("stop"), false);
  }

  /** Stops the once-a-second drawing. */
  end(): void {
    clearInterval(this.#tick);
  }

  hide(): void {
    this.end();
    this.#feed = null;
    show($("scanning"), false);
  }
}
