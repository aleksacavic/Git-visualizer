// The app page, /app/ (docs/architecture.md §6): plain TypeScript, no framework. Connect (a GitHub link and an optional
// token), Pick (a branch or commit and the recent commits: one to scan, two to compare), Folders (untick folders to
// leave out, the estimate, the time limit; §24.6, D-24), Scanning (the live feed and Stop),
// the report or comparison in the sandboxed viewer, and the saved scans (open, compare, download, load, delete). The
// scan runs in a module worker. Text from GitHub, a repository or a file is set only as text, and never goes into the
// address, the usage report or a log. `/api/me` names the signed-in person; a `not_approved` answer from `/api/*`
// stops the app with "Your access was removed".
import { listCommits, type CommitItem, type RepoInfo } from "./commits.ts";
import { folderList, leftOutOf, readListing, tooManyLeftOut, type Listing } from "./folders.ts";
import { GitHubError } from "./github/errors.ts";
import { timeLimitMs } from "./github/limits.ts";
import { parseRepoLink } from "./link.ts";
import { loadSnapshotFile, snapshotFileName, snapshotText } from "./snapshot-file.ts";
import type { Usage } from "./usage.ts";
import { getMe, NotApproved, postUsage } from "./ui/api.ts";
import { $, el, say, short, show, when } from "./ui/dom.ts";
import { Feed } from "./feed.ts";
import { describeFailure } from "./messages.ts";
import { drawFeed } from "./ui/feed.ts";
import { drawFolders, fillTimeLimits, type Choosing } from "./ui/folder-view.ts";
import { ReportScreen, type Shown } from "./ui/report.ts";
import { askWhichToDelete, renderSaved } from "./ui/saved-view.ts";
import { oldestFirst, previousOf } from "./previous.ts";
import { SAVED_MAX, SavedScans, type NewScan, type SavedMeta } from "./ui/saved.ts";
import { ScanRunner } from "./ui/scan-runner.ts";
import { TokenKeeper } from "./ui/token.ts";

const REMOVED = "Your access was removed.";

const runner = new ScanRunner();
const screen = new ReportScreen();
let keeper: TokenKeeper | null = null;
let saved: SavedScans | null = null;
let halted = false;
let repo: { owner: string; repo: string; info: RepoInfo } | null = null;
let commits: CommitItem[] = [];
let picked: string[] = [];
/** The folder screen's state (ui/folder-view.ts). */
let choosing: Choosing | null = null;
/** The Pick screen's GitHub reading under way, if any (Codex CR-3): aborted on forgetting, halting or a newer one. */
let reading: { stop: AbortController; where: HTMLElement } | null = null;

/** Stops the Pick screen's GitHub reading, if any; true if one was under way. Its answer, if it comes, is ignored. */
function stopReading(): boolean {
  const r = reading;
  reading = null;
  r?.stop.abort();
  return r !== null;
}

const tokenBox = $<HTMLInputElement>("token");
const remember = $<HTMLInputElement>("remember");

/**
 * Stops everything and says why: a removed person, or a sign-in that can't be checked. For good: every operation
 * still under way checks `halted` after each wait and before it shows anything (Codex CR-4), so none can bring back
 * a report, a comparison, the saved scans or a question beneath the notice.
 */
function halt(text: string): void {
  halted = true;
  stopReading();
  runner.stop();
  screen.close();
  keeper?.drop();
  tokenBox.value = "";
  for (const id of ["home", "report", "question"]) show($(id), false);
  say($("stopped-text"), text);
  show($("stopped"), true);
}

function failed(e: unknown): boolean {
  if (e instanceof NotApproved) {
    halt(REMOVED);
    return true;
  }
  return false;
}

function report(u: Usage): void {
  postUsage(u).catch(failed);
}

/** UnderGit's own message for a failure, with when GitHub's allowance comes back if it said. */
const describe = (e: unknown) => describeFailure(e);

function onForgotten(): void {
  tokenBox.value = "";
  remember.checked = false;
  const was = reading?.where;
  if (stopReading() && was) say(was, "The token was forgotten, so UnderGit stopped reading the repository.");
  if (runner.running) {
    runner.stop();
    say($("pick-message"), "The token was forgotten, so the scan was stopped.");
  }
}

// Connect

