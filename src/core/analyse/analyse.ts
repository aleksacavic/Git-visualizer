// The analysis after gathering (spec §2–§3, docs/architecture.md §4): one synchronous function, the same in the
// command line and in the browser. Gathered files and the source block's inputs in, one validated snapshot out.
// Deterministic: the same input gives the same snapshot apart from `scannedAt`.
import { Snapshot, type Fact, type Finding, type Limitation } from "../schema.ts";
import { ANALYSER_VERSION, RULESET_VERSION, SCHEMA_VERSION } from "../../version.ts";
import { sha256Hex } from "../hash.ts";
import { decodeText, encodeText } from "../text.ts";
import { GATHER_DEFAULTS, type Gathered } from "./gather.ts";
import { buildInventory } from "./inventory.ts";
import { categoryOf, CODE_LANGS } from "./classify.ts";
import { assignContexts, type Via } from "./context.ts";
import { buildGraph, findCycles } from "./graph.ts";
import { Resolver, type WorkspacePackage } from "./imports.ts";
import { collectLimitations } from "./limitations.ts";
import { packageFacts } from "./packages.ts";
import { parseCodeFiles, parseTree } from "./parse.ts";
import { projectFileFacts } from "./project-files.ts";
import { byId, cycleFindings, DEFAULT_LARGE_FILE_LINES, largeFileFindings } from "./rules.ts";
import { findWorkspaces } from "./workspaces.ts";
import { analyseSupabase } from "./supabase.ts";
import { MIGRATION_PATH, supabaseResult } from "./supabase-facts.ts";

export const DEFAULTS = {
  ...GATHER_DEFAULTS,
  largeFileLines: DEFAULT_LARGE_FILE_LINES,
} as const;

/** The options that change what a scan sees; they make the configuration hash. Output folders are not among them. */
export type ScanConfig = { maxFileBytes: number; maxFiles: number; maxTotalBytes: number; largeFileLines: number };

/** The source block's inputs: what the gatherer knows about the repository and the scan, besides the files. */
export type SourceInputs = {
  repoId: string | null;
  repoName: string;
  mode: "commit" | "working-tree";
  commitSha: string | null;
  baseCommitSha: string | null;
  includesUntracked: boolean;
  scope: string; // normalised: "." or a repo-relative folder (gather.ts normaliseScope)
  scannedAt: string;
  config: ScanConfig;
  /**
   * The folders the visitor left out (gather.ts `leftOut`, docs/architecture.md §24.6): named first among the
   * `excluded` examples, and part of `configHash` only when not empty, so a full scan's hash never changes.
   */
  leftOut?: readonly string[] | undefined;
};

/** Whether a scan found anything at all under its scope (a file listed or skipped); the whole repository always counts. */
export function scopeFound(found: { files: readonly unknown[]; skipped: readonly { path: string }[] }, scope: string): boolean {
  return scope === "." || found.files.length > 0 || found.skipped.some((s) => s.path.startsWith(scope + "/"));
}

/** Throws when a scoped scan found nothing at all under its scope: the scope is not a folder of this state. */
export function checkScope(gathered: Gathered, scope: string, mode: SourceInputs["mode"]): void {
  if (!scopeFound(gathered, scope))
    throw new Error(`Scope "${scope}" is not a folder of this ${mode === "commit" ? "commit" : "working tree"}.`);
}

