// The landing page's sample is scanned from an immutable source (Codex review 6 rounds 5 to 9, BR-46, BR-53, BR-56,
// BR-62, BR-67, BR-72): the committed module src/web/build/sample-files.ts, which `npm run sample:bundle` writes from a
// commit's Git tree (HEAD unless another is named), never from the folder site/sample-repo/. With every filesystem call
// on that folder trapped (test/helpers/sample-trap.ts: recorded, and failing; `fs.promises` too), the site's real build
// (buildPublicSite, its modules loaded afresh under the trap) and the generator both run as usual: so a folder swapped
// or changed while either runs can't reach the page, and no read can be led outside it. The module is exactly HEAD's
// sample, byte for byte. The trap knows the folder by its path's components, however spelled (a file URL with `%2D`, a
// Buffer, `.` and `..`, either separator, any case, a symlink into it, a symlink followed by `..`). The generator's
// Git, its refusals and its offline reading are tested in test/landing-sample-git.test.ts (split from this file in
// round 9).
import { afterAll, describe, expect, it, vi } from "vitest";
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { FOLDER, gitIn, headSample } from "./helpers/sample-git.ts";
import { tempDir } from "./helpers/repo.ts";

const { trap, trapped, fsMock, fspMock } = await vi.hoisted(() => import("./helpers/sample-trap.ts"));
vi.mock("node:fs", fsMock);
vi.mock("node:fs/promises", fspMock);

const ROOT = join(import.meta.dirname, "..");

const { SAMPLE_MODULE, bundleSource, readSampleTree } = await import("../src/web/build/sample-bundle.ts");
const { SAMPLE_FILES } = await import("../src/web/build/sample-files.ts");
const { scanSample, showcase } = await import("../src/web/build/landing-sample.ts");
const { heroGraph } = await import("../src/web/build/landing-graph.ts");
const { tourArt } = await import("../src/web/build/landing-art.ts");

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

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

describe("the trap knows the folder however its path is spelled (round 8, BR-67; round 9, BR-72)", () => {
  it("refuses reads through the mocked API by any spelling of a path in the folder", async () => {
    const fs = await import("node:fs"); // the mocked module, as the build's own modules get it
    const fsp = await import("node:fs/promises");
    const root = resolve(ROOT);
    const readme = join(root, FOLDER, "README.md");
    expect(fs.existsSync(readme)).toBe(true);
    const links = tempDir("undergit-link-");
    temps.push(links);
    symlinkSync(join(root, "site"), join(links, "elsewhere"));
    symlinkSync(join(root, "site", "pages"), join(links, "alias")); // round 9, BR-72: a folder beside the sample
    const spellings: [string, unknown][] = [
      ["a file URL with %2D for the hyphen", new URL(`${pathToFileURL(root).href}/site/sample%2Drepo/README.md`)],
      ["a file URL", pathToFileURL(readme)],
      ["a Buffer", Buffer.from(readme)],
      ["a path through . and ..", `${root}/site/./sample-repo/../sample-repo/README.md`],
      ["a path through a sibling and ..", `${root}/site/x/../sample-repo/README.md`],
      ["a path relative to the working folder", relative(process.cwd(), readme)],
      ["native Windows separators", `${root}\\site\\sample-repo\\README.md`],
      ["another case", `${root}/Site/Sample-Repo/README.md`],
      ["a symlink elsewhere into the folder's parent", join(links, "elsewhere", "sample-repo", "README.md")],
      ["a symlink to a sibling folder, then ..", `${links}/alias/../sample-repo/README.md`], // BR-72
    ];
    const missed: string[] = [];
    for (const [what, path] of spellings) {
      trap.touched = [];
      trap.on = true;
      try {
        for (const read of [() => fs.readFileSync(path as string), () => fs.promises.readFile(path as string), () => fsp.readFile(path as string)]) {
          const r = await Promise.resolve().then(read).then(() => "read", (e: unknown) => String(e));
          if (!/the build touched the sample's folder/.test(r)) missed.push(`${what}: ${r.slice(0, 80)}`);
        }
      } finally {
        trap.on = false;
      }
    }
    expect(missed).toEqual([]);
    // Paths merely near the folder are let through.
    trapped(() => {
      expect(fs.existsSync(join(root, "site"))).toBe(true);
      expect(fs.existsSync(`${join(root, FOLDER)}.away`)).toBe(false);
    });
  });
});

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
