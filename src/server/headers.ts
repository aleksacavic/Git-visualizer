// Response headers (docs/architecture.md §8, §9): the rules of a Pages `_headers` file, read the way Pages reads them,
// and the headers the middleware puts on every response. `npm run build` writes dist/_headers (the viewer's, the app's
// and the site's rules); the middleware applies the same text itself (functions/_middleware.ts), so a response gets
// its headers whether or not Pages applies `_headers` to it. Platform-free: the Functions, the build and the tests use it.

export type Rule = { pattern: RegExp; headers: [string, string][] };

/** The rules of a Pages _headers file: a path pattern (with `*` and `:name`), then indented `Name: value` lines. */
export function parseHeaders(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const re = line.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/:[A-Za-z]+/g, "[^/]+");
      rules.push({ pattern: new RegExp(`^${re}$`), headers: [] });
    } else {
      const i = line.indexOf(":");
      const last = rules[rules.length - 1];
      if (!last || i < 0) throw new Error("A _headers line that isn't under a path, or has no name.");
      last.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
  return rules;
}

/** Every header the rules give one path, lower-cased names. A rule setting a header another already set is an error. */
export function headersFor(rules: Rule[], path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rules)
    if (r.pattern.test(path))
      for (const [k, v] of r.headers) {
        const name = k.toLowerCase();
        if (name in out) throw new Error(`Two _headers rules set ${name} for ${path}.`);
        out[name] = v;
      }
  return out;
}

/** On every response (§8): no sniffing, a strict referrer, a minimal Permissions-Policy, HSTS. */
export const BASE_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()",
  "strict-transport-security": "max-age=31536000",
};

/** The base set's Permissions-Policy with clipboard writing allowed to the page itself ("Copy as a prompt"). */
export const clipboardPermissions = (): string => BASE_HEADERS["permissions-policy"]!.replace("clipboard-write=()", "clipboard-write=(self)");

/**
 * One rule of a `_headers` file. With `base`, the rule starts from BASE_HEADERS, which `headers` may replace, so the
 * file and the middleware share one base set (audit P6-5).
 */
export function headerRule(path: string, headers: Record<string, string>, base = true): string {
  const h: Record<string, string> = base ? { ...BASE_HEADERS } : {};
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  return `${path}\n${Object.entries(h).map(([k, v]) => `  ${k}: ${v}`).join("\n")}\n`;
}

/** The public pages' policy (landing, privacy, terms, sample, the 404 page and the server's own small pages). */
export const SITE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The policy of a response the middleware makes itself (refusals, JSON): nothing may load, nothing may frame it. */
export const NONE_CSP = "default-src 'none'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Whether a path is behind Access (§9): /app, /admin, /api and everything under them, in any letter case. */
export function gatedArea(path: string): "app" | "admin" | "api-admin" | "api" | null {
  const p = path.toLowerCase();
  const under = (a: string) => p === a || p.startsWith(`${a}/`);
  if (under("/api/admin")) return "api-admin";
  if (under("/api")) return "api";
  if (under("/admin")) return "admin";
  if (under("/app")) return "app";
  return null;
}
