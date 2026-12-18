// The middleware every request passes through (docs/architecture.md §8, §9; Pages Functions fail closed and
// `_routes.json` sends every path here). In order:
//   1. the host check: any host not in ALLOWED_HOSTS gets 404 (a deployment's own <hash>.undergit.pages.dev address,
//      a preview alias), before anything else;
//   2. the path check: `%`, `;`, `\` and `//` refused;
//   3. on /app, /admin and /api (any letter case, everything under them): the Access JWT checked in full (jwt.ts);
//   4. on /admin and /api/admin: the owner, or 404;
//   5. elsewhere under the gate: the owner (no D1 lookup), or an `active` grant in D1, read now; anyone else gets the
//      response matrix's refusal, and a D1 error refuses;
//   6. UnderGit's own endpoints (/api/me, /api/usage, POST /request-access, the owner's /api/admin/*, admin.ts);
//      anything else under /api is 404, and under /viewer/ only the viewer itself is served;
//   7. the headers of §8 on every response: dist/_headers' rules (the same text Pages has) over the base set, and
//      `Cache-Control: private, no-store` with `noindex` on everything gated.
// A refusal never carries application content.
import { admin } from "./admin.ts";
import { json, htmlPage, me, requestAccess, usage } from "./api.ts";
import { allowedHosts, type Env } from "./env.ts";
import { canonicalEmail } from "./email.ts";
import { BASE_HEADERS, NONE_CSP, SITE_CSP, gatedArea, headersFor, type Rule } from "./headers.ts";
import { AccessKeys, verifyAccessJwt } from "./jwt.ts";
import { NOT_APPROVED_PAGE, notSignedInPage } from "./pages.ts";
import { grantState } from "./store.ts";

export type Deps = {
  /** dist/_headers' rules. */
  rules: Rule[];
  /** Fetches the team's JWKS (the platform's fetch in production). */
  fetcher?: typeof fetch;
  /** Reaches Cloudflare's API for the portal (the platform's fetch in production). */
  cloudflare?: typeof fetch;
  now?: () => number;
};

const empty = (status: number) => new Response(null, { status });

