// Reading and writing UnderGit's own files. A snapshot read back is checked against the schema before use, since it
// is a file on disk that anything could have changed (spec §3; Codex round 2: validate structures and sizes).
// Writing never follows a symlink that lives inside the scanned repository: a hostile repository could commit
// `.undergit` or `.undergit/before/snapshot.json` as a link to a file of the user's (AGENTS.md P0).
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { Snapshot } from "../core/schema.ts";
import { SCHEMA_VERSION } from "../version.ts";

const MAX_SNAPSHOT_BYTES = 512 * 1024 * 1024;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;

export class UnsafeOutputError extends Error {}

/**
 * Checks and creates an output folder. Refuses when a symlink that lives inside `repoRoot` is on the way to it, or
 * when one of `files` already exists there as a symlink. Folders are created one level at a time and checked again.
 */
export function prepareOutputDir(dir: string, repoRoot: string | null, files: string[]): string {
  const abs = resolve(dir);
  const realRoot = repoRoot ? realpathSync(repoRoot) : null;
  const insideRepo = (p: string) => realRoot !== null && (p === realRoot || p.startsWith(realRoot + sep));
  const { root } = parse(abs);
  const parts = abs.slice(root.length).split(sep).filter(Boolean);
  let cur = root;
  for (const part of parts) {
    const next = join(cur, part);
    if (existsSync(next) || isLink(next)) {
      if (isLink(next)) {
        const where = join(realpathSync(cur), part); // where the link itself lives
        if (insideRepo(where) || insideRepo(realpathSync(cur)))
          throw new UnsafeOutputError(`Refusing to write through a symlink inside the repository: ${next}`);
      } else if (!statSync(next).isDirectory()) throw new UnsafeOutputError(`Not a folder: ${next}`);
    } else {
      mkdirSync(next);
      if (isLink(next) || !statSync(next).isDirectory()) throw new UnsafeOutputError(`Could not create the folder ${next} safely.`);
    }
    cur = next;
  }
  for (const f of files) if (isLink(join(abs, f))) throw new UnsafeOutputError(`Refusing to overwrite a symlink: ${join(abs, f)}`);
  return abs;
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Writes JSON to a fresh temporary file (created exclusively, never through a symlink) and renames it into place,
 * so the target is replaced, never written through. Call prepareOutputDir for the folder first.
 */
export function writeJson(path: string, value: unknown): void {
  writeText(path, JSON.stringify(value, null, 2) + "\n");
}

/** Writes text the same safe way as writeJson. */
export function writeText(path: string, text: string): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  if (isLink(path)) throw new UnsafeOutputError(`Refusing to overwrite a symlink: ${path}`);
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW, 0o644);
  try {
    const data = Buffer.from(text);
    let off = 0;
    while (off < data.length) off += writeSync(fd, data, off, data.length - off);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, path);
  } catch (e) {
    unlinkSync(tmp);
    throw e;
  }
}

export function readSnapshot(path: string): Snapshot {
  const size = statSync(path).size;
  if (size > MAX_SNAPSHOT_BYTES) throw new Error(`${path} is too large to be a UnderGit snapshot.`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version !== SCHEMA_VERSION)
    throw new Error(`${path} has snapshot schema ${JSON.stringify(version)}; this UnderGit reads schema ${SCHEMA_VERSION}. Scan again with this version.`);
  const parsed = Snapshot.safeParse(raw);
  if (!parsed.success) throw new Error(`${path} is not a valid UnderGit snapshot: ${parsed.error.issues[0]?.message ?? "unknown problem"}.`);
  return parsed.data;
}
