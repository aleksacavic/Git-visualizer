// The landing page's sample is scanned from an immutable source (Codex review 6 rounds 5 to 7, BR-46, BR-53, BR-56,
// BR-59, BR-61, BR-62): the committed module src/web/build/sample-files.ts, which `npm run sample:bundle` writes from a
// commit's Git tree (HEAD unless another is named), never from the folder site/sample-repo/. With every filesystem
// call on that folder trapped (recorded, and failing; `fs.promises` too), the site's real build (buildPublicSite, its
// modules loaded afresh under the trap) and the generator both run as usual: so a folder swapped or changed while
// either runs can't reach the page, and no read can be led outside it. The module is exactly HEAD's sample, byte for
// byte, read by Git in this checkout whatever the caller's GIT_* variables say. The generator refuses, before it reads
// any file's contents, a tree whose sample holds a symlink (the sample itself too) or a submodule, and it refuses text
// that isn't UTF-8.
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { makeRepo, tempDir, type Repo } from "./helpers/repo.ts";

const ROOT = join(import.meta.dirname, "..");
const FOLDER = "site/sample-repo";

/**
 * Every node:fs call on a path in a sample folder: while `trap.on`, recorded and refused; while `trap.hook` is set,
 * handed to it first (a test that changes the folder as the generator walks it).
 */
const { trap, fsTrap } = vi.hoisted(() => {
  const trap = { on: false, touched: [] as string[], hook: null as ((name: string, path: string) => void) | null };
  const inFolder = (a: unknown) => (typeof a === "string" || a instanceof URL || Buffer.isBuffer(a)) && String(a instanceof URL ? a.pathname : a).includes("site/sample-repo");
  const fsTrap = (fs: Record<string, unknown>) => {
    const wrapped: Record<string, unknown> = {};
    for (const [name, f] of Object.entries(fs)) {
      if (typeof f !== "function" || /^[A-Z]/.test(name)) continue;
      wrapped[name] = (...args: unknown[]) => {
        if (args.some(inFolder)) {
          const path = String(args.find(inFolder));
          if (trap.on) {
            trap.touched.push(`${name}(${path})`);
            throw new Error(`the build touched the sample's folder: ${name}`);
          }
          trap.hook?.(name, path);
        }
        return (f as (...a: unknown[]) => unknown)(...args);
      };
    }
    return wrapped;
  };
  return { trap, fsTrap };
});
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  // `fs.promises` too (round 7, BR-62): a copy of the original object would let its reads through.
  const wrapped = { ...fsTrap(fs as unknown as Record<string, unknown>), promises: { ...fs.promises, ...fsTrap(fs.promises as unknown as Record<string, unknown>) } };
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } };
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const wrapped = fsTrap(fs as unknown as Record<string, unknown>);
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } };
});

const { SAMPLE_MODULE, bundleSource, readSampleTree } = await import("../src/web/build/sample-bundle.ts");
const { SAMPLE_FILES } = await import("../src/web/build/sample-files.ts");
const { scanSample, showcase } = await import("../src/web/build/landing-sample.ts");
const { heroGraph } = await import("../src/web/build/landing-graph.ts");
const { tourArt } = await import("../src/web/build/landing-art.ts");

const temps: string[] = [];
const repos: Repo[] = [];
afterAll(() => {
  temps.forEach((d) => rmSync(d, { recursive: true, force: true }));
  repos.forEach((r) => r.cleanup());
});

/** Runs `f` with every filesystem call on a sample folder refused; returns what it gave and the calls it made there. */
function trapped<T>(f: () => T): { value: T; touched: string[] } {
  trap.touched = [];
  trap.on = true;
  try {
    return { value: f(), touched: trap.touched };
  } finally {
    trap.on = false;
  }
}

