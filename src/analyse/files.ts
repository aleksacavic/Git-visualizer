// Gathers the files a scan looks at, from a commit (git's objects, nothing checked out) or from the working tree
// (the disk, never following a symlink out of the repository). Spec §2 and AGENTS.md P0.
import { lstatSync, openSync, readSync, closeSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";
import { listIndex, listTree, listUntracked, readBlobs } from "../git.ts";
import { blobId } from "./content.ts";

export type RawFile = {
  path: string;
  bytes: number;
  content: Buffer | null; // null when over the size cap
  contentHash: string | null;
};

export type Skipped = { kind: "excluded" | "symlink-skipped" | "too-large"; path: string };

export type Gathered = { files: RawFile[]; skipped: Skipped[]; dirty: boolean };

export type GatherOptions = {
  scope: string; // "." or a repo-relative directory
  excludePrefixes: string[]; // repo-relative, each ending in "/"
  maxFileBytes: number;
  maxFiles: number;
};

const HASH_CAP = 256 * 1024 * 1024; // larger files get no content hash

export function inScope(path: string, opts: GatherOptions): boolean {
  if (opts.excludePrefixes.some((p) => path.startsWith(p))) return false;
  return opts.scope === "." || path.startsWith(opts.scope + "/");
}

/** Files of a commit, read from git's object store. Nothing is written to disk. */
export function gatherCommit(root: string, commit: string, opts: GatherOptions): Gathered {
  const skipped: Skipped[] = [];
  const wanted: { path: string; oid: string; size: number }[] = [];
  for (const e of listTree(root, commit)) {
    if (!inScope(e.path, opts)) continue;
    if (e.mode === "160000") skipped.push({ kind: "excluded", path: e.path }); // submodule
    else if (e.mode === "120000") skipped.push({ kind: "symlink-skipped", path: e.path });
    else if (e.type === "blob") wanted.push({ path: e.path, oid: e.oid, size: e.size ?? 0 });
  }
  wanted.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const limited = limit(wanted, opts, skipped);
  const blobs = readBlobs(root, limited.filter((w) => w.size <= opts.maxFileBytes).map((w) => w.oid));
  const files = limited.map((w): RawFile => {
    if (w.size > opts.maxFileBytes) {
      skipped.push({ kind: "too-large", path: w.path });
      return { path: w.path, bytes: w.size, content: null, contentHash: w.oid };
    }
    return { path: w.path, bytes: w.size, content: blobs.get(w.oid) ?? Buffer.alloc(0), contentHash: w.oid };
  });
  return { files, skipped, dirty: false };
}

/**
 * Files of the working tree: tracked files (and untracked ones if asked). `dirty` is true when anything inside the
 * scope differs from HEAD: a file added, deleted or changed, staged or not, or an untracked file included.
 */
export function gatherWorkingTree(root: string, head: string, includeUntracked: boolean, opts: GatherOptions): Gathered {
  const skipped: Skipped[] = [];
  const realRoot = realpathSync(root);
  const headTree = new Map<string, string>();
  for (const e of listTree(root, head)) if (e.type === "blob" && inScope(e.path, opts)) headTree.set(e.path, e.oid);

  let dirty = false;
  const candidates: { path: string; tracked: boolean }[] = [];
  const indexed = new Set<string>();
  for (const e of listIndex(root)) {
    if (!inScope(e.path, opts)) continue;
    if (e.mode === "160000") {
      skipped.push({ kind: "excluded", path: e.path }); // submodule
      continue;
    }
    indexed.add(e.path);
    candidates.push({ path: e.path, tracked: true });
  }
  if ([...headTree.keys()].some((p) => !indexed.has(p))) dirty = true; // deleted from the index
  if (includeUntracked) {
    for (const p of listUntracked(root)) if (inScope(p, opts)) candidates.push({ path: p, tracked: false });
  }

  const wanted: { path: string; tracked: boolean; size: number }[] = [];
  for (const c of candidates) {
    if (c.tracked && !headTree.has(c.path)) dirty = true; // added to the index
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
      continue;
    }
    if (!st.isFile()) continue;
    if (!c.tracked) dirty = true;
    wanted.push({ path: c.path, tracked: c.tracked, size: st.size });
  }
  wanted.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const files: RawFile[] = [];
  for (const w of limit(wanted, opts, skipped)) {
    const abs = join(root, w.path);
    let file: RawFile;
    if (w.size > opts.maxFileBytes) {
      skipped.push({ kind: "too-large", path: w.path });
      file = { path: w.path, bytes: w.size, content: null, contentHash: fileHash(abs, w.size) };
    } else {
      const content = readFileSync(abs);
      file = { path: w.path, bytes: content.length, content, contentHash: blobId(content) };
    }
    if (w.tracked && file.contentHash !== headTree.get(w.path)) dirty = true;
    files.push(file);
  }
  return { files, skipped, dirty };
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

/** Blob id of a file read in chunks (for files over the size cap), or null past HASH_CAP. */
function fileHash(abs: string, size: number): string | null {
  if (size > HASH_CAP) return null;
  const hash = createHash("sha1").update(`blob ${size}\0`);
  const fd = openSync(abs, "r");
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n: number;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}
