// The generator of the landing page's sample (src/web/build/sample-bundle.ts; Codex review 6 rounds 6 to 9, BR-17,
// BR-53, BR-59, BR-61, BR-65, BR-66, BR-71), split from test/landing-sample-source.test.ts in round 9. It reads a
// commit's Git tree, never the folder (with every filesystem call on a sample folder trapped,
// test/helpers/sample-trap.ts), in the repository it is given whatever the caller's GIT_* variables say; it refuses,
// before it reads any file's contents, a tree whose sample holds a symlink (the sample itself too) or a submodule, and
// text that isn't UTF-8. Both Git readers, the generator and the independent HEAD check (test/helpers/sample-git.ts),
// run offline (a partial clone's missing file is refused, never fetched; no transport, whatever a user's settings
// allow) and ignore replacement refs; the partial-clone fixture's own clone ignores the caller's Git settings (BR-71).
// No test here can reach the network, even with the guard it checks broken (round 10, BR-75): an address rewrite is
// only looked up (`ls-remote --get-url`, which connects to nothing), and transports are tried only against local
// `file://` sources. The fixture clones only after checking that its address isn't rewritten. Since round 11 (BR-78)
// every check that lets Git use a transport runs with Git's configuration in the test's hands (no system file, the
// user's settings a temporary file of the test's) and first asks the same Git, with the same settings, what the
// address resolves to: only a local `file://` address is ever listed, cloned or left for a reader to fetch from.
// Since round 12 (BR-80) a reader reads a partial clone only with Git's configuration the test's, the generator's too
// (test/helpers/git-config.ts), and only once its promisor remotes, all of them, are known to be the local source.
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { gitBinary } from "../src/node/git.ts";
import { dirname, join } from "node:path";
import { configSources, FOLDER, gitIn, headEnv, headSample, isolatedGit, promisorRemotes, type Run } from "./helpers/sample-git.ts";
import { makeRepo, tempDir, type Repo } from "./helpers/repo.ts";

const { trap, trapped, fsMock, fspMock } = await vi.hoisted(() => import("./helpers/sample-trap.ts"));
vi.mock("node:fs", fsMock);
vi.mock("node:fs/promises", fspMock);
const { configured, cpMock } = await vi.hoisted(() => import("./helpers/git-config.ts"));
vi.mock("node:child_process", cpMock);

const { gitEnv, readSampleTree } = await import("../src/web/build/sample-bundle.ts");

const temps: string[] = [];
const repos: Repo[] = [];
afterAll(() => {
  temps.forEach((d) => rmSync(d, { recursive: true, force: true }));
  repos.forEach((r) => r.cleanup());
});

/** A home folder whose Git settings (global and XDG) say `config`. */
function settings(config: string): string {
  const home = tempDir("undergit-user-home-");
  temps.push(home);
  writeFileSync(join(home, ".gitconfig"), config);
  mkdirSync(join(home, ".config", "git"), { recursive: true });
  writeFileSync(join(home, ".config", "git", "config"), config);
  return home;
}

describe("Git's inherited settings can't select another checkout (BR-59)", () => {
  /** Two repositories whose samples differ. */
  const two = () => {
    const mine = makeRepo({ [`${FOLDER}/README.md`]: "# mine\n" });
    const other = makeRepo({ [`${FOLDER}/README.md`]: "# other\n", [`${FOLDER}/other.ts`]: "export const other = 1;\n" });
    repos.push(mine, other);
    mine.commit("mine");
    other.commit("other");
    return { mine, other };
  };
  /** Runs `f` with Git's repository-selection variables pointing at `other`, as a shell set up for it would. */
  const pointedAt = <T>(other: string, f: () => T): T => {
    const set = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, ".git", "index") };
    const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
    Object.assign(process.env, set);
    try {
      return f();
    } finally {
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };

  it("the generator and the HEAD check read the repository they are given, whatever GIT_DIR and GIT_WORK_TREE say", () => {
    const { mine, other } = two();
    expect(pointedAt(other.dir, () => readSampleTree("HEAD", mine.dir))).toEqual({ "README.md": "# mine\n" });
    const head = pointedAt(other.dir, () => headSample(mine.dir));
    expect(Object.keys(head)).toEqual(["README.md"]);
    expect(head["README.md"]!.toString("utf8")).toBe("# mine\n");
  });

  it("a folder that isn't a repository of its own is refused, not read as the repository around it", () => {
    const { other } = two();
    const inner = join(other.dir, "inner");
    mkdirSync(inner);
    expect(() => readSampleTree("HEAD", inner)).toThrow();
    expect(() => headSample(inner)).toThrow();
  });
});

