// The Scanning section (docs/architecture.md §6, D-24, D-28): one live feed per scan, drawn by `FeedDrawing`, asked to
// draw once a second as well so the countdown moves while nothing else does. A scan that fails (not one stopped) leaves
// the feed on screen, frozen, with what was unfinished marked failed, under the Pick screen's message. Each scan gets
// its own handle (`Live`): what it reports, and its ending, reach the screen only while its feed is the one shown, so
// a scan that has been replaced can't change its successor's screen (Codex review 6 round 2, BR-13).
import { Feed, type FeedOptions } from "../feed.ts";
import { $, show } from "./dom.ts";
import { FeedDrawing } from "./feed.ts";
import type { OnFile, OnPlan, OnProgress } from "./scan-runner.ts";

const SECOND = 1000;

/** One scan's side of the section: what it reports to, and how it ends. */
export type Live = {
  progress: OnProgress;
  file: OnFile;
  plan: OnPlan;
  /** The scan failed: the feed stays, frozen, with Stop gone. */
  fail: () => void;
  /** The section goes (a scan done or stopped). */
  hide: () => void;
  /** The once-a-second drawing stops. */
  end: () => void;
  /** Whether this scan's feed is still the one on screen. */
  current: () => boolean;
};

export class ScanScreen {
  #feed: Feed | null = null;
  #tick: ReturnType<typeof setInterval> | undefined;
  readonly #drawing = new FeedDrawing(
    { phase: $("progress"), bar: $<HTMLProgressElement>("scan-bar"), totals: $("progress-totals"), countdown: $("countdown"), list: $("feed") },
    (key) => this.#feed?.toggle(key),
  );

  /** Shows the section with a new feed; returns that scan's handle. */
  start(o: Omit<FeedOptions, "schedule" | "now" | "draw">): Live {
    this.#end();
    this.#drawing.clear();
    const feed = new Feed({ ...o, schedule: (fn, ms) => void setTimeout(fn, ms), now: () => performance.now(), draw: (v) => this.#feed === feed && this.#drawing.draw(v) });
    this.#feed = feed;
    this.#drawing.draw(feed.view());
    show($("stop"), true);
    show($("scanning"), true);
    this.#tick = setInterval(() => feed.request(), SECOND);
    const mine = () => this.#feed === feed;
    return {
      progress: (side, sides, p) => feed.progress(side, sides, p),
      file: (side, f) => feed.file(side, f),
      plan: (totals) => feed.plan(totals),
      fail: () => {
        if (!mine()) return;
        this.#end();
        feed.fail();
        show($("stop"), false);
      },
      hide: () => mine() && this.hide(),
      end: () => mine() && this.#end(),
      current: mine,
    };
  }

  /** The section goes, whichever scan it showed. */
  hide(): void {
    this.#end();
    this.#feed = null;
    show($("scanning"), false);
  }

  #end(): void {
    clearInterval(this.#tick);
  }
}