async function find(): Promise<void> {
  const link = parseRepoLink($<HTMLInputElement>("link").value);
  if (!link) return say($("connect-message"), "That isn't a GitHub repository's link, such as https://github.com/owner/repository.");
  keeper?.set(tokenBox.value, remember.checked);
  say($("connect-message"), "Looking…");
  repo = null;
  await loadCommits(link.owner, link.repo, link.ref, $("connect-message"));
}

async function loadCommits(owner: string, name: string, ref: string | null, where: HTMLElement): Promise<void> {
  if (halted) return;
  stopReading(); // a newer reading replaces the one under way
  const mine = { stop: new AbortController(), where };
  reading = mine;
  const current = () => reading === mine && !mine.stop.signal.aborted && !halted;
  try {
    const r = await listCommits({ owner, repo: name, ref, token: keeper?.token ?? null, fetch: (u, i) => fetch(u, i), signal: mine.stop.signal });
    if (!current()) return;
    reading = null;
    repo = { owner, repo: name, info: r.info };
    commits = r.commits;
    picked = [];
    say(where, "");
    say($("pick-message"), r.commits.length ? "" : "No commits found there.");
    $("pick-repo").textContent = `${r.info.fullName}${r.info.private ? " (private)" : ""}`;
    $<HTMLInputElement>("ref").value = r.ref;
    renderCommits();
    show($("pick"), true);
  } catch (e) {
    if (!current()) return;
    reading = null;
    say(where, describe(e));
  }
}

// Pick

function renderCommits(): void {
  $("commits").replaceChildren(...commits.map((c) => {
    const box = el("input", { type: "checkbox", value: c.sha }) as HTMLInputElement;
    box.checked = picked.includes(c.sha);
    box.addEventListener("change", () => {
      picked = picked.filter((s) => s !== c.sha);
      if (box.checked) picked.push(c.sha);
      if (picked.length > 2) picked = picked.slice(-2);
      renderCommits();
    });
    return el("li", { class: "app-item" }, el("label", { class: "app-tick" }, box),
      el("span", { class: "app-item-main" }, el("strong", { class: "app-item-title" }, c.subject || "(no message)"),
        el("span", { class: "app-item-sub" }, el("code", {}, short(c.sha)), c.author ? ` · ${c.author}` : "", c.date ? ` · ${when(c.date)}` : "")));
  }));
  $<HTMLButtonElement>("scan").disabled = picked.length !== 1;
  $<HTMLButtonElement>("compare").disabled = picked.length !== 2;
}

// Folders (docs/architecture.md §24.6, D-24)

/** After Pick: reads each chosen commit's tree (one request each) and shows its folders, all ticked. */
async function chooseFolders(): Promise<void> {
  if (!repo || halted || !picked.length) return;
  const { owner, repo: name } = repo;
  // Oldest first: the list is newest first.
  const refs = [...picked].sort((a, b) => commits.findIndex((c) => c.sha === b) - commits.findIndex((c) => c.sha === a));
  keeper?.set(tokenBox.value, remember.checked);
  say($("pick-message"), "");
  if (choosing && choosing.refs.join() === refs.join()) {
    // The same commits again (after a failed or stopped scan): the list and the folders unticked stay as they were.
    show($("pick"), false);
    show($("folders"), true);
    return renderFolders();
  }
  stopReading();
  const mine = { stop: new AbortController(), where: $("folders-message") };
  reading = mine;
  choosing = null;
  $("folder-list").replaceChildren();
  say($("folders-estimate"), "");
  $("folders-warnings").replaceChildren();
  $<HTMLButtonElement>("go").disabled = true;
  $("go").textContent = refs.length > 1 ? "Start the comparison" : "Start the scan";
  say($("folders-message"), "Reading the list of files…");
  show($("pick"), false);
  show($("folders"), true);
  try {
    const listings: Listing[] = [];
    for (const commit of refs) listings.push(await readListing({ owner, repo: name, commit, token: keeper?.token ?? null, fetch: (u, i) => fetch(u, i), signal: mine.stop.signal }));
    if (reading !== mine || mine.stop.signal.aborted || halted) return;
    reading = null;
    choosing = { refs, listings, list: folderList(listings), unticked: new Set() };
    say($("folders-message"), choosing.list.sizesKnown ? "" : "GitHub sent this commit's list of files in parts, so sizes are unknown until the scan reads it in full.");
    renderFolders();
  } catch (e) {
    if (reading !== mine || mine.stop.signal.aborted || halted) return;
    reading = null;
    say($("folders-message"), describe(e));
  }
}

