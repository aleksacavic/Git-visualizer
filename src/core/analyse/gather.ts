// What a scan gathers: the contract between gathering, which is platform code (the command line reads git and the
// disk, src/node/files.ts; the website reads GitHub), and the analysis, which is the core's (analyse.ts). Also the
// rules every gatherer applies the same way: what is in scope, which paths can't be recorded, and which files get
// the read budget (docs/architecture.md §4, AR-3).
import { isRepoPath } from "../schema.ts";
import { categoryOf, isTestData, languageOf } from "./classify.ts";

/** A file in scope: its bytes when it was read, or null when it wasn't (over a size cap); its git blob id if known. */
export type GatheredFile = { path: string; size: number; bytes: Uint8Array | null; blobId: string | null };

/**
 * A file listed but not read. `path` is always the file's own path, so the analysis knows what exists unread (an
 * unread migration makes RLS unknown, never "not enabled"); `shownAs` is what the limitation names instead, for a
 * file in a left-out folder: the folder (docs/architecture.md §24.6, Codex SR-2).
 */
export type Skipped = { kind: "excluded" | "symlink-skipped" | "too-large" | "missing-object" | "filtered"; path: string; shownAs?: string };

/**
 * Regular files of the repository outside the scope. A scoped scan doesn't list or count them, but may read a few
 * (the tsconfig and package.json files above the scope, the migrations) to resolve imports, contexts and tables the
 * way a full scan would. Reads go through the same rules: no symlinks, nothing outside the repository, nothing over
 * the size cap. `read` is synchronous: a gatherer that fetches must have the bytes before the analysis starts.
 */
export type Outside = {
  paths: ReadonlySet<string>;
  read: (path: string) => Uint8Array | null;
  /** Symlinks outside the scope: not read, but a reader that needs one (a migration) must know it exists. */
  symlinks: ReadonlySet<string>;
};

/**
 * Everything the analysis needs from gathering, besides the source block's inputs (analyse.ts). `withheld` lists every
 * file in a left-out folder (docs/architecture.md §24.6), in the scope or outside it: each exists, so an import of it
 * or a call to an edge function there is not unresolved, and a migration among them makes RLS unknown (Codex SR-2,
 * SR-15); its bytes are never read. Outside the scope they are also in `outside.paths`, with `read` giving null.
 */
export type Gathered = { files: GatheredFile[]; skipped: Skipped[]; dirty: boolean; outside: Outside; withheld?: ReadonlySet<string> };

export type GatherOptions = {
  scope: string; // "." or a repo-relative directory
  /** UnderGit's own output folders: dropped silently (not listed, not counted, not outside files). */
  excludePrefixes: string[]; // repo-relative, each ending in "/"
  /**
   * The folders the visitor chose to leave out (docs/architecture.md §24.6, D-24): folder paths ending in "/", sorted,
   * at most LEFT_OUT_MAX (normaliseLeftOut). Unlike `excludePrefixes`, their files in the scope are counted under the
   * `excluded` limitation with the folder as the example, and the list changes `configHash` when it isn't empty.
   * Their files are not read, not fetched and not outside files.
   */
  leftOut: string[];
  maxFileBytes: number;
  maxFiles: number;
  /** Once this many bytes have been read, further files are listed but not read (too-large). */
  maxTotalBytes: number;
};

/** The caps of a scan unless the command line is given others (spec §2); analyse.ts's DEFAULTS adds the rest. */
export const GATHER_DEFAULTS = {
  maxFileBytes: 1024 * 1024,
  maxFiles: 100_000,
  maxTotalBytes: 512 * 1024 * 1024,
} as const;

/** UnderGit's own output folder, left out of every scan (spec §2). */
export const OUTPUT_DIR = ".undergit";
export const NO_OUTSIDE: Outside = { paths: new Set(), read: () => null, symlinks: new Set() };
const MAX_PATH = 4096; // the schema's limit for a path

/** Outside files from bytes read beforehand: `read` gives what `contents` holds for a path, else null. */
export function outsideFrom(paths: Iterable<string>, symlinks: Iterable<string>, contents: ReadonlyMap<string, Uint8Array | null>): Outside {
  return { paths: new Set(paths), symlinks: new Set(symlinks), read: (path) => contents.get(path) ?? null };
}