/** The raw path as the request names it, before any URL parsing could tidy it. */
function rawPath(url: string): string {
  const m = /^[a-z]+:\/\/[^/?#]*([^?#]*)/i.exec(url);
  return m ? m[1]! || "/" : "/";
}

/** The path check (§9): spellings some layers read differently from others are refused outright. */
export const oddPath = (path: string): boolean => /[%;\\]/.test(path) || path.includes("//");

/** Builds the middleware for one set of header rules. `next` serves the static file (Pages' `context.next()`). */
export function makeMiddleware(d: Deps) {
  // The team's keys, kept for the life of the isolate (one middleware per isolate in production).
  const keyStore = new Map<string, AccessKeys>();
  const keys = (team: string) => {
    let k = keyStore.get(team);
    if (!k) keyStore.set(team, (k = new AccessKeys(team, d.fetcher ?? ((...a: Parameters<typeof fetch>) => fetch(...a)), d.now)));
    return k;
  };
  return async function handle(request: Request, env: Env, next: () => Promise<Response>): Promise<Response> {
    const url = new URL(request.url);
    // 1. Hosts.
    if (!allowedHosts(env).includes(url.hostname.toLowerCase())) return finish(empty(404), "/", null, d);
    // 2. Paths.
    const path = rawPath(request.url);
    if (oddPath(path)) return finish(empty(400), "/", null, d);
    const area = gatedArea(path);
    const now = new Date((d.now ?? Date.now)());
    if (area === null) return finish(await publicRoute(request, env, path, next, now), path, null, d);
    // 3. The Access token, in full.
    const v = await verifyAccessJwt(accessToken(request), { team: env.ACCESS_TEAM ?? "", aud: env.ACCESS_AUD ?? "", keys: keys(env.ACCESS_TEAM ?? ""), now: d.now });
    if ("failure" in v) {
      if (area === "api" || area === "api-admin") return finish(json(403, { error: "not_signed_in" }), path, area, d);
      const p = path.toLowerCase();
      if ((p === "/app" || p === "/app/") && (request.method === "GET" || request.method === "HEAD")) return finish(htmlPage(403, notSignedInPage(v.failure)), path, area, d, SITE_CSP);
      return finish(empty(403), path, area, d);
    }
    const email = canonicalEmail(v.email);
    const owner = !!env.OWNER_EMAIL && email === canonicalEmail(env.OWNER_EMAIL);
    // 4. Owner only: everyone else gets 404.
    if (area === "admin" || area === "api-admin") {
      if (!owner) return finish(empty(404), path, area, d);
      if (area === "admin") return finish(await next(), path, area, d);
      try {
        const cf = d.cloudflare ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
        return finish(await admin(request, path, { env, fetch: cf, now: () => new Date((d.now ?? Date.now)()) }), path, area, d);
      } catch {
        return finish(json(503, { error: "unavailable" }), path, area, d);
      }
    }
    // 5. Approved: the owner without a lookup, else an active grant read from D1 now. A D1 error refuses.
    if (!owner) {
      let state: Awaited<ReturnType<typeof grantState>>;
      try {
        state = await grantState(env.DB, email);
      } catch {
        return finish(area === "api" ? json(503, { error: "unavailable" }) : empty(503), path, area, d);
      }
      if (state !== "active") {
        const p = path.toLowerCase();
        if (area === "api") return finish(json(403, { error: "not_approved" }), path, area, d);
        if ((p === "/app" || p === "/app/") && (request.method === "GET" || request.method === "HEAD")) return finish(htmlPage(403, NOT_APPROVED_PAGE), path, area, d, SITE_CSP);
        return finish(empty(403), path, area, d);
      }
    }
    // 6. The approved person's endpoints, or the app's static files.
    if (area === "api") {
      try {
        if (path === "/api/me") return finish(request.method === "GET" ? me(email, owner) : json(405, { error: "method" }), path, area, d);
        if (path === "/api/usage") return finish(request.method === "POST" ? await usage(request, env, email, now) : json(405, { error: "method" }), path, area, d);
      } catch {
        return finish(json(503, { error: "unavailable" }), path, area, d);
      }
      return finish(json(404, { error: "not_found" }), path, area, d);
    }
    return finish(await next(), path, area, d);
  };
}

/**
 * The Access token: the header Access adds, else its `CF_Authorization` cookie (exact name), which Access sets on this
 * host and which is not always passed on as the header to Pages. Either way the token gets the same full check.
 */
function accessToken(request: Request): string | null {
  const header = request.headers.get("cf-access-jwt-assertion");
  if (header) return header;
  return /(?:^|;\s*)CF_Authorization=([^;\s]+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? null;
}

async function publicRoute(request: Request, env: Env, path: string, next: () => Promise<Response>, now: Date): Promise<Response> {
  if (path === "/request-access") {
    if (request.method !== "POST") return empty(405);
    try {
      return await requestAccess(request, env, now);
    } catch {
      return empty(503);
    }
  }
  // Only the viewer is served under /viewer/ (§7 step 5): its one address, and the two spellings Pages redirects to it.
  if (/^\/viewer(\/|$)/i.test(path) && !["/viewer/", "/viewer", "/viewer/index.html"].includes(path)) return empty(404);
  return next();
}

/** The headers of §8 on a response: the base set, then the rules for its path, then the gate's own. */
function finish(res: Response, path: string, area: ReturnType<typeof gatedArea>, d: Deps, csp?: string): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(BASE_HEADERS)) out.headers.set(k, v);
  const ruled = headersFor(d.rules, path);
  for (const [k, v] of Object.entries(ruled)) out.headers.set(k, v);
  if (csp) out.headers.set("content-security-policy", csp);
  else if (!("content-security-policy" in ruled)) out.headers.set("content-security-policy", isHtml(out) ? SITE_CSP : NONE_CSP);
  if (area !== null || /^\/viewer(\/|$)/i.test(path)) out.headers.set("x-robots-tag", "noindex");
  if (area !== null) out.headers.set("cache-control", "private, no-store");
  return out;
}

const isHtml = (r: Response) => /^text\/html/i.test(r.headers.get("content-type") ?? "");
