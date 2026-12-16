// The pages in a real browser (audit P4-11): loaded from file://, they make no request, log nothing, break no CSP rule,
// and the theme switch works. Skipped where Playwright and its Chromium can't be found (the tool itself never needs them).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import { renderReport } from "../src/report/report.ts";
import { renderCompare } from "../src/report/compare-page.ts";
import { FIXTURES, makeRepo, readTree, tempDir } from "./helpers/repo.ts";

// Code passed to page.evaluate runs in the browser; the project is typed for Node, without the DOM library.
declare const document: any;
type Browser = { newContext(o: object): Promise<any>; close(): Promise<void> };
let chromium: { launch(): Promise<Browser> } | undefined;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

describe.skipIf(!chromium)("the pages in Chromium", () => {
  let browser: Browser;
  const pages: string[] = [];

  beforeAll(async () => {
    browser = await chromium!.launch();
    const repo = makeRepo(readTree(join(FIXTURES, "03-next-boundaries")));
    const a = scan({ dir: repo.dir, commit: repo.commit("one") });
    repo.write({ "src/extra.ts": "export const x = 1;\n" });
    const b = scan({ dir: repo.dir, commit: repo.commit("two") });
    const out = tempDir("undergit-browser-");
    writeFileSync(join(out, "report.html"), renderReport(a));
    writeFileSync(join(out, "compare.html"), renderCompare(compareSnapshots(a, b)));
    pages.push(join(out, "report.html"), join(out, "compare.html"));
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  it("load with no request, console message, script error or CSP violation, in light and dark", async () => {
    for (const file of pages)
      for (const colorScheme of ["light", "dark"]) {
        const ctx = await browser.newContext({ colorScheme });
        const page = await ctx.newPage();
        const issues: string[] = [];
        const url = pathToFileURL(file).href;
        page.on("console", (m: any) => issues.push(`console ${m.type()}: ${m.text()}`));
        page.on("pageerror", (e: Error) => issues.push(`error: ${e.message}`));
        page.on("request", (r: any) => r.url() !== url && !r.url().startsWith("data:") && issues.push(`request: ${r.url()}`));
        await page.addInitScript(() =>
          document.addEventListener("securitypolicyviolation", (e: any) => console.error("CSP", e.violatedDirective)),
        );
        await page.goto(url);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.getAttribute("data-scheme"))).toBe(colorScheme);
        expect(await page.evaluate(() => [...document.fonts].filter((f: any) => f.status === "loaded").length)).toBeGreaterThanOrEqual(3);
        expect(issues, `${file} (${colorScheme})`).toEqual([]);
        await ctx.close();
      }
  }, 60_000);

  it("the Light / Dark / Auto switch changes the scheme and marks the pressed button", async () => {
    const ctx = await browser.newContext({ colorScheme: "light" });
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(pages[0]!).href);
    const state = () =>
      page.evaluate(() => ({
        scheme: document.documentElement.getAttribute("data-scheme"),
        pressed: [...document.querySelectorAll("[aria-pressed=true]")].map((b: any) => b.getAttribute("data-theme-choice")),
      }));
    await page.click("[data-theme-choice=dark]");
    expect(await state()).toEqual({ scheme: "dark", pressed: ["dark"] });
    await page.click("[data-theme-choice=system]");
    expect(await state()).toEqual({ scheme: "light", pressed: ["system"] });
    await ctx.close();
  }, 60_000);
});
