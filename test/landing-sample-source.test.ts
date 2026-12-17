// The landing page's sample is scanned from an immutable source (Codex review 6 round 5, BR-46): the committed module
// src/web/build/sample-files.ts, made from site/sample-repo/ by `npm run sample:bundle`. The build never opens the
// folder: with every filesystem call on it trapped (recorded, and failing), the build makes the same snapshot and
// page, so a folder swapped or changed while a site is built can't reach the page, and no read can be led outside
// it. The module is exactly what the folder holds, byte for byte. The generator's own reader refuses what the
// sample's walk refused before (BR-17): a symlink anywhere, the folder itself too, and anything neither a file nor a
// folder, without waiting on it; and text that isn't UTF-8.
import { afterAll, describe, expect, it, vi } from "vitest";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tempDir } from "./helpers/repo.ts";

const ROOT = join(import.meta.dirname, "..");
const FOLDER = resolve(ROOT, "site", "sample-repo");

/** Every node:fs call made while `trap.on`, on a path in the sample's folder: recorded, and refused. */
const trap = vi.hoisted(() => ({ on: false, touched: [] as string[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const inFolder = (a: unknown) => (typeof a === "string" || a instanceof URL || Buffer.isBuffer(a)) && String(a instanceof URL ? a.pathname : a).includes("site/sample-repo");
  const wrapped: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(fs)) {
    if (typeof f !== "function" || /^[A-Z]/.test(name)) continue;
    wrapped[name] = (...args: unknown[]) => {
      if (trap.on && args.some(inFolder)) {
        trap.touched.push(`${name}(${String(args[0])})`);
        throw new Error(`the build touched the sample's folder: ${name}`);
      }
      return (f as (...a: unknown[]) => unknown)(...args);
    };
  }
  return { ...fs, ...wrapped, default: { ...fs, ...wrapped } };
});

const { SAMPLE_REPO, SAMPLE_MODULE, bundleSource, readSampleFolder } = await import("../src/web/build/sample-bundle.ts");
const { SAMPLE_FILES } = await import("../src/web/build/sample-files.ts");
const { scanSample, showcase } = await import("../src/web/build/landing-sample.ts");
const { heroGraph } = await import("../src/web/build/landing-graph.ts");
const { tourArt } = await import("../src/web/build/landing-art.ts");

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("the landing build never opens the sample's folder (BR-46)", () => {
  it("makes the same snapshot and page with every filesystem call on the folder refused", () => {
    expect(SAMPLE_REPO).toBe(FOLDER);
    const fromFolder = scanSample(readSampleFolder()); // the folder as it is now, read before the trap is set
    trap.on = true;
    let s, page;
    try {
      s = scanSample();
      const g = showcase(s);
      page = heroGraph(g).figure.text + JSON.stringify(tourArt(s, g));
    } finally {
      trap.on = false;
    }
    expect(trap.touched, "filesystem calls on the sample's folder during the build").toEqual([]);
    expect(JSON.stringify(s)).toBe(JSON.stringify(fromFolder));
    const g = showcase(fromFolder);
    expect(page).toBe(heroGraph(g).figure.text + JSON.stringify(tourArt(fromFolder, g)));
  });

  it("scans a frozen module: nothing can add a file to the sample while a site is built", () => {
    const before = JSON.stringify(scanSample());
    expect(Object.isFrozen(SAMPLE_FILES)).toBe(true);
    expect(() => ((SAMPLE_FILES as Record<string, string>)["supabase/migrations/x.sql"] = "create table public.leak (id int);")).toThrow();
    expect(JSON.stringify(scanSample())).toBe(before);
  });
});

describe("the module is exactly what the sample's folder holds", () => {
  it("holds every file of the folder, and nothing else, byte for byte", () => {
    const listed = execFileSync("find", [".", "-type", "f"], { cwd: FOLDER, encoding: "utf8" }).split("\n").filter(Boolean).map((p) => p.slice(2)).sort();
    expect(Object.keys(SAMPLE_FILES).sort()).toEqual(listed);
    for (const p of listed) expect(Buffer.from(new TextEncoder().encode(SAMPLE_FILES[p]!)).equals(readFileSync(join(FOLDER, p))), p).toBe(true);
  });

  it("is what `npm run sample:bundle` writes from the folder now", () => {
    expect(readFileSync(SAMPLE_MODULE, "utf8")).toBe(bundleSource(readSampleFolder()));
  });
});

/** A copy of the sample, with an external folder beside it holding a migration the generator must never read. */
function copySample() {
  const dir = tempDir("undergit-sample-");
  temps.push(dir);
  const repo = join(dir, "repo"), outside = join(dir, "outside");
  cpSync(FOLDER, repo, { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "leak.sql"), "create table public.outside_sentinel (id int);\n");
  return { dir, repo, outside };
}

describe("the generator reads only the sample's own regular files (BR-17)", () => {
  it("refuses a file symlink to a migration outside the sample", () => {
    const { repo, outside } = copySample();
    symlinkSync(join(outside, "leak.sql"), join(repo, "supabase", "migrations", "20260399000000_leak.sql"));
    expect(() => readSampleFolder(repo)).toThrow(/symlink.*supabase\/migrations\/20260399000000_leak\.sql/);
  });

  it("refuses a folder symlink to a folder outside the sample", () => {
    const { repo, outside } = copySample();
    symlinkSync(outside, join(repo, "supabase", "migrations", "more"));
    expect(() => readSampleFolder(repo)).toThrow(/symlink.*supabase\/migrations\/more/);
  });

  it("refuses a sample folder that is itself a symlink", () => {
    const { dir, repo } = copySample();
    symlinkSync(repo, join(dir, "linked"));
    expect(() => readSampleFolder(join(dir, "linked"))).toThrow(/symlink/);
  });

  it("refuses what is neither a file nor a folder, without waiting on it", () => {
    const { repo } = copySample();
    execFileSync("mkfifo", [join(repo, "supabase", "migrations", "pipe.sql")]);
    // In a child process: reading a FIFO with no writer would wait for ever.
    const code = `import { readSampleFolder } from ${JSON.stringify(join(ROOT, "src/web/build/sample-bundle.ts"))};\ntry { readSampleFolder(${JSON.stringify(repo)}); console.log("read"); } catch (e) { console.log(String(e.message)); }`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 20_000 });
    expect(r.signal, "the generator waited on the FIFO").toBeNull();
    expect(r.stdout).toMatch(/neither a file nor a folder.*pipe\.sql/);
  });

  it("refuses a file that isn't UTF-8 text, and reads a copy of the sample as the module has it", () => {
    const { repo } = copySample();
    expect(readSampleFolder(repo)).toEqual(SAMPLE_FILES);
    writeFileSync(join(repo, "README.md"), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
    expect(() => readSampleFolder(repo)).toThrow(/UTF-8.*README\.md/);
  });
});
