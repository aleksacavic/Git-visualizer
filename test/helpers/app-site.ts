// The built site for the app's browser tests (docs/architecture.md §10, §12 step D): `npm run build`'s output
// (src/web/build/build.ts: the viewer, the app and dist/_headers) in a temporary dist/, served by StaticSite at the
// production origin with dist/_headers applied; UnderGit's /api/me and /api/usage mocked (step E builds them); and a
// fake GitHub answering at the real https://api.github.com through Playwright's routing, with GitHub's CORS headers.
// Every request any page or worker makes is logged (address, method, headers, body); anything to another origin is
// refused and recorded. Nothing leaves the machine.
import { rmSync } from "node:fs";
import { buildSite } from "../../src/web/build/build.ts";
import { GITHUB_EXPOSES } from "./csp.ts";
import { FakeGitHub, type FakeOptions, type FakeRequest } from "./fake-github.ts";
import { StaticSite, SITE } from "./static-site.ts";
import { tempDir } from "./repo.ts";
import { chromium, skipBrowser, type Browser } from "./chromium.ts";

export { chromium, skipBrowser, SITE };

export const EMAIL = "owner@example.com";

export type Logged = { url: string; method: string; headers: Record<string, string>; body: string | null };
export type ApiMode = { me: "ok" | "not_approved" | "error"; usage: "ok" | "not_approved" };
type Inject = (req: FakeRequest, n: number) => Response | Promise<Response | undefined> | undefined;

export class AppSite {
  browser!: Browser;
  site!: StaticSite;
  fake!: FakeGitHub;
  readonly dist = tempDir("undergit-app-");
  readonly log: Logged[] = [];
  readonly usage: unknown[] = [];
  api: ApiMode = { me: "ok", usage: "ok" };
  /** Answers GitHub requests before the fake does (failures, holds); undefined lets the fake answer. */
  inject: Inject | null = null;

  async start(repoDir: string, o: FakeOptions = {}): Promise<void> {
    await buildSite(this.dist);
    this.fake = new FakeGitHub(repoDir, { owner: "acme", name: "shop", id: 777, ...o, intercept: (req, n) => this.inject?.(req, n) });
    this.site = new StaticSite(this.dist);
    this.site.dynamic = (url, req) => this.answerApi(url, req);
    this.browser = await chromium.launch();
  }

  async stop(): Promise<void> {
    await this.browser?.close();
    rmSync(this.dist, { recursive: true, force: true });
  }

  /** A fresh browser context (its own storage) with the site, the fake GitHub and the log attached. */
  async context(options: object = {}): Promise<any> {
    const context = await this.browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1280, height: 900 }, ...options });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: SITE });
    await this.site.attach(context);
    await context.route("https://api.github.com/**", async (route: any) => {
      const req = route.request();
      const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": GITHUB_EXPOSES };
      if (req.method() === "OPTIONS")
        return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "Authorization, Accept", "access-control-allow-methods": "GET" } });
      const res = await this.fake.fetch(req.url(), { headers: await req.allHeaders() });
      const h: Record<string, string> = { ...cors };
      res.headers.forEach((v, k) => (h[k] = v));
      await route.fulfill({ status: res.status, headers: h, body: Buffer.from(await res.arrayBuffer()) }).catch(() => {});
    });
    // Registered last, so it sees every request first; then the routes above answer it.
    await context.route("**/*", async (route: any) => {
      const req = route.request();
      this.log.push({ url: req.url(), method: req.method(), headers: await req.allHeaders(), body: req.postData() });
      await route.fallback();
    });
    return context;
  }

  /** A new app page in `context`, with every console message and page error kept. */
  async page(context: any, hash = ""): Promise<{ page: any; console: string[] }> {
    const page = await context.newPage();
    const console: string[] = [];
    page.on("console", (m: any) => console.push(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (e: any) => console.push(`pageerror: ${e}`));
    await page.goto(`${SITE}/app/${hash}`);
    return { page, console };
  }

  private answerApi(url: URL, req: any) {
    const json = (status: number, body: unknown) => ({ status, headers: { "content-type": "application/json", "cache-control": "private, no-store" }, body: JSON.stringify(body) });
    if (url.pathname === "/api/me") {
      if (this.api.me === "not_approved") return json(403, { error: "not_approved" });
      if (this.api.me === "error") return json(500, { error: "unavailable" });
      return json(200, { email: EMAIL, owner: true });
    }
    if (url.pathname === "/api/usage") {
      if (req.method() !== "POST") return json(405, { error: "method" });
      this.usage.push(JSON.parse(req.postData() ?? "null"));
      return this.api.usage === "not_approved" ? json(403, { error: "not_approved" }) : json(200, { ok: true });
    }
    return undefined;
  }
}

/** Fills the link (and token), finds the commits and waits for the list. */
export async function connect(page: any, o: { link?: string; token?: string; remember?: boolean } = {}): Promise<void> {
  await page.fill("#link", o.link ?? "https://github.com/acme/shop");
  if (o.token !== undefined) await page.fill("#token", o.token);
  if (o.remember) await page.check("#remember");
  await page.click("#find");
}

/** On the folder screen (after Scan or Compare): waits for the folders, then starts the scan with every folder ticked. */
export async function startScan(page: any): Promise<void> {
  await page.waitForSelector("#go:not([disabled])", { timeout: 60_000 });
  await page.click("#go");
}

/** The viewer's frame, once it has shown something. */
export async function viewerFrame(page: any): Promise<any> {
  const handle = await page.waitForSelector("iframe.viewer-frame", { state: "attached", timeout: 60_000 });
  const frame = await handle.contentFrame();
  await frame.waitForSelector(".panel", { state: "attached", timeout: 60_000 });
  return frame;
}

/** Everything the page's origin keeps (localStorage, sessionStorage, every IndexedDB record), as one string. */
export async function stored(page: any): Promise<string> {
  return page.evaluate(async () => {
    const g = globalThis as any;
    const parts: string[] = [JSON.stringify({ ...g.localStorage }), JSON.stringify({ ...g.sessionStorage })];
    for (const info of await g.indexedDB.databases()) {
      const db: any = await new Promise((res, rej) => {
        const r = g.indexedDB.open(info.name);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const name of db.objectStoreNames) {
        const all = await new Promise((res) => {
          const r = db.transaction(name).objectStore(name).getAll();
          r.onsuccess = () => res(r.result);
        });
        parts.push(JSON.stringify(all));
      }
      db.close();
    }
    return parts.join("\n");
  });
}
