// Shared by the viewer's browser tests: Chromium from Playwright (pre-installed; skipped where it isn't), the built
// site served at its production origin with production-equivalent headers, and the stand-in app page.
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
import type { ShowData } from "../../src/web/viewer/protocol.ts";
import { buildViewerSite, type ViewerSite } from "./viewer-site.ts";
import { SITE } from "./static-site.ts";
import { tempDir } from "./repo.ts";

// Code passed to evaluate runs in the browser; the project is typed for Node, without the DOM library.
export type Browser = { newContext(o?: object): Promise<any>; close(): Promise<void> };
export let chromium: { launch(): Promise<Browser> } | undefined;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

export type Host = { page: any; console: string[]; events(): Promise<string[]>; frame(): Promise<any>; show(d: ShowData): Promise<void> };

export class ViewerBrowser {
  browser!: Browser;
  context!: any;
  built!: ViewerSite;
  private readonly dist = tempDir("undergit-viewer-");

  async start(options: object = {}): Promise<void> {
    this.built = await buildViewerSite(this.dist);
    this.browser = await chromium!.launch();
    this.context = await this.browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1280, height: 900 }, ...options });
    await this.built.site.attach(this.context);
  }

  async stop(): Promise<void> {
    await this.browser?.close();
    rmSync(this.dist, { recursive: true, force: true });
  }

  get site() {
    return this.built.site;
  }

  /** A fresh stand-in app page; every console message and page error of it and its frames is kept. */
  async host(query = ""): Promise<Host> {
    const page = await this.context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    await page.goto(`${SITE}/app/${query}`);
    return {
      page,
      console,
      events: () => page.evaluate(() => (globalThis as any).host.events.slice()),
      frame: async () => (await page.waitForSelector("iframe.viewer-frame", { state: "attached" })).contentFrame(),
      show: (d: ShowData) => page.evaluate((x: ShowData) => (globalThis as any).host.show(x), d),
    };
  }
}

/** Waits until the host's log holds `event` at least `n` times. */
export async function waitFor(h: Host, event: string, n = 1, timeout = 15_000): Promise<string[]> {
  try {
    await h.page.waitForFunction(([e, k]: [string, number]) => (globalThis as any).host.events.filter((x: string) => x === e).length >= k, [event, n], { timeout });
  } catch (err) {
    throw new Error(`waited for ${n} × ${event}; the host saw ${JSON.stringify(await h.events())}`, { cause: err });
  }
  return h.events();
}
