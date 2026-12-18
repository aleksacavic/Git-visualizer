// The owner portal's page, /admin/ (docs/architecture.md §9, docs/06-public-site-plan.md §6; §12 step F): built by
// src/web/build/admin.ts into a temporary dist/, with no inline script or style; then in Chromium at the production
// origin with its _headers rules applied, its `/api/admin/*` answered by the real middleware (fake D1, fake Access
// token, mocked Cloudflare API). Stored values that look like markup are shown as text, nothing runs, no CSP violation,
// nothing leaves the site; approving and removing from the page go through the owner's write checks. Offline. The
// browser part fails without Chromium unless UNDERGIT_SKIP_BROWSER=1 (helpers/chromium.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADMIN_CSP, adminHeaders, buildAdmin } from "../src/web/build/admin.ts";
import type { Env } from "../src/server/env.ts";
import { parseHeaders } from "../src/server/headers.ts";
import { makeMiddleware } from "../src/server/middleware.ts";
import { FakeCloudflare, ACCOUNT, APP, POLICY } from "./helpers/fake-cloudflare.ts";
import { FakeD1 } from "./helpers/fake-d1.ts";
import { AUD, FakeJwks, TEAM, claimsFor, makeKey, sign } from "./helpers/fake-access.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, window: any;

const OWNER = "owner@example.com";
const HOSTILE = `<img src=x onerror="window.__ran=1">"'&`;
const dist = tempDir("undergit-admin-");

beforeAll(async () => {
  await buildAdmin(dist);
  writeFileSync(join(dist, "_headers"), adminHeaders());
}, 120_000);
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe("the portal's files", () => {
  it("writes the page, its script, stylesheet, theme and fonts, with no inline script or style", () => {
    for (const p of ["admin/index.html", "admin/admin.js", "admin/admin.css", "admin/theme.js", "admin/fonts/Figtree-Regular.woff2"]) expect(existsSync(join(dist, p)), p).toBe(true);
    const html = readFileSync(join(dist, "admin/index.html"), "utf8");
    expect(html).not.toMatch(/<script>|<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=/i);
    const js = readFileSync(join(dist, "admin/admin.js"), "utf8");
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("gives every portal address its CSP, no-store and noindex", () => {
    const rules = parseHeaders(adminHeaders());
    for (const p of ["/admin/", "/admin/admin.js", "/admin/fonts/Figtree-Regular.woff2"]) {
      const h = Object.fromEntries(rules.filter((r) => r.pattern.test(p)).flatMap((r) => r.headers.map(([k, v]) => [k.toLowerCase(), v])));
      expect(h["content-security-policy"], p).toBe(ADMIN_CSP);
      expect(h["cache-control"], p).toBe("private, no-store");
      expect(h["x-robots-tag"], p).toBe("noindex");
    }
    expect(ADMIN_CSP).toContain("connect-src 'self'");
    expect(ADMIN_CSP).toContain("frame-ancestors 'none'");
  });
});

describe.skipIf(skipBrowser("the owner portal"))("the portal in Chromium", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  it("shows stored values as text, approves and removes through the real middleware, and reaches nothing outside the site", async () => {
    const key = await makeKey("key-1");
    const db = new FakeD1();
    const cf = new FakeCloudflare([OWNER]);
    cf.seat(OWNER);
    cf.log = [{ user_email: "a@example.com", app_uid: APP, allowed: false, created_at: "2026-12-17T11:00:00Z" }];
    const env: Env = { DB: db, OWNER_EMAIL: OWNER, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, ALLOWED_HOSTS: "undergit.pages.dev", UNDERGIT_SEATS: "10", ACCOUNT_SEATS: "50", CF_API_TOKEN: "t", CF_ACCOUNT_ID: ACCOUNT, ACCESS_APP_ID: APP, ACCESS_POLICY_ID: POLICY };
    const handle = makeMiddleware({ rules: parseHeaders(adminHeaders()), fetcher: new FakeJwks([key]).fetch, cloudflare: cf.fetch });
    db.db.prepare("INSERT INTO requests (email, note, status, created, ip_hash) VALUES ('a@example.com', ?, 'pending', '2026-12-17T10:00:00.000Z', 'h')").run(HOSTILE);
    db.db.prepare("INSERT INTO usage (email, at, kind, files, bytes, ms) VALUES ('a@example.com', ?, 'scan', 12, 100, 3000)").run(new Date().toISOString());
    const site = new StaticSite(dist);
    site.dynamic = async (url, req) => {
      if (!url.pathname.startsWith("/api/")) return undefined;
      const headers = new Headers(await req.allHeaders());
      headers.set("cf-access-jwt-assertion", await sign(key, claimsFor(OWNER, Math.floor(Date.now() / 1000))));
      const res = await handle(new Request(url.href, { method: req.method(), headers, body: req.postData() ?? null }), env, async () => new Response(null, { status: 404 }));
      const h: Record<string, string> = {};
      res.headers.forEach((v, k) => (h[k] = v));
      return { status: res.status, headers: h, body: await res.text() };
    };
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await site.attach(context);
    const page = await context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    await page.goto(`${SITE}/admin/`);
    await page.waitForSelector("#requests-body table");
    expect(await page.textContent("#requests-body td:nth-child(2)")).toBe(HOSTILE);
    expect(await page.evaluate(() => [document.querySelectorAll("main img").length, window.__ran ?? 0])).toEqual([0, 0]);
    await page.waitForSelector("#cloudflare-body table");
    expect(await page.textContent("#cloudflare-body")).toContain("Unavailable");
    expect(await page.textContent("#usage-body")).toContain("a@example.com");
    // Approve the request from the page.
    await page.click("#requests-body button:has-text('Approve')");
    await page.waitForFunction(() => /Approved a@example\.com/.test(document.querySelector("#message").textContent));
    expect(db.rows("SELECT email, state FROM grants")).toEqual([{ email: "a@example.com", state: "active" }]);
    expect(cf.list).toEqual(["a@example.com", OWNER]);
    // Remove from the people table.
    await page.waitForSelector("#people-body button:has-text('Remove')");
    await page.click("#people-body button:has-text('Remove')");
    await page.waitForFunction(() => /Removed a@example\.com/.test(document.querySelector("#message").textContent));
    expect(db.rows("SELECT email, state FROM grants")).toEqual([{ email: "a@example.com", state: "removed" }]);
    expect(cf.list).toEqual([OWNER]);
    // The owner can't be removed from the page; the form refuses the owner too.
    await page.fill("#add-email", " Owner@Example.com ");
    await page.click("#add");
    await page.waitForFunction(() => /owner can't be changed/.test(document.querySelector("#message").textContent));
    expect(console.filter((c) => !c.startsWith("error: Failed to load resource"))).toEqual([]);
    expect(console.join("\n")).not.toMatch(/Content Security Policy/);
    expect(site.refused).toEqual([]);
    expect(cf.refused).toEqual([]);
    await context.close();
  }, 60_000);
});
