// The GitHub source in a Chromium worker (docs/architecture.md §5, §12 step B): the scan worker, bundled with the core
// by Vite, runs under the planned CSPs (the app page's, and the worker's own `connect-src https://api.github.com`) and
// fetches with the browser's own fetch. Requests to api.github.com are answered by the fake GitHub through Playwright's
// routing, with GitHub's CORS headers; anything else is refused and counted, so the check is offline. The snapshots
// match the command line's, apart from repoName. Skipped where Playwright and its Chromium can't be found.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { scan } from "../src/node/scan.ts";
import type { Snapshot } from "../src/core/schema.ts";
import { buildCoreBundle, type CoreBundle } from "./helpers/core-bundle.ts";
import { GITHUB_EXPOSES, PAGE_CSP, WORKER_CSP } from "./helpers/csp.ts";
import { FakeGitHub } from "./helpers/fake-github.ts";
import { FIXTURES, makeRepo, readTree, tempDir, type Repo } from "./helpers/repo.ts";

declare const Worker: any;
type Browser = { newContext(o?: object): Promise<any>; close(): Promise<void> };
let chromium: { launch(): Promise<Browser> } | undefined;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

const ORIGIN = "http://undergit.test";
const NOW = "2026-12-16T12:00:00.000Z";
type Reply = { json?: string; meta?: { requests: number; repoIdReason: string | null }; error?: { kind: string; message: string; stack: string } };

describe.skipIf(!chromium)("the GitHub source in a Chromium worker, under the planned CSP", () => {
  let browser: Browser;
  let bundle: CoreBundle;
  let repo: Repo;
  let sha: string;
  const out = tempDir("undergit-gh-worker-");
  const refused: string[] = [];
  const violations: string[] = [];
  const auth = new Set<string | null>();
  let fake: FakeGitHub;
  let page: any;

  beforeAll(async () => {
    bundle = await buildCoreBundle(out, join(import.meta.dirname, "helpers", "github-worker.ts"));
    repo = makeRepo(readTree(join(FIXTURES, "02-vite-supabase", "files")));
    sha = repo.commit("02");
    fake = new FakeGitHub(repo.dir, { name: "repo" });
    browser = await chromium!.launch();
    const context = await browser.newContext();
    const served: Record<string, [string, string, string]> = {
      "/": ["text/html", PAGE_CSP, "<!DOCTYPE html><meta charset=utf-8><title>scan</title>"],
      "/worker.js": ["text/javascript", WORKER_CSP, bundle.code],
    };
    await context.route("**/*", async (route: any) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === "https://api.github.com") {
        const headers = await req.allHeaders();
        auth.add(headers["authorization"] ?? null);
        const res = await fake.fetch(req.url(), { headers });
        const h: Record<string, string> = { "access-control-allow-origin": "*", "access-control-expose-headers": GITHUB_EXPOSES };
        res.headers.forEach((v, k) => (h[k] = v));
        return route.fulfill({ status: res.status, headers: h, body: Buffer.from(await res.arrayBuffer()) });
      }
      const body = url.origin === ORIGIN ? served[url.pathname] : undefined;
      if (!body) {
        refused.push(req.url());
        return route.abort();
      }
      return route.fulfill({ status: 200, headers: { "content-type": body[0], "content-security-policy": body[1] }, body: body[2] });
    });
    page = await context.newPage();
    page.on("console", (m: any) => /Content Security Policy|Refused/.test(m.text()) && violations.push(m.text()));
    await page.goto(`${ORIGIN}/`);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    repo?.cleanup();
    rmSync(out, { recursive: true, force: true });
  });

  const scanIn = (start: object): Promise<Reply> =>
    page.evaluate(async (input: unknown) => {
      const w = new Worker("/worker.js", { type: "module" });
      return await new Promise((resolve) => {
        w.onmessage = (e: any) => resolve(e.data);
        w.onerror = (e: any) => resolve({ error: { kind: "worker", message: String(e.message), stack: "" } });
        w.postMessage(input);
      });
    }, start);

  const expected = (opts: { scope?: string }) => {
    const cli: Snapshot = scan({ dir: repo.dir, commit: sha, now: new Date(NOW), ...opts });
    return JSON.stringify({ ...cli, source: { ...cli.source, repoName: "repo" } }, null, 2) + "\n";
  };

  it("scans a fixture with a token and gives the command line's snapshot", async () => {
    const r = await scanIn({ owner: "owner", repo: "repo", ref: "main", token: "worker-test-token", now: NOW });
    expect(r.error).toBeUndefined();
    expect(r.json).toBe(expected({}));
    expect(auth).toEqual(new Set(["Bearer worker-test-token"]));
  });

  it("scans a scope without a token, fetching the outside files the analysis reads", async () => {
    auth.clear();
    const r = await scanIn({ owner: "owner", repo: "repo", ref: sha, token: null, scope: "src", now: NOW });
    expect(r.error).toBeUndefined();
    expect(r.json).toBe(expected({ scope: "src" }));
    expect(auth).toEqual(new Set([null]));
    expect(r.meta!.requests).toBeLessThanOrEqual(40);
  });

  it("broke no CSP rule and fetched nothing else", () => {
    expect(violations).toEqual([]);
    expect(refused).toEqual([]);
  });
});
