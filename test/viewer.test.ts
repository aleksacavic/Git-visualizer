// The viewer in Chromium under production-equivalent headers (docs/architecture.md §7, §10; §12 step C): built as
// `npm run build` builds it, served at the site's origin with dist/_headers applied, shown through the app's frame
// code in a stand-in app page under the app's planned CSP. Every fixture's report and comparison render with no CSP
// violation, no console message and no request but the viewer's own document; the tabs, the slider, the map, search,
// a page per thing and "Copy as a prompt" work. Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1 (helpers/chromium.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { compareSnapshots } from "../src/core/compare/compare.ts";
import type { Snapshot } from "../src/core/schema.ts";
import { inlineContents } from "../src/web/build/viewer.ts";
import { buildMap } from "../src/report/draw-map.ts";
import { actionOf, apply, emptyState, isolate, modelFor } from "../src/web/viewer/map-view.ts";
import { SITE } from "./helpers/static-site.ts";
import { GOLDEN, readSnapshot } from "./helpers/hostile-snapshot.ts";
import { ViewerBrowser, chromium, skipBrowser, waitFor, type Host } from "./helpers/viewer-browser.ts";

const fixtures = readdirSync(GOLDEN).filter((d) => d.startsWith("fixture-"));
/** Every snapshot recorded from the fixtures, and every recorded pair of compared snapshots. */
const reports = fixtures.flatMap((d) => readdirSync(join(GOLDEN, d)).filter((v) => existsSync(join(GOLDEN, d, v, "snapshot.json"))).map((v) => `${d}/${v}/snapshot.json`));
const pairs = fixtures.flatMap((d) => readdirSync(join(GOLDEN, d)).filter((v) => existsSync(join(GOLDEN, d, v, "a.snapshot.json"))).map((v) => `${d}/${v}/`));
const attentionOf = (s: Snapshot) => s.findings.filter((f) => ["fail", "warn", "unknown"].includes(f.status)).length;
const APP_FILES = new Set([`${SITE}/app/`, `${SITE}/app/host.js`, `${SITE}/app/host.css`]);

