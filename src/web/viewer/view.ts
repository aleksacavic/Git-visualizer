// The viewer's interactive report and comparison (docs/architecture.md §7). The markup is the core's renderers'
// (escaped by construction), put into tabs; this module adds what reacts to the visitor: the tabs (kept in the
// fragment, which holds a tab's name only), collapsible sections with counts and long tables closed, the large-file
// slider (the core's own rule, no new scan), the map, search, a page per thing, and "Copy as a prompt". Text the
// viewer writes itself after rendering goes in with textContent. Runs in the viewer (DOM).
import { compareSnapshots } from "../../core/compare/compare.ts";
import { DEFAULT_LARGE_FILE_LINES, withLargeFileThreshold } from "../../core/analyse/rules.ts";
import type { Finding, Snapshot } from "../../core/schema.ts";
import { html, trusted, type Html } from "../../report/html.ts";
import { MARK } from "../../report/mark.ts";
import { reportParts } from "../../report/draw-report.ts";
import { compareParts } from "../../report/draw-compare.ts";
import { buildMap, type MapGeometry, type MapModel } from "../../report/draw-map.ts";
import { RULE_FIX, num } from "../../report/labels.ts";
import { factsOf, findingCard, section } from "../../report/parts.ts";
import { COMPARE_TABS, REPORT_TABS, Theme, checkSnapshot, tabOf, type FromViewer, type ShowData, type Tab } from "./protocol.ts";
import { promptFor } from "./prompt.ts";
import { NOTICES_PATH, SOURCE_URL } from "../../server/links.ts";
import * as pages from "./pages.ts";
import { LiveMap } from "./map.ts";
import { emptyState, type MapState } from "./map-view.ts";

declare const __VIEWER_MAP__: MapGeometry;
declare const __VIEWER_ORIGINS__: string[];

/**
 * Where the source and the third-party notices are (AGPL-3.0 section 13; audit P6-12), as text: a link in the sandboxed
 * frame couldn't be followed (no popups, no top navigation), and the viewer builds no address of its own.
 */
const SOURCE_NOTE = `UnderGit is free software (AGPL-3.0). Source code: ${SOURCE_URL.replace(/^https:\/\//, "")}. Third-party notices: ${new URL(__VIEWER_ORIGINS__[0]!).host}${NOTICES_PATH}.`;

const TAB_WORD: Record<Tab, string> = { overview: "Overview", map: "Map", supabase: "Supabase", code: "Code", files: "Files", changes: "Changes" };
const LONG_TABLE = 10;

type Shown = { kind: "report"; s: Snapshot; previous: Snapshot | null } | { kind: "compare"; a: Snapshot; b: Snapshot };

const root = () => document.getElementById("viewer")!;

/** Replaces the viewer's content with one line of text. */
export function notice(text: string): void {
  const p = document.createElement("p");
  p.className = "viewer-notice";
  p.textContent = text;
  root().replaceChildren(p);
}

/** The threshold a snapshot's LARGE-FILE findings were made with (their titles end "(over N)"), else the default. */
function thresholdOf(s: Snapshot): number {
  for (const f of s.findings) {
    const m = f.ruleId === "LARGE-FILE" ? /\(over (\d{1,6})\)$/.exec(f.title) : null;
    if (m) return Number(m[1]);
  }
  return DEFAULT_LARGE_FILE_LINES;
}

/** The snapshot with LARGE-FILE recomputed at `threshold` by the core's rule, the findings in the analysis's order. */
function withThreshold(s: Snapshot, threshold: number): Snapshot {
  return { ...s, findings: withLargeFileThreshold(s.findings, s.inventory, threshold) };
}

export class View {
  private readonly send: (m: FromViewer) => void;
  private shown: Shown | null = null;
  private tab: Tab = "overview";
  private threshold = DEFAULT_LARGE_FILE_LINES;
  private moved = false; // until the slider moves, each snapshot's own findings are shown unchanged
  private cards: Finding[] = []; // what each "Copy as a prompt" button points at, by its index
  private index: pages.Index | null = null;
  private hits: ReturnType<typeof pages.searchIndex> = [];
  private model: MapModel | null = null;
  private map: LiveMap | null = null;
  private mapState: MapState = emptyState(); // kept while the same snapshot is shown, so the slider keeps the map as it was
  private status: Element | null = null;
  private pending = 0;

