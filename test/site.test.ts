// The public site (docs/architecture.md §3, §7 "The landing page's sample", §9; §12 step E): `npm run build`'s pages
// in a temporary dist/ — landing, privacy, terms, sample, 404 — with no inline script or style, every route through
// the middleware (_routes.json), the privacy notice's periods the ones the server keeps; then in Chromium at the
// production origin with dist/_headers applied: the landing page and the sample (the sandboxed viewer, fed fixture
// 02's snapshot) load with no console message, no CSP violation and no request outside the site. Skipped in part
// where Playwright and its Chromium can't be found.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/web/build/build.ts";
import { ROUTES } from "../src/web/build/site.ts";
import { RETENTION } from "../src/server/store.ts";
import { LIMITS } from "../src/server/api.ts";
import * as serverPages from "../src/server/pages.ts";
import { headersFor, parseHeaders } from "../src/server/headers.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, getComputedStyle: any;

const dist = tempDir("undergit-site-");
const read = (p: string) => readFileSync(join(dist, p), "utf8");
const PAGES = ["index.html", "privacy/index.html", "terms/index.html", "sample/index.html", "404.html"];

beforeAll(async () => {
  await buildSite(dist);
}, 180_000);
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe("the public site's files", () => {
  it("writes every page, the stylesheet, the fonts and a _routes.json that excludes nothing", () => {
    for (const p of [...PAGES, "site/site.css", "site/theme.js", "sample/sample.js", "site/fonts/Figtree-Regular.woff2"]) expect(existsSync(join(dist, p)), p).toBe(true);
    expect(JSON.parse(read("_routes.json"))).toEqual(ROUTES);
    expect(ROUTES).toEqual({ version: 1, include: ["/*"], exclude: [] });
  });

  it("links every page to its source code and licence (AGPL-3.0, section 13)", () => {
    for (const p of PAGES) {
      expect(read(p), p).toContain('<a href="https://github.com/aleksacavic/Git-visualizer">Source code</a> (AGPL-3.0)');
    }
    expect(readFileSync(new URL("../LICENSE", import.meta.url), "utf8")).toMatch(/^GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007/);
  });

  it("holds no inline script or style, so the site's CSP needs no exception", () => {
    for (const p of PAGES) {
      const html = read(p);
      expect(html, p).not.toMatch(/<script>|<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=/i);
    }
  });

  it("has the request form, with the honeypot hidden, and the links to sign in, the sample, privacy and terms", () => {
    const html = read("index.html");
    expect(html).toContain('<form class="card site-form" method="post" action="/request-access">');
    for (const field of ['name="email"', 'name="note"', 'name="website" tabindex="-1"']) expect(html).toContain(field);
    expect(html).toContain('maxlength="500"');
    expect(LIMITS.requestNote).toBe(500);
    for (const href of ['href="/app/"', 'href="/sample/"', 'href="/privacy/"', 'href="/terms/"']) expect(html).toContain(href);
  });

  it("says in the privacy notice the periods the server keeps", () => {
    const html = read("privacy/index.html");
    expect(RETENTION).toEqual({ requests: 90, usage: 365, counters: 2, removedGrants: 90 });
    expect(html).toContain("Kept 90 days.");
    expect(html).toContain("Kept 12 months.");
    expect(html).toContain("kept 2 days.");
    expect(html).toContain("deleted 90 days after removal");
    expect(html).toContain("never holds a repository's name, a link, a file path, code or a token");
  });
});

