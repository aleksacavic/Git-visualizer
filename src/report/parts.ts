// Small pieces both pages are made of: the top bar, a section, a stat tile, a badge, evidence lists.
import type { Evidence, Fact, Finding, Ref, Snapshot } from "../core/schema.ts";
import { ANALYSER_VERSION } from "../version.ts";
import { html, join, trusted, type Html, type Value } from "./html.ts";
import { MARK } from "./mark.ts";
import { RULE_TEXT, STATUS_TONE, STATUS_WORD, num } from "./labels.ts";

export type Tone = "ok" | "info" | "warn" | "fail" | "neutral";

export const badge = (text: string, tone: Tone) => html`<span class="badge badge-${tone}">${text}</span>`;

export function factsOf<K extends Fact["kind"]>(s: Snapshot, kind: K): Extract<Fact, { kind: K }>[] {
  return s.facts.filter((f): f is Extract<Fact, { kind: K }> => f.kind === kind);
}

export function topBar(title: string, nav: [string, string][]): Html {
  const links = nav.map(([id, text]) => html`<a href="#${id}">${text}</a>`);
  return html`<header class="top-bar"><div class="top-bar-inner">${trusted(MARK)}<span class="top-title">${title}</span><nav class="top-nav" aria-label="Sections">${links}</nav><div class="segmented" role="group" aria-label="Theme"><button type="button" data-theme-choice="system">Auto</button><button type="button" data-theme-choice="light">Light</button><button type="button" data-theme-choice="dark">Dark</button></div></div></header>`;
}

export function section(id: string, title: string, lead: Value, body: Value): Html {
  return html`<section class="section" id="${id}" aria-labelledby="${id}-h"><div class="section-head"><h2 id="${id}-h">${title}</h2>${lead ? html`<p class="lead">${lead}</p>` : ""}</div>${body}</section>`;
}

export function tile(label: string, value: string, sub: Value, extra: Value = ""): Html {
  return html`<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${extra}<div class="tile-sub">${sub}</div></div>`;
}

/** A thin two-part bar (spec: TS share), drawn as SVG so no inline style is needed. */
export function shareBar(part: number | null, label: string): Html {
  if (part === null) return html``;
  const w = Math.max(0, Math.min(100, part));
  return html`<svg class="share-bar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="${label}"><rect class="share-track" x="0" y="0" width="100" height="8" rx="4"/>${w > 0 ? html`<rect class="share-fill" x="0" y="0" width="${w}" height="8" rx="4"/>` : ""}</svg>`;
}

export function where(e: Evidence): string {
  if (e.line === undefined) return e.file;
  return e.endLine !== undefined && e.endLine !== e.line ? `${e.file}:${e.line}–${e.endLine}` : `${e.file}:${e.line}`;
}

const MAX_LIST = 50;

/** A list, cut at 50 items with a count of the rest: every long list on both pages goes through here. */
export function capped<T>(items: readonly T[], item: (x: T) => Html, cls = "paths"): Html {
  const more = items.length > MAX_LIST ? html`<li class="muted">and ${num(items.length - MAX_LIST)} more (all of them are in the snapshot)</li>` : "";
  return html`<ul class="${cls}">${items.slice(0, MAX_LIST).map(item)}${more}</ul>`;
}

/** A list of repository paths. */
export function pathList(items: string[], empty = "None."): Html {
  if (items.length === 0) return html`<p class="note">${empty}</p>`;
  return capped(items, (p) => html`<li><code>${p}</code></li>`);
}

function refText(r: Ref): string {
  return r.type === "file" ? r.path : r.id;
}

/**
 * One finding: its summary line, and on opening what it rests on and what UnderGit could not tell. `extra` goes first
 * in its body, `after` after why it matters (the viewer's "what to do" and "Copy as a prompt").
 */
export function findingCard(f: Finding, extra: Value = "", after: Value = ""): Html {
  const rule = RULE_TEXT[f.ruleId];
  const evidence = f.evidence.length
    ? html`<h4>Evidence</h4>${capped(f.evidence, (e) => html`<li><code>${where(e)}</code></li>`)}`
    : "";
  const unknowns = f.unknowns.length ? html`<h4>What UnderGit couldn't tell</h4>${capped(f.unknowns, (u) => html`<li>${u}</li>`, "plain")}` : "";
  const evidenceFiles = new Set(f.evidence.map((e) => e.file));
  const refs = f.refs.filter((r) => r.type !== "file" || !evidenceFiles.has(r.path));
  const related = refs.length ? html`<h4>Also involved</h4>${capped(refs, (r) => html`<li><code>${refText(r)}</code></li>`)}` : "";
  return html`<details class="finding"><summary><span class="finding-badge">${badge(STATUS_WORD[f.status], STATUS_TONE[f.status])}</span><span class="finding-main"><span class="finding-rule">${rule?.name ?? f.ruleId}</span><span class="finding-title">${f.title}</span></span><span class="finding-meta">${f.confidence} confidence</span></summary><div class="finding-body">${extra}${rule ? html`<p>${rule.why}</p>` : ""}${after}${evidence}${unknowns}${related}<p class="finding-id">Rule <code>${f.ruleId}</code> · id <code>${f.id}</code></p></div></details>`;
}

export function footer(s: Snapshot["analyser"], scannedAt: string): Html {
  return html`<footer class="footer"><p>Made by UnderGit ${ANALYSER_VERSION} (analyser ${s.version}, ruleset ${s.rulesetVersion}) from a scan at ${scannedAt}. UnderGit reads the repository as text: it never runs its code and sends nothing anywhere. This page fetches nothing either.</p></footer>`;
}

export const table = (head: Value[], rows: Html[], numeric: number[] = []): Html =>
  html`<div class="table-wrap"><table class="data"><thead><tr>${head.map((h, i) => html`<th${numeric.includes(i) ? html` class="num"` : ""}>${h}</th>`)}</tr></thead><tbody>${join(rows)}</tbody></table></div>`;

export const more = (summary: string, body: Value): Html => html`<details class="more"><summary>${summary}</summary><div class="more-body">${body}</div></details>`;