export function analyse(gathered: Gathered, source: SourceInputs): Snapshot {
  const { scope, mode, config } = source;
  checkScope(gathered, scope, mode);

  const inventory = buildInventory(gathered.files);
  const contents = new Map(gathered.files.map((f) => [f.path, f.bytes]));
  const outsideCache = new Map<string, Uint8Array | null>();
  const contentOf = (path: string): Uint8Array | null => {
    if (gathered.withheld?.has(path)) return null; // left out: never read
    if (contents.has(path)) return contents.get(path) ?? null;
    if (!gathered.outside.paths.has(path)) return null;
    if (!outsideCache.has(path)) outsideCache.set(path, gathered.outside.read(path));
    return outsideCache.get(path) ?? null;
  };
  // Files in a left-out folder (docs/architecture.md §24.6) exist, but their contents are withheld (Codex SR-15): an
  // import of one, or a call to an edge function there, is to an existing file, never unresolved.
  const withheld = gathered.withheld ?? new Set<string>();
  const allPaths = new Set([...contents.keys(), ...gathered.outside.paths, ...withheld]);
  const limits: { kind: Limitation["kind"]; example: string }[] = gathered.skipped.map((s) => ({ kind: s.kind, example: s.shownAs ?? s.path }));

  // Project facts (phase 2). A scoped scan also reads the manifests and tsconfig files in the folders above its scope,
  // so it resolves imports and contexts as a full scan would; it lists and reports only what is inside the scope.
  const above = [...gathered.outside.paths].filter((p) => isAboveScope(p, scope)).map((path) => ({ path, category: categoryOf(path, null) }));
  const status = new Map(inventory.map((f) => [f.path, f.status]));
  const workspaces = findWorkspaces([...inventory, ...above]);
  const pkg = packageFacts(workspaces, contentOf, (p) => status.get(p), (w) => w.manifest !== null && status.has(w.manifest));
  // Workspace packages of this repository that use Supabase (`@acme/db`): importing one is using Supabase. Known
  // before parsing, since each file's Supabase facts are taken while its tree is in memory (parse.ts).
  const supabasePackages = new Set<string>();
  for (const [dir, manifest] of pkg.manifests) {
    const name = manifest["name"];
    if (typeof name === "string" && name && [...(pkg.declaredByWorkspace.get(dir) ?? [])].some((n) => n.startsWith("@supabase/"))) supabasePackages.add(name);
  }
  const isSupabaseWorkspacePackage = (spec: string) => [...supabasePackages].some((n) => spec === n || spec.startsWith(n + "/"));
  const factOptions = { isSupabaseWorkspacePackage };
  const parsed = parseCodeFiles(inventory, contentOf, factOptions);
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
    for (const [path, p] of parseCodeFiles(inventory.filter((f) => reached.has(f.path)), contentOf, factOptions)) parsed.set(path, p);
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
  const declared = (path: string) =>
    workspaces.some((w) => (w.dir === "." || path.startsWith(w.dir + "/")) && [...(pkg.declaredByWorkspace.get(w.dir) ?? [])].some((n) => n.startsWith("@supabase/")));
  const inventoryByPath = new Map(inventory.map((f) => [f.path, f]));
  const code = analyseSupabase({
    inventory,
    parsed,
    // A second parse that fails or finds errors (it didn't the first time) gives null: the file is reported unparsed
    // below, never read from a guess (D-32).
    load: (path) => {
      const f = inventoryByPath.get(path);
      const content = f ? contentOf(path) : null;
      const t = f && content ? parseTree(f, content) : null;
      return t && !t.unparsed ? t.sf : null;
    },
    resolveLocal: (from, spec) => {
      const r = resolver.resolve(from, spec);
      return r.kind === "local" ? r.path : null;
    },
    declaresSupabase: declared,
    isSupabaseWorkspacePackage,
  });
  parsed.clear(); // every file's facts are used by now: free them before the snapshot is built and validated
  // A migration that was skipped (too large, a symlink, missing from a partial clone, excluded) was not read: the
  // tables it may change are unknown. Only a filtered one (LFS…) is read, as its pointer, and recognised as such.
  // A file in a left-out folder (in the scope or outside it) is unread in the same way (Codex SR-2).
  const unread = new Set([...gathered.skipped.filter((s) => s.kind !== "filtered").map((s) => s.path), ...gathered.outside.symlinks, ...withheld]);
  const migrations = [...new Set([...inventory.map((f) => f.path), ...gathered.outside.paths, ...unread])]
    .filter((p) => MIGRATION_PATH.test(p) && ["source", "generated"].includes(categoryOf(p, null)))
    .map((path) => {
      const ok = status.has(path) ? status.get(path) === "ok" : !unread.has(path);
      const buf = ok ? contentOf(path) : null;
      return { path, text: buf ? decodeText(buf) : null };
    });
  const sb = supabaseResult({ inventory, code, migrations, imports: graph.relationships, via, outsidePaths: new Set([...gathered.outside.paths, ...withheld]) });
  for (const path of [...sb.unparsed, ...code.reparseFailed]) {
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
    ...largeFileFindings(inventory, config.largeFileLines),
    ...sb.findings,
  ];
  graph.runtime.clear(); // the edges' last use: their memory goes before the snapshot is validated (a copy)
  graph.eager.clear();
  const leftOut = source.leftOut ?? [];
  const limitations = collectLimitations(limits, leftOut);

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    analyser: { version: ANALYSER_VERSION, rulesetVersion: RULESET_VERSION },
    source: {
      repoId: source.repoId,
      repoName: source.repoName,
      mode,
      commitSha: source.commitSha,
      baseCommitSha: source.baseCommitSha,
      dirty: gathered.dirty,
      includesUntracked: source.includesUntracked,
      scope,
      configHash: configHash({ scope, includeUntracked: source.includesUntracked, maxFileBytes: config.maxFileBytes, maxFiles: config.maxFiles, maxTotalBytes: config.maxTotalBytes, largeFileLines: config.largeFileLines, ...(leftOut.length ? { leftOut: [...leftOut] } : {}) }),
      scannedAt: source.scannedAt,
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

/**
 * Options that change what a scan sees. Output folders are not among them: they are UnderGit's own files. Left-out
 * folders are, but only when there are any, so every scan that leaves nothing out keeps its hash.
 */
function configHash(cfg: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(cfg).sort().map((k) => [k, cfg[k]]));
  return sha256Hex(encodeText(canonical)).slice(0, 16);
}
