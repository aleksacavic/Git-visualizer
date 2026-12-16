// The core runs in a browser (docs/architecture.md §4, §12 step A): the core, bundled by Vite, analyses fixtures'
// gathered input inside a Web Worker in Chromium and gives the command line's snapshot byte for byte, and its
// renderers give the command line's pages. The page and the worker are served from memory by Playwright's routing;
// any other request is refused and counted, so the check is offline. Also: the TypeScript parser is the same version
// in Node and in the bundle. Skipped where Playwright and its Chromium can't be found, as test/browser.test.ts is.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { gatherScan, scan, type ScanOptions } from "../src/node/scan.ts";
import { reportAssets, renderCompare, renderReport } from "../src/node/render.ts";
import { analyse, type SourceInputs } from "../src/core/analyse/analyse.ts";
import type { Gathered } from "../src/core/analyse/gather.ts";
import { compareSnapshots } from "../src/core/compare/compare.ts";
import { ts } from "../src/core/ts.ts";
import { buildCoreBundle, type CoreBundle } from "./helpers/core-bundle.ts";
import { FIXTURES, makeRepo, readTree, tempDir, type Repo } from "./helpers/repo.ts";

// Code passed to page.evaluate runs in the browser; the project is typed for Node, without the DOM library.
declare const Worker: any;
type Browser = { newContext(o?: object): Promise<any>; close(): Promise<void> };
let chromium: { launch(): Promise<Browser> } | undefined;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

