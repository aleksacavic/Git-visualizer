// LIVE CHECK, not a test: step A0 of docs/architecture.md §12. It goes to the real GitHub, so `npm test` never runs it
// (vitest picks up only `test/**/*.test.ts`). Run by hand, where Playwright and its Chromium are installed:
//
//   node test/live/a0-fetch-check.ts
//
// In real Chromium, from a page served on http://127.0.0.1 with the planned app CSP (architecture §9), a Web Worker
// served with the planned worker CSP fetches one public repository through the GitHub REST API: the repository, the
// commit for `main`, the recursive tree and a few blobs, each checked against its git blob id. It then tries the
// archive route (`/tarball/<sha>`, a 302 to codeload.github.com), first under the planned CSP, then with codeload added
// to `connect-src`, and records what the browser allowed and the headers codeload answered with.
//
// It sends no token of its own. Where an outbound proxy adds credentials (as in Claude's cloud sessions), GitHub's
// rate limit header says so, and the anonymous case is reported as untested.
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";

// The only repository this check reads: UnderGit's own, which is public.
const REPO = "aleksacavic/Git-visualizer";
const REF = "main";
const BLOBS = 6;
const CODELOAD = "https://codeload.github.com";

// The blob route is checked under the planned CSP only; the second variant checks the archive alone, to spend as few
// of an anonymous visitor's 60 requests an hour as it can.
type Variant = { name: string; pageConnect: string; workerConnect: string; blobs: number };
const VARIANTS: Variant[] = [
  {
    name: "planned CSP (api.github.com only)",
    pageConnect: "'self' https://api.github.com",
    workerConnect: "https://api.github.com",
    blobs: BLOBS,
  },
  {
    name: "codeload added to connect-src",
    pageConnect: `'self' https://api.github.com ${CODELOAD}`,
    workerConnect: `https://api.github.com ${CODELOAD}`,
    blobs: 0,
  },
];

