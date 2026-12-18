// The comparison sheet (branding/concepts/comparison.png): every concept at 16, 32, 64 and 256 px, on paper and on
// night, the 16 real pixels of each enlarged four times (as a browser tab draws it on a standard screen), and the
// lockups. Rendered at 2x with the pre-installed Playwright Chromium.
//   node branding/tools/sheet.mjs [out.png]
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CONCEPTS, ORDER, RECOMMENDED, markSvg } from "./marks.mjs";
import { C, PAINT, lockupSvg, playwright, renderPng } from "./make-brand.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const out = resolve(process.argv[2] ?? join(ROOT, "branding", "concepts", "comparison.png"));
// The design system's fonts, and the kit's own face for the headings (branding/fonts/bricolage.css, Codex BR-32).
const css = readFileSync(join(ROOT, "design-system", "primitives.css"), "utf8")
  .replaceAll("url('fonts/", `url('file://${join(ROOT, "design-system", "fonts")}/`)
  + readFileSync(join(ROOT, "branding", "fonts", "bricolage.css"), "utf8")
    .replaceAll("url('", `url('file://${join(ROOT, "branding", "fonts")}/`);

const { chromium } = await playwright();
const browser = await chromium.launch();

// The 16 real pixels: each mark drawn at 16 px, 1x, on its ground, kept as a data URL.
const px16 = {};
for (const key of ORDER) for (const s of ["light", "dark"]) {
  const file = join(import.meta.dirname, `.px16-${key}-${s}.png`);
  const bg = s === "light" ? C.light.paper : C.dark.paper;
  await renderPng(browser, `<div style="background:${bg};width:16px;height:16px">${markSvg(key, PAINT[s], { size: 16 })}</div>`, 16, 16, file);
  px16[`${key}-${s}`] = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
  unlinkSync(file);
}

const panel = (key, s) => {
  const t = C[s];
  const sizes = [16, 32, 64, 256].map((z) => `<figure>${markSvg(key, PAINT[s], { size: z })}<figcaption>${z}</figcaption></figure>`).join("");
  return `<div class="panel" style="background:${t.paper};color:${t.ink}">
    <div class="sizes">${sizes}<figure><img src="${px16[`${key}-${s}`]}" width="64" height="64"><figcaption>16 real px ×4</figcaption></figure></div>
    <div class="lockups">${lockupSvg(key, PAINT[s], { height: 40 })}${markSvg(key, { ink: t.ink, accent: t.ink }, { size: 32 })}<span class="cap">one colour</span>
    ${markSvg(key, PAINT.dark, { size: 56, ground: C.dark.night })}<span class="cap">app icon</span></div></div>`;
};

const rows = ORDER.map((key) => `<section>
  <div class="label"><h2>${CONCEPTS[key].name}${key === RECOMMENDED ? ' <em>recommended</em>' : ""}</h2><p>${CONCEPTS[key].idea}</p></div>
  ${panel(key, "light")}${panel(key, "dark")}</section>`).join("");

const html = `<!DOCTYPE html><html><head><style>${css}
  body { margin: 0; background: ${C.light.paper}; color: ${C.light.ink}; font-family: var(--family-figtree); }
  header { padding: 28px 32px 8px; } h1 { font: 700 28px/1.1 var(--family-bricolage-grotesque); margin: 0 0 6px; letter-spacing: -0.02em; }
  header p { margin: 0; color: ${C.light.quiet}; font-size: 14px; }
  section { display: grid; grid-template-columns: 220px 1fr 1fr; gap: 12px; padding: 12px 32px; align-items: stretch; }
  .label h2 { font: 700 20px/1.2 var(--family-bricolage-grotesque); margin: 18px 0 6px; }
  .label em { font: 600 11px var(--family-figtree); font-style: normal; background: ${C.light.amber}; color: ${C.light.ink}; padding: 2px 8px; border-radius: 999px; vertical-align: middle; }
  .label p { font-size: 13px; line-height: 1.45; color: ${C.light.quiet}; margin: 0; }
  .panel { border-radius: 16px; padding: 18px 20px; border: 1px solid ${C.light.hairline}; }
  .sizes { display: flex; align-items: flex-end; gap: 22px; }
  figure { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; }
  figcaption, .cap { font: 500 11px var(--family-jetbrains-mono); opacity: .65; }
  img { image-rendering: pixelated; }
  .lockups { display: flex; align-items: center; gap: 14px; margin-top: 16px; padding-top: 14px; border-top: 1px solid ${C.light.hairline}55; }
  .lockups svg:first-child { margin-right: auto; }
</style></head><body>
<header><h1>UnderGit: four concepts for the mark</h1><p>Each on paper and on night, at 16, 32, 64 and 256 px (small weight below 64 px, regular from 64), the 16 real pixels enlarged, the lockup, one colour and the app icon. Colours from design-system/primitives.css.</p></header>
${rows}<div style="height:16px"></div></body></html>`;

const page = await browser.newPage({ viewport: { width: 1640, height: 800 }, deviceScaleFactor: 2 });
const tmp = join(tmpdir(), `undergit-sheet-${process.pid}.html`);
writeFileSync(tmp, html);
await page.goto(`file://${tmp}`, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out, fullPage: true });
unlinkSync(tmp);
await browser.close();
console.log(`Wrote ${out}`);
