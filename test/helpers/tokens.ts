// The design tokens as the tests read them (test/ui-tokens.test.ts, test/hero-tokens.test.ts): a stylesheet's custom
// properties by selector, a token resolved to its raw value in either scheme, and WCAG contrast.
import { readFileSync } from "node:fs";

export const readCss = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
export const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties declared in each rule whose selector is exactly `selector`. */
export function block(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]!.trim() !== selector) continue;
    for (const d of m[2]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(d[1]!, d[2]!.trim());
  }
  return out;
}

export type RGBA = [number, number, number, number];
export function rgba(v: string): RGBA {
  if (/^#[0-9a-f]{6}$/i.test(v)) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1) as RGBA;
  const m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (!m) throw new Error(`not a colour: ${v}`);
  const p = m[1]!.split(",").map(Number);
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
}
/** `fg` laid over `bg` at `alpha` (and its own alpha). */
export const over = (fg: RGBA, bg: RGBA, alpha = 1): RGBA => [0, 1, 2].map((i) => fg[i]! * fg[3] * alpha + bg[i]! * (1 - fg[3] * alpha)).concat(1) as RGBA;
const lum = (c: RGBA) => {
  const [r, g, b] = c.slice(0, 3).map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const ratio = (fg: RGBA, bg: RGBA) => { const a = lum(over(fg, bg)) + 0.05, b = lum(bg) + 0.05; return Math.max(a, b) / Math.min(a, b); };

/**
 * Every token of the given stylesheets in one scheme, resolved through var() to its raw text: each file's `:root`
 * rules, then for dark its `:root[data-scheme="dark"]` rules, in the order given (a later file wins).
 */
export function resolver(files: string[], scheme: "light" | "dark"): (name: string) => string {
  const vars = new Map<string, string>();
  for (const css of files) {
    for (const [k, v] of block(css, ":root")) vars.set(k, v);
    if (scheme === "dark") for (const [k, v] of block(css, ':root[data-scheme="dark"]')) vars.set(k, v);
  }
  const resolve = (name: string, depth = 0): string => {
    const v = vars.get(name);
    if (v === undefined || depth > 8) throw new Error(`cannot resolve ${name}`);
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v);
    return ref ? resolve(ref[1]!, depth + 1) : v;
  };
  return resolve;
}
