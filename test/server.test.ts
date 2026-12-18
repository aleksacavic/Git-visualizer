// The server (docs/architecture.md §9, §10 "Functions"; §12 step E): the middleware called in Node with a `Request` and
// a fake `env` — D1 as an in-memory SQLite database with the real migrations (helpers/fake-d1.ts), Access's keys
// served by a mocked fetch and tokens signed here (helpers/fake-access.ts), the static files a stub `next`. Every
// middleware rule and every row of the response matrix; `/api/me`, `/api/usage` and `POST /request-access` with
// their limits; the headers; retention and the hourly run. Offline.
import { beforeEach, describe, expect, it } from "vitest";
import { appHeaders } from "../src/web/build/app.ts";
import { siteHeaders, SAMPLE_CSP } from "../src/web/build/site.ts";
import { headersFile } from "../src/web/build/viewer.ts";
import { LIMITS, parseUsage } from "../src/server/api.ts";
import type { Env } from "../src/server/env.ts";
import { NONE_CSP, SITE_CSP, parseHeaders } from "../src/server/headers.ts";
import { hourly } from "../src/server/hourly.ts";
import { makeMiddleware, oddPath } from "../src/server/middleware.ts";
import { KEYS_MAX_AGE_MS } from "../src/server/jwt.ts";
import { retention } from "../src/server/store.ts";
import { FakeD1 } from "./helpers/fake-d1.ts";
import { AUD, FakeJwks, TEAM, claimsFor, makeKey, sign, type Key } from "./helpers/fake-access.ts";

