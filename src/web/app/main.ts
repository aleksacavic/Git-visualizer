// The app page, /app/ (docs/architecture.md §6): plain TypeScript, no framework. Connect (a GitHub link and an optional
// token), Pick (a branch or commit and the recent commits: one to scan, two to compare), Folders (untick folders to
// leave out, the estimate, the time limit; §24.6, D-24, D-28), Scanning (the live feed by folder, the progress bar, the
// countdown and Stop), the report or comparison in the sandboxed viewer, and the saved scans (open, compare, download,
// load, delete). The scan runs in a module worker. Text from GitHub, a repository or a file is set only as text, and
// never goes into the address, the usage report or a log. `/api/me` names the signed-in person; a `not_approved` answer
// from `/api/*` stops the app with "Your access was removed".
import { listCommits, type CommitItem, type RepoInfo } from "./commits.ts";
import { folderList, folderTotals, leftOutOf, readListing, tooManyLeftOut, type Listing } from "./folders.ts";
import { GitHubError } from "./github/errors.ts";
import { parseRepoLink } from "./link.ts";
import { loadSnapshotFile } from "./snapshot-file.ts";
import type { Usage } from "./usage.ts";
import { getMe, NotApproved, postUsage } from "./ui/api.ts";
import { drawCommits } from "./ui/commits-view.ts";
import { $, say, show } from "./ui/dom.ts";
import { describeFailure } from "./messages.ts";
import { drawFolders, sameRepo, type ChosenRepo, type Choosing } from "./ui/folder-view.ts";
import { Opener, readAround, UNREAD } from "./ui/opener.ts";
import { ReportScreen, type Shown } from "./ui/report.ts";
import { downloadSnapshot, renderSaved, saveScan } from "./ui/saved-view.ts";
import { oldestFirst, othersOf } from "./previous.ts";
import { SavedScans, type NewScan, type SavedMeta } from "./ui/saved.ts";
import { ScanRunner, type Scanned } from "./ui/scan-runner.ts";
import { ScanScreen } from "./ui/scan-screen.ts";
import { chosenTimeMs, drawTimePicker } from "./ui/time-picker.ts";
import { TokenKeeper } from "./ui/token.ts";

const REMOVED = "Your access was removed.";
const BUSY = "A scan is under way. Stop it, or let it finish, before choosing folders for another.";

const runner = new ScanRunner();
const scanScreen = new ScanScreen();
const screen = new ReportScreen();
let keeper: TokenKeeper | null = null;
let saved: SavedScans | null = null;
let halted = false;
/** Which opening may take the screen: the newest, never over a running scan (ui/opener.ts, Codex BR-19). */
const opener = new Opener(() => runner.running, () => halted);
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
  forgetFolders();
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
  drawCommits(commits, picked, (next) => {
    picked = next;
    renderCommits();
  });
}

// Folders (docs/architecture.md §24.6, D-24)

