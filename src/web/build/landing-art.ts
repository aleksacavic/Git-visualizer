// The landing page's pictures (D-33), written at build time from real data, never drawn by hand: the hero's map card
// (landing-sample.ts's map, its legend, its counts and its table), the report tour's small pictures (the sample's
// findings, tiers, tables and share of TypeScript; fixture 07's comparison of its two recorded versions), the coverage
// strip, the kinds of line and the RLS states as the report names them, and a small picture of the sample report's
// own map (fixture 02). Every text goes through the `html` template, so it is escaped as in every report.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Snapshot } from "../../core/schema.ts";
import { computeMetrics } from "../../core/analyse/metrics.ts";
import { compareSnapshots } from "../../core/compare/compare.ts";
import { FRAMEWORKS } from "../../core/analyse/packages.ts";
import { html, join as joinHtml, trusted, type Html } from "../../report/html.ts";
import { RULE_TEXT, STATUS_TONE, STATUS_WORD, byUrgency, num, plural, rlsLabel } from "../../report/labels.ts";
import { shareBar, where } from "../../report/parts.ts";
import { TIERS, buildMap, renderMap } from "../../report/draw-map.ts";
import { mapGeometry } from "../../report/map.ts";
import { KIND_WORDS, SAMPLE_PARTS, kindsOf, type HeroMap } from "./landing-sample.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const RECORDED = join(ROOT, "test", "golden", "recorded");
const readSnapshot = (p: string): Snapshot => JSON.parse(readFileSync(join(RECORDED, p), "utf8")) as Snapshot;

const fixtures = SAMPLE_PARTS.map((p) => p.fixture.slice(0, 2)).join(", ").replace(/, (\d+)$/, " and $1");

/** The hero's map card: what it is, the legend (each kind a switch), the map, the side panel, its counts, its table. */
export function heroFigure(m: HeroMap): Html {
  const legend = kindsOf(m.data).map((k) =>
    html`<button type="button" class="site-legend-item" data-kind="${k.kind}" aria-pressed="true" title="Show or hide the ${k.word}"><span class="swatch swatch-${k.kind}" aria-hidden="true"></span>${k.word}<b>${num(k.lines)}</b></button>`);
  const stats: [number, string][] = [[m.stats.tiers, "tiers"], [m.stats.boxes, "boxes"], [m.stats.lines, "lines"], [m.stats.links, "links"], [m.stats.attention, "findings to look at"]];
  return html`<figure class="site-map" id="hero-map" aria-labelledby="hero-map-caption">
<div class="site-map-bar">
<p class="site-map-name"><span class="site-map-chip">Sample</span><code>undergit-sample</code><span class="site-map-sub">fixtures ${fixtures}, scanned when this page was built</span></p>
<div class="site-legend" role="group" aria-label="Kinds of line: press one to show or hide it">${legend}</div>
</div>
<div class="site-map-stage">
<div class="site-map-scroll" id="hero-scroll">${trustedSvg(m.svg)}</div>
<aside class="site-map-panel" id="hero-panel" aria-labelledby="hero-panel-title" hidden></aside>
</div>
<div class="site-map-foot">
<dl class="site-map-stats">${stats.map(([n, w]) => html`<div><dt>${num(n)}</dt><dd>${w}</dd></div>`)}</dl>
<p class="site-map-hint" id="hero-hint">Hover or focus a box to light up its lines. Click a line, or a box, to see its links.</p>
</div>
<figcaption class="site-map-caption" id="hero-map-caption">A sample, not anyone's code: UnderGit's own map of three of its test fixtures (${fixtures}), read as one small monorepo by the same analysis your scans use. <a href="/sample/">Open a full sample report</a></figcaption>
<details class="more site-map-table"><summary>The map as a table</summary><div class="more-body">${trustedSvg(m.table)}</div></details>
</figure>`;
}

/**
 * Markup the core's renderer made (renderMap, renderMapTable), every repository text in it escaped there, with only
 * UnderGit's own markup added or renamed after (landing-sample.ts's ground, the thumbnail's marker ids).
 */
const trustedSvg = (text: string): Html => trusted(text);

/** Overview: the sample's findings that need attention, most urgent first, each with where it is. */
function overviewArt(s: Snapshot): Html {
  const rows = s.findings.filter((f) => f.status === "fail" || f.status === "warn").sort(byUrgency).slice(0, 4).map((f) =>
    html`<li class="site-art-row"><span class="badge badge-${STATUS_TONE[f.status]}">${STATUS_WORD[f.status]}</span><span class="site-art-text"><b>${RULE_TEXT[f.ruleId]?.name ?? f.ruleId}</b><code>${f.evidence[0] ? where(f.evidence[0]) : ""}</code></span></li>`);
  return html`<p class="site-art-title">Needs attention <span class="site-art-count">${num(rows.length)}</span></p><ul class="site-art-list">${rows}</ul>`;
}

/** Map: the five tiers as a strip, each with the sample's own boxes, the busiest first. */
function tierArt(m: HeroMap): Html {
  return html`<ol class="site-tiers">${TIERS.map((t) => {
    const boxes = m.model.nodes.filter((n) => n.tier === t.key && n.group === undefined).sort((a, b) => b.weight - a.weight).slice(0, 3);
    return html`<li class="site-tier site-tier-${t.key}"><b>${t.name}</b><small>${t.note}</small>${boxes.map((n) => html`<span class="site-tier-box">${n.label}</span>`)}</li>`;
  })}</ol><p class="site-art-kinds">${kindSwatches()}</p>`;
}