describe("the HEAD check reads every file name as Git stores it (BR-61)", () => {
  it("names a file café.ts as the generator does, with the same bytes", () => {
    const repo = makeRepo({ [`${FOLDER}/café.ts`]: "export const café = 1;\n", [`${FOLDER}/README.md`]: "# sample\n" });
    repos.push(repo);
    repo.commit("a non-ASCII name");
    const head = headSample(repo.dir);
    const tree = readSampleTree("HEAD", repo.dir);
    expect(Object.keys(head).sort()).toEqual(Object.keys(tree).sort());
    expect(Object.keys(head)).toContain("café.ts");
    for (const [p, text] of Object.entries(tree)) expect(head[p]?.toString("utf8"), p).toBe(text);
  });
});

/** A Git repository with a sample of two files committed, and a folder outside it holding a file the generator must never read. */
function sampleRepo() {
  const repo = makeRepo({ [`${FOLDER}/README.md`]: "# sample\n", [`${FOLDER}/supabase/migrations/1_a.sql`]: "create table public.a (id int);\n" });
  repos.push(repo);
  const commit = repo.commit("sample");
  const outside = tempDir("undergit-outside-");
  temps.push(outside);
  writeFileSync(join(outside, "1_a.sql"), "create table public.outside_sentinel (id int);\n");
  return { repo, commit, outside };
}
const committed = { "README.md": "# sample\n", "supabase/migrations/1_a.sql": "create table public.a (id int);\n" };

describe("the generator reads a commit's tree, never the folder (BR-53)", () => {
  it("reads the committed sample when the folder has been swapped for a symlink out of it", () => {
    const { repo, outside } = sampleRepo();
    const migrations = join(repo.dir, FOLDER, "supabase", "migrations");
    rmSync(migrations, { recursive: true });
    symlinkSync(outside, migrations);
    const files = trapped(() => readSampleTree("HEAD", repo.dir));
    expect(files.touched).toEqual([]);
    expect(files.value).toEqual(committed);
  });

  it("reads the committed sample when the folder is swapped for a symlink out of it while it is read", () => {
    const { repo, outside } = sampleRepo();
    const migrations = join(repo.dir, FOLDER, "supabase", "migrations");
    let swapped = false;
    trap.hook = (name, path) => {
      // As a walker that has checked the migrations folder lists it, it becomes a symlink to the outside folder.
      if (swapped || name !== "readdirSync" || path !== migrations) return;
      swapped = true;
      renameSync(migrations, `${migrations}.away`);
      symlinkSync(outside, migrations);
    };
    let files;
    try {
      files = readSampleTree("HEAD", repo.dir);
    } finally {
      trap.hook = null;
    }
    expect(JSON.stringify(files)).not.toContain("outside_sentinel");
    expect(files).toEqual(committed);
  });

  it("reads the commit it is given, whatever the folder holds now", () => {
    const { repo, commit } = sampleRepo();
    repo.write({ [`${FOLDER}/README.md`]: "# changed\n" });
    repo.commit("changed");
    repo.write({ [`${FOLDER}/README.md`]: "# not committed\n" });
    expect(readSampleTree("HEAD", repo.dir)["README.md"]).toBe("# changed\n");
    expect(readSampleTree(commit, repo.dir)).toEqual(committed);
    expect(() => readSampleTree("--output=x", repo.dir)).toThrow(/revision/);
  });
});