function renderFolders(): void {
  if (choosing) drawFolders(choosing, Boolean(keeper?.token));
}

function leaveFolders(): void {
  stopReading();
  choosing = null;
  show($("folders"), false);
  show($("pick"), true);
}

// Scan

const SECOND = 1000;

async function scan(): Promise<void> {
  if (!repo || halted || !choosing) return;
  const { owner, repo: name, info } = repo;
  const { refs } = choosing;
  const leftOut = leftOutOf(choosing.unticked);
  if (tooManyLeftOut(leftOut)) return;
  const timeMs = timeLimitMs(Number($<HTMLSelectElement>("time-limit").value));
  keeper?.set(tokenBox.value, remember.checked);
  say($("pick-message"), "");
  show($("folders"), false);
  show($("scanning"), true);
  const parts = { phase: $("progress"), totals: $("progress-totals"), list: $("feed") };
  const feed = new Feed({ schedule: (fn, ms) => void setTimeout(fn, ms), now: () => performance.now(), draw: (v) => drawFeed(v, parts), limitMs: timeMs });
  drawFeed(feed.view(), parts);
  const tick = setInterval(() => feed.request(), SECOND);
  const started = performance.now();
  try {
    const results = await runner.run({ owner, repo: name, refs, token: keeper?.token ?? null, leftOut, timeMs }, (side, sides, p) => feed.progress(side, sides, p), (side, f) => feed.file(side, f));
    report({ kind: results.length > 1 ? "compare" : "scan", errorKind: null, files: sum(results.map((r) => r.snapshot.inventory.length)), bytes: sum(results.map((r) => r.meta.bytes)), ms: performance.now() - started });
    const scans: NewScan[] = results.map((r) => ({ snapshot: r.snapshot, fullName: info.fullName, githubRepoId: r.meta.githubRepoId, commitSha: r.meta.commitSha, commitDate: r.meta.commitDate, repoIdReason: r.meta.repoIdReason, leftOut: r.meta.leftOut, from: "github" }));
    if (halted) return;
    choosing = null;
    show($("scanning"), false);
    show($("pick"), true);
    if (scans.length === 1) await showReport(scans[0]!);
    else screen.compare(scans[0]!, scans[1]!);
    for (const s of scans) await save(s);
  } catch (e) {
    if (halted) return;
    show($("scanning"), false);
    show($("pick"), true);
    const kind = e instanceof GitHubError ? e.kind : "unexpected";
    report({ kind: "failed", errorKind: kind, files: 0, bytes: 0, ms: performance.now() - started });
    if (!$("pick-message").textContent) say($("pick-message"), describeFailure(e, timeMs));
  } finally {
    clearInterval(tick);
  }
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// Reports and saved scans

async function showReport(s: Shown): Promise<void> {
  if (halted) return;
  const list = (await saved?.list()) ?? [];
  const meta = { id: s.id, githubRepoId: s.githubRepoId, repoId: s.snapshot.source.repoId, commitSha: s.commitSha, commitDate: s.commitDate ?? null, scannedAt: s.snapshot.source.scannedAt };
  const prev = previousOf(list, meta);
  const previous = prev ? ((await saved?.snapshot(prev.id)) ?? null) : null;
  if (halted) return;
  show($("home"), false);
  screen.report(s, previous, others(list, s));
}

function others(list: SavedMeta[], s: Shown): SavedMeta[] {
  const repoId = s.snapshot.source.repoId;
  return list.filter((m) => m.id !== s.id && m.commitSha !== s.commitSha && ((s.githubRepoId !== null && m.githubRepoId === s.githubRepoId) || (repoId !== null && m.repoId === repoId)));
}

/**
 * Saves a scan. The limit and the scan it replaces are decided where it is written (ui/saved.ts, Codex CR-9); when a
 * saved scan must go first, the visitor is asked which (or not to save), and asked again if another tab filled the
 * place meanwhile. Nothing is deleted unasked.
 */
async function save(s: NewScan): Promise<void> {
  if (!saved || halted) return;
  try {
    let drop: number | undefined;
    for (;;) {
      const r = await saved.add(s, drop);
      if (r !== "full") {
        (s as Shown).id = r.id;
        break;
      }
      const list = await saved.list();
      if (halted) return;
      drop = undefined;
      if (list.length < SAVED_MAX) continue; // another tab made room meanwhile: try again, asking nothing
      const chosen = await askWhichToDelete(list);
      if (chosen === null || halted) return;
      drop = chosen;
    }
  } catch {
    if (halted) return;
    say($("saved-message"), "This browser wouldn't save the scan. Download it to keep it.");
  }
  await refreshSaved();
}

async function refreshSaved(): Promise<void> {
  if (!saved || halted) return;
  const list = await saved.list();
  if (halted) return;
  renderSaved(list, {
    open: async (m) => {
      const snapshot = await saved!.snapshot(m.id);
      if (snapshot) await showReport({ ...m, snapshot });
    },
    download: async (m) => {
      const snapshot = await saved!.snapshot(m.id);
      if (snapshot) download({ ...m, snapshot });
    },
    remove: async (m) => {
      await saved!.delete(m.id);
      await refreshSaved();
    },
    compare: async (x, y) => {
      const [sx, sy] = [await saved!.snapshot(x.id), await saved!.snapshot(y.id)];
      if (!sx || !sy || halted) return;
      const [a, b] = oldestFirst<Shown>({ ...x, snapshot: sx }, { ...y, snapshot: sy });
      show($("home"), false);
      screen.compare(a, b);
      report({ kind: "compare", errorKind: null, files: sx.inventory.length + sy.inventory.length, bytes: 0, ms: 0 });
    },
  });
  if (screen.current) screen.setChoices(others(list, screen.current));
}

function download(s: Shown): void {
  const url = URL.createObjectURL(new Blob([snapshotText(s.snapshot)], { type: "application/json" }));
  const a = el("a", { href: url, download: snapshotFileName(s.snapshot.source.repoName, s.commitSha) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function load(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const r = await loadSnapshotFile(file);
  if (halted) return;
  if (!r.ok) return say($("saved-message"), r.message);
  say($("saved-message"), "");
  const s: NewScan = { snapshot: r.snapshot, fullName: r.snapshot.source.repoName || "repository", githubRepoId: null, commitSha: r.snapshot.source.commitSha, commitDate: null, repoIdReason: null, leftOut: null, from: "file" };
  await showReport(s);
  await save(s);
}

// Wiring

screen.onBack = () => {
  screen.close();
  show($("home"), true);
};
screen.onDownload = download;
screen.onCompareWith = async (cur, other) => {
  const snap = await saved?.snapshot(other.id);
  if (!snap || halted) return;
  const [a, b] = oldestFirst<Shown>({ ...other, snapshot: snap }, cur);
  screen.compare(a, b);
  report({ kind: "compare", errorKind: null, files: a.snapshot.inventory.length + b.snapshot.inventory.length, bytes: 0, ms: 0 });
};

$("find").addEventListener("click", () => void find());
for (const id of ["link", "token"]) $(id).addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && void find());
$("show-commits").addEventListener("click", () => repo && void loadCommits(repo.owner, repo.repo, $<HTMLInputElement>("ref").value.trim() || null, $("pick-message")));
remember.addEventListener("change", () => keeper?.set(tokenBox.value, remember.checked));
$("forget").addEventListener("click", () => keeper?.forget());
$("scan").addEventListener("click", () => void chooseFolders());
$("compare").addEventListener("click", () => void chooseFolders());
$("go").addEventListener("click", () => void scan());
$("folders-back").addEventListener("click", leaveFolders);
fillTimeLimits($<HTMLSelectElement>("time-limit"));
$("stop").addEventListener("click", () => runner.stop());
$("load").addEventListener("change", (e) => void load(e.target as HTMLInputElement));

async function start(): Promise<void> {
  let email: string;
  try {
    email = (await getMe()).email;
  } catch (e) {
    return halt(e instanceof NotApproved ? REMOVED : "UnderGit couldn't check your sign-in. Reload the page to try again.");
  }
  $("who").textContent = email;
  keeper = new TokenKeeper(email, localStorage, onForgotten);
  if (keeper.token) tokenBox.value = keeper.token;
  remember.checked = keeper.remembered;
  try {
    saved = await SavedScans.open(email);
  } catch {
    say($("saved-message"), "This browser won't keep saved scans here (a private window?). Download scans to keep them.");
  }
  if (halted) return;
  show($("home"), true);
  await refreshSaved();
}

void start();
