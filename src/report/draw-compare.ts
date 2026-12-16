// compare.html (spec §7, §5): the compatibility banner, then what changed between two snapshots. Reads only the
// comparison, which compare.ts made from the two snapshots.
import type { Fact, Finding } from "../core/schema.ts";
import type { Comparison } from "../core/compare/compare.ts";
import { html, join, type Html, type Value } from "./html.ts";
import { CONTEXT_WORD, STATUS_TONE, STATUS_WORD, byUrgency, describeSource, num, pct, plural, rlsLabel } from "./labels.ts";
import { badge, capped, findingCard, footer, more, pathList, section, table, tile, topBar } from "./parts.ts";
import { page, type PageAssets } from "./shell.ts";

const BANNER = {
  green: { word: "Comparable", text: "Same repository, folder, options and UnderGit version: every difference below is a change in the code." },
  amber: { word: "Compare with care", text: "Some differences below may come from how the two scans were made rather than from the code:" },
  red: { word: "Different repositories", text: "These snapshots come from different repositories, so the differences below mean little:" },
} as const;
const BANNER_TONE = { green: "ok", amber: "warn", red: "fail" } as const;

/** One line of words for a fact, as the compare page lists it. */
export function factLine(f: Fact): Html {
  switch (f.kind) {
    case "dependency": return html`<code>${f.data.name}</code> <code class="muted">${f.data.version}</code>${f.data.dev ? html` <span class="muted">(development)</span>` : ""}${f.data.workspace !== "." ? html` <span class="muted">in ${f.data.workspace}</span>` : ""}`;
    case "framework": return html`<strong>${f.data.name}</strong> <code>${f.data.version}</code>${f.data.workspace !== "." ? html` <span class="muted">in ${f.data.workspace}</span>` : ""}`;
    case "test-file": return html`<code>${f.data.path}</code>`;
    case "deploy.docker": return html`Dockerfile <code>${f.data.path}</code>`;
    case "deploy.compose": return html`Compose file <code>${f.data.path}</code>`;
    case "deploy.ci": return html`CI (${f.data.provider}) <code>${f.data.path}</code>`;
    case "env.example": return html`Example environment <code>${f.data.path}</code>`;
    case "supabase.client": return html`Client in <code>${f.data.file}</code>, key ${f.data.keyKind.replace("_", " ")}`;
    case "supabase.table": {
      const l = rlsLabel(f.data.rls);
      const policies = f.data.rls.policyCount === null ? "" : ` · ${plural(f.data.rls.policyCount, "policy", "policies")}`;
      return html`Table <code>${f.data.schema}.${f.data.name}</code> ${badge(l.text, l.tone)}${policies}`;
    }
    case "supabase.bucket": return html`Bucket <code>${f.data.name}</code>`;
    case "supabase.edge-function": return html`Edge function <strong>${f.data.name}</strong> <code class="muted">${f.data.path}</code>`;
    case "supabase.rpc": return html`RPC <code>${f.data.name}</code>`;
    case "supabase.table-access": return html`<span class="ctx ctx-${f.data.context}">${CONTEXT_WORD[f.data.context]}</span> ${f.data.operation} on <code>${f.data.table}</code> <span class="muted">in <code>${f.evidence[0]?.file ?? ""}</code></span>`;
    case "supabase.bucket-access": return html`<span class="ctx ctx-${f.data.context}">${CONTEXT_WORD[f.data.context]}</span> ${f.data.operation} on bucket <code>${f.data.bucket}</code> <span class="muted">in <code>${f.evidence[0]?.file ?? ""}</code></span>`;
  }
}

const FIELD_WORD: Record<string, string> = {
  "rls.enabled": "RLS", "rls.policyCount": "policies", keyKind: "key", keyEvidence: "key told by", type: "kind", runner: "runner",
  declaredIn: "declared in", version: "version", dev: "development only", operation: "operation", context: "runs in", provider: "provider",
};

