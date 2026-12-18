// Writes every file of the brand kit (branding/README.md) from one source: the shapes in marks.mjs, the colours in
// design-system/primitives.css, the type in type.json (outline.py made it from design-system/fonts). No file of the
// kit is drawn by hand; change the source and run this again.
//
//   node branding/tools/make-brand.mjs                 the SVGs: every concept, and the kit for the recommended one
//   node branding/tools/make-brand.mjs --png           also the PNGs, with the pre-installed Playwright Chromium
//   node branding/tools/make-brand.mjs --kit lens      the kit for another concept, once the owner has picked
//
// Not part of the product: nothing in src/, site/ or the tests reads it, and Playwright is not a dependency.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONCEPTS, ORDER, RECOMMENDED, markArt, markSvg, weightFor } from "./marks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BRANDING = resolve(HERE, "..");
const ROOT = resolve(BRANDING, "..");
const TYPE = JSON.parse(readFileSync(join(HERE, "type.json"), "utf8"));

// ---- Colours: read from the design system, never typed here --------------------------------------------------------

/** The --bb-* and --swatch-* hex values of primitives.css, light (:root) and dark (:root[data-scheme="dark"]). */
export function readTokens(css = readFileSync(join(ROOT, "design-system", "primitives.css"), "utf8")) {
  const block = (sel) => {
    const i = css.indexOf(sel + " {");
    if (i < 0) throw new Error(`primitives.css has no ${sel} block`);
    const body = css.slice(i, css.indexOf("\n}", i));
    return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2].toUpperCase()]));
  };
  const light = block(":root"), dark = { ...light, ...block(':root[data-scheme="dark"]') };
  const pick = (t, steel) => ({
    ink: t["bb-text"], paper: t["bb-page"], quiet: t["bb-text-quiet"], hairline: t["bb-hairline"], steel: t[steel],
    amber: t["bb-brand-you"], night: t["bb-brand-ground"],
  });
  return { light: pick(light, "swatch-steel-light"), dark: pick(dark, "swatch-steel-dark") };
}
const C = readTokens();
/** The three paints: light (ink on paper), dark (paper ink on night) and one colour (whatever colour the text is). */
const PAINT = {
  light: { ink: C.light.ink, accent: C.light.amber },
  dark: { ink: C.dark.ink, accent: C.dark.amber },
  mono: { ink: "currentColor", accent: "currentColor" },
};

// ---- Lockup: the mark and the name ---------------------------------------------------------------------------------

// The name is Bricolage Grotesque Bold in font units (1000 to the em; cap height 660). One grid unit of the mark is
// 36 font units, so the small weight's 4-unit line is 144, the weight of the name's stems (145). The mark's box (its
// ink, BOX below) is centred on the capitals, and the name starts half a cap height after it.
const UNIT = 36;
const CAP = TYPE.name.cap;
const GAP = CAP / 2;
/** Each concept's ink, in grid units at the small weight: [x0, y0, x1, y1]. */
const BOX = { hollow: [1, 6, 31, 26], soundings: [2, 6, 30, 28.5], lens: [1, 4, 31, 32], underline: [2, 4, 30, 30] };

/** The lockup as an SVG string: viewBox fitted to the ink, `height` in px if given. */
export function lockupSvg(key, paint, { height, title = "UnderGit" } = {}) {
  const [bx0, by0, bx1, by1] = BOX[key];
  const my = -CAP / 2 - ((by0 + by1) / 2) * UNIT; // the mark's grid top, so its box centre sits on the cap centre
  const mx = -bx0 * UNIT;
  const tx = (bx1 - bx0) * UNIT + GAP - TYPE.name.box[0];
  const [, ty0, tx1, ty1] = TYPE.name.box;
  const y0 = Math.min(my + by0 * UNIT, ty0), y1 = Math.max(my + by1 * UNIT, ty1), x1 = tx + tx1;
  const w = Math.ceil(x1), h = Math.ceil(y1 - y0);
  const dims = height ? ` width="${Math.round((w / h) * height)}" height="${height}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${Math.floor(y0)} ${w} ${h}"${dims} role="img" aria-label="${title}">` +
    `<g transform="translate(${mx} ${n(my)}) scale(${UNIT})">${markArt(key, paint, "small")}</g>` +
    `<path transform="translate(${n(tx)} 0)" fill="${paint.ink}" d="${TYPE.name.d}"/></svg>`;
}
const n = (v) => +v.toFixed(2);

// ---- Social card ---------------------------------------------------------------------------------------------------

/** Text from type.json at a size in px, its baseline at (x, y). */
const text = (key, x, y, px, fill) =>
  `<path transform="translate(${x} ${y}) scale(${px / TYPE[key].upm})" fill="${fill}" d="${TYPE[key].d}"/>`;

