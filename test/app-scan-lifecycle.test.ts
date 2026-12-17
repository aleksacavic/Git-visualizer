// The scan screen's lifecycle and its drawing cost in Chromium (docs/architecture.md §6 "As built for D-28", Codex
// review 6 round 2): one foreground scan at a time, whose Stop stays visible while its worker runs, even when the
// visitor looks up another repository and tries to start it (BR-13); and the feed that changes only the rows that
// changed, nothing for the countdown's own once-a-second drawing, with the open row and the focus kept (BR-16).
// Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppSite, chromium, skipBrowser, connect, viewerFrame } from "./helpers/app-site.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";
import type { FakeRequest } from "./helpers/fake-github.ts";

declare const document: any;
declare const MutationObserver: any;

describe.skipIf(skipBrowser("the scan screen's lifecycle"))("the scan screen's lifecycle and drawing", () => {
  const app = new AppSite();
  let repo: Repo;
  let sha: string;

  beforeAll(async () => {
    // In the read plan's order: a/, b/, c/, package.json, then src/'s 40 files.
    const files: Record<string, string> = { "package.json": '{"name":"shop"}\n', "a/x.ts": "export const a = 1;\n", "b/x.ts": "export const b = 1;\n", "c/x.ts": "export const c = 1;\n" };
    for (let i = 0; i < 40; i++) files[`src/f${String(i).padStart(2, "0")}.ts`] = `export const v${i} = ${i};\n`;
    repo = makeRepo(files);
    sha = repo.commit("init");
    await app.start(repo.dir);
  }, 120_000);

  afterAll(async () => {
    await app.stop();
    repo?.cleanup();
  });

  /** Lets the first `through` files of the shop through, then holds each later one until released. */
  function hold(through: number) {
    const gates: (() => void)[] = [];
    let blobs = 0;
    let on = true;
    app.inject = async (req: FakeRequest) => {
      if (on && req.path.startsWith("/repos/acme/shop/git/blobs/") && ++blobs > through) await new Promise<void>((r) => gates.push(r));
      return undefined;
    };
    return { gates, releaseAll: () => {
      on = false;
      gates.splice(0).forEach((g) => g());
    } };
  }
  const filesDone = (page: any, n: number) => page.waitForFunction((n: number) => new RegExp(`^${n} of 44 files`).test(document.getElementById("scan-bar")?.getAttribute("aria-valuetext") ?? ""), n);

  it("changes no row for the countdown's own drawing, and only the changed folder's row when a file finishes, keeping it open and focused (BR-16)", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    const held = hold(4);
    await connect(page, { token: "ghp_test" });
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await page.waitForSelector("#go:not([disabled])");
    await page.click("#go");
    await filesDone(page, 4);
    await page.waitForFunction(() => document.querySelector('#feed li[data-folder="src/"]')?.dataset.state === "fetching");
    const src = '#feed li[data-folder="src/"] button';
    await page.focus(src);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600); // the drawings after the last change

    // Every change inside the feed, by the row it falls in.
    await page.evaluate(() => {
      const g = globalThis as any;
      g.changed = [];
      g.observer = new MutationObserver((records: any[]) => {
        for (const r of records) {
          const at = r.target.nodeType === 1 ? r.target : r.target.parentElement;
          g.changed.push(at?.closest("li[data-folder]")?.dataset.folder ?? "(the list)");
        }
      });
      g.observer.observe(document.getElementById("feed"), { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const countdown = await page.textContent("#countdown");
    await page.waitForTimeout(2200); // two of the countdown's drawings, and nothing else happening
    expect(await page.textContent("#countdown")).not.toBe(countdown); // it did draw
    expect(await page.evaluate(() => (globalThis as any).changed)).toEqual([]);

    // One file of src/ finishes, and the next of src/ starts: only src/'s row changes.
    held.gates.shift()!();
    await filesDone(page, 5);
    await page.waitForTimeout(600);
    const changed: string[] = await page.evaluate(() => (globalThis as any).changed);
    expect(changed.length).toBeGreaterThan(0);
    expect([...new Set(changed)]).toEqual(["src/"]);
    expect(await page.getAttribute(src, "aria-expanded")).toBe("true");
    expect(await page.evaluate((s: string) => document.activeElement === document.querySelector(s), src)).toBe(true);
    expect(await page.$$eval('#feed li[data-folder="src/"] .app-feed-line[data-state="done"]', (els: any[]) => els.length)).toBe(1);

    held.releaseAll();
    await viewerFrame(page);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 120_000);

  it("keeps the running scan's Stop on screen while another repository is looked up and its Scan pressed, and starts nothing else until it ends (BR-13)", async () => {
    // acme/fork: the shop's commits under another repository (GitHub id 888).
    const FORK = "/repos/acme/fork";
    const held = hold(4);
    const shop = app.inject!;
    app.inject = async (req, n) => {
      if (!req.path.startsWith(FORK)) return shop(req, n);
      const headers: Record<string, string> = {};
      if (req.auth) headers["authorization"] = req.auth;
      if (req.accept) headers["accept"] = req.accept;
      const res = await app.fake.fetch(req.url.replace(FORK, "/repos/acme/shop"), { headers });
      if (req.path !== FORK) return res;
      return app.fake.json(200, { ...((await res.json()) as object), id: 888, name: "fork", full_name: "acme/fork" });
    };
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await connect(page, { token: "ghp_test" });
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await page.waitForSelector("#go:not([disabled])");
    await page.click("#go");
    await filesDone(page, 4);
    const stopShown = async () => (await page.isVisible("#scanning")) && (await page.isVisible("#stop"));

    // The fork is looked up while the shop's scan runs: the shop's feed and its Stop stay.
    await connect(page, { link: "https://github.com/acme/fork" });
    await page.waitForFunction(() => document.getElementById("pick-repo")!.textContent === "acme/fork");
    expect(await stopShown()).toBe(true);
    // Its Scan is pressed: nothing new starts, the visitor is told why, and the running scan keeps its Stop.
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await page.waitForTimeout(500);
    expect(await stopShown()).toBe(true);
    expect(await page.isVisible("#folders")).toBe(false);
    expect(await page.textContent("#pick-message")).toMatch(/under way/);
    // Even the old Start button pressed from a script starts nothing, and doesn't stop the running scan.
    await page.evaluate(() => document.getElementById("go")!.click());
    await page.waitForTimeout(500);
    expect(page.workers()).toHaveLength(1);
    expect(await stopShown()).toBe(true);
    expect(await page.$$eval("#feed > li", (els: any[]) => els.map((e) => e.dataset.folder))).toEqual(["a/", "b/", "c/", "src/", ""]);
    expect(app.fake.requests.filter((r) => r.path.startsWith(FORK + "/git/")).length).toBe(0);

    // Stop ends it; then the fork's folders and its own scan, whose screen nothing of the shop's scan changes.
    await page.click("#stop");
    await page.waitForSelector("#scanning", { state: "hidden" });
    await expect.poll(() => page.workers().length).toBe(0);
    held.releaseAll();
    await page.click("#scan");
    await page.waitForSelector("#go:not([disabled])");
    await page.click("#go");
    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("fork");
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 120_000);
});

void chromium;
