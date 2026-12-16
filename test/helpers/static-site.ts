// A static server for the built site, with production-equivalent headers (docs/architecture.md §7, §9): it serves
// dist/ the way Cloudflare Pages serves it (a folder's index.html at its address with a trailing slash; /x/index.html
// and /x redirect to /x/; nothing else) and applies the rules of dist/_headers. It runs inside Playwright's routing at
// the site's real origin, so the viewer's built-in origins and frame-ancestors are the production ones and nothing
// leaves the machine. Extra test-only files (the stand-in app page) are served with the headers given for them.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

export const SITE = "https://undergit.pages.dev";

export type Extra = { type: string; headers: Record<string, string>; body: string | Buffer };
export type Served = { url: string; status: number; frame: string };
export type Answer = { status: number; headers: Record<string, string>; body: string | Buffer };

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

/** The rules of a Pages _headers file: a path pattern (with `*` and `:name`), then indented `Name: value` lines. */
export function parseHeaders(text: string): { pattern: RegExp; headers: [string, string][] }[] {
  const rules: { pattern: RegExp; headers: [string, string][] }[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const re = line.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/:[A-Za-z]+/g, "[^/]+");
      rules.push({ pattern: new RegExp(`^${re}$`), headers: [] });
    } else {
      const i = line.indexOf(":");
      rules[rules.length - 1]!.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

export class StaticSite {
  readonly dist: string;
  readonly extra: Map<string, Extra>;
  readonly served: Served[] = [];
  readonly refused: string[] = [];
  /** Called before each response: "hang" never answers; a promise holds the answer until it settles. */
  delay: ((url: URL) => Promise<void> | "hang" | void) | null = null;
  /** Answers some addresses itself (the mocked /api/* of step D's tests); undefined lets the static files answer. */
  dynamic: ((url: URL, req: any) => Promise<Answer | undefined> | Answer | undefined) | null = null;
  private readonly rules: ReturnType<typeof parseHeaders>;

  constructor(dist: string, extra: Record<string, Extra> = {}) {
    this.dist = dist;
    this.extra = new Map(Object.entries(extra));
    this.rules = parseHeaders(readFileSync(join(dist, "_headers"), "utf8"));
  }

  /** The response Pages would give for a path: a file with its headers, a redirect, or 404. */
  respond(pathname: string): { status: number; headers: Record<string, string>; body: string | Buffer } {
    const extra = this.extra.get(pathname);
    if (extra) return { status: 200, headers: { "content-type": extra.type, ...extra.headers }, body: extra.body };
    const decoded = decodeURIComponent(pathname);
    if (decoded.includes("\0") || normalize(decoded) !== decoded) return { status: 404, headers: {}, body: "" };
    if (decoded.endsWith("/index.html")) return { status: 308, headers: { location: decoded.slice(0, -"index.html".length) }, body: "" };
    let file = join(this.dist, decoded);
    if (decoded.endsWith("/")) file = join(file, "index.html");
    else if (existsSync(file) && statSync(file).isDirectory()) return { status: 308, headers: { location: `${decoded}/` }, body: "" };
    if (!file.startsWith(this.dist) || !existsSync(file) || !statSync(file).isFile() || decoded.startsWith("/_headers"))
      return { status: 404, headers: { "content-type": "text/plain" }, body: "Not found" };
    const headers: Record<string, string> = { "content-type": TYPES[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream" };
    for (const r of this.rules) if (r.pattern.test(decoded)) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v;
    return { status: 200, headers, body: readFileSync(file) };
  }

  /** Serves the site on a Playwright browser context. Any other origin is refused and recorded. */
  async attach(context: { route(url: string, handler: (route: any) => unknown): Promise<void> }): Promise<void> {
    await context.route("**/*", async (route: any) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== SITE) {
        this.refused.push(req.url());
        return route.abort().catch(() => {});
      }
      const wait = this.delay?.(url);
      if (wait === "hang") return;
      if (wait) await wait;
      const r = (await this.dynamic?.(url, req)) ?? this.respond(url.pathname);
      let frame = "";
      try {
        frame = req.frame().url();
      } catch {
        frame = "(none)";
      }
      this.served.push({ url: req.url(), status: r.status, frame });
      // A navigation that was cancelled while it was held has nothing left to answer.
      await route.fulfill({ status: r.status, headers: r.headers, body: r.body }).catch(() => {});
    });
  }
}
