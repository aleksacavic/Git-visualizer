// D-31 in Chromium: the map uses the whole screen (docs/architecture.md §7 "As built", design-system/README.md). The
// map's section (its tools, legend, canvas, side panel and layer views) takes the window's width less the gutter at
// every size, while the rest of the page keeps the report's reading width; the canvas fills the screen's height under
// the top bar and the map's own controls, and is fitted again after a resize; the side panel stays beside the map at
// its fixed width; on a phone the map still works, the panel under it. The offline report gets the same width.
// Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMap } from "../src/report/draw-map.ts";
import { readSnapshot } from "./helpers/hostile-snapshot.ts";
import { ViewerBrowser, skipBrowser, waitFor, type Host } from "./helpers/viewer-browser.ts";

const F03 = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");
const REPORT = readFileSync(new URL("./golden/recorded/fixture-03-next-boundaries/commit/report.html", import.meta.url), "utf8");
const GUTTER = 16, CARD_PAD = 16, TOP_BAR = 56, PANEL = 360, GAP = 16, PAGE = 1180, FILL_MIN = 480;

describe.skipIf(skipBrowser("the map on the whole screen (D-31)"))("the map on the whole screen in Chromium (D-31)", () => {
  const b = new ViewerBrowser();
  beforeAll(() => b.start(), 120_000);
  afterAll(() => b.stop());

  async function open(width: number, height: number): Promise<{ h: Host; f: any }> {
    const h: Host = await b.host();
    await h.page.setViewportSize({ width, height });
    await h.show({ kind: "report", snapshot: F03, previous: null, tab: "map" });
    await waitFor(h, "shown");
    return { h, f: await h.frame() };
  }

  /** A box's left and right, width, top, bottom and height, in the frame's window. */
  const rect = (f: any, sel: string) => f.evaluate((q: string) => {
    const r = (globalThis as any).document.querySelector(q).getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom, height: r.height };
  }, sel);
  const win = (f: any) => f.evaluate(() => ({ w: (globalThis as any).document.documentElement.clientWidth, h: (globalThis as any).innerHeight, scroll: (globalThis as any).document.documentElement.scrollWidth }));

  /** The map is fitted: the view has the canvas's shape, and every box of the map is inside it. */
  const fitted = (f: any) => f.evaluate(() => {
    const svg = (globalThis as any).document.querySelector("svg.map-svg"), r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const inside = [...svg.querySelectorAll("g[data-node] rect")].every((x: any) => {
      const bb = x.getBBox();
      return bb.x >= vb.x - 0.5 && bb.y >= vb.y - 0.5 && bb.x + bb.width <= vb.x + vb.width + 0.5 && bb.y + bb.height <= vb.y + vb.height + 0.5;
    });
    return { shape: Math.abs(vb.width / vb.height - r.width / r.height) < 0.01, inside };
  });

  /** Clicks the middle of a drawn line (an SVG path's own point: its box's centre may be off the line). */
  const clickLine = async (f: any, sel: string) => {
    const at = await f.evaluate((q: string) => {
      const svg = (globalThis as any).document.querySelector("svg.map-svg"), r = svg.getBoundingClientRect(), p = (globalThis as any).document.querySelector(q);
      const pt = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM();
      return { x: pt.x * m.a + m.e - r.left, y: pt.y * m.d + m.f - r.top };
    }, sel);
    await f.click("svg.map-svg", { position: at });
  };
  const openALine = async (f: any) => {
    const m = buildMap(F03);
    const e = m.edges.find((x) => x.to === "supabase:supabase.table:public.profiles")!;
    const [i, j] = [m.nodes.findIndex((n) => n.id === e.from), m.nodes.findIndex((n) => n.id === e.to)];
    await clickLine(f, `svg.map-svg g.map-edge[data-from="${i}"][data-to="${j}"] .map-line`);
    expect(await f.isVisible(".map-panel")).toBe(true);
  };

  for (const [width, height] of [[1440, 900], [1920, 1080]] as const) {
    it(`takes the window's width at ${width} px: tools, legend, canvas and a layer view; the rest keeps its reading width`, async () => {
      const { f } = await open(width, height);
      const w = await win(f);
      expect(w.scroll).toBeLessThanOrEqual(w.w); // nothing runs off the side of the page
      const full = w.w - 2 * GUTTER;
      const card = await rect(f, ".map-card");
      expect(card.width).toBeGreaterThan(full - 2);
      expect(card.width).toBeGreaterThan(PAGE); // not the report's 1180 column
      expect(card.left).toBeCloseTo(GUTTER, 0);
      for (const part of [".map-tools", ".map-legend", "svg.map-svg"]) expect((await rect(f, part)).width, part).toBeGreaterThan(full - 2 * CARD_PAD - 2);
      expect((await rect(f, "#map .section-head h2")).left).toBeCloseTo(GUTTER, 0); // the heading starts where the map does
      expect((await rect(f, "#map .lead")).width).toBeLessThanOrEqual(720); // its text keeps a readable line
      // The top bar runs the window's width too, so the logo lines up with the map (D-31, the owner's "yes").
      expect((await rect(f, ".top-bar-inner")).width).toBeGreaterThan(w.w - 2);
      expect((await rect(f, ".top-bar .mark, .top-bar svg")).left).toBeCloseTo(GUTTER, 0);

      // A layer view takes the same width.
      await f.click('svg.map-svg [data-tier="supabase"] .map-tier');
      expect(await f.isVisible(".map-layer")).toBe(true);
      expect((await rect(f, ".map-layer")).width).toBeGreaterThan(full - 2 * CARD_PAD - 2);
      expect((await rect(f, ".map-db-list")).width).toBeGreaterThan(full - 2 * CARD_PAD - 40);

      // Another tab keeps the report's reading width, centred.
      await f.click('[data-tab="overview"]');
      const tiles = await rect(f, '[data-panel="overview"]');
      expect(tiles.width).toBeLessThanOrEqual(PAGE - 2 * GUTTER);
      expect(tiles.left).toBeCloseTo((w.w - tiles.width) / 2, 0);
    });
  }

  it("fills the screen's height under the top bar and the map's controls, and is fitted again after a resize", async () => {
    const { h, f } = await open(1440, 900);
    const fill = async () => {
      const w = await win(f), card = await rect(f, ".map-card"), svg = await rect(f, "svg.map-svg"), panel = await rect(f, '[data-panel="map"] .map-stage');
      expect(card.height).toBeCloseTo(w.h - TOP_BAR - GUTTER, 0); // the card from under the top bar to the window's foot
      expect(svg.height).toBeCloseTo(panel.height, 0); // the canvas takes all of the stage
      expect(Math.abs(card.bottom - CARD_PAD - svg.bottom)).toBeLessThanOrEqual(1); // to the card's foot
      expect(svg.height).toBeGreaterThan(w.h - TOP_BAR - GUTTER - 260); // what the controls above it leave
      return svg;
    };
    const small = await fill();
    expect(await fitted(f)).toEqual({ shape: true, inside: true });
    await h.page.setViewportSize({ width: 1920, height: 1080 });
    await f.waitForFunction((was: number) => Math.abs((globalThis as any).document.querySelector("svg.map-svg").getBoundingClientRect().height - was) > 100, small.height);
    const big = await fill();
    expect(big.height).toBeGreaterThan(small.height + 150);
    await f.waitForFunction(() => {
      const svg = (globalThis as any).document.querySelector("svg.map-svg"), r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
      return Math.abs(vb.width / vb.height - r.width / r.height) < 0.01;
    });
    expect(await fitted(f)).toEqual({ shape: true, inside: true });

    // Opening a box doesn't make the canvas taller: the map makes room for it inside.
    const box = buildMap(F03).nodes.findIndex((n) => (n.files?.length ?? 0) > 1 && n.tier !== "supabase");
    await f.click(`svg.map-svg g[data-node="${box}"]`, { position: { x: 12, y: 12 } });
    expect((await rect(f, "svg.map-svg")).height).toBeCloseTo(big.height, 0);
  });

  it("keeps the side panel beside the map at its own width; the map takes the rest", async () => {
    const { f } = await open(1920, 1080);
    await openALine(f);
    const svg = await rect(f, "svg.map-svg"), panel = await rect(f, ".map-panel"), card = await rect(f, ".map-card");
    expect(panel.width).toBeCloseTo(PANEL, 0);
    expect(panel.left).toBeGreaterThanOrEqual(svg.right + GAP - 1); // beside, not under
    expect(panel.right).toBeCloseTo(card.right - CARD_PAD, 0);
    expect(svg.width).toBeGreaterThan(card.width - 2 * CARD_PAD - PANEL - GAP - 2); // the map has all the rest
    expect(panel.top).toBeCloseTo(svg.top, 0);
    expect(panel.height).toBeCloseTo(svg.height, 0); // as tall as the canvas; it scrolls inside
    expect(await fitted(f)).toEqual({ shape: true, inside: true }); // fitted to what is left
  });

  it("still works in a narrow window: full width, a tall canvas, the panel under the map, nothing off the side", async () => {
    const { h, f } = await open(700, 900);
    const w = await win(f);
    expect(w.scroll).toBeLessThanOrEqual(w.w);
    expect((await rect(f, ".map-card")).width).toBeGreaterThan(w.w - 2 * GUTTER - 2);
    const canvas = await rect(f, ".map-stage > .map-scroll");
    expect(canvas.height).toBeGreaterThanOrEqual(FILL_MIN);
    expect(canvas.height).toBeCloseTo(w.h - 3 * TOP_BAR, 0); // the screen less the viewer's bar, which wraps here
    const before = await f.getAttribute("svg.map-svg", "viewBox");
    await f.click('.map-tool:text("Zoom in")');
    expect(await f.getAttribute("svg.map-svg", "viewBox")).not.toBe(before);
    await f.click('.map-tool:text("Fit")');
    await openALine(f);
    const panel = await rect(f, ".map-panel"), now = await rect(f, ".map-stage > .map-scroll");
    expect(panel.top).toBeGreaterThanOrEqual(now.bottom); // under the map
    expect(now.height).toBeCloseTo(canvas.height, 0); // the map keeps its height
    expect((await win(f)).scroll).toBeLessThanOrEqual(w.w);
    expect(h.console.filter((l) => l.startsWith("pageerror"))).toEqual([]);
  });

  it("gives the offline report the same full-width map, its other sections at the reading width", async () => {
    const page = await b.context.newPage();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.setContent(REPORT);
    const at = (q: string) => page.evaluate((s: string) => {
      const r = (globalThis as any).document.querySelector(s).getBoundingClientRect();
      return { left: r.left, width: r.width, height: r.height };
    }, q);
    const w = await page.evaluate(() => ({ w: (globalThis as any).document.documentElement.clientWidth, h: (globalThis as any).innerHeight, scroll: (globalThis as any).document.documentElement.scrollWidth }));
    expect(w.scroll).toBeLessThanOrEqual(w.w);
    expect((await at("#map .map-card")).width).toBeGreaterThan(w.w - 2 * GUTTER - 2);
    expect((await at(".top-bar-inner")).width).toBeGreaterThan(w.w - 2); // the bar lines up with the map
    expect((await at("#map .map-svg")).height).toBeLessThanOrEqual(w.h - TOP_BAR); // it fits on the screen
    for (const q of ["#attention", "#supabase", ".hero"]) {
      const r = await at(q);
      expect(r.width, q).toBeLessThanOrEqual(PAGE - 2 * GUTTER);
      expect(r.left, q).toBeCloseTo((w.w - r.width) / 2, 0);
    }
    await page.close();
  });
});
