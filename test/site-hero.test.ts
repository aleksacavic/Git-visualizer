// The landing page's map (D-33): built from a real scan (fixtures 02, 03 and 05 as one monorepo, landing-sample.ts),
// drawn by the core's renderer, escaped, the same on every build; then in Chromium at the production origin, under
// the site's own headers: the map in the hero at 1440 and 390 px, its draw-in and pulses (none under reduced motion),
// lighting on hover and focus, the panel a line or a box opens, the legend's switches, with no console message and no
// request outside the page's own.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/web/build/build.ts";
import { heroMap, sampleSnapshot, SAMPLE_PARTS } from "../src/web/build/landing-sample.ts";
import { buildMap } from "../src/report/draw-map.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, getComputedStyle: any;

const dist = tempDir("undergit-hero-");
const read = (p: string) => readFileSync(join(dist, p), "utf8");

beforeAll(async () => {
  await buildSite(dist);
}, 180_000);
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe("the landing page's map, as built (D-33)", () => {
  it("is drawn from a real scan of three fixtures, the same on every build", () => {
    const m = heroMap();
    expect(SAMPLE_PARTS.map((p) => p.fixture)).toEqual(["02-vite-supabase", "03-next-boundaries", "05-edge-functions"]);
    expect(m.model.nodes.map((n) => n.id)).toEqual(buildMap(sampleSnapshot()).nodes.map((n) => n.id));
    // All five tiers have boxes, and every kind of line is there.
    for (const t of ["browser", "shared", "server", "edge", "supabase"]) expect(m.model.nodes.some((n) => n.tier === t), t).toBe(true);
    for (const k of ["imports", "data", "invokes"]) expect(m.data.lines.some((l) => l.kind === k), k).toBe(true);
    expect(m.stats.attention).toBeGreaterThan(0); // the sample has findings: an RLS warning and a key in browser code
    expect(heroMap().svg).toBe(m.svg);
  });

  it("puts the map in the hero, under the headline, labelled as a sample, with the same lines as a table", () => {
    const html = read("index.html");
    const hero = html.slice(html.indexOf('id="hero"'), html.indexOf('id="tour"'));
    expect(hero.indexOf("<h1")).toBeLessThan(hero.indexOf('<figure class="site-map" id="hero-map"'));
    expect(hero).toContain('<svg class="map-svg"');
    expect(hero).toMatch(/<span class="site-map-chip">Sample<\/span>/);
    expect(hero).toContain("A sample, not anyone's code");
    expect(hero).toContain("The map as a table");
    // Sign in and Request access stay in the top bar (D-23); coverage comes after the map.
    expect(html.indexOf('id="hero-map"')).toBeLessThan(html.indexOf('id="covered"'));
    expect(html.indexOf('id="hero-map"')).toBeLessThan(html.indexOf('id="coming"'));
    expect(html).not.toContain('id="scan"'); // the old example window is gone
  });

  it("escapes every text from the snapshot, and its script sets text only and fetches nothing", () => {
    const html = read("index.html");
    expect(html).not.toMatch(/<script>|<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=/i);
    expect(html).toContain('<script type="module" src="/site/hero.js"></script>');
    for (const p of ["privacy/index.html", "terms/index.html", "404.html"]) expect(read(p), p).not.toContain("/site/hero.js");
    const js = read("site/hero.js");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(js.length).toBeLessThan(40_000);
  });
});

