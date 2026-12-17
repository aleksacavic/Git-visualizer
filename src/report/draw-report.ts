// report.html (spec §7): the overview of one snapshot. Reads only the snapshot; every number comes from the snapshot
// or from computeMetrics, the one owner of the inventory's numbers.
import type { Category, Context, Finding, Snapshot } from "../core/schema.ts";
import { computeMetrics, isConversionEligible } from "../core/analyse/metrics.ts";
import { html, join, type Html } from "./html.ts";
import { CONTEXT_WORD, LIMITATION_TEXT, byUrgency, describeSource, num, pct, plural, rlsLabel } from "./labels.ts";
import { buildMap, renderMap, renderMapTable, type MapGeometry } from "./draw-map.ts";
import { badge, capped, factsOf, findingCard, footer, more, pathList, section, shareBar, table, tile, topBar, where } from "./parts.ts";
import { page, type PageAssets } from "./shell.ts";

/** What the report needs besides the snapshot, prepared by the platform: the page's assets and the map's geometry. */
export type ReportAssets = { page: PageAssets; map: MapGeometry };

const CATEGORY_WORD: Record<Category, string> = {
  source: "Application code", test: "Tests", generated: "Generated", config: "Config", asset: "Assets", vendored: "Vendored", tooling: "Tooling (scripts, tools, docs)", other: "Other",
};

/** What the viewer adds to the report's parts; the command line passes none. */
export type ReportOptions = { findingAfter?: (f: Finding) => Html; indexedMap?: boolean };

/** The report's parts, each escaped by construction: the page puts them in order, the viewer puts them in tabs. */
export function reportParts(s: Snapshot, geometry: MapGeometry, o: ReportOptions = {}) {
  const m = computeMetrics(s.inventory);
  const findings = [...s.findings].sort(byUrgency);
  const attention = findings.filter((f) => f.status === "fail" || f.status === "warn" || f.status === "unknown");
  const tables = factsOf(s, "supabase.table");
  const byTable = accessesByTable(s);
  const browserTables = tables.filter((t) => (byTable.get(t.id) ?? []).some((a) => a.data.context === "browser" || a.data.context === "shared"));
  const tests = factsOf(s, "test-file");
  const frameworks = factsOf(s, "framework");
  const c = m.conversion;

  const fails = attention.filter((f) => f.status === "fail").length, warns = attention.filter((f) => f.status === "warn").length;
  const tiles = html`<div class="tiles">
${tile("Needs attention", num(attention.length), attention.length ? `${num(fails)} fail · ${num(warns)} warning · ${num(attention.length - fails - warns)} unknown` : "Nothing flagged")}
${tile("TypeScript share", pct(c.tsShareOfLines), `of application code lines; ${pct(c.tsShareOfFiles)} of files`, shareBar(c.tsShareOfLines, `TypeScript is ${pct(c.tsShareOfLines)} of application code lines`))}
${tile("JS files remaining", num(c.jsFiles), c.jsFiles ? "application files still in JavaScript" : "none: all application code is TypeScript")}
${tile("Files", num(m.files), `${num(m.byCategory.source.files)} application · ${num(m.byCategory.test.files)} test · ${num(m.byCategory.config.files)} config`)}
${tile("Supabase tables", num(tables.length), tables.length ? `${num(browserTables.length)} used from browser code` : "none found")}
${tile("Test files", num(tests.length), tests.length ? `${num(tests.filter((t) => t.data.type === "e2e").length)} end-to-end` : "none found")}
</div>`;
  const card = (f: Finding) => findingCard(f, "", o.findingAfter ? o.findingAfter(f) : "");
  return {
    attentionFindings: attention,
    hero: html`<div class="hero"><p class="eyebrow">UnderGit report</p><h1>${s.source.repoName}</h1><p class="hero-source">${describeSource(s.source)} · scanned ${s.source.scannedAt}</p><p class="hero-summary">${summary(s, m.files, c.tsShareOfLines, frameworks.map((f) => f.data.name), attention.length)}</p></div>`,
    tiles,
    attention: section("attention", "Needs attention", attention.length ? "Most serious first. Open one to see the evidence and what UnderGit couldn't tell." : "", attention.length ? html`<div class="findings">${attention.map(card)}</div>` : html`<p class="empty">No findings. UnderGit checks only the rules listed in its spec, so this is not a clean bill of health.</p>`),
    map: mapSection(s, geometry, o.indexedMap ?? false),
    supabase: supabaseSection(s),
    code: codeSection(s, m),
    deps: depsSection(s),
    tests: testsSection(s),
    deploy: deploySection(s),
    unseen: unseenSection(s),
    footer: footer(s.analyser, s.source.scannedAt),
  };
}

