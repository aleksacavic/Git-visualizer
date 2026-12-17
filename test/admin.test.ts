// The owner portal's server side (docs/architecture.md §9 "Who can log in", "Seats are budgeted, not promised", AR-23,
// AR-26, AR-27, AR-28; §10 "Functions"; §12 step F): `/api/admin/*` through the middleware, with D1 as an in-memory
// SQLite database (helpers/fake-d1.ts), Access's keys and tokens faked (helpers/fake-access.ts) and Cloudflare's API
// mocked (helpers/fake-cloudflare.ts). The response matrix for /admin and /api/admin, the owner's write checks, the
// requests, approval and removal (the membership formula, the revision row, races), every seats case of §10, the sign-in
// list rewrite (read-back, retries, a late older write, the hourly repair), owner protection, usage and the Cloudflare
// numbers. Offline.
import { describe, expect, it } from "vitest";
import { appHeaders } from "../src/web/build/app.ts";
import { adminHeaders } from "../src/web/build/admin.ts";
import { siteHeaders } from "../src/web/build/site.ts";
import { headersFile } from "../src/web/build/viewer.ts";
import { PORTAL_HEADER } from "../src/server/admin.ts";
import type { Env } from "../src/server/env.ts";
import { parseHeaders } from "../src/server/headers.ts";
import { hourly } from "../src/server/hourly.ts";
import { mayTake, membersOf, rewriteSignInList, type PeopleView } from "../src/server/membership.ts";
import { makeMiddleware } from "../src/server/middleware.ts";
import { commitApproval, commitRemoval, retention } from "../src/server/store.ts";
import { FakeCloudflare, ACCOUNT, APP, PAGES_SCRIPT, POLICY } from "./helpers/fake-cloudflare.ts";
import { FakeD1 } from "./helpers/fake-d1.ts";
import { AUD, FakeJwks, TEAM, claimsFor, makeKey, sign, type Key } from "./helpers/fake-access.ts";

const HOST = "undergit.pages.dev";
const SITE = `https://${HOST}`;
const OWNER = "owner@example.com";
const A = "a@example.com";
const B = "b@example.com";
const C = "c@example.com";
const VIEWER_CSP = "sandbox allow-scripts; default-src 'none'; frame-ancestors https://undergit.pages.dev";
const RULES = parseHeaders(headersFile(VIEWER_CSP) + appHeaders() + siteHeaders() + adminHeaders());
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const TOKEN = "cf-token-for-tests";

let key: Key;
const keysReady = (async () => {
  key = await makeKey("key-1");
})();

type Opts = { email?: string; method?: string; headers?: Record<string, string>; body?: string };

async function setup(envOver: Partial<Env> = {}, others = 16) {
  await keysReady;
  const db = new FakeD1();
  const cf = new FakeCloudflare([OWNER]);
  // The owner and the owner's other applications' people already hold seats: 17 of 50, as on 2026-12-16.
  cf.seat(OWNER, ...Array.from({ length: others }, (_, i) => `other${i}@elsewhere.example`));
  const jwks = new FakeJwks([key]);
  const clock = { now: NOW };
  const env: Env = {
    DB: db, OWNER_EMAIL: ` ${OWNER.toUpperCase()} `, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, ALLOWED_HOSTS: HOST, IP_SALT: "salt",
    UNDERGIT_SEATS: "10", ACCOUNT_SEATS: "50", CF_API_TOKEN: TOKEN, CF_ACCOUNT_ID: ACCOUNT, ACCESS_APP_ID: APP, ACCESS_POLICY_ID: POLICY, PAGES_SCRIPT_NAME: PAGES_SCRIPT,
    ...envOver,
  };
  const handle = makeMiddleware({ rules: RULES, fetcher: jwks.fetch, cloudflare: cf.fetch, now: () => clock.now });
  const served: string[] = [];
  const call = async (path: string, o: Opts = {}) => {
    const headers = new Headers(o.headers);
    headers.set("cf-access-jwt-assertion", await sign(key, claimsFor(o.email ?? OWNER, Math.floor(clock.now / 1000))));
    return handle(new Request(`${SITE}${path}`, { method: o.method ?? "GET", headers, body: o.body ?? null }), env, async () => {
      served.push(path);
      return new Response(`static ${path}`, { status: 200, headers: { "content-type": "text/html" } });
    });
  };
  /** A write as the portal sends it: same origin, JSON, the portal's header. */
  const post = (path: string, body: unknown, o: Opts = {}) =>
    call(`/api/admin${path}`, { method: "POST", body: JSON.stringify(body), ...o, headers: { origin: SITE, "content-type": "application/json", [PORTAL_HEADER]: "1", ...o.headers } });
  const people = async (): Promise<PeopleView> => (await call("/api/admin/people")).json() as Promise<PeopleView>;
  const add = (email: string, version = 0) => post("/people/add", { email, version });
  const remove = async (email: string) => {
    const v = (await people()).people.find((p) => p.email === email)?.version ?? 0;
    return post("/people/remove", { email, version: v });
  };
  const grants = () => db.rows<{ email: string; state: string; version: number }>("SELECT email, state, version FROM grants ORDER BY email");
  const revision = () => db.rows<{ revision: number }>("SELECT revision FROM membership")[0]!.revision;
  return { db, cf, env, clock, call, post, people, add, remove, grants, revision, served };
}
type S = Awaited<ReturnType<typeof setup>>;

const activeGrant = (s: S, email: string) =>
  s.db.db.prepare("INSERT INTO grants (email, state, version, updated) VALUES (?, 'active', 1, ?) ON CONFLICT (email) DO UPDATE SET state = 'active', version = version + 1").run(email, new Date(NOW).toISOString());
const body = async (r: Response) => (await r.json()) as Record<string, unknown>;

