// The live feed of a scan (docs/architecture.md §6, D-24, D-28): the phase, a progress bar, the time left, and one row
// per top folder (in the folder screen's order, then the files at the top level), each with its files done of the
// total from the scan's own read plan (`folderTotals`) and a state: waiting, fetching, done, failed or left out. A row
// is closed until the visitor opens it; an open row shows that folder's latest FOLDER_LINES files, nested folders as
// paths, and how many more. Which rows are open is kept here, so it survives every drawing. Drawn at most once per
// FEED_EVERY_MS however fast the worker reports. The countdown counts each commit's own active time against the chosen
// limit, as the worker's clock does (github/client.ts pauses one commit's clock while the other works; Codex BR-9): the
// time goes to the commit whose report came last. Paths come from the visitor's own repository and are shown only as
// text. Platform-free; `ui/feed.ts` draws it on the page.
import type { FileEvent, Progress } from "./github.ts";
import { folderOf, sizeText } from "./folders.ts";

export const FEED_EVERY_MS = 250;
/** The most file lines an open folder shows: its latest. */
export const FOLDER_LINES = 50;
/** Under this much time left, the countdown takes the warning tone and says so. */
export const NEAR_END_MS = 60_000;

export type FeedLine = { side: number; path: string; state: FileEvent["state"] };
export type GroupState = "waiting" | "fetching" | "done" | "failed" | "left out";

export type FeedGroup = {
  /** The top folder ("src/"), or "" for the files at the top level. */
  key: string;
  name: string;
  done: number;
  total: number;
  state: GroupState;
  open: boolean;
  /** Only when open: the latest FOLDER_LINES files, the newest change last, and how many more there are. */
  lines: FeedLine[];
  more: number;
};

export type FeedBar = { kind: "files"; done: number; total: number; text: string } | { kind: "phase"; text: string };

export type Countdown = { left: string; limit: string; near: boolean; side: number; sides: number };

export type FeedView = {
  /** "Commit 1 of 2. Fetching files" and the like. */
  phase: string;
  bar: FeedBar;
  countdown: Countdown;
  groups: FeedGroup[];
};

const PHASE: Record<Progress["phase"], string> = { repository: "Reading the repository", tree: "Reading the list of files", history: "Checking the history", files: "Fetching files", analysis: "Analysing" };
const count = (n: number) => n.toLocaleString("en-US");
export const TOP_LEVEL = "Files at the top level";

/** A time as m:ss, rounded up to the second, as a countdown shows it. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export type FeedOptions = {
  /** Runs `fn` once after `ms` (setTimeout on the page; a fake in tests). */
  schedule: (fn: () => void, ms: number) => void;
  now: () => number;
  draw: (view: FeedView) => void;
  /** Each commit's time limit. */
  limitMs: number;
  /** The top folders in the folder screen's order. */
  folders: readonly string[];
  /** Files to fetch in each top folder ("" for the top level), or null when unknown (a cut listing). */
  totals: ReadonlyMap<string, number> | null;
  /** The folders left out of the scan. */
  leftOut: readonly string[];
};

type Group = { files: Map<string, FeedLine>; done: number; fetching: number };

export class Feed {
  readonly #o: FeedOptions;
  readonly #groups = new Map<string, Group>();
  readonly #open = new Set<string>();
  #phase = "Starting";
  #bar: FeedBar = { kind: "phase", text: "Starting" };
  #filesStarted = false;
  #failed = false;
  #pending = false;
  /** Active time per commit, closed periods only; the commit reporting now, and since when. */
  readonly #spent: number[] = [];
  #side = -1;
  #sides = 1;
  #since = 0;
  #stoppedAt: number | null = null;

  constructor(o: FeedOptions) {
    this.#o = o;
    for (const f of o.folders) this.#group(f);
  }