const HOST = "undergit.pages.dev";
const SITE = `https://${HOST}`;
const OWNER = "owner@example.com";
const MEMBER = "member@example.com";
const STRANGER = "stranger@example.com";
const VIEWER_CSP = "sandbox allow-scripts; default-src 'none'; frame-ancestors https://undergit.pages.dev";
const RULES = parseHeaders(headersFile(VIEWER_CSP) + appHeaders() + siteHeaders());
/** A fixed clock: 2026-12-17 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const nowS = Math.floor(NOW / 1000);

let key: Key;
let other: Key;
const keysReady = (async () => {
  key = await makeKey("key-1");
  other = await makeKey("key-2");
})();

type Setup = { db: FakeD1; jwks: FakeJwks; env: Env; served: string[]; call: (path: string, o?: Call) => Promise<Response>; clock: { now: number } };
type Call = { email?: string | null; token?: string; method?: string; headers?: Record<string, string>; body?: RequestInit["body"] | null; host?: string; url?: string };

async function setup(envOver: Partial<Env> = {}): Promise<Setup> {
  await keysReady;
  const db = new FakeD1();
  const jwks = new FakeJwks([key]);
  const clock = { now: NOW };
  const env: Env = { DB: db, OWNER_EMAIL: ` ${OWNER.toUpperCase()} `, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, ALLOWED_HOSTS: `${HOST}, undergit.dev`, IP_SALT: "salt-for-tests", ...envOver };
  const handle = makeMiddleware({ rules: RULES, fetcher: jwks.fetch, now: () => clock.now });
  const served: string[] = [];
  const call = async (path: string, o: Call = {}) => {
    const headers = new Headers(o.headers);
    const email = o.email === undefined ? OWNER : o.email;
    if (o.token !== undefined) headers.set("cf-access-jwt-assertion", o.token);
    else if (email !== null) headers.set("cf-access-jwt-assertion", await sign(key, claimsFor(email, Math.floor(clock.now / 1000))));
    const url = o.url ?? `https://${o.host ?? HOST}${path}`;
    const init: RequestInit & { duplex?: string } = { method: o.method ?? "GET", headers, body: o.body ?? null };
    if (o.body instanceof ReadableStream) init.duplex = "half";
    return handle(new Request(url, init), env, async () => {
      served.push(new URL(url).pathname);
      return new Response(`static ${new URL(url).pathname}`, { status: 200, headers: { "content-type": "text/html" } });
    });
  };
  return { db, jwks, env, served, call, clock };
}

const grant = (db: FakeD1, email: string, state: "active" | "removed") =>
  db.db.prepare("INSERT INTO grants (email, state, version, updated) VALUES (?, ?, 1, ?) ON CONFLICT (email) DO UPDATE SET state = excluded.state").run(email, state, new Date(NOW).toISOString());

describe("the middleware: hosts and paths", () => {
  it("answers 404 to any host but the allowed ones, before anything else", async () => {
    const s = await setup();
    for (const host of ["0123abcd.undergit.pages.dev", "preview.undergit.pages.dev", "evil.example", "undergit.pages.dev.evil.example"]) {
      const r = await s.call("/app/", { host });
      expect(r.status, host).toBe(404);
      expect(await r.text()).toBe("");
    }
    expect((await s.call("/", { host: "abc.undergit.pages.dev" })).status).toBe(404);
    expect(s.served).toEqual([]);
    expect(s.jwks.calls).toBe(0);
    expect((await s.call("/", { host: "undergit.dev" })).status).toBe(200);
  });

  it("refuses every host when ALLOWED_HOSTS is missing (fail closed)", async () => {
    const s = await setup({ ALLOWED_HOSTS: undefined });
    expect((await s.call("/")).status).toBe(404);
    expect((await s.call("/app/")).status).toBe(404);
  });

  it("refuses %, ;, \\ and // in the path, on public and gated paths alike", async () => {
    const s = await setup();
    for (const p of ["/app%2F", "/%61pp/", "/app/;x", "/app/app.js;", "/app//", "//app/", "/viewer/%2fx", "/privacy;/"]) {
      const r = await s.call(p);
      expect(r.status, p).toBe(400);
    }
    // A backslash is refused where the address still holds it; the platform's URL parsing (Node's here, the Workers
    // runtime's in production) already turns it into a slash, and dot segments such as %2e%2e are resolved, before
    // the middleware sees the request. Then the tidied path is gated as any other: no way round the gate.
    expect(oddPath("/app\\app.js")).toBe(true);
    const r = await s.call("", { url: `${SITE}/app\\app.js`, email: null });
    expect(r.status).toBe(403);
    expect(s.served).toEqual([]);
  });

  it("serves only the viewer under /viewer/", async () => {
    const s = await setup();
    expect((await s.call("/viewer/", { email: null })).status).toBe(200);
    for (const p of ["/viewer/evil.html", "/viewer/x/", "/Viewer/a.js", "/viewer.html/x"]) expect((await s.call(p, { email: null })).status, p).toBe(p === "/viewer.html/x" ? 200 : 404);
    expect(s.served).toEqual(["/viewer/", "/viewer.html/x"]);
  });
});

describe("the middleware: the Access token, in full", () => {
  let s: Setup;
  beforeEach(async () => {
    s = await setup();
  });
  const claims = () => claimsFor(OWNER, nowS);
  const refused = async (token: string | undefined, path = "/api/me") => {
    const r = await s.call(path, token === undefined ? { email: null } : { token });
    expect(r.status).toBe(403);
    return r;
  };

  it("lets a valid token through, and refuses a request with no assertion", async () => {
    expect((await s.call("/api/me")).status).toBe(200);
    expect(await (await refused(undefined)).json()).toEqual({ error: "not_signed_in" });
    const page = await (await refused(undefined, "/app/")).text();
    expect(page).toContain("Sign in again");
    expect(page).toContain("Reason: missing");
    expect(await (await refused(undefined, "/app/app.js")).text()).toBe("");
    await refused(undefined, "/APP/app.js"); // any letter case is gated
  });

  it("reads the Access cookie when Access sends no header, checked in full like the header", async () => {
    const token = await sign(key, claims());
    const cookie = (c: string) => ({ email: null, headers: { cookie: c } });
    expect((await s.call("/app/", cookie(`other=1; CF_Authorization=${token}`))).status).toBe(200);
    expect((await s.call("/api/me", cookie(`CF_Authorization=${token}`))).status).toBe(200);
    // Only that exact name, and still the full check: a wrong audience in the cookie is refused.
    expect((await s.call("/api/me", cookie(`XCF_Authorization=${token}`))).status).toBe(403);
    expect((await s.call("/api/me", cookie(`cf_authorization=${token}`))).status).toBe(403);
    const wrongAud = await sign(key, { ...claims(), aud: ["someone-else"] });
    expect((await s.call("/api/me", cookie(`CF_Authorization=${wrongAud}`))).status).toBe(403);
    // A header, when present, is the one read.
    expect((await s.call("/api/me", { token: "bad.token.here", headers: { cookie: `CF_Authorization=${token}` } })).status).toBe(403);
  });

  it("refuses a wrong audience, a wrong issuer, no email, an expired token and one not yet valid", async () => {
    await refused(await sign(key, { ...claims(), aud: ["another-application"] }));
    await refused(await sign(key, { ...claims(), aud: "another-application" }));
    await refused(await sign(key, { ...claims(), iss: "https://other-team.cloudflareaccess.com" }));
    await refused(await sign(key, { ...claims(), iss: `https://${TEAM}.cloudflareaccess.com/` }));
    const { email: _, ...noEmail } = claims();
    await refused(await sign(key, { ...noEmail, common_name: "service-token-id" })); // a service token
    await refused(await sign(key, { ...claims(), email: "" }));
    await refused(await sign(key, { ...claims(), exp: nowS - 1 }));
    await refused(await sign(key, { ...claims(), exp: nowS }));
    const { exp: __, ...noExp } = claims();
    await refused(await sign(key, noExp));
    await refused(await sign(key, { ...claims(), nbf: nowS + 3600 }));
    await refused(await sign(key, { ...claims(), iat: nowS + 3600 }));
  });

  it("refuses an unknown key, a bad signature, an algorithm other than RS256 and a malformed token", async () => {
    await refused(await sign(other, claims())); // key-2 isn't published
    expect(s.jwks.calls).toBe(1); // fetched once, then again once for the unknown key: the first call fetched it
    await refused(await sign(other, claims(), { kid: "key-1" })); // signed by another key under key-1's name
    await refused(await sign(key, claims(), { alg: "HS256" }));
    await refused(await sign(key, claims(), { alg: "none" }));
    const good = await sign(key, claims());
    await refused(good.split(".").slice(0, 2).join(".") + ".");
    await refused(good.split(".").slice(0, 2).join("."));
    await refused("not a token");
    const [h, c] = good.split(".");
    await refused(`${h}.${Buffer.from(JSON.stringify({ ...claims(), email: "member@example.com" })).toString("base64url")}.${good.split(".")[2]}`); // claims changed
    expect(c).toBeDefined();
  });

  it("follows a key rotation: an unknown key fetches the keys again once", async () => {
    expect((await s.call("/api/me")).status).toBe(200);
    expect(s.jwks.calls).toBe(1);
    s.jwks.keys = [key, other];
    s.clock.now += 60_000; // past the refresh floor
    expect((await s.call("/api/me", { token: await sign(other, claimsFor(OWNER, Math.floor(s.clock.now / 1000))) })).status).toBe(200);
    expect(s.jwks.calls).toBe(2);
    // An unknown key right after a fetch doesn't fetch again (a forged kid can't flood the JWKS).
    const third = await makeKey("key-3");
    await refused(await sign(third, claimsFor(OWNER, Math.floor(s.clock.now / 1000))));
    expect(s.jwks.calls).toBe(2);
  });

  it("stops accepting a key the team no longer publishes once the cached keys are past their lifetime; fails closed when they can't be fetched again (Codex CR-6)", async () => {
    expect(KEYS_MAX_AGE_MS).toBe(10 * 60_000);
    const token = () => sign(key, claimsFor(OWNER, Math.floor(s.clock.now / 1000)));
    expect((await s.call("/api/me", { token: await token() })).status).toBe(200);
    expect(s.jwks.calls).toBe(1);
    s.jwks.keys = [other]; // Access withdraws key-1
    s.clock.now += KEYS_MAX_AGE_MS - 1_000; // still within the cached keys' lifetime: the bound the cache allows
    expect((await s.call("/api/me", { token: await token() })).status).toBe(200);
    expect(s.jwks.calls).toBe(1);
    s.clock.now += 1_000; // the cached keys have expired: fetched again before any is accepted
    await refused(await token());
    expect(s.jwks.calls).toBe(2);
    // The new keys are cached in turn, and serve without a fetch while fresh.
    expect((await s.call("/api/me", { token: await sign(other, claimsFor(OWNER, Math.floor(s.clock.now / 1000))) })).status).toBe(200);
    expect(s.jwks.calls).toBe(2);
    // Expired again, and the keys can't be read: refused, not accepted from the old cache.
    s.clock.now += KEYS_MAX_AGE_MS;
    s.jwks.failing = true;
    await refused(await sign(other, claimsFor(OWNER, Math.floor(s.clock.now / 1000))));
    expect(s.jwks.calls).toBe(3);
    // A failed fetch isn't repeated at once (the refresh floor), and the keys come back once they can be read.
    await refused(await sign(other, claimsFor(OWNER, Math.floor(s.clock.now / 1000))));
    expect(s.jwks.calls).toBe(3);
    s.jwks.failing = false;
    s.clock.now += 11_000;
    expect((await s.call("/api/me", { token: await sign(other, claimsFor(OWNER, Math.floor(s.clock.now / 1000))) })).status).toBe(200);
    expect(s.jwks.calls).toBe(4);
  });

  /** A gate per JWKS call: the call's answer waits until the test opens it. */
  const gates = () => {
    const open = new Map<number, () => void>();
    s.jwks.hold = (n) => new Promise<void>((r) => open.set(n, r));
    return { release: (n: number) => open.get(n)!(), asked: (n: number) => expect.poll(() => open.has(n)).toBe(true) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const at = () => Math.floor(s.clock.now / 1000);

  it("lets valid requests that arrive during one key refresh wait for it: one fetch, all let in (Codex CR-10)", async () => {
    expect((await s.call("/api/me")).status).toBe(200);
    expect(s.jwks.calls).toBe(1);
    // The cached keys expire; two approved visitors arrive while the one refresh is held.
    s.clock.now += KEYS_MAX_AGE_MS;
    const g = gates();
    const [t1, t2] = [await sign(key, claimsFor(OWNER, at())), await sign(key, claimsFor(OWNER, at()))];
    const first = s.call("/api/me", { token: t1 });
    await g.asked(2);
    const second = s.call("/api/me", { token: t2 });
    await settle();
    g.release(2);
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(s.jwks.calls).toBe(2);
    // An unknown key's refresh, held, doesn't take the fresh keys away from a known one meanwhile.
    s.clock.now += 11_000;
    const unknown = s.call("/api/me", { token: await sign(other, claimsFor(OWNER, at())) });
    await g.asked(3);
    const known = s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) });
    expect((await known).status).toBe(200);
    g.release(3);
    expect((await unknown).status).toBe(403);
    expect(s.jwks.calls).toBe(3);
    s.jwks.hold = null;
  });

  it("never lets an older key answer that arrives last bring back a withdrawn key (Codex CR-6, round 2)", async () => {
    expect((await s.call("/api/me")).status).toBe(200);
    s.clock.now += KEYS_MAX_AGE_MS;
    const g = gates();
    // Refresh A is asked while key-1 is still published, and its answer is held.
    const a = s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) });
    await g.asked(2);
    // Access withdraws key-1; past the refresh floor, refresh B is asked and answers first.
    s.jwks.keys = [other];
    s.clock.now += 11_000;
    const b = s.call("/api/me", { token: await sign(other, claimsFor(OWNER, at())) });
    await g.asked(3);
    g.release(3);
    expect((await b).status).toBe(200);
    // A's older answer arrives last: it doesn't replace B's keys, and the withdrawn key stays refused.
    g.release(2);
    expect((await a).status).toBe(403);
    s.jwks.hold = null;
    expect((await s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) })).status).toBe(403);
    s.clock.now += 11_000;
    expect((await s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) })).status).toBe(403);
    expect((await s.call("/api/me", { token: await sign(other, claimsFor(OWNER, at())) })).status).toBe(200);
  });

  it("refuses a key from an answer that arrives after its own ten minutes, and takes the next refresh's keys (Codex CR-12)", async () => {
    expect((await s.call("/api/me")).status).toBe(200);
    s.clock.now += KEYS_MAX_AGE_MS;
    const g = gates();
    // An assertion valid throughout: signed now, for an hour.
    const old = s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) });
    await g.asked(2); // the refresh asks while key-1 is published; its answer is held
    s.jwks.keys = [other]; // Access withdraws key-1
    s.clock.now += KEYS_MAX_AGE_MS + 1_000; // no other request meanwhile
    g.release(2);
    expect((await old).status).toBe(403);
    s.jwks.hold = null;
    // The expired answer wasn't kept: the next request fetches again, and the replacement key is let in.
    expect((await s.call("/api/me", { token: await sign(other, claimsFor(OWNER, at())) })).status).toBe(200);
    expect(s.jwks.calls).toBe(3);
    expect((await s.call("/api/me", { token: await sign(key, claimsFor(OWNER, at())) })).status).toBe(403);
  });

  it("refuses when the keys can't be read, or the team or audience isn't set", async () => {
    s.jwks.failing = true;
    await refused(await sign(key, claims()));
    for (const missing of [{ ACCESS_TEAM: undefined }, { ACCESS_AUD: undefined }]) {
      const t = await setup(missing);
      expect((await t.call("/api/me")).status).toBe(403);
    }
  });
});

