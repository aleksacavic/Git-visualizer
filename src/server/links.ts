// Where UnderGit's source and its third-party notices are (AGPL-3.0 section 13; audit P6-7, P6-12): one owner for the
// addresses and the footer's licence line, used by the site's pages, the server's own pages and the viewer; the app's
// and the portal's static pages carry LICENCE_LINKS word for word (test/site.test.ts checks). Platform-free.

export const SOURCE_URL = "https://github.com/aleksacavic/Git-visualizer";
/** The notices file, served by the site at this fixed address (`npm run build` copies THIRD-PARTY-NOTICES.txt). */
export const NOTICES_PATH = "/third-party-notices.txt";

/** The footer's licence line: the source code and the third-party notices. */
export const LICENCE_LINKS = `<a href="${SOURCE_URL}">Source code</a> (AGPL-3.0) · <a href="${NOTICES_PATH}">Third-party notices</a>`;

/** The public pages' footer: privacy, terms, then the licence line. */
export const SITE_FOOTER = `<footer class="footer"><div class="main"><p class="note"><a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a> · ${LICENCE_LINKS}</p></div></footer>`;
