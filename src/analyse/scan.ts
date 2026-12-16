// `gitviz scan`: one repository state in, one validated snapshot out (spec §2–§3). Deterministic: the same input
// gives the same snapshot apart from `scannedAt`.
import { createHash } from "node:crypto";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { findRoot, headCommit, repoIdOf, resolveCommit } from "../git.ts";
import { Snapshot } from "../schema.ts";
import { ANALYSER_VERSION, RULESET_VERSION, SCHEMA_VERSION } from "../version.ts";
import { gatherCommit, gatherWorkingTree, type GatherOptions } from "./files.ts";
import { buildInventory } from "./inventory.ts";
import { collectLimitations } from "./limitations.ts";

export type ScanOptions = {
  dir: string;
  commit?: string | undefined;
  scope?: string | undefined;
  includeUntracked?: boolean;
  /** Folders to leave out (absolute or relative to the working directory): gitviz's own outputs. */
  outputDirs?: string[];
  maxFileBytes?: number;
  maxFiles?: number;
  now?: Date;
};

export const DEFAULTS = { maxFileBytes: 1024 * 1024, maxFiles: 100_000 } as const;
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

  const inventory = buildInventory(gathered.files);
  const limitations = collectLimitations(gathered.skipped.map((s) => ({ kind: s.kind, example: s.path })));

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
      configHash: configHash({ scope, includeUntracked, maxFileBytes: gather.maxFileBytes, maxFiles: gather.maxFiles }),
      scannedAt: (opts.now ?? new Date()).toISOString(),
    },
    inventory,
    facts: [],
    relationships: [],
    findings: [],
    limitations,
  };
  return Snapshot.parse(snapshot);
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