describe("the middleware: who is let in, and the response matrix", () => {
  it("lets the owner in without a D1 lookup, whatever the token's casing and spaces", async () => {
    const s = await setup();
    s.db.failing = true; // the owner never needs D1
    const r = await s.call("/api/me", { email: "  Owner@Example.COM " });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ email: OWNER, owner: true });
    expect((await s.call("/app/")).status).toBe(200);
    expect(s.db.log).toEqual([]);
  });

  it("ignores a removed row for the owner", async () => {
    const s = await setup();
    grant(s.db, OWNER, "removed");
    expect((await s.call("/app/")).status).toBe(200);
  });

  it("lets an approved person in, and the email comes from the token", async () => {
    const s = await setup();
    grant(s.db, MEMBER, "active");
    const r = await s.call("/api/me", { email: "Member@Example.com" });
    expect(await r.json()).toEqual({ email: MEMBER, owner: false });
    expect((await s.call("/app/", { email: MEMBER })).status).toBe(200);
    expect((await s.call("/app/app.js", { email: MEMBER })).status).toBe(200);
    expect(s.served).toEqual(["/app/", "/app/app.js"]);
  });

  for (const who of ["no grant", "a removed grant"] as const)
    it(`refuses someone with ${who}, row by row`, async () => {
      const s = await setup();
      if (who === "a removed grant") grant(s.db, STRANGER, "removed");
      const page = await s.call("/app/", { email: STRANGER });
      expect(page.status).toBe(403);
      const text = await page.text();
      expect(text).toContain("Not approved yet");
      expect(text).toContain('href="/#request"');
      expect(text).not.toMatch(/app\.js|worker\.js/); // no application content
      expect(page.headers.get("content-security-policy")).toBe(SITE_CSP);
      expect((await s.call("/app", { email: STRANGER })).status).toBe(403);
      for (const p of ["/app/app.js", "/app/worker.js", "/app/app.css", "/app/fonts/Figtree-Regular.woff2", "/app/index.html"]) {
        const r = await s.call(p, { email: STRANGER });
        expect(r.status, p).toBe(403);
        expect(await r.text(), p).toBe("");
      }
      for (const [p, method] of [["/api/me", "GET"], ["/api/usage", "POST"]] as const) {
        const r = await s.call(p, { email: STRANGER, method, headers: { origin: SITE, "content-type": "application/json" }, body: method === "POST" ? "{}" : null });
        expect(r.status, p).toBe(403);
        expect(await r.json()).toEqual({ error: "not_approved" });
      }
      for (const p of ["/admin/", "/admin/x.js", "/api/admin/requests"]) expect((await s.call(p, { email: STRANGER })).status, p).toBe(404);
      expect(s.served).toEqual([]);
      expect(s.db.rows("SELECT * FROM usage")).toEqual([]);
    });

  it("answers 404 on /admin and /api/admin to an approved person who isn't the owner, and lets the owner reach /admin", async () => {
    const s = await setup();
    grant(s.db, MEMBER, "active");
    for (const p of ["/admin", "/admin/", "/admin/portal.js", "/ADMIN/", "/api/admin", "/api/admin/people", "/api/Admin/usage"]) {
      const r = await s.call(p, { email: MEMBER, method: p.startsWith("/api") ? "POST" : "GET" });
      expect(r.status, p).toBe(404);
    }
    expect(s.served).toEqual([]);
    expect((await s.call("/admin/")).status).toBe(200); // the owner: the portal's files
    expect((await s.call("/api/admin/requests")).status).toBe(200); // and its APIs (test/admin.test.ts)
  });

  it("refuses when D1 can't be read", async () => {
    const s = await setup();
    grant(s.db, MEMBER, "active");
    s.db.failing = true;
    expect((await s.call("/app/", { email: MEMBER })).status).toBe(503);
    const r = await s.call("/api/me", { email: MEMBER });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "unavailable" });
    expect(s.served).toEqual([]);
  });

  it("reads D1 on every request: the next call from an open app after removal gets not_approved", async () => {
    const s = await setup();
    grant(s.db, MEMBER, "active");
    expect((await s.call("/api/me", { email: MEMBER })).status).toBe(200);
    grant(s.db, MEMBER, "removed");
    const r = await s.call("/api/usage", { email: MEMBER, method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: JSON.stringify({ kind: "scan", errorKind: null, files: 1, bytes: 1, ms: 1 }) });
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "not_approved" });
  });

  it("answers 404 for other API addresses and 405 for the wrong method", async () => {
    const s = await setup();
    expect((await s.call("/api/nothing")).status).toBe(404);
    expect((await s.call("/api/me", { method: "POST" })).status).toBe(405);
    expect((await s.call("/api/usage")).status).toBe(405);
  });
});

