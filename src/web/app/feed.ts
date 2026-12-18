// The live feed of a scan (docs/architecture.md §6, D-24, D-28): the phase, a progress bar, the time left, and one row
// per top folder (in the folder screen's order, then the files at the top level), each with its files done of the
// total from the scan's own read plan (`folderTotals`) and a state: waiting, fetching, done, failed or left out. A row
// is closed until the visitor opens it; an open row shows that folder's latest FOLDER_LINES files, nested folders as
// paths, and how many more (only those lines are kept, not the folder's whole history). Which rows are open is kept
// here, so it survives every drawing. Drawn at most once per FEED_EVERY_MS however fast the worker reports, and each
// drawing carries only the rows that changed since the last, so the countdown's own drawing changes no row (Codex
// review 6 round 2, BR-16). A total is the worker's own, from the trees it read (`plan`), or the folder screen's until
// then; unknown (a cut listing), a folder is never shown done (BR-14). A failed scan says so, and a file still out is
// "interrupted" (BR-15). The countdown counts each commit's own active time against the chosen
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

export type FeedLine = { side: number; path: string; state: FileEvent["state"] | "interrupted" };
export type GroupState = "waiting" | "fetching" | "done" | "failed" | "left out";

export type FeedGroup = {
  /** The top folder ("src/"), or "" for the files at the top level. */
  key: string;
  name: string;
  done: number;
  /** The files to fetch in it; null while unknown (a cut listing, before the worker's own totals). */
  total: number | null;
  state: GroupState;
  open: boolean;
  /** Only when open: the latest FOLDER_LINES files, the newest change last, and how many more there are. */
  lines: FeedLine[];
  more: number;
};

export type FeedBar = { kind: "files"; done: number; total: number; text: string } | { kind: "phase"; text: string };

export type Countdown = { left: string; limit: string; near: boolean; side: number; sides: number };

