// The app in Chromium under production-equivalent headers (docs/architecture.md §6, §10; §12 step D): `npm run build`'s
// site served at its real origin with dist/_headers applied, /api/* mocked, and a fake GitHub at the real
// api.github.com serving a local repository's git objects. The flow: a link, the commits, a scan in the worker, the
// report in the sandboxed viewer (matching the command line's snapshot byte for byte, apart from repoName and
// scannedAt), the address mirroring the tab, the theme both ways, "Copy as a prompt" written by the app; then a
// comparison, Stop, and repository text shown only as text. Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1 (helpers/chromium.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { scan } from "../src/node/scan.ts";
import { APP_CSP, WORKER_CSP } from "../src/web/build/app.ts";
import { AppSite, EMAIL, SITE, chromium, skipBrowser, connect, startScan, viewerFrame } from "./helpers/app-site.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

/** The app's theme button cycles Auto, Light, Dark: press it until the chosen theme is set. */
async function pickTheme(page: any, theme: string): Promise<void> {
  for (let i = 0; i < 3 && (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) !== theme; i++) {
    await page.click(".top-bar .theme-cycle");
  }
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe(theme);
}

const HOSTILE = `<img src=x onerror="globalThis.pwned=1"> first version`;

// Code passed to evaluate runs in the browser; the project is typed for Node, without the DOM library.
declare const document: any, location: any, navigator: any, localStorage: any, innerWidth: number, getComputedStyle: any;