/** After Pick: reads each chosen commit's tree (one request each) and shows its folders, all ticked. */
async function chooseFolders(): Promise<void> {
  if (!repo || halted || !picked.length) return;
  const { owner, repo: name } = repo;
  const at = repoOf(repo);
  // Oldest first: the list is newest first.
  const refs = [...picked].sort((a, b) => commits.findIndex((c) => c.sha === b) - commits.findIndex((c) => c.sha === a));
  // One scan at a time: the running one keeps its feed and its Stop until it ends (Codex review 6 round 2, BR-13).
  if (runner.running) return say($("pick-message"), BUSY);
  keeper?.set(tokenBox.value, remember.checked);
  say($("pick-message"), "");
  scanScreen.hide();
  if (choosing && sameRepo(choosing.repo, at) && choosing.refs.join() === refs.join()) {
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
    choosing = { repo: at, refs, listings, list: folderList(listings), unticked: new Set() };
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

const repoOf = (r: NonNullable<typeof repo>): ChosenRepo => ({ id: r.info.githubRepoId, owner: r.owner, name: r.repo });

/** A new repository lookup: the folders chosen for the last one, and their Start button, go (Codex BR-5). */
function forgetFolders(): void {
  stopReading();
  choosing = null;
  show($("folders"), false);
  if (!runner.running) scanScreen.hide();
}

function leaveFolders(): void {
  stopReading();
  choosing = null;
  show($("folders"), false);
  show($("pick"), true);
}

// Scan

async function scan(): Promise<void> {
  if (!repo || halted || !choosing || runner.running) return; // never replaces a running scan (BR-13)
  const { owner, repo: name, info } = repo;
  // The folders were chosen for this repository, or nothing starts (Codex BR-5).
  if (!sameRepo(choosing.repo, repoOf(repo))) return forgetFolders();
  const { refs } = choosing;
  const leftOut = leftOutOf(choosing.unticked);
  if (tooManyLeftOut(leftOut)) return;
  const timeMs = chosenTimeMs($("time-limit"));
  keeper?.set(tokenBox.value, remember.checked);
  say($("pick-message"), "");
  show($("folders"), false);
  const live = scanScreen.start({ limitMs: timeMs, folders: choosing.list.folders.map((f) => f.path), totals: folderTotals(choosing.listings, leftOut), leftOut });
  const ticket = opener.scanStarts(); // whatever was being opened shows nothing now (BR-19)
  const started = performance.now();
  let results: Scanned[];
  // The worker's failure only: what the result's opening and saving do after it is theirs (Codex BR-20).
  try {
    results = await runner.run({ owner, repo: name, refs, token: keeper?.token ?? null, leftOut, timeMs }, live);
  } catch (e) {
    if (halted || !live.current()) return;
    const kind = e instanceof GitHubError ? e.kind : "unexpected";
    // Stopped: the feed goes. Failed: it stays, frozen, showing where the scan had got to.
    if (kind === "stopped") live.hide();
    else live.fail();
    show($("pick"), true);
    report({ kind: "failed", errorKind: kind, files: 0, bytes: 0, ms: performance.now() - started });
    if (!$("pick-message").textContent || $("pick-message").textContent === BUSY) say($("pick-message"), describeFailure(e, timeMs));
    return;
  } finally {
    live.end();
    opener.scanEnds();
    if ($("pick-message").textContent === BUSY) say($("pick-message"), ""); // the scan it was about has ended
  }
  report({ kind: results.length > 1 ? "compare" : "scan", errorKind: null, files: sum(results.map((r) => r.snapshot.inventory.length)), bytes: sum(results.map((r) => r.meta.bytes)), ms: performance.now() - started });
  const scans: NewScan[] = results.map((r) => ({ snapshot: r.snapshot, fullName: info.fullName, githubRepoId: r.meta.githubRepoId, commitSha: r.meta.commitSha, commitDate: r.meta.commitDate, repoIdReason: r.meta.repoIdReason, leftOut: r.meta.leftOut, from: "github" }));
  if (halted || !live.current()) return; // its screen is no longer its own (BR-13)
  choosing = null;
  live.hide();
  show($("pick"), true);
  if (scans.length === 1) await showReport(scans[0]!, ticket);
  else openCompare(scans[0]!, scans[1]!, ticket);
  for (const s of scans) await save(s);
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// Reports and saved scans

/**
 * Opens a report, with the previous scan of the same repository if the saved scans say which. Shown only if `ticket`
 * is still the newest opening and no scan runs (BR-19). Saved scans that can't be read don't keep it from opening:
 * it opens without the previous scan, and the report's screen says so (BR-20, BR-35).
 */
async function showReport(s: Shown, ticket: number): Promise<void> {
  if (!opener.may(ticket)) return;
  const { list, previous, unread } = await readAround(saved, s);
  // Said on the report's own screen, and only if this opening shows (BR-35).
  opener.open(ticket, () => screen.report(s, previous, othersOf(list, s), unread ? UNREAD : ""));
}

/** Opens a comparison, the older first, if `ticket` may still take the screen (BR-19). */
const openCompare = (a: Shown, b: Shown, ticket: number) => opener.open(ticket, () => screen.compare(a, b));

/** Saves a scan, asking which to delete when the browser's limit is reached (ui/saved-view.ts, Codex CR-9). */
async function save(s: NewScan): Promise<void> {
  if (!saved || halted) return;
  if (!(await saveScan(saved, s, () => halted)) || halted) return;
  await refreshSaved();
}

async function refreshSaved(): Promise<void> {
  if (!saved || halted) return;
  let list: SavedMeta[];
  try {
    list = await saved.list();
  } catch {
    return say($("saved-message"), UNREAD);
  }
  if (halted) return;
  renderSaved(list, {
    open: async (m) => {
      const ticket = opener.ask();
      if (ticket === null) return;
      const snapshot = await saved!.snapshot(m.id);
      if (snapshot) await showReport({ ...m, snapshot }, ticket);
    },
    download: async (m) => {
      const snapshot = await saved!.snapshot(m.id);
      if (snapshot) downloadSnapshot({ ...m, snapshot });
    },
    remove: async (m) => {
      await saved!.delete(m.id);
      await refreshSaved();
    },
    compare: async (x, y) => {
      const ticket = opener.ask();
      if (ticket === null) return;
      const [sx, sy] = [await saved!.snapshot(x.id), await saved!.snapshot(y.id)];
      if (!sx || !sy) return;
      if (!openCompare(...oldestFirst<Shown>({ ...x, snapshot: sx }, { ...y, snapshot: sy }), ticket)) return;
      report({ kind: "compare", errorKind: null, files: sx.inventory.length + sy.inventory.length, bytes: 0, ms: 0 });
    },
  });
  if (screen.current) screen.setChoices(othersOf(list, screen.current));
}

async function load(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const ticket = opener.ask();
  if (ticket === null) return;
  const r = await loadSnapshotFile(file);
  if (halted) return;
  if (!r.ok) return say($("saved-message"), r.message);
  say($("saved-message"), "");
  const s: NewScan = { snapshot: r.snapshot, fullName: r.snapshot.source.repoName || "repository", githubRepoId: null, commitSha: r.snapshot.source.commitSha, commitDate: null, repoIdReason: null, leftOut: null, from: "file" };
  await showReport(s, ticket);
  await save(s);
}

// Wiring

screen.onBack = () => {
  opener.cancel(); // a comparison still being read doesn't undo Back (BR-36)
  screen.close();
  show($("home"), true);
};
screen.onDownload = downloadSnapshot;
screen.onCompareWith = async (cur, other) => {
  const ticket = opener.ask();
  if (ticket === null) return;
  const snap = await saved?.snapshot(other.id);
  if (!snap) return;
  const [a, b] = oldestFirst<Shown>({ ...other, snapshot: snap }, cur);
  if (!openCompare(a, b, ticket)) return;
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
drawTimePicker($("time-limit"));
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
