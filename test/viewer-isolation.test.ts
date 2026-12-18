// The viewer's isolation in Chromium (docs/architecture.md §7, §10, AR-1): the handshake in both orders; only the
// viewer can be framed; a trusted copy that interrupts the first navigation may get the data; a replacement after
// initialisation gets nothing and the app rebuilds the frame; a frame that never opens is rebuilt twice, then the
// retry message; wrong, foreign and second hellos and forged copies are refused; the viewer can't reach the app's
// storage or the network; hostile repository text and hostile snapshots stay inert. Built and served as
// test/viewer.test.ts serves it. Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1 (helpers/chromium.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SITE } from "./helpers/static-site.ts";
import { hostileSnapshot, readSnapshot } from "./helpers/hostile-snapshot.ts";
import { ViewerBrowser, chromium, skipBrowser, waitFor, type Host } from "./helpers/viewer-browser.ts";

const s02 = () => readSnapshot("fixture-02-vite-supabase/commit/snapshot.json");
const report = (snapshot: unknown = s02()) => ({ kind: "report" as const, snapshot, previous: null, tab: null });
const viewerRequests = (b: ViewerBrowser, from: number) => b.site.served.slice(from).filter((s) => s.url.startsWith(`${SITE}/viewer/`)).length;
/** Polls until `ok()` holds (at most 15 s). */
async function until(ok: () => boolean): Promise<void> {
  for (const end = Date.now() + 15_000; !ok(); ) {
    if (Date.now() > end) throw new Error("waited 15 s");
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** The challenge in the current frame's address. */
const challengeOf = async (h: Host) => (await h.page.getAttribute("iframe.viewer-frame", "src")).split("#c=")[1] as string;

describe.skipIf(skipBrowser("the viewer's isolation"))("the viewer's isolation in Chromium", () => {
  const b = new ViewerBrowser();
  beforeAll(() => b.start(), 120_000);
  afterAll(() => b.stop());

  it("opens with one load and one hello, sending the data once", async () => {
    const h = await b.host();
    await h.show(report());
    expect(await waitFor(h, "shown")).toEqual(["frame", "hello", "load", "sent", "shown"]);
    await h.page.close();
  });

  it("opens just the same when the hello arrives after the load", async () => {
    const h = await b.host("?defer=1");
    await h.show(report());
    expect(await waitFor(h, "shown")).toEqual(["frame", "held", "load", "hello", "sent", "shown"]);
    await h.page.close();
  });

  it("can't frame an untrusted document: other addresses are blocked by frame-src, and /viewer/ serves nothing else", async () => {
    const h = await b.host();
    const from = b.site.served.length;
    for (const src of [`${SITE}/evil.html`, "https://evil.example/", `${SITE}/viewer/evil.html`])
      await h.page.evaluate((u: string) => (globalThis as any).host.frameOther(u), src);
    await h.page.waitForFunction(() => (globalThis as any).host.violations.length >= 2);
    expect((await h.page.evaluate(() => (globalThis as any).host.violations)).sort()).toEqual(["frame-src https://evil.example", `frame-src ${SITE}/evil.html`]);
    // Waits for the one request that may reach the site, rather than for a fixed time (a slow machine took longer).
    await until(() => b.site.served.slice(from).some((x) => x.url === `${SITE}/viewer/evil.html`));
    await h.page.waitForTimeout(300); // nothing more arrives
    expect(b.site.served.slice(from).map((x) => [x.url, x.status])).toEqual([[`${SITE}/viewer/evil.html`, 404]]);
    expect(await h.events()).toEqual([]);
    await h.page.close();
  });

  it("gives the data to a trusted copy of the viewer that interrupts the first navigation and says hello first", async () => {
    const h = await b.host();
    const from = b.site.served.length;
    let held = 0;
    // The first answer is held until the copy has opened, not for a fixed time: on a slow machine a fixed hold could
    // end before the test navigates the frame again, and the first document would say hello first.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    b.site.delay = (url) => (url.pathname === "/viewer/" && ++held === 1 ? gate : undefined);
    await h.show(report());
    // Before the first answer arrives, the frame is navigated again to the same address: a second copy of the viewer.
    await h.page.evaluate(() => {
      const f = (globalThis as any).document.querySelector("iframe.viewer-frame");
      f.src = f.src.replace("/viewer/#", "/viewer/?copy#");
    });
    const events = await waitFor(h, "shown");
    b.site.delay = null;
    expect(events).toEqual(["frame", "hello", "load", "sent", "shown"]);
    release();
    await h.page.waitForTimeout(1000); // the held first answer comes too late to make a document
    expect(viewerRequests(b, from)).toBe(2);
    expect(await h.events()).toEqual(events);
    expect(new URL((await h.frame()).url()).search).toBe("?copy");
    await h.page.close();
  });

  for (const how of ["reload", "navigate to a copy with the same challenge"] as const)
    it(`after initialisation, a replacement (${how}) gets nothing and the app rebuilds the frame`, async () => {
      const h = await b.host();
      await h.show(report());
      await waitFor(h, "shown");
      const first = await challengeOf(h);
      const f = await h.frame();
      if (how === "reload") await f.evaluate(() => (globalThis as any).location.reload());
      else await f.evaluate((c: string) => ((globalThis as any).location.href = `/viewer/?again#c=${c}`), first);
      const events = await waitFor(h, "shown", 2);
      // A reload has no challenge left in its address, so it only loads; the copy says hello before it loads.
      const refused = how === "reload" ? ["load"] : ["refused-hello"];
      expect(events).toEqual(["frame", "hello", "load", "sent", "shown", ...refused, "rebuild:invalid", "frame", "hello", "load", "sent", "shown"]);
      expect(await challengeOf(h)).not.toBe(first);
      // The one frame left is the new one, holding the report; nothing else holds a viewer.
      const viewers = h.page.frames().filter((x: any) => x.url().startsWith(`${SITE}/viewer/`));
      expect(viewers).toHaveLength(1);
      expect(await viewers[0].evaluate(() => (globalThis as any).document.querySelector("h1")?.textContent)).toBe("02-vite-supabase");
      await h.page.close();
    });

  it("rebuilds a frame that never opens twice, then shows the retry message, and retries", async () => {
    const h = await b.host("?timeout=300");
    b.site.delay = (url) => (url.pathname === "/viewer/" ? "hang" : undefined);
    await h.show(report());
    const events = await waitFor(h, "failed");
    expect(events).toEqual(["frame", "rebuild:timeout", "frame", "rebuild:timeout", "frame", "rebuild:timeout", "failed"]);
    expect(await h.page.textContent("#report")).toBe("Couldn't open the report.Try again");
    expect(await h.page.$("iframe")).toBeNull();
    b.site.delay = null;
    await h.page.click("#report button");
    await waitFor(h, "shown");
    await h.page.close();
  });

  it("ignores a hello from another window, and refuses a wrong challenge, a second hello and a forged copy from the frame", async () => {
    const h = await b.host();
    b.site.delay = (url) => (url.pathname === "/viewer/" ? new Promise((r) => setTimeout(r, 300)) : undefined);
    await h.show(report());
    // The app page's own window says hello with the frame's challenge: not from the frame, so it doesn't count.
    const c = await challengeOf(h);
    await h.page.evaluate((ch: string) => (globalThis as any).postMessage({ kind: "hello", challenge: ch }, "*", [new MessageChannel().port2]), c);
    await waitFor(h, "shown");
    b.site.delay = null;
    expect(await h.events()).toEqual(["frame", "hello", "load", "sent", "shown"]);
    const forged = [
      (ch: string) => (globalThis as any).parent.postMessage({ kind: "hello", challenge: ch }, "*", [new MessageChannel().port2]),
      () => (globalThis as any).parent.postMessage({ kind: "hello", challenge: "A".repeat(43) }, "*", [new MessageChannel().port2]),
      () => (globalThis as any).parent.postMessage({ kind: "copy", text: "forged" }, "*"),
    ];
    for (const [i, forge] of forged.entries()) {
      const f = await h.frame();
      await f.evaluate(forge, await challengeOf(h));
      const events = await waitFor(h, "shown", i + 2);
      expect(events.slice(-7)).toEqual(["refused-hello", "rebuild:invalid", "frame", "hello", "load", "sent", "shown"]);
      expect(events.filter((e) => e === "refused-hello")).toHaveLength(i + 1);
    }
    expect(await h.page.evaluate(() => (globalThis as any).host.copies)).toEqual([]);
    await h.page.close();
  });

  it("copies only after a real click inside the viewer, and the app only right after a user action", async () => {
    const h = await b.host();
    await h.show(report(readSnapshot("fixture-04-supabase-migrations/commit/snapshot.json")));
    await waitFor(h, "shown");
    const f = await h.frame();
    // A script's click, once the browser's few seconds of user activation (which Playwright's evaluate grants) are over.
    await f.evaluate(() => setTimeout(() => {
      (globalThis as any).document.querySelector("#attention .copy-prompt").click();
      (globalThis as any).scriptClicked = true;
    }, 5500));
    // Waits for the script's click itself (a fixed wait could end before a slow machine's timer fired), then for
    // anything it might have sent to arrive.
    await f.waitForFunction(() => (globalThis as any).scriptClicked === true, undefined, { timeout: 30_000 });
    await h.page.waitForTimeout(500);
    expect(await h.page.evaluate(() => (globalThis as any).host.copies)).toEqual([]);
    expect(await f.textContent("#attention .copy-status")).toBe("");
    await f.click("#attention .finding summary");
    await f.click("#attention .copy-prompt");
    await waitFor(h, "copied");
    expect(await h.page.evaluate(() => (globalThis as any).host.copies.length)).toBe(1);
    await h.page.close();
    // An app that saw no user action refuses the copy, and the viewer says so.
    const quiet = await b.host("?inactive=1");
    await quiet.show(report(readSnapshot("fixture-04-supabase-migrations/commit/snapshot.json")));
    await waitFor(quiet, "shown");
    const g = await quiet.frame();
    await g.click("#attention .finding summary");
    await g.click("#attention .copy-prompt");
    await waitFor(quiet, "copy-refused");
    await g.waitForFunction(() => (globalThis as any).document.querySelector("#attention .copy-status").textContent === "Couldn't copy: try again.");
    expect(await quiet.page.evaluate(() => (globalThis as any).host.copies)).toEqual([]);
    await quiet.page.close();
  });

  it("can't reach the app's window, storage or cookies, or the network", async () => {
    const h = await b.host();
    await h.show(report());
    await waitFor(h, "shown");
    const from = b.site.served.length;
    const r = await (await h.frame()).evaluate(async () => {
      const g = globalThis as any;
      const t = (f: () => unknown) => { try { f(); return "allowed"; } catch { return "blocked"; } };
      const net = await g.fetch("/app/").then(() => "allowed", () => "blocked");
      return { origin: g.origin, parentDocument: t(() => g.parent.document.body), parentStorage: t(() => g.parent.localStorage.length), storage: t(() => g.localStorage.length),
        cookie: t(() => g.document.cookie), indexedDB: t(() => g.indexedDB.open("x")), net };
    });
    expect(r).toEqual({ origin: "null", parentDocument: "blocked", parentStorage: "blocked", storage: "blocked", cookie: "blocked", indexedDB: "blocked", net: "blocked" });
    expect(b.site.served.slice(from)).toEqual([]);
    expect(h.console.length).toBeGreaterThan(0); // the fetch, refused by connect-src (by the header and the page's own policy)
    for (const m of h.console) expect(m).toMatch(/connect-src 'none'|Refused to connect/);
    await h.page.close();
  });

  it("keeps hostile repository text inert: no element, attribute, script or request comes of it", async () => {
    const h = await b.host();
    const from = b.site.served.length;
    const hostile = hostileSnapshot();
    const inert = async () => {
      const f = await h.frame();
      return f.evaluate(() => {
        const d = (globalThis as any).document;
        const all = [...d.querySelectorAll("*")] as any[];
        return {
          pwned: [(globalThis as any).pwned, (globalThis as any).parent === (globalThis as any) ? null : "framed"],
          tags: [...new Set(all.map((e) => e.localName))].filter((t) => ["img", "iframe", "a", "form", "object", "embed", "link", "base", "image", "foreignobject"].includes(t)),
          scripts: d.querySelectorAll("script").length,
          attrs: all.flatMap((e) => [...e.attributes].map((a: any) => a.name)).filter((n: string) => /^on|^(href|src|srcdoc|action|formaction|xlink:href|style)$/.test(n)),
        };
      });
    };
    await h.show({ kind: "report", snapshot: hostile, previous: hostile, tab: null });
    await waitFor(h, "shown");
    const f = await h.frame();
    expect(await f.evaluate(() => (globalThis as any).document.querySelector("h1").textContent)).toBe(hostile.source.repoName);
    // Every page the viewer can open, with the slider moved so LARGE-FILE names the hostile paths too.
    await f.fill(".slider-input", "10");
    await f.waitForFunction(() => (globalThis as any).document.querySelector(".slider-value").textContent === "10 lines");
    await f.click('[data-tab="files"]');
    const buttons = await f.evaluate(() => (globalThis as any).document.querySelectorAll('[data-panel="files"] [data-open]').length);
    for (let i = 0; i < buttons; i++) {
      await f.click('[data-tab="files"]');
      await f.click(`[data-panel="files"] [data-open="file:${i}"]`);
      expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
      const link = await f.$('[data-panel="page"] [data-open^="table:"], [data-panel="page"] [data-open^="function:"]');
      if (link) {
        await link.click();
        expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
      }
    }
    await f.click('[data-tab="map"]');
    const boxes = await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg [data-node]").length);
    // Each box opened out on the map (its hostile file names drawn as boxes), isolated, and its page opened.
    for (let i = 0; i < boxes; i++) {
      await f.click('[data-tab="map"]');
      await f.click(`svg.map-svg g[data-node="${i}"]`);
      expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
      await f.click(`svg.map-svg [data-isolate="${i}"]`);
      expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
      expect(await f.textContent(".map-iso-text")).toContain("Isolated: ");
      await f.click('.map-tool:text("Show all")');
      await f.click(`svg.map-svg [data-files="${i}"]`);
      expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
    }
    await f.click('[data-tab="map"]');
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll("svg.map-svg .map-node-inside").length)).toBeGreaterThan(0);
    const named = await f.evaluate(() => [...(globalThis as any).document.querySelectorAll("svg.map-svg [aria-label]")].map((e: any) => e.getAttribute("aria-label")).join("\n"));
    expect(named).toContain("<img src=x"); // the hostile names are there, as text
    await f.click('.map-tool:text("Full screen")');
    expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
    await h.page.keyboard.press("Escape");
    await f.click('[data-tab="overview"]');
    await f.fill(".search-input", "<img");
    expect(await f.evaluate(() => (globalThis as any).document.querySelectorAll(".search-result").length)).toBeGreaterThan(2);
    await f.click(".search-result");
    expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
    // A comparison with the hostile snapshot on both sides.
    await h.show({ kind: "compare", a: readSnapshot("fixture-08-hostile/commit/snapshot.json"), b: hostile, tab: null });
    await waitFor(h, "shown", 2);
    expect(await inert()).toEqual({ pwned: [undefined, "framed"], tags: [], scripts: 2, attrs: [] });
    expect(await h.page.evaluate(() => (globalThis as any).pwned)).toBeUndefined();
    expect(h.console).toEqual([]);
    expect(b.site.served.slice(from).map((x) => x.url.replace(/#.*$/, ""))).toEqual([`${SITE}/viewer/`, `${SITE}/viewer/`]);
    expect(b.site.refused).toEqual([]);
    await h.page.close();
  });

  it("refuses a snapshot that isn't valid or is too large, and says so", async () => {
    const h = await b.host();
    const s = s02();
    await h.show(report({ ...s, inventory: [{ ...s.inventory[0], path: "<img src=x onerror=pwned=1>/../../x" }] }));
    await waitFor(h, "refused:invalid");
    expect(await (await h.frame()).evaluate(() => (globalThis as any).document.body.innerText)).toBe("This isn't a snapshot UnderGit can read.");
    await h.show(report({ ...s, source: { ...s.source, repoName: "x".repeat(10_000) } }));
    await waitFor(h, "refused:too-large");
    await h.show({ kind: "compare", a: s, b: { ...s, schemaVersion: "0" }, tab: null });
    await waitFor(h, "refused:invalid", 2);
    expect(h.console).toEqual([]);
    await h.page.close();
  });
});