describe("the headers", () => {
  it("puts §8's headers on every response, the rules of dist/_headers by path, and no-store on everything gated", async () => {
    const s = await setup();
    const check = (r: Response) => {
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000");
      expect(r.headers.get("permissions-policy")).toMatch(/camera=\(\)/);
      expect(r.headers.get("content-security-policy")).toBeTruthy();
    };
    for (const p of ["/app/", "/app/app.js", "/app/worker.js", "/api/me", "/admin/"]) {
      const r = await s.call(p);
      check(r);
      expect(r.headers.get("cache-control"), p).toBe("private, no-store");
      expect(r.headers.get("x-robots-tag"), p).toBe("noindex");
    }
    expect((await s.call("/app/")).headers.get("content-security-policy")).toMatch(/^default-src 'self'; script-src 'self'/);
    expect((await s.call("/app/worker.js")).headers.get("content-security-policy")).toBe("default-src 'none'; connect-src https://api.github.com");
    expect((await s.call("/api/me")).headers.get("content-security-policy")).toBe(NONE_CSP);
    const viewer = await s.call("/viewer/", { email: null });
    check(viewer);
    expect(viewer.headers.get("content-security-policy")).toBe(VIEWER_CSP);
    expect(viewer.headers.get("x-robots-tag")).toBe("noindex");
    for (const p of ["/", "/privacy/", "/terms/"]) {
      const r = await s.call(p, { email: null });
      check(r);
      expect(r.headers.get("content-security-policy"), p).toBe(SITE_CSP);
      expect(r.headers.get("x-robots-tag"), p).toBeNull();
    }
    expect((await s.call("/sample/", { email: null })).headers.get("content-security-policy")).toBe(SAMPLE_CSP);
    // Refusals carry the headers too.
    check(await s.call("/app/", { email: null }));
    check(await s.call("/x", { host: "evil.example" }));
  });

  it("never sets a header twice for one address", () => {
    const paths = ["/", "/privacy/", "/terms/", "/site/site.css", "/sample/", "/sample/sample.js", "/404.html", "/viewer/", "/app/", "/app/worker.js", "/app/app.js"];
    for (const p of paths) {
      const seen = new Set<string>();
      for (const r of RULES) if (r.pattern.test(p)) for (const [k] of r.headers) {
        expect(seen.has(k.toLowerCase()), `${p}: ${k}`).toBe(false);
        seen.add(k.toLowerCase());
      }
    }
  });
});