describe("the response matrix for /admin and /api/admin", () => {
  const paths = ["/admin", "/admin/", "/admin/admin.js", "/admin/admin.css", "/api/admin/requests", "/api/admin/people", "/api/admin/usage", "/api/admin/cloudflare"];

  for (const who of ["no grant", "a removed grant", "an approved person"] as const)
    it(`answers 404 to someone with ${who}, with no content, and reads nothing from Cloudflare`, async () => {
      const s = await setup();
      if (who !== "no grant") activeGrant(s, A);
      if (who === "a removed grant") s.db.db.prepare("UPDATE grants SET state = 'removed'").run();
      for (const p of paths) {
        const r = await s.call(p, { email: A });
        expect(r.status, p).toBe(404);
        expect(await r.text(), p).toBe("");
      }
      const w = await s.post("/people/add", { email: A, version: 0 }, { email: A });
      expect(w.status).toBe(404);
      expect(s.served).toEqual([]);
      expect(s.cf.writes).toEqual([]);
      expect(s.cf.tokens.size).toBe(0);
    });

  it("lets the owner reach the portal's files and every API, with no-store and noindex", async () => {
    const s = await setup();
    for (const p of paths) {
      const r = await s.call(p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get("cache-control"), p).toBe("private, no-store");
      expect(r.headers.get("x-robots-tag"), p).toBe("noindex");
    }
    expect(s.served).toEqual(["/admin", "/admin/", "/admin/admin.js", "/admin/admin.css"]);
    expect((await s.call("/admin/")).headers.get("content-security-policy")).toMatch(/^default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self';/);
    expect((await s.call("/api/admin/nothing")).status).toBe(404);
    expect((await s.call("/api/admin/people", { method: "POST" })).status).toBe(405);
    expect((await s.call("/api/admin/people/add")).status).toBe(405);
  });

  it("refuses an owner's write without the same origin, JSON, the portal's header, or with a body it can't take", async () => {
    const s = await setup();
    const h = { origin: SITE, "content-type": "application/json", [PORTAL_HEADER]: "1" };
    const send = (headers: Record<string, string>, b = JSON.stringify({ email: A, version: 0 })) => s.call("/api/admin/people/add", { method: "POST", headers, body: b });
    expect((await send({ ...h, origin: "https://evil.example" })).status).toBe(403);
    const { origin: _o, ...noOrigin } = h;
    expect((await send(noOrigin)).status).toBe(403);
    const { [PORTAL_HEADER]: _p, ...noHeader } = h;
    expect((await send(noHeader)).status).toBe(403);
    expect((await send({ ...h, [PORTAL_HEADER]: "yes" })).status).toBe(403);
    expect((await send({ ...h, "content-type": "text/plain" })).status).toBe(415);
    expect((await send({ ...h, "content-type": "application/x-www-form-urlencoded" }, `email=${A}&version=0`)).status).toBe(415);
    expect((await send(h, JSON.stringify({ email: A, version: 0, pad: "x".repeat(2000) }))).status).toBe(413);
    for (const b of [{ email: A }, { email: A, version: -1 }, { email: A, version: "0" }, { email: A, version: 0, state: "active" }, { email: 5, version: 0 }, [A], "x"])
      expect((await send(h, JSON.stringify(b))).status, JSON.stringify(b)).toBe(400);
    expect((await send(h, "not json")).status).toBe(400);
    for (const e of ["not-an-email", "a b@example.com", "<a@example.com>"]) expect((await s.add(e)).status, e).toBe(400);
    expect(s.grants()).toEqual([]);
    expect(s.cf.writes).toEqual([]);
  });
});

describe("access requests", () => {
  const request = (s: S, email: string, note: string) =>
    s.db.db.prepare("INSERT INTO requests (email, note, status, created, ip_hash) VALUES (?, ?, 'pending', ?, 'h')").run(email, note, new Date(NOW).toISOString());

  it("lists requests with their stored text, and approves one: an active grant, the request approved, then the list rewritten", async () => {
    const s = await setup();
    request(s, A, "<img src=x onerror=alert(1)> please");
    const list = (await body(await s.call("/api/admin/requests"))).requests as { id: number; email: string; note: string; status: string }[];
    expect(list).toEqual([{ id: 1, email: A, note: "<img src=x onerror=alert(1)> please", status: "pending", created: new Date(NOW).toISOString() }]);
    const r = await s.post("/requests/approve", { id: 1, version: 0 });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, revision: 1, signInList: { state: "in-step", writes: 1 } });
    expect(s.grants()).toEqual([{ email: A, state: "active", version: 1 }]);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "approved" }]);
    expect(s.cf.list).toEqual([A, OWNER]);
    expect((await s.post("/requests/approve", { id: 1, version: 0 })).status).toBe(409); // no longer pending
    expect((await s.call("/api/me", { email: A })).status).toBe(200);
  });

  it("declines a request: nothing granted, nothing written to Cloudflare", async () => {
    const s = await setup();
    request(s, B, "");
    expect((await s.post("/requests/decline", { id: 1 })).status).toBe(200);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "declined" }]);
    expect((await s.post("/requests/decline", { id: 1 })).status).toBe(409);
    expect(s.grants()).toEqual([]);
    expect(s.cf.writes).toEqual([]);
    expect((await s.call("/api/me", { email: B })).status).toBe(403);
  });

  it("a request declined while its approval waits on Cloudflare grants nothing, and the approval says it changed (Codex CR-1)", async () => {
    const s = await setup();
    request(s, A, "");
    const declined: number[] = [];
    // The owner's other tab declines the request while this approval is reading the seats from Cloudflare.
    s.cf.beforeRead = async (part) => {
      if (part === "users" && !declined.length) declined.push((await s.post("/requests/decline", { id: 1 })).status);
    };
    const r = await s.post("/requests/approve", { id: 1, version: 0 });
    expect(declined).toEqual([200]);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "changed" });
    expect(s.grants()).toEqual([]);
    expect(s.revision()).toBe(0);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "declined" }]);
    expect(s.cf.writes).toEqual([]);
    expect((await s.call("/api/me", { email: A })).status).toBe(403);
    // The batch itself: a request that is no longer pending writes nothing, whatever else holds.
    expect(await commitApproval(s.db, { email: A, version: 0, revision: 0, owner: OWNER, allocation: 10, now: new Date(NOW), requestId: 1 })).toBe(false);
    expect(s.grants()).toEqual([]);
    expect(s.revision()).toBe(0);
  });

  it("a direct add that wins against the request's approval: the losing approval changes nothing, the request stays pending (Codex CR-11)", async () => {
    const s = await setup();
    request(s, A, "");
    const added: number[] = [];
    // While the request's approval reads the seats, the owner's other tab adds the same person directly.
    s.cf.beforeRead = async (part) => {
      if (part === "users" && !added.length) {
        added.push(0);
        added[0] = (await s.post("/people/add", { email: A, version: 0 })).status;
      }
    };
    const r = await s.post("/requests/approve", { id: 1, version: 0 });
    expect(added).toEqual([200]);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "changed" });
    expect(s.grants()).toEqual([{ email: A, state: "active", version: 1 }]);
    expect(s.revision()).toBe(1);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "pending" }]); // not marked approved by a batch that lost
    // The batch itself, against the state the winner left: revision 1 and version 1 are what it would have written.
    expect(await commitApproval(s.db, { email: A, version: 0, revision: 0, owner: OWNER, allocation: 10, now: new Date(NOW), requestId: 1 })).toBe(false);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "pending" }]);
    expect(s.revision()).toBe(1);
  });

  it("refuses to approve a request in the owner's name", async () => {
    const s = await setup();
    request(s, OWNER, "");
    expect((await s.post("/requests/approve", { id: 1, version: 0 })).status).toBe(403);
    expect(s.grants()).toEqual([]);
    expect(s.db.rows("SELECT status FROM requests")).toEqual([{ status: "pending" }]);
  });
});