describe("the generator refuses what isn't the sample's own text, before reading any file (BR-17, BR-53)", () => {
  it("refuses a symlink in the tree pointing out of the sample, beside a regular file", () => {
    const { repo, outside } = sampleRepo();
    symlinkSync(join(outside, "1_a.sql"), join(repo.dir, FOLDER, "supabase", "migrations", "2_leak.sql"));
    repo.commit("a symlink");
    expect(() => readSampleTree("HEAD", repo.dir)).toThrow(/symlink.*supabase\/migrations\/2_leak\.sql/);
  });

  it("refuses a folder symlink, and a sample that is itself a symlink", () => {
    const { repo, outside } = sampleRepo();
    symlinkSync(outside, join(repo.dir, FOLDER, "supabase", "more"));
    repo.commit("a folder symlink");
    expect(() => readSampleTree("HEAD", repo.dir)).toThrow(/symlink.*supabase\/more/);
    const other = makeRepo({ "elsewhere/README.md": "# elsewhere\n" });
    repos.push(other);
    mkdirSync(join(other.dir, "site"));
    symlinkSync("../elsewhere", join(other.dir, FOLDER));
    other.commit("the sample a symlink");
    expect(() => readSampleTree("HEAD", other.dir)).toThrow(/symlink/);
  });

  it("refuses a submodule in the sample", () => {
    const { repo, commit } = sampleRepo();
    repo.git("update-index", "--add", "--cacheinfo", `160000,${commit},${FOLDER}/vendor`);
    repo.git("commit", "-q", "-m", "a submodule");
    expect(() => readSampleTree("HEAD", repo.dir)).toThrow(/submodule.*vendor/);
  });

  it("refuses a file that isn't UTF-8 text, and a commit with no sample", () => {
    const { repo } = sampleRepo();
    repo.write({ [`${FOLDER}/README.md`]: Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]) });
    repo.commit("not UTF-8");
    expect(() => readSampleTree("HEAD", repo.dir)).toThrow(/UTF-8.*README\.md/);
    const empty = makeRepo({ "other.txt": "x\n" });
    repos.push(empty);
    empty.commit("no sample");
    expect(() => readSampleTree("HEAD", empty.dir)).toThrow(/no sample/i);
  });
});

/**
 * A partial clone of a sample repository, made over `file://` from a folder beside it (no network): its trees are
 * there, its blobs aren't, and its promisor remote would hand them over if Git were let fetch. Its Git ignores the
 * caller's settings, and may use the file transport only (round 9, BR-71: a user's `url.*.insteadOf` could otherwise
 * turn the source into a network address). It clones only once its address is known not to be rewritten, and the
 * file transport alone allowed (round 10, BR-75): were either guard broken, the fixture fails before Git connects.
 */
function partial() {
  const src = makeRepo({ [`${FOLDER}/README.md`]: "# sample\n", [`${FOLDER}/a.ts`]: "export const a = 1;\n" });
  repos.push(src);
  src.commit("sample");
  src.git("config", "uploadpack.allowFilter", "true");
  const home = tempDir("undergit-partial-home-");
  const dst = join(tempDir("undergit-partial-"), "clone");
  temps.push(home, dirname(dst));
  const env = isolatedGit(home, "file"), url = `file://${src.dir}`;
  expect(env.GIT_ALLOW_PROTOCOL).toBe("file");
  expect(execFileSync(gitBinary(), ["ls-remote", "--get-url", url], { cwd: home, env }).toString("utf8").trim()).toBe(url); // connects to nothing
  execFileSync(gitBinary(), ["clone", "-q", "--filter=blob:none", "--no-checkout", url, dst], { cwd: home, stdio: "ignore", env });
  const oids = execFileSync(gitBinary(), ["-C", dst, "ls-tree", "-r", "--format=%(objectname)", "HEAD"], { env: isolatedGit(home, "") }).toString("utf8").split("\n").filter(Boolean);
  /** Whether the clone holds blob `oid` itself (asked with lazy fetching off and no transport, so asking fetches nothing). */
  const has = (oid: string) => {
    try {
      execFileSync(gitBinary(), ["-C", dst, "cat-file", "-e", oid], { stdio: "ignore", env: { ...isolatedGit(home, ""), GIT_NO_LAZY_FETCH: "1" } });
      return true;
    } catch {
      return false;
    }
  };
  return { src: src.dir, dst, oids, has };
}

