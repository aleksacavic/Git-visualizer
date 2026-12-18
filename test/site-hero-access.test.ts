// The landing page's graph in Chromium, for the reader without a pointer, on a tablet, and in motion (D-34; Codex
// review 6 round 3): the table reached from the keyboard holds every line's evidence and the finding (BR-24); a
// focused box keeps a ring of its own while the pointer traces another (BR-25); the motion follows the drawing that is
// shown and on screen, and stops when reduced motion is asked for (BR-27); a tablet gets a readable drawing (BR-28);
// and the sample's viewer follows the page's theme (BR-23). Round 4: nothing new moves once reduced motion is asked
// for, the counters included (BR-39); a box reached by the keyboard mid-sweep is shown whole, its ring at full
// strength (BR-41); the drawing is chosen so its labels are 11 px or more at every window size measured (BR-40).
// Every legend switch in both layouts: site-hero.test.ts.
// Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/web/build/build.ts";
import { showcase } from "../src/web/build/landing-sample.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, getComputedStyle: any, window: any, localStorage: any, Element: any;

/** The query hero-motion.ts picks the narrow drawing by (read as text: the file is typed for the browser). */
const NARROW = /export const NARROW = "([^"]+)"/.exec(readFileSync(join(import.meta.dirname, "..", "site", "hero-motion.ts"), "utf8"))![1]!;

const dist = tempDir("undergit-hero-access-");
const g = showcase();
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