describe("approval and removal: D1 decides, then the rewrite", () => {
  it("approves, then removes: refused on the next request at once, then dropped from the sign-in list", async () => {
    const s = await setup();
    expect((await s.add(" A@Example.COM ")).status).toBe(200);
    expect(s.cf.list).toEqual([A, OWNER]);
    expect((await s.call("/api/me", { email: A })).status).toBe(200);
    const r = await s.remove(A);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, revision: 2, signInList: { state: "in-step" } });
    expect(s.grants()).toEqual([{ email: A, state: "removed", version: 2 }]);
    const next = await s.call("/api/usage", { email: A, method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: "{}" });
    expect(await next.json()).toEqual({ error: "not_approved" });
    expect(s.cf.list).toEqual([OWNER]);
    // Approved again later: from the removed row's version.
    expect((await s.add(A, 2)).status).toBe(200);
    expect(s.grants()).toEqual([{ email: A, state: "active", version: 3 }]);
  });

  it("lets one of two concurrent changes to the same person win, and tells the other to reload", async () => {
    const s = await setup();
    const [x, y] = await Promise.all([s.add(A), s.add(A)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(await (x.status === 409 ? x : y).json()).toEqual({ error: "changed" });
    expect(s.grants()).toEqual([{ email: A, state: "active", version: 1 }]);
    const [p, q] = await Promise.all([s.post("/people/remove", { email: A, version: 1 }), s.post("/people/remove", { email: A, version: 1 })]);
    expect([p.status, q.status].sort()).toEqual([200, 409]);
    expect(s.grants()).toEqual([{ email: A, state: "removed", version: 2 }]);
    expect(s.revision()).toBe(2);
    // A version the page showed before someone else's change is refused.
    expect((await s.add(A, 1)).status).toBe(409);
    expect((await s.post("/people/remove", { email: B, version: 0 })).status).toBe(409); // no such member
  });

  it("re-evaluates an approval whose revision moved, once, then refuses it with nothing written", async () => {
    const s = await setup();
    let moves = 0;
    s.db.beforeBatch = (sql) => {
      if (sql.some((q) => q.includes("INSERT INTO grants"))) {
        moves++;
        s.db.db.prepare("UPDATE membership SET revision = revision + 1").run(); // someone else's change landed first
      }
    };
    const r = await s.add(A);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "busy" });
    expect(moves).toBe(2);
    expect(s.grants()).toEqual([]);
    expect(s.revision()).toBe(2); // only the other changes
    expect(s.cf.writes).toEqual([]);
    // Moved once only: the second evaluation, from fresh reads, succeeds.
    moves = 0;
    s.db.beforeBatch = (sql) => {
      if (sql.some((q) => q.includes("INSERT INTO grants")) && moves++ === 0) s.db.db.prepare("UPDATE membership SET revision = revision + 1").run();
    };
    expect((await s.add(A)).status).toBe(200);
    expect(s.revision()).toBe(4);
  });

  it("serializes two approvals either side of midnight UTC, with retention running during one: the revision row is unaffected", async () => {
    const s = await setup();
    s.clock.now = Date.UTC(2026, 11, 17, 23, 59, 59, 500);
    expect((await s.add(A)).status).toBe(200);
    s.clock.now = Date.UTC(2026, 11, 18, 0, 0, 1);
    s.db.beforeBatch = (sql) => {
      if (sql.some((q) => q.includes("INSERT INTO grants"))) {
        s.db.beforeBatch = null;
        void retention(s.db, new Date(Date.UTC(2026, 12, 30, 3))); // a clean-up far in the future runs meanwhile
      }
    };
    expect((await s.add(B)).status).toBe(200);
    expect(s.revision()).toBe(2);
    expect(s.db.rows("SELECT id, revision FROM membership")).toEqual([{ id: 1, revision: 2 }]);
    expect(s.grants().map((g) => g.email)).toEqual([A, B]);
  });

  it("refuses any change to the owner, whatever the casing and spaces, before touching D1 or Cloudflare", async () => {
    const s = await setup();
    for (const e of [OWNER, " Owner@Example.com ", "OWNER@EXAMPLE.COM\t"]) {
      for (const path of ["/people/add", "/people/remove"]) {
        const r = await s.post(path, { email: e, version: 0 });
        expect(r.status, `${path} ${JSON.stringify(e)}`).toBe(403);
        expect(await r.json()).toEqual({ error: "owner" });
      }
    }
    expect(s.db.log).toEqual([]);
    expect(s.cf.tokens.size).toBe(0);
  });

  it("ignores a removed row for the owner, counts an owner with a grant row once, and always lists the owner", async () => {
    const s = await setup({ UNDERGIT_SEATS: "2" });
    s.db.db.prepare("INSERT INTO grants (email, state, version, updated) VALUES (?, 'removed', 3, ?)").run(OWNER, new Date(NOW).toISOString());
    expect((await s.call("/app/")).status).toBe(200);
    let v = await s.people();
    expect(v.people.map((p) => [p.email, p.state])).toEqual([[OWNER, "owner"]]);
    expect(v.members).toBe(1);
    s.db.db.prepare("UPDATE grants SET state = 'active' WHERE email = ?").run(OWNER);
    v = await s.people();
    expect(v.members).toBe(1);
    expect(membersOf(OWNER, [OWNER, " owner@example.com", A])).toEqual([A, OWNER]);
    // An allocation of two: the owner, counted once, and one more.
    expect((await s.add(A)).status).toBe(200);
    expect(s.cf.list).toEqual([A, OWNER]);
    expect((await s.add(B)).status).toBe(409);
    expect((await s.remove(A)).status).toBe(200);
    expect(s.cf.list).toEqual([OWNER]);
    // Even with no active grant at all, the rewrite lists the owner.
    s.db.db.prepare("DELETE FROM grants").run();
    expect(await rewriteSignInList(s.env, s.cf.fetch)).toEqual({ state: "in-step", writes: 1 });
    expect(s.cf.list).toEqual([OWNER]);
  });
});