export function renderReport(s: Snapshot, assets: ReportAssets): string {
  const p = reportParts(s, assets.map);
  const nav: [string, string][] = [["attention", "Attention"], ["map", "Map"], ["supabase", "Supabase"], ["code", "Code"], ["deps", "Dependencies"], ["tests", "Tests"], ["deploy", "Deploy"], ["unseen", "Not seen"]];
  const body = html`${topBar(s.source.repoName, nav)}
<main class="main">
${p.hero}
${p.tiles}
${p.attention}
${p.map}
${p.supabase}
${p.code}
${p.deps}
${p.tests}
${p.deploy}
${p.unseen}
</main>
${p.footer}`;
  return page(`${s.source.repoName}: UnderGit report`, body, assets.page);
}

function summary(s: Snapshot, files: number, tsShare: number | null, frameworks: string[], attention: number): string {
  const fw = [...new Set(frameworks)].sort();
  const what = fw.length ? `A ${fw.slice(0, 4).join(" + ")} project` : "A project";
  const ts = tsShare === null ? "" : `, ${pct(tsShare)} TypeScript by lines`;
  const sb = factsOf(s, "supabase.client").length ? " It talks to Supabase." : "";
  const att = attention ? ` ${plural(attention, "thing needs", "things need")} attention.` : " Nothing is flagged.";
  return `${what} with ${plural(files, "file")}${ts}.${sb}${att}`;
}

function mapSection(s: Snapshot, geometry: MapGeometry, indexed: boolean): Html {
  const model = buildMap(s);
  const off = model.offMap ? html` ${plural(model.offMap, "application file")} whose context UnderGit couldn't tell ${model.offMap === 1 ? "is" : "are"} not drawn.` : "";
  return section("map", "How the code connects", html`Each box is a folder; arrows carry how many imports or calls cross from one layer to another (imports inside a layer are not drawn). ${indexed ? "A line, its count, a tier's name and each kind in the legend can be clicked." : "Hover an arrow or a box for details."}${off}`,
    html`<div class="card map-card"><div class="map-legend"><span class="legend-item"><span class="swatch swatch-imports"></span>imports</span><span class="legend-item"><span class="swatch swatch-data"></span>Supabase calls (tables, buckets, RPC)</span><span class="legend-item"><span class="swatch swatch-invokes"></span>edge function calls</span></div><div class="map-scroll">${renderMap(model, geometry, indexed)}</div></div>${more("The map as a table", renderMapTable(model))}`);
}

type Access = Extract<Snapshot["facts"][number], { kind: "supabase.table-access" }>;

/**
 * Each table's accesses. An access names its table as schema.name; which project's table that is comes from the
 * accesses-table relationship of the same file (one database per supabase/ folder, spec §4).
 */
export function accessesByTable(s: Snapshot): Map<string, Access[]> {
  const tableOf = new Map<string, string>();
  const facts = new Map(s.facts.map((f) => [f.id, f]));
  for (const r of s.relationships) {
    if (r.kind !== "accesses-table" || r.from.type !== "file" || r.to?.type !== "fact") continue;
    const t = facts.get(r.to.id);
    if (t?.kind === "supabase.table") tableOf.set(`${r.from.path}\u0000${t.data.schema}.${t.data.name}`, t.id);
  }
  const out = new Map<string, Access[]>();
  for (const a of factsOf(s, "supabase.table-access")) {
    const id = tableOf.get(`${a.evidence[0]?.file ?? ""}\u0000${a.data.table}`);
    if (id) out.set(id, [...(out.get(id) ?? []), a]);
  }
  return out;
}

