// Gathers the files a scan looks at, from a commit (git's objects, nothing checked out) or from the working tree
// (the disk, never following a symlink out of the repository). Spec §2 and AGENTS.md P0.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readlinkSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";
import { checkAttrs, configValue, listIndex, listTree, listUntracked, objectSizes, readBlobs, type GitPath } from "../git.ts";
import { blobId, isBinary } from "./content.ts";
import { isRepoPath } from "../schema.ts";
import { categoryOf, isTestData, languageOf } from "./classify.ts";

export type RawFile = {
  path: string;
  bytes: number;
  content: Buffer | null; // null when not read (over a size cap)
  contentHash: string | null;
};

export type Skipped = { kind: "excluded" | "symlink-skipped" | "too-large" | "missing-object" | "filtered"; path: string };

/**
 * Regular files of the repository outside the scope. A scoped scan doesn't list or count them, but may read a few
 * (the tsconfig and package.json files above the scope) to resolve imports and contexts the way a full scan would.
 * Reads go through the same rules: no symlinks, nothing outside the repository, nothing over the size cap.
 */
export type Outside = {
  paths: ReadonlySet<string>;
  read: (path: string) => Buffer | null;
  /** Symlinks outside the scope: not read, but a reader that needs one (a migration) must know it exists. */
  symlinks: ReadonlySet<string>;
};

export type Gathered = { files: RawFile[]; skipped: Skipped[]; dirty: boolean; outside: Outside };

export type GatherOptions = {
  scope: string; // "." or a repo-relative directory
  excludePrefixes: string[]; // repo-relative, each ending in "/"
  maxFileBytes: number;
  maxFiles: number;
  /** Once this many bytes have been read, further files are listed but not read (too-large). */
  maxTotalBytes: number;
};

const NO_OUTSIDE: Outside = { paths: new Set(), read: () => null, symlinks: new Set() };
const HASH_CAP = 256 * 1024 * 1024; // larger files get no content hash
const MAX_PATH = 4096; // the schema's limit for a path
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;

function excluded(path: string, opts: GatherOptions): boolean {
  return opts.excludePrefixes.some((p) => path.startsWith(p));
}

/** Whether the working tree still holds the symlink the index records (same target text), without following it. */
function sameLink(abs: string, oid: string | null, skipWorktree: boolean): boolean {
  if (skipWorktree) return true; // sparse: the index entry is the content
  try {
    return lstatSync(abs).isSymbolicLink() && blobId(readlinkSync(abs, { encoding: "buffer" })) === oid;
  } catch {
    return false;
  }
}

export function inScope(path: string, opts: GatherOptions): boolean {
  if (excluded(path, opts)) return false;
  return opts.scope === "." || path.startsWith(opts.scope + "/");
}

/** A path UnderGit can't record faithfully: not UTF-8, too long, or with a backslash (spec §3: forward slashes only). */
function unusable(p: GitPath): boolean {
  return !p.ok || p.path.length > MAX_PATH || !isRepoPath(p.path.replace(/\/$/, ""));
}

function example(path: string): string {
  return path.length > 200 ? path.slice(0, 200) + "…" : path;
}

