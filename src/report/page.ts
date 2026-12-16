// The page shell both reports share: one self-contained file (spec §7). The design tokens, the report's stylesheet
// and the fonts (Latin-subset WOFF2, as data: URLs) are inlined, and a Content-Security-Policy allows nothing to be
// fetched and no script or style but ours, by hash. Even if a repository's text escaped its escaping, it could not run
// a script or load anything (it could still navigate, which no CSP stops: escaping is the guard there).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { html, trusted, type Html } from "./html.ts";

const DS = new URL("../../design-system/", import.meta.url);
const HERE = new URL("./", import.meta.url);

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const minify = (css: string) => stripComments(css).replace(/\s+/g, " ").replace(/\s*([{};,>])\s*/g, "$1").replace(/:\s+/g, ":").trim();
// The HTML parser turns CRLF into LF before the browser hashes an inline script, so the hash must be of LF text: a
// checkout with CRLF line endings (Git for Windows' default) would otherwise block our own scripts.
const lf = (text: string) => text.replace(/\r\n?/g, "\n");

export type Assets = { style: string; scripts: string[]; csp: string };
/** Reads one of the files the page inlines: a design-system file by its name, or one of src/report's. */
export type AssetReader = (name: string) => string;

const ASSET_URL: Record<string, URL> = {
  "primitives.css": new URL("primitives.css", DS), "meaning.css": new URL("meaning.css", DS), "component.css": new URL("component.css", DS),
  "theme.js": new URL("theme.js", DS), "report.css": new URL("report.css", HERE), "page.js": new URL("page.js", HERE),
};
const readAsset: AssetReader = (name) => readFileSync(ASSET_URL[name]!, "utf8");

function inlineFonts(css: string): string {
  return css.replace(/url\('fonts\/([A-Za-z-]+\.woff2)'\)/g, (_, file: string) =>
    `url('data:font/woff2;base64,${readFileSync(new URL(`fonts/${file}`, DS)).toString("base64")}')`);
}

/** The stylesheet, the two scripts and the CSP that allows exactly them. */
export function buildAssets(read: AssetReader = readAsset): Assets {
  const css = ["primitives.css", "meaning.css", "component.css", "report.css"].map((f) => lf(read(f)));
  const style = inlineFonts(minify(css.join("\n")));
  if (/url\((?!'data:)/.test(style)) throw new Error("The report stylesheet refers to a file it doesn't inline.");
  const scripts = [lf(read("theme.js")), lf(read("page.js"))];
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
  return { style, scripts, csp };
}

/**
 * Every design token of the light scheme with its value resolved to raw text (`--map-pad` → `8px`), for the parts the
 * renderer lays out itself (the map's SVG, D-9). Throws on a token that is read but never defined, or a loop.
 */
export function resolveTokens(read: AssetReader = readAsset): Map<string, string> {
  const raw = new Map<string, string>();
  for (const file of ["primitives.css", "meaning.css", "component.css"])
    for (const block of stripComments(lf(read(file))).matchAll(/:root\s*\{([^}]*)\}/g))
      for (const m of block[1]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) raw.set(m[1]!, m[2]!.trim());
  const resolve = (value: string, seen: string[]): string =>
    value.replace(/var\((--[a-z0-9-]+)\)/g, (_, name: string) => {
      const next = raw.get(name);
      if (next === undefined || seen.includes(name)) throw new Error(`Design token ${name} is undefined or refers to itself.`);
      return resolve(next, [...seen, name]);
    });
  return new Map([...raw].map(([name, value]) => [name, resolve(value, [name])]));
}

/** A token that resolves to a length in px, as a number. */
export function tokenPx(tokens: Map<string, string>, name: string): number {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(tokens.get(name) ?? "");
  if (!m) throw new Error(`Design token ${name} is not a length in px.`);
  return Number(m[1]);
}

let cached: Assets | null = null;
const assets = () => (cached ??= buildAssets());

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
<meta name="generator" content="undergit">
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
