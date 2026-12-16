#!/usr/bin/env node
// The `gitviz` command (spec §2). Thin: parses arguments, calls scan/compare, writes files, prints a short summary.
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { scan, OUTPUT_DIR } from "./analyse/scan.ts";
import { computeMetrics, type Metrics } from "./analyse/metrics.ts";
import { compareSnapshots, type Comparison } from "./compare/compare.ts";
import { findRoot, recentCommits } from "./git.ts";
import { readSnapshot, writeJson } from "./io.ts";
import type { Snapshot } from "./schema.ts";

const USAGE = `gitviz: what's inside a TS/JS + Supabase repository, and what changed.

  gitviz scan [dir] [--commit <ref>] [--scope <subdir>] [--out <folder>] [--include-untracked]
              [--large-file-lines <n>]
      Scan the working tree (default) or one commit. Writes <folder>/snapshot.json
      (default folder: <repo>/.gitviz/<date-time>). Source files over <n> lines
      (default 400) are flagged as large.

  gitviz compare <a> <b> [--repo <dir>] [--out <folder>] [--allow-unrelated] [--large-file-lines <n>]
      Compare two states. Each of <a> and <b> is a snapshot.json file or a commit
      (hash, branch or tag) of the repository in --repo (default: the current folder).

  gitviz commits [dir] [--count <n>] [--ref <ref>]
      List recent commits, to pick two for compare.

gitviz never runs the repository's code and makes no network calls.`;

type Parsed = { positionals: string[]; flags: Set<string>; options: Map<string, string> };

function parseArgs(argv: string[], flagNames: string[], optionNames: string[]): Parsed {
  const out: Parsed = { positionals: [], flags: new Set(), options: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      out.positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (flagNames.includes(name) && eq === -1) out.flags.add(name);
    else if (optionNames.includes(name)) {
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (value === undefined || value === "") throw new UsageError(`--${name} needs a value.`);
      out.options.set(name, value);
    } else throw new UsageError(`Unknown option: ${arg}`);
  }
  return out;
}

class UsageError extends Error {}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");
const pctText = (v: number | null) => (v === null ? "n/a" : `${v}%`);

function describeSource(s: Snapshot["source"]): string {
  const scope = s.scope === "." ? "" : ` · scope ${s.scope}`;
  if (s.mode === "commit") return `commit ${short(s.commitSha)}${scope}`;
  return `working tree on ${short(s.baseCommitSha)}${s.dirty ? " (uncommitted changes)" : ""}${s.includesUntracked ? " + untracked" : ""}${scope}`;
}

function metricsLines(m: Metrics): string[] {
  const cats = Object.entries(m.byCategory).filter(([, v]) => v.files > 0).map(([k, v]) => `${k} ${v.files}`).join(", ");
  const c = m.conversion;
  return [
    `Files: ${m.files} (${cats})`,
    `TypeScript: ${pctText(c.tsShareOfLines)} of application source lines, ${pctText(c.tsShareOfFiles)} of files`,
    `JavaScript application files remaining: ${c.jsFiles}`,
  ];
}

function largeFileLines(a: Parsed): number | undefined {
  const v = a.options.get("large-file-lines");
  if (v === undefined) return undefined;
  if (!/^[1-9][0-9]{0,6}$/.test(v)) throw new UsageError("--large-file-lines needs a whole number from 1 to 9999999.");
  return Number(v);
}

function cmdScan(argv: string[]): void {
  const a = parseArgs(argv, ["include-untracked"], ["commit", "scope", "out", "large-file-lines"]);
  if (a.positionals.length > 1) throw new UsageError("scan takes at most one folder.");
  const dir = resolve(a.positionals[0] ?? ".");
  const root = findRoot(dir);
  const out = resolve(a.options.get("out") ?? join(root, OUTPUT_DIR, stamp()));
  const snapshot = scan({
    dir,
    commit: a.options.get("commit"),
    scope: a.options.get("scope"),
    includeUntracked: a.flags.has("include-untracked"),
    outputDirs: [out],
    largeFileLines: largeFileLines(a),
  });
  const file = join(out, "snapshot.json");
  writeJson(file, snapshot);
  console.log(`gitviz scan · ${snapshot.source.repoName} · ${describeSource(snapshot.source)}`);
  for (const l of metricsLines(computeMetrics(snapshot.inventory))) console.log(l);
  console.log(`Facts: ${snapshot.facts.length} · imports: ${snapshot.relationships.length} · findings: ${snapshot.findings.length}`);
  for (const f of snapshot.findings) console.log(`  ${f.status.toUpperCase()} ${f.ruleId}: ${f.title}`);
  for (const l of snapshot.limitations) console.log(`Not analysed (${l.kind}): ${l.count}`);
  console.log(`Snapshot: ${file}`);
}

