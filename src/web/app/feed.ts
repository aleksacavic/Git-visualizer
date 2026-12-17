// The live feed of a scan (docs/architecture.md §6, D-24): the phase, the files done of the total and the megabytes,
// the time against the limit, and the last few files fetched, each marked fetching, done or skipped. Kept light: at
// most FEED_LINES lines, and drawn at most once per FEED_EVERY_MS however fast the worker reports, so a 2,800-file
// scan doesn't slow the page. Paths come from the visitor's own repository and are shown only as text (`el` sets no
// markup). This model is platform-free; `ui/feed.ts` draws it on the page.
import type { FileEvent, Progress } from "./github.ts";
import { durationText, sizeText } from "./folders.ts";

export const FEED_LINES = 50;
export const FEED_EVERY_MS = 250;

export type FeedLine = { side: number; path: string; state: FileEvent["state"] };

export type FeedView = {
  /** "Commit 1 of 2. Fetching files" and the like. */
  phase: string;
  /** "812 of 2,804 files · 12.4 of 38.0 MB", or "" before the files. */
  counts: string;
  /** "1 minute 2 seconds of 10 minutes". */
  time: string;
  lines: readonly FeedLine[];
};

const PHASE: Record<Progress["phase"], string> = { repository: "Reading the repository", tree: "Reading the list of files", history: "Checking the history", files: "Fetching files", analysis: "Analysing" };
const count = (n: number) => n.toLocaleString("en-US");

export type FeedOptions = {
  /** Runs `fn` once after `ms` (setTimeout on the page; a fake in tests). */
  schedule: (fn: () => void, ms: number) => void;
  now: () => number;
  draw: (view: FeedView) => void;
  /** The job's time limit, for "of 10 minutes". */
  limitMs: number;
};

export class Feed {
  #lines: FeedLine[] = [];
  #phase = "Starting";
  #counts = "";
  #pending = false;
  #started: number;
  readonly #o: FeedOptions;

  constructor(o: FeedOptions) {
    this.#o = o;
    this.#started = o.now();
  }

  get lines(): readonly FeedLine[] {
    return this.#lines;
  }

  progress(side: number, sides: number, p: Progress): void {
    const which = sides > 1 ? `Commit ${side + 1} of ${sides}. ` : "";
    this.#phase = `${which}${PHASE[p.phase] ?? "Working"}`;
    if (p.phase === "files") {
      const shared = p.shared ? ` (${count(p.shared)} shared with the first commit)` : "";
      const mb = p.totalBytes !== undefined ? ` · ${sizeText(p.bytes ?? 0)} of ${sizeText(p.totalBytes)}` : "";
      this.#counts = `${count(p.done)} of ${count(p.total)} files${shared}${mb}`;
    } else if (p.phase !== "analysis") this.#counts = "";
    this.request();
  }

  file(side: number, f: FileEvent): void {
    // A file being fetched gets a line; when it is done, that line changes (if it is still among the last ones).
    const open = f.state === "done" ? this.#lines.findLastIndex((l) => l.side === side && l.path === f.path && l.state === "fetching") : -1;
    if (open >= 0) this.#lines[open] = { side, path: f.path, state: "done" };
    else this.#lines.push({ side, path: f.path, state: f.state });
    if (this.#lines.length > FEED_LINES) this.#lines.splice(0, this.#lines.length - FEED_LINES);
    this.request();
  }

  /** Asks for a drawing: at most one per FEED_EVERY_MS. */
  request(): void {
    if (this.#pending) return;
    this.#pending = true;
    this.#o.schedule(() => {
      this.#pending = false;
      this.#o.draw(this.view());
    }, FEED_EVERY_MS);
  }

  view(): FeedView {
    const elapsed = (this.#o.now() - this.#started) / 1000;
    return { phase: this.#phase, counts: this.#counts, time: `${durationText(elapsed)} of ${durationText(this.#o.limitMs / 1000)}`, lines: [...this.#lines] };
  }
}
