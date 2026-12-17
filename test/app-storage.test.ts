// What the app keeps in the browser (docs/architecture.md §6; D-18), in Chromium under production-equivalent headers,
// against the fake GitHub: the token only in the page's memory unless "Remember on this device" is ticked, and then
// only in localStorage under the signed-in email; "Forget token" across two tabs, stopping a running scan; saved
// scans in IndexedDB with the 50-scan question; download and load of a snapshot, with a tampered or oversized file
// refused; the last scan of the same repository shown as "since the last scan", and "compare with" a saved scan.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/node/scan.ts";
import { snapshotText } from "../src/web/app/snapshot-file.ts";
import { rmSync } from "node:fs";
import { AppSite, EMAIL, chromium, skipBrowser, connect, startScan, stored, viewerFrame } from "./helpers/app-site.ts";
import { buildCoreBundle } from "./helpers/core-bundle.ts";
import { FIXTURES, makeRepo, readTree, tempDir, type Repo } from "./helpers/repo.ts";

const TOKEN = "github_pat_memory_only_0123456789";
const KEPT = "github_pat_remembered_0123456789";

// Code passed to evaluate runs in the browser; the project is typed for Node, without the DOM library.
declare const document: any, location: any, navigator: any, localStorage: any;

describe.skipIf(skipBrowser("what the app keeps in the browser"))("what the app keeps in the browser", () => {
  const app = new AppSite();
  let repo: Repo;
  let v1: string;
  let v2: string;

  beforeAll(async () => {
    repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    v1 = repo.commit("first version");
    v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "second version");
    await app.start(repo.dir);
  }, 120_000);

  afterAll(async () => {
    await app.stop();
    repo?.cleanup();
  });

  const scanIn = async (page: any, sha: string) => {
    await page.check(`#commits input[value="${sha}"]`);
    await page.click("#scan");
    await startScan(page);
    return viewerFrame(page);
  };
  const githubAuth = (from: number) => new Set(app.log.slice(from).filter((l) => l.url.startsWith("https://api.github.com/") && l.method === "GET").map((l) => l.headers["authorization"] ?? null));

  it("keeps an unticked token in the page's memory only: sent to GitHub, never stored, gone with the tab", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    const from = app.log.length;
    await connect(page, { token: TOKEN });
    await scanIn(page, v1);
    expect(githubAuth(from)).toEqual(new Set([`Bearer ${TOKEN}`]));
    await page.click("#back");
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 1);
    expect(await stored(page)).not.toContain(TOKEN);
    await page.close(); // the tab closes
    const { page: next } = await app.page(context);
    await next.waitForSelector("#home:not([hidden])");
    expect(await next.inputValue("#token")).toBe("");
    expect(await next.isChecked("#remember")).toBe(false);
    expect(await stored(next)).not.toContain(TOKEN);
    await context.close();
  });

  it("keeps a ticked token under the signed-in email, and forgets it in every tab, stopping a running scan", async () => {
    const context = await app.context();
    const { page: a } = await app.page(context);
    await connect(a, { token: KEPT, remember: true });
    await a.waitForSelector("#commits li");
    expect(await a.evaluate(() => ({ ...localStorage }))).toMatchObject({ [`undergit-token:${EMAIL}`]: KEPT });
    const { page: b } = await app.page(context);
    await b.waitForSelector("#home:not([hidden])");
    expect(await b.inputValue("#token")).toBe(KEPT);
    expect(await b.isChecked("#remember")).toBe(true);
    // Tab b scans with the remembered token; its files are held until tab a forgets the token.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    app.inject = (req) => (req.path.includes("/git/blobs/") ? held.then(() => undefined) : undefined);
    const from = app.log.length;
    await connect(b);
    await b.check(`#commits input[value="${v2}"]`);
    await b.click("#scan");
    await startScan(b);
    await b.waitForFunction(() => /Fetching files/.test(document.getElementById("progress")!.textContent ?? ""));
    expect(githubAuth(from)).toEqual(new Set([`Bearer ${KEPT}`]));
    await a.click("#forget");
    await b.waitForFunction(() => document.getElementById("pick-message")!.textContent === "The token was forgotten, so the scan was stopped.");
    expect(b.workers()).toHaveLength(0);
    for (const p of [a, b]) {
      expect(await p.inputValue("#token")).toBe("");
      expect(await p.isChecked("#remember")).toBe(false);
      expect(await stored(p)).not.toContain(KEPT);
    }
    release();
    app.inject = null;
    await context.close();
  });

  it("unticking Remember takes the token out of storage and keeps it for this tab", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    await connect(page, { token: KEPT, remember: true });
    await page.waitForSelector("#commits li");
    expect(await stored(page)).toContain(KEPT);
    await page.uncheck("#remember");
    expect(await stored(page)).not.toContain(KEPT);
    const from = app.log.length;
    await page.click("#show-commits");
    await page.waitForFunction(() => document.querySelectorAll("#commits li").length === 2);
    expect(githubAuth(from)).toEqual(new Set([`Bearer ${KEPT}`]));
    await context.close();
  });

  it("shows the last saved scan of the same repository as \"since the last scan\", and compares with it", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    await connect(page);
    await scanIn(page, v1);
    await page.click("#back");
    await page.uncheck(`#commits input[value="${v1}"]`);
    const frame = await scanIn(page, v2);
    await frame.waitForSelector("#since", { state: "attached" });
    expect(await page.isVisible("#compare-with")).toBe(true);
    expect(await page.$$eval("#compare-with option", (o: any[]) => o.length)).toBe(1);
    await page.click("#compare-with-go");
    await page.waitForFunction(() => /→/.test(document.getElementById("report-title")!.textContent ?? ""));
    expect(await page.textContent("#report-title")).toBe(`acme/shop · ${v1.slice(0, 7)} → ${v2.slice(0, 7)}`);
    await context.close();
  });

  it("forgetting the token while the repository's details are on their way: no request with it follows, in this tab or from another (Codex CR-3)", async () => {
    for (const where of ["this tab", "another tab"] as const) {
      const token = `github_pat_forgotten_${where === "this tab" ? "here" : "there"}_0123456789`;
      const context = await app.context();
      const { page } = await app.page(context);
      const { page: other } = await app.page(context);
      await other.waitForSelector("#home:not([hidden])");
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      app.inject = (req) => (req.path === "/repos/acme/shop" ? held.then(() => undefined) : undefined);
      try {
        await connect(page, { token, remember: true });
        await expect.poll(() => app.log.some((l) => l.url === "https://api.github.com/repos/acme/shop" && l.headers["authorization"] === `Bearer ${token}`)).toBe(true);
        const from = app.log.length;
        await (where === "this tab" ? page : other).click("#forget");
        await page.waitForFunction(() => document.getElementById("token")!.value === "");
        release();
        await page.waitForTimeout(500);
        const after = app.log.slice(from).filter((l) => l.url.startsWith("https://api.github.com/"));
        expect(after.map((l) => l.url), where).toEqual([]);
        expect(await page.isVisible("#pick"), where).toBe(false);
        expect(await page.textContent("#connect-message"), where).toBe("The token was forgotten, so UnderGit stopped reading the repository.");
        expect(await stored(page), where).not.toContain(token);
      } finally {
        release();
        app.inject = null;
        await context.close();
      }
    }
  });

  it("compares two saved scans oldest commit first, from the saved list and from \"compare with\", whatever order they were scanned in (Codex CR-5)", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    // v2 is Friday's commit, scanned first; v1 an earlier commit, scanned after it.
    const later = scan({ dir: repo.dir, commit: v2, now: new Date("2026-12-14T09:00:00Z") });
    const earlier = scan({ dir: repo.dir, commit: v1, now: new Date("2026-12-14T10:00:00Z") });
    await page.evaluate(async ([email, rows]: [string, any[]]) => {
      const g = globalThis as any;
      const db: any = await new Promise((res) => (g.indexedDB.open(`undergit-scans:${email}`).onsuccess = (e: any) => res(e.target.result)));
      const t = db.transaction(["meta", "snapshots"], "readwrite");
      for (const [id, s, commitDate] of rows) {
        t.objectStore("meta").add({ id, savedAt: s.source.scannedAt, fullName: "acme/shop", githubRepoId: 777, commitSha: s.source.commitSha, commitDate,
          scannedAt: s.source.scannedAt, repoIdReason: null, from: "github", repoId: s.source.repoId, configHash: s.source.configHash, scope: "." });
        t.objectStore("snapshots").put(s, id);
      }
      await new Promise((res) => (t.oncomplete = res));
    }, [EMAIL, [[1, later, "2026-12-11T17:00:00.000Z"], [2, earlier, "2026-12-10T12:00:00.000Z"]]]);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 2);
    const expected = `acme/shop · ${v1.slice(0, 7)} → ${v2.slice(0, 7)}`;
    // From the saved list: tick both.
    await page.check('#saved-list [data-saved="1"] input');
    await page.check('#saved-list [data-saved="2"] input');
    await page.click("#saved-compare");
    await page.waitForFunction(() => /→/.test(document.getElementById("report-title")!.textContent ?? ""));
    expect(await page.textContent("#report-title")).toBe(expected);
    await page.click("#back");
    // From the report of the earlier commit (scanned last): "compare with" the other.
    await page.click('#saved-list [data-saved="2"] >> text=Open');
    await page.waitForFunction(() => !/→/.test(document.getElementById("report-title")!.textContent ?? "") && document.getElementById("compare-with-go")!.hidden === false);
    await page.click("#compare-with-go");
    await page.waitForFunction(() => /→/.test(document.getElementById("report-title")!.textContent ?? ""));
    expect(await page.textContent("#report-title")).toBe(expected);
    await context.close();
  });

  it("downloads a saved scan and loads it back; refuses a tampered or oversized file before saving it", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    await connect(page);
    await scanIn(page, v1);
    await page.click("#back");
    await page.waitForSelector("#saved-list [data-saved]");
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#saved-list [data-saved] >> text=Download")]);
    expect(download.suggestedFilename()).toBe(`shop-${v1.slice(0, 7)}.snapshot.json`);
    const text = readFileSync(await download.path(), "utf8");
    const s = JSON.parse(text);
    expect(text).toBe(snapshotText(s));
    expect(s.source.commitSha).toBe(v1);
    // Tampered: a count that can't be, an unknown field, another schema version. Each refused, nothing saved.
    const tampered = [
      { ...s, inventory: s.inventory.map((f: any, i: number) => (i === 0 ? { ...f, lines: -1 } : f)) },
      { ...s, extra: "<script>" },
      { ...s, schemaVersion: "999" },
    ];
    for (const t of tampered) {
      await page.setInputFiles("#load", { name: "snapshot.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(t)) });
      await page.waitForFunction(() => /can read/.test(document.getElementById("saved-message")!.textContent ?? ""));
      expect(await page.textContent("#saved-message")).toBe("That file isn't a snapshot this version of UnderGit can read.");
      await page.evaluate(() => (document.getElementById("saved-message")!.textContent = ""));
    }
    await page.setInputFiles("#load", { name: "big.json", mimeType: "application/json", buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 32) });
    await page.waitForFunction(() => /20 MB/.test(document.getElementById("saved-message")!.textContent ?? ""));
    expect(await page.$$eval("#saved-list [data-saved]", (e: any[]) => e.length)).toBe(1);
    // The downloaded file loads back and is shown; it replaces the same scan rather than adding a copy.
    await page.setInputFiles("#load", { name: "snapshot.json", mimeType: "application/json", buffer: Buffer.from(text) });
    const frame = await viewerFrame(page);
    expect(await frame.textContent(".top-title")).toBe("shop");
    await page.click("#back");
    await page.waitForFunction(() => /loaded from a file/.test(document.getElementById("saved-list")!.textContent ?? ""));
    await context.close();
  });

  it("at 50 saved scans asks which to delete before saving another, and deletes nothing unasked", async () => {
    const context = await app.context();
    const { page } = await app.page(context);
    await page.waitForSelector("#home:not([hidden])");
    const snap = scan({ dir: repo.dir, commit: v1, now: new Date("2026-12-01T00:00:00Z") });
    await page.evaluate(async ([email, s]: [string, any]) => {
      const g = globalThis as any;
      const db: any = await new Promise((res) => (g.indexedDB.open(`undergit-scans:${email}`).onsuccess = (e: any) => res(e.target.result)));
      const t = db.transaction(["meta", "snapshots"], "readwrite");
      for (let i = 1; i <= 50; i++) {
        const sha = i.toString(16).padStart(40, "0");
        t.objectStore("meta").add({ id: i, savedAt: `2026-12-01T00:00:${String(i).padStart(2, "0")}.000Z`, fullName: `acme/old-${i}`, githubRepoId: 1000 + i, commitSha: sha,
          scannedAt: s.source.scannedAt, repoIdReason: i === 50 ? "history-too-long" : null, from: "github", repoId: null, configHash: s.source.configHash, scope: "." });
        t.objectStore("snapshots").put({ ...s, source: { ...s.source, commitSha: sha } }, i);
      }
      await new Promise((res) => (t.oncomplete = res));
    }, [EMAIL, snap]);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 50);
    expect(await page.textContent('#saved-list [data-saved="50"]')).toContain("first commit unknown: history too long to check");
    // A new scan: the question, and "don't save" keeps all 50.
    await connect(page);
    await scanIn(page, v1);
    await page.waitForSelector("#question:not([hidden])");
    expect(await page.$$eval("#question-list li", (e: any[]) => e.length)).toBe(50);
    await page.click("#question-skip");
    await page.click("#back");
    await page.waitForFunction(() => document.querySelectorAll("#saved-list [data-saved]").length === 50);
    expect(await page.textContent("#saved-list")).not.toContain("acme/shop");
    // Again, and delete the third: the new scan takes its place.
    expect(await page.isChecked(`#commits input[value="${v1}"]`)).toBe(true); // still ticked from the last scan
    await page.click("#scan");
    await startScan(page);
    await page.waitForSelector("#question:not([hidden])");
    await page.click("#question-list li:nth-child(3) >> text=Delete this one");
    await page.click("#back");
    await page.waitForFunction(() => /acme\/shop/.test(document.getElementById("saved-list")!.textContent ?? ""));
    const names = await page.$$eval("#saved-list .app-item-title", (e: any[]) => e.map((x) => x.textContent));
    expect(names).toHaveLength(50);
    expect(names).not.toContain("acme/old-48"); // the third newest
    await context.close();
  });

  it("sent the token only to api.github.com, in the Authorization header", () => {
    expect(app.site.refused).toEqual([]);
    for (const l of app.log) {
      const text = `${l.url} ${JSON.stringify(l.headers)} ${l.body ?? ""}`;
      const github = new URL(l.url).origin === "https://api.github.com";
      if (!github || l.url.includes("github_pat")) expect(text).not.toMatch(/github_pat/);
      else if (l.headers["authorization"]) expect(l.headers["authorization"]).toMatch(/^Bearer github_pat_(memory_only|remembered|forgotten_here|forgotten_there)_0123456789$/);
    }
    expect(app.usage.every((u) => Object.keys(u as object).sort().join() === "bytes,errorKind,files,kind,ms")).toBe(true);
  });
});