describe("the conditional batches themselves", () => {
  it("write nothing when the revision moved, the version differs or the allocation is full against the rows as they are now", async () => {
    const db = new FakeD1();
    const now = new Date(NOW);
    const base = { owner: OWNER, allocation: 2, now };
    expect(await commitApproval(db, { ...base, email: A, version: 0, revision: 1 })).toBe(false); // revision is 0
    expect(await commitApproval(db, { ...base, email: A, version: 1, revision: 0 })).toBe(false); // no row: version 0
    expect(db.rows("SELECT * FROM grants")).toEqual([]);
    expect(await commitApproval(db, { ...base, email: A, version: 0, revision: 0 })).toBe(true);
    // The allocation re-checked in the batch: owner + A + B would be 3 > 2, even from a current revision.
    expect(await commitApproval(db, { ...base, email: B, version: 0, revision: 1 })).toBe(false);
    // An owner's own grant row isn't counted twice.
    db.db.prepare("INSERT INTO grants (email, state, version, updated) VALUES (?, 'active', 1, 'x')").run(OWNER);
    expect(await commitApproval(db, { ...base, allocation: 3, email: B, version: 0, revision: 1 })).toBe(true);
    expect(await commitRemoval(db, { email: A, version: 1, revision: 1, now })).toBe(false); // revision is 2
    expect(await commitRemoval(db, { email: A, version: 2, revision: 2, now })).toBe(false); // A is at version 1
    expect(await commitRemoval(db, { email: A, version: 1, revision: 2, now })).toBe(true);
    expect(db.rows("SELECT revision FROM membership")).toEqual([{ revision: 3 }]);
    expect(db.rows("SELECT email, state, version FROM grants ORDER BY email")).toEqual([
      { email: A, state: "removed", version: 2 }, { email: B, state: "active", version: 1 }, { email: OWNER, state: "active", version: 1 },
    ]);
  });
});