/** Every field of a fact's data that differs, in words, so a changed line always says what changed (spec §5). */
export function dataChanges(before: Fact, after: Fact): string[] {
  const flat = (o: unknown, at = ""): [string, string][] =>
    o !== null && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => flat(v, at ? `${at}.${k}` : k)) : [[at, o === null ? "none" : String(o)]];
  const a = new Map(flat(before.data)), b = flat(after.data);
  return b.filter(([k, v]) => a.get(k) !== v).map(([k, v]) => `${FIELD_WORD[k] ?? k}: ${a.get(k) ?? "none"} → ${v}`);
}

const GROUPS: { title: string; kinds: Fact["kind"][] }[] = [
  { title: "Supabase", kinds: ["supabase.table", "supabase.client", "supabase.edge-function", "supabase.rpc", "supabase.bucket", "supabase.table-access", "supabase.bucket-access"] },
  { title: "Frameworks and dependencies", kinds: ["framework", "dependency"] },
  { title: "Tests", kinds: ["test-file"] },
  { title: "Deploy and environment", kinds: ["deploy.docker", "deploy.compose", "deploy.ci", "env.example"] },
];

function factChanges(c: Comparison, kinds: Fact["kind"][]): Html | null {
  const pick = (fs: Fact[]) => fs.filter((f) => kinds.includes(f.kind));
  const added = pick(c.facts.added), removed = pick(c.facts.removed);
  const changed = c.facts.changed.filter((x) => kinds.includes(x.after.kind));
  if (!added.length && !removed.length && !changed.length) return null;
  const list = (fs: Fact[]) => html`<ul class="changes">${fs.map((f) => html`<li>${factLine(f)}</li>`)}</ul>`;
  return html`<div class="change-cols">
${added.length ? html`<div><h4>Added <span class="count">${num(added.length)}</span></h4>${list(added)}</div>` : ""}
${removed.length ? html`<div><h4>Removed <span class="count">${num(removed.length)}</span></h4>${list(removed)}</div>` : ""}
${changed.length ? html`<div><h4>Changed <span class="count">${num(changed.length)}</span></h4><ul class="changes">${changed.map((x) => html`<li>${factLine(x.before)}<span class="arrow" aria-label="became">→</span>${factLine(x.after)}<div class="cell-note">${dataChanges(x.before, x.after).join("; ")}</div></li>`)}</ul></div>` : ""}
</div>`;
}

/** What the viewer adds to the comparison's parts; the command line passes none. */
export type CompareOptions = { findingAfter?: (f: Finding) => Html };