const byPath = <T extends { path: string }>(a: T, b: T) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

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
function withinBudget(list: { path: string; size: number }[], opts: GatherOptions): Set<string> {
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

/** Files of a commit, read from git's object store. Nothing is written to disk and nothing is fetched. */
export function gatherCommit(root: string, commit: string, opts: GatherOptions): Gathered {
  const skipped: Skipped[] = [];
  const blobs: { path: string; oid: string }[] = [];
  const outsideBlobs = new Map<string, string>();
  const outsideLinks = new Set<string>();
  for (const e of listTree(root, commit)) {
    if (!inScope(e.path, opts)) {
      if (e.ok && e.type === "blob" && !excluded(e.path, opts)) (e.mode === "120000" ? outsideLinks.add(e.path) : outsideBlobs.set(e.path, e.oid));
      continue;
    }
    if (unusable(e)) skipped.push({ kind: "excluded", path: example(e.path) });
    else if (e.mode === "160000") skipped.push({ kind: "excluded", path: e.path }); // submodule
    else if (e.mode === "120000") skipped.push({ kind: "symlink-skipped", path: e.path });
    else if (e.type === "blob") blobs.push({ path: e.path, oid: e.oid });
  }
  const sizes = objectSizes(root, [...blobs.map((b) => b.oid), ...outsideBlobs.values()], [commit]);
  const wanted: { path: string; oid: string; size: number }[] = [];
  for (const b of blobs) {
    const size = sizes.get(b.oid);
    if (size === null || size === undefined) skipped.push({ kind: "missing-object", path: b.path }); // partial clone
    else wanted.push({ ...b, size });
  }
  wanted.sort(byPath);
  const limited = limit(wanted, opts, skipped);
  const toRead = withinBudget(limited, opts);
  const content = readBlobs(root, limited.filter((w) => toRead.has(w.path)));
  const files = limited.map((w): RawFile => {
    if (!toRead.has(w.path)) {
      skipped.push({ kind: "too-large", path: w.path });
      return { path: w.path, bytes: w.size, content: null, contentHash: w.oid };
    }
    return { path: w.path, bytes: w.size, content: content.get(w.oid) ?? Buffer.alloc(0), contentHash: w.oid };
  });
  const outside: Outside = outsideBlobs.size === 0 && outsideLinks.size === 0 ? NO_OUTSIDE : {
    paths: new Set(outsideBlobs.keys()),
    symlinks: outsideLinks,
    read: (path) => {
      const oid = outsideBlobs.get(path);
      const size = oid ? sizes.get(oid) : null;
      if (!oid || size === null || size === undefined || size > opts.maxFileBytes) return null;
      return readBlobs(root, [{ oid, size }]).get(oid) ?? null;
    },
  };
  return { files, skipped, dirty: false, outside };
}

/**
 * Files of the working tree: tracked files (and untracked ones if asked). `dirty` is true when anything inside the
 * scope differs from HEAD as git would see it: a file added, deleted, changed or changed in type, staged or not, or
 * an untracked file included. Content is compared after git's own line-ending normalisation (never by running a
 * filter); files under a filter attribute (Git LFS…) can't be compared and are a limitation; sparse-checkout
 * entries are read from the index.
 */
export function gatherWorkingTree(root: string, head: string, includeUntracked: boolean, opts: GatherOptions): Gathered {
  const skipped: Skipped[] = [];
  const realRoot = realpathSync(root);
  const headTree = new Map<string, string>();
  const headLinks = new Map<string, string>(); // symlinks committed in HEAD: path → blob id of the link's target text
  for (const e of listTree(root, head)) {
    if (!e.ok || e.type !== "blob" || !inScope(e.path, opts)) continue;
    (e.mode === "120000" ? headLinks : headTree).set(e.path, e.oid);
  }

  let dirty = false;
  type Candidate = { path: string; tracked: boolean; indexOid: string | null; skipWorktree: boolean; link: boolean };
  const candidates: Candidate[] = [];
  const indexed = new Set<string>();
  const outsidePaths = new Set<string>();
  const outsideLinks = new Set<string>();
  for (const e of listIndex(root)) {
    if (!inScope(e.path, opts)) {
      if (e.ok && e.mode !== "160000" && !excluded(e.path, opts)) (e.mode === "120000" ? outsideLinks.add(e.path) : outsidePaths.add(e.path));
      continue;
    }
    if (unusable(e)) {
      skipped.push({ kind: "excluded", path: example(e.path) });
      continue;
    }
    indexed.add(e.path);
    if (e.mode === "160000") {
      skipped.push({ kind: "excluded", path: e.path }); // submodule
      continue;
    }
    candidates.push({ path: e.path, tracked: true, indexOid: e.oid, skipWorktree: e.skipWorktree, link: e.mode === "120000" });
  }
  if ([...headTree.keys()].some((p) => !indexed.has(p))) dirty = true; // deleted from the index
  if (includeUntracked) {
    for (const p of listUntracked(root)) {
      if (!inScope(p.path, opts)) continue;
      if (unusable(p)) skipped.push({ kind: "excluded", path: example(p.path) });
      else if (p.path.endsWith("/")) skipped.push({ kind: "excluded", path: p.path.slice(0, -1) }); // a nested repository
      else candidates.push({ path: p.path, tracked: false, indexOid: null, skipWorktree: false, link: false });
    }
  }

  type Wanted = Candidate & { size: number };
  const wanted: Wanted[] = [];
  const fromIndex: Wanted[] = []; // sparse checkout: the index holds what git considers the content
  for (const c of candidates) {
    if (c.link) {
      // A symlink tracked as a symlink is never read (spec §2), but it is only a change when it differs from HEAD's:
      // staged differently, or now pointing somewhere else, or no longer a symlink.
      if (c.indexOid !== headLinks.get(c.path) || !sameLink(join(root, c.path), c.indexOid, c.skipWorktree)) dirty = true;
      skipped.push({ kind: "symlink-skipped", path: c.path });
      continue;
    }
    if (c.tracked && !headTree.has(c.path)) dirty = true; // added to the index (or changed from a symlink in HEAD)
    if (c.skipWorktree && c.indexOid) {
      fromIndex.push({ ...c, size: 0 });
      continue;
    }
    const abs = join(root, c.path);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      if (c.tracked) dirty = true; // deleted in the working tree
      continue;
    }
    if (st.isSymbolicLink() || !isInside(realRoot, abs)) {
      skipped.push({ kind: "symlink-skipped", path: c.path });
      if (c.tracked) dirty = true; // a tracked regular file now a symlink, or reached through one
      continue;
    }
    if (!st.isFile()) {
      skipped.push({ kind: "excluded", path: c.path });
      if (c.tracked) dirty = true; // replaced by a folder or something else
      continue;
    }
    if (!c.tracked) dirty = true;
    wanted.push({ ...c, size: st.size });
  }

  const sizes = objectSizes(root, fromIndex.map((w) => w.indexOid ?? ""), [head]);
  for (const w of fromIndex) {
    const size = sizes.get(w.indexOid ?? "");
    if (size === null || size === undefined) skipped.push({ kind: "missing-object", path: w.path });
    else wanted.push({ ...w, size });
  }
  wanted.sort(byPath);
  const limited = limit(wanted, opts, skipped);

  const attrs = checkAttrs(root, limited.filter((w) => !w.skipWorktree).map((w) => w.path));
  const autocrlf = (configValue(root, "core.autocrlf") ?? "false").toLowerCase();
  const budget = withinBudget(limited, opts);
  // Only the sparse entries within the caps are read from git: one over them is listed, never loaded.
  const indexBlobs = readBlobs(root, limited.filter((w) => w.skipWorktree && budget.has(w.path)).map((w) => ({ oid: w.indexOid ?? "", size: w.size })));

  const files: RawFile[] = [];
  const bigHashless: { path: string; size: number }[] = [];
  for (const w of limited) {
    if (w.skipWorktree) {
      const content = indexBlobs.get(w.indexOid ?? "") ?? null;
      const readable = content !== null && budget.has(w.path);
      if (!readable) skipped.push({ kind: "too-large", path: w.path });
      files.push({ path: w.path, bytes: w.size, content: readable ? content : null, contentHash: w.indexOid });
      if (w.indexOid !== headTree.get(w.path)) dirty = true; // staged change in a sparse entry
      continue;
    }
    const abs = join(root, w.path);
    const a = attrs.get(w.path) ?? { text: "unspecified", eol: "unspecified", filter: "unspecified" };
    const filtered = a.filter !== "unspecified" && a.filter !== "unset";
    if (filtered) skipped.push({ kind: "filtered", path: w.path });
    const expectedOid = w.tracked ? headTree.get(w.path) : undefined;

    if (!budget.has(w.path)) {
      skipped.push({ kind: "too-large", path: w.path });
      const hash = filtered ? null : fileHash(abs, w.size);
      files.push({ path: w.path, bytes: w.size, content: null, contentHash: hash });
      if (hash === null && !filtered) bigHashless.push({ path: w.path, size: w.size });
      else if (w.tracked && !filtered && hash !== expectedOid) dirty = true;
      continue;
    }
    const raw = readNoFollow(abs);
    if (raw === null) {
      skipped.push({ kind: "symlink-skipped", path: w.path }); // changed under us into something else
      if (w.tracked) dirty = true;
      continue;
    }
    if (filtered) {
      // What git stores is the filter's output, which UnderGit won't produce: no hash, no comparison.
      files.push({ path: w.path, bytes: raw.length, content: raw, contentHash: null });
      continue;
    }
    let content = raw;
    let hash = blobId(raw);
    if (hash !== expectedOid && convertsEol(a, autocrlf) && !isBinary(raw) && raw.includes(13)) {
      const normalised = Buffer.from(raw.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
      content = normalised;
      hash = blobId(normalised);
    }
    files.push({ path: w.path, bytes: content.length, content, contentHash: hash });
    if (w.tracked && hash !== expectedOid) dirty = true;
  }
  // Files too big to hash: compare their size with the committed blob's.
  if (bigHashless.length) {
    const headSizes = objectSizes(root, bigHashless.map((b) => headTree.get(b.path) ?? ""), [head]);
    for (const b of bigHashless) if (headSizes.get(headTree.get(b.path) ?? "") !== b.size) dirty = true;
  }

  const outside: Outside = outsidePaths.size === 0 && outsideLinks.size === 0 ? NO_OUTSIDE : {
    paths: outsidePaths,
    symlinks: outsideLinks,
    read: (path) => {
      if (!outsidePaths.has(path)) return null;
      const abs = join(root, path);
      try {
        const st = lstatSync(abs);
        if (!st.isFile() || st.size > opts.maxFileBytes || !isInside(realRoot, abs)) return null;
      } catch {
        return null;
      }
      return readNoFollow(abs);
    },
  };
  return { files, skipped, dirty, outside };
}

/** Whether git converts CRLF to LF when it stores this file (attributes, else core.autocrlf). Filters are separate. */
function convertsEol(a: { text: string; eol: string }, autocrlf: string): boolean {
  if (a.text === "unset") return false; // -text, binary
  if (a.text === "set" || a.text === "auto") return true;
  if (a.eol === "crlf" || a.eol === "lf") return true;
  return autocrlf === "true" || autocrlf === "input";
}

function limit<T extends { path: string }>(items: T[], opts: GatherOptions, skipped: Skipped[]): T[] {
  if (items.length <= opts.maxFiles) return items;
  for (const it of items.slice(opts.maxFiles)) skipped.push({ kind: "excluded", path: it.path });
  return items.slice(0, opts.maxFiles);
}

/** True when the real location of `abs` (every symlinked directory resolved) is inside the repository. */
function isInside(realRoot: string, abs: string): boolean {
  try {
    const real = realpathSync(abs);
    return real === realRoot || real.startsWith(realRoot + sep);
  } catch {
    return false;
  }
}

/**
 * Reads a regular file without following a symlink in its last component and without blocking on a FIFO: the file
 * is opened first and checked through its descriptor, so it can't be swapped between the check and the read.
 */
function readNoFollow(abs: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(abs, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < buf.length) {
      const n = readSync(fd, buf, off, buf.length - off, off);
      if (n <= 0) break;
      off += n;
    }
    return off === buf.length ? buf : buf.subarray(0, off);
  } finally {
    closeSync(fd);
  }
}

/** Blob id of a file read in chunks (for files over the size cap), or null past HASH_CAP. */
function fileHash(abs: string, size: number): string | null {
  if (size > HASH_CAP) return null;
  const hash = createHash("sha1").update(`blob ${size}\0`);
  let fd: number;
  try {
    fd = openSync(abs, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n: number;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}