describe("POST /api/usage", () => {
  const body = (o: Record<string, unknown> = {}) => JSON.stringify({ kind: "scan", errorKind: null, files: 12, bytes: 3456, ms: 789, ...o });
  const post = (s: Setup, b: RequestInit["body"], headers: Record<string, string> = {}) => s.call("/api/usage", { method: "POST", headers: { origin: SITE, "content-type": "application/json", ...headers }, body: b });

  it("stores the five values with the token's email and the server's time", async () => {
    const s = await setup();
    grant(s.db, MEMBER, "active");
    const r = await s.call("/api/usage", { email: MEMBER, method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: body({ kind: "failed", errorKind: "rate-limit" }) });
    expect(r.status).toBe(200);
    expect(s.db.rows("SELECT email, at, kind, files, bytes, ms, error_kind FROM usage")).toEqual([
      { email: MEMBER, at: new Date(NOW).toISOString(), kind: "failed", files: 12, bytes: 3456, ms: 789, error_kind: "rate-limit" },
    ]);
  });

  it("needs the same origin and JSON", async () => {
    const s = await setup();
    expect((await post(s, body(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await s.call("/api/usage", { method: "POST", headers: { "content-type": "application/json" }, body: body() })).status).toBe(403);
    expect((await post(s, body(), { "content-type": "text/plain" })).status).toBe(415);
    expect(s.db.rows("SELECT * FROM usage")).toEqual([]);
  });

  it("caps the body at 1 KB while reading, with or without Content-Length", async () => {
    const s = await setup();
    const big = body({ files: 1 }) + " ".repeat(LIMITS.usageBody);
    expect((await post(s, big)).status).toBe(413);
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        if (pulled > 100) return c.close();
        c.enqueue(new TextEncoder().encode(" ".repeat(100)));
      },
    });
    const r = await post(s, stream);
    expect(r.status).toBe(413);
    expect(pulled).toBeLessThan(20); // stopped soon after the cap, not read to the end
    expect(s.db.rows("SELECT * FROM usage")).toEqual([]);
  });

  it("refuses malicious values in otherwise valid fields, and unknown fields", async () => {
    const bad: Record<string, unknown>[] = [
      { files: "12" }, { files: -1 }, { files: 1.5 }, { files: 2 ** 31 }, { files: Number.MAX_SAFE_INTEGER + 2 }, { bytes: null }, { ms: true },
      { kind: "scan<script>" }, { kind: "failed", errorKind: null }, { kind: "failed", errorKind: "acme/private-repo" }, { kind: "scan", errorKind: "network" },
      { kind: "compare", errorKind: "" }, { repo: "acme/shop" }, { email: "someone@else.com" },
    ];
    for (const b of bad) expect(parseUsage(body(b)), JSON.stringify(b)).toBeNull();
    expect(parseUsage('{"kind":"scan","errorKind":null,"files":1,"bytes":1,"ms":1,"__proto__":{"x":1}}')).toBeNull();
    expect(parseUsage("[]")).toBeNull();
    expect(parseUsage("not json")).toBeNull();
    const s = await setup();
    for (const b of bad) expect((await post(s, body(b))).status, JSON.stringify(b)).toBe(400);
    expect(s.db.rows("SELECT * FROM usage")).toEqual([]);
    expect(parseUsage(body({ kind: "compare" }))).toEqual({ kind: "compare", errorKind: null, files: 12, bytes: 3456, ms: 789 });
  });

  it("takes at most 500 events per member a day", async () => {
    const s = await setup();
    s.db.db.prepare("INSERT INTO counters (day, key, n) VALUES (?, ?, ?)").run("2026-12-17", `usage:${OWNER}`, LIMITS.usagePerDay - 1);
    expect((await post(s, body())).status).toBe(200);
    expect((await post(s, body())).status).toBe(429);
    s.clock.now += 86_400_000; // the next day
    expect((await post(s, body())).status).toBe(200);
    expect(s.db.rows("SELECT COUNT(*) AS n FROM usage")).toEqual([{ n: 2 }]);
  });
});

