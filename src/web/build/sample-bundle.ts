// The landing page's sample, made immutable (Codex review 6 rounds 5 and 6, BR-46, BR-53). The sample app
// (site/sample-repo/) is kept as a committed module, src/web/build/sample-files.ts: every file's path and text. The
// site's build scans that module in memory (landing-sample.ts) and never opens the folder.
//
// This file writes the module, by hand (`npm run sample:bundle`, or `npm run sample:bundle -- <commit>`), from the
// sample as a commit holds it: HEAD's Git tree unless another commit is named, never the folder. A tree can't change
// while it is read and Git never follows a symlink in it, so nothing done to the folder (a swap, a symlink, an edit in
// place) can reach the module; an edit reaches it only once it is committed. Every entry of the tree is checked before
// any file's contents are read: only regular files are taken, and a symlink (the sample itself too) or a submodule
// refuses the whole sample. Text that isn't UTF-8 is refused. Git runs with arguments, never through a shell, at the
// absolute path the CLI finds (`gitBinary`: absolute PATH entries only, round 17, BR-92), and only
// on UnderGit's own repository: the folder this file sits in, three levels up, and nothing a caller's environment says
// (round 7, BR-59). Every GIT_* variable is dropped (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY,
// GIT_ALTERNATE_OBJECT_DIRECTORIES, GIT_COMMON_DIR, GIT_NAMESPACE, GIT_CONFIG_* and the rest), and Git may not look for
// a repository above that folder, so a folder that isn't one is refused rather than read as the repository around it.
// Git runs offline, with the safeguards the CLI's own Git has (src/node/git.ts; round 8, BR-65): no lazy fetch from a
// partial clone's promisor remote, no transport at all (round 9, BR-71: an empty GIT_ALLOW_PROTOCOL, which no
// configuration overrides; `protocol.allow=never` is only a default that a user's `protocol.<name>.allow` outranks), no
// prompt, and no replacement refs (BR-66). A file a partial clone doesn't hold is refused, clearly, rather than fetched.
// The output is a diff to read before committing; test/landing-sample-source.test.ts checks that the module is exactly
// HEAD's sample.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gitBinary } from "../../node/git.ts";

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
 * work tree, index, object store or configuration), with Git kept from looking above `repo` for a repository, and
 * offline (round 8, BR-65): no lazy fetch of a missing object, no transport whatever a user's settings allow (round 9,
 * BR-71: GIT_ALLOW_PROTOCOL set and empty allows none, and wins over any `protocol.*` setting), no prompt, no
 * replacement refs (BR-66), no optional lock.
 */
export function gitEnv(repo: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) out[k] = v;
  return Object.assign(out, {
    GIT_CEILING_DIRECTORIES: dirname(resolve(repo)),
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: "",
    GIT_PROTOCOL_FROM_USER: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
  });
}

/**
 * Runs Git in `repo` (`-C`, with `gitEnv`), with arguments (no shell); its output as bytes. Replace refs are ignored
 * (the tree is the commit's) and no transport is allowed (`gitEnv`; the `-c` below is a second, weaker default), so
 * nothing is fetched (BR-65, BR-71).
 */
function git(repo: string, args: string[]): Buffer {
  const at = resolve(repo);
  return execFileSync(gitBinary(), ["-C", at, "-c", "protocol.allow=never", "--no-replace-objects", "--literal-pathspecs", ...args], { cwd: at, env: gitEnv(at), maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** Git's own reason for a failure, from its error output: its first fatal: or error: line, if any. */
function reason(e: unknown): string {
  const err = (e as { stderr?: Buffer | string }).stderr?.toString() ?? "";
  return err.split("\n").map((l) => l.trim()).find((l) => /^(fatal|error):/.test(l)) ?? (e instanceof Error ? e.message : String(e));
}

/** The sample's files as commit `rev` of `repo` holds them, by path (sorted), each as its text. */
export function readSampleTree(rev = "HEAD", repo = ROOT): Record<string, string> {
  if (!/^[\w./^~:@{}-]+$/.test(rev) || rev.startsWith("-")) throw new Error(`Not a revision: ${rev}`);
  const commit = git(repo, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).toString("utf8").trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error(`Not a commit: ${rev}`);
  let listing: Buffer;
  try {
    listing = git(repo, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", SAMPLE_PATH]);
  } catch (e) {
    throw new Error(`The sample's tree at ${rev} isn't in this checkout (a partial clone?), and UnderGit never fetches it: ${reason(e)}`);
  }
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
    let bytes: Buffer;
    try {
      bytes = git(repo, ["cat-file", "blob", oid]);
    } catch (e) {
      throw new Error(`The sample's file ${rel} isn't in this checkout (a partial clone?), and UnderGit never fetches it: ${reason(e)}`);
    }
    try {
      return [rel, utf8.decode(bytes)];
    } catch {
      throw new Error(`The sample's file isn't UTF-8 text: ${rel}`);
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