  constructor(send: (m: FromViewer) => void) {
    this.send = send;
    root().addEventListener("click", (e) => this.click(e));
  }

  tabs(): readonly string[] {
    return this.shown?.kind === "compare" ? COMPARE_TABS : REPORT_TABS;
  }

  show(msg: ShowData): void {
    const sides = msg.kind === "report" ? [msg.snapshot, ...(msg.previous === null ? [] : [msg.previous])] : [msg.a, msg.b];
    const checked = sides.map(checkSnapshot);
    for (const c of checked)
      if (!c.ok) {
        this.shown = null;
        notice(c.reason === "too-large" ? "This snapshot is too large to show." : "This isn't a snapshot UnderGit can read.");
        return this.send({ kind: "refused", reason: c.reason });
      }
    const snaps = checked.map((c) => (c as { snapshot: Snapshot }).snapshot);
    this.shown = msg.kind === "report" ? { kind: "report", s: snaps[0]!, previous: snaps[1] ?? null } : { kind: "compare", a: snaps[0]!, b: snaps[1]! };
    // The slider starts at the shown snapshot's threshold (a comparison's: the later side's); nothing is recomputed
    // until it moves, so each snapshot shows the findings it was made with (audit P6-1, P6-10).
    this.threshold = thresholdOf(msg.kind === "report" ? snaps[0]! : snaps[1]!);
    this.moved = false;
    this.mapState = emptyState();
    const tabs = this.tabs();
    this.tab = msg.tab && tabs.includes(msg.tab) ? msg.tab : tabOf(location.hash, tabs) ?? "overview";
    this.render();
    this.send({ kind: "shown" });
  }