describe("the third-party notices and the source link (audit P6-7, P6-12)", () => {
  const root = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const LINKS = '<a href="https://github.com/aleksacavic/Git-visualizer">Source code</a> (AGPL-3.0) · <a href="/third-party-notices.txt">Third-party notices</a>';
  const OFL = ["OFL-BricolageGrotesque.txt", "OFL-Figtree.txt", "OFL-JetBrainsMono.txt"];

  it("serves the notices of everything the bundles carry, in full, at a fixed address", () => {
    const notices = read("third-party-notices.txt");
    expect(notices).toBe(root("THIRD-PARTY-NOTICES.txt"));
    const tsVersion = /\bversion = "(\d+\.\d+\.\d+)"/.exec(root("node_modules/@ts-morph/common/dist/typescript.js"))![1];
    const pkg = (name: string) => JSON.parse(root(`node_modules/${name}/package.json`)).version as string;
    for (const named of [`TypeScript ${tsVersion}`, `@ts-morph/common ${pkg("@ts-morph/common")}`, `zod ${pkg("zod")}`]) expect(notices).toContain(named);
    expect(notices).toContain("Apache License");
    expect(notices).toContain("Version 2.0");
    expect(notices).toContain("TypeScript ThirdPartyNotices"); // TypeScript's own NOTICE
    for (const f of ["node_modules/zod/LICENSE", "node_modules/@ts-morph/common/LICENSE", ...OFL.map((o) => `design-system/fonts/${o}`)]) expect(notices, f).toContain(root(f).trimEnd());
    const rules = parseHeaders(read("_headers"));
    expect(headersFor(rules, "/third-party-notices.txt")).toMatchObject({ "x-content-type-options": "nosniff", "cache-control": "no-cache" });
  });

  it("ships the fonts' licence beside the fonts, and keeps the bundled code's licence comments", () => {
    for (const dir of ["app/fonts", "admin/fonts", "site/fonts"]) for (const o of OFL) expect(read(`${dir}/${o}`), `${dir}/${o}`).toBe(root(`design-system/fonts/${o}`));
    expect(read("app/worker.js")).toContain("Licensed under the Apache License, Version 2.0");
  });

  it("links the source and the notices from every page: the site's, the server's own, the app's and the portal's", () => {
    for (const p of PAGES) expect(read(p), p).toContain(LINKS);
    for (const [name, html] of Object.entries(serverPages)) if (typeof html === "string" && html.startsWith("<!DOCTYPE")) expect(html, name).toContain(LINKS);
    for (const p of ["app/index.html", "admin/index.html"]) expect(read(p), p).toContain(LINKS);
    expect(read("admin/index.html").match(/<footer\b/g)).toHaveLength(1);
  });

  it("says in the privacy notice that approved emails go into Cloudflare Access's sign-in list, and that requests keep a status", () => {
    const html = read("privacy/index.html");
    expect(html).toContain("Cloudflare Access's sign-in list for UnderGit");
    expect(html).toMatch(/its status \(waiting, approved or declined\)/);
  });
});

describe("what the privacy notice says about removal (Codex CR-8)", () => {
  it("says access ends on the next checked request, and that the sign-in list is updated separately and retried", () => {
    const html = read("privacy/index.html").replace(/\s+/g, " ");
    expect(html).not.toContain("taken off it when they are removed");
    expect(html).toContain("A removed person loses access to UnderGit on their next request, which is checked against the list above.");
    expect(html).toContain("Their email is taken off the sign-in list separately: if Cloudflare can't be reached at that moment, the update is tried again every hour until it succeeds, and until then they may still be sent a sign-in code but are refused once signed in.");
  });
});

describe.skipIf(skipBrowser("the public site"))("the public site in Chromium, under its production headers", () => {
  let browser: Browser;
  let site: StaticSite;
  beforeAll(async () => {
    site = new StaticSite(dist);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  async function open(path: string) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await site.attach(context);
    const page = await context.newPage();
    const console: string[] = [];
    const watch = (p: any) => {
      p.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
      p.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    };
    watch(page);
    const from = site.refused.length;
    await page.goto(`${SITE}${path}`);
    return { context, page, console, refused: () => site.refused.slice(from) };
  }

  it("shows the landing page, styled, with nothing from outside the site", async () => {
    const { context, page, console, refused } = await open("/");
    expect(await page.textContent("h1")).toBe("See what is inside your app's code");
    expect(await page.isVisible('input[name="email"]')).toBe(true);
    expect(await page.isVisible('input[name="website"]')).toBe(false);
    expect(await page.evaluate(() => document.fonts.check("16px Figtree") && getComputedStyle(document.querySelector(".top-bar")).position)).toBe("sticky");
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("shows the sample report in the sandboxed viewer, without repeating the page's logo and theme switch", async () => {
    const { context, page, console, refused } = await open("/sample/");
    const handle = await page.waitForSelector("iframe.viewer-frame", { state: "attached" });
    const frame = await handle.contentFrame();
    await frame.waitForSelector(".panel", { state: "attached" });
    expect(await frame.textContent(".top-title")).toBe("02-vite-supabase");
    await frame.waitForSelector(".viewer-bar .monogram", { state: "hidden" });
    expect(await frame.isVisible("#tab-map")).toBe(true);
    await frame.click("#tab-supabase");
    expect(await frame.getAttribute("#tab-supabase", "aria-selected")).toBe("true");
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    expect(site.served.filter((s) => s.url.startsWith(`${SITE}/sample/`) || s.url.startsWith(`${SITE}/viewer/`)).every((s) => s.status === 200)).toBe(true);
    await context.close();
  });

  it("shows privacy and terms", async () => {
    for (const [path, title] of [["/privacy/", "Privacy"], ["/terms/", "Terms"]] as const) {
      const { context, page, console } = await open(path);
      expect(await page.textContent("h1")).toBe(title);
      expect(console).toEqual([]);
      await context.close();
    }
  });
});