describe.skipIf(skipBrowser("the app"))("the app in Chromium, under its production headers", () => {
  const app = new AppSite();
  let repo: Repo;
  let v1: string;
  let v2: string;

  beforeAll(async () => {
    repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    v1 = repo.commit(HOSTILE);
    v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "second version");
    await app.start(repo.dir);
  }, 120_000);

  afterAll(async () => {
    await app.stop();
    repo?.cleanup();
  });

  /** The command line's snapshot of a commit, as the website names the repository. */
  const cli = (commit: string, scannedAt: string) => {
    const s = scan({ dir: repo.dir, commit, now: new Date(scannedAt) });
    return JSON.stringify({ ...s, source: { ...s.source, repoName: "shop" } }, null, 2);
  };

  it("serves the page under the app's CSP and the worker under its own", async () => {
    const page = app.site.respond("/app/");
    expect(page.headers["content-security-policy"]).toBe(APP_CSP);
    expect(APP_CSP).toContain("frame-src https://undergit.pages.dev/viewer/;");
    expect(APP_CSP).toContain("connect-src 'self' https://api.github.com;");
    expect(APP_CSP).not.toMatch(/unsafe|\*|http:|codeload/);
    expect(app.site.respond("/app/worker.js").headers["content-security-policy"]).toBe(WORKER_CSP);
    for (const p of ["/app/", "/app/app.js", "/app/worker.js", "/app/app.css"])
      expect(app.site.respond(p).headers).toMatchObject({ "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" });
    expect(app.site.respond("/app/index.html")).toMatchObject({ status: 308, headers: { location: "/app/" } });
  });

  it("goes from a link to a report: the worker's snapshot is the command line's, and the viewer shows it", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    expect(await page.textContent("#who")).toBe(EMAIL);
    await connect(page);
    await page.waitForSelector("#commits li");
    const titles = await page.$$eval("#commits .app-item-title", (els: any[]) => els.map((e) => e.textContent));
    expect(titles).toEqual(["second version", HOSTILE]); // shown as text, newest first
    expect(await page.$$("#commits img")).toEqual([]);
    await page.check(`#commits input[value="${v1}"]`);
    await page.click("#scan");
    await startScan(page);
    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
    expect(await page.isVisible("#download")).toBe(true);
    expect(await page.isVisible("#compare-with-go")).toBe(false); // nothing saved to compare with yet
    // The saved snapshot is the command line's, byte for byte apart from scannedAt.
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 1);
    const snap = JSON.parse(await page.evaluate(async () => {
      const g = globalThis as any;
      const db: any = await new Promise((res) => (g.indexedDB.open("undergit-scans:owner@example.com").onsuccess = (e: any) => res(e.target.result)));
      return await new Promise((res) => (db.transaction("snapshots").objectStore("snapshots").getAll().onsuccess = (e: any) => res(JSON.stringify(e.target.result[0]))));
    }));
    expect(JSON.stringify(snap, null, 2)).toBe(cli(v1, snap.source.scannedAt));
    expect(app.usage.at(-1)).toEqual({ kind: "scan", errorKind: null, files: snap.inventory.length, bytes: expect.any(Number), ms: expect.any(Number) });
    expect(await page.evaluate(() => (globalThis as any).pwned)).toBeUndefined();
    expect(console).toEqual([]);
    await context.close();
  });

  it("mirrors the viewer's tab in its address, hands the theme both ways, and writes the clipboard for a prompt", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context, "#code");
    await connect(page);
    await page.check(`#commits input[value="${v2}"]`);
    await page.click("#scan");
    await startScan(page);
    const frame = await viewerFrame(page);
    // The address's tab opened the report there; the viewer's tabs move the app's address, and back.
    expect(await frame.getAttribute("#tab-code", "aria-selected")).toBe("true");
    await frame.click("#tab-map");
    await page.waitForFunction(() => location.hash === "#map");
    await page.evaluate(() => (location.hash = "#files"));
    await frame.waitForSelector('#tab-files[aria-selected="true"]');
    expect(new URL(page.url()).hash).toBe("#files");
    // The app hands its theme over, so the viewer doesn't repeat the app's logo and theme switch; its tabs and search
    // stay. The app's theme reaches the viewer; the viewer's (hidden) switch still reaches the app.
    await frame.waitForSelector(".viewer-bar .mark", { state: "hidden" });
    expect(await frame.isVisible('.viewer-bar [data-theme-choice="light"]')).toBe(false);
    expect(await frame.isVisible("#tab-map")).toBe(true);
    expect(await frame.isVisible(".search-input")).toBe(true);
    await pickTheme(page, "dark");
    await frame.waitForFunction(() => document.documentElement.getAttribute("data-scheme") === "dark");
    await frame.evaluate(() => document.querySelector('[data-theme-choice="light"]').click());
    await page.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light");
    expect(await page.getAttribute(".top-bar .theme-cycle", "aria-label")).toBe("Theme: Light. Change to Dark");
    // "Copy as a prompt": the viewer asks, the app writes the clipboard after the click.
    await frame.click("#tab-overview");
    const copy = await frame.waitForSelector(".copy-prompt", { state: "attached" });
    await copy.evaluate((b: any) => b.closest("details") && (b.closest("details").open = true));
    await copy.click();
    await frame.waitForFunction(() => [...document.querySelectorAll(".copy-status")].some((s) => s.textContent === "Copied."));
    const pasted = await page.evaluate(() => navigator.clipboard.readText().catch((e: Error) => `refused: ${e.name}`));
    expect(pasted).toMatch(/^refused/); // the app's Permissions-Policy forbids reading the clipboard
    await page.click("#back");
    await page.focus("#link");
    await page.fill("#link", "");
    await page.keyboard.press("ControlOrMeta+V");
    expect(await page.inputValue("#link")).toContain("UnderGit");
    expect(new URL(page.url()).hash).toBe("");
    // The one console message is the browser refusing the read above.
    expect(console).toEqual([expect.stringMatching(/^error: Permissions policy violation: The Clipboard API has been blocked/)]);
    await context.close();
  });

  it("compares two commits in one worker job and saves both scans", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await connect(page);
    await page.check(`#commits input[value="${v1}"]`);
    await page.check(`#commits input[value="${v2}"]`);
    expect(await page.isDisabled("#scan")).toBe(true);
    await page.click("#compare");
    await startScan(page);
    const frame = await viewerFrame(page);
    expect(await frame.$$eval("[data-tab]", (els: any[]) => els.map((e) => e.dataset.tab))).toEqual(["overview", "changes", "files"]);
    expect(await page.textContent("#report-title")).toBe(`acme/shop · ${v1.slice(0, 7)} → ${v2.slice(0, 7)}`);
    expect(await page.isVisible("#download")).toBe(false);
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 2);
    expect(app.usage.at(-1)).toMatchObject({ kind: "compare", errorKind: null });
    expect(await page.evaluate(() => (globalThis as any).pwned)).toBeUndefined();
    expect(console).toEqual([]);
    await context.close();
  });

  it("stops: Stop ends the worker mid-scan and says so", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    app.inject = (req) => (req.path.includes("/git/blobs/") ? held.then(() => undefined) : undefined);
    const context = await app.context();
    const { page } = await app.page(context);
    await connect(page);
    await page.check(`#commits input[value="${v2}"]`);
    await page.click("#scan");
    await startScan(page);
    await page.waitForFunction(() => /Fetching files/.test(document.getElementById("progress")!.textContent ?? ""));
    expect(page.workers()).toHaveLength(1);
    await page.click("#stop");
    await page.waitForFunction(() => document.getElementById("pick-message")!.textContent === "The scan was stopped.");
    expect(await page.isVisible("#scanning")).toBe(false);
    expect(page.workers()).toHaveLength(0);
    expect(app.usage.at(-1)).toMatchObject({ kind: "failed", errorKind: "stopped", files: 0, bytes: 0 });
    release();
    app.inject = null;
    await context.close();
  });

  it("says plainly when GitHub refuses: a wrong token, no such repository, the hour's allowance used up", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    const cases: [string, () => Response, RegExp][] = [
      ["bad-token", () => app.fake.json(401, { message: "Bad credentials <b>raw</b>" }), /^GitHub refused the token \(it may be wrong or expired\)\.$/],
      ["", () => app.fake.json(404, { message: "Not Found <b>raw</b>" }), /^GitHub has no such repository or commit, or it is private: a private repository needs a token\.$/],
      ["", () => new Response(JSON.stringify({ message: "API rate limit exceeded for 203.0.113.1. <b>raw</b>" }), { status: 403, headers: { "content-type": "application/json", "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1900000000" } }),
        /^GitHub's hourly allowance of requests is used up\. GitHub's allowance comes back at .+\.$/],
    ];
    for (const [token, answer, message] of cases) {
      app.inject = () => answer();
      await connect(page, { token });
      await page.waitForFunction(() => !/Looking/.test(document.getElementById("connect-message")!.textContent ?? ""));
      expect(await page.textContent("#connect-message")).toMatch(message);
    }
    app.inject = null;
    await context.close();
  });

  it("stops and says \"Your access was removed\" when /api/* answers not_approved", async () => {
    app.api = { me: "not_approved", usage: "ok" };
    let context = await app.context();
    let { page } = await app.page(context);
    await page.waitForSelector("#stopped:not([hidden])");
    expect(await page.textContent("#stopped-text")).toBe("Your access was removed.");
    expect(await page.isVisible("#home")).toBe(false);
    await context.close();
    // Removed while the page was open: the usage report after a scan is refused.
    app.api = { me: "ok", usage: "not_approved" };
    context = await app.context();
    ({ page } = await app.page(context));
    await connect(page, { token: "tok-removed" });
    await page.check(`#commits input[value="${v1}"]`);
    await page.click("#scan");
    await startScan(page);
    await page.waitForSelector("#stopped:not([hidden])", { timeout: 60_000 });
    expect(await page.textContent("#stopped-text")).toBe("Your access was removed.");
    expect(await page.$("iframe.viewer-frame")).toBeNull();
    expect(await page.isVisible("#report")).toBe(false);
    expect(await page.inputValue("#token")).toBe("");
    app.api = { me: "ok", usage: "ok" };
    await context.close();
  });

  it("never shows the report once access is removed, even when the saved scans are read after the notice (Codex CR-4)", async () => {
    app.api = { me: "ok", usage: "not_approved" };
    const context = await app.context();
    // Holds IndexedDB's getAll answers (the saved scans' list) while armed, until the test releases them.
    await context.addInitScript(() => {
      const g = globalThis as any;
      g.__idbHeld = [];
      const getAll = g.IDBObjectStore.prototype.getAll;
      g.IDBObjectStore.prototype.getAll = function (...args: unknown[]) {
        const r = getAll.apply(this, args);
        if (!g.__idbHold) return r;
        let handler: ((e: unknown) => void) | null = null;
        Object.defineProperty(r, "onsuccess", { configurable: true, get: () => handler, set: (h) => (handler = h) });
        r.addEventListener("success", (e: unknown) => g.__idbHeld.push(() => handler?.call(r, e)));
        return r;
      };
      g.__idbRelease = () => {
        g.__idbHold = false;
        for (const f of g.__idbHeld.splice(0)) f();
      };
    });
    try {
      const { page } = await app.page(context);
      await connect(page, { token: "tok-removed" });
      await page.check(`#commits input[value="${v1}"]`);
      await page.evaluate(() => ((globalThis as any).__idbHold = true));
      await page.click("#scan");
    await startScan(page);
      await page.waitForSelector("#stopped:not([hidden])", { timeout: 60_000 });
      await page.waitForFunction(() => (globalThis as any).__idbHeld.length > 0);
      expect(await page.$("iframe.viewer-frame")).toBeNull();
      await page.evaluate(() => (globalThis as any).__idbRelease());
      await page.waitForTimeout(1_000);
      expect(await page.$("iframe.viewer-frame")).toBeNull();
      expect(await page.isVisible("#report")).toBe(false);
      expect(await page.isVisible("#home")).toBe(false);
      expect(await page.isVisible("#question")).toBe(false);
      expect(await page.isVisible("#stopped")).toBe(true);
      expect(await page.textContent("#stopped-text")).toBe("Your access was removed.");
    } finally {
      app.api = { me: "ok", usage: "ok" };
      await context.close();
    }
  });

  // The owner (2026-12-17): the scan card is "a bit narrow ... Should be filling up the space on screen", and its
  // fields should be "just a line where you type it in".
  it("draws the scan form wide, in two columns on a computer and one on a phone, with line fields", async () => {
    const layout = async (width: number) => {
      // Reduced motion: the line changes colour at once (no transition), so it can be read straight after focus.
      const context = await app.context({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
      const { page, console } = await app.page(context);
      await page.waitForSelector("#home:not([hidden])");
      const box = async (sel: string) => (await page.$(sel)).boundingBox();
      const form = await box("#connect-form"), field = await box("#link"), aside = await box(".app-connect-aside");
      const line = await page.evaluate(() => {
        const s = getComputedStyle(document.querySelector("#link"));
        return [s.borderTopWidth, s.borderLeftWidth, s.borderBottomWidth, s.backgroundColor];
      });
      await page.focus("#link");
      const focused = await page.evaluate(() => {
        const s = getComputedStyle(document.querySelector("#link"));
        const probe = document.createElement("i");
        probe.style.color = "var(--focus-ring)"; // through the CSSOM, which the page's CSP allows
        document.body.append(probe);
        const ring = getComputedStyle(probe).color;
        probe.remove();
        return { line: s.borderBottomColor, shadow: s.boxShadow, ring, moves: s.transitionDuration };
      });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      await context.close();
      return { form, field, aside, line, focused, wide, console };
    };
    const desk = await layout(1440);
    expect(desk.form.width).toBeGreaterThan(1000); // wider than the reading width (720) it was held to
    expect(desk.aside.x).toBeGreaterThan(desk.field.x + desk.field.width); // the token's help beside the fields
    expect(desk.line).toEqual(["0px", "0px", "1px", "rgba(0, 0, 0, 0)"]);
    expect(desk.focused.line).toBe(desk.focused.ring); // focused, the line takes the focus colour
    expect(desk.focused.shadow).toContain(desk.focused.ring); // and thickens to two pixels
    expect(desk.focused.moves).toBe("0s"); // nothing moves for a reader who asks for reduced motion
    expect(desk.console).toEqual([]);
    const phone = await layout(390);
    expect(phone.aside.y).toBeGreaterThan(phone.field.y + phone.field.height); // one column: the help below
    expect(phone.wide).toBe(true);
    expect(phone.console).toEqual([]);
  });

  it("fits a phone's width, light and dark, without sideways scrolling", async () => {
    const context = await app.context({ viewport: { width: 390, height: 800 } });
    const { page, console } = await app.page(context);
    await connect(page);
    await page.waitForSelector("#commits li");
    for (const theme of ["light", "dark"]) {
      await pickTheme(page, theme);
      expect(await page.evaluate(() => document.documentElement.getAttribute("data-scheme"))).toBe(theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.check(`#commits input[value="${v1}"]`);
    await page.click("#scan");
    await startScan(page);
    const frame = await viewerFrame(page);
    await frame.waitForFunction(() => document.documentElement.getAttribute("data-scheme") === "dark");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(console).toEqual([]);
    await context.close();
  });

  it("reached nothing but the site and api.github.com, broke no CSP rule, and sent no token anywhere else", () => {
    expect(app.site.refused).toEqual([]);
    const origins = new Set(app.log.map((l) => new URL(l.url).origin));
    expect([...origins].sort()).toEqual(["https://api.github.com", SITE]);
    for (const l of app.log) {
      const text = `${l.url} ${JSON.stringify(l.headers)} ${l.body ?? ""}`;
      if (new URL(l.url).origin !== "https://api.github.com") expect(text).not.toMatch(/bad-token|tok-removed|Bearer/);
      else expect(l.url).not.toMatch(/tok/);
    }
  });
});