// The app page's CSP (architecture §8 and §9), apart from frame-src, which needs the viewer and is not used here.
const pageCsp = (v: Variant): string =>
  `default-src 'self'; script-src 'self'; connect-src ${v.pageConnect}; img-src 'self' data:; ` +
  `object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;
// The scan worker's own CSP (architecture §9).
const workerCsp = (v: Variant): string => `default-src 'none'; connect-src ${v.workerConnect}`;

// ---- Code that runs in Chromium (plain JavaScript, served as files so `script-src 'self'` holds) ----

const PAGE_JS = `
const violations = [];
addEventListener("securitypolicyviolation", (e) => violations.push({ where: "page", directive: e.effectiveDirective, blocked: e.blockedURI }));
async function tryFetch(url, init) {
  try {
    const r = await fetch(url, init);
    let body = null;
    try { body = (await r.arrayBuffer()).byteLength; } catch (e) { body = "unreadable: " + e; }
    return { ok: true, type: r.type, status: r.status, url: r.url, redirected: r.redirected, bytes: body };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
window.runCheck = (repo, ref, blobs, codeload) => new Promise((resolve) => {
  const w = new Worker("/worker.js");
  w.onmessage = async (m) => {
    const page = {
      repo: await tryFetch("https://api.github.com/repos/" + repo),
      archiveFollow: m.data.commitSha ? await tryFetch("https://api.github.com/repos/" + repo + "/tarball/" + m.data.commitSha) : null,
    };
    resolve({ worker: m.data, page, pageViolations: violations });
  };
  w.onerror = (e) => resolve({ workerError: String(e.message || e) });
  w.postMessage({ repo, ref, blobs, codeload });
});
`;

const WORKER_JS = `
const violations = [];
self.addEventListener("securitypolicyviolation", (e) => violations.push({ where: "worker", directive: e.effectiveDirective, blocked: e.blockedURI }));
const API = "https://api.github.com";
const hdr = (r) => ({
  limit: r.headers.get("x-ratelimit-limit"),
  remaining: r.headers.get("x-ratelimit-remaining"),
  resource: r.headers.get("x-ratelimit-resource"),
  reset: r.headers.get("x-ratelimit-reset") && new Date(Number(r.headers.get("x-ratelimit-reset")) * 1000).toISOString(),
});
async function getJson(path) {
  const r = await fetch(API + path, { headers: { Accept: "application/vnd.github+json" } });
  return { status: r.status, rate: hdr(r), json: r.ok ? await r.json() : null };
}
function b64(s) {
  const bin = atob(s.replace(/\\n/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function gitBlobId(bytes) {
  const head = new TextEncoder().encode("blob " + bytes.length + "\\0");
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head, 0);
  all.set(bytes, head.length);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function tryFetch(url, init) {
  try {
    const r = await fetch(url, init);
    let bytes = null;
    try { bytes = (await r.arrayBuffer()).byteLength; } catch (e) { bytes = "unreadable: " + e; }
    return { ok: true, type: r.type, status: r.status, url: r.url, redirected: r.redirected, bytes };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
self.onmessage = async (m) => {
  const { repo, ref, blobs, codeload } = m.data;
  const out = { requests: 0 };
  try {
    const info = await getJson("/repos/" + repo); out.requests++;
    out.repo = { status: info.status, rate: info.rate, private: info.json && info.json.private, defaultBranch: info.json && info.json.default_branch };
    const commit = await getJson("/repos/" + repo + "/commits/" + ref); out.requests++;
    const sha = commit.json.sha;
    out.commit = { ref, status: commit.status };
    out.commitSha = sha;
    if (blobs > 0) {
      // The tree of \`ref\`, and of the default branch when that is another one (more files to pick from).
      const refs = [ref];
      if (info.json.default_branch !== ref) refs.push(info.json.default_branch);
      out.trees = [];
      let files = [];
      for (const r of refs) {
        const c = r === ref ? commit : await getJson("/repos/" + repo + "/commits/" + encodeURIComponent(r));
        if (r !== ref) out.requests++;
        const treeSha = c.json.commit.tree.sha;
        const tree = await getJson("/repos/" + repo + "/git/trees/" + treeSha + "?recursive=1"); out.requests++;
        const entries = tree.json.tree;
        out.trees.push({ ref: r === ref ? ref : "default branch", status: tree.status, entries: entries.length, truncated: tree.json.truncated, shaMatches: tree.json.sha === treeSha });
        files = files.concat(entries.filter((e) => e.type === "blob"));
      }
      // Distinct blobs under 200 KB, spread from the smallest to the largest, in a stable order.
      const seen = new Set();
      files = files.filter((e) => e.size < 200000 && !seen.has(e.sha) && seen.add(e.sha)).sort((a, b) => a.size - b.size || (a.sha < b.sha ? -1 : 1));
      const pick = [];
      for (let i = 0; i < Math.min(blobs, files.length); i++) pick.push(files[Math.round((i * (files.length - 1)) / Math.max(1, blobs - 1))]);
      out.blobs = [];
      for (const f of pick) {
        const b = await getJson("/repos/" + repo + "/git/blobs/" + f.sha); out.requests++;
        const bytes = b64(b.json.content);
        const id = await gitBlobId(bytes);
        out.rateAfter = b.rate;
        out.blobs.push({ status: b.status, encoding: b.json.encoding, size: bytes.length, sizeMatches: bytes.length === f.size && b.json.size === f.size, idMatches: id === f.sha });
      }
    }
    // The archive: following the redirect, a manual redirect, and codeload addressed directly.
    out.requests += 3;
    out.archive = {
      follow: await tryFetch(API + "/repos/" + repo + "/tarball/" + sha),
      manual: await tryFetch(API + "/repos/" + repo + "/tarball/" + sha, { redirect: "manual" }),
      codeloadDirect: await tryFetch(codeload + "/" + repo + "/legacy.tar.gz/" + sha),
    };
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  out.violations = violations;
  self.postMessage(out);
};
`;

// ---- The local server and the browser ----

function serve(v: Variant): Promise<Server> {
  const server = createServer((req, res) => {
    const common = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (req.url === "/") {
      res.writeHead(200, { ...common, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pageCsp(v) });
      res.end(`<!doctype html><meta charset="utf-8"><title>A0</title><script src="/page.js"></script>`);
    } else if (req.url === "/page.js") {
      res.writeHead(200, { ...common, "Content-Type": "text/javascript" });
      res.end(PAGE_JS);
    } else if (req.url === "/worker.js") {
      res.writeHead(200, { ...common, "Content-Type": "text/javascript", "Content-Security-Policy": workerCsp(v) });
      res.end(WORKER_JS);
    } else {
      res.writeHead(404, common);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

type Seen = { url: string; status: number; headers: Record<string, string> };

async function main(): Promise<void> {
  const { chromium } = createRequire(import.meta.url)("playwright") as {
    chromium: { launch(): Promise<{ newContext(): Promise<any>; close(): Promise<void>; version(): string }> };
  };
  const browser = await chromium.launch();
  const report: Record<string, unknown> = { date: new Date().toISOString(), chromium: browser.version(), repo: REPO };
  let failed = false;
  try {
    for (const v of VARIANTS) {
      const server = await serve(v);
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const context = await browser.newContext();
      const page = await context.newPage();
      const seen: Seen[] = [];
      const consoleLines: string[] = [];
      context.on("response", async (r: any) => {
        const url: string = r.url();
        if (!url.includes("/tarball/") && !url.startsWith(CODELOAD)) return;
        const h: Record<string, string> = await r.allHeaders().catch(() => ({}));
        const keep: Record<string, string> = {};
        for (const k of ["location", "access-control-allow-origin", "access-control-expose-headers", "cross-origin-resource-policy", "content-type"]) {
          if (h[k] !== undefined) keep[k] = k === "location" ? h[k]!.replace(/\?.*$/, "?<query removed>") : h[k]!;
        }
        seen.push({ url: url.replace(/\?.*$/, ""), status: r.status(), headers: keep });
      });
      context.on("requestfailed", (r: any) => {
        const url: string = r.url();
        if (url.includes("/tarball/") || url.startsWith(CODELOAD)) {
          seen.push({ url: url.replace(/\?.*$/, ""), status: 0, headers: { failure: r.failure()?.errorText ?? "" } });
        }
      });
      page.on("console", (m: any) => consoleLines.push(m.text()));
      page.on("worker", (w: any) => w.on("console", (m: any) => consoleLines.push("worker: " + m.text())));
      await page.goto(origin + "/");
      const result = await page.evaluate(
        ([repo, ref, blobs, codeload]: [string, string, number, string]) => (globalThis as any).runCheck(repo, ref, blobs, codeload),
        [REPO, REF, v.blobs, CODELOAD],
      );
      report[v.name] = { pageCsp: pageCsp(v), workerCsp: workerCsp(v), result, network: seen, console: consoleLines };
      const w = (result as any).worker;
      if (!w || w.error) failed = true;
      if (v.blobs > 0 && !(w?.blobs?.length === v.blobs && w.blobs.every((b: any) => b.status === 200 && b.idMatches && b.sizeMatches))) {
        failed = true;
      }
      await context.close();
      await new Promise((r) => server.close(r));
    }
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify(report, null, 2));
  const limit = (report[VARIANTS[0]!.name] as any)?.result?.worker?.repo?.rate?.limit;
  if (limit === "60") {
    console.log("\nGitHub counted these requests as anonymous (x-ratelimit-limit 60). That allowance is per IP address, so " +
      "x-ratelimit-remaining also reflects anyone else sharing this address.");
  } else {
    console.log(`\nNOTE: x-ratelimit-limit is ${limit}, not 60: GitHub did not count these requests as anonymous (a proxy ` +
      "or a browser credential added one). The no-token behaviour is untested by this run.");
  }
  if (failed) {
    console.log("\nFAILED: the blob route did not work under the planned CSP.");
    process.exitCode = 1;
  }
}

await main();
