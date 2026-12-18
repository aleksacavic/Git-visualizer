// `undergit scan`: one repository state in, one validated snapshot out (spec §2–§3). The command line's side of it:
// find the repository, gather its files from git or the disk (files.ts), then hand them to the core's analysis
// (src/core/analyse/analyse.ts), which is the same in the browser.
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { findRoot, headCommit, listIndex, repoIdOf, resolveCommit } from "./git.ts";
import type { Snapshot } from "../core/schema.ts";
import { analyse, checkScope, DEFAULTS, type SourceInputs } from "../core/analyse/analyse.ts";
import { normaliseScope, OUTPUT_DIR, type Gathered, type GatherOptions } from "../core/analyse/gather.ts";
import { gatherCommit, gatherWorkingTree } from "./files.ts";

export { DEFAULTS, OUTPUT_DIR };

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

export function scan(opts: ScanOptions): Snapshot {
  const { gathered, source } = gatherScan(opts);
  return analyse(gathered, source);
}

/** Everything the core's analysis takes, gathered from git and the disk: the files, and the source block's inputs. */
export function gatherScan(opts: ScanOptions): { gathered: Gathered; source: SourceInputs } {
  const root = findRoot(resolve(opts.dir));
  const scope = normaliseScope(opts.scope ?? ".");
  const includeUntracked = !!opts.includeUntracked && !opts.commit;
  // A commit holds no UnderGit output, so only `.undergit/` is left out of it; the working tree also leaves out the
  // output folders, which must not hold tracked files (or the scan would silently drop part of the project).
  const outputs = opts.commit ? [] : excludesFor(root, opts.outputDirs ?? []);
  const gather: GatherOptions = {
    scope,
    excludePrefixes: [OUTPUT_DIR + "/", ...outputs].sort(),
    leftOut: [], // the command line has no way to leave out folders (docs/architecture.md §24.6)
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
  let gathered: Gathered;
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
  checkScope(gathered, scope, mode); // before the repository's identity is looked up, as before the core split
  const source: SourceInputs = {
    repoId: repoIdOf(root, commitSha ?? baseCommitSha ?? "HEAD"),
    repoName: basename(root),
    mode,
    commitSha,
    baseCommitSha,
    includesUntracked: includeUntracked,
    scope,
    scannedAt: (opts.now ?? new Date()).toISOString(),
    config: {
      maxFileBytes: gather.maxFileBytes,
      maxFiles: gather.maxFiles,
      maxTotalBytes: gather.maxTotalBytes,
      largeFileLines: opts.largeFileLines ?? DEFAULTS.largeFileLines,
    },
  };
  return { gathered, source };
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