/** The supabase/ folder a table belongs to, from its id (spec §3.2): `supabase` for the one at the top. */
export function projectOf(tableId: string): string {
  return /^supabase\.table:(.*\/supabase):/.exec(tableId)?.[1] ?? "supabase";
}

function contextsOf(accesses: { data: { context: Context; operation: string } }[]): Html {
  const by = new Map<Context, Set<string>>();
  for (const a of accesses) by.set(a.data.context, (by.get(a.data.context) ?? new Set()).add(a.data.operation));
  const order: Context[] = ["browser", "shared", "server", "edge", "unknown"];
  const parts = order.filter((c) => by.has(c)).map((c) => html`<span class="ctx ctx-${c}">${CONTEXT_WORD[c]}</span> <span class="muted">${[...by.get(c)!].sort().join(", ")}</span>`);
  return parts.length ? join(parts, html`<br>`) : html`<span class="muted">not called from the code</span>`;
}

function supabaseSection(s: Snapshot): Html {
  const tables = factsOf(s, "supabase.table");
  const clients = factsOf(s, "supabase.client");
  const fns = factsOf(s, "supabase.edge-function");
  const rpcs = factsOf(s, "supabase.rpc");
  const buckets = factsOf(s, "supabase.bucket");
  if (!tables.length && !clients.length && !fns.length && !rpcs.length && !buckets.length)
    return section("supabase", "Supabase", "", html`<p class="empty">UnderGit found no Supabase client, table or function here.</p>`);
  const byTable = accessesByTable(s);
  const projects = new Set(tables.map((t) => projectOf(t.id)));
  const tableRows = tables.map((t) => {
    const l = rlsLabel(t.data.rls);
    const key = `${t.data.schema}.${t.data.name}`;
    return html`<tr><td><code>${key}</code>${projects.size > 1 ? html`<div class="cell-note">in <code>${projectOf(t.id)}</code></div>` : ""}</td><td>${badge(l.text, l.tone)}<div class="cell-note">${l.note}</div></td><td class="num">${t.data.rls.policyCount === null ? "?" : num(t.data.rls.policyCount)}</td><td>${contextsOf(byTable.get(t.id) ?? [])}</td></tr>`;
  });
  const KEY_WORD = { publishable: "Publishable", anon: "Anon (public)", secret: "Secret", service_role: "Service role", unknown: "Unknown" } as const;
  const KEY_TONE = { publishable: "ok", anon: "ok", secret: "warn", service_role: "warn", unknown: "neutral" } as const;
  const EVIDENCE_WORD = { "literal-prefix": "a key written in the code (its value is never stored)", "env-name": "the name of the variable that holds it", unknown: "not told" } as const;
  const clientRows = clients.map((c) => html`<tr><td><code>${where(c.evidence[0] ?? { file: c.data.file })}</code></td><td>${badge(KEY_WORD[c.data.keyKind], KEY_TONE[c.data.keyKind])}</td><td>${EVIDENCE_WORD[c.data.keyEvidence]}</td></tr>`);
  return section("supabase", "Supabase", "Tables come from the migrations and the code. RLS is read from the migrations only: what's set in the dashboard is invisible here.", html`
${tables.length ? html`<h3>Tables</h3>${table(["Table", "Row level security", "Policies", "Used from"], tableRows, [2])}` : ""}
${clients.length ? html`<h3>Clients</h3>${table(["Created at", "Key", "Told by"], clientRows)}` : ""}
<div class="cols">
${fns.length ? html`<div><h3>Edge functions</h3><ul class="paths">${fns.map((f) => html`<li><strong>${f.data.name}</strong> <code class="muted">${f.data.path}</code></li>`)}</ul></div>` : ""}
${rpcs.length ? html`<div><h3>RPC functions</h3><ul class="paths">${rpcs.map((r) => html`<li><code>${r.data.name}</code> <span class="muted">${r.data.declaredIn ? html`declared in <code>${r.data.declaredIn}</code>` : "not declared in a migration"}</span></li>`)}</ul></div>` : ""}
${buckets.length ? html`<div><h3>Storage buckets</h3><ul class="paths">${buckets.map((b) => html`<li><code>${b.data.name}</code></li>`)}</ul></div>` : ""}
</div>`);
}

