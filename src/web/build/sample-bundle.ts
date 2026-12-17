// The landing page's sample, made immutable (Codex review 6 rounds 5 and 6, BR-46, BR-53). The sample app
// (site/sample-repo/) is kept as a committed module, src/web/build/sample-files.ts: every file's path and text. The
// site's build scans that module in memory (landing-sample.ts) and never opens the folder.
//
// This file writes the module, by hand (`npm run sample:bundle`, or `npm run sample:bundle -- <commit>`), from the
// sample as a commit holds it: HEAD's Git tree unless another commit is named, never the folder. A tree can't change
// while it is read and Git never follows a symlink in it, so nothing done to the folder (a swap, a symlink, an edit in
// place) can reach the module; an edit reaches it only once it is committed. Every entry of the tree is checked before
// any file's contents are read: only regular files are taken, and a symlink (the sample itself too) or a submodule
// refuses the whole sample. Text that isn't UTF-8 is refused. Git runs with arguments, never through a shell, and only
// on UnderGit's own repository: the folder this file sits in, three levels up, and nothing a caller's environment says
// (round 7, BR-59). Every GIT_* variable is dropped (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY,
// GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_COMMON_DIR, GIT_NAMESPACE, GIT_CONFIG_* and the rest), and Git may not look for
// a repository above that folder, so a folder that isn't one is refused rather than read as the repository around it.
// The output is a diff to read before committing; test/landing-sample-source.test.ts checks that the module is exactly
// HEAD's sample.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
/** The sample app's folder in UnderGit's own repository: read from a commit's tree, never from the folder. */
export const SAMPLE_PATH = "site/sample-repo";
/** The generated module the build reads. */
export const SAMPLE_MODULE = join(ROOT, "src", "web", "build", "sample-files.ts");

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** The modes of a regular file in a Git tree; 120000 is a symlink, 160000 a submodule. */
const REGULAR = new Set(["100644", "100755"]);

/**
 * The environment Git runs with: the caller's, less every GIT_* variable (any of which may choose another repository,
 * work tree, index, object store or configuration), and with Git kept from looking above `repo` for a repository.
 */
export function gitEnv(repo: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) out[k] = v;
  out["GIT_CEILING_DIRECTORIES"] = dirname(resolve(repo));
  return out;
}

/**
 * Runs Git in `repo` (`-C`, with `gitEnv`), with arguments (no shell); its output as bytes. Replace refs are ignored:
 * the tree is the commit's.
 */
function git(repo: string, args: string[]): Buffer {
  const at = resolve(repo);
  return execFileSync("git", ["-C", at, "--no-replace-objects", "--literal-pathspecs", ...args], { cwd: at, env: gitEnv(at), maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** The sample's files as commit `rev` of `repo` holds them, by path (sorted), each as its text. */
export function readSampleTree(rev = "HEAD", repo = ROOT): Record<string, string> {
  if (!/^[\w./^~:@{}-]+$/.test(rev) || rev.startsWith("-")) throw new Error(`Not a revision: ${rev}`);
  const commit = git(repo, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).toString("utf8").trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error(`Not a commit: ${rev}`);
  const listing = git(repo, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", SAMPLE_PATH]);
  // Every entry is checked first: no file's contents are read from a tree that holds anything but regular files.
  const entries: { rel: string; oid: string }[] = [];
  let at = 0;
  for (let end = listing.indexOf(0, at); end >= 0; at = end + 1, end = listing.indexOf(0, at)) {
    const record = listing.subarray(at, end);
    const tab = record.indexOf(9);
    const [mode, type, oid] = record.subarray(0, tab).toString("latin1").split(" ");
    let path: string;
    try {
      path = utf8.decode(record.subarray(tab + 1));
    } catch {
      throw new Error("The sample holds a path that isn't UTF-8.");
    }
    if (tab < 0 || !mode || !type || !oid) throw new Error(`Git listed something unexpected for the sample: ${path}`);
    const rel = path.startsWith(`${SAMPLE_PATH}/`) ? path.slice(SAMPLE_PATH.length + 1) : path;
    if (mode === "120000") throw new Error(`The sample holds a symlink, which a scan never follows: ${rel}`);
    if (mode === "160000") throw new Error(`The sample holds a submodule, which isn't the sample's own: ${rel}`);
    if (!REGULAR.has(mode) || type !== "blob" || !/^[0-9a-f]{40,64}$/.test(oid)) throw new Error(`The sample holds something that is not a regular file: ${rel}`);
    if (rel === path) throw new Error(`The sample (${SAMPLE_PATH}) must be a folder of its own, not a file.`);
    entries.push({ rel, oid });
  }
  if (!entries.length) throw new Error(`Commit ${rev} holds no sample at ${SAMPLE_PATH}/.`);
  const out = entries.map(({ rel, oid }): [string, string] => {
    try {
      return [rel, utf8.decode(git(repo, ["cat-file", "blob", oid]))];
    } catch (e) {
      if (e instanceof TypeError) throw new Error(`The sample's file isn't UTF-8 text: ${rel}`);
      throw e;
    }
  });
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The module's text for `files`: one line per file, its path (a computed key, so a file named `__proto__` is kept as
 * one, Codex BR-54) and its text, both as JSON strings.
 */
export function bundleSource(files: Record<string, string>): string {
  const lines = Object.entries(files).map(([path, text]) => `  [${JSON.stringify(path)}]: ${JSON.stringify(text)},`);
  return `// Generated by src/web/build/sample-bundle.ts from site/sample-repo/ as a commit holds it (\`npm run sample:bundle\`):
// do not edit by hand. The landing page's sample app, every file's path and text, which the site's build scans in
// memory (Codex BR-46, BR-53). test/landing-sample-source.test.ts checks that it is exactly HEAD's sample.
export const SAMPLE_FILES: Readonly<Record<string, string>> = Object.freeze({
${lines.join("\n")}
});
`;
}

// Run by hand: `npm run sample:bundle [-- <commit>]` writes the module from that commit (HEAD by default).
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const rev = process.argv[2] ?? "HEAD";
  const text = bundleSource(readSampleTree(rev));
  let before = "";
  try {
    before = readFileSync(SAMPLE_MODULE, "utf8");
  } catch {
    // no module yet
  }
  const name = relative(ROOT, SAMPLE_MODULE);
  if (before === text) console.log(`${name}: unchanged (the sample at ${rev}).`);
  else {
    writeFileSync(SAMPLE_MODULE, text);
    console.log(`${name}: written from the sample at ${rev}. Read the diff before committing it.`);
  }
}