describe("seats (§9, §10)", () => {
  it("one free seat and two approvals in a row before either signs in: the second refused", async () => {
    const s = await setup({}, 48); // 49 of 50 held
    expect((await s.add(A)).status).toBe(200);
    const r = await s.add(B);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "no_account_seats" });
    expect(s.grants().map((g) => g.email)).toEqual([A]);
  });

  it("an allocation of ten, the owner without a grant and nine others active: a tenth refused", async () => {
    const s = await setup();
    for (let i = 0; i < 9; i++) expect((await s.add(`m${i}@example.com`)).status).toBe(200);
    const r = await s.add(A);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "allocation_full" });
    expect((await s.people()).members).toBe(10);
  });

  it("a removed person who never signed in, still listed after a failed rewrite, is counted in may_take", async () => {
    const s = await setup({}, 47); // 48 of 50 held: two free
    expect((await s.add(A)).status).toBe(200);
    s.cf.failing.add("policy-write");
    const r = await s.remove(A);
    expect(r.status).toBe(200); // removal never depends on Cloudflare
    expect(await r.json()).toMatchObject({ signInList: { state: "failed" } });
    expect(s.cf.list).toEqual([A, OWNER]); // still listed
    expect((await s.call("/api/me", { email: A })).status).toBe(403); // refused by D1
    s.cf.failing.delete("policy-write");
    expect(mayTake([OWNER, B, C], [A, OWNER], [OWNER])).toEqual([A, B, C]);
    expect((await s.add(B)).status).toBe(200); // may_take {A, B}: two free
    s.cf.list = [A, B, OWNER]; // the rewrite after B failed too, say
    s.cf.failing.add("policy-write");
    expect((await s.add(C)).status).toBe(409); // may_take {A, B, C} against two free
  });

  it("an older list write restoring a removed person after an approval: the portal warns", async () => {
    const s = await setup();
    expect((await s.add(A)).status).toBe(200);
    expect((await s.remove(A)).status).toBe(200);
    expect((await s.add(B)).status).toBe(200);
    s.cf.list = [A, OWNER]; // the removal's older write lands last
    const v = await s.people();
    expect(v.signInList.inStep).toBe(false);
    expect(v.signInList.extra).toEqual([A]);
    expect(v.signInList.missing).toEqual([B]);
    expect(v.warnings).toEqual(expect.arrayContaining(["list_out_of_step", "list_has_non_members", "list_missing_members"]));
    expect(v.people.find((p) => p.email === A)).toMatchObject({ state: "removed", list: "on" });
  });

  it("refuses an approval when the sign-in list can't be read, or the seat data, or the limit isn't set; removals still work", async () => {
    for (const fail of ["policy-read", "users"] as const) {
      const s = await setup();
      activeGrant(s, A);
      s.cf.failing.add(fail);
      const r = await s.add(B);
      expect(r.status, fail).toBe(503);
      expect(await r.json()).toEqual({ error: "seats_unknown" });
      expect((await s.remove(A)).status, fail).toBe(200);
      expect(s.grants(), fail).toEqual([{ email: A, state: "removed", version: 2 }]);
      const v = await s.people();
      expect(v.warnings).toContain(fail === "users" ? "seats_unreadable" : "list_unreadable");
      if (fail === "users") expect(v.people.every((p) => p.seat === "unknown")).toBe(true);
      else expect(v.people.every((p) => p.list === "unknown")).toBe(true);
    }
    for (const over of [{ ACCOUNT_SEATS: undefined }, { CF_API_TOKEN: undefined }, { ACCESS_POLICY_ID: "../other" }]) {
      const s = await setup(over);
      expect((await s.add(B)).status, JSON.stringify(over)).toBe(503);
      expect(s.grants()).toEqual([]);
    }
    // A list holding a rule that isn't one email can't be counted either.
    const s = await setup();
    s.cf.foreign = [{ everyone: {} }];
    expect((await s.add(B)).status).toBe(503);
  });

  it("refuses an approval when a user's Gateway flag is missing: the seat can't be counted (Codex CR-2)", async () => {
    const s = await setup({}, 47); // 48 of 50 held as the flags say
    s.cf.users.push({ email: "device@elsewhere.example", access_seat: false }); // no gateway_seat at all
    const r = await s.add(A);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "seats_unknown" });
    expect(s.grants()).toEqual([]);
    const v = await s.people();
    expect(v.warnings).toContain("seats_unreadable");
    expect(v.seats).toMatchObject({ used: null, free: null });
    expect((await s.remove(B)).status).toBe(409); // nothing to remove; removals never read seats
  });

  it("refuses an approval when the listing of users can't be shown complete: paging details missing, wrong or short (Codex CR-2)", async () => {
    const cases: [string, (b: Record<string, unknown>, page: number) => unknown][] = [
      ["no result_info", (b) => ({ ...b, result_info: undefined })],
      ["result_info without numbers", (b) => ({ ...b, result_info: {} })],
      ["total_pages as text", (b) => ({ ...b, result_info: { ...(b.result_info as object), total_pages: "2" } })],
      ["one page claimed, more users counted", (b) => ({ ...b, result_info: { ...(b.result_info as object), total_pages: 1 } })],
      ["no total_count", (b) => { const { total_count: _, ...info } = b.result_info as Record<string, unknown>; return { ...b, result_info: info }; }],
      ["the second page missing its users", (b, page) => (page === 2 ? { ...b, result: [] } : b)],
      ["a total that changes between pages", (b, page) => (page === 2 ? { ...b, result_info: { ...(b.result_info as object), total_count: 101 } } : b)],
    ];
    for (const [name, answer] of cases) {
      const s = await setup({ ACCOUNT_SEATS: "500" }, 120); // 121 users: two pages of 100
      s.cf.usersAnswer = answer;
      const r = await s.add(A);
      expect(r.status, name).toBe(503);
      expect(await r.json(), name).toEqual({ error: "seats_unknown" });
      expect(s.grants(), name).toEqual([]);
    }
    // Round 2: pages that add up but aren't distinct users, or whose paging details disagree.
    type Page = Record<string, unknown> & { result: Record<string, unknown>[]; result_info: Record<string, unknown> };
    let first: Page | null = null;
    const keepFirst = (b: Record<string, unknown>, page: number) => {
      if (page === 1) first = b as Page;
      return b;
    };
    const round2: [string, (b: Record<string, unknown>, page: number) => unknown][] = [
      ["the second page repeating the first", (b, page) => (keepFirst(b, page), page === 2 ? { ...b, result: first!.result.slice(0, (b as Page).result.length) } : b)],
      ["a user on both pages", (b, page) => (keepFirst(b, page), page === 2 ? { ...b, result: [first!.result[0], ...(b as Page).result.slice(1)] } : b)],
      // One identity field repeated at a time (Codex CR-13): the id with another email, the email with another id, the
      // email in another casing and with spaces; and each within one page.
      ["an id repeated on the next page, with another email", (b, page) => (keepFirst(b, page), page === 2 ? { ...b, result: (b as Page).result.map((u, i) => (i === 0 ? { ...u, id: first!.result[1]!.id } : u)) } : b)],
      ["an email repeated on the next page, with another id", (b, page) => (keepFirst(b, page), page === 2 ? { ...b, result: (b as Page).result.map((u, i) => (i === 0 ? { ...u, email: first!.result[1]!.email } : u)) } : b)],
      ["an email repeated in another casing, with spaces", (b, page) => (keepFirst(b, page), page === 2 ? { ...b, result: (b as Page).result.map((u, i) => (i === 0 ? { ...u, email: ` ${String(first!.result[1]!.email).toUpperCase()} ` } : u)) } : b)],
      ["an id repeated within one page", (b, page) => (page === 1 ? { ...b, result: (b as Page).result.map((u, i, all) => (i === 2 ? { ...u, id: all[1]!.id } : u)) } : b)],
      ["an email repeated within one page", (b, page) => (page === 1 ? { ...b, result: (b as Page).result.map((u, i, all) => (i === 2 ? { ...u, email: all[1]!.email } : u)) } : b)],
      ["a user without an id", (b, page) => (page === 2 ? { ...b, result: (b as Page).result.map((u, i) => (i === 0 ? { ...u, id: undefined } : u)) } : b)],
      ["the second page numbered 1", (b, page) => (page === 2 ? { ...b, result_info: { ...(b as Page).result_info, page: 1 } } : b)],
      ["no page number", (b) => ({ ...b, result_info: { ...(b as Page).result_info, page: undefined } })],
      ["total_pages changing between pages", (b, page) => (page === 2 ? { ...b, result_info: { ...(b as Page).result_info, total_pages: 3 } } : b)],
      ["a count that isn't the page's length", (b, page) => (page === 2 ? { ...b, result_info: { ...(b as Page).result_info, count: 99 } } : b)],
      ["total_pages that disagrees with the total and the page size", (b) => ({ ...b, result_info: { ...(b as Page).result_info, total_pages: 3 } })],
    ];
    const seen: [string, number, unknown, number][] = [];
    for (const [name, answer] of round2) {
      const s = await setup({ ACCOUNT_SEATS: "500" }, 120);
      first = null;
      s.cf.usersAnswer = answer;
      const r = await s.add(A);
      seen.push([name, r.status, await r.json(), s.grants().length]);
    }
    expect(seen).toEqual(round2.map(([name]) => [name, 503, { error: "seats_unknown" }, 0]));
    // A single page needs its details too.
    const s = await setup();
    s.cf.usersAnswer = (b) => ({ ...b, result_info: undefined });
    const single = await s.add(A);
    expect(single.status).toBe(503);
    expect(await single.json()).toEqual({ error: "seats_unknown" });
    // And the complete answer passes.
    const ok = await setup({ ACCOUNT_SEATS: "500" }, 250); // three pages, every user once, with its own id
    const ids: unknown[] = [];
    ok.cf.usersAnswer = (b) => (ids.push(...(b.result as { id: unknown }[]).map((u) => u.id)), b);
    expect((await ok.add(A)).status).toBe(200);
    expect(ids).toHaveLength(251);
    expect(new Set(ids).size).toBe(251);
    expect((await ok.people()).seats).toMatchObject({ used: 251 });
  });

  it("the allocation lowered below current membership: a removal succeeds, approvals stay refused", async () => {
    const s = await setup({ UNDERGIT_SEATS: "4" });
    for (const e of [A, B, C]) expect((await s.add(e)).status).toBe(200);
    s.env.UNDERGIT_SEATS = "2";
    expect((await s.people()).warnings).toContain("allocation_over");
    expect((await s.remove(A)).status).toBe(200); // never blocked by the allocation (AR-28)
    expect((await s.add(A, 2)).status).toBe(409);
    expect((await s.remove(B)).status).toBe(200);
    expect((await s.add(A, 2)).status).toBe(409); // owner + C + A would be 3 > 2
    expect((await s.remove(C)).status).toBe(200);
    expect((await s.add(A, 2)).status).toBe(200);
  });

  it("two approvals at once for different people for the last place: one refused", async () => {
    const s = await setup({ UNDERGIT_SEATS: "2" });
    const [x, y] = await Promise.all([s.add(A), s.add(B)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect(await (x.status === 409 ? x : y).json()).toEqual({ error: "allocation_full" });
    expect(s.grants()).toHaveLength(1);
    expect(s.revision()).toBe(1);
  });

  it("a removed person still holding a seat after a successful rewrite is listed as such", async () => {
    const s = await setup();
    expect((await s.add(A)).status).toBe(200);
    s.cf.seat(A); // A signed in
    expect((await s.remove(A)).status).toBe(200);
    const v = await s.people();
    expect(v.signInList.inStep).toBe(true);
    expect(v.seats.removedHolding).toEqual([A]);
    expect(v.warnings).toContain("removed_holding_seats");
    expect(v.people.find((p) => p.email === A)).toMatchObject({ state: "removed", list: "off", seat: "holds" });
  });

  it("a person already holding a seat through another application needs none", async () => {
    const s = await setup({}, 48);
    s.cf.seat(A); // A signed in to another of the account's applications: the account is now full (50 of 50)
    expect((await s.add(B)).status).toBe(409);
    expect((await s.add(A)).status).toBe(200);
  });

  it("a seat held through Gateway / WARP counts, once, like one held through Access (audit P6-3)", async () => {
    const s = await setup({}, 46);
    s.cf.gatewaySeat("warp@elsewhere.example", A); // a WARP device for someone who never used Access, and one for A
    s.cf.users.push({ email: "both@elsewhere.example", access_seat: true, gateway_seat: true });
    const v = await s.people();
    expect(v.seats).toMatchObject({ limit: 50, used: 50, free: 0 }); // 47 + 2 Gateway-only + 1 with both, counted once
    expect((await s.add(B)).status).toBe(409); // the account is full: no approval passes
    expect((await s.add(A)).status).toBe(200); // A already holds a seat, through Gateway: needs no new one
    expect((await s.people()).seats).toMatchObject({ used: 50, free: 0, mayTake: 0 });
  });

  it("another application using up the account: the portal warns", async () => {
    const s = await setup({}, 47);
    expect((await s.add(A)).status).toBe(200); // approved, not signed in yet
    expect((await s.people()).warnings).not.toContain("account_seats_short");
    s.cf.seat("x@elsewhere.example", "y@elsewhere.example"); // the account is now full
    const v = await s.people();
    expect(v.seats).toMatchObject({ limit: 50, used: 50, free: 0, mayTake: 1 });
    expect(v.warnings).toContain("account_seats_short");
  });
});

