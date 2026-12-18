// The scan's live feed, in Node (docs/architecture.md §6 "As built for D-28", D-24, D-28): one row per top folder in
// the folder screen's order, plus one for the files at the top level, each with its files done of the total (the
// scan's own read plan) and a state; a folder's files only when it is open, the latest FOLDER_LINES of them and "N
// more"; the open folders kept across drawings; the progress bar's values; the countdown against the chosen limit,
// counting only the commit being scanned (Codex BR-9), with a fake clock; and the pace of the drawings.
import { describe, expect, it } from "vitest";
import { Feed, FEED_EVERY_MS, FOLDER_LINES, NEAR_END_MS, type FeedView } from "../src/web/app/feed.ts";

const MIN = 60_000;

/** How many entries of any Map or Set `fn` goes through (each one an iterator step, or a forEach call). */
function iterated(fn: () => unknown): number {
  let n = 0;
  const protos = [Map.prototype, Set.prototype] as any[];
  const saved = protos.map((p) => ({ p, values: p.values, keys: p.keys, entries: p.entries, iter: p[Symbol.iterator], forEach: p.forEach }));
  const count = (orig: any) => function (this: unknown, ...args: unknown[]) {
    const it = orig.apply(this, args);
    return { next: () => { const r = it.next(); if (!r.done) n++; return r; }, [Symbol.iterator]() { return this; } };
  };
  for (const s of saved) {
    for (const k of ["values", "keys", "entries"]) s.p[k] = count(s[k as "values"]);
    s.p[Symbol.iterator] = count(s.iter);
    s.p.forEach = function (this: any, cb: any, that: unknown) { return s.forEach.call(this, (...a: unknown[]) => (n++, cb.apply(that, a))); };
  }
  try {
    fn();
  } finally {
    for (const s of saved) Object.assign(s.p, { values: s.values, keys: s.keys, entries: s.entries, forEach: s.forEach, [Symbol.iterator]: s.iter });
  }
  return n;
}

function make(o: { folders?: string[]; totals?: Map<string, number> | null; leftOut?: string[]; limitMs?: number } = {}) {
  const due: { fn: () => void; at: number }[] = [];
  let t = 0;
  const drawn: FeedView[] = [];
  const feed = new Feed({ schedule: (fn, ms) => due.push({ fn, at: t + ms }), now: () => t, draw: (v) => drawn.push(v), limitMs: o.limitMs ?? 10 * MIN,
    folders: o.folders ?? [], totals: o.totals ?? null, leftOut: o.leftOut ?? [] });
  const advance = (ms: number) => {
    t += ms;
    for (const d of due.splice(0)) (d.at <= t ? d.fn() : due.push(d));
  };
  const at = (ms: number) => (t = ms);
  return { feed, drawn, advance, at };
}

const row = (v: FeedView, key: string) => v.groups.find((g) => g.key === key)!;

