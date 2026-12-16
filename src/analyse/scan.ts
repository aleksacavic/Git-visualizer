// `undergit scan`: one repository state in, one validated snapshot out (spec §2–§3). Deterministic: the same input
// gives the same snapshot apart from `scannedAt`.
import { createHash } from "node:crypto";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { findRoot, headCommit, listIndex, repoIdOf, resolveCommit } from "../git.ts";
import { Snapshot, type Fact, type Finding, type Limitation } from "../schema.ts";
import { ANALYSER_VERSION, RULESET_VERSION, SCHEMA_VERSION } from "../version.ts";
import { gatherCommit, gatherWorkingTree, type GatherOptions } from "./files.ts";
import { buildInventory } from "./inventory.ts";
import { categoryOf, CODE_LANGS } from "./classify.ts";
import { assignContexts, type Via } from "./context.ts";
import { buildGraph, findCycles } from "./graph.ts";
import { Resolver, type WorkspacePackage } from "./imports.ts";
import { collectLimitations } from "./limitations.ts";
import { packageFacts } from "./packages.ts";
import { parseCodeFiles } from "./parse.ts";
import { projectFileFacts } from "./project-files.ts";
import { cycleFindings, DEFAULT_LARGE_FILE_LINES, largeFileFindings } from "./rules.ts";
import { findWorkspaces } from "./workspaces.ts";
import { analyseSupabase } from "./supabase.ts";
import { MIGRATION_PATH, supabaseResult } from "./supabase-facts.ts";

export type ScanOptions = {
  dir: string;
  commit?: string | undefined;
  scope?: string | undefined;
  includeUntracked?: boolean;
  /** Folders to leave out (absolute or relative to the working directory): UnderGit's own outputs. */
  outputDirs?: string[];
  maxFileBytes?: number;
  maxFiles?: number;
  /** Total bytes read for analysis; files past it are listed but not read (too-large). */
  maxTotalBytes?: number;
  /** Source files longer than this many lines get a LARGE-FILE warning. */
  largeFileLines?: number;
  now?: Date;
};

export const DEFAULTS = {
  maxFileBytes: 1024 * 1024,
  maxFiles: 100_000,
  maxTotalBytes: 512 * 1024 * 1024,
  largeFileLines: DEFAULT_LARGE_FILE_LINES,
} as const;
export const OUTPUT_DIR = ".undergit";

