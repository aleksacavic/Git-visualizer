// D-29 in Chromium, under the viewer's production headers (docs/architecture.md §7 "As built"): a line or its count
// opens its links in a side panel while the map stays on screen, its two ends lit and the rest stepped back; a row
// marks its file on the map; Escape and Close close the panel and focus goes back to the line; the legend's kinds keep
// only those kinds; every box, line, count, tier name and legend entry is a button by mouse and keyboard; a tier's
// name opens its layer view, and "System map" comes back. Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMap } from "../src/report/draw-map.ts";
import { emptyState, modelFor } from "../src/web/viewer/map-view.ts";
import { codeLayer, dbLayer } from "../src/web/viewer/map-layer.ts";
import { readSnapshot } from "./helpers/hostile-snapshot.ts";
import { ViewerBrowser, skipBrowser, waitFor, type Host } from "./helpers/viewer-browser.ts";

const F02 = readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
const F03 = readSnapshot("fixture-03-next-boundaries/commit/snapshot.json");

describe.skipIf(skipBrowser("the architecture map (D-29)"))("the architecture map in Chromium (D-29)", () => {
  const b = new ViewerBrowser();
  beforeAll(() => b.start(), 120_000);
  afterAll(() => b.stop());

  async function open(s = F03): Promise<{ h: Host; f: any }> {
    const h: Host = await b.host();
    await h.show({ kind: "report", snapshot: s, previous: null, tab: "map" });
    await waitFor(h, "shown");
    return { h, f: await h.frame() };
  }

  /** Clicks the middle of a drawn line (an SVG path's own point: its box's centre may be off the line). */
  const clickLine = async (f: any, sel: string) => {
    const at = await f.evaluate((q: string) => {
      const svg = (globalThis as any).document.querySelector("svg.map-svg"), r = svg.getBoundingClientRect(), p = (globalThis as any).document.querySelector(q);
      const pt = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM();
      return { x: pt.x * m.a + m.e - r.left, y: pt.y * m.d + m.f - r.top };
    }, sel);
    await f.click("svg.map-svg", { position: at });
  };
  const lit = (f: any) => f.evaluate(() => ({
    edges: [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-edge.map-lit")].map((g: any) => `${g.dataset.from}-${g.dataset.to}`),
    ends: [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-node.map-end title")].map((t: any) => t.textContent).sort(),
    focus: (globalThis as any).document.querySelector("svg.map-svg").classList.contains("map-focus"),
  }));

  it("opens a line's links beside the map: its ends lit, the rest stepped back, grouped by file, flagged; Escape and Close", async () => {
    const { h, f } = await open();
    const m = buildMap(F03);
    const e = m.edges.find((x) => x.to === "supabase:supabase.table:public.profiles")!;
    const [i, j] = [m.nodes.findIndex((n) => n.id === e.from), m.nodes.findIndex((n) => n.id === e.to)];
    const line = `svg.map-svg g.map-edge[data-from="${i}"][data-to="${j}"]`;
    expect(await f.isHidden(".map-panel")).toBe(true);
    await clickLine(f, `${line} .map-line`);
    expect(await f.isVisible(".map-panel")).toBe(true);
    expect(await f.isVisible("svg.map-svg")).toBe(true); // the map stays on screen, beside the panel
    const svgBox = await f.evaluate(() => (globalThis as any).document.querySelector("svg.map-svg").getBoundingClientRect().right);
    const panelBox = await f.evaluate(() => (globalThis as any).document.querySelector(".map-panel").getBoundingClientRect().left);
    expect(svgBox).toBeLessThanOrEqual(panelBox);
    expect(await lit(f)).toEqual({ edges: [`${i}-${j}`], ends: [m.nodes[i]!.title, m.nodes[j]!.title].sort(), focus: true });
    expect(await f.getAttribute(line, "aria-expanded")).toBe("true");
    expect(await f.textContent(".map-panel-title")).toBe(`${m.nodes[i]!.label} → ${m.nodes[j]!.label}`);
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.className)).toBe("map-panel-title"); // focus moves into the panel
    const rows = await f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-panel .map-row")].map((r: any) => r.textContent));
    expect(rows).toEqual(["table call table profiles select · resolved app/client-widget.tsx:10 "]);
    expect(await f.textContent(".map-panel .map-group-file")).toBe("app/client-widget.tsx");
    expect(await f.textContent(".map-panel .map-flag")).toContain("Browser reads a table without clear RLS");
    expect(await f.textContent(".map-panel")).toContain("Browser code calls Supabase directly here");
    expect(await f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-sketch text")].map((t: any) => t.textContent))).toEqual(["client-widget.tsx", "table profiles"]);

    // A row marks its file on the map: its folder opens and the file's box is lit; the panel stays.
    await f.click(".map-panel .map-row");
    expect(await f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-node.map-lit title")].map((t: any) => t.textContent))).toEqual(["app/client-widget.tsx"]);
    expect(await f.isVisible(".map-panel")).toBe(true);
    expect(await f.getAttribute(".map-panel .map-row", "aria-current")).toBe("true");

    // Escape closes it; focus goes back to the line, which is lit no more.
    await f.focus(".map-panel-title");
    await h.page.keyboard.press("Escape");
    expect(await f.isHidden(".map-panel")).toBe(true);
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.closest("g.map-edge") !== null)).toBe(true);
    expect((await lit(f)).edges).toEqual([]);

    // The keyboard: Enter on the focused line opens it again; Close closes it.
    await h.page.keyboard.press("Enter");
    expect(await f.isVisible(".map-panel")).toBe(true);
    await f.click(".map-panel-close");
    expect(await f.isHidden(".map-panel")).toBe(true);
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.getAttribute("role"))).toBe("button");

    // Its count opens it too.
    const pill = await f.$("svg.map-svg g.map-edge .map-count");
    await pill.click();
    expect(await f.isVisible(".map-panel")).toBe(true);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("keeps only the legend's chosen kinds, several combined, and shows all again", async () => {
    const { h, f } = await open(F02);
    const kinds = () => f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-edge")].map((g: any) => g.getAttribute("class").match(/map-edge-([a-z]+)/)[1]).sort());
    const all = buildMap(F02).edges.length;
    expect((await kinds()).length).toBe(all);
    await f.click('.map-kind:text("table calls")');
    expect(await f.getAttribute('.map-kind:text("table calls")', "aria-pressed")).toBe("true");
    const tables = modelFor(F02, { ...emptyState(), kinds: new Set(["accesses-table"]) });
    expect(await kinds()).toEqual(tables.edges.map(() => "data"));
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg g[data-node]").length)).toBe(tables.nodes.length);
    await f.click('.map-kind:text("RPC calls")');
    const both = modelFor(F02, { ...emptyState(), kinds: new Set(["accesses-table", "calls-rpc"]) });
    expect((await kinds()).length).toBe(both.edges.length);
    expect(await f.isDisabled(".map-kind-all")).toBe(false);
    await f.click(".map-kind-all");
    expect((await kinds()).length).toBe(all);
    expect(await f.isDisabled(".map-kind-all")).toBe(true);
    // A kind no line on this map carries can't be pressed: here imports, all inside the App UI.
    expect(await f.isDisabled('.map-kind:text("imports")')).toBe(true);
    expect(await f.isDisabled('.map-kind:text("edge function calls")')).toBe(true);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("makes every box, line, count, tier name and legend entry a named button that the keyboard reaches", async () => {
    const { h, f } = await open();
    const bad = await f.evaluate(() => {
      const all = [...(globalThis as any).document.querySelectorAll("svg.map-svg g[data-node], svg.map-svg g[data-from], svg.map-svg g[data-tier], svg.map-svg .map-btn")];
      return {
        count: all.length,
        bad: all.filter((g: any) => g.getAttribute("role") !== "button" || g.getAttribute("tabindex") !== "0" || !g.getAttribute("aria-label")).map((g: any) => g.outerHTML.slice(0, 80)),
        legend: [...(globalThis as any).document.querySelectorAll(".map-legend button")].filter((x: any) => x.tagName !== "BUTTON" || !x.textContent.trim()).length,
        counts: [...(globalThis as any).document.querySelectorAll("svg.map-svg .map-count")].filter((c: any) => !c.closest("g[data-from][role=button]")).length,
      };
    });
    expect(bad.count).toBeGreaterThan(10);
    expect(bad.bad).toEqual([]);
    expect(bad.legend).toBe(0);
    expect(bad.counts).toBe(0);
    // The keyboard reaches a tier's name and opens its layer view.
    await f.focus('svg.map-svg [data-tier="browser"]');
    await h.page.keyboard.press("Enter");
    expect(await f.isVisible(".map-layer")).toBe(true);
    expect(await f.isHidden("svg.map-svg")).toBe(true);
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("opens the database's layer view: tables, functions and buckets with their calls; foreign keys listed as not read; back", async () => {
    const { h, f } = await open(F02);
    await f.click('svg.map-svg [data-tier="supabase"] .map-tier');
    expect(await f.textContent(".map-layer-title")).toBe("Supabase: how its parts connect");
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.textContent)).toBe("← System map");
    const db = dbLayer(F02);
    expect(await f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-db-name")].map((n: any) => n.textContent))).toEqual([...db.tables, ...db.functions, ...db.buckets].map((x) => x.name));
    expect(await f.textContent(".map-layer")).toContain("Foreign keys between tables");
    await f.click('.map-db-item:has-text("orders")');
    expect(await f.textContent(".map-panel-title")).toBe("orders");
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll(".map-panel .map-row").length)).toBe(1);
    // A row of a database item marks its file on the system map.
    await f.click(".map-panel .map-row");
    expect(await f.isHidden(".map-layer")).toBe(true);
    expect(await f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg g.map-node.map-lit title")].map((t: any) => t.textContent))).toEqual(["src/hooks/useOrders.ts"]);
    await f.click(".map-panel-close");
    // Back from a layer: the system map, focus on the tier's name.
    await f.click('svg.map-svg [data-tier="supabase"] .map-tier');
    await f.click(".map-layer-back");
    expect(await f.isVisible("svg.map-svg")).toBe(true);
    expect(await f.evaluate(() => (globalThis as any).document.activeElement.getAttribute("data-tier"))).toBe("supabase");
    expect(h.console).toEqual([]);
    await h.page.close();
  });

  it("opens a code tier's layer view: folders by import, a folder into its files, a line's imports beside it", async () => {
    const { h, f } = await open(F02);
    await f.click('svg.map-svg [data-tier="browser"] .map-tier');
    const L = codeLayer(F02, "browser", new Set());
    const boxes = () => f.evaluate(() => [...(globalThis as any).document.querySelectorAll(".map-layer-svg g[data-lnode] title")].map((t: any) => t.textContent).sort());
    expect(await boxes()).toEqual(L.nodes.map((n) => n.title).sort());
    expect(await f.textContent(".map-layer .map-hint")).toContain("Only imports are read");
    // A line: its imports in the panel, lit with its two ends.
    const e = L.edges.findIndex((x) => x.count > 0);
    await f.focus(`.map-layer-svg g[data-ledge="${e}"]`);
    await h.page.keyboard.press("Enter");
    expect(await f.isVisible(".map-panel")).toBe(true);
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll(".map-panel .map-row").length)).toBe(L.edges[e]!.count);
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll(".map-layer-svg g.map-node.map-end").length)).toBe(2);
    await f.click(".map-panel-close");
    // A folder opens into its files; its button closes it again.
    const folder = L.nodes.find((n) => n.files.length > 1)!;
    await f.click(`.map-layer-svg g[data-lnode="${folder.id}"] rect`);
    const opened = codeLayer(F02, "browser", new Set([folder.id]));
    expect(await boxes()).toEqual(opened.nodes.map((n) => n.title).sort());
    await f.click(`.map-layer [data-close]`);
    expect(await boxes()).toEqual(L.nodes.map((n) => n.title).sort());
    expect(h.console).toEqual([]);
    await h.page.close();
  });
});