describe("the Cloudflare client refuses redirects (Codex CR-7)", () => {
  it("asks fetch to fail on a redirect, for every read and every write, and treats one as Cloudflare unavailable", async () => {
    const s = await setup();
    const seen: string[] = [];
    let redirecting = false;
    const f = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      seen.push(`${init?.method ?? "GET"} ${init?.redirect ?? "(default)"}`);
      // What the platform does when redirect is "error" and the answer is a redirect: the fetch rejects.
      if (redirecting && init?.redirect === "error") throw new TypeError("fetch failed: redirect");
      if (redirecting) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
      return s.cf.fetch(input, init);
    }) as typeof fetch;
    const env = s.env;
    expect(await rewriteSignInList(env, f)).toEqual({ state: "in-step", writes: 1 });
    const { approve, peopleView } = await import("../src/server/membership.ts");
    expect(await approve(env, f, { email: A, version: 0 }, new Date(NOW))).toMatchObject({ ok: true });
    await peopleView(env, f, () => new Date(NOW));
    const { pagesNumbers, cfConfig, periods } = await import("../src/server/cloudflare.ts");
    await pagesNumbers(cfConfig(env)!, f, periods(new Date(NOW)).usage);
    expect(new Set(seen.map((x) => x.split(" ")[0]))).toEqual(new Set(["GET", "PUT", "POST"]));
    expect(seen.filter((x) => !x.endsWith(" error"))).toEqual([]);
    // A redirect: the approval can't read the seats, the rewrite fails, and nothing reaches another host.
    redirecting = true;
    expect(await approve(env, f, { email: B, version: 0 }, new Date(NOW))).toEqual({ ok: false, error: "seats_unknown" });
    expect(await rewriteSignInList(env, f)).toEqual({ state: "failed", writes: 0 });
    expect(s.cf.refused).toEqual([]);
  });
});

