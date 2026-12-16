// Every git command gitviz runs goes through here. Read-only plumbing only: no command that can run hooks, filters
// or an fsmonitor from the scanned repository's config (AGENTS.md P0: never execute anything from a scanned repo).
import { spawnSync } from "node:child_process";

// Settings that stop a repository's own config from making git run a program.
const SAFE_CONFIG = [
  "-c", "core.fsmonitor=false",
  "-c", "core.untrackedCache=false",
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.quotePath=false",
];

const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_OPTIONAL_LOCKS: "0", // never write the index while reading
  GIT_TERMINAL_PROMPT: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
};
delete ENV.GIT_DIR;
delete ENV.GIT_WORK_TREE;
delete ENV.GIT_INDEX_FILE;

export class GitError extends Error {}

export function git(cwd: string, args: string[], input?: Buffer | string): Buffer {
  const res = spawnSync("git", [...SAFE_CONFIG, ...args], {
    cwd,
    env: ENV,
    input,
    maxBuffer: 4 * 1024 * 1024 * 1024,
    shell: false,
  });
  if (res.error) throw new GitError(`git ${args[0]} could not run: ${res.error.message}`);
  if (res.status !== 0) {
    const msg = res.stderr.toString("utf8").trim().split("\n")[0] ?? "";
    throw new GitError(`git ${args[0]} failed: ${msg}`);
  }
  return res.stdout;
}

const text = (cwd: string, args: string[]) => git(cwd, args).toString("utf8").trim();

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

/** The repository's identity: its first (root) commit, which survives renames and clones. */
export function repoIdOf(root: string, commit: string): string {
  const roots = text(root, ["rev-list", "--max-parents=0", commit]).split("\n").filter(Boolean).sort();
  if (!roots[0]) throw new GitError("Could not find the repository's first commit.");
  return roots[0];
}

export type TreeEntry = { mode: string; type: string; oid: string; size: number | null; path: string };

/** All entries of a commit's tree, recursively (`git ls-tree -r --long`). */
export function listTree(root: string, commit: string): TreeEntry[] {
  const out = git(root, ["ls-tree", "-r", "-z", "--long", "--full-tree", commit]).toString("utf8");
  const entries: TreeEntry[] = [];
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const tab = rec.indexOf("\t");
    const [mode = "", type = "", oid = "", size = ""] = rec.slice(0, tab).split(/ +/);
    entries.push({ mode, type, oid, size: size === "-" ? null : Number(size), path: rec.slice(tab + 1) });
  }
  return entries;
}

export type IndexEntry = { mode: string; oid: string; path: string };

/** Tracked paths as the index has them (`git ls-files -s`); a conflicted path is listed once. */
export function listIndex(root: string): IndexEntry[] {
  const out = git(root, ["ls-files", "-z", "-s", "--cached"]).toString("utf8");
  const seen = new Map<string, IndexEntry>();
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const tab = rec.indexOf("\t");
    const [mode = "", oid = ""] = rec.slice(0, tab).split(" ");
    const path = rec.slice(tab + 1);
    if (!seen.has(path)) seen.set(path, { mode, oid, path });
  }
  return [...seen.values()];
}

/** Untracked files that are not ignored. */
export function listUntracked(root: string): string[] {
  return git(root, ["ls-files", "-z", "--others", "--exclude-standard"]).toString("utf8").split("\0").filter(Boolean);
}

/** Reads blobs by id in one `git cat-file --batch` call (no filters, no textconv). */
export function readBlobs(root: string, oids: string[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  const unique = [...new Set(oids)];
  if (unique.length === 0) return result;
  const out = git(root, ["cat-file", "--batch"], unique.join("\n") + "\n");
  let pos = 0;
  while (pos < out.length) {
    const nl = out.indexOf(10, pos);
    if (nl === -1) break;
    const header = out.subarray(pos, nl).toString("utf8").split(" ");
    pos = nl + 1;
    if (header[1] === "missing" || header.length < 3) continue;
    const size = Number(header[2]);
    result.set(header[0] ?? "", out.subarray(pos, pos + size));
    pos += size + 1; // content, then a newline
  }
  return result;
}

export type CommitInfo = { sha: string; date: string; author: string; subject: string; refs: string };

/** Recent commits, newest first, for picking two to compare. */
export function recentCommits(root: string, count: number, ref = "HEAD"): CommitInfo[] {
  const fmt = "%H%x1f%cI%x1f%an%x1f%s%x1f%D%x1e";
  const out = text(root, ["log", "--no-color", `--max-count=${count}`, `--format=${fmt}`, resolveCommit(root, ref)]);
  return out.split("\x1e").map((r) => r.trim()).filter(Boolean).map((r) => {
    const [sha = "", date = "", author = "", subject = "", refs = ""] = r.split("\x1f");
    return { sha, date, author, subject, refs };
  });
}
