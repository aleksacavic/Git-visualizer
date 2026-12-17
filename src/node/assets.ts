// The report's assets, prepared for the core renderer (docs/architecture.md §4): the design tokens, the report's
// stylesheet and the fonts (Latin-subset WOFF2, as data: URLs) read from disk and inlined, and a Content-Security-Policy
// that allows nothing to be fetched and no script or style but ours, by hash (src/report/shell.ts says why).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PageAssets } from "../report/shell.ts";
import { faviconSvg } from "../report/mark.ts";

const DS = new URL("../../design-system/", import.meta.url);
const HERE = new URL("../report/", import.meta.url); // report.css and page.js

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const minify = (css: string) => stripComments(css).replace(/\s+/g, " ").replace(/\s*([{};,>])\s*/g, "$1").replace(/:\s+/g, ":").trim();
// The HTML parser turns CRLF into LF before the browser hashes an inline script, so the hash must be of LF text: a
// checkout with CRLF line endings (Git for Windows' default) would otherwise block our own scripts.
const lf = (text: string) => text.replace(/\r\n?/g, "\n");

export type Assets = PageAssets;
/** Reads one of the files the page inlines: a design-system file by its name, or one of src/report's. */
export type AssetReader = (name: string) => string;

const ASSET_URL: Record<string, URL> = {
  "primitives.css": new URL("primitives.css", DS), "meaning.css": new URL("meaning.css", DS), "component.css": new URL("component.css", DS),
  "theme.js": new URL("theme.js", DS), "report.css": new URL("report.css", HERE), "page.js": new URL("page.js", HERE),
};
export const readAsset: AssetReader = (name) => readFileSync(ASSET_URL[name]!, "utf8");
/** The text the HTML parser hashes: line endings as LF (see `lf` above). */
export const asHashed = lf;

function inlineFonts(css: string): string {
  return css.replace(/url\('fonts\/([A-Za-z-]+\.woff2)'\)/g, (_, file: string) =>
    `url('data:font/woff2;base64,${readFileSync(new URL(`fonts/${file}`, DS)).toString("base64")}')`);
}

/** The named stylesheets, joined and minified, with the fonts inlined as data: URLs. */
export function inlineStylesheet(files: string[], read: AssetReader = readAsset): string {
  const style = inlineFonts(minify(files.map((f) => lf(read(f))).join("\n")));
  if (/url\((?!'data:)/.test(style)) throw new Error("The report stylesheet refers to a file it doesn't inline.");
  return style;
}

/**
 * The favicon's colours from the design tokens (branding/README.md, "Colours"): the ink is --bb-text, light and dark,
 * and the found dot --bb-brand-you. Read from primitives.css, so no colour is typed twice.
 */
export function faviconColours(read: AssetReader = readAsset): { ink: string; inkDark: string; found: string } {
  const css = stripComments(lf(read("primitives.css")));
  const value = (selector: string, name: string) => {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (m[1]!.trim() !== selector) continue;
      const v = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(m[2]!)?.[1]?.trim();
      if (v) return v;
    }
    throw new Error(`primitives.css sets no ${name} under ${selector}.`);
  };
  return { ink: value(":root", "--bb-text"), inkDark: value(':root[data-scheme="dark"]', "--bb-text"), found: value(":root", "--bb-brand-you") };
}

/** The favicon (src/report/mark.ts) in the tokens' colours: the site serves it as /favicon.svg. */
export const favicon = (read: AssetReader = readAsset): string => faviconSvg(faviconColours(read));

/** The favicon as a data: URL, for the one-file report (its CSP allows `img-src data:` and nothing else). */
export const faviconDataUrl = (read: AssetReader = readAsset): string => `data:image/svg+xml,${encodeURIComponent(favicon(read))}`;

/** The stylesheet, the two scripts, the favicon and the CSP that allows exactly them. */
export function buildAssets(read: AssetReader = readAsset): Assets {
  const style = inlineStylesheet(["primitives.css", "meaning.css", "component.css", "report.css"], read);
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
  // The favicon's colours always come from the design tokens on disk, whatever reader the stylesheet came from.
  return { style, scripts, csp, icon: faviconDataUrl() };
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
