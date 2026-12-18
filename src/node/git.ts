// Every git command UnderGit runs goes through here. Read-only plumbing only: no command that can run hooks, filters,
// an fsmonitor, a signature verifier or a fetch from the scanned repository's config (AGENTS.md P0: never execute
// anything from a scanned repo; no network calls).
import { spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

// Settings that stop a repository's own config from making git run a program or reach the network.
const SAFE_CONFIG = [
  "-c", "core.fsmonitor=false",
  "-c", "core.untrackedCache=false",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.quotePath=false",
  "-c", "log.showSignature=false", // would run gpg.program on signed commits
  "-c", "protocol.allow=never", // a default only: a user's protocol.<name>.allow outranks it (GIT_ALLOW_PROTOCOL below)
];

/**
 * The environment for git: the caller's, minus every GIT_* variable (GIT_DIR, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY,
 * GIT_EXEC_PATH, GIT_CONFIG_*…: any of them would point git somewhere other than the repository being scanned),
 * plus the few settings UnderGit needs.
 */
const ENV: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("GIT_")));
Object.assign(ENV, {
  GIT_OPTIONAL_LOCKS: "0", // never write the index while reading
  GIT_TERMINAL_PROMPT: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_NO_LAZY_FETCH: "1", // a partial clone must not fetch missing objects (and run its remote's commands)
  GIT_ALLOW_PROTOCOL: "", // no transport at all, whatever any configuration allows (Codex review 6 round 9, BR-71)
});

export class GitError extends Error {}

let gitPath: string | null = null;

/**
 * A program's absolute path, from the absolute entries of PATH only. A relative entry ("." or empty) would be looked
 * up from the scanned repository, which could then supply its own program. Null when it isn't there.
 */
export function findProgram(names: string[]): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    for (const n of names) {
      const p = join(dir, n);
      try {
        if (!statSync(p).isFile()) continue;
        accessSync(p, constants.X_OK);
        return p;
      } catch {
        // not here
      }
    }
  }
  return null;
}

/** git's absolute path (see findProgram). */
export function gitBinary(): string {
  if (gitPath) return gitPath;
  gitPath = findProgram(process.platform === "win32" ? ["git.exe", "git.cmd"] : ["git"]);
  if (!gitPath) throw new GitError("git was not found on PATH (only absolute PATH entries are used).");
  return gitPath;
}

/** The line of git's stderr worth showing: the first fatal:/error: line, else the last non-empty one. */
export function gitErrorLine(stderr: string): string {
  const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /^(fatal|error):/.test(l)) ?? lines[lines.length - 1] ?? "";
}

export function git(cwd: string, args: string[], input?: Buffer | string): Buffer {
  const res = spawnSync(gitBinary(), [...SAFE_CONFIG, ...args], {
    cwd,
    env: ENV,
    input,
    maxBuffer: 1024 * 1024 * 1024,
    shell: false,
  });
  if (res.error) throw new GitError(`git ${args[0]} could not run: ${res.error.message}`);
  if (res.status !== 0) throw new GitError(`git ${args[0]} failed: ${gitErrorLine(res.stderr.toString("utf8"))}`);
  return res.stdout;
}

const text = (cwd: string, args: string[]) => git(cwd, args).toString("utf8").trim();

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/**
 * A path as git printed it. Names that aren't valid UTF-8 can't be stored faithfully in a snapshot: `ok` is false
 * and `path` shows the bytes ≥ 0x80 as %XX, for the limitation's examples.
 */
export type GitPath = { path: string; ok: boolean };

function decodePath(b: Buffer): GitPath {
  try {
    return { path: UTF8.decode(b), ok: true };
  } catch {
    let s = "";
    for (const byte of b) s += byte >= 0x80 ? `%${byte.toString(16).toUpperCase().padStart(2, "0")}` : String.fromCharCode(byte);
    return { path: s, ok: false };
  }
}

