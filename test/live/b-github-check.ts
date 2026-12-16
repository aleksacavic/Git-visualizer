// LIVE CHECK, not a test: step B of docs/architecture.md §12. It goes to the real GitHub, so `npm test` never runs it
// (vitest picks up only `test/**/*.test.ts`). Run by hand, where Playwright and its Chromium are installed, from a
// full clone of this repository:
//
//   node test/live/b-github-check.ts
//
// In real Chromium, a page served on http://127.0.0.1 with the planned app CSP starts the scan worker (the browser's
// GitHub source and the core, bundled by Vite, test/helpers/github-worker.ts) under the worker's planned CSP. The
// worker scans one fixed, small commit of one public repository (UnderGit's own) with no token, so within the
// anonymous allowance of 60 requests an hour. The snapshot is compared with the command line's snapshot of the same
// commit, read from this clone's own git objects. Then, still without a token: the default branch, resolved to a
// commit by GitHub and compared the same way; and a later commit of some 300 files, too many for the anonymous
// allowance, for which the worker must ask for a token before fetching any file. It prints the requests made,
// GitHub's rate headers and the results. `node test/live/b-github-check.ts commit` (or `branch`, `large`) runs one
// part only, to spend fewer requests.
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scan } from "../../src/node/scan.ts";
import { buildCoreBundle } from "../helpers/core-bundle.ts";
import { PAGE_CSP, WORKER_CSP } from "../helpers/csp.ts";

// The only repository this check reads: UnderGit's own, which is public. A fixed, early commit: 19 files and two
// commits of history, so the whole scan fits the anonymous allowance.
const OWNER = "aleksacavic";
const REPO = "Git-visualizer";
const COMMIT = "c6bce39612e594b38508253680e6bd741588f9b4";
// A later commit (the end of step A2), about 300 files: too many for a scan without a token.
const LARGE = "805a3794f15fdb532f73d6e3522ccef214412ada";
const NOW = "2026-12-16T12:00:00.000Z";
const ROOT = resolve(import.meta.dirname, "..", "..");

const PAGE = `<!doctype html><meta charset="utf-8"><title>B</title><script src="/page.js"></script>`;
const PAGE_JS = `
const violations = [];
addEventListener("securitypolicyviolation", (e) => violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
window.runScan = (start) => new Promise((resolve) => {
  const w = new Worker("/worker.js", { type: "module" });
  w.onmessage = (m) => resolve({ reply: m.data, violations });
  w.onerror = (e) => resolve({ reply: { error: { kind: "worker", message: String(e.message || e) } }, violations });
  w.postMessage(start);
});
`;

function serve(worker: string): Promise<Server> {
  const server = createServer((req, res) => {
    const common = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (req.url === "/") {
      res.writeHead(200, { ...common, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": PAGE_CSP });
      res.end(PAGE);
    } else if (req.url === "/page.js") {
      res.writeHead(200, { ...common, "Content-Type": "text/javascript" });
      res.end(PAGE_JS);
    } else if (req.url === "/worker.js") {
      res.writeHead(200, { ...common, "Content-Type": "text/javascript", "Content-Security-Policy": WORKER_CSP });
      res.end(worker);
    } else {
      res.writeHead(404, common);
      res.end();
    }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function main(): Promise<void> {
  const out = mkdtempSync(join(tmpdir(), "undergit-live-b-"));
  const { code } = await buildCoreBundle(out, join(ROOT, "test", "helpers", "github-worker.ts"));
  rmSync(out, { recursive: true, force: true });

  const { chromium } = createRequire(import.meta.url)("playwright") as {
    chromium: { launch(): Promise<{ newContext(): Promise<any>; close(): Promise<void>; version(): string }> };
  };
  const browser = await chromium.launch();
  const server = await serve(code);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const report: Record<string, unknown> = { date: new Date().toISOString(), chromium: browser.version(), repo: `${OWNER}/${REPO}` };
  let failed = false;
  try {
    const context = await browser.newContext();
    const hosts = new Map<string, number>();
    let withAuth = 0;
    context.on("request", (r: any) => {
      const u = new URL(r.url());
      if (u.origin === origin) return;
      hosts.set(u.host, (hosts.get(u.host) ?? 0) + 1);
      if (r.headers()["authorization"]) withAuth++;
    });
    const page = await context.newPage();
    const consoleLines: string[] = [];
    page.on("console", (m: any) => consoleLines.push(m.text()));
    page.on("worker", (w: any) => w.on("console", (m: any) => consoleLines.push("worker: " + m.text())));
    await page.goto(origin + "/");
    const parts = process.argv[2] ? [process.argv[2]] : ["commit", "branch", "large"];
    for (const part of parts) {
      const ref = part === "commit" ? COMMIT : part === "branch" ? "main" : LARGE;
      hosts.clear();
      withAuth = 0;
      const { reply, violations } = await page.evaluate((start: unknown) => (globalThis as any).runScan(start), { owner: OWNER, repo: REPO, ref, token: null, now: NOW });
      const got: string | undefined = reply.json;
      const entry: Record<string, unknown> = {
        ref,
        error: reply.error ? { kind: reply.error.kind, limit: reply.error.limit, resetAt: reply.error.resetAt, message: reply.error.message } : null,
        meta: reply.meta ?? null,
        ms: reply.ms,
        network: { hosts: Object.fromEntries(hosts), requestsWithAuthorization: withAuth },
        violations,
      };
      report[part] = entry;
      if (part === "large") {
        // ~300 files: more than the anonymous allowance, so the worker asks for a token before fetching any file.
        if (reply.error?.kind !== "token-needed") failed = true;
        continue;
      }
      const snapshot = got ? JSON.parse(got) : null;
      const cli = snapshot ? scan({ dir: ROOT, commit: snapshot.source.commitSha, now: new Date(NOW) }) : null;
      // Byte for byte apart from repoName (the folder's name here, the repository's there); scannedAt is fixed on both.
      const expected = cli ? JSON.stringify({ ...cli, source: { ...cli.source, repoName: snapshot.source.repoName } }, null, 2) + "\n" : "";
      entry["matchesCommandLine"] = got !== undefined && got === expected;
      entry["files"] = snapshot ? snapshot.inventory.length : null;
      if (!entry["matchesCommandLine"]) {
        failed = true;
        if (got) entry["firstDifference"] = firstDifference(expected, got);
      }
    }
    report["console"] = consoleLines;
    await context.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
  console.log(JSON.stringify(report, null, 2));
  const limit = ((report["commit"] ?? report["branch"]) as any)?.meta?.rate?.limit;
  if (limit !== undefined && limit !== 60)
    console.log(`\nNOTE: x-ratelimit-limit was ${limit}, not 60: these requests weren't counted as anonymous.`);
  if (failed) {
    console.log("\nFAILED: the browser's snapshot is not the command line's, or the large commit didn't ask for a token.");
    process.exitCode = 1;
  }
}

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i}: command line ${JSON.stringify(a.slice(Math.max(0, i - 60), i + 60))} / browser ${JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))}`;
}

await main();