describe.skipIf(skipBrowser("the landing page's map"))("the landing page's map in Chromium (D-33)", () => {
  let browser: Browser;
  let site: StaticSite;
  beforeAll(async () => {
    site = new StaticSite(dist);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  async function open(options: object = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await site.attach(context);
    const page = await context.newPage();
    const console: string[] = [], requests: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    page.on("request", (r: any) => requests.push(r.url()));
    const from = site.refused.length;
    await page.goto(`${SITE}/`);
    return { context, page, console, requests, refused: () => site.refused.slice(from) };
  }
  /** A point on line `k` of the map, in the window, to click or hover. */
  const pointOn = (page: any, selector: string) => page.evaluate((sel: string) => {
    const line = document.querySelector(sel).querySelector(".map-line");
    const p = line.getPointAtLength(line.getTotalLength() * 0.3), m = line.getScreenCTM();
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
  }, selector);

  it("fills the width at 1440, centred under the headline, with nothing loaded from outside the page", async () => {
    const { context, page, console, requests, refused } = await open({ reducedMotion: "reduce" });
    const card = await page.locator("#hero-map").boundingBox();
    const svg = await page.locator("#hero-map svg.map-svg").boundingBox();
    expect(card.width).toBeGreaterThan(1440 - 2 * 16 - 1);
    expect(Math.abs(card.x - (1440 - card.x - card.width))).toBeLessThanOrEqual(1);
    expect(svg.width).toBeGreaterThan(1300);
    expect(card.y).toBeLessThan(900); // it starts on the first screen
    expect(await page.locator("#hero-map g[data-node]").count()).toBe(heroMap().model.nodes.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
    expect(requests.every((u) => u.startsWith(`${SITE}/`)), requests.join("\n")).toBe(true);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("stays legible on a phone: the map at its own size, scrolling sideways inside its card, not the page", async () => {
    const { context, page, console, refused } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
    const sizes = await page.evaluate(() => {
      const svg = document.querySelector("#hero-map svg.map-svg"), scroll = document.querySelector("#hero-scroll");
      return { drawn: svg.getBoundingClientRect().width, own: svg.viewBox.baseVal.width, scroll: scroll.scrollWidth, room: scroll.clientWidth, page: document.documentElement.scrollWidth };
    });
    expect(sizes.drawn).toBeCloseTo(sizes.own, 0); // one unit, one pixel: the map's text at its own size
    expect(sizes.scroll).toBeGreaterThan(sizes.room);
    expect(sizes.page).toBeLessThanOrEqual(390);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("draws its lines in and sets pulses on them that travel their way; none of it under reduced motion", async () => {
    const moving = await open();
    const drawing = await moving.page.evaluate(() => document.getAnimations().filter((a: any) => a.effect?.target?.classList?.contains("map-line")).length);
    expect(drawing).toBe(heroMap().data.lines.length);
    await moving.page.waitForFunction(() => document.getAnimations().filter((a: any) => a.effect?.target?.closest?.("#hero-map")).every((a: any) => a.playState !== "running"), null, { timeout: 10_000 });
    const after = await moving.page.evaluate(() => ({
      pulses: document.querySelectorAll("#hero-map g.map-edge > .site-pulse animateMotion mpath").length,
      dashed: document.querySelectorAll("#hero-map .map-line[stroke-dasharray]").length,
      heads: document.querySelectorAll("#hero-map g.map-edge > .map-line[marker-end]").length,
      lines: document.querySelectorAll("#hero-map g.map-edge").length,
    }));
    expect(after.pulses).toBeGreaterThanOrEqual(after.lines);
    expect(after.dashed).toBe(0);
    expect(after.heads).toBe(after.lines); // the heads are back once each line is drawn
    expect(moving.console).toEqual([]);
    await moving.context.close();

    const still = await open({ reducedMotion: "reduce" });
    await still.page.waitForTimeout(400);
    expect(await still.page.locator("#hero-map .site-pulse").count()).toBe(0);
    expect(await still.page.evaluate(() => document.getAnimations().length)).toBe(0);
    expect(await still.page.locator("#hero-map .map-line[stroke-dasharray]").count()).toBe(0);
    expect(still.console).toEqual([]);
    await still.context.close();
  });

  it("lights a box's lines and steps the rest back, on hover and on keyboard focus", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const m = heroMap();
    const n = m.data.lines[0]!.from;
    const mine = m.data.lines.filter((l) => l.from === n || l.to === n).length;
    const state = () => page.evaluate(() => ({
      focus: document.querySelector("#hero-map svg").classList.contains("site-focus"),
      lit: document.querySelectorAll("#hero-map g.map-edge.is-lit").length,
      box: document.querySelector("#hero-map g[data-node].is-lit")?.getAttribute("data-node") ?? null,
    }));
    await page.hover(`#hero-map g[data-node="${n}"]`);
    expect(await state()).toEqual({ focus: true, lit: mine, box: String(n) });
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#hero-map g.map-edge:not(.is-lit)")).opacity)).not.toBe("1");
    await page.mouse.move(2, 2);
    expect((await state()).focus).toBe(false);
    await page.focus(`#hero-map g[data-node="${n}"]`);
    expect(await state()).toEqual({ focus: true, lit: mine, box: String(n) });
    expect(console).toEqual([]);
    await context.close();
  });

  it("opens a line's links in the panel beside the map when the line is clicked, and closes it with Escape", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const m = heroMap();
    const k = m.data.lines.findIndex((l) => l.kind === "data");
    const l = m.data.lines[k]!;
    const sel = `#hero-map g.map-edge-data[data-from="${l.from}"][data-to="${l.to}"]`;
    const at = await pointOn(page, sel);
    await page.mouse.click(at.x, at.y);
    await page.waitForSelector("#hero-panel:not([hidden])");
    expect(await page.textContent("#hero-panel-title")).toBe(`${m.data.nodes[l.from]!.label} → ${m.data.nodes[l.to]!.label}`);
    expect(await page.textContent("#hero-panel")).toContain(l.groups[0]!.file);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("hero-panel-title");
    expect(await page.locator(`${sel}.is-picked`).count()).toBe(1);
    const panel = await page.locator("#hero-panel").boundingBox(), map = await page.locator("#hero-scroll").boundingBox();
    expect(panel.x).toBeGreaterThanOrEqual(map.x + map.width - 1); // beside the map, which stays on screen
    await page.keyboard.press("Escape");
    expect(await page.isVisible("#hero-panel")).toBe(false);
    expect(await page.evaluate((s: string) => document.activeElement === document.querySelector(s), sel)).toBe(true);
    // A box opens its lines and files; a line there opens that line.
    await page.click(`#hero-map g[data-node="${l.from}"]`);
    expect(await page.textContent("#hero-panel-title")).toBe(m.data.nodes[l.from]!.label);
    await page.click("#hero-panel .site-panel-line >> nth=0");
    expect(await page.textContent("#hero-panel-title")).toContain("→");
    expect(console).toEqual([]);
    await context.close();
  });

  it("shows or hides each kind of line from the legend", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const shown = (kind: string) => page.evaluate((k: string) => [...document.querySelectorAll(`#hero-map g.map-edge-${k}`)].filter((g: any) => getComputedStyle(g).display !== "none").length, kind);
    const before = await shown("imports");
    expect(before).toBeGreaterThan(0);
    await page.click('#hero-map .site-legend-item[data-kind="imports"]');
    expect(await page.getAttribute('#hero-map .site-legend-item[data-kind="imports"]', "aria-pressed")).toBe("false");
    expect(await shown("imports")).toBe(0);
    expect(await shown("data")).toBeGreaterThan(0);
    await page.click('#hero-map .site-legend-item[data-kind="imports"]');
    expect(await shown("imports")).toBe(before);
    expect(console).toEqual([]);
    await context.close();
  });
});
