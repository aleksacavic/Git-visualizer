// The landing page's graph (D-34): built from a real scan of the sample app (site/sample-repo, landing-sample.ts),
// with no box, line or finding the scan didn't make, escaped, the same on every build; then in Chromium at the
// production origin, under the site's own headers: the graph whole on the first screen at 1440 and 1920, its labels
// clear of each other and of the lines, its own drawing on a phone, the trace on hover and focus, the legend's
// switches, the graph on the page with no card and one short caption, the headline in one colour, the scan's sweep and pulses (none under reduced motion, paused off screen), and every part of the page
// shown without scrolling to it (the blank gaps of D-33's reveals). No console message, no request outside the page.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/web/build/build.ts";
import { sampleSnapshot, scanSample, showcase, type Showcase } from "../src/web/build/landing-sample.ts";
import { fillLanding } from "../src/web/build/site.ts";
import { heroGraph } from "../src/web/build/landing-graph.ts";
import { StaticSite, SITE } from "./helpers/static-site.ts";
import { tempDir } from "./helpers/repo.ts";
import { chromium, skipBrowser, type Browser } from "./helpers/viewer-browser.ts";

declare const document: any, getComputedStyle: any, window: any;

const dist = tempDir("undergit-hero-");
const read = (p: string) => readFileSync(join(dist, p), "utf8");
const g = showcase();

beforeAll(async () => {
  await buildSite(dist);
}, 180_000);
afterAll(() => rmSync(dist, { recursive: true, force: true }));