describe("the live feed, grouped by folder (D-28)", () => {
  it("has one row per top folder in the folder screen's order, then the top level's files, each with done of total and a state", () => {
    const totals = new Map([["docs/", 0], ["src/", 3], ["supabase/", 1], ["", 2]]);
    const { feed } = make({ folders: ["docs/", "src/", "supabase/"], totals, leftOut: ["docs/"] });
    feed.progress(0, 1, { phase: "files", done: 0, total: 6 });
    feed.file(0, { path: "docs/", state: "skipped" });
    feed.file(0, { path: "src/a.ts", state: "fetching" });
    feed.file(0, { path: "src/lib/b.ts", state: "fetching" });
    feed.file(0, { path: "src/a.ts", state: "done" });
    feed.file(0, { path: "package.json", state: "fetching" });
    feed.file(0, { path: "package.json", state: "done" });
    feed.file(0, { path: "README.md", state: "fetching" });
    feed.file(0, { path: "README.md", state: "done" });
    const v = feed.view();
    expect(v.groups.map((g) => [g.key, g.name, g.done, g.total, g.state])).toEqual([
      ["docs/", "docs/", 0, 0, "left out"],
      ["src/", "src/", 1, 3, "fetching"],
      ["supabase/", "supabase/", 0, 1, "waiting"],
      ["", "Files at the top level", 2, 2, "done"],
    ]);
    // Collapsed by default: no file lines until a row is opened.
    expect(v.groups.every((g) => !g.open && g.lines.length === 0 && g.more === 0)).toBe(true);
  });

  it("opens a folder to show its files with their state (nested folders as paths), and keeps it open across drawings", () => {
    const { feed, drawn, advance } = make({ folders: ["src/", "web/"], totals: new Map([["src/", 3], ["web/", 1]]) });
    feed.file(0, { path: "src/a.ts", state: "fetching" });
    feed.file(0, { path: "src/lib/b.ts", state: "fetching" });
    feed.file(0, { path: "src/a.ts", state: "done" });
    feed.file(0, { path: "src/big.bin", state: "skipped" });
    feed.toggle("src/");
    expect(drawn).toHaveLength(1); // drawn at once, with the row opened
    advance(FEED_EVERY_MS);
    feed.file(0, { path: "web/x.ts", state: "fetching" });
    advance(FEED_EVERY_MS);
    expect(drawn.length).toBeGreaterThan(1);
    expect(row(drawn[0]!, "src/").lines.map((l) => `${l.state} ${l.path}`)).toEqual(["fetching src/lib/b.ts", "done src/a.ts", "skipped src/big.bin"]);
    // Every later drawing, and the whole view, still has it open: only web/ changed, so only web/ is drawn again.
    for (const v of drawn.slice(1)) expect(v.groups.map((g) => g.key)).not.toContain("src/");
    const v = feed.view();
    expect(row(v, "src/").open).toBe(true);
    expect(row(v, "src/").lines.map((l) => `${l.state} ${l.path}`)).toEqual(["fetching src/lib/b.ts", "done src/a.ts", "skipped src/big.bin"]);
    expect(row(v, "web/").open).toBe(false);
    expect(row(v, "web/").lines).toEqual([]);
    feed.toggle("src/");
    expect(row(feed.view(), "src/").open).toBe(false);
  });

  it("keeps at most FOLDER_LINES lines for an open folder, the latest, and says how many more", () => {
    const { feed } = make({ folders: ["src/"], totals: new Map([["src/", 500]]) });
    for (let i = 0; i < 500; i++) feed.file(0, { path: `src/f${i}.ts`, state: "fetching" });
    for (let i = 0; i < 300; i++) feed.file(0, { path: `src/f${i}.ts`, state: "done" });
    feed.toggle("src/");
    const g = row(feed.view(), "src/");
    expect(FOLDER_LINES).toBe(50);
    expect(g.lines).toHaveLength(FOLDER_LINES);
    expect(g.more).toBe(450);
    expect(g.lines.at(-1)!.path).toBe("src/f299.ts"); // the newest change last
    expect([g.done, g.total, g.state]).toEqual([300, 500, "fetching"]);
  });

  it("without a plan (a cut listing), lists the folders it sees and counts what it has seen, the total unknown", () => {
    const { feed } = make({ folders: ["b/", "a/"], totals: null });
    feed.progress(0, 1, { phase: "files", done: 0, total: 3 });
    feed.file(0, { path: "c/x.ts", state: "fetching" });
    feed.file(0, { path: "a/x.ts", state: "fetching" });
    feed.file(0, { path: "a/x.ts", state: "done" });
    expect(feed.view().groups.map((g) => [g.key, g.done, g.total, g.state])).toEqual([["b/", 0, null, "waiting"], ["a/", 1, null, "fetching"], ["c/", 0, null, "fetching"]]);
  });

  it("never shows a folder it hasn't finished as done when the totals are unknown, in the worker's real order of events (Codex review 6 round 2, BR-14)", () => {
    const { feed } = make({ folders: ["docs/", "src/"], totals: null });
    feed.progress(0, 1, { phase: "tree", done: 0, total: 1 });
    feed.progress(0, 1, { phase: "files", done: 0, total: 4 });
    feed.file(0, { path: "docs/a.md", state: "fetching" });
    feed.file(0, { path: "docs/a.md", state: "done" });
    feed.file(0, { path: "docs/b.md", state: "fetching" });
    let v = feed.view();
    expect(row(v, "src/")).toMatchObject({ done: 0, total: null, state: "waiting" });
    // Its first requests done and nothing else started: still not done, as its total isn't known.
    feed.file(0, { path: "docs/b.md", state: "done" });
    expect(row(feed.view(), "docs/")).toMatchObject({ done: 2, total: null, state: "fetching" });
    // A failure before src/ gets its first file: src/ is unfinished, never done.
    feed.fail();
    v = feed.view();
    expect(row(v, "src/").state).toBe("failed");
    expect(row(v, "docs/").state).toBe("failed");
  });

  it("takes the worker's own totals, verified from the tree it read, and then shows done only at the total (BR-14)", () => {
    const { feed } = make({ folders: ["docs/", "src/"], totals: null });
    feed.plan(new Map([["docs/", 1], ["src/", 2], ["", 1]]));
    feed.progress(0, 1, { phase: "files", done: 0, total: 4 });
    feed.file(0, { path: "docs/a.md", state: "fetching" });
    feed.file(0, { path: "docs/a.md", state: "done" });
    feed.file(0, { path: "src/a.ts", state: "fetching" });
    feed.file(0, { path: "src/a.ts", state: "done" });
    expect(feed.view().groups.map((g) => [g.key, g.done, g.total, g.state])).toEqual([["docs/", 1, 1, "done"], ["src/", 1, 2, "fetching"], ["", 0, 1, "waiting"]]);
    feed.fail();
    expect(feed.view().groups.map((g) => g.state)).toEqual(["done", "failed", "failed"]);
  });

  it("marks what was unfinished as failed when the scan fails, and draws at once", () => {
    const { feed, drawn } = make({ folders: ["src/", "web/"], totals: new Map([["src/", 2], ["web/", 1]]) });
    feed.progress(0, 1, { phase: "files", done: 1, total: 3 });
    feed.file(0, { path: "web/a.ts", state: "fetching" });
    feed.file(0, { path: "web/a.ts", state: "done" });
    feed.file(0, { path: "src/a.ts", state: "fetching" });
    feed.fail();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.groups.map((g) => g.state)).toEqual(["failed", "done"]);
  });

  it("says the scan failed, and marks a file still out as interrupted, not fetching, keeping done and skipped (Codex review 6 round 2, BR-15)", () => {
    const { feed, drawn } = make({ folders: ["src/"], totals: new Map([["src/", 4]]) });
    feed.progress(0, 1, { phase: "files", done: 1, total: 4 });
    feed.file(0, { path: "src/a.ts", state: "fetching" });
    feed.file(0, { path: "src/a.ts", state: "done" });
    feed.file(0, { path: "src/big.bin", state: "skipped" });
    feed.file(0, { path: "src/b.ts", state: "fetching" });
    feed.file(0, { path: "src/c.ts", state: "fetching" });
    feed.toggle("src/");
    feed.fail();
    const v = drawn.at(-1)!;
    expect(v.failed).toBe(true);
    expect(v.phase).toBe("Failed while fetching files");
    expect(row(v, "src/").lines.map((l) => `${l.state} ${l.path}`)).toEqual(["done src/a.ts", "skipped src/big.bin", "interrupted src/b.ts", "interrupted src/c.ts"]);
    expect(feed.view().groups[0]!.lines.some((l) => l.state === "fetching")).toBe(false);
    // In a comparison it names the commit.
    const two = make({ folders: ["src/"], totals: new Map([["src/", 1]]) });
    two.feed.progress(1, 2, { phase: "analysis", done: 0, total: 1 });
    two.feed.fail();
    expect(two.feed.view().phase).toBe("Commit 2 of 2. Failed while analysing");
  });

  it("sets text only: a hostile name is a path like any other", () => {
    const { feed } = make({ folders: ["src/"], totals: new Map([["src/", 1]]) });
    feed.file(0, { path: "src/<img src=x onerror=alert(1)>.ts", state: "fetching" });
    feed.toggle("src/");
    expect(row(feed.view(), "src/").lines[0]!.path).toBe("src/<img src=x onerror=alert(1)>.ts");
  });
});

