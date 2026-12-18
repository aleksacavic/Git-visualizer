// Opening a report or a comparison in Chromium (docs/architecture.md §6, Codex review 6 round 3): while a scan runs,
// no saved scan's Open, comparison of two saved scans or loaded file takes the screen from its feed and its Stop
// (BR-19); a scan's report whose saved-scan reads finish after a newer scan began shows nothing over that scan
// (BR-19); a scan whose saved-scan reads fail still opens, without the previous scan, and says why on the report's
// screen (BR-20, BR-35); Back is not undone by a comparison still being read (BR-36); and "a scan is under way" goes
// when that scan ends, stopped or finished (BR-44).
// Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { scan } from "../src/node/scan.ts";
import { snapshotText } from "../src/web/app/snapshot-file.ts";
import { AppSite, chromium, skipBrowser, connect, startScan, viewerFrame } from "./helpers/app-site.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";
import type { FakeRequest } from "./helpers/fake-github.ts";

declare const document: any;

describe.skipIf(skipBrowser("opening reports"))("opening a report or a comparison", () => {
  const app = new AppSite();
  let repo: Repo;
  let sha: string;
  let file: Buffer;

  beforeAll(async () => {
    const files: Record<string, string> = { "package.json": '{"name":"shop"}\n' };
    for (let i = 0; i < 20; i++) files[`src/f${String(i).padStart(2, "0")}.ts`] = `export const v${i} = ${i};\n`;
    repo = makeRepo(files);
    const first = repo.commit("init");
    sha = repo.replaceAndCommit({ ...files, "src/extra.ts": "export const extra = 1;\n" }, "second");
    file = Buffer.from(snapshotText(scan({ dir: repo.dir, commit: first, now: new Date("2026-12-14T09:00:00Z") })));
    await app.start(repo.dir);
  }, 120_000);

  afterEach(() => {
    app.inject = null; // a failed test's held files don't hold the next test's
  });
  afterAll(async () => {
    await app.stop();
    repo?.cleanup();
  });

  /** Lets the first `through` files through, then holds each later one until released. */
  function hold(through: number) {
    const gates: (() => void)[] = [];
    let blobs = 0;
    let on = true;
    app.inject = async (req: FakeRequest) => {
      if (on && req.path.startsWith("/repos/acme/shop/git/blobs/") && ++blobs > through) await new Promise<void>((r) => gates.push(r));
      return undefined;
    };
    return () => {
      on = false;
      gates.splice(0).forEach((g) => g());
    };
  }
  const filesDone = (page: any, n: number) => page.waitForFunction((n: number) => new RegExp(`^${n} of \\d+ files`).test(document.getElementById("scan-bar")?.getAttribute("aria-valuetext") ?? ""), n);
  const stopShown = async (page: any) => (await page.isVisible("#scanning")) && (await page.isVisible("#stop"));
  const scanSha = async (page: any) => {
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await startScan(page);
  };

  /**
   * The saved-scan list's reads (IndexedDB `getAll` in a read-only transaction) from now on: held until `openReads()`
   * is called in the page, or failing. Writes are left alone.
   */
  const gateReads = (page: any, how: "hold" | "fail", method: "getAll" | "get" = "getAll") => page.evaluate(([how, method]: [string, string]) => {
    const g = globalThis as any;
    const real = g.IDBObjectStore.prototype[method];
    g.readMode = how;
    g.readsHeld = 0;
    const gate = new Promise<void>((r) => (g.openReads = () => {
      g.readMode = null;
      r();
    }));
    g.IDBObjectStore.prototype[method] = function (...a: unknown[]) {
      const r = real.apply(this, a);
      const mode = g.readMode;
      if (!mode || this.transaction.mode !== "readonly") return r;
      const fake: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      r.onsuccess = async () => {
        if (mode === "fail") {
          fake.error = new g.DOMException("The disk couldn't be read.", "UnknownError");
          return fake.onerror?.();
        }
        g.readsHeld++;
        await gate;
        fake.result = r.result;
        fake.onsuccess?.();
      };
      return fake;
    };
  }, [how, method]);

  it("opens no saved scan, comparison or loaded file over a running scan: its feed and Stop stay, and the visitor is told why (BR-19)", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await connect(page, { token: "ghp_test" });
    // Two saved scans: one loaded from a file, one scanned here.
    await page.setInputFiles("#load", { name: "first.snapshot.json", mimeType: "application/json", buffer: file });
    await viewerFrame(page);
    await page.click("#back");
    await scanSha(page);
    await viewerFrame(page);
    await page.click("#back");
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 2);

    const release = hold(4);
    await scanSha(page);
    await filesDone(page, 4);
    const refused = async (what: string) => {
      await page.waitForTimeout(700);
      expect(await stopShown(page), what).toBe(true);
      expect(await page.isVisible("#report"), what).toBe(false);
      expect(await page.textContent("#saved-message"), what).toMatch(/A scan is under way/);
      await page.evaluate(() => (document.getElementById("saved-message")!.textContent = ""));
    };
    await page.click("#saved-list [data-saved] >> nth=0 >> text=Open");
    await refused("Open");
    for (const box of await page.$$("#saved-list [data-saved] input")) await box.check();
    await page.click("#saved-compare");
    await refused("Compare");
    await page.setInputFiles("#load", { name: "first.snapshot.json", mimeType: "application/json", buffer: file });
    await refused("Load");
    expect(page.workers()).toHaveLength(1);

    // The scan, let through, opens its own report.
    release();
    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
    expect(await page.textContent("#report-title")).toBe(`acme/shop · ${sha.slice(0, 7)}`);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 120_000);

  it("shows nothing over a newer scan when a finished scan's saved-scan reads come back after it began (BR-19)", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await page.waitForTimeout(500); // the saved list's first reading
    await connect(page, { token: "ghp_test" });
    await gateReads(page, "hold");
    await scanSha(page);
    // The first scan is done and its feed gone; its report waits on the saved scans.
    await page.waitForFunction(() => (globalThis as any).readsHeld > 0);
    await page.waitForSelector("#scanning", { state: "hidden" });
    // A second scan begins and runs.
    const release = hold(4);
    await scanSha(page);
    await filesDone(page, 4);
    // The first scan's reads come back: its report doesn't hide the running scan.
    await page.evaluate(() => (globalThis as any).openReads());
    await page.waitForTimeout(700);
    expect(await stopShown(page)).toBe(true);
    expect(await page.isVisible("#report")).toBe(false);
    // The second scan finishes and opens its own report.
    release();
    await viewerFrame(page);
    expect(await page.isVisible("#report")).toBe(true);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 120_000);

  it("opens a finished scan when the saved scans can't be read, without the previous scan, and says so (BR-20)", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await page.waitForTimeout(500);
    await connect(page, { token: "ghp_test" });
    await gateReads(page, "fail");
    await scanSha(page);
    await page.waitForSelector("#report:not([hidden])", { timeout: 20_000 });
    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
    // Said where the visitor is: on the report's screen, seen and in the accessibility tree (BR-35), not only as text.
    expect(await page.locator("#report").getByText(/couldn't read the saved scans/).isVisible()).toBe(true);
    expect(await page.locator("#report").ariaSnapshot()).toMatch(/couldn't read the saved scans/);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    await context.close();
  }, 120_000);

  /** A page with two saved scans of the repository (a loaded file and a scan), showing the scan's report. */
  async function twoSaved() {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await connect(page, { token: "ghp_test" });
    await page.setInputFiles("#load", { name: "first.snapshot.json", mimeType: "application/json", buffer: file });
    await viewerFrame(page);
    await page.click("#back");
    await scanSha(page);
    await viewerFrame(page);
    return { context, page, console };
  }

  it("keeps Home after Back when a comparison's saved-scan read comes back later (BR-36)", async () => {
    const { context, page, console } = await twoSaved();
    await page.waitForSelector("#compare-with-go:not([hidden])");
    await gateReads(page, "hold", "get");
    await page.click("#compare-with-go");
    await page.waitForFunction(() => (globalThis as any).readsHeld > 0);
    await page.click("#back");
    await page.waitForSelector("#home:not([hidden])");
    await page.evaluate(() => (globalThis as any).openReads());
    await page.waitForTimeout(700);
    expect(await page.isVisible("#home")).toBe(true);
    expect(await page.isVisible("#report")).toBe(false);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    await context.close();
  }, 120_000);

  it("clears 'a scan is under way' when the scan it was about is stopped, or finishes (BR-44)", async () => {
    const { context, page, console } = await twoSaved();
    await page.click("#back");
    const busy = async (what: string) => {
      await page.click("#saved-list [data-saved] >> nth=0 >> text=Open");
      await page.waitForFunction(() => /A scan is under way/.test(document.getElementById("saved-message")?.textContent ?? ""));
      expect(await stopShown(page), what).toBe(true);
    };
    // Stopped.
    let release = hold(4);
    await scanSha(page);
    await filesDone(page, 4);
    await busy("Stop");
    await page.click("#stop");
    await page.waitForSelector("#scanning", { state: "hidden" });
    expect(await page.textContent("#saved-message"), "after Stop").not.toMatch(/A scan is under way/);
    release();
    // Finished: its report opens; back on Home, the saved scans no longer say a scan is under way.
    release = hold(4);
    await scanSha(page);
    await filesDone(page, 4);
    await busy("finish");
    release();
    await viewerFrame(page);
    await page.click("#back");
    await page.waitForSelector("#home:not([hidden])");
    expect(await page.textContent("#saved-message"), "after the scan finished").not.toMatch(/A scan is under way/);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 180_000);
});

void chromium;
