// The top bar of the website's pages (D-34, round 2): the site's two links, one theme button that cycles Auto, Light
// and Dark, "Sign in" as a text link and "Request access" as the one solid button; the same theme button in the app
// and the owner portal. Then in Chromium at the production origin: the cycle, its name, the kept choice, and Request
// access opening the form over the page.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/web/build/build.ts";
import { THEME_BUTTON } from "../src/web/build/theme-button.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, localStorage: any, getComputedStyle: any;

const dist = tempDir("undergit-topbar-");
const read = (p: string) => readFileSync(join(dist, p), "utf8");
const PAGES = ["index.html", "privacy/index.html", "terms/index.html", "sample/index.html", "404.html"];
const barOf = (html: string) => /<header class="top-bar[^"]*">[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";

beforeAll(async () => {
  await buildSite(dist);
}, 180_000);
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe("the top bar, as built", () => {
  it("has the site's two links, one theme button, Sign in as a link and Request access as the one solid button", () => {
    for (const p of PAGES) {
      const bar = barOf(read(p));
      expect(bar, p).toContain('<a href="/#tour">What it shows</a><a href="/#coverage">Coverage</a></nav>');
      expect(bar, p).not.toContain('href="/sample/"');
      expect(bar, p).toContain(THEME_BUTTON);
      expect(bar, p).not.toMatch(/data-theme-choice|<details/);
      expect(bar, p).toContain('<a class="site-signin" href="/app/">Sign in</a>');
      expect(bar, p).toContain('<a class="site-button site-button-primary" href="/#request" data-rq>Request access</a>');
      expect(bar.match(/site-button-primary/g), p).toHaveLength(1);
    }
  });

  it("has the same theme button in the app and the owner portal, and no other theme switch there", () => {
    for (const p of ["app/index.html", "admin/index.html"]) {
      const bar = barOf(read(p));
      expect(bar, p).toContain(THEME_BUTTON);
      expect(bar, p).not.toContain("data-theme-choice");
    }
  });

  it("puts Request access first in the hero, solid, with Sign in and the sample report as text links", () => {
    const html = read("index.html");
    const actions = /<p class="site-actions site-hero-actions">[\s\S]*?<\/p>/.exec(html)?.[0] ?? "";
    expect(actions).toMatch(/^<p[^>]*>\s*<a class="site-button site-button-primary site-button-large" href="\/#request" data-rq>Request access<\/a>\s*<a class="site-more" href="\/app\/">Sign in<\/a>\s*<a class="site-more" href="\/sample\/">See a sample report/);
  });
});

describe.skipIf(skipBrowser("the top bar"))("the top bar in Chromium", () => {
  let browser: Browser;
  let site: StaticSite;
  beforeAll(async () => {
    site = new StaticSite(dist);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  async function open(path: string, options: object = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", ...options });
    await site.attach(context);
    const page = await context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    await page.goto(`${SITE}${path}`);
    return { context, page, console };
  }

  it("cycles the theme Auto → Light → Dark → Auto from one button, names the current one and keeps the choice", async () => {
    const { context, page, console } = await open("/", { colorScheme: "dark" });
    const button = ".top-bar .theme-cycle";
    expect(await page.locator(button).count()).toBe(1);
    const state = () => page.evaluate((sel: string) => {
      const b = document.querySelector(sel);
      return { theme: document.documentElement.getAttribute("data-theme"), scheme: document.documentElement.getAttribute("data-scheme"),
        kept: localStorage.getItem("gv-theme"), label: b.getAttribute("aria-label"), title: b.getAttribute("title"),
        icon: [...b.querySelectorAll(".theme-icon")].filter((i: any) => getComputedStyle(i).display !== "none").map((i: any) => i.getAttribute("data-icon")) };
    }, button);
    expect(await state()).toMatchObject({ theme: null, scheme: "dark", label: "Theme: Auto, as your device. Change to Light", icon: ["system"] });
    await page.click(button);
    expect(await state()).toMatchObject({ theme: "light", scheme: "light", kept: "light", label: "Theme: Light. Change to Dark", title: "Theme: Light. Change to Dark", icon: ["light"] });
    await page.click(button);
    expect(await state()).toMatchObject({ theme: "dark", scheme: "dark", kept: "dark", label: "Theme: Dark. Change to Auto", icon: ["dark"] });
    await page.reload();
    expect(await state()).toMatchObject({ theme: "dark", scheme: "dark", label: "Theme: Dark. Change to Auto", icon: ["dark"] });
    await page.click(button);
    expect(await state()).toMatchObject({ theme: null, scheme: "dark", kept: "system", label: "Theme: Auto, as your device. Change to Light", icon: ["system"] });
    await page.focus(button);
    await page.keyboard.press("Enter");
    expect((await state()).theme).toBe("light");
    expect(console).toEqual([]);
    await context.close();
  });

  it("opens the request form over the page from the top bar's Request access; elsewhere it goes to the form", async () => {
    const { context, page, console } = await open("/");
    await page.click(".top-bar a[data-rq]");
    await page.waitForSelector("dialog#request-dialog[open]");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("email");
    expect(page.url()).toBe(`${SITE}/`);
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog#request-dialog", { state: "hidden" });
    expect(await page.isVisible('#request form.site-form input[name="email"]')).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.matches(".top-bar a[data-rq]"))).toBe(true);
    expect(console).toEqual([]);
    await context.close();
    const other = await open("/privacy/");
    expect(await other.page.getAttribute(".top-bar a[data-rq]", "href")).toBe("/#request");
    expect(await other.page.getAttribute(".top-bar .site-signin", "href")).toBe("/app/");
    await other.context.close();
  });

  it("fits a phone: Sign in and Request access inside the screen, no sideways scroll", async () => {
    const { context, page, console } = await open("/", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    for (const sel of [".top-bar .site-signin", ".top-bar a[data-rq]"]) {
      const box = await page.locator(sel).boundingBox();
      expect(box.x, sel).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, sel).toBeLessThanOrEqual(390);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(console).toEqual([]);
    await context.close();
  });
});