  progress(side: number, sides: number, p: Progress): void {
    if (this.#failed) return;
    this.#sides = sides;
    this.#activate(side);
    const which = sides > 1 ? `Commit ${side + 1} of ${sides}. ` : "";
    const name = PHASE[p.phase] ?? "Working";
    this.#phase = `${which}${name}`;
    if (p.phase === "files") {
      this.#filesStarted = true;
      const shared = p.shared ? ` (${count(p.shared)} shared with the first commit)` : "";
      const mb = p.totalBytes !== undefined ? ` · ${sizeText(p.bytes ?? 0)} of ${sizeText(p.totalBytes)}` : "";
      this.#bar = { kind: "files", done: p.done, total: p.total, text: `${count(p.done)} of ${count(p.total)} files${shared}${mb}` };
    } else this.#bar = { kind: "phase", text: name };
    this.request();
  }

  file(side: number, f: FileEvent): void {
    if (this.#failed) return;
    this.#activate(side);
    const key = folderOf(f.path);
    const g = this.#group(key);
    // A left-out folder is reported once, by its own name: it is the row, not a file in it.
    if (f.state === "skipped" && f.path === key && key !== "") return this.request();
    const id = `${side}\u0000${f.path}`;
    const was = g.files.get(id);
    if (was?.state === "done") g.done--;
    if (was?.state === "fetching") g.fetching--;
    if (f.state === "done") g.done++;
    if (f.state === "fetching") g.fetching++;
    g.files.delete(id); // the newest change goes last
    g.files.set(id, { side, path: f.path, state: f.state });
    this.request();
  }

  /** Opens or closes a folder's row, and draws at once. */
  toggle(key: string): void {
    if (!this.#open.delete(key)) this.#open.add(key);
    this.#o.draw(this.view());
  }

  /** The scan failed: what was unfinished is marked failed, the countdown stops, and it is drawn at once. */
  fail(): void {
    this.#failed = true;
    this.#stoppedAt ??= this.#o.now();
    this.#o.draw(this.view());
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
    const keys = [...this.#groups.keys()];
    const known = new Set(this.#o.folders);
    const order = [...this.#o.folders, ...keys.filter((k) => k !== "" && !known.has(k)).sort(), ...(this.#groups.has("") || this.#o.totals?.get("") ? [""] : [])];
    const side = Math.max(0, this.#side);
    const left = this.#o.limitMs - this.#used(side);
    return {
      phase: this.#phase,
      bar: this.#bar,
      countdown: { left: clockText(left), limit: clockText(this.#o.limitMs), near: left < NEAR_END_MS, side, sides: this.#sides },
      groups: order.map((k) => this.#row(k)),
    };
  }

  #row(key: string): FeedGroup {
    const g = this.#group(key);
    const total = Math.max(this.#o.totals?.get(key) ?? 0, g.done + g.fetching);
    const leftOut = key !== "" && this.#o.leftOut.includes(key);
    let state: GroupState;
    if (leftOut && g.files.size === 0) state = "left out";
    else if (this.#failed && (g.fetching > 0 || g.done < total)) state = "failed";
    else if (g.fetching > 0 || (g.done > 0 && g.done < total)) state = "fetching";
    else if (g.done >= total && (total > 0 || this.#filesStarted)) state = "done";
    else state = "waiting";
    const open = this.#open.has(key);
    const all = open ? [...g.files.values()] : [];
    const lines = all.slice(-FOLDER_LINES);
    return { key, name: key === "" ? TOP_LEVEL : key, done: g.done, total, state, open, lines, more: all.length - lines.length };
  }

  #group(key: string): Group {
    let g = this.#groups.get(key);
    if (!g) this.#groups.set(key, (g = { files: new Map(), done: 0, fetching: 0 }));
    return g;
  }

  #activate(side: number): void {
    if (side === this.#side) return;
    const t = this.#o.now();
    if (this.#side >= 0) this.#spent[this.#side] = (this.#spent[this.#side] ?? 0) + t - this.#since;
    this.#side = side;
    this.#since = t;
  }

  #used(side: number): number {
    const t = this.#stoppedAt ?? this.#o.now();
    return (this.#spent[side] ?? 0) + (side === this.#side ? t - this.#since : 0);
  }
}
