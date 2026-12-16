// `gitviz scan`: one repository state in, one validated snapshot out (spec §2–§3). Deterministic: the same input
// gives the same snapshot apart from `scannedAt`.
import { createHash } from "node:crypto";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { findRoot, headCommit, repoIdOf, resolveCommit } from "../git.ts";
import { Snapshot, type Fact, type Finding, type Limitation } from "../schema.ts";
import { ANALYSER_VERSION, RULESET_VERSION, SCHEMA_VERSION } from "../version.ts";
import { gatherCommit, gatherWorkingTree, type GatherOptions } from "./files.ts";
import { buildInventory } from "./inventory.ts";
import { categoryOf, CODE_LANGS } from "./classify.ts";
import { assignContexts } from "./context.ts";
import { buildGraph, findCycles } from "./graph.ts";
import { Resolver } from "./imports.ts";
import { collectLimitations } from "./limitations.ts";
import { packageFacts } from "./packages.ts";
import { parseCodeFiles } from "./parse.ts";
import { projectFileFacts } from "./project-files.ts";
import { cycleFindings, DEFAULT_LARGE_FILE_LINES, largeFileFindings } from "./rules.ts";
import { findWorkspaces } from "./workspaces.ts";

export type ScanOptions = {
  dir: string;
  commit?: string | undefined;
  scope?: string | undefined;
  includeUntracked?: boolean;
  /** Folders to leave out (absolute or relative to the working directory): gitviz's own outputs. */
  outputDirs?: string[];
  maxFileBytes?: number;
  maxFiles?: number;
  /** Source files longer than this many lines get a LARGE-FILE warning. */
  largeFileLines?: number;
  now?: Date;
};

export const DEFAULTS = { maxFileBytes: 1024 * 1024, maxFiles: 100_000, largeFileLines: DEFAULT_LARGE_FILE_LINES } as const;
export const OUTPUT_DIR = ".gitviz";

