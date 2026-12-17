// Checks that a page holds only UnderGit's own markup: shared by the report tests and the audit tests.
import { createHash } from "node:crypto";
import { expect } from "vitest";
import { MARK } from "../../src/report/mark.ts";
import { escapeText } from "../../src/report/html.ts";
import { faviconDataUrl } from "../../src/node/assets.ts";

/**
 * UnderGit's own constant markup (D-26): the favicon in the head and the Hollow mark in the top bar. Each must be
 * there exactly once, as written here, and is set aside before the checks below, which stay as strict as before for
 * everything else (no <link>, no <circle>, no href but a fragment).
 */
const OWN = [`<link rel="icon" href="${escapeText(faviconDataUrl())}" type="image/svg+xml">`, MARK];

// Every element the two pages are built from. Anything else in the output came from somewhere it shouldn't.
const TAGS = new Set(["html", "head", "meta", "title", "script", "style", "body", "header", "div", "span", "nav", "a", "button", "main",
  "p", "h1", "h2", "h3", "h4", "section", "details", "summary", "ul", "li", "code", "strong", "table", "thead", "tbody", "tr", "th",
  "td", "svg", "rect", "text", "g", "path", "defs", "marker", "br", "dl", "dt", "dd", "footer"]);

function markupOf(page: string) {
  const inline = [...page.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)];
  const rest = page.replace(/<(script|style)>[\s\S]*?<\/\1>/g, "<$1></$1>");
  const tags = new Set([...rest.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)/g)].map((m) => m[1]!.toLowerCase()));
  return { inline, rest, tags };
}

export function expectSafe(whole: string) {
  let page = whole;
  for (const part of OWN) {
    expect(page.split(part).length - 1, `UnderGit's own ${part.slice(0, 20)}… once`).toBe(1);
    page = page.replace(part, "");
  }
  const { inline, rest, tags } = markupOf(page);
  for (const t of tags) expect(TAGS.has(t), `unexpected element <${t}>`).toBe(true);
  expect(inline.map((m) => m[1])).toEqual(["script", "style", "script"]);
  // Attribute names of every tag (quoted values, which hold escaped text, set aside): no event handler, no URL.
  for (const tag of rest.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const names = [...tag[0].replace(/"[^"]*"/g, '""').matchAll(/\s([^\s=>]+)=/g)].map((m) => m[1]!.toLowerCase());
    for (const n of names) expect(n, `attribute ${n} in ${tag[0].slice(0, 80)}`).toMatch(/^(lang|charset|http-equiv|content|name|class|id|href|role|aria-[a-z]+|type|data-theme-choice|viewbox|preserveaspectratio|x|y|width|height|rx|d|marker-start|marker-end|markerunits|text-anchor|refx|refy|markerwidth|markerheight|orient)$/);
  }
  for (const m of rest.matchAll(/\shref="([^"]*)"/g)) expect(m[1]).toMatch(/^#[a-z]+$/);
  for (const m of rest.matchAll(/url\(([^)]*)\)/g)) expect(m[1]).toMatch(/^#gv-arrow-[a-z]+$/);
  expect(page).not.toMatch(/https?:\/\//);
  // The CSP allows nothing to load, and only our own inline script and style, by hash.
  const csp = (/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)?.[1] ?? "").replace(/&#39;/g, "'");
  const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain(`script-src ${hash(inline[0]![2]!)} ${hash(inline[2]![2]!)}`);
  expect(csp).toContain(`style-src ${hash(inline[1]![2]!)}`);
  expect(csp).not.toContain("unsafe");
}

