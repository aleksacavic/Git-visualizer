// The stylesheet of a website page (docs/architecture.md §6, §9; design-system/README.md): the design system's three
// layers and the report's stylesheet, as the command line's report has them, then the website's own layer of tokens
// (design-system/web.css) and the parts every page shares (src/web/controls.css), then the page's own files. Only the
// app, the public site and the owner portal are built with it: the report and the viewer never load the website's
// layer, so the report stays byte for byte the same. The fonts are the design system's files, served beside it.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readAsset } from "../../node/assets.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
/** The website's layer: its tokens, then the parts every page shares. */
export const WEB_LAYER = [join(ROOT, "design-system", "web.css"), join(ROOT, "src", "web", "controls.css")];

/** The joined stylesheet for a page whose own files are `own` (absolute paths), in order. */
export function webStylesheet(own: string[], name: string): string {
  const css = [...["primitives.css", "meaning.css", "component.css", "report.css"].map(readAsset), ...[...WEB_LAYER, ...own].map((f) => readFileSync(f, "utf8"))].join("\n");
  for (const m of css.matchAll(/url\(([^)]*)\)/g)) if (!/^'fonts\/[A-Za-z-]+\.woff2'$/.test(m[1]!)) throw new Error(`${name} refers to ${m[1]}, which isn't one of the fonts.`);
  return css;
}