describe("POST /request-access", () => {
  const form = (o: Record<string, string> = {}) => new URLSearchParams({ email: "Someone@Example.com", note: "for my startup", website: "", ...o }).toString();
  const send = (s: Setup, b: string, headers: Record<string, string> = {}) =>
    s.call("/request-access", { email: null, method: "POST", headers: { origin: SITE, "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "203.0.113.7", ...headers }, body: b });

  it("stores the request (canonical email, the note, a keyed hash of the address) and grants nothing", async () => {
    const s = await setup();
    const r = await send(s, form());
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Request recorded");
    const rows = s.db.rows<{ email: string; note: string; status: string; ip_hash: string; created: string }>("SELECT email, note, status, ip_hash, created FROM requests");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: "someone@example.com", note: "for my startup", status: "pending", created: new Date(NOW).toISOString() });
    expect(rows[0]!.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("203.0.113.7");
    expect(s.db.rows("SELECT * FROM grants")).toEqual([]);
  });

  it("keeps one pending request per email, and answers the same", async () => {
    const s = await setup();
    const first = await (await send(s, form())).text();
    const second = await send(s, form({ email: " someone@EXAMPLE.com ", note: "again" }));
    expect(second.status).toBe(200);
    expect(await second.text()).toBe(first);
    expect(s.db.rows("SELECT note FROM requests")).toEqual([{ note: "for my startup" }]);
  });

  it("tells a robot that filled the honeypot the same, and keeps nothing", async () => {
    const s = await setup();
    const r = await send(s, form({ website: "https://spam.example" }));
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Request recorded");
    expect(s.db.rows("SELECT * FROM requests")).toEqual([]);
    expect(s.db.rows("SELECT * FROM counters")).toEqual([]);
  });

  it("refuses a bad email, a long note, unknown or repeated fields, a big body, another origin and other methods", async () => {
    const s = await setup();
    for (const e of ["", "no-at-sign", "a@b", "<a@b.com>", "a b@c.com", `${"x".repeat(250)}@example.com`]) expect((await send(s, form({ email: e }))).status, e).toBe(400);
    expect((await send(s, form({ note: "x".repeat(501) }))).status).toBe(400);
    expect((await send(s, form({ note: "é".repeat(500) }))).status).toBe(200); // characters, not bytes
    expect((await send(s, form() + "&admin=1")).status).toBe(400);
    expect((await send(s, form() + "&email=b@example.com")).status).toBe(400);
    expect((await send(s, form({ note: "x".repeat(LIMITS.requestBody) }))).status).toBe(413);
    expect((await send(s, form(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await send(s, form(), { "content-type": "application/json" })).status).toBe(415);
    expect((await s.call("/request-access", { email: null })).status).toBe(405);
  });

  it("fails closed without IP_SALT", async () => {
    const s = await setup({ IP_SALT: undefined });
    expect((await send(s, form())).status).toBe(503);
    expect(s.db.rows("SELECT * FROM requests")).toEqual([]);
  });

  it("takes 5 per address and 30 in all a day, also when they arrive at once", async () => {
    const s = await setup();
    const sameIp = await Promise.all(Array.from({ length: 10 }, (_, i) => send(s, form({ email: `p${i}@example.com` }))));
    expect(sameIp.filter((r) => r.status === 200)).toHaveLength(5);
    expect(sameIp.filter((r) => r.status === 429)).toHaveLength(5);
    const many = await Promise.all(Array.from({ length: 40 }, (_, i) => send(s, form({ email: `q${i}@example.com` }), { "cf-connecting-ip": `198.51.100.${i}` })));
    expect(many.filter((r) => r.status === 200)).toHaveLength(25); // 30 in all, 5 already taken
    expect(s.db.rows("SELECT COUNT(*) AS n FROM requests")).toEqual([{ n: 30 }]);
  });
});

describe("retention and the hourly run", () => {
  const day = 86_400_000;
  const at = (ms: number) => new Date(ms).toISOString();

  it("deletes rows past their periods and never touches the membership row", async () => {
    const db = new FakeD1();
    const ins = (sql: string, ...v: (string | number)[]) => db.db.prepare(sql).run(...v);
    ins("INSERT INTO requests (email, note, status, created, ip_hash) VALUES ('old@x.com', '', 'pending', ?, 'h')", at(NOW - 91 * day));
    ins("INSERT INTO requests (email, note, status, created, ip_hash) VALUES ('new@x.com', '', 'pending', ?, 'h')", at(NOW - 89 * day));
    ins("INSERT INTO usage (email, at, kind, files, bytes, ms) VALUES ('a@x.com', ?, 'scan', 1, 1, 1)", at(NOW - 366 * day));
    ins("INSERT INTO usage (email, at, kind, files, bytes, ms) VALUES ('b@x.com', ?, 'scan', 1, 1, 1)", at(NOW - 364 * day));
    for (const d of ["2026-12-15", "2026-12-16", "2026-12-17"]) ins("INSERT INTO counters (day, key, n) VALUES (?, 'k', 1)", d);
    ins("INSERT INTO grants (email, state, version, updated) VALUES ('gone@x.com', 'removed', 2, ?)", at(NOW - 91 * day));
    ins("INSERT INTO grants (email, state, version, updated) VALUES ('recent@x.com', 'removed', 2, ?)", at(NOW - 10 * day));
    ins("INSERT INTO grants (email, state, version, updated) VALUES ('active@x.com', 'active', 1, ?)", at(NOW - 400 * day));
    ins("UPDATE membership SET revision = 7");
    await retention(db, new Date(NOW));
    expect(db.rows("SELECT email FROM requests")).toEqual([{ email: "new@x.com" }]);
    expect(db.rows("SELECT email FROM usage")).toEqual([{ email: "b@x.com" }]);
    expect(db.rows("SELECT day FROM counters ORDER BY day")).toEqual([{ day: "2026-12-16" }, { day: "2026-12-17" }]);
    expect(db.rows("SELECT email FROM grants ORDER BY email")).toEqual([{ email: "active@x.com" }, { email: "recent@x.com" }]);
    expect(db.rows("SELECT id, revision FROM membership")).toEqual([{ id: 1, revision: 7 }]);
  });

  it("runs retention once a day, at 03:00 UTC; without Cloudflare's configuration the sign-in list isn't written", async () => {
    const db = new FakeD1();
    const env: Env = { DB: db };
    const refuse: typeof fetch = async () => {
      throw new Error("no network in this test");
    };
    expect(await hourly(env, new Date(Date.UTC(2026, 11, 17, 2, 0)), refuse)).toEqual({ signInList: "not-configured", writes: 0, retention: "not-this-hour" });
    expect(db.log).toEqual([]);
    expect(await hourly(env, new Date(Date.UTC(2026, 11, 17, 3, 0)), refuse)).toEqual({ signInList: "not-configured", writes: 0, retention: "ran" });
    expect(db.log.filter((s) => s.startsWith("DELETE"))).toHaveLength(4);
  });
});