export function excluded(path: string, opts: GatherOptions): boolean {
  return opts.excludePrefixes.some((p) => path.startsWith(p));
}

/** At most this many left-out folders: all of them are always named among the `excluded` limitation's examples. */
export const LEFT_OUT_MAX = 10;

/** The left-out folder `path` is under, or null. */
export function leftOutFolder(path: string, opts: GatherOptions): string | null {
  return opts.leftOut.find((f) => path.startsWith(f)) ?? null;
}

/** Left-out folders as given: each a folder path inside the repository ending in "/", at most 10; sorted, once each. */
export function normaliseLeftOut(list: readonly string[]): string[] {
  const out = [...new Set(list)].sort();
  if (out.length > LEFT_OUT_MAX) throw new Error(`At most ${LEFT_OUT_MAX} folders can be left out.`);
  for (const f of out) {
    if (!f.endsWith("/") || !isRepoPath(f.slice(0, -1)))
      throw new Error("A left-out folder must be a folder path inside the repository, ending in /.");
  }
  return out;
}

export function inScope(path: string, opts: GatherOptions): boolean {
  if (excluded(path, opts)) return false;
  return opts.scope === "." || path.startsWith(opts.scope + "/");
}

/** A path UnderGit can't record faithfully: not UTF-8, too long, or with a backslash (spec §3: forward slashes only). */
export function unusable(p: { path: string; ok: boolean }): boolean {
  return !p.ok || p.path.length > MAX_PATH || !isRepoPath(p.path.replace(/\/$/, ""));
}

/** A path as a limitation's example: cut at 200 characters. */
export function example(path: string): string {
  return path.length > 200 ? path.slice(0, 200) + "…" : path;
}

export const byPath = <T extends { path: string }>(a: T, b: T) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Files UnderGit reads for facts: code, SQL, JSON, and the deploy and environment files. */
function analysed(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (["ts", "tsx", "js", "jsx", "dts", "sql", "json"].includes(languageOf(path))) return true;
  return name === "dockerfile" || name.startsWith("dockerfile.") || /\.(toml|ya?ml)$/.test(name) || name.startsWith(".env");
}

/**
 * How soon a file gets its share of the read budget: the project's own code, migrations, manifests and tests first,
 * then other analysed files (build output, vendored code, test data), then the rest.
 */
function rank(path: string): number {
  if (!analysed(path)) return 2;
  const c = categoryOf(path, null);
  return ["source", "config", "test", "tooling"].includes(c) && !isTestData(path) ? 0 : 1;
}

/**
 * The files read within the size caps, by rank, then in path order (phase 5: a repository whose screenshots, sorted
 * first, used it all up before its code; then build output could still do the same).
 */
export function withinBudget(list: { path: string; size: number }[], opts: GatherOptions): Set<string> {
  const ranked = new Map(list.map((w) => [w.path, rank(w.path)]));
  const order = [...list].sort((a, b) => ranked.get(a.path)! - ranked.get(b.path)! || byPath(a, b));
  const read = new Set<string>();
  let total = 0;
  for (const w of order) {
    if (w.size > opts.maxFileBytes || total + w.size > opts.maxTotalBytes) continue;
    total += w.size;
    read.add(w.path);
  }
  return read;
}

/** The first `maxFiles` items; the rest are skipped as excluded. */
export function limit<T extends { path: string }>(items: T[], opts: GatherOptions, skipped: Skipped[]): T[] {
  if (items.length <= opts.maxFiles) return items;
  for (const it of items.slice(opts.maxFiles)) skipped.push({ kind: "excluded", path: it.path });
  return items.slice(0, opts.maxFiles);
}

/** A scope as given on the command line, as a repo-relative folder ("." for the whole repository). */
export function normaliseScope(scope: string): string {
  const s = scope.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (s === "" || s === ".") return ".";
  if (s.split("/").some((seg) => seg === ".." || seg === "." || seg === "") || s.startsWith("/")) throw new Error(`Scope must be a folder inside the repository: ${scope}`);
  return s;
}