describe.skipIf(skipBrowser("saved scans across two connections"))("saved scans saved through two connections at once (Codex CR-9)", () => {
  const ORIGIN = "http://undergit.test";
  const out = tempDir("undergit-saved-");
  let code = "";
  let browser: any;

  beforeAll(async () => {
    code = (await buildCoreBundle(out, join(import.meta.dirname, "..", "src", "web", "app", "ui", "saved.ts"))).code;
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    rmSync(out, { recursive: true, force: true });
  });

  it("re-checks the limit and the scan a new one replaces inside the transaction that writes, and says when a deletion must be chosen", async () => {
    const context = await browser.newContext();
    await context.route("**/*", (route: any) => {
      const url = new URL(route.request().url());
      if (url.origin !== ORIGIN) return route.abort();
      if (url.pathname === "/saved.js") return route.fulfill({ status: 200, headers: { "content-type": "text/javascript" }, body: code });
      return route.fulfill({ status: 200, headers: { "content-type": "text/html" }, body: "<!DOCTYPE html><title>saved</title>" });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/`);
    const r = await page.evaluate(async () => {
      const m = await (globalThis as any).eval('import("/saved.js")'); // as a string, so the test runner leaves it alone
      const scanOf = (sha: string, repo = 1) => ({
        snapshot: { source: { commitSha: sha.padStart(40, "0"), scope: ".", configHash: "h", repoId: "r", scannedAt: "2026-12-17T00:00:00.000Z" } },
        fullName: `acme/r${repo}`, githubRepoId: repo, commitSha: sha.padStart(40, "0"), commitDate: null, repoIdReason: null, from: "github",
      });
      const [a, b] = [await m.SavedScans.open("x@example.com"), await m.SavedScans.open("x@example.com")];
      for (let i = 1; i <= 49; i++) await a.add(scanOf(i.toString(16)));
      // Two different scans finish at once in two tabs: one is saved, the other must ask which to delete.
      const two = await Promise.all([a.add(scanOf("aa")), b.add(scanOf("bb"))]);
      const full = two.filter((x: unknown) => x === "full").length;
      const count = (await a.list()).length;
      // The visitor chose a scan to delete: the new one takes its place, in the same transaction.
      const dropped = (await a.list()).find((x: any) => x.commitSha === "1".padStart(40, "0")).id;
      const replaced = await b.add(scanOf(two[0] === "full" ? "aa" : "bb"), dropped);
      const after = await a.list();
      // The same commit saved at once through both: the second replaces the first, no copy.
      const [c, d] = [await m.SavedScans.open("y@example.com"), await m.SavedScans.open("y@example.com")];
      await c.add(scanOf("cc", 2));
      await Promise.all([c.add(scanOf("cc", 2)), d.add(scanOf("cc", 2))]);
      const same = (await c.list()).length;
      return { full, count, replaced: replaced !== "full", after: after.length, droppedGone: !after.some((x: any) => x.id === dropped), same };
    });
    expect(r).toEqual({ full: 1, count: 50, replaced: true, after: 50, droppedGone: true, same: 1 });
    await context.close();
  });
});
