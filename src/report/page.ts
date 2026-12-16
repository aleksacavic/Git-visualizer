// The page shell both reports share: one self-contained file (spec §7). The design tokens, the report's stylesheet
// and the fonts (Latin-subset WOFF2, as data: URLs) are inlined, and a Content-Security-Policy allows nothing to be
// fetched and no script but the two of ours, by hash. Even if a repository's text escaped its escaping, it could
// neither run nor phone home.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { html, trusted, type Html } from "./html.ts";

const DS = new URL("../../design-system/", import.meta.url);
const HERE = new URL("./", import.meta.url);

const read = (base: URL, path: string) => readFileSync(new URL(path, base), "utf8");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const minify = (css: string) => stripComments(css).replace(/\s+/g, " ").replace(/\s*([{};,>])\s*/g, "$1").replace(/:\s+/g, ":").trim();

function inlineFonts(css: string): string {
  return css.replace(/url\('fonts\/([A-Za-z-]+\.woff2)'\)/g, (_, file: string) =>
    `url('data:font/woff2;base64,${readFileSync(new URL(`fonts/${file}`, DS)).toString("base64")}')`);
}

let cached: { style: string; scripts: string[]; csp: string } | null = null;

function assets() {
  if (cached) return cached;
  const css = ["primitives.css", "meaning.css", "component.css"].map((f) => read(DS, f)).concat(read(HERE, "report.css"));
  const style = inlineFonts(minify(css.join("\n")));
  if (/url\((?!'data:)/.test(style)) throw new Error("The report stylesheet refers to a file it doesn't inline.");
  const scripts = [read(DS, "theme.js"), read(HERE, "page.js")];
  const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
  const csp = [
    "default-src 'none'",
    `style-src ${hash(style)}`,
    "font-src data:",
    "img-src data:",
    `script-src ${scripts.map(hash).join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  cached = { style, scripts, csp };
  return cached;
}

/** A complete document. `title` and `body` are built with `html`, so repository text in them is already escaped. */
export function page(title: string, body: Html): string {
  const a = assets();
  // theme.js runs in <head>, before the first paint (no flash of the wrong theme); page.js after the body is parsed.
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${a.csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="gitviz">
<title>${title}</title>
<script>${trusted(a.scripts[0]!)}</script>
<style>${trusted(a.style)}</style>
</head>
<body>
${body}
<script>${trusted(a.scripts[1]!)}</script>
</body>
</html>
`.text;
}