/** The comparison's parts, each escaped by construction: the page puts them in order, the viewer puts them in tabs. */
export function compareParts(c: Comparison, o: CompareOptions = {}) {
  const g = c.findings;
  const f = c.files;
  const ma = c.metrics.a.conversion, mb = c.metrics.b.conversion;
  const banner = BANNER[c.compatibility.level];
  const name = c.b.repoName;
  const card = (x: Finding, extra: Value = "") => findingCard(x, extra, o.findingAfter ? o.findingAfter(x) : "");
  const tiles = html`<div class="tiles">
${tile("New findings", num(g.new.length), g.new.length ? `${num(g.new.filter((x) => x.status === "fail").length)} fail` : "nothing new flagged")}
${tile("Resolved", num(g.resolved.length), g.noLongerDetected.length ? `+ ${num(g.noLongerDetected.length)} no longer detected` : "findings fixed in B")}
${tile("Files changed", num(f.added.length + f.removed.length + f.modified.length + f.renamed.length + f.converted.length), `${num(f.added.length)} added · ${num(f.removed.length)} removed · ${num(f.modified.length)} modified · ${num(f.renamed.length)} renamed · ${num(f.converted.length)} converted`)}
${tile("TypeScript share", `${pct(ma.tsShareOfLines)} → ${pct(mb.tsShareOfLines)}`, "of application code lines")}
${tile("JS files remaining", `${num(ma.jsFiles)} → ${num(mb.jsFiles)}`, f.converted.length ? `${plural(f.converted.length, "file")} converted to TypeScript` : "none converted")}
</div>`;
  const findingSections = [
    g.new.length ? html`<h3>New <span class="count">${num(g.new.length)}</span></h3><div class="findings">${[...g.new].sort(byUrgency).map((x) => card(x))}</div>` : "",
    g.changed.length ? html`<h3>Changed status <span class="count">${num(g.changed.length)}</span></h3><div class="findings">${g.changed.map((x) => card(x.after, html`<p>${badge(STATUS_WORD[x.before.status], STATUS_TONE[x.before.status])} <span class="arrow" aria-label="became">→</span> ${badge(STATUS_WORD[x.after.status], STATUS_TONE[x.after.status])}</p>`))}</div>` : "",
    g.resolved.length ? html`<h3>Resolved <span class="count">${num(g.resolved.length)}</span></h3><p class="note">Gone from B, and B still analysed their files.</p><div class="findings">${[...g.resolved].sort(byUrgency).map((x) => card(x))}</div>` : "",
    g.noLongerDetected.length ? html`<h3>No longer detected <span class="count">${num(g.noLongerDetected.length)}</span></h3><p class="note">Gone from B, but one of their files was removed, couldn't be read or is out of scope, so UnderGit can't say they were fixed.</p><div class="findings">${[...g.noLongerDetected].sort(byUrgency).map((x) => card(x))}</div>` : "",
  ];
  const hasFindings = g.new.length + g.changed.length + g.resolved.length + g.noLongerDetected.length > 0;
  const groups = GROUPS.map((gr) => {
    const body = factChanges(c, gr.kinds);
    return body ? html`<h3>${gr.title}</h3>${body}` : "";
  });
  const fileList = (title: string, items: Html | null) => (items ? more(title, items) : "");
  const pairs = (xs: { from: string; to: string }[]) => capped(xs, (x) => html`<li><code>${x.from}</code> <span class="arrow" aria-label="became">→</span> <code>${x.to}</code></li>`);
  return {
    hero: html`<div class="hero"><p class="eyebrow">UnderGit compare</p><h1>${name}</h1><dl class="sides"><dt>A</dt><dd>${describeSource(c.a)} · scanned ${c.a.scannedAt}</dd><dt>B</dt><dd>${describeSource(c.b)} · scanned ${c.b.scannedAt}</dd></dl></div>`,
    banner: html`<div class="banner banner-${c.compatibility.level}" role="status">${badge(banner.word, BANNER_TONE[c.compatibility.level])}<div><p>${banner.text}</p>${c.compatibility.reasons.length ? html`<ul class="plain">${c.compatibility.reasons.map((r) => html`<li>${r}</li>`)}</ul>` : ""}</div></div>`,
    tiles,
    findings: section("findings", "Findings", "", hasFindings ? join(findingSections) : html`<p class="empty">No finding appeared, changed or went away.</p>`),
    changes: section("changes", "What changed", "", groups.some((x) => x !== "") ? join(groups) : html`<p class="empty">No change in frameworks, dependencies, tests, deploy files or Supabase.</p>`),
    files: section("files", "Files", "Renames are files whose content is exactly the same under a new name. A conversion is a JavaScript application file replaced by a TypeScript one with the same name.", html`
${fileList(`Added (${num(f.added.length)})`, f.added.length ? pathList(f.added) : null)}
${fileList(`Removed (${num(f.removed.length)})`, f.removed.length ? pathList(f.removed) : null)}
${fileList(`Modified (${num(f.modified.length)})`, f.modified.length ? pathList(f.modified) : null)}
${fileList(`Renamed (${num(f.renamed.length)})`, f.renamed.length ? pairs(f.renamed) : null)}
${fileList(`Converted to TypeScript (${num(f.converted.length)})`, f.converted.length ? pairs(f.converted) : null)}
${f.added.length + f.removed.length + f.modified.length + f.renamed.length + f.converted.length === 0 ? html`<p class="empty">No file changed.</p>` : ""}`),
    footer: footer(c.b.analyser, c.b.scannedAt),
  };
}

export function renderCompare(c: Comparison, assets: PageAssets): string {
  const p = compareParts(c);
  const name = c.b.repoName;
  const nav: [string, string][] = [["findings", "Findings"], ["changes", "Changes"], ["files", "Files"]];
  const body = html`${topBar(`${name}: compare`, nav)}
<main class="main">
${p.hero}
${p.banner}
${p.tiles}
${p.findings}
${p.changes}
${p.files}
</main>
${p.footer}`;
  return page(`${name}: UnderGit compare`, body, assets);
}