describe("the landing build never opens the sample's folder (BR-46, BR-56)", () => {
  it("makes the same snapshot and page with every filesystem call on the folder refused", () => {
    const fromTree = scanSample(readSampleTree()); // HEAD's sample, read before the trap is set
    const { value, touched } = trapped(() => {
      const s = scanSample();
      const g = showcase(s);
      return { s, page: heroGraph(g).figure.text + JSON.stringify(tourArt(s, g)) };
    });
    expect(touched, "filesystem calls on the sample's folder during the build").toEqual([]);
    expect(JSON.stringify(value.s)).toBe(JSON.stringify(fromTree));
    const g = showcase(fromTree);
    expect(value.page).toBe(heroGraph(g).figure.text + JSON.stringify(tourArt(fromTree, g)));
  });

  it("loads and runs the site's real build (buildPublicSite) with every filesystem call on the folder refused, and writes the same landing page", async () => {
    // The trap is set before the build's modules are loaded afresh, so a read made as a module loads is caught too
    // (round 7, BR-62), as is one through `fs.promises`.
    const dist = tempDir("undergit-site-trap-");
    temps.push(dist);
    trap.touched = [];
    trap.on = true;
    let built;
    try {
      vi.resetModules();
      const { buildPublicSite } = await import("../src/web/build/site.ts");
      built = await buildPublicSite(dist);
    } finally {
      trap.on = false;
    }
    expect(trap.touched, "filesystem calls on the sample's folder during buildPublicSite").toEqual([]);
    expect(built.files).toContain("index.html");
    const g = showcase(scanSample(readSampleTree()));
    expect(readFileSync(join(dist, "index.html"), "utf8")).toContain(heroGraph(g).figure.text);
  }, 120_000);

  it("scans a frozen module: nothing can add a file to the sample while a site is built", () => {
    const before = JSON.stringify(scanSample());
    expect(Object.isFrozen(SAMPLE_FILES)).toBe(true);
    expect(() => ((SAMPLE_FILES as Record<string, string>)["supabase/migrations/x.sql"] = "create table public.leak (id int);")).toThrow();
    expect(JSON.stringify(scanSample())).toBe(before);
  });
});

/**
 * Git in `repo` and nowhere else (round 7, BR-59): an environment of its own, with none of the caller's GIT_* variables
 * (GIT_DIR, GIT_WORK_TREE and the like would choose another checkout) and no looking above `repo` for a repository.
 * Written apart from the generator's, so the two can't share a mistake.
 */
const gitIn = (repo: string) => (...args: string[]) =>
  execFileSync("git", ["-C", resolve(repo), ...args], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env["PATH"], HOME: process.env["HOME"], GIT_CEILING_DIRECTORIES: dirname(resolve(repo)) } });

/**
 * HEAD's sample in `repo`, read with Git directly, independently of the generator: each file's path and bytes. Names
 * are read NUL-delimited, as Git stores them (round 7, BR-61: a plain listing quotes `café.ts`).
 */
function headSample(repo: string): Record<string, Buffer> {
  const git = gitIn(repo);
  const names = git("ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD", "--", FOLDER).toString("utf8").split("\0").filter(Boolean);
  const listed = names.map((p) => p.slice(FOLDER.length + 1)).sort();
  return Object.fromEntries(listed.map((p) => [p, git("show", `HEAD:${FOLDER}/${p}`)]));
}

describe("the module is exactly HEAD's sample (BR-53)", () => {
  // Compared with HEAD's tree, not the folder: the tree is what the generator reads, what every checkout of the commit
  // holds, and can't change while it is read; the folder is a working copy, which may hold edits not yet committed.
  // Those fail the last test, so an edit to the sample can't be forgotten either.
  const git = gitIn(ROOT);

  it("holds every file of HEAD's sample, and nothing else, byte for byte", () => {
    const head = headSample(ROOT);
    const listed = Object.keys(head).sort();
    expect(listed.length).toBeGreaterThan(20);
    expect(Object.keys(SAMPLE_FILES).sort()).toEqual(listed);
    for (const p of listed) expect(Buffer.from(new TextEncoder().encode(SAMPLE_FILES[p]!)).equals(head[p]!), p).toBe(true);
  });

  it("is what `npm run sample:bundle` writes from HEAD now, and the generator opens nothing in the folder", () => {
    const { value, touched } = trapped(() => bundleSource(readSampleTree()));
    expect(touched).toEqual([]);
    expect(readFileSync(SAMPLE_MODULE, "utf8")).toBe(value);
  });

  it("has no edit of the sample's folder left uncommitted (else the module would miss it)", () => {
    expect(git("status", "--porcelain", "--untracked-files=all", "--", FOLDER).toString("utf8")).toBe("");
  });
});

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

describe("the module keeps every file name (BR-54)", () => {
  it("round-trips a file named __proto__, and others, as own entries", async () => {
    const files = Object.fromEntries([["README.md", "# a\n"], ["__proto__", "x\n"], ["constructor", "y\n"], ["a/__proto__", "z\n"]]);
    const dir = tempDir("undergit-bundle-");
    temps.push(dir);
    const file = join(dir, "sample-files.ts");
    writeFileSync(file, bundleSource(files));
    const { SAMPLE_FILES: back } = (await import(resolve(file))) as { SAMPLE_FILES: Record<string, string> };
    expect(Object.keys(back).sort()).toEqual(Object.keys(files).sort());
    expect(Object.getOwnPropertyDescriptor(back, "__proto__")?.value).toBe("x\n");
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
    expect(scanSample(back).inventory.map((f) => f.path)).toContain("__proto__");
  });
});