/** Supabase: the sample's tables with their row-level security as the migrations set it, then its buckets and RPC. */
function supabaseArt(s: Snapshot): Html {
  const rows: Html[] = [];
  for (const f of s.facts) {
    if (f.kind === "supabase.table") {
      const r = rlsLabel(f.data.rls);
      rows.push(html`<li class="site-art-row"><code>${f.data.schema}.${f.data.name}</code><span class="badge badge-${r.tone}">${r.text}</span></li>`);
    } else if (f.kind === "supabase.bucket") rows.push(html`<li class="site-art-row"><code>${f.data.name}</code><span class="badge badge-neutral">Storage bucket</span></li>`);
    else if (f.kind === "supabase.rpc") rows.push(html`<li class="site-art-row"><code>${f.data.name}()</code><span class="badge badge-neutral">RPC</span></li>`);
    else if (f.kind === "supabase.edge-function") rows.push(html`<li class="site-art-row"><code>${f.data.name}</code><span class="badge badge-neutral">Edge function</span></li>`);
  }
  return html`<ul class="site-art-list">${rows}</ul>`;
}

/** Code: the sample's share of TypeScript, by lines, its files and the frameworks its workspaces name. */
function codeArt(s: Snapshot): Html {
  const m = computeMetrics(s.inventory);
  const c = m.conversion;
  const names = [...new Set(s.facts.flatMap((f) => (f.kind === "framework" && FRAMEWORKS.has(f.data.name) ? [FRAMEWORKS.get(f.data.name)!] : [])))].sort();
  const share = c.tsShareOfLines ?? 0;
  return html`<p class="site-art-title">TypeScript, by lines <span class="site-art-figure">${String(share)}%</span></p>${shareBar(c.tsShareOfLines, `TypeScript: ${share}% of the lines`)}
<dl class="site-art-facts"><div><dt>${num(m.files)}</dt><dd>files</dd></div><div><dt>${num(m.lines)}</dt><dd>lines</dd></div><div><dt>${num(c.jsFiles)}</dt><dd>JavaScript files left</dd></div></dl>
<p class="site-chips">${names.map((n) => html`<span class="chip">${n}</span>`)}</p>`;
}

/** Compare: fixture 07's two recorded versions, compared by the core. */
function compareArt(): Html {
  const a = readSnapshot("fixture-07-two-versions/compare-commits/a.snapshot.json");
  const b = readSnapshot("fixture-07-two-versions/compare-commits/b.snapshot.json");
  const c = compareSnapshots(a, b);
  const sha = (x: string | null) => (x ?? "").slice(0, 7);
  const share = (x: number | null) => (x === null ? "none" : `${x}%`);
  const rows: Html[] = [
    html`<li class="site-art-row"><span class="badge badge-${c.compatibility.level === "green" ? "ok" : "warn"}">${c.compatibility.level === "green" ? "Comparable" : "Compare with care"}</span><code>${sha(c.a.commitSha)} → ${sha(c.b.commitSha)}</code></li>`,
    ...c.findings.new.slice(0, 1).map((f) => html`<li class="site-art-row"><span class="badge badge-warn">New</span><span class="site-art-text"><b>${RULE_TEXT[f.ruleId]?.name ?? f.ruleId}</b></span></li>`),
    ...c.findings.resolved.slice(0, 1).map((f) => html`<li class="site-art-row"><span class="badge badge-ok">Resolved</span><span class="site-art-text"><b>${RULE_TEXT[f.ruleId]?.name ?? f.ruleId}</b></span></li>`),
    ...c.files.converted.slice(0, 1).map((x) => html`<li class="site-art-row"><span class="badge badge-neutral">Converted</span><code>${x.from} → ${x.to}</code></li>`),
  ];
  const files = c.files.added.length + c.files.removed.length + c.files.modified.length + c.files.renamed.length;
  return html`<p class="site-art-title">TypeScript ${share(c.metrics.a.conversion.tsShareOfLines)} → ${share(c.metrics.b.conversion.tsShareOfLines)} <span class="site-art-count">${plural(files, "file")} changed</span></p><ul class="site-art-list">${rows}</ul>`;
}

/** The three kinds of line, in the map's colours and the report's words. */
export function kindSwatches(): Html {
  return joinHtml((["imports", "data", "invokes"] as const).map((k) => html`<span class="legend-item"><span class="swatch swatch-${k}" aria-hidden="true"></span>${KIND_WORDS[k]}</span>`));
}

/** Row-level security's states, as the report labels them (rlsLabel). */
export function rlsChips(): Html {
  const states = [{ enabled: "yes", policyCount: 2 }, { enabled: "yes", policyCount: 0 }, { enabled: "undeclared" }, { enabled: "no" }] as const;
  return joinHtml(states.map((r) => {
    const l = rlsLabel(r as never);
    return html`<span class="badge badge-${l.tone}">${l.text.replace(" (deny all)", "")}</span>`;
  }));
}

/** The sample report's own map (fixture 02, the snapshot /sample/ shows), small, as a picture. */
export function sampleThumb(): Html {
  const s = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
  const svg = renderMap(buildMap(s), mapGeometry()).text.replaceAll("gv-arrow-", "site-thumb-arrow-").replace(' role="img"', ' aria-hidden="true" focusable="false"');
  return html`<div class="site-thumb" aria-hidden="true"><div class="site-thumb-bar"><span class="site-lights"><i></i><i></i><i></i></span><span class="site-thumb-tabs"><b>Overview</b><b class="site-thumb-on">Map</b><b>Supabase</b><b>Code</b></span></div><div class="site-thumb-map">${trustedSvg(svg)}</div></div>`;
}

export type LandingArt = Record<"overview" | "tiers" | "supabase" | "code" | "compare", Html>;

export function tourArt(s: Snapshot, m: HeroMap): LandingArt {
  return { overview: overviewArt(s), tiers: tierArt(m), supabase: supabaseArt(s), code: codeArt(s), compare: compareArt() };
}
