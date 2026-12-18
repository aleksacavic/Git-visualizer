// The folder screen and the live feed in Chromium (docs/architecture.md §6, D-24, D-28): after Pick the app reads the
// commit's tree and lists its folders, all ticked, with counts and sizes; unticking one changes the estimate (and,
// for migrations, shows a warning); the time limit is a switch of radio buttons, used from the keyboard; the feed has
// one closed row per top folder with done of total and a state, opens one from the keyboard and keeps it open, shows
// at most 50 of its files and a hostile name only as text; the progress bar and the countdown (near its end with
// Playwright's clock) follow the scan; the scan leaves the unticked folders out and the snapshot says so; and folders
// chosen for one repository never start a scan of another (Codex BR-5). Fails without Chromium unless
// UNDERGIT_SKIP_BROWSER=1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppSite, chromium, skipBrowser, connect, viewerFrame } from "./helpers/app-site.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

declare const document: any;
declare const getComputedStyle: any;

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
    await context.clock.install(); // time flows as usual until the test moves it on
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

    // The time limit (D-28): a segmented radio group, 5 / 10 / 20 / 30 min, ten unless changed, used from the keyboard,
    // drawn like the theme switch (no native select, no pop-up).
    expect(await page.$("select#time-limit")).toBeNull();
    expect(await page.getAttribute("#time-limit", "role")).toBe("radiogroup");
    const choices = () => page.$$eval('#time-limit input[type="radio"]', (els: any[]) => els.map((e) => [e.closest("label").textContent, e.value, e.checked]));
    expect(await choices()).toEqual([["5 min", "300000", false], ["10 min", "600000", true], ["20 min", "1200000", false], ["30 min", "1800000", false]]);
    const checked = () => page.$eval("#time-limit input:checked", (e: any) => e.value);
    await page.focus("#time-limit input:checked");
    await page.keyboard.press("ArrowRight");
    expect(await checked()).toBe("1200000");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    expect(await checked()).toBe("300000");
    const look = await page.evaluate(() => {
      const css = (e: any) => getComputedStyle(e);
      const on = css(document.querySelector("#time-limit label:has(input:checked)")), off = css(document.querySelector("#time-limit label:has(input:not(:checked))"));
      // The segmented control's own tokens, as the report's theme switch draws them (the app's top bar has a button now).
      const probe = (token: string) => {
        const p = document.createElement("span");
        p.style.backgroundColor = `var(${token})`;
        document.body.append(p);
        const c = css(p).backgroundColor;
        p.remove();
        return c;
      };
      return { on: on.backgroundColor, off: off.backgroundColor, pressed: probe("--segmented-thumb"), group: css(document.getElementById("time-limit")).backgroundColor, switchGroup: probe("--segmented-background"), radio: css(document.querySelector("#time-limit input")).opacity };
    });
    expect(look.on).toBe(look.pressed); // the chosen one is the segmented control's thumb
    expect(look.group).toBe(look.switchGroup);
    expect(look.on).not.toBe(look.off);
    expect(look.radio).toBe("0"); // the native circle is hidden; the label is the control

    // Let 20 files through, then 60, holding the rest each time, to see the feed while they are fetched.
    let blobs = 0;
    let through = 20;
    let release!: () => void;
    let gate = new Promise<void>((r) => (release = r));
    app.inject = async (req) => {
      if (req.path.includes("/git/blobs/") && ++blobs > through) await gate;
      return undefined;
    };
    const filesDone = (n: number) => page.waitForFunction((n: number) => new RegExp(`^${n} of 75 files`).test(document.getElementById("scan-bar")?.getAttribute("aria-valuetext") ?? ""), n);
    await page.click("#go");
    await filesDone(20);
    await page.waitForTimeout(600); // a drawing after the last
    // One row per top folder, in the folder screen's order, then the top level's files; all collapsed.
    const groups = () => page.$$eval("#feed > li", (els: any[]) => els.map((e) => [e.dataset.folder, e.querySelector("button").getAttribute("aria-expanded"), e.querySelector(".app-feed-count").textContent, e.dataset.state]));
    const rows0 = await groups();
    expect(rows0.map((g: any[]) => g[0])).toEqual(["docs/", "src/", "supabase/", ""]);
    expect(rows0.map((g: any[]) => g[1])).toEqual(["false", "false", "false", "false"]);
    expect(rows0[0]).toEqual(["docs/", "false", "0 of 0", "left out"]);
    expect(rows0[1]![2]).toMatch(/^\d+ of 73$/);
    expect(rows0[1]![3]).toBe("fetching");
    expect(rows0[2]).toEqual(["supabase/", "false", "0 of 1", "waiting"]);
    expect(await page.$$("#feed .app-feed-line")).toEqual([]);

    // Opening src/ from the keyboard shows its files, a hostile name only as text; the others stay closed.
    const src = '#feed li[data-folder="src/"] button';
    await page.focus(src);
    await page.keyboard.press("Enter");
    expect((await groups()).map((g: any[]) => g[1])).toEqual(["false", "true", "false", "false"]);
    const controls = await page.getAttribute(src, "aria-controls");
    expect(await page.isVisible(`#${controls}`)).toBe(true);
    expect(await page.$$("#feed img")).toEqual([]);
    expect(await page.$$eval("#feed .app-feed-path", (els: any[]) => els.map((e) => e.textContent))).toContain(HOSTILE);

    // Forty more: it stays open, with the focus on its button, across the drawings, and shows its latest 50 files and
    // how many more.
    through = 60;
    const held = release;
    gate = new Promise<void>((r) => (release = r));
    held();
    await filesDone(60);
    await page.waitForTimeout(600);
    expect((await groups()).map((g: any[]) => g[1])).toEqual(["false", "true", "false", "false"]);
    expect(await page.evaluate((s: string) => document.activeElement === document.querySelector(s), src)).toBe(true);
    const lines = await page.$$eval('#feed li[data-folder="src/"] .app-feed-line', (els: any[]) => els.map((e) => [e.dataset.state, e.querySelector(".app-feed-path").textContent]));
    expect(lines).toHaveLength(50);
    expect(lines.every((l: string[]) => l[1]!.startsWith("src/"))).toBe(true);
    expect(await page.textContent('#feed li[data-folder="src/"] .app-feed-more')).toMatch(/^and \d+ more$/);
    await page.keyboard.press("Space");
    expect((await groups()).map((g: any[]) => g[1])).toEqual(["false", "false", "false", "false"]);
    expect(await page.$$("#feed .app-feed-line")).toEqual([]);
    await page.keyboard.press("Space");

    // The progress bar: the files done of the total, with the bytes.
    const bar = await page.$eval("#scan-bar", (e: any) => [e.tagName, e.value, e.max, e.getAttribute("aria-valuetext"), e.matches(":indeterminate")]);
    expect(bar.slice(0, 3)).toEqual(["PROGRESS", 60, 75]);
    expect(bar[3]).toMatch(/^60 of 75 files · \d+ (B|KB) of \d+ (B|KB)$/);
    expect(bar[4]).toBe(false);
    // The countdown: time left of the five minutes chosen.
    expect(await page.textContent("#countdown")).toMatch(/^Time left: 4:[45]\d of 5:00$/);
    expect(await page.getAttribute("#countdown", "data-near")).toBeNull();

    // Under a minute left: the countdown says so in words, in the warning tone (a fake clock moves 4 minutes on).
    await page.clock.fastForward(4 * 60_000);
    await page.waitForFunction(() => document.getElementById("countdown")!.hasAttribute("data-near"));
    expect(await page.textContent("#countdown")).toMatch(/^Time left: 0:5\d of 5:00 · under a minute$/);
    const tone = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.className = "badge badge-warn";
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(document.getElementById("countdown")!).color, want];
    });
    expect(tone[0]).toBe(tone[1]);
    release();
    app.inject = null;

    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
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

  it("never starts a scan of one repository with the folders chosen for another, even when they share a commit (Codex BR-5)", async () => {
    // acme/fork is a fork of acme/shop: the same commits, another repository (GitHub id 888).
    const FORK = "/repos/acme/fork";
    app.inject = async (req) => {
      if (!req.path.startsWith(FORK)) return undefined;
      const headers: Record<string, string> = {};
      if (req.auth) headers["authorization"] = req.auth;
      if (req.accept) headers["accept"] = req.accept;
      const res = await app.fake.fetch(req.url.replace(FORK, "/repos/acme/shop"), { headers });
      if (req.path !== FORK) return res;
      return app.fake.json(200, { ...((await res.json()) as object), id: 888, name: "fork", full_name: "acme/fork" });
    };
    const forkRequests = (kind: RegExp) => app.fake.requests.filter((r) => r.path.startsWith(FORK) && kind.test(r.path)).length;
    const context = await app.context();
    const { page, console } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    await connect(page, { token: "ghp_test" });
    await page.waitForSelector("#commits li");
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await page.waitForSelector("#go:not([disabled])");

    // A new lookup, for the fork, while the shop's folders are on screen: they go, and their Start button with them.
    await connect(page, { link: "https://github.com/acme/fork" });
    await page.waitForSelector("#folders", { state: "hidden" });
    await page.waitForFunction(() => document.getElementById("pick-repo")!.textContent === "acme/fork");
    expect(await page.isVisible("#folders")).toBe(false);
    expect(await page.isVisible("#go")).toBe(false);
    // Even pressed from a script, the old Start button starts nothing.
    await page.evaluate(() => document.getElementById("go")!.click());
    await page.waitForTimeout(500);
    expect(forkRequests(/\/git\//)).toBe(0);
    expect(page.workers()).toHaveLength(0);
    expect(await page.isVisible("#scanning")).toBe(false);

    // Picking the same commit in the fork reads the fork's own tree, afresh.
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await page.waitForSelector("#go:not([disabled])");
    expect(forkRequests(/\/git\/trees\//)).toBe(1);

    // A scan that fails leaves its feed on screen, frozen, with the unfinished folders marked failed and no Stop.
    const fork = app.inject;
    app.inject = (req, n) => (req.path.includes("/git/blobs/") ? app.fake.json(500, { message: "Server Error" }) : fork!(req, n));
    await page.click("#go");
    await page.waitForFunction(() => document.getElementById("pick-message")!.textContent !== "");
    expect(await page.isVisible("#scanning")).toBe(true);
    expect(await page.isVisible("#stop")).toBe(false);
    expect(await page.$$eval("#feed > li", (els: any[]) => els.map((e) => e.dataset.state))).toContain("failed");
    // It says so (not "Fetching files…"), and an opened folder lists no file as still fetching (Codex review 6 round 2, BR-15).
    expect(await page.textContent("#progress")).toBe("Failed while fetching files.");
    await page.click('#feed li[data-folder="src/"] button');
    expect(await page.$$('#feed .app-feed-line[data-state="fetching"]')).toEqual([]);
    expect((await page.$$('#feed .app-feed-line[data-state="interrupted"]')).length).toBeGreaterThan(0);
    // Choosing folders again clears it.
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    expect(await page.isVisible("#scanning")).toBe(false);
    expect(console.filter((m) => m.startsWith("pageerror"))).toEqual([]);
    app.inject = null;
    await context.close();
  }, 120_000);
});

void chromium;
