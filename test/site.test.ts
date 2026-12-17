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
import { SITE_CSP, headersFor, parseHeaders } from "../src/server/headers.ts";
import { SOURCE_URL } from "../src/server/links.ts";
import { FRAMEWORKS } from "../src/core/analyse/packages.ts";
import { languageOf } from "../src/core/analyse/classify.ts";
import { RULE_TEXT } from "../src/report/labels.ts";
import { buildAssets, favicon } from "../src/node/assets.ts";
import { createHash } from "node:crypto";
import { TIERS } from "../src/report/draw-map-model.ts";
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

  it("loads the website's tokens and shared controls in the app, the site and the portal only, never in the report or the viewer", () => {
    const web = readFileSync(new URL("../design-system/web.css", import.meta.url), "utf8");
    const controls = readFileSync(new URL("../src/web/controls.css", import.meta.url), "utf8");
    const report = readFileSync(new URL("../src/report/report.css", import.meta.url), "utf8");
    for (const css of ["app/app.css", "site/site.css", "admin/admin.css"]) {
      const text = read(css);
      expect(text, css).toContain(web);
      expect(text, css).toContain(controls);
      // After the report's stylesheet, before the page's own.
      expect(text.indexOf(report), css).toBeGreaterThan(-1);
      expect(text.indexOf(web), css).toBeGreaterThan(text.indexOf(report));
      expect(text.indexOf(controls), css).toBeGreaterThan(text.indexOf(web));
    }
    expect(read("app/app.css").indexOf(".app-who")).toBeGreaterThan(read("app/app.css").indexOf(controls));
    // The command line's report and the viewer inline the three layers only.
    for (const [name, text] of [["the report", buildAssets().style], ["the viewer", read("viewer/index.html")]] as const)
      expect(text, name).not.toMatch(/--web-|--field-|--quiet-action-|\.line-input|\.quiet-action/);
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

/** The text inside the element with this id (its first match), tags removed and spaces collapsed. */
function section(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  expect(start, `#${id}`).toBeGreaterThan(-1);
  const tag = /<(\w+)[^>]*$/.exec(html.slice(0, start))![1]!;
  let depth = 0;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  re.lastIndex = html.lastIndexOf("<", start);
  for (let m; (m = re.exec(html)); ) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index);
  }
  throw new Error(`#${id} is not closed`);
}
const words = (fragment: string) =>
  fragment.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the landing page as the owner asked for it (2026-12-17)", () => {
  it("puts Sign in and Request access in the top bar of every page, as PreCon has them", () => {
    for (const p of PAGES) {
      const bar = /<header class="top-bar[^"]*">[\s\S]*?<\/header>/.exec(read(p))?.[0] ?? "";
      expect(bar, p).toMatch(/<details class="site-menu"/);
      expect(bar, p).toMatch(/<a class="site-menu-item" href="\/app\/">[\s\S]*?Sign in/);
      expect(bar, p).toMatch(/<a class="site-menu-item" href="\/#request" data-rq>[\s\S]*?Request access/);
    }
  });

  it("has no dead link: every address on every page is a built file, a fragment on its page, or the source code", () => {
    const pages = [...PAGES, "app/index.html", "admin/index.html"];
    const exists = (path: string) => {
      const file = join(dist, decodeURIComponent(path));
      return path.endsWith("/") ? existsSync(join(file, "index.html")) : existsSync(file);
    };
    const pageOf = (path: string) => (path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1));
    const checked: string[] = [];
    for (const p of PAGES) {
      const html = read(p);
      for (const m of html.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) {
        const url = m[1]!;
        checked.push(url);
        if (/^https?:/.test(url)) {
          expect(url, `${p}: ${url}`).toBe(SOURCE_URL);
          continue;
        }
        const [path, fragment] = url.split("#") as [string, string | undefined];
        if (path === "/request-access") continue; // the form's POST, answered by the middleware (test/server.test.ts)
        if (path) expect(exists(path), `${p}: ${url} is not a built file`).toBe(true);
        if (fragment !== undefined) {
          const target = path ? pageOf(path) : p;
          expect(pages, `${p}: ${url}`).toContain(target);
          expect(read(target), `${p}: ${url}: no element with that id`).toContain(`id="${fragment}"`);
        }
      }
    }
    expect(checked).toContain("/#request");
    expect(checked).toContain("/#coverage");
  });

  it("names, under \"Covered today\", only what the scanner's own code reads", () => {
    const today = words(section(read("index.html"), "covered"));
    // The frameworks, the findings and the map's tiers come from the code that owns them.
    for (const name of FRAMEWORKS.values()) expect(today).toContain(name);
    for (const rule of Object.values(RULE_TEXT)) expect(today).toContain(rule.name);
    const tiers = words(section(read("index.html"), "tour"));
    for (const t of TIERS) expect(tiers).toContain(t.name);
    // Every file extension it names is one the analyser reads as TypeScript, JavaScript, a declaration or SQL.
    const exts = [...today.matchAll(/(?<![\w/])\.(d\.ts|[a-z]{2,4})\b(?!\.)/g)].map((m) => m[1]!).filter((e) => !["from", "rpc", "env"].includes(e));
    expect(exts.length).toBeGreaterThan(8);
    for (const e of exts) expect(["ts", "tsx", "js", "jsx", "dts", "sql"], `.${e}`).toContain(languageOf(`x.${e}`));
    for (const thing of ["TypeScript", "JavaScript", "SQL migrations", "row-level security", "policies", "buckets", "RPC", "edge functions", "publishable", "service_role", "import graph", "path aliases"])
      expect(today.toLowerCase(), thing).toContain(thing.toLowerCase());
    // Python, Go, Vue… files: fetched and read within the scan's limits for the inventory (kind, lines, binary or
    // not), never analysed as code. The page must not promise they aren't read (Codex BR-7).
    expect(today).toContain("are fetched too, within the scan's limits, and counted by kind and by lines; their code isn't analysed.");
    expect(today).not.toMatch(/but not read|aren't read|are not read/);
  });

  it("lists what is coming, each marked as planned, with no dates", () => {
    const html = read("index.html");
    const coming = section(html, "coming");
    const items = [...coming.matchAll(/<li\b[\s\S]*?<\/li>/g)].map((m) => words(m[0]));
    expect(items.length).toBeGreaterThan(5);
    for (const i of items) expect(i, i).toContain("Planned");
    expect(words(coming)).toMatch(/Python, Go and other languages/);
    expect(words(coming)).not.toMatch(/\b20\d\d\b|\bQ[1-4]\b|\b(January|February|March|April|May|June|July|August|September|October|November|December|soon|next month|this year)\b/i);
  });

  it("keeps the privacy claims the architecture makes true: analysed in the browser, the token not kept by default", () => {
    const text = words(read("index.html"));
    expect(text).toContain("Your code comes straight from GitHub to your browser and is analysed there.");
    expect(text).toContain("It is sent only to GitHub");
    expect(text).toMatch(/kept in the page's memory and is gone when you close the tab/);
    expect(text).not.toMatch(/never stored anywhere|end-to-end encrypted|we never see/i);
  });

  it("loads the site's own script on every page, from the site, as a module", () => {
    for (const p of PAGES) expect(read(p), p).toContain('<script type="module" src="/site/site.js"></script>');
    expect(existsSync(join(dist, "site/site.js"))).toBe(true);
    expect(read("site/site.js")).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|insertAdjacentHTML|document\.write/);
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

// D-26: the owner chose Hollow ("Use Hollow", 2026-12-17). Its icons, from the site's own origin, on every page; the
// social card on the landing page only.
describe("the icons and the social card (D-26)", () => {
  const head = (p: string) => read(p).split("</head>")[0]!;
  const png = (p: string) => { const b = readFileSync(join(dist, p)); return { png: b.subarray(1, 4).toString() === "PNG", w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

  it("serves the SVG favicon, the 32 px PNG, the touch icon and the social card from the site's root", () => {
    expect(read("favicon.svg")).toBe(favicon());
    expect(png("favicon-32.png")).toEqual({ png: true, w: 32, h: 32 });
    expect(png("apple-touch-icon.png")).toEqual({ png: true, w: 180, h: 180 });
    expect(png("social-card.png")).toEqual({ png: true, w: 1200, h: 630 });
  });

  it("links the icons from the head of every page: the site's, the app's and the portal's", () => {
    for (const p of [...PAGES, "app/index.html", "admin/index.html"]) {
      expect(head(p), p).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
      expect(head(p), p).toContain('<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">');
      expect(head(p), p).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    }
  });

  it("puts the social card on the landing page only, by its full address on the site's origin", () => {
    expect(head("index.html")).toContain('<meta property="og:image" content="https://undergit.pages.dev/social-card.png">');
    expect(head("index.html")).toContain('<meta property="og:image:width" content="1200">');
    expect(head("index.html")).toContain('<meta property="og:image:height" content="630">');
    expect(head("index.html")).toContain('<meta name="twitter:card" content="summary_large_image">');
    for (const p of [...PAGES.filter((x) => x !== "index.html"), "app/index.html", "admin/index.html"]) expect(read(p), p).not.toMatch(/og:image|twitter:card/);
  });

  it("gives the favicon a policy of its own that allows only its one <style>, by hash, and changes no page's", () => {
    const rules = parseHeaders(read("_headers"));
    const csp = headersFor(rules, "/favicon.svg")["content-security-policy"]!;
    const style = /<style>([^<]*)<\/style>/.exec(read("favicon.svg"))![1]!;
    expect(csp).toBe(`default-src 'none'; style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    expect(headersFor(rules, "/")["content-security-policy"]).toBe(SITE_CSP);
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
    // The request form's fields are lines (src/web/controls.css): no box, a bottom line only.
    const line = await page.evaluate(() => [...document.querySelectorAll("#request .line-input")].map((e: any) => {
      const s = getComputedStyle(e);
      return [s.borderTopWidth, s.borderLeftWidth, s.borderBottomWidth, s.backgroundColor];
    }));
    expect(line).toEqual([["0px", "0px", "1px", "rgba(0, 0, 0, 0)"], ["0px", "0px", "1px", "rgba(0, 0, 0, 0)"]]);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  async function openWith(path: string, options: object) {
    const context = await browser.newContext(options);
    await site.attach(context);
    const page = await context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    const from = site.refused.length;
    await page.goto(`${SITE}${path}`);
    return { context, page, console, refused: () => site.refused.slice(from) };
  }

  it("opens the Sign in menu from the top bar, and its Request access opens the request form over the page", async () => {
    const { context, page, console, refused } = await open("/");
    expect(await page.isVisible(".top-bar .site-menu-panel")).toBe(false);
    await page.click(".top-bar .site-menu summary");
    expect(await page.isVisible('.top-bar .site-menu-item[href="/app/"]')).toBe(true);
    await page.click('.top-bar .site-menu-item[href="/#request"]');
    await page.waitForSelector("dialog#request-dialog[open]");
    expect(await page.isVisible('dialog#request-dialog form.site-form input[name="email"]')).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("email");
    expect(await page.isVisible(".top-bar .site-menu-panel")).toBe(false);
    expect(page.url()).toBe(`${SITE}/`);
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog#request-dialog", { state: "hidden" });
    // The form is back in its section, where /#request (the server's pages link there) finds it.
    expect(await page.isVisible('#request form.site-form input[name="email"]')).toBe(true);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("closes the menu with Escape or a click elsewhere", async () => {
    const { context, page } = await open("/privacy/");
    await page.click(".top-bar .site-menu summary");
    expect(await page.isVisible(".top-bar .site-menu-panel")).toBe(true);
    await page.keyboard.press("Escape");
    expect(await page.isVisible(".top-bar .site-menu-panel")).toBe(false);
    await page.click(".top-bar .site-menu summary");
    await page.click("h1");
    expect(await page.isVisible(".top-bar .site-menu-panel")).toBe(false);
    // On another page, Request access goes to the form on the home page.
    expect(await page.getAttribute('.top-bar .site-menu-item[data-rq]', "href")).toBe("/#request");
    await context.close();
  });

  it("switches the theme from the top bar", async () => {
    const { context, page, console } = await open("/");
    await page.click('.top-bar [data-theme-choice="dark"]');
    expect(await page.getAttribute("html", "data-scheme")).toBe("dark");
    expect(await page.getAttribute('.top-bar [data-theme-choice="dark"]', "aria-pressed")).toBe("true");
    await page.click('.top-bar [data-theme-choice="light"]');
    expect(await page.getAttribute("html", "data-scheme")).toBe("light");
    expect(console).toEqual([]);
    await context.close();
  });

  it("shows the report tour one tab at a time, by click or arrow key", async () => {
    const { context, page } = await open("/");
    await page.click("#tour-tab-supabase");
    expect(await page.getAttribute("#tour-tab-supabase", "aria-selected")).toBe("true");
    expect(await page.isVisible("#tour-supabase")).toBe(true);
    expect(await page.isVisible("#tour-overview")).toBe(false);
    await page.keyboard.press("ArrowRight");
    expect(await page.getAttribute("#tour-tab-code", "aria-selected")).toBe("true");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("tour-tab-code");
    await context.close();
  });

  it("fits a phone: no sideways scrolling, and the Sign in menu inside the screen", async () => {
    const { context, page, console, refused } = await openWith("/", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.click(".top-bar .site-menu summary");
    const box = await page.locator(".top-bar .site-menu-panel").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("with reduced motion, shows the finished map at once and runs no animation (D-33)", async () => {
    const { context, page, console } = await openWith("/", { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await page.waitForTimeout(500);
    expect(await page.locator("#hero-map svg.map-svg g.map-edge").count()).toBeGreaterThan(5);
    expect(await page.locator("#hero-map .site-pulse").count()).toBe(0);
    expect(await page.evaluate(() => document.getAnimations().filter((a: any) => a.playState === "running").length)).toBe(0);
    // Nothing waits for a scroll to appear.
    expect(await page.evaluate(() => document.querySelectorAll(".site-hidden").length)).toBe(0);
    expect(console).toEqual([]);
    await context.close();
  });

  it("draws the map in when motion is allowed, then sets pulses on its lines (D-33)", async () => {
    const { context, page, console } = await open("/");
    expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
    await page.waitForFunction(() => document.querySelectorAll("#hero-map .site-pulse").length > 0, null, { timeout: 20_000 });
    expect(console).toEqual([]);
    await context.close();
  });

  it("shows the sample report in the sandboxed viewer, without repeating the page's logo and theme switch", async () => {
    const { context, page, console, refused } = await open("/sample/");
    const handle = await page.waitForSelector("iframe.viewer-frame", { state: "attached" });
    const frame = await handle.contentFrame();
    await frame.waitForSelector(".panel", { state: "attached" });
    expect(await frame.textContent(".top-title")).toBe("02-vite-supabase");
    await frame.waitForSelector(".viewer-bar .mark", { state: "hidden" });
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