function loadSide(arg: string, repoDir: string, outputDirs: string[], lines: number | undefined): Snapshot {
  if (arg.endsWith(".json") && existsSync(arg) && statSync(arg).isFile()) return readSnapshot(arg);
  return scan({ dir: repoDir, commit: arg, outputDirs, largeFileLines: lines });
}

function cmdCompare(argv: string[]): void {
  const a = parseArgs(argv, ["allow-unrelated"], ["repo", "out", "large-file-lines"]);
  if (a.positionals.length !== 2) throw new UsageError("compare needs two snapshots or commits.");
  const [left = "", right = ""] = a.positionals;
  const repoDir = resolve(a.options.get("repo") ?? ".");
  let base: string;
  try {
    base = findRoot(repoDir);
  } catch {
    base = repoDir;
  }
  const out = resolve(a.options.get("out") ?? join(base, OUTPUT_DIR, `compare-${stamp()}`));
  const A = loadSide(left, repoDir, [out], largeFileLines(a));
  const B = loadSide(right, repoDir, [out], largeFileLines(a));
  const cmp = compareSnapshots(A, B);
  if (cmp.compatibility.level === "red" && !a.flags.has("allow-unrelated"))
    throw new Error(`${cmp.compatibility.reasons.join(" ")} Add --allow-unrelated to compare them anyway.`);
  writeJson(join(out, "a.snapshot.json"), A);
  writeJson(join(out, "b.snapshot.json"), B);
  writeJson(join(out, "compare.json"), cmp);
  printComparison(cmp);
  console.log(`Comparison: ${join(out, "compare.json")}`);
}

function printComparison(c: Comparison): void {
  console.log(`gitviz compare · ${c.b.repoName}`);
  console.log(`  A: ${describeSource(c.a)}`);
  console.log(`  B: ${describeSource(c.b)}`);
  console.log(`Compatibility: ${c.compatibility.level.toUpperCase()}${c.compatibility.reasons.length ? " — " + c.compatibility.reasons.join(" ") : ""}`);
  const f = c.files;
  console.log(`Files: +${f.added.length} added, −${f.removed.length} removed, ${f.modified.length} modified, ${f.renamed.length} renamed, ${f.converted.length} converted JS→TS`);
  const ca = c.metrics.a.conversion, cb = c.metrics.b.conversion;
  console.log(`TypeScript share of lines: ${pctText(ca.tsShareOfLines)} → ${pctText(cb.tsShareOfLines)}; JS files remaining: ${ca.jsFiles} → ${cb.jsFiles}`);
  if (c.facts.added.length + c.facts.removed.length + c.facts.changed.length > 0)
    console.log(`Facts: +${c.facts.added.length}, −${c.facts.removed.length}, ${c.facts.changed.length} changed`);
  const g = c.findings;
  if (g.new.length + g.resolved.length + g.noLongerDetected.length + g.changed.length > 0)
    console.log(`Findings: ${g.new.length} new, ${g.resolved.length} resolved, ${g.noLongerDetected.length} no longer detected, ${g.changed.length} changed`);
}

function cmdCommits(argv: string[]): void {
  const a = parseArgs(argv, [], ["count", "ref"]);
  const root = findRoot(resolve(a.positionals[0] ?? "."));
  const count = Number(a.options.get("count") ?? "20");
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new UsageError("--count must be a whole number from 1 to 1000.");
  for (const c of recentCommits(root, count, a.options.get("ref") ?? "HEAD")) {
    const refs = c.refs ? ` (${c.refs})` : "";
    console.log(`${c.sha.slice(0, 7)}  ${c.date.slice(0, 10)}  ${c.subject}${refs}  — ${c.author}`);
  }
}

export function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case "scan": cmdScan(rest); return 0;
      case "compare": cmdCompare(rest); return 0;
      case "commits": cmdCommits(rest); return 0;
      case undefined: case "help": case "--help": case "-h": console.log(USAGE); return 0;
      default: throw new UsageError(`Unknown command: ${cmd}`);
    }
  } catch (e) {
    const err = e as Error;
    console.error(`gitviz: ${err.message}`);
    if (err instanceof UsageError) console.error("\n" + USAGE);
    return err instanceof UsageError ? 2 : 1;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