describe.skipIf(skipBrowser("the viewer"))("the viewer in Chromium, under its production headers", () => {
  const b = new ViewerBrowser();
  beforeAll(() => b.start(), 120_000);
  afterAll(() => b.stop());

  /** The requests since `from` were the app's files and the viewer's document, and nothing was refused. */
  const onlyTheViewer = (from: number) => {
    const urls = b.site.served.slice(from).map((s) => s.url.replace(/#.*$/, ""));
    expect(urls.filter((u) => !APP_FILES.has(u) && u !== `${SITE}/viewer/`)).toEqual([]);
    expect(b.site.refused).toEqual([]);
  };

  it("is one file whose response sandboxes it and allows only its own inline script and style, by hash", async () => {
    const h = await b.host();
    const res = await h.page.goto(`${SITE}/viewer/`);
    const csp: string = res.headers()["content-security-policy"];
    const body: string = await res.text();
    const { scripts, styles } = inlineContents(body);
    const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
    expect(csp.startsWith("sandbox allow-scripts;")).toBe(true);
    for (const part of ["default-src 'none'", `script-src ${scripts.map(hash).join(" ")}`, `style-src ${styles.map(hash).join(" ")}`, "img-src data:", "font-src data:",
      "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors https://undergit.pages.dev"])
      expect(csp.split("; ")).toContain(part);
    expect(csp).not.toMatch(/unsafe|\*|http:/);
    expect(scripts).toHaveLength(2);
    const markup = body.replace(/<(script|style)>[\s\S]*?<\/\1>/g, "");
    expect(markup).not.toMatch(/<(link|img|iframe|object|embed|base|form)\b|\bsrc=|\bhref=/);
    expect(styles[0]).not.toMatch(/url\((?!'data:)/);
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    // Nothing else is served under /viewer/, and its other spellings redirect to it.
    expect(b.site.respond("/viewer/other.html").status).toBe(404);
    expect(b.site.respond("/viewer/index.html")).toMatchObject({ status: 308, headers: { location: "/viewer/" } });
    expect(b.site.respond("/viewer")).toMatchObject({ status: 308, headers: { location: "/viewer/" } });
    await h.page.close();
  });

  it("opened directly, it is still sandboxed: an opaque origin, no storage or cookies, and only a notice", async () => {
    const h = await b.host();
    await h.page.goto(`${SITE}/viewer/#c=${"a".repeat(43)}`);
    const r = await h.page.evaluate(() => {
      const t = (f: () => unknown) => { try { f(); return "allowed"; } catch { return "blocked"; } };
      const d = (globalThis as any).document;
      return { origin: (globalThis as any).origin, storage: t(() => (globalThis as any).localStorage.length), cookie: t(() => d.cookie), text: d.body.innerText };
    });
    expect(r).toEqual({ origin: "null", storage: "blocked", cookie: "blocked", text: "This page shows an UnderGit report inside UnderGit only." });
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("renders every fixture's report, with no CSP violation, console message or request of its own", async () => {
    const h = await b.host();
    const from = b.site.served.length;
    for (const [i, rel] of reports.entries()) {
      const s = readSnapshot(rel);
      await h.show({ kind: "report", snapshot: s, previous: null, tab: null });
      await waitFor(h, "shown", i + 1);
      const f = await h.frame();
      const seen = await f.evaluate(() => {
        const d = (globalThis as any).document;
        return {
          title: d.querySelector("h1")?.textContent, cards: d.querySelectorAll('[data-panel="overview"] #attention .finding').length,
          tabs: [...d.querySelectorAll("[data-tab]")].map((t: any) => t.dataset.tab), shown: [...d.querySelectorAll("[data-panel]")].filter((p: any) => !p.hidden).map((p: any) => p.dataset.panel),
          fonts: d.fonts.status, scheme: d.documentElement.dataset.scheme,
        };
      });
      expect(seen, rel).toEqual({ title: s.source.repoName, cards: attentionOf(s), tabs: ["overview", "map", "supabase", "code", "files"], shown: ["overview"], fonts: "loaded", scheme: "light" });
    }
    expect((await h.events()).filter((e) => e === "sent")).toHaveLength(reports.length);
    expect(h.console).toEqual([]);
    onlyTheViewer(from);
    await h.page.close();
  });

  it("renders every fixture's comparison, the recorded pairs and each fixture against itself", async () => {
    const h = await b.host();
    const from = b.site.served.length;
    const cases: [Snapshot, Snapshot, string][] = [
      ...pairs.map((p) => [readSnapshot(`${p}a.snapshot.json`), readSnapshot(`${p}b.snapshot.json`), p] as [Snapshot, Snapshot, string]),
      ...reports.filter((r) => r.includes("/commit/")).map((r) => [readSnapshot(r), readSnapshot(r), r] as [Snapshot, Snapshot, string]),
    ];
    for (const [i, [a, bb, name]] of cases.entries()) {
      await h.show({ kind: "compare", a, b: bb, tab: null });
      await waitFor(h, "shown", i + 1);
      const c = compareSnapshots(a, bb);
      const g = c.findings;
      const seen = await (await h.frame()).evaluate(() => {
        const d = (globalThis as any).document;
        return { title: d.querySelector("h1")?.textContent, banner: d.querySelector(".banner")?.className, cards: d.querySelectorAll("#findings .finding").length,
          tabs: [...d.querySelectorAll("[data-tab]")].map((t: any) => t.dataset.tab) };
      });
      expect(seen, name).toEqual({ title: bb.source.repoName, banner: `banner banner-${c.compatibility.level}`, cards: g.new.length + g.changed.length + g.resolved.length + g.noLongerDetected.length,
        tabs: ["overview", "changes", "files"] });
    }
    // The slider applies one value to both sides: the same snapshot twice still differs in nothing.
    const six = readSnapshot("fixture-06-import-graph/commit/snapshot.json");
    await h.show({ kind: "compare", a: six, b: six, tab: null });
    await waitFor(h, "shown", cases.length + 1);
    const f = await h.frame();
    await f.fill(".slider-input", "10");
    await f.waitForFunction(() => (globalThis as any).document.querySelector(".slider-value").textContent === "10 lines");
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("#findings .finding").length)).toBe(0);
    expect(h.console).toEqual([]);
    onlyTheViewer(from);
    await h.page.close();
  });

  it("works: tabs in the fragment and mirrored, folding, the slider, the map, search, pages and Copy as a prompt", async () => {
    const h: Host = await b.host();
    const s = readSnapshot("fixture-06-import-graph/commit/snapshot.json");
    await h.show({ kind: "report", snapshot: s, previous: readSnapshot("fixture-07-two-versions/v1/snapshot.json"), tab: "map" });
    await waitFor(h, "shown");
    const f = await h.frame();
    const panel = () => f.evaluate(() => [...(globalThis as any).document.querySelectorAll("[data-panel]")].filter((p: any) => !p.hidden).map((p: any) => p.dataset.panel)[0]);
    expect(await panel()).toBe("map");
    expect(new URL(f.url()).hash).toBe("#map");
    await f.click('[data-tab="supabase"]');
    expect(await panel()).toBe("supabase");
    expect(new URL(f.url()).hash).toBe("#supabase");
    await h.page.waitForFunction(() => (globalThis as any).host.tabs.length === 1); // over the channel, so a moment later
    expect(await h.page.evaluate(() => (globalThis as any).host.tabs)).toEqual(["supabase"]);
    await h.page.evaluate(() => (globalThis as any).host.setTab("code"));
    await f.waitForFunction(() => (globalThis as any).location.hash === "#code");
    expect(await h.page.evaluate(() => (globalThis as any).host.tabs)).toEqual(["supabase"]); // the app's own choice isn't echoed

    // Sections fold; their headings carry counts.
    await f.click('[data-tab="overview"]');
    const attention = () => f.evaluate(() => (globalThis as any).document.querySelectorAll("#attention .finding").length);
    const before = await attention();
    expect(before).toBe(attentionOf(s));
    expect(await f.textContent("#attention .count")).toBe(String(before));
    await f.click("#attention .section-toggle");
    expect(await f.getAttribute("#attention .section-toggle", "aria-expanded")).toBe("false");
    expect(await f.isHidden("#attention .section-body")).toBe(true);
    await f.click("#attention .section-toggle");

    // The slider recomputes LARGE-FILE with the core's rule.
    await f.fill(".slider-input", "10");
    await f.waitForFunction((n: number) => (globalThis as any).document.querySelectorAll("#attention .finding").length > n, before);
    const at50 = s.inventory.filter((x) => x.category === "source" && ["ts", "tsx", "js", "jsx"].includes(x.language) && x.lines > 10).length;
    expect(await attention()).toBe(s.findings.filter((x) => x.ruleId !== "LARGE-FILE").length + at50);
    expect(await f.textContent(".slider-value")).toBe("10 lines");
    await f.fill(".slider-input", "2000");
    await f.waitForFunction((n: number) => (globalThis as any).document.querySelectorAll("#attention .finding").length === n, s.findings.filter((x) => x.ruleId !== "LARGE-FILE").length);
    expect(await f.isVisible("#since")).toBe(true);

    // The map: zoom, Fit, hover lights a box's arrows, its small files button opens what's behind the box (the
    // test below works the rest of the map).
    await f.click('[data-tab="map"]');
    const box = 'svg.map-svg [data-node="0"]';
    const viewBox = () => f.getAttribute("svg.map-svg", "viewBox");
    const home = await viewBox();
    await f.click('.map-tool:text("Zoom in")');
    expect(await viewBox()).not.toBe(home);
    await f.click('.map-tool:text("Fit")');
    expect(await viewBox()).toBe(home);
    await f.hover(box);
    expect(await f.evaluate(() => (globalThis as any).document.querySelector("svg.map-svg").classList.contains("map-focus"))).toBe(true);
    const lit = await f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-edge.map-lit")].every((g: any) => g.dataset.from === "0" || g.dataset.to === "0"));
    expect(lit).toBe(true);
    await f.click('svg.map-svg [data-files="0"]');
    expect(await panel()).toBe("page");
    expect(await f.textContent('[data-panel="page"] h2')).toBeTruthy();
    await f.click('[data-panel="page"] .back');
    expect(await panel()).toBe("map");

    // Search (outside the map), then a file's page, then a page it links to.
    await f.click('[data-tab="files"]');
    const file = s.inventory.find((x) => s.relationships.some((r) => r.kind === "imports" && r.from.type === "file" && r.from.path === x.path && r.to?.type === "file"))!;
    await f.fill(".search-input", file.path);
    await f.click(".search-result");
    expect(await panel()).toBe("page");
    expect(await f.textContent('[data-panel="page"] h2')).toBe(file.path);
    await f.click('[data-panel="page"] .link-button');
    expect(await f.textContent('[data-panel="page"] .eyebrow')).toBe("File");

    // Copy as a prompt: after a click inside the viewer, the app gets the text over the channel.
    await f.click('[data-tab="overview"]');
    await f.click("#attention .finding summary");
    await f.click("#attention .copy-prompt");
    await f.waitForFunction(() => (globalThis as any).document.querySelector("#attention .copy-status").textContent === "Copied.");
    const copies: string[] = await h.page.evaluate(() => (globalThis as any).host.copies);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toContain("BEGIN TEXT FROM THE REPOSITORY");
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("keeps the visitor in the map: a click opens a box out in place, isolates, full screen, the files button, keys", async () => {
    const h: Host = await b.host();
    const from = b.site.served.length;
    const s = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");
    await h.show({ kind: "report", snapshot: s, previous: null, tab: "map" });
    await waitFor(h, "shown");
    const f = await h.frame();
    const panel = () => f.evaluate(() => [...(globalThis as any).document.querySelectorAll("[data-panel]")].filter((p: any) => !p.hidden).map((p: any) => p.dataset.panel)[0]);
    const seen = () => f.evaluate(() => {
      const doc = (globalThis as any).document;
      return {
        boxes: doc.querySelectorAll("svg.map-svg g[data-node]").length,
        inside: doc.querySelectorAll("svg.map-svg .map-node-inside").length,
        open: [...doc.querySelectorAll('svg.map-svg g[aria-expanded="true"] .map-node-label')].map((t: any) => t.textContent),
      };
    });
    const indexOf = (id: string, m = buildMap(s)) => m.nodes.findIndex((n) => n.id === id);
    const base = buildMap(s);
    const shared = base.nodes.find((n) => n.id === "shared:lib")!;
    const opened = modelFor(s, apply(emptyState(), actionOf(shared)));
    expect(await seen()).toEqual({ boxes: base.nodes.length, inside: 0, open: [] });

    // A click opens the box out on the map, in place, and the boxes glide to their places; a second click closes it.
    await f.click(`svg.map-svg g[data-node="${indexOf(shared.id)}"]`);
    expect(await panel()).toBe("map");
    expect(await seen()).toEqual({ boxes: opened.nodes.length, inside: shared.files!.length, open: [shared.label] });
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg [transform]").length)).toBeGreaterThan(0);
    await f.waitForFunction(() => (globalThis as any).document.querySelectorAll("svg.map-svg [transform], svg.map-svg [opacity]").length === 0);
    const labels = await f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg .map-node-inside .map-node-label")].map((t: any) => t.textContent).sort());
    expect(labels).toEqual(opened.nodes.filter((n) => n.group === shared.id).map((n) => n.label.split("/").at(-1)).sort());

    // The open box's lines leave bundled from its edge; pointing at a file in it lights that file's own lines (the
    // bundles it is part of, each with that file's count) and steps the rest back; moving away brings the bundles back.
    const kids = opened.nodes.filter((n) => n.group === shared.id);
    const own = (id: string) => opened.detail!.filter((e) => e.from === id || e.to === id);
    const kid = kids.reduce((a, b) => (own(b.id).length > own(a.id).length ? b : a));
    expect(own(kid.id).length).toBeGreaterThan(0);
    const top = (id: string) => indexOf(opened.nodes.find((n) => n.id === id)!.group ?? id, opened);
    const want = [...new Set(own(kid.id).map((e) => [top(e.from), top(e.to)].sort((x, y) => x - y).join("-") + e.kind))].sort();
    const lit = () => f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-edge.map-lit")]
      .map((g: any) => [Number(g.dataset.from), Number(g.dataset.to)].sort((x, y) => x - y).join("-") + g.getAttribute("class").match(/map-edge-([a-z]+)/)[1]).sort());
    await h.page.mouse.move(1, 1);
    expect(await lit()).toEqual([]);
    await f.hover(`svg.map-svg g[data-node="${indexOf(kid.id, opened)}"] rect`);
    expect(await lit()).toEqual(want);
    const shown = () => f.evaluate((i: number) => {
      const doc = (globalThis as any).document, r = doc.querySelector(`svg.map-svg g[data-node="${i}"] rect`).getBBox();
      return [...doc.querySelectorAll("svg.map-svg .map-own")].filter((p: any) => (globalThis as any).getComputedStyle(p).display !== "none").map((p: any) => {
        const a = p.getPointAtLength(0), b = p.getPointAtLength(p.getTotalLength());
        const on = (q: any) => (Math.abs(q.x - r.x - r.width) <= 1 || Math.abs(q.x - r.x) <= 1) && q.y > r.y && q.y < r.y + r.height;
        return on(a) || on(b);
      });
    }, indexOf(kid.id, opened));
    expect(await shown()).toEqual(own(kid.id).map(() => true)); // each of its lines, from its own card
    expect(await f.evaluate(() => (globalThis as any).document.querySelector("svg.map-svg").classList.contains("map-focus"))).toBe(true);
    await h.page.mouse.move(1, 1);
    expect(await lit()).toEqual([]);
    expect(await shown()).toEqual([]);
    await f.click(`svg.map-svg g[data-node="${indexOf(shared.id, opened)}"]`, { position: { x: 12, y: 12 } }); // its header
    expect(await seen()).toEqual({ boxes: base.nodes.length, inside: 0, open: [] });

    // The files button, the smallest control on the box, opens its page; the box's own click never does.
    const server = base.nodes.find((n) => n.id === "server:app")!;
    await f.click(`svg.map-svg [data-files="${indexOf(server.id)}"]`);
    expect(await panel()).toBe("page");
    expect(await f.textContent('[data-panel="page"] h2')).toBe(server.label);
    await f.click('[data-panel="page"] .back');
    expect(await panel()).toBe("map");
    const sizes = await f.evaluate(() => [...(globalThis as any).document.querySelector('svg.map-svg g[data-node="0"]').parentElement.children].map((c: any) => c.getBBox().width * c.getBBox().height));
    expect(Math.min(...sizes)).toBe(sizes.at(-1)); // the files button is the item's smallest part

    // Isolating: only the box and what it connects to, then "Show all"; Shift+click isolates too.
    const iso = isolate(base, new Set([server.id]));
    await f.click(`svg.map-svg [data-isolate="${indexOf(server.id)}"]`);
    expect((await seen()).boxes).toBe(iso.nodes.length);
    expect(await f.isVisible(".map-iso")).toBe(true);
    expect(await f.textContent(".map-iso-text")).toContain(server.label);
    expect(await f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-tier-note")].some((t: any) => t.textContent.includes("none connected")))).toBe(true);
    await f.click('.map-tool:text("Show all")');
    expect((await seen()).boxes).toBe(base.nodes.length);
    expect(await f.isHidden(".map-iso")).toBe(true);
    await f.click(`svg.map-svg g[data-node="${indexOf(server.id)}"]`, { modifiers: ["Shift"] });
    expect((await seen()).boxes).toBe(iso.nodes.length);
    await f.click('.map-tool:text("Show all")');

    // The keys: Enter opens and closes, I isolates, Escape shows all, Tab reaches the box's two buttons.
    await f.focus(`svg.map-svg g[data-node="${indexOf(shared.id)}"]`);
    await f.press(`svg.map-svg g[data-node="${indexOf(shared.id)}"]`, "Enter");
    expect((await seen()).open).toEqual([shared.label]);
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.getAttribute("aria-expanded"))).toBe("true"); // focus follows the box
    await h.page.keyboard.press("Enter");
    expect((await seen()).open).toEqual([]);
    await h.page.keyboard.press("i");
    expect((await seen()).boxes).toBe(isolate(base, new Set([shared.id])).nodes.length);
    await h.page.keyboard.press("Escape");
    expect((await seen()).boxes).toBe(base.nodes.length);
    await f.focus(`svg.map-svg g[data-node="${indexOf(server.id)}"]`);
    await h.page.keyboard.press("Tab");
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.getAttribute("data-isolate"))).toBe(String(indexOf(server.id)));
    await h.page.keyboard.press("Tab");
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.getAttribute("data-files"))).toBe(String(indexOf(server.id)));
    await h.page.keyboard.press("Enter");
    expect(await panel()).toBe("page");
    await f.click('[data-panel="page"] .back');

    // Full screen (the frame may not use the Fullscreen API: the map takes the frame's whole window), Escape leaves.
    await f.click('.map-tool:text("Full screen")');
    const box = () => f.evaluate(() => {
      const r = (globalThis as any).document.querySelector(".map-card").getBoundingClientRect();
      return { full: (globalThis as any).document.querySelector(".map-card").classList.contains("map-full"), w: r.width, h: r.height, x: r.x, y: r.y, ww: (globalThis as any).innerWidth, wh: (globalThis as any).innerHeight };
    });
    const full = await box();
    expect(full).toMatchObject({ full: true, x: 0, y: 0, w: full.ww, h: full.wh });
    const before = await f.getAttribute("svg.map-svg", "viewBox");
    await f.dispatchEvent("svg.map-svg", "wheel", { deltaY: -100, clientX: 400, clientY: 400 });
    expect(await f.getAttribute("svg.map-svg", "viewBox")).not.toBe(before); // in full screen the wheel zooms
    await f.click('.map-tool:text("Fit")');
    await f.click("svg.map-svg .map-tier");
    await h.page.keyboard.press("Escape");
    expect((await box()).full).toBe(false);

    // Search on the map shows the thing there: its folder opens and the file is marked.
    const file = base.nodes.find((n) => n.id === "browser:lib")!.files![0]!;
    await f.fill(".search-input", file);
    await f.click(".search-result");
    expect(await panel()).toBe("map");
    expect(await f.evaluate(() => (globalThis as any).document.querySelector("svg.map-svg .map-found title").textContent)).toBe(file);

    expect(h.console).toEqual([]);
    onlyTheViewer(from);
    await h.page.close();
  });

  it("moves nothing under reduced motion", async () => {
    const h: Host = await b.host();
    await h.page.emulateMedia({ reducedMotion: "reduce" });
    const s = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");
    await h.show({ kind: "report", snapshot: s, previous: null, tab: "map" });
    await waitFor(h, "shown");
    const f = await h.frame();
    await f.click(`svg.map-svg g[data-node="${buildMap(s).nodes.findIndex((n) => n.id === "shared:lib")}"]`);
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg .map-node-inside").length)).toBeGreaterThan(0);
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg [transform], svg.map-svg [opacity]").length)).toBe(0);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("shows a report's own findings at its own threshold, whatever the previous scan was made with (audit P6-1)", async () => {
    const h = await b.host();
    const at400 = readSnapshot("synthetic-size-limit/default/snapshot.json");
    const at10 = readSnapshot("synthetic-size-limit/large-file-lines-10/snapshot.json");
    // A snapshot made at a threshold its findings don't reveal (fixture 06 as if scanned with --large-file-lines 1000).
    const six = readSnapshot("fixture-06-import-graph/commit/snapshot.json");
    const unknown = { ...six, findings: six.findings.filter((x) => x.ruleId !== "LARGE-FILE") };
    const cases: [Snapshot, Snapshot | null, string][] = [[at400, at10, "400 lines"], [at10, at400, "10 lines"], [unknown, null, "400 lines"], [unknown, six, "400 lines"]];
    for (const [i, [s, previous, slider]] of cases.entries()) {
      await h.show({ kind: "report", snapshot: s, previous, tab: null });
      await waitFor(h, "shown", i + 1);
      const f = await h.frame();
      const seen = await f.evaluate(() => {
        const d = (globalThis as any).document;
        return { slider: d.querySelector(".slider-value").textContent, titles: [...d.querySelectorAll("#attention .finding")].map((c: any) => c.querySelector("summary")?.textContent ?? "") };
      });
      expect(seen.slider, `${i}`).toBe(slider);
      expect(seen.titles, `${i}`).toHaveLength(attentionOf(s));
      expect(seen.titles.filter((t: string) => t.includes("lines (over")), `${i}`).toHaveLength(s.findings.filter((x) => x.ruleId === "LARGE-FILE").length);
    }
    // Moving the slider recomputes, from then on, at the value chosen.
    const f = await h.frame();
    await f.fill(".slider-input", "400");
    await f.waitForFunction(() => [...(globalThis as any).document.querySelectorAll("#attention .finding")].some((c: any) => c.textContent.includes("(over 400)")));
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("compares each side from its own findings until the slider moves, as the command line does (audit P6-10)", async () => {
    const h = await b.host();
    const a = readSnapshot("synthetic-size-limit/compare/a.snapshot.json"), bb = readSnapshot("synthetic-size-limit/compare/b.snapshot.json");
    await h.show({ kind: "compare", a, b: bb, tab: null });
    await waitFor(h, "shown");
    const f = await h.frame();
    const cards = () => f.evaluate(() => (globalThis as any).document.querySelectorAll("#findings .finding").length);
    const g = compareSnapshots(a, bb).findings;
    expect(g.new.map((x) => x.ruleId)).toEqual(["LARGE-FILE"]); // the command line's answer
    expect(await cards()).toBe(g.new.length + g.changed.length + g.resolved.length + g.noLongerDetected.length);
    expect(await f.textContent(".slider-value")).toBe("10 lines");
    // Once moved, one value for both sides (architecture §7): long.ts is over 10 on both, so nothing is new.
    await f.fill(".slider-input", "10");
    await f.waitForFunction(() => (globalThis as any).document.querySelectorAll("#findings .finding").length === 0);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("names its source code and third-party notices as text, since a sandboxed frame can't follow a link (audit P6-12)", async () => {
    const h = await b.host();
    const s = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
    await h.show({ kind: "report", snapshot: s, previous: null, tab: null });
    await waitFor(h, "shown");
    await h.show({ kind: "compare", a: s, b: s, tab: null });
    await waitFor(h, "shown", 2);
    const seen = await (await h.frame()).evaluate(() => [...(globalThis as any).document.querySelectorAll(".viewer-source")].map((p: any) => ({ text: p.textContent, links: p.querySelectorAll("a").length })));
    expect(seen).toEqual([{ text: "UnderGit is free software (AGPL-3.0). Source code: github.com/aleksacavic/Git-visualizer. Third-party notices: undergit.pages.dev/third-party-notices.txt.", links: 0 }]);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("follows the dark scheme", async () => {
    const page = await b.context.newPage();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${SITE}/viewer/`);
    expect(await page.evaluate(() => (globalThis as any).document.documentElement.dataset.scheme)).toBe("dark");
    await page.close();
  });
});