export function scan(opts: ScanOptions): Snapshot {
  const root = findRoot(resolve(opts.dir));
  const scope = normaliseScope(opts.scope ?? ".");
  const includeUntracked = !!opts.includeUntracked && !opts.commit;
  // A commit holds no UnderGit output, so only `.undergit/` is left out of it; the working tree also leaves out the
  // output folders, which must not hold tracked files (or the scan would silently drop part of the project).
  const outputs = opts.commit ? [] : excludesFor(root, opts.outputDirs ?? []);
  const gather: GatherOptions = {
    scope,
    excludePrefixes: [OUTPUT_DIR + "/", ...outputs].sort(),
    maxFileBytes: opts.maxFileBytes ?? DEFAULTS.maxFileBytes,
    maxFiles: opts.maxFiles ?? DEFAULTS.maxFiles,
    maxTotalBytes: opts.maxTotalBytes ?? DEFAULTS.maxTotalBytes,
  };
  if (outputs.length) {
    const tracked = listIndex(root).find((e) => outputs.some((o) => e.path.startsWith(o)));
    if (tracked) throw new Error(`The output folder holds tracked files (${tracked.path}): choose another --out.`);
  }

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
    if (!baseCommitSha) throw new Error("This repository has no commits yet: UnderGit needs at least one.");
    gathered = gatherWorkingTree(root, baseCommitSha, includeUntracked, gather);
  }
  if (scope !== "." && gathered.files.length === 0 && !gathered.skipped.some((s) => s.path.startsWith(scope + "/")))
    throw new Error(`Scope "${scope}" is not a folder of this ${mode === "commit" ? "commit" : "working tree"}.`);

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
  // The repository's own workspace packages (`@acme/ui`): importing one by name is importing its files. A name two
  // folders share is left to the package manager: UnderGit resolves neither.
  const workspacePackages = new Map<string, WorkspacePackage | null>();
  for (const [dir, manifest] of pkg.manifests) {
    const name = manifest["name"];
    if (typeof name !== "string" || !name) continue;
    workspacePackages.set(name, workspacePackages.has(name) ? null : { dir, manifest });
  }
  const resolver = new Resolver({
    workspacePackages,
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
  let graph = buildGraph(parsed, resolver);
  // A tooling file (scripts/, tools/, docs/) that application code imports ships with the application (P5-1): it is
  // application code, and so is whatever it imports in turn. Repeat until nothing new is reached.
  for (;;) {
    const byPath = new Map(inventory.map((f) => [f.path, f]));
    const reached = new Set<string>();
    for (const [from, tos] of graph.runtime) {
      const c = byPath.get(from)?.category;
      if (c !== "source" && c !== "generated") continue;
      for (const to of tos) if (byPath.get(to)?.category === "tooling") reached.add(to);
    }
    if (reached.size === 0) break;
    for (const path of reached) byPath.get(path)!.category = "source";
    for (const [path, p] of parseCodeFiles(inventory.filter((f) => reached.has(f.path)), contentOf)) parsed.set(path, p);
    graph = buildGraph(parsed, resolver);
  }
  const via: Via = new Map();
  const contexts = assignContexts({ inventory, parsed, workspaces, frameworksByWorkspace: pkg.frameworksByWorkspace, edges: graph.runtime }, via);
  const unparsed = new Set([...pkg.unparsed, ...resolver.unparsed, ...[...parsed.values()].filter((p) => p.unparsed).map((p) => p.path)]);
  for (const f of inventory) {
    if (unparsed.has(f.path) && f.status === "ok") f.status = "unparsed";
    const c = contexts.get(f.path);
    if (c && f.context !== null) f.context = c;
  }
  for (const path of graph.dynamic) limits.push({ kind: "dynamic-import", example: path });

  // Supabase (phase 3). Contexts are final by now. The migrations decide RLS for the whole database, so a scoped scan
  // reads them wherever they are in the repository, as it does the configs above its scope.
  // Workspace packages of this repository that use Supabase (`@acme/db`): importing one is using Supabase.
  const supabasePackages = new Set<string>();
  for (const [dir, manifest] of pkg.manifests) {
    const name = manifest["name"];
    if (typeof name === "string" && name && [...(pkg.declaredByWorkspace.get(dir) ?? [])].some((n) => n.startsWith("@supabase/"))) supabasePackages.add(name);
  }
  const declared = (path: string) =>
    workspaces.some((w) => (w.dir === "." || path.startsWith(w.dir + "/")) && [...(pkg.declaredByWorkspace.get(w.dir) ?? [])].some((n) => n.startsWith("@supabase/")));
  const code = analyseSupabase({
    inventory,
    parsed,
    resolveLocal: (from, spec) => {
      const r = resolver.resolve(from, spec);
      return r.kind === "local" ? r.path : null;
    },
    declaresSupabase: declared,
    isSupabaseWorkspacePackage: (spec) => [...supabasePackages].some((n) => spec === n || spec.startsWith(n + "/")),
  });
  // A migration that was skipped (too large, a symlink, missing from a partial clone, excluded) was not read: the
  // tables it may change are unknown. Only a filtered one (LFS…) is read, as its pointer, and recognised as such.
  const unread = new Set([...gathered.skipped.filter((s) => s.kind !== "filtered").map((s) => s.path), ...gathered.outside.symlinks]);
  const migrations = [...new Set([...inventory.map((f) => f.path), ...gathered.outside.paths, ...unread])]
    .filter((p) => MIGRATION_PATH.test(p) && ["source", "generated"].includes(categoryOf(p, null)))
    .map((path) => {
      const ok = status.has(path) ? status.get(path) === "ok" : !unread.has(path);
      const buf = ok ? contentOf(path) : null;
      return { path, text: buf ? buf.toString("utf8") : null };
    });
  const sb = supabaseResult({ inventory, code, migrations, imports: graph.relationships, via, outsidePaths: gathered.outside.paths });
  for (const path of sb.unparsed) {
    const f = inventory.find((x) => x.path === path);
    if (!f) continue; // outside the scope: not reported; the tables it may change say so in their unknowns
    unparsed.add(path);
    if (f.status === "ok") f.status = "unparsed";
  }
  for (const path of [...unparsed].sort()) limits.push({ kind: "unparsed", example: path });
  for (const path of code.unresolved) limits.push({ kind: "unresolved-call", example: path });

  const facts: Fact[] = [...pkg.facts, ...projectFileFacts(inventory, contentOf), ...sb.facts];
  const findings: Finding[] = [
    ...cycleFindings(findCycles(graph.eager), graph.relationships, graph.eager),
    ...largeFileFindings(inventory, largeFileLines),
    ...sb.findings,
  ];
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
      configHash: configHash({ scope, includeUntracked, maxFileBytes: gather.maxFileBytes, maxFiles: gather.maxFiles, maxTotalBytes: gather.maxTotalBytes, largeFileLines }),
      scannedAt: (opts.now ?? new Date()).toISOString(),
    },
    inventory,
    facts: byId(facts),
    relationships: byId([...graph.relationships, ...sb.relationships]),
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
  if (s.split("/").some((seg) => seg === ".." || seg === "." || seg === "") || s.startsWith("/")) throw new Error(`Scope must be a folder inside the repository: ${scope}`);
  return s;
}

/** The output folders that sit inside the repository, repo-relative, each ending in "/". */
function excludesFor(root: string, outputDirs: string[]): string[] {
  const out = new Set<string>();
  const realRoot = realpathSync(root);
  for (const d of outputDirs) {
    const rel = relative(realRoot, realOf(resolve(d)));
    const inside = rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
    if (inside) out.add(rel.split(sep).join("/") + "/");
  }
  return [...out].sort();
}

/** The real path of `p`: its nearest existing ancestor resolved through symlinks, plus the part not created yet. */
function realOf(p: string): string {
  let existing = p;
  const rest: string[] = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  try {
    return resolve(realpathSync(existing), ...rest);
  } catch {
    return p;
  }
}

/** Options that change what a scan sees. Output folders are not among them: they are UnderGit's own files. */
function configHash(cfg: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(cfg).sort().map((k) => [k, cfg[k]]));
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}
