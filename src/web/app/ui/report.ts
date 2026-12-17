// The app's report and compare screen (docs/architecture.md §6, §7): the sandboxed viewer in a frame (viewer-frame.ts),
// with the app's side of what the viewer can't do itself: writing the clipboard for "Copy as a prompt" (only right
// after a user action), mirroring the viewer's tab in the app's address (which holds the tab's name only, never a
// path or a repository name), and handing over the theme both ways. The bar above the frame names what is shown
// (as text), offers "compare with" another saved scan of the same repository, and downloads the snapshot.
import { Tab, type ShowData, type Theme } from "../../viewer/protocol.ts";
import type { Snapshot } from "../../../core/schema.ts";
import { leftOutShown } from "../../../core/analyse/limitations.ts";
import { ViewerFrame } from "../viewer-frame.ts";
import { $, el, short, show, when } from "./dom.ts";
import type { SavedMeta } from "./saved.ts";

/** What a report is of: enough to name it, find its saved neighbours and download it. */
export type Shown = {
  snapshot: Snapshot;
  fullName: string;
  githubRepoId: number | null;
  commitSha: string | null;
  commitDate?: string | null;
  repoIdReason: "history-too-long" | null;
  /** The folders the scan left out, when the app has the list (a GitHub scan); null or absent otherwise. */
  leftOut?: string[] | null;
  id?: number;
};

const list = (fs: readonly string[]) => (fs.length ? fs.join(", ") : "none");

/**
 * "Folders left out: docs/, assets/": from the app's list when it has one, else from the snapshot's `excluded`
 * limitation, which names the folders that held files in that commit (docs/architecture.md §24.6). Nothing inferred.
 */
export function leftOutNote(s: Shown): string {
  const folders = s.leftOut ?? leftOutShown(s.snapshot.limitations);
  return folders.length ? `Folders left out: ${list(folders)}.` : "";
}

/** For a comparison: the exact lists only when the app has both; otherwise the core's reason and the limitations say it. */
export function leftOutCompareNote(a: Shown, b: Shown): string {
  if (!Array.isArray(a.leftOut) || !Array.isArray(b.leftOut) || (!a.leftOut.length && !b.leftOut.length)) return "";
  return `Left out: before ${list(a.leftOut)}; after ${list(b.leftOut)}.`;
}

type GvTheme = { set(choice: string): void };
const gvTheme = () => (window as Window & { gvTheme?: GvTheme }).gvTheme;

export function currentTheme(): Theme {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" || t === "dark" ? t : "system";
}

/** The app's own theme switch, kept in step with the viewer's. */
export function markTheme(): void {
  const t = currentTheme();
  for (const b of document.querySelectorAll(".top-bar [data-theme-choice]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-choice") === t));
}

/** The tab named by the app's address, if any. */
export function addressTab(): Tab | null {
  const t = Tab.safeParse(location.hash.slice(1));
  return t.success ? t.data : null;
}

export class ReportScreen {
  private frame: ViewerFrame | null = null;
  private shown: Shown | null = null;
  onBack: () => void = () => {};
  onCompareWith: (a: Shown, other: SavedMeta) => void = () => {};
  onDownload: (s: Shown) => void = () => {};
  private choices: SavedMeta[] = [];

  constructor() {
    $("back").addEventListener("click", () => this.onBack());
    $("download").addEventListener("click", () => this.shown && this.onDownload(this.shown));
    $("compare-with-go").addEventListener("click", () => {
      const pick = this.choices[Number($<HTMLSelectElement>("compare-with").value)];
      if (this.shown && pick) this.onCompareWith(this.shown, pick);
    });
    for (const b of document.querySelectorAll<HTMLElement>(".top-bar [data-theme-choice]"))
      b.addEventListener("click", () => this.setTheme((b.getAttribute("data-theme-choice") ?? "system") as Theme));
    window.addEventListener("hashchange", () => {
      const tab = addressTab();
      if (tab && this.frame) this.frame.setTab(tab);
    });
    markTheme();
  }

  /** The report shown (not a comparison), if any. */
  get current(): Shown | null {
    return this.shown;
  }

  setTheme(t: Theme, tellViewer = true): void {
    gvTheme()?.set(t);
    markTheme();
    if (tellViewer) this.frame?.setTheme(t);
  }

  /** A report, with the previous scan of the same repository for "since the last scan". */
  report(s: Shown, previous: Snapshot | null, others: SavedMeta[]): void {
    this.shown = s;
    $("report-title").textContent = `${s.fullName} · ${short(s.commitSha)}`;
    $("report-note").textContent = [s.repoIdReason === "history-too-long" ? "First commit unknown: the history was too long to check, so comparisons are marked uncertain." : "", leftOutNote(s)].filter(Boolean).join(" ");
    show($("download"), true);
    this.setChoices(others);
    this.display({ kind: "report", snapshot: s.snapshot, previous, tab: addressTab() });
  }

  /** A comparison of two snapshots, the older first. */
  compare(a: Shown, b: Shown): void {
    this.shown = null;
    $("report-title").textContent = `${b.fullName} · ${short(a.commitSha)} → ${short(b.commitSha)}`;
    const uncertain = a.repoIdReason !== null || b.repoIdReason !== null;
    $("report-note").textContent = [uncertain ? "First commit unknown on one side: the history was too long to check." : "", leftOutCompareNote(a, b)].filter(Boolean).join(" ");
    show($("download"), false);
    this.setChoices([]);
    this.display({ kind: "compare", a: a.snapshot, b: b.snapshot, tab: addressTab() });
  }

  /** The saved scans "compare with" offers: the same repository, another commit. */
  setChoices(others: SavedMeta[]): void {
    this.choices = others;
    $("compare-with").replaceChildren(...others.map((m, i) => el("option", { value: String(i) }, `${short(m.commitSha)} · ${when(m.scannedAt)}`)));
    show($("compare-with-box"), others.length > 0);
    show($("compare-with-go"), others.length > 0);
  }

  close(): void {
    this.frame?.destroy();
    this.frame = null;
    this.shown = null;
    show($("report"), false);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  }

  private display(data: ShowData): void {
    show($("report"), true);
    this.frame ??= new ViewerFrame({
      container: $("frame"),
      viewerUrl: new URL("/viewer/", location.origin).href,
      writeClipboard: async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      onTab: (tab) => history.replaceState(null, "", `#${tab}`),
      theme: currentTheme,
      onTheme: (t) => this.setTheme(t, false),
    });
    this.frame.show(data);
  }
}
