// UnderGit's mark, Hollow (D-26, branding/README.md): a u hanging under a surface line, holding one amber found thing.
// The one copy of the mark the product draws. branding/tools/marks.mjs draws the brand kit's files from the same
// numbers; test/monogram.test.ts checks that the two agree and that every page uses this markup.
//
// The small weight (lines of 4 units on a 32-unit grid), for every size below 64 px, as branding/README.md asks: the
// top bars draw it at --mark-size (32 px: one unit a pixel, so the lines fall on whole pixels).
// No colour here (the report's code holds no raw colour): the lines take --mark-line and the dot --mark-found, through
// the classes report.css styles. Only attributes, no style="": the report's and the viewer's CSPs allow no inline style.

/** The surface line, then the u. */
export const MARK_LINES = ["M3 8H29", "M8 8V16A8 8 0 0 0 24 16V8"] as const;
/** The found thing: a dot in the bowl's centre, 2 units clear of the u's inside. */
export const MARK_FOUND = { cx: 16, cy: 16, r: 4 } as const;
/** The small weight's line, in grid units. */
export const MARK_WEIGHT = 4;

const lines = MARK_LINES.map((d) => `<path class="mark-line" d="${d}"/>`).join("");
const found = `<circle class="mark-found" cx="${MARK_FOUND.cx}" cy="${MARK_FOUND.cy}" r="${MARK_FOUND.r}"/>`;

/**
 * The mark as inline SVG for a top bar. Hidden from assistive technology: the name beside it ("UnderGit") is the
 * accessible name, as it was for the old monogram.
 */
export const MARK = `<svg class="mark" viewBox="0 0 32 32" fill="none" stroke-width="${MARK_WEIGHT}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${lines}${found}</svg>`;

/**
 * The favicon: the small weight with no ground, its ink switched for a dark tab by a `prefers-color-scheme` rule
 * (Chrome and Firefox read it). The colours are passed in by the platform, which reads them from the design tokens
 * (src/node/assets.ts), so this code holds none. Byte for byte branding/kit/favicon.svg.
 */
export function faviconSvg(c: { ink: string; inkDark: string; found: string }): string {
  const stroke = (d: string) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${MARK_WEIGHT}" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true"><style>${faviconStyle(c)}</style>${MARK_LINES.map(stroke).join("")}<circle cx="${MARK_FOUND.cx}" cy="${MARK_FOUND.cy}" r="${MARK_FOUND.r}" fill="${c.found}"/></svg>`;
}

/** The favicon's one <style>: the site's _headers allow exactly this text, by hash. */
export const faviconStyle = (c: { ink: string; inkDark: string }): string =>
  `svg{color:${c.ink}}@media (prefers-color-scheme:dark){svg{color:${c.inkDark}}}`;