describe.skipIf(skipBrowser("the landing page's graph, access and motion"))("the landing page's graph, access and motion (BR-23 to BR-28)", () => {
  let browser: Browser;
  let site: StaticSite;
  beforeAll(async () => {
    await buildSite(dist);
    site = new StaticSite(dist);
    browser = await chromium.launch();
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
    rmSync(dist, { recursive: true, force: true });
  });

  async function open(options: object = {}, path = "/", before?: (context: any) => Promise<void>) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await site.attach(context);
    await before?.(context);
    const page = await context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    await page.goto(`${SITE}${path}`);
    await page.evaluate(() => document.fonts.ready);
    return { context, page, console };
  }
  /** Animations of the graph, by drawing, and how many run. */
  const motion = (page: any) => page.evaluate(() => {
    const of = (sel: string) => document.getAnimations().filter((a: any) => a.effect?.target?.closest?.(sel));
    const run = (xs: any[]) => xs.filter((a: any) => a.playState === "running").length;
    return { wide: run(of("#hg")), phone: run(of("#hp")), all: of("#hero-map").length, pulses: document.querySelectorAll("#hero-map .g-pulse").length };
  });
  const pulsing = (page: any, sel: string) => page.waitForFunction((s: string) => document.querySelectorAll(`${s} .g-pulse`).length > 0, sel, { timeout: 15_000 });

  it("gives the keyboard every line's evidence and the finding: the table opened from the keyboard, in the accessibility tree", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    await page.focus('#hero-map .site-legend-item[data-kind="invokes"]');
    for (let i = 0; i < 40 && !(await page.evaluate(() => document.activeElement?.matches(".site-graph-table summary"))); i++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("as a table");
    await page.keyboard.press("Enter");
    const tree = await page.locator(".site-graph-table").ariaSnapshot();
    for (const at of ["invoices.server.ts:12", "invoices.server.ts:18", "payments.server.ts:10"]) expect(tree).toContain(`apps/api/src/routes/${at}`);
    expect(tree).toContain(g.finding!.title);
    // The finding's box, reached by Tab, names the finding too.
    const box = page.locator(`#hg g.g-node[data-node="${g.finding!.node}"]`);
    expect((await box.ariaSnapshot()).replaceAll("''", "'")).toContain(g.finding!.title); // YAML doubles a quote
    expect(console).toEqual([]);
    await context.close();
  });

  for (const colorScheme of ["light", "dark"] as const)
    it(`keeps a focused box's own ring, at full strength, while the pointer traces another (${colorScheme})`, async () => {
      const { context, page, console } = await open({ reducedMotion: "reduce", colorScheme });
      const n = g.finding!.node, other = g.edges.find((e) => e.from !== n && e.to !== n)!.from;
      await page.focus('#hero-map .site-legend-item[data-kind="invokes"]');
      await page.keyboard.press("Tab"); // the first box
      for (let i = 0; i < 20 && (await page.evaluate(() => document.activeElement?.getAttribute("data-node"))) !== String(n); i++) await page.keyboard.press("Tab");
      await page.hover(`#hg g.g-node[data-node="${other}"]`);
      const s = await page.evaluate((k: number) => {
        const node = document.querySelector(`#hg g.g-node[data-node="${k}"]`), ring = node.querySelector(".g-focus");
        const lit = document.querySelector("#hg g.g-node.is-lit .g-box");
        return { focused: document.activeElement === node, opacity: getComputedStyle(node).opacity, ring: ring && getComputedStyle(ring).stroke, width: ring && parseFloat(getComputedStyle(ring).strokeWidth), lit: getComputedStyle(lit).stroke };
      }, n);
      expect(s.focused).toBe(true);
      expect(s.opacity).toBe("1");
      expect(s.ring).not.toBeNull();
      expect(s.ring).not.toBe("none");
      expect(s.width).toBeGreaterThanOrEqual(2);
      expect(console).toEqual([]);
      await context.close();
    });

  it("pauses the motion when only the table is in sight, though the figure still is", async () => {
    const { context, page } = await open();
    await pulsing(page, "#hg");
    await page.click(".site-graph-table summary");
    await page.evaluate(() => {
      const stage = document.querySelector(".site-graph-stage").getBoundingClientRect();
      window.scrollTo(0, window.scrollY + stage.bottom + 2);
    });
    expect(await page.evaluate(() => document.querySelector(".site-graph-rows").getBoundingClientRect().top < window.innerHeight)).toBe(true);
    await page.waitForFunction(() => document.getAnimations().filter((a: any) => a.effect?.target?.closest?.("#hero-map")).every((a: any) => a.playState !== "running"), null, { timeout: 5_000 });
    await context.close();
  });

  it("runs only the drawing that is shown, after the window crosses the phone's width, each way", async () => {
    const { context, page } = await open();
    await pulsing(page, "#hg");
    await page.setViewportSize({ width: 390, height: 844 });
    await pulsing(page, "#hp");
    await expect.poll(async () => (await motion(page)).wide).toBe(0);
    expect((await motion(page)).phone).toBeGreaterThan(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await motion(page)).phone).toBe(0);
    expect((await motion(page)).wide).toBeGreaterThan(0);
    await context.close();
  });

  it("stops moving when the reader asks for reduced motion while the page is open, leaving the finished graph", async () => {
    const { context, page, console } = await open();
    await pulsing(page, "#hg");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(async () => (await motion(page)).all).toBe(0);
    const s = await page.evaluate(() => ({
      pulses: document.querySelectorAll("#hero-map .g-pulse").length,
      dim: [...document.querySelectorAll("#hg g.g-edge, #hg g.g-node")].filter((e: any) => getComputedStyle(e).opacity !== "1").length,
      heads: [...document.querySelectorAll("#hg .g-line")].filter((l: any) => !l.getAttribute("marker-end")).length,
    }));
    expect(s).toEqual({ pulses: 0, dim: 0, heads: 0 });
    expect(console).toEqual([]);
    await context.close();
  });

  /** Records every element the page animates (Element.animate), and holds every animation frame until `step`. */
  const recorder = (context: any) => context.addInitScript(() => {
    const w = window as any;
    const real = Element.prototype.animate;
    w.animated = [];
    Element.prototype.animate = function (this: any, ...a: any[]) {
      w.animated.push(this.id || this.getAttribute("class") || this.tagName);
      return real.apply(this, a as any);
    };
    w.frames = new Map();
    let n = 0;
    w.requestAnimationFrame = (cb: (t: number) => void) => (w.frames.set(++n, cb), n);
    w.cancelAnimationFrame = (id: number) => w.frames.delete(id);
    w.step = () => {
      const due = [...w.frames.values()];
      w.frames.clear();
      for (const cb of due) cb(performance.now());
    };
  });

  it("starts nothing new once reduced motion is asked for, and stops the counters where they end (BR-39)", async () => {
    const { context, page, console } = await open({}, "/", recorder);
    await page.waitForFunction(() => (window as any).frames.size > 0); // the counters have begun
    await page.evaluate(() => void ((window as any).changed = new Promise((r) => window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", r, { once: true }))));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => (window as any).changed); // the page's own listeners, made earlier, have heard it
    await page.evaluate(() => ((window as any).animated = []));
    // The counters: no frame left to run, each showing its own number.
    for (let i = 0; i < 3; i++) await page.evaluate(() => (window as any).step());
    const counts = await page.evaluate(() => [...document.querySelectorAll("[data-count]")].map((d: any) => [d.textContent, d.getAttribute("data-count")]));
    expect(counts.length).toBeGreaterThan(0);
    for (const [shown, end] of counts) expect(shown).toBe(end);
    expect(await page.evaluate(() => (window as any).frames.size)).toBe(0);
    // Request access and the tour's tabs open still.
    await page.click(".top-bar [data-rq]");
    await page.waitForSelector("#request-dialog[open]");
    await page.keyboard.press("Escape");
    await page.click("#tour .site-tabs [role=tab] >> nth=1");
    expect(await page.evaluate(() => (window as any).animated)).toEqual([]);
    expect(console).toEqual([]);
    await context.close();
  });

  it("finishes a box's reveal when the keyboard reaches it during the sweep, so its ring is at full strength (BR-41)", async () => {
    const { context, page, console } = await open();
    // The sweep under way, held where it is: the last tier's boxes not yet revealed.
    await page.waitForFunction(() => document.querySelector("#hg")?.classList.contains("is-scanning"));
    await page.evaluate(() => document.getAnimations().forEach((a: any) => a.pause()));
    const last = Math.max(...g.nodes.map((n) => n.tier));
    const target = g.nodes.findIndex((n) => n.tier === last);
    const node = `#hg g.g-node[data-node="${target}"]`;
    expect(Number(await page.evaluate((sel: string) => getComputedStyle(document.querySelector(sel)).opacity, node))).toBeLessThan(1);
    await page.focus('#hero-map .site-legend-item[data-kind="invokes"]');
    for (let i = 0; i < 40 && (await page.evaluate(() => document.activeElement?.getAttribute("data-node"))) !== String(target); i++) await page.keyboard.press("Tab");
    const s = await page.evaluate((sel: string) => {
      const n = document.querySelector(sel), ring = n.querySelector(".g-focus");
      return { focused: document.activeElement === n, visible: n.matches(":focus-visible"), opacity: getComputedStyle(n).opacity, ring: getComputedStyle(ring).stroke };
    }, node);
    expect(s).toMatchObject({ focused: true, visible: true, opacity: "1" });
    expect(s.ring).not.toBe("none");
    expect(console).toEqual([]);
    await context.close();
  });

  it("keeps a box that already has focus at full strength when a sweep starts, as reduced motion is turned off (BR-50)", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const last = Math.max(...g.nodes.map((n) => n.tier));
    const target = g.nodes.findIndex((n) => n.tier === last);
    const node = `#hg g.g-node[data-node="${target}"]`;
    await page.focus('#hero-map .site-legend-item[data-kind="invokes"]');
    for (let i = 0; i < 40 && (await page.evaluate(() => document.activeElement?.getAttribute("data-node"))) !== String(target); i++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-node"))).toBe(String(target));
    // Motion allowed again while focus stays put: the sweep starts.
    await page.evaluate(() => void ((window as any).changed = new Promise((r) => window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", r, { once: true }))));
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => (window as any).changed);
    await page.waitForFunction(() => document.querySelector("#hg")?.classList.contains("is-scanning"));
    await page.evaluate(() => document.getAnimations().forEach((a: any) => a.pause())); // held at its start
    const s = await page.evaluate((sel: string) => {
      const n = document.querySelector(sel), ring = n.querySelector(".g-focus");
      const others = [...document.querySelectorAll("#hg g.g-node")].filter((m: any) => m !== n && m.getAttribute("data-tier") === n.getAttribute("data-tier"));
      return { focused: document.activeElement === n, visible: n.matches(":focus-visible"), opacity: getComputedStyle(n).opacity, ring: getComputedStyle(ring).stroke, sweep: others.some((m: any) => getComputedStyle(m).opacity !== "1") };
    }, node);
    expect(s).toMatchObject({ focused: true, visible: true, opacity: "1", sweep: true });
    expect(s.ring).not.toBe("none");
    expect(console).toEqual([]);
    await context.close();
  });

  // Tablets (BR-28), just above the old switch at 1100, either side of the new one, short desktop windows and wide
  // ones (round 4, BR-40): the drawing is chosen by the scale it would be drawn at, in both dimensions.
  for (const [w, h] of [[768, 1024], [1024, 768], [1101, 1024], [1280, 720], [1360, 900], [1361, 768], [1440, 900], [1440, 700], [1600, 900], [1920, 1080]] as const)
    it(`draws a readable graph at ${w}×${h}: labels at 11 px or more, clear of each other, no sideways scroll`, async () => {
      const { context, page, console } = await open({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
      const m = await page.evaluate(() => {
        const svg = [...document.querySelectorAll(".site-graph-svg")].find((s: any) => getComputedStyle(s).display !== "none");
        const nodes = [...svg.querySelectorAll(".g-label")];
        const labels = nodes.map((t: any) => t.getBoundingClientRect());
        // The size a label is drawn at: its font size, scaled as the drawing is.
        const px = Math.min(...nodes.map((t: any) => parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a));
        let clash = 0;
        for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
          const a = labels[i], b = labels[j];
          if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) clash++;
        }
        return { id: svg.id, text: px, clash, page: document.documentElement.scrollWidth, right: Math.max(...labels.map((r: any) => r.right)) };
      });
      expect(m.text, m.id).toBeGreaterThanOrEqual(11);
      // The motion moves the drawing that is shown (hero-motion.ts's NARROW agrees with the stylesheet's switch).
      expect(m.id).toBe(await page.evaluate((q: string) => (window.matchMedia(q).matches ? "hp" : "hg"), NARROW));
      expect(m.clash).toBe(0);
      expect(m.page).toBeLessThanOrEqual(w);
      expect(m.right).toBeLessThanOrEqual(w);
      expect(console).toEqual([]);
      await context.close();
    });

  /** The sample's viewer frame and the scheme in force inside it. */
  async function viewerScheme(page: any) {
    const frame = await (await page.waitForSelector("iframe.viewer-frame", { state: "attached" })).contentFrame();
    await frame.waitForSelector(".panel", { state: "attached" });
    return () => frame.evaluate(() => document.documentElement.getAttribute("data-scheme"));
  }

  it("hands each theme chosen on the sample page to its open viewer", async () => {
    const { context, page, console } = await open({ colorScheme: "light" }, "/sample/");
    const scheme = await viewerScheme(page);
    expect(await scheme()).toBe("light");
    for (const want of ["light", "dark", "light"]) { // Auto → Light → Dark → Auto, on a light device
      await page.click(".site-top .theme-cycle");
      expect(await page.evaluate(() => document.documentElement.getAttribute("data-scheme"))).toBe(want);
      await expect.poll(scheme).toBe(want);
    }
    expect(console).toEqual([]);
    await context.close();
  });

  it("on a phone, where the theme button is hidden, follows the device and keeps the desktop choice for later", async () => {
    const stored = (context: any) => context.addInitScript(() => {
      if (window.top === window) localStorage.setItem("gv-theme", "dark"); // not in the sandboxed viewer, which has no storage
    });
    const { context, page, console } = await open({ ...PHONE, colorScheme: "light" }, "/sample/", stored);
    expect(await page.isVisible(".site-top .theme-cycle")).toBe(false);
    expect(await page.evaluate(() => document.documentElement.getAttribute("data-scheme"))).toBe("light");
    const scheme = await viewerScheme(page);
    await expect.poll(scheme).toBe("light");
    expect(await page.evaluate(() => localStorage.getItem("gv-theme"))).toBe("dark");
    // Wide again: the choice kept is in force, in the page and its viewer.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute("data-scheme"))).toBe("dark");
    await expect.poll(scheme).toBe("dark");
    expect(console).toEqual([]);
    await context.close();
  });
});