export function scan(opts: ScanOptions): Snapshot {
  const root = findRoot(resolve(opts.dir));
  const scope = normaliseScope(opts.scope ?? ".");
  const includeUntracked = !!opts.includeUntracked && !opts.commit;
  const gather: GatherOptions = {
    scope,
    excludePrefixes: excludesFor(root, opts.outputDirs ?? []),
    maxFileBytes: opts.maxFileBytes ?? DEFAULTS.maxFileBytes,
    maxFiles: opts.maxFiles ?? DEFAULTS.maxFiles,
  };

  let mode: "commit" | "working-tree";
  let commitSha: string | null = null;
  let baseCommitSha: string | null = null;
  let gathered;
  if (opts.commit) {
    mode = "commit";
    commitSha = resolveCommit(root, opts.commit);
    gathered = gatherCommit(root, commitSha, gather);
  } else {
    mode = "working-tree";
    baseCommitSha = headCommit(root);
    if (!baseCommitSha) throw new Error("This repository has no commits yet: gitviz needs at least one.");
    gathered = gatherWorkingTree(root, baseCommitSha, includeUntracked, gather);
  }

  const largeFileLines = opts.largeFileLines ?? DEFAULTS.largeFileLines;
  const inventory = buildInventory(gathered.files);
  const contents = new Map(gathered.files.map((f) => [f.path, f.content]));
  const outsideCache = new Map<string, Buffer | null>();
  const contentOf = (path: string): Buffer | null => {
    if (contents.has(path)) return contents.get(path) ?? null;
    if (!gathered.outside.paths.has(path)) return null;
    if (!outsideCache.has(path)) outsideCache.set(path, gathered.outside.read(path));
    return outsideCache.get(path) ?? null;
  };
  const allPaths = new Set([...contents.keys(), ...gathered.outside.paths]);
  const limits: { kind: Limitation["kind"]; example: string }[] = gathered.skipped.map((s) => ({ kind: s.kind, example: s.path }));

  // Project facts (phase 2). A scoped scan also reads the manifests and tsconfig files in the folders above its scope,
  // so it resolves imports and contexts as a full scan would; it lists and reports only what is inside the scope.
  const above = [...gathered.outside.paths].filter((p) => isAboveScope(p, scope)).map((path) => ({ path, category: categoryOf(path, null) }));
  const status = new Map(inventory.map((f) => [f.path, f.status]));
  const workspaces = findWorkspaces([...inventory, ...above]);
  const pkg = packageFacts(workspaces, contentOf, (p) => status.get(p), (w) => w.manifest !== null && status.has(w.manifest));
  const parsed = parseCodeFiles(inventory, contentOf);
  const resolver = new Resolver({
    scanned: inventory.map((f) => ({ path: f.path, code: CODE_LANGS.has(f.language) })),
    allPaths,
    contentOf,
    configFiles: [...inventory, ...above].filter((f) => f.category === "config").map((f) => f.path),
    isDeclared: (from, name) => {
      if (from.startsWith("supabase/functions/") || from.includes("/supabase/functions/")) return null; // Deno import maps
      const sets = workspaces.filter((w) => w.dir === "." || from.startsWith(w.dir + "/")).map((w) => pkg.declaredByWorkspace.get(w.dir)).filter((d) => d !== undefined);
      return sets.length === 0 ? null : sets.some((d) => d.has(name));
    },
  });
  const graph = buildGraph(parsed, resolver);
  const contexts = assignContexts({ inventory, parsed, workspaces, frameworksByWorkspace: pkg.frameworksByWorkspace, edges: graph.runtime });
  const unparsed = new Set([...pkg.unparsed, ...resolver.unparsed, ...[...parsed.values()].filter((p) => p.unparsed).map((p) => p.path)]);
  for (const f of inventory) {
    if (unparsed.has(f.path) && f.status === "ok") f.status = "unparsed";
    const c = contexts.get(f.path);
    if (c && f.context !== null) f.context = c;
  }
  for (const path of [...unparsed].sort()) limits.push({ kind: "unparsed", example: path });
  for (const path of graph.dynamic) limits.push({ kind: "dynamic-import", example: path });

  const facts: Fact[] = [...pkg.facts, ...projectFileFacts(inventory, contentOf)];
  const findings: Finding[] = [...cycleFindings(findCycles(graph.eager), graph.relationships, graph.eager), ...largeFileFindings(inventory, largeFileLines)];
  const limitations = collectLimitations(limits);

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    analyser: { version: ANALYSER_VERSION, rulesetVersion: RULESET_VERSION },
    source: {
      repoId: repoIdOf(root, commitSha ?? baseCommitSha ?? "HEAD"),
      repoName: basename(root),
      mode,
      commitSha,
      baseCommitSha,
      dirty: gathered.dirty,
      includesUntracked: includeUntracked,
      scope,
      configHash: configHash({ scope, includeUntracked, maxFileBytes: gather.maxFileBytes, maxFiles: gather.maxFiles, largeFileLines }),
      scannedAt: (opts.now ?? new Date()).toISOString(),
    },
    inventory,
    facts: byId(facts),
    relationships: graph.relationships,
    findings: byId(findings),
    limitations,
  };
  return Snapshot.parse(snapshot);
}

/** A file in a folder that contains the scope (the root included), so it may govern files inside the scope. */
function isAboveScope(path: string, scope: string): boolean {
  if (scope === ".") return false;
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  return dir === "." || scope.startsWith(dir + "/");
}

function byId<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function normaliseScope(scope: string): string {
  const s = scope.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (s === "" || s === ".") return ".";
  if (s.split("/").some((seg) => seg === ".." || seg === "") || s.startsWith("/")) throw new Error(`Scope must be a folder inside the repository: ${scope}`);
  return s;
}

/** `.gitviz/` always, plus every output folder that sits inside the repository. */
function excludesFor(root: string, outputDirs: string[]): string[] {
  const out = new Set([OUTPUT_DIR + "/"]);
  for (const d of outputDirs) {
    const rel = relative(root, resolve(d));
    const inside = rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
    if (inside) out.add(rel.split(sep).join("/") + "/");
  }
  return [...out].sort();
}

/** Options that change what a scan sees. Output folders are not among them: they are gitviz's own files. */
function configHash(cfg: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(cfg).sort().map((k) => [k, cfg[k]]));
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}