/** The 1200 x 630 card: the site's own title and line, the lockup, and the mark large, its surface run off the edge. */
export function socialSvg(key, scheme) {
  const t = C[scheme], paint = PAINT[scheme];
  const ground = scheme === "dark" ? t.night : t.paper;
  const S = 10; // the big mark: 10 px a grid unit, 320 px square
  const big = `<g transform="translate(800 150) scale(${S})">${markArt(key, paint, "regular")}</g>`;
  const surface = { hollow: [3, 8], soundings: [4, 8], lens: [3, 6] }[key];
  const bleed = surface
    ? `<path d="M${800 + surface[0] * S} ${150 + surface[1] * S}H1200" stroke="${paint.ink}" stroke-width="${3 * S}" stroke-linecap="round"/>`
    : "";
  const lock = lockupSvg(key, paint, { height: 44 }).replace("<svg ", '<svg x="88" y="72" ');
  // The title as on the landing page: its second half in the accent, underlined in amber.
  const t2w = (TYPE.title2.box[2] - TYPE.title2.box[0]) * 0.064;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" role="img" aria-label="UnderGit: see what is inside your app's code">` +
    `<rect width="1200" height="630" fill="${ground}"/>${bleed}${big}${lock}` +
    text("title1", 85, 300, 64, t.ink) + text("title2", 85, 376, 64, t.steel) +
    `<rect x="88" y="392" width="${n(t2w)}" height="6" rx="3" fill="${t.amber}"/>` +
    text("line", 88, 470, 26, t.quiet) + text("url", 88, 560, 22, t.quiet) + `</svg>`;
}

// ---- Files ---------------------------------------------------------------------------------------------------------

const FAVICON_CSS = (ink, inkDark) =>
  `svg{color:${ink}}@media (prefers-color-scheme:dark){svg{color:${inkDark}}}`;

/** Every SVG file: path under branding/ to content. */
export function svgFiles(kit = RECOMMENDED) {
  const out = {};
  for (const key of ORDER) {
    const dir = `concepts/${key}`;
    out[`${dir}/mark.svg`] = markSvg(key, PAINT.light, { weight: "regular", title: "UnderGit" });
    out[`${dir}/mark-small.svg`] = markSvg(key, PAINT.light, { weight: "small", title: "UnderGit" });
    out[`${dir}/mark-mono.svg`] = markSvg(key, PAINT.mono, { weight: "regular", title: "UnderGit" });
    out[`${dir}/lockup.svg`] = lockupSvg(key, PAINT.light);
    out[`${dir}/lockup-mono.svg`] = lockupSvg(key, PAINT.mono);
  }
  for (const [suffix, paint] of [["", PAINT.light], ["-dark", PAINT.dark], ["-mono", PAINT.mono]]) {
    out[`kit/mark${suffix}.svg`] = markSvg(kit, paint, { weight: "regular", title: "UnderGit" });
    out[`kit/mark-small${suffix}.svg`] = markSvg(kit, paint, { weight: "small", title: "UnderGit" });
    out[`kit/lockup${suffix}.svg`] = lockupSvg(kit, paint);
  }
  // The favicon: the small weight, no ground, its ink switched for a dark tab (Chrome and Firefox read the media query).
  out["kit/favicon.svg"] = markSvg(kit, { ink: "currentColor", accent: C.light.amber }, {
    weight: "small", css: FAVICON_CSS(C.light.ink, C.dark.ink),
  });
  // The app icon: the night ground full bleed (the platform rounds it), paper ink and amber, the mark at 22 of 32.
  out["kit/app-icon.svg"] = markSvg(kit, PAINT.dark, { weight: "regular", ground: C.dark.night, title: "UnderGit" })
    .replace('rx="7" ', "");
  out["kit/social-card.svg"] = socialSvg(kit, "light");
  out["kit/social-card-dark.svg"] = socialSvg(kit, "dark");
  return out;
}

/** Every PNG: path under branding/ to [svg, width, height]. */
function pngFiles(kit) {
  const tile = (size) => markSvg(kit, PAINT.dark, { size, ground: C.dark.night, weight: weightFor(size) });
  return {
    "kit/app-icon-512.png": [markSvg(kit, PAINT.dark, { size: 512, ground: C.dark.night }).replace('rx="7" ', ""), 512, 512],
    "kit/apple-touch-icon.png": [markSvg(kit, PAINT.dark, { size: 180, ground: C.dark.night }).replace('rx="7" ', ""), 180, 180],
    "kit/favicon-32.png": [tile(32), 32, 32],
    "kit/social-card.png": [socialSvg(kit, "light"), 1200, 630],
    "kit/social-card-dark.png": [socialSvg(kit, "dark"), 1200, 630],
  };
}

/** The pre-installed Playwright: the project's if it has one, else the global one. */
export async function playwright() {
  try { return await import("playwright"); } catch {}
  const g = execSync("npm root -g", { encoding: "utf8" }).trim();
  return import(join(g, "playwright", "index.mjs"));
}

/** Renders an SVG string to a PNG at its own size (transparent where the SVG draws nothing). */
export async function renderPng(browser, svg, w, h, file, scale = 1) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
  await page.close();
}

async function main() {
  const args = process.argv.slice(2);
  const kitAt = args.indexOf("--kit");
  const kit = kitAt >= 0 ? args[kitAt + 1] : RECOMMENDED;
  if (!CONCEPTS[kit]) throw new Error(`No concept "${kit}": ${ORDER.join(", ")}`);
  for (const [path, svg] of Object.entries(svgFiles(kit))) {
    const file = join(BRANDING, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, svg + "\n");
  }
  if (args.includes("--png")) {
    const { chromium } = await playwright();
    const browser = await chromium.launch();
    for (const [path, [svg, w, h]] of Object.entries(pngFiles(kit))) await renderPng(browser, svg, w, h, join(BRANDING, path));
    await browser.close();
  }
  console.log(`Wrote the concepts and the kit for ${CONCEPTS[kit].name} into ${BRANDING}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
export { C, PAINT, BOX };
