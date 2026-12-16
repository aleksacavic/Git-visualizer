// The viewer's page per thing (docs/architecture.md §7): a file, a table, an edge function, a box of the map, built
// from the facts the snapshot already has, and the search index across them and the findings. Escaped by construction
// (the core's `html`). Things link to each other with buttons that carry a kind and an index (`file:12`), never a
// path or a name: no repository text goes into an attribute that the viewer acts on. Platform-free.
import type { Fact, Finding, Relationship, Snapshot } from "../../core/schema.ts";
import { html, type Html } from "../../report/html.ts";
import { CONTEXT_WORD, RULE_TEXT, STATUS_TONE, STATUS_WORD, byUrgency, num, plural, rlsLabel } from "../../report/labels.ts";
import { badge, factsOf, section, table } from "../../report/parts.ts";
import { accessesByTable } from "../../report/draw-report.ts";
import { TIERS, EDGE_WORD, type MapModel } from "../../report/draw-map.ts";

/** What a button opens: a thing's page, a finding (on the Overview tab), or a tab. */
export type Target = `file:${number}` | `table:${number}` | `function:${number}` | `box:${number}` | `finding:${number}` | "tab:supabase";

/** Lookups made once per snapshot. */
export type Index = {
  s: Snapshot;
  file: Map<string, number>;
  fact: Map<string, number>;
  findings: Finding[];
};

export function indexOf(s: Snapshot): Index {
  return {
    s,
    file: new Map(s.inventory.map((f, i) => [f.path, i])),
    fact: new Map(s.facts.map((f, i) => [f.id, i])),
    findings: s.findings,
  };
}

const open = (target: Target, label: Html | string) => html`<button type="button" class="link-button" data-open="${target}">${label}</button>`;

/** A path as a button to its file's page when the snapshot lists it, else as plain code. */
function fileButton(x: Index, path: string, line?: number): Html {
  const i = x.file.get(path);
  const text = line === undefined ? path : `${path}:${line}`;
  return i === undefined ? html`<code>${text}</code>` : open(`file:${i}`, html`<code>${text}</code>`);
}

function factButton(x: Index, id: string): Html {
  const i = x.fact.get(id);
  const f = i === undefined ? undefined : x.s.facts[i];
  if (!f || i === undefined) return html`<code>${id}</code>`;
  if (f.kind === "supabase.table") return open(`table:${i}`, html`Table <code>${f.data.schema}.${f.data.name}</code>`);
  if (f.kind === "supabase.edge-function") return open(`function:${i}`, html`Edge function <strong>${f.data.name}</strong>`);
  if (f.kind === "supabase.bucket") return html`Bucket <code>${f.data.name}</code>`;
  if (f.kind === "supabase.rpc") return html`RPC <code>${f.data.name}</code>`;
  return html`<code>${id}</code>`;
}

const list = (items: Html[], empty: string) =>
  items.length ? html`<ul class="paths">${items.slice(0, 200).map((i) => html`<li>${i}</li>`)}${items.length > 200 ? html`<li class="muted">and ${num(items.length - 200)} more</li>` : ""}</ul>` : html`<p class="note">${empty}</p>`;

function head(kind: string, title: Html | string, lead: Html | string): Html {
  return html`<div class="page-head"><button type="button" class="back" data-back="1">Back</button><p class="eyebrow">${kind}</p><h2>${title}</h2><p class="lead">${lead}</p></div>`;
}

function findingsAbout(x: Index, match: (f: Finding) => boolean): Html {
  const found = x.findings.map((f, i) => ({ f, i })).filter(({ f }) => match(f)).sort((a, b) => byUrgency(a.f, b.f));
  return list(found.map(({ f, i }) => html`${badge(STATUS_WORD[f.status], STATUS_TONE[f.status])} ${open(`finding:${i}`, html`${RULE_TEXT[f.ruleId]?.name ?? f.ruleId}: ${f.title}`)}`), "No finding.");
}

const KIND_WORD: Record<Relationship["kind"], string> = {
  imports: "imports", "invokes-function": "calls", "accesses-table": "uses", "accesses-bucket": "uses", "calls-rpc": "calls",
};