const ORIGIN = "http://undergit.test";
const NOW = new Date("2026-12-16T12:00:00.000Z");
const b64 = (b: Uint8Array | null) => (b === null ? null : Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64"));

/** The gathered input as plain data for postMessage: bytes as base64, and the outside files the analysis read. */
function caseOf(name: string, opts: ScanOptions) {
  const { gathered, source } = gatherScan({ ...opts, now: NOW });
  const read = new Map<string, Uint8Array | null>();
  const recording: Gathered = { ...gathered, outside: { ...gathered.outside, read: (p) => {
    const b = gathered.outside.read(p);
    read.set(p, b);
    return b;
  } } };
  const snapshot = analyse(recording, source);
  const json = JSON.stringify(snapshot, null, 2) + "\n";
  // The core in Node gives what the command line's scan gives.
  expect(JSON.stringify(scan({ ...opts, now: NOW }), null, 2) + "\n", name).toBe(json);
  const data = {
    name,
    files: gathered.files.map((f) => ({ path: f.path, size: f.size, blobId: f.blobId, bytes: b64(f.bytes) })),
    skipped: gathered.skipped,
    dirty: gathered.dirty,
    outside: { paths: [...gathered.outside.paths], symlinks: [...gathered.outside.symlinks], contents: [...read].map(([p, b]) => [p, b64(b)]) },
    source: source satisfies SourceInputs,
  };
  return { data, snapshot, json, outsideReads: read.size };
}

// The scan worker: decodes the input, runs the core, renders the pages, and says which platform globals it saw.
const WORKER = `import * as core from "./core.js";
const bytes = (s) => {
  if (s === null) return null;
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
self.onmessage = (e) => {
  const { cases, assets } = e.data;
  const reply = { tsVersion: core.ts.version, globals: [typeof process, typeof Buffer, typeof require, typeof document], results: [] };
  const snaps = new Map();
  for (const c of cases) {
    try {
      const outside = core.outsideFrom(c.outside.paths, c.outside.symlinks, new Map(c.outside.contents.map(([p, b]) => [p, bytes(b)])));
      const files = c.files.map((f) => ({ path: f.path, size: f.size, blobId: f.blobId, bytes: bytes(f.bytes) }));
      const snap = core.analyse({ files, skipped: c.skipped, dirty: c.dirty, outside }, c.source);
      snaps.set(c.name, snap);
      reply.results.push({ name: c.name, json: JSON.stringify(snap, null, 2) + "\\n", report: core.renderReport(snap, assets) });
    } catch (err) {
      reply.results.push({ name: c.name, error: String((err && err.stack) || err) });
    }
  }
  const a = snaps.get("07-two-versions v1"), b = snaps.get("07-two-versions v2");
  if (a && b) {
    const cmp = core.compareSnapshots(a, b);
    reply.compare = { json: JSON.stringify(cmp, null, 2) + "\\n", html: core.renderCompare(cmp, assets.page) };
  }
  self.postMessage(reply);
};
`;

describe.skipIf(!chromium)("the core in a Chromium worker", () => {
  let browser: Browser;
  let bundle: CoreBundle;
  let reply: { tsVersion: string; globals: string[]; results: { name: string; json?: string; report?: string; error?: string }[]; compare?: { json: string; html: string } };
  const cases: ReturnType<typeof caseOf>[] = [];
  const refused: string[] = [];
  const repos: Repo[] = [];
  const out = tempDir("undergit-core-bundle-");

  beforeAll(async () => {
    bundle = await buildCoreBundle(out);
    for (const fx of ["01-mixed-ts-js", "02-vite-supabase", "03-next-boundaries", "04-supabase-migrations", "05-edge-functions", "06-import-graph"]) {
      const repo = makeRepo(readTree(join(FIXTURES, fx, "files")));
      repos.push(repo);
      const commit = repo.commit("fixture");
      cases.push(caseOf(fx, { dir: repo.dir, commit }));
      if (fx === "02-vite-supabase") cases.push(caseOf(`${fx} scoped to src`, { dir: repo.dir, commit, scope: "src" }));
    }
    const two = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    repos.push(two);
    cases.push(caseOf("07-two-versions v1", { dir: two.dir, commit: two.commit("v1") }));
    cases.push(caseOf("07-two-versions v2", { dir: two.dir, commit: two.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "v2") }));

    browser = await chromium!.launch();
    const context = await browser.newContext();
    const served: Record<string, string> = { "/": "<!DOCTYPE html><title>core</title>", "/core.js": bundle.code, "/worker.js": WORKER };
    await context.route("**/*", (route: any) => {
      const url = new URL(route.request().url());
      const body = url.origin === ORIGIN ? served[url.pathname] : undefined;
      if (body === undefined) {
        refused.push(route.request().url());
        return route.abort();
      }
      return route.fulfill({ status: 200, contentType: url.pathname === "/" ? "text/html" : "text/javascript", body });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/`);
    reply = await page.evaluate(async (input: unknown) => {
      const w = new Worker("/worker.js", { type: "module" });
      return await new Promise((resolve) => {
        w.onmessage = (e: any) => resolve(e.data);
        w.onerror = (e: any) => resolve({ tsVersion: "", globals: [], results: [{ name: "worker", error: String(e.message) }] });
        w.postMessage(input);
      });
    }, { cases: cases.map((c) => c.data), assets: reportAssets() });
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    for (const r of repos) r.cleanup();
    rmSync(out, { recursive: true, force: true });
  });

  it("bundles with nothing of Node's but what TypeScript's own bundle guards", () => {
    // One self-contained module: a bundle's imports come first, and there are none (any would have been fetched,
    // and refused: see "fetched nothing").
    expect(bundle.code.split("\n").slice(0, 40).filter((l) => /^\s*import\b/.test(l))).toEqual([]);
    // Vite leaves an empty module where a package asks for a Node built-in: only TypeScript's perf_hooks, which it
    // loads only when it runs on Node, and the file-system modules ts-morph's package.json marks as absent in a browser.
    const named = [...bundle.code.matchAll(/^\/\/ __vite-browser-external:(\S+)$/gm)].map((m) => m[1]);
    expect(named).toEqual(["perf_hooks"]);
  });

  it("loads ts-morph's TypeScript in the worker, the same version as in Node", () => {
    expect(reply.tsVersion).toBe(ts.version);
    expect(reply.globals).toEqual(["undefined", "undefined", "undefined", "undefined"]); // no Node, no DOM in there
  });

  it("gives the command line's snapshot for every fixture, byte for byte", () => {
    expect(reply.results.map((r) => r.name)).toEqual(cases.map((c) => c.data.name));
    for (const [i, r] of reply.results.entries()) {
      expect(r.error, r.name).toBeUndefined();
      expect(r.json, r.name).toBe(cases[i]!.json);
    }
    expect(cases.find((c) => c.data.name.endsWith("scoped to src"))!.outsideReads).toBeGreaterThan(0); // the outside files took part
  });

  it("renders the command line's report and comparison pages", () => {
    for (const [i, r] of reply.results.entries()) expect(r.report === renderReport(cases[i]!.snapshot), r.name).toBe(true);
    const a = cases.find((c) => c.data.name === "07-two-versions v1")!.snapshot;
    const b = cases.find((c) => c.data.name === "07-two-versions v2")!.snapshot;
    const cmp = compareSnapshots(a, b);
    expect(reply.compare?.json).toBe(JSON.stringify(cmp, null, 2) + "\n");
    expect(reply.compare?.html === renderCompare(cmp)).toBe(true);
  });

  it("fetched nothing", () => {
    expect(refused).toEqual([]);
  });
});
