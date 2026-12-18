// Git for the landing sample's tests (test/landing-sample-source.test.ts, test/landing-sample-git.test.ts; Codex review
// 6 rounds 7 to 9): the independent HEAD check, written apart from the generator's Git (src/web/build/sample-bundle.ts)
// so the two can't share a mistake, and the isolated settings the partial-clone fixture runs its clone with (BR-71).
// Since round 11 (BR-78) the HEAD check reads no system configuration either.
import { execFileSync } from "node:child_process";
import { gitBinary } from "../../src/node/git.ts";
import { dirname, join, resolve } from "node:path";

export const FOLDER = "site/sample-repo";

/**
 * Git in `repo` and nowhere else (round 7, BR-59): an environment of its own, with none of the caller's GIT_* variables
 * (GIT_DIR, GIT_WORK_TREE and the like would choose another checkout) and no looking above `repo` for a repository.
 * Offline, and blind to replacement refs (round 8, BR-65, BR-66): no lazy fetch from a partial clone's promisor remote,
 * no prompt, the commit's own objects; and no transport at all, whatever a user's settings allow (round 9, BR-71: an
 * empty GIT_ALLOW_PROTOCOL allows none, and wins over `protocol.<name>.allow` in any configuration, where
 * `protocol.allow=never` is only a default they override).
 */
export const gitIn = (repo: string) => (...args: string[]) =>
  execFileSync(gitBinary(), ["-C", resolve(repo), "-c", "protocol.allow=never", "--no-replace-objects", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    env: headEnv(repo),
  });

/**
 * The environment of `gitIn` (exported so a test can check its transports before asking Git anything: BR-75). No
 * system configuration (round 11, BR-78): only the user's own, from HOME, which a test controls.
 */
export const headEnv = (repo: string): NodeJS.ProcessEnv => ({
  PATH: process.env["PATH"], HOME: process.env["HOME"], GIT_CEILING_DIRECTORIES: dirname(resolve(repo)),
  GIT_NO_LAZY_FETCH: "1", GIT_PROTOCOL_FROM_USER: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1",
  GIT_ALLOW_PROTOCOL: "", GIT_CONFIG_NOSYSTEM: "1",
});

/**
 * HEAD's sample in `repo`, read with Git directly, independently of the generator: each file's path and bytes. Names
 * are read NUL-delimited, as Git stores them (round 7, BR-61: a plain listing quotes `café.ts`).
 */
export function headSample(repo: string): Record<string, Buffer> {
  const git = gitIn(repo);
  const names = git("ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD", "--", FOLDER).toString("utf8").split("\0").filter(Boolean);
  const listed = names.map((p) => p.slice(FOLDER.length + 1)).sort();
  return Object.fromEntries(listed.map((p) => [p, git("show", `HEAD:${FOLDER}/${p}`)]));
}

/**
 * The environment the partial-clone fixture runs Git with (round 9, BR-71): none of the caller's settings. `home` (an
 * empty temporary folder) stands for HOME and XDG_CONFIG_HOME, the system and global configuration files are not read,
 * and `allow` is the only transport Git may use (`file` for the fixture's clone, none for reading it): so no
 * `url.*.insteadOf` of the caller's can turn its `file://` source into a network address, and if one did, Git would
 * refuse the transport rather than connect.
 */
export function isolatedGit(home: string, allow: "file" | ""): NodeJS.ProcessEnv {
  return {
    PATH: process.env["PATH"], HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: allow, GIT_TERMINAL_PROMPT: "0",
  };
}

/** Git as a reader runs it in a clone, with arguments: its output as bytes. */
export type Run = (...args: string[]) => Buffer;

/** The lines `git config <args>` prints; none when nothing is set (Git's status 1), any other failure thrown. */
function configLines(run: Run, ...args: string[]): string[] {
  try {
    return run("config", ...args).toString("utf8").split("\n").filter(Boolean);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw e;
  }
}

/**
 * The promisor remotes Git sees in a clone, by name, as Git reads them: the one `extensions.partialClone` names, and
 * every remote with `promisor` true or a `partialCloneFilter`, from every file of the configuration in force (round 12,
 * BR-80: one in a system file counts as much as the clone's own). Lookups only: they connect to nothing.
 */
export function promisorRemotes(run: Run): string[] {
  const names = new Set(configLines(run, "--get-all", "extensions.partialclone").map((n) => n.trim()));
  for (const l of configLines(run, "--type=bool", "--get-regexp", "^remote\\..+\\.promisor$")) {
    const m = /^remote\.(.+)\.promisor true$/.exec(l);
    if (m) names.add(m[1]!);
  }
  for (const l of configLines(run, "--get-regexp", "^remote\\..+\\.partialclonefilter$"))
    names.add(l.replace(/^remote\.(.+)\.partialclonefilter(?: .*)?$/, "$1"));
  return [...names].sort();
}

/** The files of the configuration in force, each as its scope and origin ("global file:/…/.gitconfig"), sorted. */
export function configSources(run: Run): string[] {
  return [...new Set(configLines(run, "--list", "--show-scope", "--show-origin").map((l) => l.split("\t").slice(0, 2).join(" ")))].sort();
}