/** Splits NUL-terminated records (`-z` output), keeping bytes. */
function records(out: Buffer): Buffer[] {
  const recs: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === 0) {
      if (i > start) recs.push(out.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < out.length) recs.push(out.subarray(start));
  return recs;
}

export function findRoot(dir: string): string {
  try {
    return text(dir, ["rev-parse", "--show-toplevel"]);
  } catch {
    throw new GitError(`Not inside a git repository: ${dir}`);
  }
}

/** Resolves a commit-ish to a full SHA. Refuses anything that could be read as an option. */
export function resolveCommit(root: string, ref: string): string {
  if (!ref || ref.startsWith("-") || /[\0\n]/.test(ref)) throw new GitError(`Not a commit: ${JSON.stringify(ref)}`);
  try {
    return text(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    throw new GitError(`Not a commit in this repository: ${ref}`);
  }
}

export function headCommit(root: string): string | null {
  try {
    return text(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  } catch {
    return null;
  }
}

/**
 * The repository's identity: the root commit reached by following first parents from `commit`, which stays the same
 * when unrelated histories are merged in. A shallow clone can't see its real root, so its identity is unknown (null).
 */
export function repoIdOf(root: string, commit: string): string | null {
  if (text(root, ["rev-parse", "--is-shallow-repository"]) === "true") return null;
  const roots = text(root, ["rev-list", "--first-parent", "--max-parents=0", commit]).split("\n").filter(Boolean);
  const first = roots[roots.length - 1];
  if (!first) throw new GitError("Could not find the repository's first commit.");
  return first;
}

export type TreeEntry = { mode: string; type: string; oid: string } & GitPath;

/** All entries of a commit's tree, recursively. Sizes come separately (objectSizes): a missing blob has none. */
export function listTree(root: string, commit: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const rec of records(git(root, ["ls-tree", "-r", "-z", "--full-tree", commit]))) {
    const tab = rec.indexOf(9);
    const [mode = "", type = "", oid = ""] = rec.subarray(0, tab).toString("utf8").split(/ +/);
    entries.push({ mode, type, oid, ...decodePath(rec.subarray(tab + 1)) });
  }
  return entries;
}

/**
 * Sizes of objects by id; null for an object that isn't in the local store. Never fetches. In a partial clone, where
 * blobs may be missing, `cat-file` refuses outright rather than fetch, so the missing ones are first found by walking
 * `tips` (commits or trees containing the objects) with `rev-list --missing=print`; an object not seen under the
 * tips counts as missing.
 */
export function objectSizes(root: string, oids: string[], tips: string[] = []): Map<string, number | null> {
  const out = new Map<string, number | null>();
  let unique = [...new Set(oids)].filter(Boolean);
  if (unique.length === 0) return out;
  const check = (ids: string[]) => {
    if (ids.length === 0) return;
    const res = git(root, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], ids.join("\n") + "\n").toString("utf8");
    for (const line of res.split("\n")) {
      const [oid = "", size = ""] = line.split(" ");
      if (oid) out.set(oid, size === "missing" ? null : Number(size));
    }
  };
  try {
    check(unique);
    return out;
  } catch (e) {
    if (!(e instanceof GitError) || tips.length === 0) throw e;
  }
  const present = new Set<string>();
  const listing = git(root, ["rev-list", "--objects", "--missing=print", "--no-walk", ...tips]).toString("utf8");
  for (const line of listing.split("\n")) if (line && !line.startsWith("?")) present.add(line.slice(0, line.indexOf(" ") === -1 ? undefined : line.indexOf(" ")));
  for (const id of unique) if (!present.has(id)) out.set(id, null);
  unique = unique.filter((id) => present.has(id));
  check(unique);
  return out;
}

export type IndexEntry = { mode: string; oid: string; skipWorktree: boolean } & GitPath;

