// Reads a folder's files anchored to what its walk found (AGENTS.md: following a symlink out of the scan root is P0;
// Codex review 6, BR-17 and BR-34). Node has no openat, so a read can't name a file relative to an open folder.
// Instead every object is pinned by identity (device and inode): the walk opens each folder without following a
// symlink and checks, through the descriptor, that it is the folder it listed; a read checks every folder on the way
// (each must still be the folder the walk found, none a symlink), then opens the file without following a symlink
// or waiting on a FIFO, and checks, through the descriptor and before a byte is read, that it is the very file the
// walk found. A folder swapped for a symlink, or a file swapped for another, after the walk is refused before its bytes
// are read: the descriptor read from is always a regular file the walk reached from the root without a symlink.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, type Stats } from "node:fs";
import { join } from "node:path";

const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const O_DIRECTORY = constants.O_DIRECTORY ?? 0;

type Id = { dev: number; ino: number };
/** A walked folder: its root, its regular files by path (sorted), and the identity of every folder and file in it. */
export type Walked = { root: string; label: string; files: string[]; ids: Map<string, Id> };
/** Test seam: called after a file's folders are checked, just before it is opened. */
export type OpenHook = (path: string) => void;

const idOf = (st: Stats): Id => ({ dev: st.dev, ino: st.ino });
const same = (id: Id | undefined, st: Stats) => id !== undefined && id.dev === st.dev && id.ino === st.ino;
const abs = (w: { root: string }, rel: string) => (rel ? join(w.root, rel) : w.root);
/** The folders from the root to `dir`, both included: "a/b" → ["", "a", "a/b"]. */
const way = (dir: string) => ["", ...(dir ? dir.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")) : [])];
/** The folder a path is in ("" for the root). */
const parent = (rel: string) => rel.slice(0, Math.max(0, rel.lastIndexOf("/")));

/** Every folder from the root to `dir` is still the folder the walk found there, and none is a symlink. */
function checkWay(w: Walked, dir: string, rel: string = dir): void {
  for (const d of way(dir)) {
    let st: Stats;
    try {
      st = lstatSync(abs(w, d));
    } catch {
      throw new Error(`${w.label} changed while it was read: ${d || "its folder"} is gone (${rel}).`);
    }
    if (st.isSymbolicLink()) throw new Error(`${w.label} holds a symlink, which a scan never follows: ${d || "its folder"} (${rel})`);
    if (!st.isDirectory() || !same(w.ids.get(d), st)) throw new Error(`${w.label} changed while it was read: ${d || "its folder"} is not the folder it was (${rel}).`);
  }
}

/** Walks `root`: its regular files, each folder's entries sorted, depth first. A symlink anywhere (the root too) or anything else is refused. */
export function walkAnchored(root: string, label: string): Walked {
  const top = lstatSync(root);
  if (!top.isDirectory()) throw new Error(`${label} (${root}) must be a folder of its own, not a symlink or a file.`);
  const w: Walked = { root, label, files: [], ids: new Map([["", idOf(top)]]) };
  const visit = (dir: string) => {
    let fd: number;
    try {
      fd = openSync(abs(w, dir), constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    } catch {
      throw new Error(`${label} changed while it was read: ${dir} can't be opened as the folder it was (a symlink, or gone).`);
    }
    const entries: [string, boolean][] = [];
    try {
      if (!same(w.ids.get(dir), fstatSync(fd))) throw new Error(`${label} changed while it was read: ${dir} is not the folder it was.`);
      checkWay(w, dir);
      const pre = dir ? `${dir}/` : "";
      for (const n of readdirSync(abs(w, dir)).sort()) {
        const st = lstatSync(join(abs(w, dir), n));
        if (st.isSymbolicLink()) throw new Error(`${label} holds a symlink, which a scan never follows: ${pre}${n}`);
        if (!st.isDirectory() && !st.isFile()) throw new Error(`${label} holds something that is neither a file nor a folder: ${pre}${n}`);
        w.ids.set(`${pre}${n}`, idOf(st));
        entries.push([`${pre}${n}`, st.isDirectory()]);
      }
      // What was listed came from the folder opened above, still reached from the root without a symlink.
      checkWay(w, dir);
    } finally {
      closeSync(fd);
    }
    for (const [path, isDir] of entries) (isDir ? visit(path) : w.files.push(path));
  };
  visit("");
  return w;
}

/** One file the walk found, read from the very file it found, through folders it found; else an error, unread. */
export function readAnchored(w: Walked, rel: string, beforeOpen?: OpenHook): Uint8Array {
  checkWay(w, parent(rel), rel);
  beforeOpen?.(rel);
  let fd: number;
  try {
    fd = openSync(abs(w, rel), constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch {
    throw new Error(`${w.label} changed while it was read: ${rel} can't be opened as the file it was (a symlink, or gone).`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || !same(w.ids.get(rel), st)) throw new Error(`${w.label} changed while it was read: ${rel} is not the file it was.`);
    const buf = new Uint8Array(st.size);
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
