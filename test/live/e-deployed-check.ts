// LIVE CHECK, not a test: step E of docs/architecture.md §12, §9 "Step E is accepted only on the deployed site". It
// goes to the real site, so `npm test` never runs it (vitest picks up only `test/**/*.test.ts`). Run by hand, signed
// out (no Access cookie), after `npm run build` and the deployment:
//
//   node test/live/e-deployed-check.ts [https://undergit.pages.dev] [<hash>.undergit.pages.dev]
//
// It asks with curl (which follows the machine's proxy settings), keeping each path exactly as written (--path-as-is)
// and following no redirect, and checks, against the production hostname:
//   - the public pages and the viewer: 200, with the headers of dist/_headers (CSP, nosniff, HSTS…);
//   - nothing else under /viewer/, and an unknown address answering 404 (the 404 page, not the landing page);
//   - every gated address (/app, /admin, /api, the app's real assets, other letter cases) sent to Access's sign-in;
//   - the odd spellings Access doesn't cover (`%`, `;`) refused by the middleware with 400;
//   - trailing slashes and `index.html` spellings: redirects to the one address, never a page;
//   - POST /request-access from another origin refused, and GET answered 405 (no request is stored);
// and, given a deployment's own address, that it is behind Access too. It prints one line per check and the count.
// What it can't check signed out (a valid assertion, a wrong application's, an expired one) is in §9 "As built".
import { execFileSync } from "node:child_process";

const SITE = (process.argv[2] ?? "https://undergit.pages.dev").replace(/\/$/, "");
const HASH_HOST = process.argv[3];

type Answer = { status: number; headers: Record<string, string>; body: string };

function ask(url: string, o: { method?: string; headers?: string[]; data?: string } = {}): Answer {
  const args = ["-s", "--path-as-is", "-D", "-", "-o", "-", "-X", o.method ?? "GET", "--max-time", "30"];
  for (const h of o.headers ?? []) args.push("-H", h);
  if (o.data !== undefined) args.push("--data-raw", o.data);
  let out = execFileSync("curl", [...args, url], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // A proxy's own answer to CONNECT comes first: the site's answer is the block after it.
  while (/^HTTP\/[\d.]+ 200 Connection established/i.test(out)) out = out.slice(out.indexOf("\r\n\r\n") + 4);
  const split = out.indexOf("\r\n\r\n");
  const head = out.slice(0, split).split("\r\n");
  const headers: Record<string, string> = {};
  for (const line of head.slice(1)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { status: Number(head[0]!.split(" ")[1]), headers, body: out.slice(split + 4) };
}

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, saw: string): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (saw ${saw})`}`);
}

const toAccess = (a: Answer) => a.status === 302 && /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\/cdn-cgi\/access\/login\//.test(a.headers.location ?? "");
const base = (a: Answer) => a.headers["x-content-type-options"] === "nosniff" && /max-age=/.test(a.headers["strict-transport-security"] ?? "") && !!a.headers["content-security-policy"];

// Public pages.
for (const [path, marker] of [["/", "See what is inside"], ["/privacy/", "Privacy"], ["/terms/", "Terms"], ["/sample/", "sample.js"]] as const) {
  const a = ask(SITE + path);
  check(`${path} is public, with its headers`, a.status === 200 && base(a) && a.body.includes(marker) && /frame-ancestors 'none'/.test(a.headers["content-security-policy"] ?? ""), `${a.status}`);
}
const viewer = ask(`${SITE}/viewer/`);
check("/viewer/ is served sandboxed, framed by the site only", viewer.status === 200 && base(viewer) && /^sandbox allow-scripts;/.test(viewer.headers["content-security-policy"] ?? "") && /frame-ancestors https:\/\/undergit\.pages\.dev$/.test(viewer.headers["content-security-policy"] ?? "") && viewer.headers["x-robots-tag"] === "noindex", `${viewer.status} ${viewer.headers["content-security-policy"]}`);
for (const path of ["/viewer/evil.html", "/viewer/x/", "/viewer/index.htm"]) {
  const a = ask(SITE + path);
  check(`${path}: nothing else under /viewer/`, a.status === 404, `${a.status}`);
}
const unknown = ask(`${SITE}/no-such-page/`);
check("an unknown address is 404, not the landing page", unknown.status === 404 && !unknown.body.includes("See what is inside"), `${unknown.status}`);

// Gated addresses, signed out: Access's sign-in, for every spelling Access covers.
for (const path of ["/app", "/app/", "/app/index.html", "/app/app.js", "/app/worker.js", "/app/app.css", "/app/theme.js", "/app/fonts/Figtree-Regular.woff2", "/APP/", "/App/app.js", "//app/", "/admin", "/admin/", "/api", "/api/me", "/API/me", "/api/usage", "/api/admin/requests"]) {
  const a = ask(SITE + path);
  check(`${path} → Access sign-in`, toAccess(a), `${a.status} ${a.headers.location ?? ""}`.slice(0, 80));
}
// Odd spellings: the middleware refuses them, unless Access gates them first.
for (const path of ["/app%2F", "/app%2Fapp.js", "/%61pp/", "/app;x", "/app/app.js;", "/api%2Fme"]) {
  const a = ask(SITE + path);
  // Access reads some of these as /app itself (measured 2026-12-17: `/%61pp/`, `/app/app.js;`) and sends them to
  // sign-in first; that is gated too. Either answer is safe; anything else is not.
  check(`${path} refused (400) or sent to Access sign-in`, (a.status === 400 && a.body === "") || toAccess(a), `${a.status}`);
}
// Trailing slashes and index.html: redirects to the one address.
for (const [path, to] of [["/privacy", "/privacy/"], ["/terms", "/terms/"], ["/sample", "/sample/"], ["/index.html", "/"], ["/viewer", "/viewer/"], ["/viewer/index.html", "/viewer/"], ["/privacy/index.html", "/privacy/"]] as const) {
  const a = ask(SITE + path);
  check(`${path} redirects to ${to}`, (a.status === 308 || a.status === 301 || a.status === 302) && (a.headers.location === to || a.headers.location === SITE + to), `${a.status} ${a.headers.location ?? ""}`);
}
// The request form's endpoint, without storing anything.
const get = ask(`${SITE}/request-access`);
check("GET /request-access is 405", get.status === 405, `${get.status}`);
const foreign = ask(`${SITE}/request-access`, { method: "POST", headers: ["Origin: https://evil.example", "Content-Type: application/x-www-form-urlencoded"], data: "email=check%40example.com&note=&website=" });
check("POST /request-access from another origin is refused", foreign.status === 403, `${foreign.status}`);

if (HASH_HOST) {
  for (const path of ["/", "/app/", "/viewer/"]) {
    const a = ask(`https://${HASH_HOST}${path}`);
    check(`${HASH_HOST}${path} → Access sign-in (the deployment's own address)`, toAccess(a), `${a.status}`);
  }
}

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