/** Tracked paths as the index has them (`git ls-files -s -t`); a conflicted path is listed once. */
export function listIndex(root: string): IndexEntry[] {
  const seen = new Map<string, IndexEntry>();
  for (const rec of records(git(root, ["ls-files", "-z", "-s", "-t", "--cached"]))) {
    const tab = rec.indexOf(9);
    const [tag = "", mode = "", oid = ""] = rec.subarray(0, tab).toString("utf8").split(" ");
    const p = decodePath(rec.subarray(tab + 1));
    if (!seen.has(p.path)) seen.set(p.path, { mode, oid, skipWorktree: tag === "S", ...p });
  }
  return [...seen.values()];
}

/** Untracked files that are not ignored. A nested repository is listed as its folder, with a trailing slash. */
export function listUntracked(root: string): GitPath[] {
  return records(git(root, ["ls-files", "-z", "--others", "--exclude-standard"])).map(decodePath);
}

export type Attrs = { text: string; eol: string; filter: string };

/** The text, eol and filter attributes of each path (`git check-attr`: reads .gitattributes, runs nothing). */
export function checkAttrs(root: string, paths: string[]): Map<string, Attrs> {
  const out = new Map<string, Attrs>();
  if (paths.length === 0) return out;
  const recs = git(root, ["check-attr", "-z", "--stdin", "text", "eol", "filter"], paths.join("\0") + "\0").toString("utf8").split("\0");
  for (let i = 0; i + 2 < recs.length; i += 3) {
    const [path = "", attr = "", value = ""] = recs.slice(i, i + 3);
    const a = out.get(path) ?? { text: "unspecified", eol: "unspecified", filter: "unspecified" };
    if (attr === "text" || attr === "eol" || attr === "filter") a[attr] = value;
    out.set(path, a);
  }
  return out;
}

/** A config value of the repository, or null when unset. Reading config runs nothing. */
export function configValue(root: string, key: string): string | null {
  try {
    return text(root, ["config", "--get", key]) || null;
  } catch {
    return null;
  }
}

/**
 * Reads blobs by id with `git cat-file --batch` (no filters, no textconv), in batches of at most `BATCH_BYTES` so no
 * single buffer grows past what Node handles well. `sizes` gives each blob's size, for batching.
 */
const BATCH_BYTES = 64 * 1024 * 1024;

export function readBlobs(root: string, items: { oid: string; size: number }[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  const unique = [...new Map(items.map((i) => [i.oid, i])).values()];
  let batch: string[] = [];
  let bytes = 0;
  const flush = () => {
    if (batch.length === 0) return;
    const out = git(root, ["cat-file", "--batch"], batch.join("\n") + "\n");
    let pos = 0;
    while (pos < out.length) {
      const nl = out.indexOf(10, pos);
      if (nl === -1) break;
      const header = out.subarray(pos, nl).toString("utf8").split(" ");
      pos = nl + 1;
      if (header[1] === "missing" || header.length < 3) continue;
      const size = Number(header[2]);
      result.set(header[0] ?? "", Buffer.from(out.subarray(pos, pos + size)));
      pos += size + 1; // content, then a newline
    }
    batch = [];
    bytes = 0;
  };
  for (const it of unique) {
    if (bytes + it.size > BATCH_BYTES) flush();
    batch.push(it.oid);
    bytes += it.size;
  }
  flush();
  return result;
}

export type CommitInfo = { sha: string; date: string; author: string; subject: string; refs: string };

/** Recent commits, newest first, for picking two to compare. Fields are NUL-separated: messages can't forge rows. */
export function recentCommits(root: string, count: number, ref = "HEAD"): CommitInfo[] {
  const FIELDS = 5;
  const out = git(root, ["log", "-z", "--no-color", "--no-show-signature", `--max-count=${count}`, "--format=%H%x00%cI%x00%an%x00%s%x00%D", resolveCommit(root, ref)]);
  const tokens = out.toString("utf8").split("\0");
  const rows: CommitInfo[] = [];
  for (let i = 0; i + FIELDS <= tokens.length; i += FIELDS) {
    const [sha = "", date = "", author = "", subject = "", refs = ""] = tokens.slice(i, i + FIELDS);
    if (/^[0-9a-f]{40,64}$/.test(sha)) rows.push({ sha, date, author, subject, refs });
  }
  return rows;
}