describe("the progress bar", () => {
  it("is determinate while files are fetched, with the bytes, and a phase otherwise", () => {
    const { feed } = make();
    feed.progress(0, 1, { phase: "history", done: 0, total: 1 });
    expect(feed.view().bar).toEqual({ kind: "phase", text: "Checking the history" });
    feed.progress(0, 1, { phase: "files", done: 812, total: 2804, bytes: 13 * 1048576, totalBytes: 38 * 1048576 });
    expect(feed.view().bar).toEqual({ kind: "files", done: 812, total: 2804, text: "812 of 2,804 files · 13.0 MB of 38.0 MB" });
    feed.progress(0, 1, { phase: "analysis", done: 0, total: 1 });
    expect(feed.view().bar).toEqual({ kind: "phase", text: "Analysing" });
  });

  it("names the commit and the files shared with the first in a comparison", () => {
    const { feed } = make();
    feed.progress(1, 2, { phase: "files", done: 1, total: 2804, bytes: 1048576, totalBytes: 3 * 1048576, shared: 12 });
    const v = feed.view();
    expect(v.phase).toBe("Commit 2 of 2. Fetching files");
    expect(v.bar).toEqual({ kind: "files", done: 1, total: 2804, text: "1 of 2,804 files (12 shared with the first commit) · 1.0 MB of 3.0 MB" });
  });
});