describe("the landing page's graph, as built (D-34)", () => {
  it("is a real scan of the sample app: every box and line is the map model's, none repeated, the same on every build", () => {
    expect(sampleSnapshot().source.repoName).toBe("acme-billing");
    for (const t of [0, 1, 2, 3, 4]) expect(g.nodes.some((n) => n.tier === t), `tier ${t}`).toBe(true);
    for (const k of ["imports", "data", "invokes"]) expect(g.edges.some((e) => e.kind === k), k).toBe(true);
    // Nothing invented, nothing doubled: the lines are the model's, as a multiset (a line drawn twice in place of
    // another fails), between the same two boxes, of the same kind and count (Codex BR-33).
    const key = (from: string, to: string, kind: string, count: number) => `${from}|${to}|${kind}|${count}`;
    expect(g.edges.map((e) => key(g.nodes[e.from]!.id, g.nodes[e.to]!.id, e.kind, e.count)).sort()).toEqual(g.model.edges.map((e) => key(e.from, e.to, e.kind, e.count)).sort());
    for (const n of g.nodes) expect(g.model.nodes.some((m) => m.id === n.id)).toBe(true);
    expect(new Set(g.nodes.map((n) => n.label)).size).toBe(g.nodes.length);
    // The finding it ends on is the scan's own, about the box it is drawn under.
    expect(g.finding).not.toBeNull();
    const own = sampleSnapshot().findings.filter((f) => f.ruleId === g.finding!.ruleId && f.status === g.finding!.status && f.title === g.finding!.title);
    expect(own.some((f) => f.refs.some((r) => r.type === "fact" && `supabase:${r.id}` === g.nodes[g.finding!.node]!.id))).toBe(true);
    // The same on every build: two scans of their own, neither the cached one, draw the same page.
    const [a, b] = [scanSample(), scanSample()];
    expect(a).not.toBe(sampleSnapshot());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(heroGraph(showcase(a)).figure.text).toBe(heroGraph(showcase(b)).figure.text);
    expect(heroGraph(showcase(a)).figure.text).toBe(heroGraph(g).figure.text);
  });

  it("draws in each SVG exactly the model's lines: the rendered ends and kinds, as a multiset (BR-43)", () => {
    const fig = heroGraph(g).figure.text;
    const decode = (t: string) => t.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
    const model = g.model.edges.map((e) => [g.model.nodes.find((n) => n.id === e.from)!.label, g.model.nodes.find((n) => n.id === e.to)!.label, e.kind].join(" | ")).sort();
    for (const id of ["hg", "hp"]) {
      const svg = new RegExp(`<svg[^>]*id="${id}"[\\s\\S]*?</svg>`).exec(fig)![0];
      // Each box by its rendered name, as the reader sees it; each line by the boxes it says it joins, and its kind.
      const names = new Map([...svg.matchAll(/<g class="g-node[^"]*" data-node="(\d+)"[\s\S]*?<text class="g-label"[^>]*>([^<]*)<\/text>/g)].map((m) => [m[1]!, decode(m[2]!)]));
      expect(names.size, id).toBe(g.nodes.length);
      const drawn = [...svg.matchAll(/<g class="g-edge[^"]*" data-line="\d+" data-from="(\d+)" data-to="(\d+)" data-kind="(\w+)"/g)].map((m) => [names.get(m[1]!), names.get(m[2]!), m[3]].join(" | ")).sort();
      expect(drawn, id).toEqual(model);
    }
  });

  it("draws each line from a port of the box its data-from names to a port of the box its data-to names, in each SVG (BR-51)", () => {
    const fig = heroGraph(g).figure.text;
    const num = (t: string) => Number(t);
    /** A path's first and last points, followed through its absolute commands (M, L, H, V, C, Q). */
    const endsOf = (d: string): [number[], number[]] => {
      const parts = [...d.matchAll(/([MLHVCQ])([^MLHVCQ]*)/g)];
      expect(parts.map((m) => m[0]).join(""), d).toBe(d.replace(/^\s+/, ""));
      let at = [NaN, NaN], first: number[] | null = null;
      for (const [, cmd, args] of parts) {
        const n = args!.trim().split(/[\s,]+/).map(Number);
        at = cmd === "H" ? [n[0]!, at[1]!] : cmd === "V" ? [at[0]!, n[0]!] : n.slice(-2);
        first ??= at;
      }
      return [first!, at];
    };
    for (const id of ["hg", "hp"]) {
      const svg = new RegExp(`<svg[^>]*id="${id}"[\\s\\S]*?</svg>`).exec(fig)![0];
      const boxes = new Map([...svg.matchAll(/<g class="g-node[^"]*" data-node="(\d+)"[\s\S]*?<rect class="g-box" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/g)]
        .map((m) => [m[1]!, { x: num(m[2]!), y: num(m[3]!), w: num(m[4]!), h: num(m[5]!) }]));
      expect(boxes.size, id).toBe(g.nodes.length);
      const lines = [...svg.matchAll(/<g class="g-edge[^"]*" data-line="(\d+)" data-from="(\d+)" data-to="(\d+)" data-kind="\w+"><path class="g-hit" d="([^"]*)"\/><path class="g-line" d="([^"]*)"/g)];
      expect(lines.length, id).toBe(g.edges.length);
      // A port: a point on the left or right side of the box (the wide drawing's sides; the phone's arcs leave and
      // reach each box on its right), within its height.
      const onSide = (p: number[], b: { x: number; y: number; w: number; h: number }) =>
        (Math.abs(p[0]! - b.x) < 0.11 || Math.abs(p[0]! - (b.x + b.w)) < 0.11) && p[1]! >= b.y - 0.11 && p[1]! <= b.y + b.h + 0.11;
      for (const [, line, from, to, hit, d] of lines) {
        expect(hit, `${id} line ${line}: its hit area follows it`).toBe(d);
        const [start, end] = endsOf(d!);
        expect(onSide(start, boxes.get(from!)!), `${id} line ${line} starts at ${start} on box ${from}`).toBe(true);
        expect(onSide(end, boxes.get(to!)!), `${id} line ${line} ends at ${end} on box ${to}`).toBe(true);
      }
    }
  });

  it("puts the graph in the hero under a short headline, labelled as a sample, with the same lines as a table", () => {
    const html = read("index.html");
    const hero = html.slice(html.indexOf('id="hero"'), html.indexOf('id="tour"'));
    expect(hero.indexOf("<h1")).toBeLessThan(hero.indexOf('<figure class="site-graph" id="hero-map"'));
    expect(hero).toContain('<svg class="site-graph-svg site-graph-wide" id="hg"');
    expect(hero).toContain('<svg class="site-graph-svg site-graph-phone" id="hp"');
    // One short caption, the app's name in the code's type; no "Sample" pill. The folders left out are named in the
    // text alternative (the table's caption), not under the graph.
    const caption = /<figcaption[^>]*id="hero-graph-caption"[^>]*>([\s\S]*?)<\/figcaption>/.exec(hero)?.[1] ?? "";
    expect(caption).toMatch(/^<code>acme-billing<\/code>, a made-up app, as UnderGit reads it/);
    expect(caption).not.toContain("apps/web/src");
    expect(hero).not.toMatch(/site-map-chip|>Sample</);
    expect(/<table[\s\S]*?<\/table>/.exec(hero)?.[0]).toContain("<code>apps/web/src</code>");
    expect(hero).toContain("as a table");
    expect((hero.match(/<tr><td>/g) ?? []).length).toBe(g.edges.length);
    expect(html.indexOf('id="hero-map"')).toBeLessThan(html.indexOf('id="covered"'));
  });

  it("escapes every text from the scan, and its script sets text only, fetches nothing and stays small", () => {
    // Hostile text in a box's name and detail reaches the page as text: no element, no attribute, no marker of its own.
    const hostile: Showcase = structuredClone(g);
    hostile.nodes[0]!.label = `<img src=x onerror=alert(1)>"'\`$&`;
    hostile.nodes[0]!.detail = "</text><script>alert(1)</script>";
    const page = fillLanding(readFileSync(join(import.meta.dirname, "..", "site", "pages", "landing.html"), "utf8"), hostile);
    expect(page).not.toMatch(/<img|<script|<!--hero-map-->/);
    expect(page).toContain(">&#60;img src=x onerror=alert(1)&#62;&#34;&#39;&#96;$&#38;</text>");
    expect(page).toContain(">&#60;/text&#62;&#60;script&#62;alert(1)&#60;/script&#62;</text>");
    const html = read("index.html");
    expect(html).not.toMatch(/<script>|<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=/i);
    expect(html).toContain('<script type="module" src="/site/hero.js"></script>');
    for (const p of ["privacy/index.html", "terms/index.html", "404.html"]) expect(read(p), p).not.toContain("/site/hero.js");
    const js = read("site/hero.js");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(js.length).toBeLessThan(16_000);
  });
});

describe.skipIf(skipBrowser("the landing page's graph"))("the landing page's graph in Chromium (D-34)", () => {
  let browser: Browser;
  let site: StaticSite;
  beforeAll(async () => {
    site = new StaticSite(dist);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(() => browser?.close());

  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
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
    await page.evaluate(() => document.fonts.ready); // measured in the page's own fonts
    return { context, page, console, requests, refused: () => site.refused.slice(from) };
  }

  /** Every text of a drawing and every box, in the window; and whether any line runs through a box not its own. */
  const measure = (page: any, svg: string) => page.evaluate((sel: string) => {
    const root = document.querySelector(sel);
    const rect = (el: any) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const texts = [...root.querySelectorAll("text")].map((t: any) => ({ text: t.textContent, ...rect(t) }));
    const boxes = [...root.querySelectorAll("g.g-node .g-box")].map((b: any) => ({ node: b.parentNode.getAttribute("data-node"), ...rect(b) }));
    const through: string[] = [];
    for (const e of root.querySelectorAll("g.g-edge")) {
      const line = e.querySelector(".g-line"), m = line.getScreenCTM(), len = line.getTotalLength();
      const ends = [e.getAttribute("data-from"), e.getAttribute("data-to")];
      for (let s = 0; s <= len; s += 4) {
        const p = line.getPointAtLength(s), x = p.x * m.a + m.e, y = p.y * m.d + m.f;
        for (const b of boxes) if (!ends.includes(b.node) && x > b.x + 1 && x < b.x + b.w - 1 && y > b.y + 1 && y < b.y + b.h - 1) through.push(`${e.getAttribute("data-line")} in ${b.node}`);
      }
    }
    const callout = root.querySelector(".g-callout-box");
    return { texts, boxes, through: [...new Set(through)], callout: callout ? rect(callout) : null, svg: rect(root) };
  }, svg);
  const overlaps = (rs: { text?: string; x: number; y: number; w: number; h: number }[]) => {
    const out: string[] = [];
    for (let i = 0; i < rs.length; i++)
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]!, b = rs[j]!;
        if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) out.push(`${a.text} / ${b.text}`);
      }
    return out;
  };

  for (const [w, h] of [[1440, 900], [1920, 1080]] as const)
    it(`holds the whole graph on the first screen at ${w}×${h}, nothing loaded from outside the page`, async () => {
      const { context, page, console, requests, refused } = await open({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
      const svg = await page.locator("#hg").boundingBox();
      expect(svg.y).toBeGreaterThan(0);
      expect(svg.y + svg.height).toBeLessThanOrEqual(h);
      expect(svg.width).toBeGreaterThan(w * 0.6);
      expect(await page.locator("#hp").isVisible()).toBe(false);
      expect(await page.locator("#hg g.g-node").count()).toBe(g.nodes.length);
      expect(await page.locator("#hg g.g-edge").count()).toBe(g.edges.length);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
      expect(requests.every((u) => u.startsWith(`${SITE}/`)), requests.join("\n")).toBe(true);
      expect(console).toEqual([]);
      expect(refused()).toEqual([]);
      await context.close();
    });

  it("sits on the page itself: no card, no framed panel, and one short caption line under it", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const framed = await page.evaluate(() => [...document.querySelectorAll("#hero-map, #hero-map *:not(svg *)")].filter((el: any) => {
      const s = getComputedStyle(el);
      return s.backgroundColor !== "rgba(0, 0, 0, 0)" && !el.matches("button, button *, .swatch, code, .site-graph-readout") || s.boxShadow !== "none" || (parseFloat(s.borderTopWidth) > 0 && !el.matches("button, details *"));
    }).map((el: any) => el.className || el.tagName));
    expect(framed).toEqual([]);
    const card = await page.locator("#hero-map").boundingBox();
    expect(card.width).toBeGreaterThan(1440 * 0.9);
    const caption = await page.evaluate(() => {
      const c = document.querySelector("#hero-graph-caption");
      return { text: c.textContent.trim(), height: c.getBoundingClientRect().height, line: parseFloat(getComputedStyle(c).lineHeight) };
    });
    expect(caption.text).toMatch(/^acme-billing, a made-up app, as UnderGit reads it/);
    expect(caption.height).toBeLessThan(caption.line * 1.5); // one line
    expect(console).toEqual([]);
    await context.close();
  });

  it("sets the headline in one colour, without an underline, a step under the display size it had", async () => {
    const { context, page } = await open({ reducedMotion: "reduce" });
    const h = await page.evaluate(() => {
      const h1 = document.querySelector("#hero-title");
      const all = [h1, ...h1.querySelectorAll("*")];
      return { colours: [...new Set(all.map((e: any) => getComputedStyle(e).color))], lines: [...new Set(all.map((e: any) => getComputedStyle(e).textDecorationLine))], size: parseFloat(getComputedStyle(h1).fontSize) };
    });
    expect(h.colours).toHaveLength(1);
    expect(h.lines).toEqual(["none"]);
    expect(h.size).toBeLessThan(56);
    await context.close();
  });

  it("keeps every label clear of the others and of the lines, and inside its box", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const m = await measure(page, "#hg");
    expect(overlaps(m.texts)).toEqual([]);
    expect(overlaps(m.boxes.map((b: any) => ({ text: b.node, ...b })).concat(m.callout ? [{ text: "callout", ...m.callout }] : []))).toEqual([]);
    expect(m.through).toEqual([]);
    for (const t of m.texts) expect(t.x + t.w, t.text).toBeLessThanOrEqual(m.svg.x + m.svg.w + 1);
    const labels = await page.evaluate(() => [...document.querySelectorAll("#hg g.g-node")].map((n: any) => {
      const b = n.querySelector(".g-box").getBoundingClientRect(), l = n.querySelector(".g-label").getBoundingClientRect(), d = n.querySelector(".g-detail").getBoundingClientRect();
      return { name: n.querySelector(".g-label").textContent, inside: l.right <= b.right && d.right <= b.right && l.top >= b.top && d.bottom <= b.bottom };
    }));
    for (const l of labels) expect(l.inside, l.name).toBe(true);
    expect(console).toEqual([]);
    await context.close();
  });

  it("has a drawing of its own on a phone: top to bottom, at a readable size, its labels clear, no sideways scroll", async () => {
    const { context, page, console, refused } = await open({ ...PHONE, reducedMotion: "reduce" });
    expect(await page.locator("#hg").isVisible()).toBe(false);
    expect(await page.locator("#hp").isVisible()).toBe(true);
    const size = await page.evaluate(() => {
      const svg = document.querySelector("#hp"), label = svg.querySelector(".g-label");
      return { drawn: svg.getBoundingClientRect().width, own: svg.viewBox.baseVal.width, text: label.getBoundingClientRect().height, page: document.documentElement.scrollWidth };
    });
    expect(size.drawn / size.own).toBeGreaterThan(0.95); // one unit is about a pixel: the text at its own size
    expect(size.text).toBeGreaterThanOrEqual(11);
    expect(size.page).toBeLessThanOrEqual(390);
    const m = await measure(page, "#hp");
    expect(overlaps(m.texts)).toEqual([]);
    expect(m.through).toEqual([]);
    expect(console).toEqual([]);
    expect(refused()).toEqual([]);
    await context.close();
  });

  it("traces a box's lines and steps the rest back, on hover, on keyboard focus and when pressed", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    const n = g.finding!.node;
    const mine = g.edges.filter((e) => e.from === n || e.to === n).length;
    const state = () => page.evaluate(() => ({
      tracing: document.querySelector("#hg").classList.contains("is-tracing"),
      lit: document.querySelectorAll("#hg g.g-edge.is-lit").length,
      box: document.querySelector("#hg g.g-node.is-lit")?.getAttribute("data-node") ?? null,
      readout: document.querySelector("#hg-readout").textContent,
    }));
    await page.hover(`#hg g[data-node="${n}"]`);
    const on = await state();
    expect(on).toMatchObject({ tracing: true, lit: mine, box: String(n) });
    expect(on.readout).toBe(g.data.nodes[n]);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#hg g.g-edge:not(.is-lit)")).opacity)).not.toBe("1");
    await page.mouse.move(2, 2);
    expect((await state()).tracing).toBe(false);
    await page.focus(`#hg g[data-node="${n}"]`);
    expect(await state()).toMatchObject({ tracing: true, lit: mine, box: String(n) });
    await page.keyboard.press("Enter");
    expect(await page.getAttribute(`#hg g[data-node="${n}"]`, "aria-pressed")).toBe("true");
    await page.mouse.move(2, 2);
    expect((await state()).tracing).toBe(true); // pressed, it stays traced
    await page.keyboard.press("Escape");
    expect(await page.getAttribute(`#hg g[data-node="${n}"]`, "aria-pressed")).toBe("false");
    expect((await state()).tracing).toBe(false);
    expect(console).toEqual([]);
    await context.close();
  });

  // Every switch, in both drawings, on both layouts (Codex BR-33: the test before worked the imports switch only, and
  // checked a class on the hidden drawing).
  for (const [name, options] of [["wide", {}], ["phone", PHONE]] as const)
    it(`shows or hides each kind of line from its own switch, in both drawings, on the ${name} layout`, async () => {
      const { context, page, console } = await open({ ...options, reducedMotion: "reduce" });
      const shown = (svg: string, kind: string) => page.evaluate(([s, k]: string[]) => [...document.querySelectorAll(`${s} g.g-edge.g-k-${k}`)].filter((e: any) => getComputedStyle(e).display !== "none").length, [svg, kind]);
      const count = (k: string) => g.edges.filter((e) => e.kind === k).length;
      for (const kind of ["imports", "data", "invokes"]) {
        const button = `#hero-map .site-legend-item[data-kind="${kind}"]`;
        await page.click(button);
        expect(await page.getAttribute(button, "aria-pressed")).toBe("false");
        for (const svg of ["#hg", "#hp"]) {
          expect(await shown(svg, kind), `${svg} ${kind}`).toBe(0);
          for (const other of ["imports", "data", "invokes"].filter((k) => k !== kind)) expect(await shown(svg, other), `${svg} ${other}`).toBe(count(other));
        }
        await page.click(button);
        for (const svg of ["#hg", "#hp"]) expect(await shown(svg, kind)).toBe(count(kind));
      }
      expect(console).toEqual([]);
      await context.close();
    });

  it("under reduced motion, shows the finished graph at once: every line drawn, the finding shown, nothing moving", async () => {
    const { context, page, console } = await open({ reducedMotion: "reduce" });
    await page.waitForTimeout(400);
    const s = await page.evaluate(() => ({
      animations: document.getAnimations().length,
      pulses: document.querySelectorAll("#hero-map .g-pulse").length,
      dashed: [...document.querySelectorAll("#hg .g-line")].filter((l: any) => getComputedStyle(l).strokeDasharray !== "none").length,
      callout: getComputedStyle(document.querySelector("#hg .g-callout")).opacity,
      scanning: document.querySelector("#hg").classList.contains("is-scanning"),
      dim: [...document.querySelectorAll("#hg g.g-edge, #hg g.g-node")].filter((e: any) => getComputedStyle(e).opacity !== "1").length,
    }));
    expect(s).toEqual({ animations: 0, pulses: 0, dashed: 0, callout: "1", scanning: false, dim: 0 });
    expect(console).toEqual([]);
    await context.close();
  });

  it("sweeps a scan across the columns, ends on the finding, then sends pulses along the lines; paused off screen", async () => {
    const { context, page, console } = await open();
    await page.waitForFunction(() => document.querySelector("#hg").classList.contains("is-scanning"), null, { timeout: 5_000 });
    await page.waitForFunction(() => document.querySelectorAll("#hg .g-tier.is-scanned").length === 5, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll("#hg .g-pulse").length > 0, null, { timeout: 10_000 });
    const running = () => page.evaluate(() => document.getAnimations().filter((a: any) => a.effect?.target?.closest?.("#hero-map") && a.playState === "running").length);
    expect(await running()).toBeGreaterThan(0);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#hg .g-callout")).opacity)).toBe("1");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForFunction(() => document.getAnimations().filter((a: any) => a.effect?.target?.closest?.("#hero-map")).every((a: any) => a.playState !== "running"), null, { timeout: 5_000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => document.getAnimations().some((a: any) => a.effect?.target?.closest?.("#hero-map") && a.playState === "running"), null, { timeout: 5_000 });
    expect(console).toEqual([]);
    await context.close();
  });

  // D-33 hid every part below the first screen until it was scrolled to, so a page printed, captured whole or read
  // by a tool that doesn't scroll had blank gaps where its sections were (seen on a phone, 2026-12-17).
  it("shows every part of the page without waiting to be scrolled to", async () => {
    for (const options of [PHONE, {}]) {
      const { context, page, console } = await open(options);
      await page.waitForTimeout(300);
      const hidden = await page.evaluate(() => [...document.querySelectorAll(".site-section-head, .site-cover, .site-coming li, .site-steps li, .site-flow, .site-cta")]
        .filter((p: any) => p.classList.contains("site-hidden") || getComputedStyle(p).opacity !== "1")
        .map((p: any) => p.textContent.trim().slice(0, 40)));
      expect(hidden).toEqual([]);
      expect(console).toEqual([]);
      await context.close();
    }
  });
});