export type FeedView = {
  /** "Commit 1 of 2. Fetching files" and the like; "Failed while fetching files" once the scan failed. */
  phase: string;
  failed: boolean;
  bar: FeedBar;
  countdown: Countdown;
  /** Every row's key, in order; in a drawing, null when the order hasn't changed since the last. */
  order: string[] | null;
  /** In `view()`, every row; in a drawing, only the rows changed since the last. */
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

/** A folder's files: each one's state (for the counts), and its latest FOLDER_LINES changes, oldest first. */
type Group = { files: Map<string, FileEvent["state"]>; recent: Map<string, FeedLine>; done: number; fetching: number };

export class Feed {
  readonly #o: FeedOptions;
  readonly #groups = new Map<string, Group>();
  readonly #open = new Set<string>();
  #totals: ReadonlyMap<string, number> | null;
  #which = "";
  #name = "Starting";
  #bar: FeedBar = { kind: "phase", text: "Starting" };
  #filesStarted = false;
  #failed = false;
  #pending = false;
  /** What changed since the last drawing: these rows, every row, the rows' order. */
  readonly #dirty = new Set<string>();
  #all = false;
  #reordered = false;
  /** Active time per commit, closed periods only; the commit reporting now, and since when. */
  readonly #spent: number[] = [];
  #side = -1;
  #sides = 1;
  #since = 0;
  #stoppedAt: number | null = null;

  constructor(o: FeedOptions) {
    this.#o = o;
    this.#totals = o.totals;
    for (const f of o.folders) this.#group(f);
    this.#reordered = false; // the first drawing is the whole `view()`
  }

  progress(side: number, sides: number, p: Progress): void {
    if (this.#failed) return;
    this.#sides = sides;
    this.#activate(side);
    this.#which = sides > 1 ? `Commit ${side + 1} of ${sides}. ` : "";
    this.#name = PHASE[p.phase] ?? "Working";
    if (p.phase === "files") {
      if (!this.#filesStarted) this.#all = true; // a folder with nothing to fetch is done from now on
      this.#filesStarted = true;
      const shared = p.shared ? ` (${count(p.shared)} shared with the first commit)` : "";
      const mb = p.totalBytes !== undefined ? ` · ${sizeText(p.bytes ?? 0)} of ${sizeText(p.totalBytes)}` : "";
      this.#bar = { kind: "files", done: p.done, total: p.total, text: `${count(p.done)} of ${count(p.total)} files${shared}${mb}` };
    } else this.#bar = { kind: "phase", text: this.#name };
    this.request();
  }

  /** The worker's own totals, from the trees it read and checked (BR-14): they replace the folder screen's. */
  plan(totals: ReadonlyMap<string, number>): void {
    if (this.#failed) return;
    this.#totals = totals;
    this.#all = this.#reordered = true;
    this.request();
  }

  file(side: number, f: FileEvent): void {
    if (this.#failed) return;
    this.#activate(side);
    const key = folderOf(f.path);
    const g = this.#group(key);
    this.#dirty.add(key);
    // A left-out folder is reported once, by its own name: it is the row, not a file in it.
    if (f.state === "skipped" && f.path === key && key !== "") return this.request();
    const id = `${side}\u0000${f.path}`;
    const was = g.files.get(id);
    if (was === "done") g.done--;
    if (was === "fetching") g.fetching--;
    if (f.state === "done") g.done++;
    if (f.state === "fetching") g.fetching++;
    g.files.set(id, f.state);
    g.recent.delete(id); // the newest change goes last
    g.recent.set(id, { side, path: f.path, state: f.state });
    if (g.recent.size > FOLDER_LINES) g.recent.delete(g.recent.keys().next().value!);
    this.request();
  }

  /** Opens or closes a folder's row, and draws at once. */
  toggle(key: string): void {
    if (!this.#open.delete(key)) this.#open.add(key);
    this.#dirty.add(key);
    this.#o.draw(this.#take());
  }

  /** The scan failed: it says so, what was unfinished is marked failed, the countdown stops, and it is drawn at once. */
  fail(): void {
    this.#failed = true;
    this.#stoppedAt ??= this.#o.now();
    if (this.#bar.kind === "phase") this.#bar = { kind: "phase", text: this.#phase() };
    this.#all = true;
    this.#o.draw(this.#take());
  }

  /** Asks for a drawing: at most one per FEED_EVERY_MS. */
  request(): void {
    if (this.#pending) return;
    this.#pending = true;
    this.#o.schedule(() => {
      this.#pending = false;
      this.#o.draw(this.#take());
    }, FEED_EVERY_MS);
  }

  /** The whole view: every row. */
  view(): FeedView {
    const order = this.#order();
    return { ...this.#head(), order, groups: order.map((k) => this.#row(k)) };
  }

  /** A drawing: what changed since the last one, which is then forgotten. */
  #take(): FeedView {
    const order = this.#all || this.#reordered ? this.#order() : null; // the rows' order only when it may have changed
    const keys = this.#all ? order! : [...this.#dirty];
    const v = { ...this.#head(), order, groups: keys.map((k) => this.#row(k)) };
    this.#dirty.clear();
    this.#all = this.#reordered = false;
    return v;
  }

  #head(): Omit<FeedView, "order" | "groups"> {
    const side = Math.max(0, this.#side);
    const left = this.#o.limitMs - this.#used(side);
    const countdown = { left: clockText(left), limit: clockText(this.#o.limitMs), near: left < NEAR_END_MS, side, sides: this.#sides };
    return { phase: this.#phase(), failed: this.#failed, bar: this.#bar, countdown };
  }

  #phase(): string {
    return this.#failed ? `${this.#which}Failed while ${this.#name[0]!.toLowerCase()}${this.#name.slice(1)}` : `${this.#which}${this.#name}`;
  }

  #order(): string[] {
    const known = new Set(this.#o.folders);
    const others = [...this.#groups.keys()].filter((k) => k !== "" && !known.has(k)).sort();
    return [...this.#o.folders, ...others, ...(this.#groups.has("") || this.#totals?.get("") ? [""] : [])];
  }

  #row(key: string): FeedGroup {
    const g = this.#group(key);
    const planned = this.#totals ? (this.#totals.get(key) ?? 0) : null;
    const total = planned === null ? null : Math.max(planned, g.done + g.fetching);
    const leftOut = key !== "" && this.#o.leftOut.includes(key);
    let state: GroupState;
    if (leftOut && g.files.size === 0) state = "left out";
    else if (this.#failed && (g.fetching > 0 || total === null || g.done < total)) state = "failed";
    else if (g.fetching > 0 || (g.done > 0 && (total === null || g.done < total))) state = "fetching";
    else if (total !== null && g.done >= total && (total > 0 || this.#filesStarted)) state = "done";
    else state = "waiting";
    const open = this.#open.has(key);
    const interrupted = (l: FeedLine): FeedLine => (this.#failed && l.state === "fetching" ? { ...l, state: "interrupted" } : l);
    const lines = open ? [...g.recent.values()].map(interrupted) : [];
    return { key, name: key === "" ? TOP_LEVEL : key, done: g.done, total, state, open, lines, more: open ? g.files.size - lines.length : 0 };
  }

  #group(key: string): Group {
    let g = this.#groups.get(key);
    if (!g) {
      this.#groups.set(key, (g = { files: new Map(), recent: new Map(), done: 0, fetching: 0 }));
      this.#reordered = true;
    }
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
