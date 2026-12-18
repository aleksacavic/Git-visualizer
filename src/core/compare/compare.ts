// `undergit compare`: two snapshots in, one comparison out (spec §5). Reads only snapshots, never the repository.
import type { Fact, FileEntry, Finding, Snapshot } from "../schema.ts";
import { leftOutShown } from "../analyse/limitations.ts";
import { computeMetrics, isConversionEligible, type Metrics } from "../analyse/metrics.ts";
import { JS_LANGS, TS_LANGS } from "../analyse/classify.ts";

export type Compatibility = { level: "green" | "amber" | "red"; reasons: string[] };

export type Comparison = {
  compatibility: Compatibility;
  a: Snapshot["source"] & { analyser: Snapshot["analyser"] };
  b: Snapshot["source"] & { analyser: Snapshot["analyser"] };
  files: {
    added: string[];
    removed: string[];
    modified: string[];
    renamed: { from: string; to: string }[];
    converted: { from: string; to: string }[];
  };
  metrics: { a: Metrics; b: Metrics };
  facts: { added: Fact[]; removed: Fact[]; changed: { before: Fact; after: Fact }[] };
  findings: {
    new: Finding[];
    resolved: Finding[];
    noLongerDetected: Finding[];
    changed: { before: Finding; after: Finding }[];
  };
};

/**
 * How many files changed between A and B, as every page says it (spec §7: "files changed counts conversions"): added,
 * removed, modified, renamed and converted. One owner for the report, the viewer and the landing page (Codex BR-21).
 */
export const filesChanged = (f: Comparison["files"]): number =>
  f.added.length + f.removed.length + f.modified.length + f.renamed.length + f.converted.length;

export function compatibilityOf(a: Snapshot, b: Snapshot): Compatibility {
  if (a.source.repoId !== null && b.source.repoId !== null && a.source.repoId !== b.source.repoId)
    return { level: "red", reasons: ["The two snapshots come from different repositories (their first commits differ)."] };
  const reasons: string[] = [];
  if (a.source.repoId === null || b.source.repoId === null)
    reasons.push("The first commit of one side couldn't be established (a shallow clone, or a history too long to check), so UnderGit can't confirm both sides are the same repository.");
  if (a.analyser.version !== b.analyser.version)
    reasons.push(`Made by different UnderGit versions (${a.analyser.version} vs ${b.analyser.version}).`);
  if (a.analyser.rulesetVersion !== b.analyser.rulesetVersion)
    reasons.push(`Made with different rulesets (${a.analyser.rulesetVersion} vs ${b.analyser.rulesetVersion}): a finding may change because a rule changed.`);
  if (a.source.scope !== b.source.scope) reasons.push(`Different scopes ("${a.source.scope}" vs "${b.source.scope}").`);
  else if (a.source.configHash !== b.source.configHash) reasons.push(optionsReason(a, b));
  if (a.source.mode !== b.source.mode) reasons.push("One is a commit, the other the working tree.");
  return { level: reasons.length ? "amber" : "green", reasons };
}

const PREFERRED: Record<string, string> = { js: "ts", jsx: "tsx", mjs: "mts", cjs: "cts" };
const extOf = (p: string) => (/\.([^./]+)$/.exec(p)?.[1] ?? "").toLowerCase();
const stem = (p: string) => p.replace(/\.[^./]+$/, "");
const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Why two scans' options differ, from what the snapshots themselves say, so it holds for a downloaded and reloaded
 * snapshot and in the command line (docs/architecture.md §24.6, Codex SR-6). When either side names a left-out folder
 * (an `excluded` example ending in "/"), that is said, with the other options that may also differ. Otherwise nothing
 * in the snapshots says which option differs (a left-out folder absent from the commit, or outside the scope, leaves
 * no example; size limits leave none either), so the reason names none.
 */
function optionsReason(a: Snapshot, b: Snapshot): string {
  return leftOutShown(a.limitations).length || leftOutShown(b.limitations).length
    ? "Different scan options (folders left out, size limits or untracked files)."
    : "Different scan options.";
}