  /** Shows a tab: its panel, the fragment, and (unless the app asked for it) tells the app, which mirrors it. */
  select(tab: Tab, tell = true): void {
    if (!this.tabs().includes(tab)) return;
    this.tab = tab;
    for (const p of root().querySelectorAll<HTMLElement>("[data-panel]")) p.hidden = p.dataset.panel !== tab;
    for (const b of root().querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === tab));
    if (tab === "map") this.map?.resized(); // its canvas had no size while hidden: fitted to it now (D-31)
    history.replaceState(null, "", `#${tab}`);
    if (tell) this.send({ kind: "tab", tab });
  }

  /** Applies a theme: the app's (passed on when it changes), or the viewer's own switch, which tells the app. */
  theme(choice: Theme, tell = true): void {
    // The app handing its theme over means the viewer sits under the app's own bar, which already has the logo and
    // the theme switch: the viewer's copies are hidden (viewer.css), its tabs and search stay.
    if (!tell) document.documentElement.setAttribute("data-embedded", "");
    (window as Window & { gvTheme?: { set(c: string): void } }).gvTheme?.set(choice);
    this.showTheme();
    if (tell) this.send({ kind: "theme", theme: choice });
  }

  copied(ok: boolean): void {
    if (this.status) this.status.textContent = ok ? "Copied." : "Couldn't copy: try again.";
  }

  private register(f: Finding): Html {
    const i = this.cards.push(f) - 1;
    return html`<p class="finding-fix"><strong>What to do:</strong> ${RULE_FIX[f.ruleId] ?? "Look at the evidence and decide whether the code should change."}</p><p class="finding-actions"><button type="button" class="copy-prompt" data-finding="${i}">Copy as a prompt</button> <span class="copy-status" role="status"></span></p>`;
  }

  /** A snapshot as shown: its own findings, or LARGE-FILE recomputed at the slider's value once the slider has moved. */
  private at(s: Snapshot): Snapshot {
    return this.moved ? withThreshold(s, this.threshold) : s;
  }

  private render(): void {
    const shown = this.shown!;
    this.cards = [];
    const after = (f: Finding) => this.register(f);
    const slider = html`<div class="viewer-tools"><label class="slider"><span class="slider-label">A large file has over</span><input type="range" class="slider-input" min="${Math.min(10, this.threshold)}" max="${Math.max(2000, this.threshold)}" step="10" value="${this.threshold}"><output class="slider-value">${num(this.threshold)} lines</output></label></div>`;
    let body: Html;
    const counts = new Map<string, number>();
    if (shown.kind === "report") {
      const s = this.at(shown.s);
      const p = reportParts(s, __VIEWER_MAP__, { findingAfter: after, indexedMap: true });
      this.index = pages.indexOf(s);
      this.hits = pages.searchIndex(this.index);
      this.model = buildMap(s);
      const since = shown.previous ? this.since(this.at(shown.previous), s) : "";
      counts.set("attention", p.attentionFindings.length).set("map", this.model.nodes.length).set("supabase", factsOf(s, "supabase.table").length)
        .set("code", s.inventory.length).set("deps", factsOf(s, "dependency").length).set("tests", factsOf(s, "test-file").length)
        .set("files", s.inventory.length).set("unseen", s.limitations.reduce((n, l) => n + l.count, 0));
      body = html`${this.bar(s.source.repoName, true)}<main class="main">
<div class="panel" data-panel="overview" role="tabpanel" aria-labelledby="tab-overview">${p.hero}${slider}${p.tiles}${since}${p.attention}</div>
<div class="panel" data-panel="map" role="tabpanel" aria-labelledby="tab-map">${p.map}</div>
<div class="panel" data-panel="supabase" role="tabpanel" aria-labelledby="tab-supabase">${p.supabase}</div>
<div class="panel" data-panel="code" role="tabpanel" aria-labelledby="tab-code">${p.code}${p.deps}${p.tests}${p.deploy}</div>
<div class="panel" data-panel="files" role="tabpanel" aria-labelledby="tab-files">${pages.filesTable(this.index)}${p.unseen}</div>
<div class="panel" data-panel="page" role="region" aria-label="Details"></div>
</main>${p.footer}<p class="viewer-source">${SOURCE_NOTE}</p>`;
    } else {
      const c = compareSnapshots(this.at(shown.a), this.at(shown.b));
      const p = compareParts(c, { findingAfter: after });
      this.index = null;
      this.model = null;
      const g = c.findings, f = c.files;
      counts.set("findings", g.new.length + g.changed.length + g.resolved.length + g.noLongerDetected.length)
        .set("changes", c.facts.added.length + c.facts.removed.length + c.facts.changed.length)
        .set("files", f.added.length + f.removed.length + f.modified.length + f.renamed.length + f.converted.length);
      body = html`${this.bar(`${c.b.repoName}: compare`, false)}<main class="main">
<div class="panel" data-panel="overview" role="tabpanel" aria-labelledby="tab-overview">${p.hero}${p.banner}${slider}${p.tiles}${p.findings}</div>
<div class="panel" data-panel="changes" role="tabpanel" aria-labelledby="tab-changes">${p.changes}</div>
<div class="panel" data-panel="files" role="tabpanel" aria-labelledby="tab-files">${p.files}</div>
</main>${p.footer}<p class="viewer-source">${SOURCE_NOTE}</p>`;
    }
    root().innerHTML = body.text;
    this.status = null;
    this.fold(counts);
    const map = root().querySelector<HTMLElement>('[data-panel="map"]');
    this.map = map && shown.kind === "report" ? LiveMap.wire(map, {
      s: shown.s, g: __VIEWER_MAP__, state: this.mapState, saved: (st) => (this.mapState = st), page: (m, i) => this.openBox(m, i),
    }) : null;
    this.wireSlider();
    this.wireSearch();
    this.showTheme();
    this.select(this.tab, false);
  }

  /** Overview's "since the last scan": the comparison's headline numbers and the findings that are new. */
  private since(previous: Snapshot, s: Snapshot): Html {
    const c = compareSnapshots(previous, s);
    const p = compareParts(c);
    const cards = c.findings.new.map((f) => findingCard(f, "", this.register(f)));
    return section("since", "Since the last scan", html`Compared with the scan of ${c.a.scannedAt}.`,
      html`${c.compatibility.level === "green" ? "" : p.banner}${p.tiles}${cards.length ? html`<h3>New findings</h3><div class="findings">${cards}</div>` : ""}`);
  }

  private bar(title: string, searchable: boolean): Html {
    const tabs = this.tabs() as readonly Tab[];
    return html`<header class="top-bar viewer-bar"><div class="top-bar-inner">${trusted(MARK)}<span class="top-title">${title}</span><div class="tabs" role="tablist" aria-label="Report">${tabs.map((t) => html`<button type="button" role="tab" class="tab" id="tab-${t}" data-tab="${t}">${TAB_WORD[t]}</button>`)}</div>${searchable ? html`<div class="search"><input type="search" class="search-input" placeholder="Search" aria-label="Search files, tables, functions and findings" autocomplete="off" spellcheck="false"><div class="search-results" role="list" hidden></div></div>` : ""}<div class="segmented" role="group" aria-label="Theme"><button type="button" data-theme-choice="system">Auto</button><button type="button" data-theme-choice="light">Light</button><button type="button" data-theme-choice="dark">Dark</button></div></div></header>`;
  }

  /** Each section folds under its heading, which shows its count; a table longer than LONG_TABLE rows starts closed. */
  private fold(counts: Map<string, number>): void {
    for (const sec of root().querySelectorAll<HTMLElement>(".panel .section")) {
      const head = sec.querySelector(":scope > .section-head");
      const h2 = head?.querySelector("h2");
      if (!head || !h2) continue;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "section-toggle";
      toggle.setAttribute("aria-expanded", "true");
      toggle.append(...h2.childNodes);
      const n = counts.get(sec.id);
      if (n !== undefined) {
        const count = document.createElement("span");
        count.className = "count";
        count.textContent = num(n);
        toggle.append(count);
      }
      h2.append(toggle);
      const body = document.createElement("div");
      body.className = "section-body";
      body.append(...[...sec.childNodes].filter((c) => c !== head));
      sec.append(body);
      toggle.addEventListener("click", () => {
        body.hidden = !body.hidden;
        toggle.setAttribute("aria-expanded", String(!body.hidden));
      });
    }
    for (const wrap of root().querySelectorAll(".panel .table-wrap")) {
      const rows = wrap.querySelectorAll("tbody tr").length;
      if (rows <= LONG_TABLE || wrap.closest("details")) continue;
      const details = document.createElement("details");
      details.className = "more";
      const summary = document.createElement("summary");
      summary.textContent = `Show all ${num(rows)} rows`;
      const inner = document.createElement("div");
      inner.className = "more-body";
      wrap.replaceWith(details);
      inner.append(wrap);
      details.append(summary, inner);
    }
  }

  private wireSlider(): void {
    const input = root().querySelector<HTMLInputElement>(".slider-input");
    const out = root().querySelector(".slider-value");
    if (!input || !out) return;
    input.setAttribute("aria-label", "Lines over which a source file counts as large");
    input.addEventListener("input", () => {
      this.threshold = Number(input.value);
      this.moved = true;
      out.textContent = `${num(this.threshold)} lines`;
      cancelAnimationFrame(this.pending);
      this.pending = requestAnimationFrame(() => {
        this.render();
        root().querySelector<HTMLInputElement>(".slider-input")?.focus();
      });
    });
  }

  private wireSearch(): void {
    const input = root().querySelector<HTMLInputElement>(".search-input");
    const list = root().querySelector<HTMLElement>(".search-results");
    if (!input || !list) return;
    input.addEventListener("input", () => {
      const hits = pages.search(this.hits, input.value);
      list.replaceChildren(...hits.map((h) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "search-result";
        b.setAttribute("data-open", h.target);
        const kind = document.createElement("span");
        kind.className = "search-kind";
        kind.textContent = h.kind;
        const label = document.createElement("span");
        label.textContent = h.label;
        b.append(kind, label);
        return b;
      }));
      if (input.value.trim() && !hits.length) {
        const none = document.createElement("p");
        none.className = "search-none";
        none.textContent = "Nothing found.";
        list.append(none);
      }
      list.hidden = !input.value.trim();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        input.value = "";
        list.hidden = true;
      }
    });
  }

  private showTheme(): void {
    const t = document.documentElement.getAttribute("data-theme") ?? "system";
    for (const b of root().querySelectorAll("[data-theme-choice]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-choice") === t));
  }

  private click(e: Event): void {
    const el = (e.target as Element).closest("button");
    if (!el || !root().contains(el)) return;
    const tab = el.getAttribute("data-tab");
    const target = el.getAttribute("data-open");
    const theme = el.getAttribute("data-theme-choice");
    if (tab) this.select(tab as Tab);
    else if (target) this.open(target);
    else if (el.hasAttribute("data-back")) this.select(this.tab, false);
    else if (theme) {
      const t = Theme.safeParse(theme);
      if (t.success) this.theme(t.data);
    } else if (el.classList.contains("copy-prompt")) this.copy(el);
  }

  /** "Copy as a prompt": only after a click inside the viewer; the app writes the clipboard. */
  private copy(button: Element): void {
    const f = this.cards[Number(button.getAttribute("data-finding"))];
    const active = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? false;
    if (!f || !active) return;
    this.status = button.parentElement?.querySelector(".copy-status") ?? null;
    if (this.status) this.status.textContent = "Copying…";
    this.send({ kind: "copy", text: promptFor(f) });
  }

  /** Opens a thing's page, a finding or a tab. Targets carry a kind and an index only. */
  private open(target: string): void {
    const m = /^(file|table|function|box|finding|tab):(\d+|supabase)$/.exec(target);
    if (!m) return;
    const [, kind, at] = m as unknown as [string, string, string];
    const x = this.index;
    root().querySelector<HTMLElement>(".search-results")?.setAttribute("hidden", "");
    if (kind === "tab") return this.select("supabase");
    if (kind === "finding") return this.openFinding(Number(at));
    if (!x) return;
    const i = Number(at);
    const fact = x.s.facts[i];
    // On the map, search shows the thing on the map rather than leaving it (its page is a button on its box).
    const onMap = this.map && root().querySelector<HTMLElement>('[data-panel="map"]')?.hidden === false;
    if (onMap && (kind === "file" || kind === "table" || kind === "function")) {
      const path = kind === "file" ? x.s.inventory[i]?.path : undefined;
      if (path !== undefined ? this.map!.reveal({ file: path }) : fact && this.map!.reveal({ fact: fact.id })) return;
    }
    let page: Html | null = null;
    if (kind === "file" && i < x.s.inventory.length) page = pages.filePage(x, i);
    if (kind === "table" && fact?.kind === "supabase.table") page = pages.tablePage(x, i);
    if (kind === "function" && fact?.kind === "supabase.edge-function") page = pages.functionPage(x, i);
    if (kind === "box" && this.model && i < this.model.nodes.length) page = pages.boxPage(x, this.model, i);
    this.showPage(page);
  }

  /** A box of the map as it is drawn now: a file's own page, or the box's page (its files, tables and calls). */
  private openBox(m: MapModel, i: number): void {
    const n = m.nodes[i], x = this.index;
    if (!n || !x) return;
    const file = n.path === undefined ? undefined : x.file.get(n.path);
    if (file !== undefined) return this.open(`file:${file}`);
    this.showPage(pages.boxPage(x, m, i));
  }

  private showPage(page: Html | null): void {
    const panel = root().querySelector<HTMLElement>('[data-panel="page"]');
    if (!page || !panel) return;
    panel.innerHTML = page.text;
    for (const p of root().querySelectorAll<HTMLElement>("[data-panel]")) p.hidden = p !== panel;
    panel.querySelector<HTMLElement>(".back")?.focus();
    window.scrollTo(0, 0);
  }

  private openFinding(i: number): void {
    const f = this.index?.s.findings[i];
    const j = f ? this.cards.indexOf(f) : -1;
    this.select("overview");
    const card = j === -1 ? null : root().querySelector(`[data-finding="${j}"]`)?.closest("details");
    if (!card) return;
    const folded = card.closest<HTMLElement>(".section-body");
    if (folded?.hidden) folded.closest(".section")?.querySelector<HTMLElement>(".section-toggle")?.click();
    (card as HTMLDetailsElement).open = true;
    card.scrollIntoView({ block: "start" });
  }
}