describe("configuration the sign-in list depends on (audit P6-11)", () => {
  it("the hourly Worker rewrites only when D1 confirms its OWNER_EMAIL is the owner the site knows", async () => {
    const s = await setup();
    activeGrant(s, A);
    const before = s.cf.writes.length;
    // Before the owner has used the portal, D1 holds no owner: the Worker writes nothing.
    expect(await hourly(s.env, new Date(NOW), s.cf.fetch)).toEqual({ signInList: "owner-unconfirmed", writes: 0, retention: "not-this-hour" });
    expect(s.cf.writes.length).toBe(before);
    await s.people(); // the owner signs in to the portal: the site records the owner's hash, never the email itself
    const stored = s.db.rows<{ key: string; value: string }>("SELECT key, value FROM settings");
    expect(stored).toEqual([{ key: "owner_hash", value: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(JSON.stringify(stored)).not.toContain("example.com");
    // A Worker whose secret names someone else refuses, every hour, and leaves the list as it is.
    expect(await hourly({ ...s.env, OWNER_EMAIL: "someone-else@example.com" }, new Date(NOW), s.cf.fetch)).toEqual({ signInList: "owner-mismatch", writes: 0, retention: "not-this-hour" });
    expect(s.cf.writes.length).toBe(before);
    // The same owner, written in another case or with spaces, is the owner.
    expect(await hourly({ ...s.env, OWNER_EMAIL: ` ${OWNER.toUpperCase()}` }, new Date(NOW), s.cf.fetch)).toEqual({ signInList: "in-step", writes: 1, retention: "not-this-hour" });
    expect(s.cf.list).toEqual([A, OWNER]);
    // Retention still runs while the rewrite is refused.
    s.db.db.prepare("INSERT INTO counters (day, key, n) VALUES ('2026-01-01', 'k', 1)").run();
    expect(await hourly({ ...s.env, OWNER_EMAIL: "someone-else@example.com" }, new Date(Date.UTC(2026, 11, 17, 3)), s.cf.fetch)).toMatchObject({ signInList: "owner-mismatch", retention: "ran" });
    expect(s.db.rows("SELECT * FROM counters")).toEqual([]);
  });

  it("the portal reads the application's policies, warns about any but \"UnderGit members\", and refuses approvals while one is there", async () => {
    const s = await setup();
    s.cf.otherPolicies = [{ id: "cccccccc-1111-2222-3333-444444444444", name: "Everyone with a code" }];
    let v = await s.people();
    expect(v.warnings).toContain("other_policies");
    expect(v.accessApp).toEqual({ readAt: new Date(NOW).toISOString(), otherPolicies: ["Everyone with a code"] });
    let r = await s.add(A);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "other_policies" });
    activeGrant(s, B);
    expect((await s.remove(B)).status).toBe(200); // removal is never blocked
    s.cf.failing.add("policies");
    v = await s.people();
    expect(v.warnings).toContain("policies_unreadable");
    expect(v.accessApp).toEqual({ readAt: null, otherPolicies: null });
    expect((await s.add(A)).status).toBe(503);
    s.cf.failing.delete("policies");
    s.cf.otherPolicies = [];
    v = await s.people();
    expect(v.warnings.filter((w) => w === "other_policies" || w === "policies_unreadable")).toEqual([]);
    expect(v.accessApp.otherPolicies).toEqual([]);
    r = await s.add(A);
    expect(r.status).toBe(200);
    expect(s.cf.refused).toEqual([]); // read only: no other policy or application is written
  });
});

describe("the sign-in list rewrite", () => {
  it("is always the owner plus D1's active grants, addresses only the configured policy, with the token", async () => {
    const s = await setup();
    activeGrant(s, B);
    activeGrant(s, A);
    s.db.db.prepare("INSERT INTO grants (email, state, version, updated) VALUES (?, 'removed', 2, ?)").run(C, new Date(NOW).toISOString());
    expect(await rewriteSignInList(s.env, s.cf.fetch)).toEqual({ state: "in-step", writes: 1 });
    expect(s.cf.list).toEqual([A, B, OWNER]);
    expect(s.cf.refused).toEqual([]);
    expect([...s.cf.tokens]).toEqual([`Bearer ${TOKEN}`]);
    expect(await rewriteSignInList({ ...s.env, CF_API_TOKEN: undefined }, s.cf.fetch)).toEqual({ state: "not-configured", writes: 0 });
    expect(await rewriteSignInList({ ...s.env, OWNER_EMAIL: undefined }, s.cf.fetch)).toEqual({ state: "not-configured", writes: 0 });
  });

  it("a failed rewrite leaves the approved person off the list (they can't sign in yet) and D1 still decides", async () => {
    const s = await setup();
    s.cf.failing.add("policy-write");
    const r = await s.add(A);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ signInList: { state: "failed" } });
    expect(s.cf.list).toEqual([OWNER]);
    const v = await s.people();
    expect(v.people.find((p) => p.email === A)).toMatchObject({ state: "active", list: "off" });
    expect(v.warnings).toContain("list_missing_members");
  });

  it("an older full write landing after the newer one, before its read-back: the read-back rewrites", async () => {
    const s = await setup();
    s.cf.afterWrite = (n) => {
      if (n === 1) s.cf.list = [OWNER]; // an older write (from before the approval) lands just after
    };
    const r = await s.add(A);
    expect(await r.json()).toMatchObject({ signInList: { state: "in-step", writes: 2 } });
    expect(s.cf.list).toEqual([A, OWNER]);
  });

  it("stops after three more rewrites when older writes keep landing, and leaves the repair to the hourly run", async () => {
    const s = await setup();
    s.cf.afterWrite = () => {
      s.cf.list = [OWNER];
    };
    const r = await s.add(A);
    expect(await r.json()).toMatchObject({ signInList: { state: "out-of-step", writes: 4 } });
    s.cf.afterWrite = null;
    await s.people(); // the owner's portal: D1 knows the owner, so the hourly Worker may write (audit P6-11)
    expect(await hourly(s.env, new Date(NOW), s.cf.fetch)).toEqual({ signInList: "in-step", writes: 1, retention: "not-this-hour" });
    expect(s.cf.list).toEqual([A, OWNER]);
  });

  it("an older write landing after the newer one finished: the portal shows out of step from its own read, the hourly rewrite repairs it", async () => {
    const s = await setup();
    expect((await s.add(A)).status).toBe(200);
    expect((await s.people()).signInList.inStep).toBe(true);
    s.cf.list = [OWNER]; // the late older write
    let v = await s.people();
    expect(v.signInList).toMatchObject({ inStep: false, missing: [A], readAt: new Date(NOW).toISOString() });
    expect(v.people.find((p) => p.email === A)?.list).toBe("off");
    // The portal's "rewrite now" button, or the hourly run.
    expect(await (await s.post("/sign-in-list/rewrite", {})).json()).toEqual({ signInList: { state: "in-step", writes: 1 } });
    s.cf.list = [OWNER];
    expect((await hourly(s.env, new Date(NOW), s.cf.fetch)).signInList).toBe("in-step");
    v = await s.people();
    expect(v.signInList.inStep).toBe(true);
  });

  it("the hourly rewrite runs with nothing changed, and retention still runs when Cloudflare fails", async () => {
    const s = await setup();
    await s.people(); // the owner has opened the portal, so D1 knows who the owner is (audit P6-11)
    const before = s.cf.writes.length;
    expect(await hourly(s.env, new Date(NOW), s.cf.fetch)).toEqual({ signInList: "in-step", writes: 1, retention: "not-this-hour" });
    expect(s.cf.writes.length).toBe(before + 1);
    expect(s.cf.writes.at(-1)).toEqual([OWNER]);
    s.cf.failing.add("policy-write");
    s.db.db.prepare("INSERT INTO counters (day, key, n) VALUES ('2026-01-01', 'k', 1)").run();
    expect(await hourly(s.env, new Date(Date.UTC(2026, 11, 17, 3)), s.cf.fetch)).toEqual({ signInList: "failed", writes: 0, retention: "ran" });
    expect(s.db.rows("SELECT * FROM counters")).toEqual([]);
  });
});