export function compareSnapshots(a: Snapshot, b: Snapshot): Comparison {
  const A = new Map(a.inventory.map((f) => [f.path, f]));
  const B = new Map(b.inventory.map((f) => [f.path, f]));
  let removed = a.inventory.filter((f) => !B.has(f.path)).map((f) => f.path);
  let added = b.inventory.filter((f) => !A.has(f.path)).map((f) => f.path);
  const modified = b.inventory.filter((f) => A.has(f.path) && changed(A.get(f.path)!, f)).map((f) => f.path);

  // Renames first: a removed and an added file with exactly the same content. Empty files are never paired.
  const renamed: { from: string; to: string }[] = [];
  const removedByHash = new Map<string, string[]>();
  for (const p of removed) {
    const f = A.get(p)!;
    if (f.contentHash && f.bytes > 0) removedByHash.set(f.contentHash, [...(removedByHash.get(f.contentHash) ?? []), p]);
  }
  for (const p of added) {
    const f = B.get(p)!;
    const from = f.contentHash && f.bytes > 0 ? removedByHash.get(f.contentHash)?.shift() : undefined;
    if (from) renamed.push({ from, to: p });
  }
  const renFrom = new Set(renamed.map((r) => r.from));
  const renTo = new Set(renamed.map((r) => r.to));
  removed = removed.filter((p) => !renFrom.has(p));
  added = added.filter((p) => !renTo.has(p));

  // Then JS → TS conversions, by the metric's own definition (isConversionEligible): a JS application file gone and
  // a TS application file with the same path stem new. A .jsx prefers a .tsx, a .js a .ts, and so on.
  const converted: { from: string; to: string }[] = [];
  const addedByStem = new Map<string, string[]>();
  for (const p of added) {
    const f = B.get(p)!;
    if (isConversionEligible(f) && TS_LANGS.has(f.language)) addedByStem.set(stem(p), [...(addedByStem.get(stem(p)) ?? []), p]);
  }
  for (const p of removed) {
    const f = A.get(p)!;
    if (!isConversionEligible(f) || !JS_LANGS.has(f.language)) continue;
    const options = addedByStem.get(stem(p));
    if (!options?.length) continue;
    const want = PREFERRED[extOf(p)];
    const pick = options.find((o) => extOf(o) === want) ?? [...options].sort(byPath)[0]!;
    options.splice(options.indexOf(pick), 1);
    converted.push({ from: p, to: pick });
  }
  const convFrom = new Set(converted.map((c) => c.from));
  const convTo = new Set(converted.map((c) => c.to));
  removed = removed.filter((p) => !convFrom.has(p));
  added = added.filter((p) => !convTo.has(p));

  return {
    compatibility: compatibilityOf(a, b),
    a: { ...a.source, analyser: a.analyser },
    b: { ...b.source, analyser: b.analyser },
    files: {
      added: added.sort(byPath),
      removed: removed.sort(byPath),
      modified: modified.sort(byPath),
      renamed: renamed.sort((x, y) => byPath(x.to, y.to)),
      converted: converted.sort((x, y) => byPath(x.to, y.to)),
    },
    metrics: { a: computeMetrics(a.inventory), b: computeMetrics(b.inventory) },
    facts: diffFacts(a.facts, b.facts),
    findings: diffFindings(a, b),
  };
}

function changed(x: FileEntry, y: FileEntry): boolean {
  if (x.contentHash && y.contentHash) return x.contentHash !== y.contentHash;
  return x.bytes !== y.bytes;
}

const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, (val as Record<string, unknown>)[k]]))
      : val,
  );

/** Facts are matched by their stable id; a fact has changed when its data changed (evidence lines moving does not count). */
function diffFacts(a: Fact[], b: Fact[]): Comparison["facts"] {
  const A = new Map(a.map((f) => [f.id, f]));
  const B = new Map(b.map((f) => [f.id, f]));
  return {
    added: b.filter((f) => !A.has(f.id)),
    removed: a.filter((f) => !B.has(f.id)),
    changed: b.filter((f) => A.has(f.id) && canonical(A.get(f.id)!.data) !== canonical(f.data)).map((f) => ({ before: A.get(f.id)!, after: f })),
  };
}

/**
 * A finding that is gone counts as resolved only when every file it rests on was still analysed in the later
 * snapshot. Otherwise it is "no longer detected" (spec §5; AGENTS.md P1). A code file rests on its own content and on
 * the nearest tsconfig/jsconfig and package.json above it, which decide how its imports resolve and where it runs.
 */
function diffFindings(a: Snapshot, b: Snapshot): Comparison["findings"] {
  const A = new Map(a.findings.map((f) => [f.id, f]));
  const B = new Map(b.findings.map((f) => [f.id, f]));
  const analysedInB = new Set(b.inventory.filter((f) => f.status === "ok").map((f) => f.path));
  const inventoryB = new Map(b.inventory.map((f) => [f.path, f]));
  const factsA = new Map(a.facts.map((f) => [f.id, f]));
  const resolved: Finding[] = [];
  const noLongerDetected: Finding[] = [];
  // A file outside the later scan's scope (a migration, read for RLS) was never going to be in its inventory; what it
  // says shows in the finding itself (an unreadable migration makes RLS unknown, which keeps the finding).
  const scope = b.source.scope;
  const inScope = (p: string) => scope === "." || p.startsWith(scope + "/");
  for (const f of a.findings) {
    if (B.has(f.id)) continue;
    const files = new Set([...filesOf(f, factsA)].filter(inScope));
    const configs = [...files].flatMap((p) => governingConfigs(p, inventoryB));
    const ok = files.size > 0 && [...files].every((p) => analysedInB.has(p)) && configs.every((c) => c.status === "ok");
    (ok ? resolved : noLongerDetected).push(f);
  }
  return {
    new: b.findings.filter((f) => !A.has(f.id)),
    resolved,
    noLongerDetected,
    changed: b.findings
      .filter((f) => A.has(f.id) && A.get(f.id)!.status !== f.status)
      .map((f) => ({ before: A.get(f.id)!, after: f })),
  };
}

/** The nearest tsconfig.json or jsconfig.json, and the nearest package.json, in a folder containing `path`. */
function governingConfigs(path: string, inventory: Map<string, FileEntry>): FileEntry[] {
  const out: FileEntry[] = [];
  for (const names of [["tsconfig.json", "jsconfig.json"], ["package.json"]]) {
    let dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    for (;;) {
      const hit = names.map((n) => inventory.get(dir ? `${dir}/${n}` : n)).find((f) => f !== undefined);
      if (hit) {
        out.push(hit);
        break;
      }
      if (dir === "") break;
      dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    }
  }
  return out;
}

function filesOf(f: Finding, facts: Map<string, Fact>): Set<string> {
  const files = new Set<string>(f.evidence.map((e) => e.file));
  for (const r of f.refs) {
    if (r.type === "file") files.add(r.path);
    else for (const e of facts.get(r.id)?.evidence ?? []) files.add(e.file);
  }
  return files;
}