/** A reader's Git in a clone: the generator's environment (`gitEnv`), or the HEAD check's (`gitIn`). */
const readerGit = (reader: "generator" | "head", dst: string): Run => reader === "generator"
  ? (...args) => execFileSync(gitBinary(), ["-C", dst, ...args], { stdio: ["ignore", "pipe", "pipe"], env: gitEnv(dst) })
  : gitIn(dst);

/**
 * Checked, within `configured`, before a reader touches a partial clone (round 11, BR-78; round 12, BR-80): that
 * reader's own Git reads no system file, and the promisor remotes it sees, from every file in force, are exactly one,
 * which it resolves to the local source. Lookups only: they connect to nothing. Were a guard against fetching broken,
 * the fetch could only read a folder.
 */
function promisorIsLocal(reader: "generator" | "head", dst: string, src: string): void {
  const git = readerGit(reader, dst);
  expect(configSources(git).filter((f) => f.startsWith("system")), reader).toEqual([]);
  expect(promisorRemotes(git), reader).toEqual(["origin"]);
  expect(git("ls-remote", "--get-url", "origin").toString("utf8").trim(), reader).toBe(`file://${src}`);
}

describe("neither reader fetches, nor reads a replacement (round 8, BR-65, BR-66)", () => {
  it("the generator refuses, clearly, a sample whose files a partial clone doesn't hold, and fetches none", () => {
    const { src, dst, oids, has } = partial();
    expect(oids.length).toBe(2);
    expect(oids.some(has)).toBe(false);
    configured(settings(""), () => {
      promisorIsLocal("generator", dst, src);
      expect(() => readSampleTree("HEAD", dst)).toThrow(/isn't in this checkout.*never fetches/);
    });
    expect(oids.some(has), "a blob was fetched from the promisor remote").toBe(false);
  });

  it("the HEAD check fails rather than fetch, too", () => {
    const { src, dst, oids, has } = partial();
    configured(settings(""), () => {
      promisorIsLocal("head", dst, src);
      expect(() => headSample(dst)).toThrow();
    });
    expect(oids.some(has), "a blob was fetched from the promisor remote").toBe(false);
  });

  it("the HEAD check reads the commit's blob, not a replacement ref's, as the generator does", () => {
    const repo = makeRepo({ [`${FOLDER}/README.md`]: "# original\n", "elsewhere.md": "# replaced\n" });
    repos.push(repo);
    repo.commit("sample");
    repo.git("replace", repo.git("rev-parse", `HEAD:${FOLDER}/README.md`), repo.git("rev-parse", "HEAD:elsewhere.md"));
    expect(repo.git("show", `HEAD:${FOLDER}/README.md`)).toBe("# replaced"); // Git honours the replacement by default
    expect(readSampleTree("HEAD", repo.dir)).toEqual({ "README.md": "# original\n" });
    expect(headSample(repo.dir)["README.md"]!.toString("utf8")).toBe("# original\n");
  });
});

describe("a user's Git settings reach neither the fixture's clone nor the readers, and no transport is used (round 9, BR-71)", () => {
  // The address a user's rewrite points at. It is only ever looked up, never cloned or listed (round 10, BR-75).
  const RELAY = "https://127.0.0.1:9/";
  /** A rewrite of every file:// address to https, with every transport allowed, as a user's own settings might say. */
  const rewrite = () => settings(`[url "${RELAY}"]\n\tinsteadOf = file://\n[protocol "https"]\n\tallow = always\n[protocol "file"]\n\tallow = always\n`);
  /** Runs `f` with the caller's HOME, XDG_CONFIG_HOME and GIT_CONFIG_GLOBAL pointing at `home`'s settings. */
  const as = <T>(home: string, f: () => T): T => {
    const set = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_GLOBAL: join(home, ".gitconfig") };
    const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
    Object.assign(process.env, set);
    try {
      return f();
    } finally {
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };
  /** Git's error output for `f`, which must fail. */
  const failure = (f: () => unknown): string => {
    try {
      f();
    } catch (e) {
      return String((e as { stderr?: Buffer }).stderr ?? e);
    }
    throw new Error("expected Git to fail");
  };

  it("the fixture clones from its local source whatever the caller's settings say, and may use the file transport alone", () => {
    const home = rewrite();
    // The settings are live: a Git that reads them rewrites the address (a lookup only: --get-url connects to nothing).
    expect(as(home, () => execFileSync(gitBinary(), ["ls-remote", "--get-url", "file:///x"], { env: { PATH: process.env["PATH"], HOME: home } }).toString("utf8"))).toMatch(/^https:\/\/127\.0\.0\.1:9\//);
    const empty = tempDir("undergit-empty-home-");
    temps.push(empty);
    expect(as(home, () => execFileSync(gitBinary(), ["ls-remote", "--get-url", "file:///x"], { env: isolatedGit(empty, "file") }).toString("utf8").trim())).toBe("file:///x");
    const { oids, has } = as(home, partial); // partial() checks its own address and transports before it clones
    expect(oids.length).toBe(2);
    expect(oids.some(has)).toBe(false);
    // Its Git may use the file transport alone, so a rewrite that reached it anyway would be refused. That is checked as
    // a value, and Git is shown to honour the setting offline: with no transport allowed, the same isolated Git refuses
    // a clone from a local source. No https address is ever cloned here (round 10, BR-75).
    expect(isolatedGit(empty, "file").GIT_ALLOW_PROTOCOL).toBe("file");
    const src = makeRepo({ "a.txt": "a\n" });
    repos.push(src);
    src.commit("a");
    const none = isolatedGit(empty, ""), url = `file://${src.dir}`;
    expect(execFileSync(gitBinary(), ["ls-remote", "--get-url", url], { cwd: empty, env: none }).toString("utf8").trim()).toBe(url); // BR-78
    const err = failure(() => execFileSync(gitBinary(), ["clone", "-q", url, join(empty, "c")], { cwd: empty, stdio: ["ignore", "pipe", "pipe"], env: none }));
    expect(err).toMatch(/transport 'file' not allowed/);
  });

  it("both readers may use no transport at all, even one a user's settings allow, so a user's rewrite to https can't be followed", () => {
    const { src } = partial();
    // Checked first: a reader with any transport must not go on to ask Git anything.
    expect(gitEnv(src).GIT_ALLOW_PROTOCOL).toBe("");
    expect(headEnv(src).GIT_ALLOW_PROTOCOL).toBe("");
    // A user's rewrite reaches both readers' Git (looked up only: --get-url connects to nothing) ...
    const home = rewrite();
    const generator = (env: NodeJS.ProcessEnv, ...args: string[]) => execFileSync(gitBinary(), ["-C", src, "-c", "protocol.allow=never", ...args], { stdio: ["ignore", "pipe", "pipe"], env });
    expect(generator(as(home, () => gitEnv(src)), "ls-remote", "--get-url", "file:///x").toString("utf8")).toMatch(/^https:\/\/127\.0\.0\.1:9\//);
    expect(as(home, () => gitIn(src)("ls-remote", "--get-url", "file:///x")).toString("utf8")).toMatch(/^https:\/\/127\.0\.0\.1:9\//);
    // ... so what stops it is the empty list of transports, which outranks the user's `protocol.*.allow=always`. Shown
    // offline, with the local file transport such settings allow (and no rewrite): both readers refuse it (BR-75).
    // Git's configuration is the test's alone here (BR-78): no system file (the HEAD check reads none; the generator's
    // environment is given GIT_CONFIG_NOSYSTEM, as it passes no GIT_* variable on), and the user's settings are the
    // temporary file just written. Each reader's Git is first asked, with the same settings, where the address leads:
    // only a local address is listed, so even with the empty list of transports broken, nothing can connect.
    const plain = settings(`[protocol "file"]\n\tallow = always\n`), url = `file://${src}`;
    const own: NodeJS.ProcessEnv = { ...as(plain, () => gitEnv(src)), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(plain, ".gitconfig") };
    expect(own.GIT_ALLOW_PROTOCOL).toBe("");
    expect(generator(own, "ls-remote", "--get-url", url).toString("utf8").trim()).toBe(url);
    expect(failure(() => generator(own, "ls-remote", url))).toMatch(/transport 'file' not allowed/);
    expect(as(plain, () => gitIn(src)("ls-remote", "--get-url", url)).toString("utf8").trim()).toBe(url);
    expect(failure(() => as(plain, () => gitIn(src)("ls-remote", url)))).toMatch(/transport 'file' not allowed/);
  });

  it("with a user's settings allowing the file transport, neither reader fetches a partial clone's missing files", () => {
    // `protocol.file.allow=always` outranks `-c protocol.allow=never`, a default only. GIT_NO_LAZY_FETCH stops the
    // fetch where Git knows it (2.44 on, and the maintenance releases it was backported to, as this machine's 2.43);
    // where Git doesn't, the empty GIT_ALLOW_PROTOCOL is what does.
    const { src, dst, oids, has } = partial();
    const home = settings(`[protocol "file"]\n\tallow = always\n`);
    configured(home, () => promisorIsLocal("generator", dst, src)); // BR-78, BR-80
    expect(() => configured(home, () => readSampleTree("HEAD", dst))).toThrow(/isn't in this checkout.*never fetches/);
    configured(home, () => promisorIsLocal("head", dst, src));
    expect(() => configured(home, () => headSample(dst))).toThrow();
    expect(oids.some(has), "a blob was fetched from the promisor remote").toBe(false);
  });
});

describe("a partial clone is read only with Git's configuration the test's, and its one promisor remote local (round 12, BR-80)", () => {
  it("the generator's Git, run as it runs it, reads no system file and the test's user settings alone", () => {
    const { dst } = partial();
    const home = settings(`[protocol "file"]\n\tallow = always\n`);
    for (const reader of ["generator", "head"] as const) {
      const files = configured(home, () => configSources(readerGit(reader, dst)));
      expect(files.filter((f) => !f.startsWith("local ") && !f.startsWith("command ")), reader).toEqual([`global file:${join(home, ".gitconfig")}`]);
    }
  });

  it("a second promisor remote with an https address, set in the user's settings, fails the check before either reader runs", () => {
    // The remote is only ever named in configuration and looked up (`--get-url` connects to nothing); no reader runs.
    const { src, dst, oids, has } = partial();
    const relay = "https://127.0.0.1:9/";
    const home = settings(`[remote "relay"]\n\turl = ${relay}\n\tpromisor = true\n`);
    for (const reader of ["generator", "head"] as const) {
      const git = readerGit(reader, dst);
      expect(configured(home, () => git("ls-remote", "--get-url", "relay").toString("utf8").trim()), reader).toBe(relay);
      expect(configured(home, () => git("ls-remote", "--get-url", "origin").toString("utf8").trim()), reader).toBe(`file://${src}`);
      expect(() => configured(home, () => promisorIsLocal(reader, dst, src)), reader).toThrow(/relay/);
    }
    expect(configured(settings(""), () => promisorRemotes(readerGit("generator", dst)))).toEqual(["origin"]);
    expect(oids.some(has), "a blob was fetched from a promisor remote").toBe(false);
  });
});
