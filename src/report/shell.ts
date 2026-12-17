// The page shell both reports share: one self-contained file (spec §7). The design tokens, the report's stylesheet
// and the fonts (Latin-subset WOFF2, as data: URLs) are inlined, and a Content-Security-Policy allows nothing to be
// fetched and no script or style but ours, by hash. Even if a repository's text escaped its escaping, it could not run
// a script or load anything (it could still navigate, which no CSP stops: escaping is the guard there).
// The stylesheet, the scripts and the CSP are prepared by the platform (src/node/assets.ts for the command line)
// and passed in, so this module is platform-free: part of the core (docs/architecture.md §4).
import { html, trusted, type Html } from "./html.ts";

/**
 * The inlined stylesheet, the two scripts (theme.js, then page.js), the CSP that allows exactly them, and the favicon
 * (Hollow, src/report/mark.ts) as a data: URL, which the CSP's `img-src data:` allows. The viewer has no favicon: it
 * only ever shows inside the site's pages, whose tab carries the site's.
 */
export type PageAssets = { style: string; scripts: string[]; csp: string; icon?: string };

/** A complete document. `title` and `body` are built with `html`, so repository text in them is already escaped. */
export function page(title: string, body: Html, a: PageAssets): string {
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
${a.icon ? html`<link rel="icon" href="${a.icon}" type="image/svg+xml">\n` : ""}<script>${trusted(a.scripts[0]!)}</script>
<style>${trusted(a.style)}</style>
</head>
<body>
${body}
<script>${trusted(a.scripts[1]!)}</script>
</body>
</html>
`.text;
}