/** A file: what it imports, what imports it, where it runs, what it touches, and its findings. */
export function filePage(x: Index, i: number): Html {
  const f = x.s.inventory[i]!;
  const out = x.s.relationships.filter((r) => r.from.type === "file" && r.from.path === f.path);
  const into = x.s.relationships.filter((r) => r.kind === "imports" && r.to?.type === "file" && r.to.path === f.path && r.from.type === "file");
  const imports = out.filter((r) => r.kind === "imports").map((r) =>
    r.to?.type === "file" ? fileButton(x, r.to.path) : html`<code class="muted">${r.id.slice(r.id.indexOf(`:${f.path}:`) + f.path.length + 2)}</code> <span class="muted">(not followed)</span>`);
  const touches = out.filter((r) => r.kind !== "imports").map((r) =>
    html`${KIND_WORD[r.kind]} ${r.to?.type === "fact" ? factButton(x, r.to.id) : html`<span class="muted">something UnderGit couldn't name</span>`}${r.evidence[0]?.line ? html` <span class="muted">line ${r.evidence[0].line}</span>` : ""}`);
  const context = f.context ? CONTEXT_WORD[f.context] : "Not application code";
  return html`${head("File", html`<code>${f.path}</code>`, `${context} · ${f.category} · ${f.language} · ${plural(f.lines, "line")}${f.status === "ok" ? "" : ` · ${f.status}`}`)}
<div class="cols"><div><h3>Imports</h3>${list(imports, "Imports nothing UnderGit followed.")}</div><div><h3>Imported by</h3>${list(into.map((r) => fileButton(x, (r.from as { path: string }).path)), "Nothing imports it.")}</div></div>
<h3>Touches</h3>${list(touches, "No Supabase table, bucket, RPC or edge function.")}
<h3>Findings</h3>${findingsAbout(x, (g) => g.refs.some((r) => r.type === "file" && r.path === f.path) || g.evidence.some((e) => e.file === f.path))}`;
}

type Access = Extract<Fact, { kind: "supabase.table-access" }>;

/** A table: its RLS as the migrations declare it, who reads it and who writes it, from which side. */
export function tablePage(x: Index, i: number): Html {
  const t = x.s.facts[i] as Extract<Fact, { kind: "supabase.table" }>;
  const l = rlsLabel(t.data.rls);
  const accesses = accessesByTable(x.s).get(t.id) ?? [];
  const row = (a: Access) => html`<span class="ctx ctx-${a.data.context}">${CONTEXT_WORD[a.data.context]}</span> ${a.data.operation} ${a.evidence[0] ? fileButton(x, a.evidence[0].file, a.evidence[0].line) : ""}`;
  const reads = accesses.filter((a) => a.data.operation === "select").map(row);
  const writes = accesses.filter((a) => a.data.operation !== "select").map(row);
  return html`${head("Table", html`<code>${t.data.schema}.${t.data.name}</code>`, "RLS is read from the migrations only: what's set in the Supabase dashboard is invisible here.")}
<p>${badge(l.text, l.tone)} <span class="muted">${l.note}</span></p>
<div class="cols"><div><h3>Read by</h3>${list(reads, "Nothing reads it.")}</div><div><h3>Written by</h3>${list(writes, "Nothing writes it.")}</div></div>
<h3>Findings</h3>${findingsAbout(x, (g) => g.refs.some((r) => r.type === "fact" && r.id === t.id))}`;
}

/** An edge function: who calls it, its files, and what they touch. Which secrets it reads isn't in the snapshot. */
export function functionPage(x: Index, i: number): Html {
  const fn = x.s.facts[i] as Extract<Fact, { kind: "supabase.edge-function" }>;
  const callers = x.s.relationships.filter((r) => r.kind === "invokes-function" && r.to?.type === "fact" && r.to.id === fn.id && r.from.type === "file");
  const files = x.s.inventory.filter((f) => f.path.startsWith(`${fn.data.path}/`));
  const inside = new Set(files.map((f) => f.path));
  const touches = x.s.relationships.filter((r) => r.kind !== "imports" && r.from.type === "file" && inside.has(r.from.path) && r.to?.type === "fact");
  const seen = new Set<string>();
  const touched = touches.filter((r) => !seen.has((r.to as { id: string }).id) && seen.add((r.to as { id: string }).id)).map((r) => html`${KIND_WORD[r.kind]} ${factButton(x, (r.to as { id: string }).id)}`);
  return html`${head("Edge function", html`<strong>${fn.data.name}</strong>`, html`In <code>${fn.data.path}</code>. Which secrets it reads by name is not in the snapshot yet.`)}
<div class="cols"><div><h3>Called from</h3>${list(callers.map((r) => fileButton(x, (r.from as { path: string }).path, r.evidence[0]?.line)), "No call found in the code.")}</div><div><h3>Its files</h3>${list(files.map((f) => fileButton(x, f.path)), "No file found.")}</div></div>
<h3>Touches</h3>${list(touched, "No Supabase table, bucket, RPC or other function.")}`;
}

/** A box of the map: its files, or the table, bucket or function behind it, and its arrows. */
export function boxPage(x: Index, m: MapModel, i: number): Html {
  const n = m.nodes[i]!;
  const tier = TIERS.find((t) => t.key === n.tier)!;
  const name = (j: string) => m.nodes.find((o) => o.id === j)?.label ?? j;
  const arrows = (mine: "from" | "to") => m.edges.filter((e) => e[mine] === n.id).map((e) =>
    html`${plural(e.count, EDGE_WORD[e.kind][0], EDGE_WORD[e.kind][1])} ${mine === "from" ? "to" : "from"} <strong>${name(mine === "from" ? e.to : e.from)}</strong>`);
  const fact = n.id.startsWith("supabase:") ? x.fact.get(n.id.slice("supabase:".length)) : undefined;
  const fn = n.tier === "edge" ? factsOf(x.s, "supabase.edge-function").find((f) => `edge:${f.data.path}` === n.id) : undefined;
  const behind = fact !== undefined ? html`<p>${factButton(x, x.s.facts[fact]!.id)}</p>` : fn ? html`<p>${factButton(x, fn.id)}</p>` : "";
  return html`${head(tier.name, n.label, n.title === n.label ? tier.note : n.title)}${behind}
<div class="cols"><div><h3>Arrows out</h3>${list(arrows("from"), "None.")}</div><div><h3>Arrows in</h3>${list(arrows("to"), "None.")}</div></div>
${n.files?.length ? html`<h3>Files <span class="count">${num(n.files.length)}</span></h3>${list(n.files.map((p) => fileButton(x, p)), "")}` : ""}`;
}

/** The files tab: every file the snapshot lists, each a button to its page. */
export function filesTable(x: Index): Html {
  const rows = x.s.inventory.slice(0, 5000).map((f, i) => html`<tr><td>${open(`file:${i}`, html`<code>${f.path}</code>`)}</td><td>${f.category}</td><td>${f.context ? CONTEXT_WORD[f.context] : ""}</td><td class="num">${num(f.lines)}</td></tr>`);
  const more = x.s.inventory.length > 5000 ? html`<p class="note">and ${num(x.s.inventory.length - 5000)} more: use the search.</p>` : "";
  return section("files", "Files", "Every file the scan listed. Open one to see what it imports, what imports it and what it touches.",
    html`${table(["Path", "Kind", "Runs in", "Lines"], rows, [3])}${more}`);
}

export type Hit = { kind: string; label: string; target: Target };

/** Everything the search box finds: files, tables, edge functions, RPC functions and findings. */
export function searchIndex(x: Index): (Hit & { key: string })[] {
  const hits: (Hit & { key: string })[] = [];
  x.s.inventory.forEach((f, i) => hits.push({ kind: "File", label: f.path, target: `file:${i}`, key: f.path.toLowerCase() }));
  x.s.facts.forEach((f, i) => {
    if (f.kind === "supabase.table") hits.push({ kind: "Table", label: `${f.data.schema}.${f.data.name}`, target: `table:${i}`, key: `${f.data.schema}.${f.data.name}`.toLowerCase() });
    if (f.kind === "supabase.edge-function") hits.push({ kind: "Edge function", label: f.data.name, target: `function:${i}`, key: `${f.data.name} ${f.data.path}`.toLowerCase() });
    if (f.kind === "supabase.rpc") hits.push({ kind: "RPC", label: f.data.name, target: "tab:supabase", key: f.data.name.toLowerCase() });
  });
  x.findings.forEach((f, i) => {
    const name = RULE_TEXT[f.ruleId]?.name ?? f.ruleId;
    hits.push({ kind: "Finding", label: `${name}: ${f.title}`, target: `finding:${i}`, key: `${name} ${f.ruleId} ${f.title}`.toLowerCase() });
  });
  return hits;
}

export function search(hits: (Hit & { key: string })[], query: string, max = 30): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return hits.filter((h) => h.key.includes(q)).slice(0, max);
}
