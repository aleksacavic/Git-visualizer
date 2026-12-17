// The folder screen and the live feed in Chromium (docs/architecture.md §6, D-24): after Pick the app reads the
// commit's tree and lists its folders, all ticked, with counts and sizes; unticking one changes the estimate (and,
// for migrations, shows a warning); the scan leaves the unticked folders out and the snapshot says so; the feed shows
// the files being fetched, a hostile file name only as text, and never more than FEED_LINES lines; the time limit
// chosen is the one the feed counts against. Fails without Chromium unless UNDERGIT_SKIP_BROWSER=1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppSite, chromium, skipBrowser, connect, viewerFrame } from "./helpers/app-site.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

declare const document: any;

const HOSTILE = "src/<img src=x onerror=globalThis.pwned=1>.ts";

describe.skipIf(skipBrowser("the folder screen"))("the folder screen and the live feed", () => {
  const app = new AppSite();
  let repo: Repo;
  let sha: string;

  beforeAll(async () => {
    const files: Record<string, string> = {
      "package.json": '{"name":"shop"}\n',
      "docs/a.md": "# a\n", "docs/b.md": "# b\n", "docs/c.md": "# c\n",
      "supabase/migrations/0001_init.sql": "create table t (id int);\n",
      [HOSTILE]: "export const x = 1;\n",
      "src/lib/one.ts": "export const one = 1;\n", "src/lib/two.ts": "export const two = 2;\n",
    };
    for (let i = 0; i < 70; i++) files[`src/f${String(i).padStart(2, "0")}.ts`] = `export const v${i} = ${i};\n`;
    repo = makeRepo(files);
    sha = repo.commit("init");
    await app.start(repo.dir);
  }, 120_000);

  afterAll(async () => {
    await app.stop();
    repo?.cleanup();
  });

  it("lists the folders, updates the estimate, leaves out what is unticked, and feeds the files as text", async () => {
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await connect(page, { token: "ghp_test" }); // without one, GitHub's anonymous allowance (60 an hour) is too small
    await page.waitForSelector("#commits li");
    await page.check(`#commits input[value="${sha}"]`);
    const before = app.fake.count("tree");
    await page.click("#scan");
    await page.waitForSelector("#folder-list li[data-folder]");
    expect(app.fake.count("tree") - before).toBe(1); // one recursive read of the tree
    const rows = await page.$$eval("#folder-list li[data-folder]", (els: any[]) => els.map((e) => [e.dataset.folder, e.querySelector("input").checked, e.querySelector(".app-item-sub").textContent]));
    expect(rows.map((r: any[]) => r.slice(0, 2))).toEqual([["docs/", true], ["src/", true], ["supabase/", true]]);
    expect(rows[1][2]).toMatch(/^73 files · .* · code$/);
    expect(rows[2][2]).toMatch(/migrations$/);
    const estimate = () => page.textContent("#folders-estimate");
    expect(await estimate()).toMatch(/^About 78 files \(.*\) to fetch: about \d+ requests to GitHub, about \d+ seconds?\. GitHub has [\d,]+ requests left this hour\.$/);

    // With its sub-folders open, a folder's tick stays beside its own name, not beside its first sub-folder.
    await page.click('#folder-list li[data-folder="src/"] button');
    await page.waitForSelector('#folder-list li[data-folder="src/lib/"]');
    const tick = await page.$eval('#folder-list li[data-folder="src/"] > label input', (e: any) => e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2);
    const name = await page.$eval('#folder-list li[data-folder="src/"] > .app-item-main > .app-item-title', (e: any) => [e.getBoundingClientRect().top, e.getBoundingClientRect().bottom]);
    expect(tick).toBeGreaterThanOrEqual(name[0] - 8);
    expect(tick).toBeLessThanOrEqual(name[1] + 8);

    // Unticking migrations warns; ticking it again doesn't.
    await page.uncheck('#folder-list li[data-folder="supabase/"] input');
    await page.waitForSelector("#folders-warnings p");
    expect(await page.textContent("#folders-warnings")).toContain("supabase/: the database section");
    await page.check('#folder-list li[data-folder="supabase/"] input');
    expect(await page.$$("#folders-warnings p")).toEqual([]);

    // Without a token, the estimate says the scan needs one.
    await page.click("#folders-back");
    await page.fill("#token", "");
    await page.click("#scan");
    await page.waitForSelector("#folder-list li[data-folder]");
    expect(await estimate()).toContain("Without a token GitHub allows only 40 for a scan");
    await page.click("#folders-back");
    await page.fill("#token", "ghp_test");
    await page.click("#scan");
    await page.waitForSelector("#folder-list li[data-folder]");

    await page.uncheck('#folder-list li[data-folder="docs/"] input');
    expect(await estimate()).toMatch(/^About 75 files /);

    // The time limit: four choices, ten minutes unless changed.
    expect(await page.$$eval("#time-limit option", (os: any[]) => os.map((o) => o.textContent))).toEqual(["5 minutes", "10 minutes", "20 minutes", "30 minutes"]);
    expect(await page.inputValue("#time-limit")).toBe(String(10 * 60_000));
    await page.selectOption("#time-limit", String(5 * 60_000));

    // Let 40 files through, then hold the rest, to see the feed while they are fetched.
    let blobs = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    app.inject = async (req) => {
      if (req.path.includes("/git/blobs/") && ++blobs > 40) await gate;
      return undefined;
    };
    await page.click("#go");
    await page.waitForFunction(() => document.querySelectorAll('#feed li[data-state="done"]').length >= 40);
    await page.waitForTimeout(600); // a drawing after the last
    // The list follows its end: the newest lines, the files being fetched, are in view.
    const scroll = await page.$eval("#feed", (e: any) => [e.scrollTop, e.clientHeight, e.scrollHeight]);
    expect(scroll[2]).toBeGreaterThan(scroll[1]); // it does overflow
    expect(scroll[0] + scroll[1]).toBeGreaterThanOrEqual(scroll[2] - 2);
    expect(await page.$$("#feed img")).toEqual([]);
    expect(await page.$$eval("#feed .app-feed-path", (els: any[]) => els.map((e) => e.textContent))).toContain(HOSTILE);
    expect(await page.textContent("#feed")).toContain("docs/"); // the left-out folder, marked skipped
    expect(await page.textContent("#progress-totals")).toMatch(/of 5 minutes$/);
    release();
    app.inject = null;

    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
    // The feed kept at most 50 lines, every one as text.
    const lines = await page.$$eval("#feed li", (els: any[]) => els.length);
    expect(lines).toBeGreaterThan(8);
    expect(lines).toBeLessThanOrEqual(50);
    expect(await page.evaluate(() => (globalThis as any).pwned)).toBeUndefined();

    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 1);
    const snap = JSON.parse(await page.evaluate(async () => {
      const g = globalThis as any;
      const db: any = await new Promise((res) => (g.indexedDB.open("undergit-scans:owner@example.com").onsuccess = (e: any) => res(e.target.result)));
      return await new Promise((res) => (db.transaction("snapshots").objectStore("snapshots").getAll().onsuccess = (e: any) => res(JSON.stringify(e.target.result[0]))));
    }));
    expect(snap.inventory.some((f: any) => f.path.startsWith("docs/"))).toBe(false);
    expect(snap.inventory.some((f: any) => f.path === HOSTILE)).toBe(true);
    expect(snap.limitations.find((l: any) => l.kind === "excluded")).toEqual({ kind: "excluded", count: 3, examples: ["docs/"] });
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    await context.close();
  }, 120_000);
});

void chromium;
