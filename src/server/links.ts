// Where UnderGit's source and its third-party notices are (AGPL-3.0 section 13; audit P6-7, P6-12): one owner for the
// addresses and the footer's licence line, used by the site's pages, the server's own pages and the viewer; the app's
// and the portal's static pages carry LICENCE_LINKS word for word (test/site.test.ts checks). Platform-free.
// Also the icons' addresses (D-26), which the same pages carry in their heads (ICON_LINKS, word for word in the app's
// and the portal's: test/monogram.test.ts checks).

export const SOURCE_URL = "https://github.com/aleksacavic/Git-visualizer";
/** The notices file, served by the site at this fixed address (`npm run build` copies THIRD-PARTY-NOTICES.txt). */
export const NOTICES_PATH = "/third-party-notices.txt";

/** The footer's licence line: the source code and the third-party notices. */
export const LICENCE_LINKS = `<a href="${SOURCE_URL}">Source code</a> (AGPL-3.0) · <a href="${NOTICES_PATH}">Third-party notices</a>`;

/** The public pages' footer: privacy, terms, then the licence line. */
export const SITE_FOOTER = `<footer class="footer"><div class="main"><p class="note"><a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a> · ${LICENCE_LINKS}</p></div></footer>`;

/**
 * The site's icons (D-26, branding/kit/): Hollow's favicon (an SVG whose ink switches for a dark tab), a 32 px PNG for
 * browsers that take no SVG, and the 180 px touch icon. Served from the site's own origin, at its root, where browsers
 * also look for them unasked; `npm run build` writes them (src/web/build/site.ts).
 */
export const ICON_PATHS = { svg: "/favicon.svg", png: "/favicon-32.png", touch: "/apple-touch-icon.png" } as const;
/** The social card (1200 x 630), the landing page's og:image. */
export const SOCIAL_CARD_PATH = "/social-card.png";

/** The icons' tags, for the head of every page of the site, the app, the portal and the server's own pages. */
export const ICON_LINKS = `<link rel="icon" href="${ICON_PATHS.png}" sizes="32x32" type="image/png">
<link rel="icon" href="${ICON_PATHS.svg}" type="image/svg+xml">
<link rel="apple-touch-icon" href="${ICON_PATHS.touch}">`;