function codeSection(s: Snapshot, m: ReturnType<typeof computeMetrics>): Html {
  const cats = (Object.keys(m.byCategory) as Category[]).filter((k) => m.byCategory[k].files > 0);
  const rows = cats.map((k) => html`<tr><td>${CATEGORY_WORD[k]}</td><td class="num">${num(m.byCategory[k].files)}</td><td class="num">${num(m.byCategory[k].lines)}</td></tr>`);
  const contexts = new Map<Context, number>();
  for (const f of s.inventory) if (isConversionEligible(f) && f.context) contexts.set(f.context, (contexts.get(f.context) ?? 0) + 1);
  const ctxRows = (["browser", "shared", "server", "edge", "unknown"] as Context[]).filter((k) => contexts.has(k)).map((k) => html`<tr><td><span class="ctx ctx-${k}">${CONTEXT_WORD[k]}</span></td><td class="num">${num(contexts.get(k)!)}</td></tr>`);
  const c = m.conversion;
  const large = s.findings.filter((f) => f.ruleId === "LARGE-FILE").length;
  return section("code", "What's in the code", html`TypeScript share counts application code only: <code>.ts/.tsx/.mts/.cts</code> against <code>.js/.jsx/.mjs/.cjs</code>, leaving out <code>.d.ts</code>, generated, vendored, test, config and tooling (<code>scripts/</code>, <code>tools/</code>, <code>docs/</code>) files.`, html`
<div class="cols">
<div><h3>Files by kind</h3>${table(["Kind", "Files", "Lines"], rows, [1, 2])}</div>
<div><h3>Where application code runs</h3>${ctxRows.length ? table(["Context", "Files"], ctxRows, [1]) : html`<p class="note">No application code found.</p>`}</div>
<div><h3>TypeScript conversion</h3><dl class="facts"><dt>By lines</dt><dd>${pct(c.tsShareOfLines)} <span class="muted">(${num(c.tsLines)} TS, ${num(c.jsLines)} JS)</span></dd><dt>By files</dt><dd>${pct(c.tsShareOfFiles)} <span class="muted">(${num(c.tsFiles)} TS, ${num(c.jsFiles)} JS)</span></dd>${c.uncountedFiles ? html`<dt>Not counted</dt><dd>${plural(c.uncountedFiles, "file")} too large or unreadable</dd>` : ""}<dt>Large files</dt><dd>${num(large)}</dd></dl></div>
</div>
${c.jsRemaining.length ? more(`The ${plural(c.jsRemaining.length, "JavaScript file")} left`, pathList(c.jsRemaining)) : ""}`);
}

function depsSection(s: Snapshot): Html {
  const fw = factsOf(s, "framework");
  const deps = factsOf(s, "dependency");
  const ws = (w: string) => (w === "." ? "root" : w);
  const chips = fw.map((f) => html`<li class="chip">${f.data.name} <span class="muted">${f.data.version}</span>${fw.some((g) => g.data.workspace !== f.data.workspace) ? html` <span class="muted">· ${ws(f.data.workspace)}</span>` : ""}</li>`);
  const rows = deps.map((d) => html`<tr><td><code>${d.data.name}</code></td><td><code>${d.data.version}</code></td><td>${d.data.dev ? "development" : "runtime"}</td><td>${ws(d.data.workspace)}</td></tr>`);
  return section("deps", "Frameworks and dependencies", "Direct dependencies from each package.json. Versions are as written there, not what is installed.",
    html`${chips.length ? html`<ul class="chips">${chips}</ul>` : html`<p class="note">No known framework found.</p>`}${deps.length ? more(`All ${plural(deps.length, "direct dependency", "direct dependencies")}`, table(["Package", "Version", "Kind", "Workspace"], rows)) : ""}`);
}