describe("the countdown", () => {
  it("counts down from the chosen limit as m:ss, and says when under a minute is left", () => {
    const { feed, at } = make({ limitMs: 5 * MIN });
    expect(feed.view().countdown).toEqual({ left: "5:00", limit: "5:00", near: false, side: 0, sides: 1 });
    feed.progress(0, 1, { phase: "repository", done: 0, total: 1 });
    at(62_400);
    expect(feed.view().countdown).toMatchObject({ left: "3:58", near: false });
    at(5 * MIN - NEAR_END_MS + 1);
    expect(feed.view().countdown).toMatchObject({ left: "1:00", near: true });
    at(10 * MIN);
    expect(feed.view().countdown).toMatchObject({ left: "0:00", near: true });
  });

  it("counts each commit of a comparison on its own clock, including its opening, and not the other's (Codex BR-9)", () => {
    const { feed, at } = make({ limitMs: 10 * MIN });
    // Both commits are opened first: 20 seconds each.
    feed.progress(0, 2, { phase: "repository", done: 0, total: 1 });
    at(10_000);
    feed.progress(0, 2, { phase: "tree", done: 0, total: 1 });
    at(20_000);
    feed.progress(1, 2, { phase: "repository", done: 0, total: 1 });
    at(40_000);
    expect(feed.view().countdown).toMatchObject({ side: 1, sides: 2, left: "9:40" });
    // Then the first is scanned for 8 minutes; the second's clock is paused meanwhile.
    feed.progress(0, 2, { phase: "history", done: 0, total: 1 });
    at(40_000 + 8 * MIN);
    expect(feed.view().countdown).toMatchObject({ side: 0, left: "1:40", near: false });
    // Then the second, for 4 minutes: 20 seconds + 4 minutes of its own 10.
    feed.progress(1, 2, { phase: "history", done: 0, total: 1 });
    at(40_000 + 12 * MIN);
    expect(feed.view().countdown).toMatchObject({ side: 1, left: "5:40", near: false });
  });

  it("stops counting when the scan fails", () => {
    const { feed, at } = make({ limitMs: 10 * MIN });
    feed.progress(0, 1, { phase: "files", done: 0, total: 1 });
    at(30_000);
    feed.fail();
    at(90_000);
    expect(feed.view().countdown.left).toBe("9:30");
  });
});

describe("the pace", () => {
  it("draws at most once per FEED_EVERY_MS however many events arrive", () => {
    const { feed, drawn, advance } = make({ folders: ["src/"] });
    for (let i = 0; i < 1000; i++) feed.file(0, { path: `src/f${i}`, state: "fetching" });
    expect(drawn).toHaveLength(0);
    advance(FEED_EVERY_MS);
    expect(drawn).toHaveLength(1);
    for (let i = 0; i < 1000; i++) feed.progress(0, 1, { phase: "files", done: i, total: 1000 });
    advance(FEED_EVERY_MS);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]!.bar).toMatchObject({ kind: "files", done: 999, total: 1000 });
  });

  it("draws only the rows that changed: none for a countdown-only drawing, one for a change in one folder (Codex review 6 round 2, BR-16)", () => {
    const folders = Array.from({ length: 2000 }, (_, i) => `d${String(i).padStart(4, "0")}/`);
    const { feed, drawn, advance } = make({ folders, totals: new Map(folders.map((f) => [f, 1])) });
    feed.file(0, { path: "d0007/a.ts", state: "fetching" });
    advance(FEED_EVERY_MS);
    expect(drawn.at(-1)!.groups.map((g) => g.key)).toEqual(["d0007/"]);
    // The countdown's own drawing (once a second, with nothing new): the time, and no row at all.
    advance(1000);
    feed.request();
    advance(FEED_EVERY_MS);
    expect(drawn.at(-1)!.groups).toEqual([]);
    expect(drawn.at(-1)!.order).toBeNull(); // the rows' order is unchanged, so not sent again
    feed.file(0, { path: "d1234/a.ts", state: "fetching" });
    feed.file(0, { path: "d1234/a.ts", state: "done" });
    advance(FEED_EVERY_MS);
    expect(drawn.at(-1)!.groups.map((g) => [g.key, g.state])).toEqual([["d1234/", "done"]]);
    // The whole view is still there for whoever asks.
    expect(feed.view().groups).toHaveLength(2000);
  });

  it("keeps only an open folder's latest lines, not its whole history, however many files it has", () => {
    const { feed } = make({ folders: ["src/"], totals: new Map([["src/", 5000]]) });
    feed.toggle("src/");
    for (let i = 0; i < 5000; i++) feed.file(0, { path: `src/f${i}.ts`, state: "fetching" });
    feed.file(0, { path: "src/f10.ts", state: "done" });
    // Drawing the open row goes through its latest lines only, not the 5,000 before them (Codex BR-33: a copy of the
    // whole history, sliced after, showed the same lines).
    expect(iterated(() => feed.view())).toBeLessThanOrEqual(2 * FOLDER_LINES);
    const g = row(feed.view(), "src/");
    expect(g.lines).toHaveLength(FOLDER_LINES);
    expect(g.more).toBe(5000 - FOLDER_LINES);
    expect(g.lines.at(-1)).toMatchObject({ path: "src/f10.ts", state: "done" });
    expect(g.lines[0]!.path).toBe("src/f4951.ts");
  });
});