describe("usage and the Cloudflare numbers", () => {
  it("counts usage by day and by person over the last 30 days", async () => {
    const s = await setup();
    const ins = (email: string, at: number, kind: string, files: number, ms: number) =>
      s.db.db.prepare("INSERT INTO usage (email, at, kind, files, bytes, ms, error_kind) VALUES (?, ?, ?, ?, 10, ?, ?)").run(email, new Date(at).toISOString(), kind, files, ms, kind === "failed" ? "rate-limit" : null);
    ins(A, NOW - 3600_000, "scan", 10, 100);
    ins(A, NOW - 7200_000, "failed", 0, 5);
    ins(B, NOW - 86_400_000, "compare", 20, 200);
    ins(B, NOW - 31 * 86_400_000, "scan", 99, 999); // too old
    const u = await body(await s.call("/api/admin/usage"));
    expect(u.byDay).toEqual([
      { day: "2026-12-17", scans: 1, compares: 0, failed: 1, files: 10, bytes: 20, ms: 105 },
      { day: "2026-12-16", scans: 0, compares: 1, failed: 0, files: 20, bytes: 10, ms: 200 },
    ]);
    expect(u.byPerson).toEqual([
      { email: A, scans: 1, compares: 0, failed: 1, files: 10, bytes: 20, ms: 105, last: new Date(NOW - 3600_000).toISOString() },
      { email: B, scans: 0, compares: 1, failed: 0, files: 20, bytes: 10, ms: 200, last: new Date(NOW - 86_400_000).toISOString() },
    ]);
  });

  it("shows each number with its period, or as unavailable (never zero), and reads only this account and application", async () => {
    const s = await setup();
    s.cf.graphqlRows.pages = [{ sum: { requests: 120, errors: 1, subrequests: 3, wallTime: 5000 }, quantiles: { cpuTimeP50: 900, cpuTimeP99: 4000 }, dimensions: { date: "2026-12-16" } }];
    s.cf.graphqlRows.signIns = [
      { count: 3, dimensions: { date: "2026-12-16", isSuccessfulLogin: 1 } },
      { count: 2, dimensions: { date: "2026-12-16", isSuccessfulLogin: 0 } },
    ];
    s.cf.failing.add("log"); // as from this session's token on 2026-12-17
    const n = await body(await s.call("/api/admin/cloudflare"));
    expect(n.pages).toEqual({ state: "ok", period: { from: "2026-11-17T12:00:00Z", to: "2026-12-17T12:00:00Z" }, rows: [{ date: "2026-12-16", requests: 120, errors: 1, subrequests: 3, wallTimeUs: 5000, cpuP50Us: 900, cpuP99Us: 4000 }] });
    expect(n.worker).toMatchObject({ state: "ok", rows: [] });
    expect(n.signIns).toMatchObject({ state: "ok", period: { from: "2026-12-10T12:01:00Z" }, rows: [{ date: "2026-12-16", allowed: 3, refused: 2 }] });
    expect(n.log).toMatchObject({ state: "unavailable", reason: "status 403", period: { from: "2026-12-16T12:00:00Z" } });
    expect(s.cf.refused).toEqual([]);
    s.cf.failing.delete("log");
    s.cf.log = [
      { user_email: "A@example.com", app_uid: APP, allowed: true, created_at: "2026-12-17T11:00:00Z", ip_address: "203.0.113.1" },
      { user_email: "x@elsewhere.example", app_uid: "another-app", allowed: true, created_at: "2026-12-17T10:00:00Z" },
    ];
    s.cf.graphqlErrors = true;
    const m = await body(await s.call("/api/admin/cloudflare"));
    expect(m.log).toMatchObject({ state: "ok", rows: [{ email: A, allowed: true, at: "2026-12-17T11:00:00Z" }] });
    expect(JSON.stringify(m.log)).not.toContain("203.0.113.1");
    for (const k of ["pages", "worker", "signIns"]) expect(m[k], k).toMatchObject({ state: "unavailable" });
    const none = await setup({ CF_API_TOKEN: undefined });
    const z = await body(await none.call("/api/admin/cloudflare"));
    for (const k of ["pages", "worker", "signIns", "log"]) expect(z[k], k).toMatchObject({ state: "unavailable", reason: "not configured" });
    const noScript = await setup({ PAGES_SCRIPT_NAME: undefined });
    expect((await body(await noScript.call("/api/admin/cloudflare"))).pages).toMatchObject({ state: "unavailable" });
  });

  it("answers 503 when D1 can't be read, and the portal's view never needs Cloudflare to answer", async () => {
    const s = await setup();
    s.cf.failing.add("policy-read").add("users");
    const v = await s.people();
    expect(v.signInList.readAt).toBeNull();
    expect(v.seats).toMatchObject({ readAt: null, used: null, free: null, mayTake: null });
    s.db.failing = true;
    const r = await s.call("/api/admin/people");
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "unavailable" });
  });
});