function testsSection(s: Snapshot): Html {
  const tests = factsOf(s, "test-file");
  if (!tests.length) return section("tests", "Tests", "", html`<p class="empty">No test files found.</p>`);
  const by = new Map<string, number>();
  for (const t of tests) {
    const k = `${t.data.type === "e2e" ? "End-to-end" : t.data.type === "unit" ? "Unit" : "Unknown kind"} · ${t.data.runner ?? "runner unknown"}`;
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  const rows = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, n]) => html`<tr><td>${k}</td><td class="num">${num(n)}</td></tr>`);
  return section("tests", "Tests", "Test files found by name and folder. UnderGit doesn't run them, so it can't say whether they pass.",
    html`${table(["Kind · runner", "Files"], rows, [1])}${more(`The ${plural(tests.length, "test file")}`, pathList(tests.map((t) => t.data.path)))}`);
}

function deploySection(s: Snapshot): Html {
  const items: Html[] = [
    ...factsOf(s, "deploy.docker").map((f) => html`<li>Dockerfile <code>${f.data.path}</code></li>`),
    ...factsOf(s, "deploy.compose").map((f) => html`<li>Compose file <code>${f.data.path}</code></li>`),
    ...factsOf(s, "deploy.ci").map((f) => html`<li>CI (${f.data.provider}) <code>${f.data.path}</code></li>`),
    ...factsOf(s, "env.example").map((f) => html`<li>Example environment <code>${f.data.path}</code></li>`),
  ];
  return section("deploy", "Deploy and environment", "", items.length ? html`<ul class="paths">${items}</ul>` : html`<p class="empty">No Dockerfile, CI workflow or example environment file found.</p>`);
}

function unseenSection(s: Snapshot): Html {
  const rows = s.limitations.map((l) => html`<tr><td>${LIMITATION_TEXT[l.kind]}</td><td class="num">${num(l.count)}</td><td>${l.examples.length ? html`<ul class="paths">${l.examples.map((e) => html`<li><code>${e}</code></li>`)}</ul>` : ""}</td></tr>`);
  const unresolved = s.relationships.filter((r) => r.certainty === "unresolved" && r.from.type === "file");
  const unknownCtx = s.inventory.filter((f) => isConversionEligible(f) && f.context === "unknown").map((f) => f.path);
  const KIND = { imports: "import", "invokes-function": "edge function call", "accesses-table": "table call", "accesses-bucket": "bucket call", "calls-rpc": "RPC call" } as const;
  // An unresolved relationship's id ends with what couldn't be followed: the specifier, or <dynamic> (spec §4).
  const what = (r: Snapshot["relationships"][number]) => {
    const from = r.from.type === "file" ? r.from.path : "";
    const i = r.id.indexOf(`:${from}:`);
    return i === -1 ? r.id : r.id.slice(i + from.length + 2);
  };
  const unresolvedRows = unresolved.map((r) => html`<li>${KIND[r.kind]} <code>${what(r)}</code> <span class="muted">in <code>${r.evidence[0] ? where(r.evidence[0]) : (r.from as { path: string }).path}</code></span></li>`);
  return section("unseen", "What the analyser couldn't see", "Everything above is only as complete as what UnderGit could read. These are the gaps it knows about.", html`
${rows.length ? table(["Files that", "Count", "Examples"], rows, [1]) : html`<p class="note">Every file was read.</p>`}
<ul class="plain gaps">
<li>${plural(unresolved.length, "import or call", "imports and calls")} UnderGit couldn't follow to a file or a table.</li>
<li>${plural(unknownCtx.length, "application file")} whose context (browser, server or edge) couldn't be told.</li>
<li>RLS set in the Supabase dashboard, environment values, and anything that happens only at run time are never visible to a scan.</li>
</ul>
${unresolved.length ? more("The imports and calls UnderGit couldn't follow", capped(unresolvedRows, (x) => x)) : ""}
${unknownCtx.length ? more("The application files of unknown context", pathList(unknownCtx)) : ""}`);
}
