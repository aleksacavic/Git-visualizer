// Builds the public site (docs/architecture.md §3, §9; docs/06-public-site-plan.md §2) into dist/: the landing page
// (/), privacy (/privacy/), terms (/terms/), the sample (/sample/, the viewer fed a snapshot the command line made of
// fixture 02), the 404 page (Pages serves dist/404.html for any unknown address, so it never falls back to the landing
// page), the stylesheet (/site/site.css: the design system's three layers, the report's stylesheet, the website's
// layer and the site's own) with the fonts and theme.js beside it, the site's one script (/site/site.js: the Sign in menu, the theme
// switch, and on the landing page its request dialog and motion), the landing page's map script (/site/hero.js, on
// that page only: the map's motion, lighting, panel and legend, D-33), and dist/_routes.json sending every path through
// the middleware (§9, fail closed). Also the site's rules for dist/_headers. The pages hold no inline script or style.
// The landing page's map, its pictures and its lists of frameworks and findings are written from the code that owns
// them and from real scans (landing-sample.ts, landing-art.ts).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { build } from "vite";
import { favicon, faviconColours, readAsset } from "../../node/assets.ts";
import { BASE_HEADERS, SITE_CSP, clipboardPermissions, headerRule } from "../../server/headers.ts";
import { ICON_LINKS, ICON_PATHS, LICENCE_LINKS, NOTICES_PATH, SOCIAL_CARD_PATH } from "../../server/links.ts";
import { copyFonts, copyNotices, bundledCode, KEEP_LEGAL } from "./legal.ts";
import { webStylesheet } from "./styles.ts";
import { FRAMEWORKS } from "../../core/analyse/packages.ts";
import { RULE_TEXT } from "../../report/labels.ts";
import { escapeText } from "../../report/html.ts";
import { sampleSnapshot, showcase, type Showcase } from "./landing-sample.ts";
import { heroGraph } from "./landing-graph.ts";
import { kindSwatches, rlsChips, sampleThumb, tourArt } from "./landing-art.ts";
import { MARK, faviconStyle } from "../../report/mark.ts";
import { SITE_ORIGINS, VIEWER_PATH } from "./viewer.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const SITE = join(ROOT, "site");
/** The brand kit (branding/README.md): the PNG icons and the social card are copied from it as they are. */
const KIT = join(ROOT, "branding", "kit");
/** The sample's snapshot: fixture 02 (a Vite app with Supabase), as the command line recorded it (test/golden/). */
export const SAMPLE_SNAPSHOT = join(ROOT, "test", "golden", "recorded", "fixture-02-vite-supabase", "commit", "snapshot.json");

/** The sample page's policy: the site's, plus the viewer as its only frame. */
export const SAMPLE_CSP = SITE_CSP.replace("frame-ancestors 'none'", `frame-src ${SITE_ORIGINS.map((o) => o + VIEWER_PATH).join(" ")}; frame-ancestors 'none'`);

/** Every route goes through the middleware: no exclusions (§9). */
export const ROUTES = { version: 1, include: ["/*"], exclude: [] as string[] };

type Page = { file: string; title: string; body: string; script?: string; nav?: boolean; card?: boolean };

/**
 * The landing page's social card (D-26): the kit's 1200 x 630 PNG, by its full address on the site's first origin, as
 * Open Graph and X read it. On the landing page only.
 */
export const SOCIAL_TAGS = `<meta property="og:image" content="${SITE_ORIGINS[0]}${SOCIAL_CARD_PATH}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="UnderGit: see what is inside your app's code">
<meta name="twitter:card" content="summary_large_image">`;

/**
 * The top bar of every public page: the site's links, the theme switch (shown once the script runs) and, top right as
 * in the owner's PreCon Intelligence, "Sign in" opening a small menu: Sign in (/app/) and Request access (the form on
 * the home page). A <details>, so the menu opens without the script too.
 */
export const TOP_BAR = `<header class="top-bar site-top"><div class="top-bar-inner">
<a class="site-home" href="/" aria-label="UnderGit, home">${MARK}<span class="top-title">UnderGit</span></a>
<nav class="site-nav" aria-label="Site"><a href="/#tour">What it shows</a><a href="/#coverage">Coverage</a><a href="/sample/">Sample</a></nav>
<div class="segmented site-theme" role="group" aria-label="Theme" hidden><button type="button" data-theme-choice="system">Auto</button><button type="button" data-theme-choice="light">Light</button><button type="button" data-theme-choice="dark">Dark</button></div>
<details class="site-menu"><summary class="site-button site-button-primary">Sign in<span class="site-caret" aria-hidden="true"></span></summary>
<div class="site-menu-panel">
<a class="site-menu-item" href="/app/"><b>Sign in</b><small>Approved people get a one-time code by email</small></a>
<a class="site-menu-item" href="/#request" data-rq><b>Request access</b><small>Not approved yet? Ask the owner</small></a>
</div></details>
</div></header>`;

/**
 * The site's footer: the site's own links, then the licence's (as every page of UnderGit's has them). The server's own
 * pages keep the short footer (src/server/links.ts).
 */
export const SITE_PAGE_FOOTER = `<footer class="footer site-footer"><div class="site-footer-inner">
<div class="site-footer-brand"><a class="site-home" href="/" aria-label="UnderGit, home">${MARK}<span class="top-title">UnderGit</span></a><p>See what is inside your app's code. Invite-only.</p></div>
<nav class="site-footer-links" aria-label="Footer"><p><b>Product</b><a href="/#hero-map">The map</a><a href="/#tour">What it shows</a><a href="/#coverage">Coverage</a><a href="/sample/">Sample report</a></p><p><b>Access</b><a href="/app/">Sign in</a><a href="/#request" data-rq>Request access</a></p><p><b>About</b><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></p></nav>
<p class="note site-footer-legal">${LICENCE_LINKS}</p>
</div></footer>`;

/** The landing page's graph of the sample, made once per build (landing-sample.ts). */
let hero: Showcase | null = null;
export const landingGraph = (): Showcase => (hero ??= showcase());

/** The landing page's map, pictures and lists, put in place of their markers. Escaped like everything else. */
export function fillLanding(body: string): string {
  const g = landingGraph();
  const art = tourArt(sampleSnapshot(), g);
  const fills: Record<string, string> = {
    "hero-map": heroGraph(g).figure.text,
    "art-overview": art.overview.text,
    "art-map": art.tiers.text,
    "art-supabase": art.supabase.text,
    "art-code": art.code.text,
    "art-compare": art.compare.text,
    frameworks: [...new Set(FRAMEWORKS.values())].map((n) => `<span class="chip">${escapeText(n)}</span>`).join(""),
    rules: Object.values(RULE_TEXT).map((r) => `<li>${escapeText(r.name)}</li>`).join(""),
    rls: rlsChips().text,
    kinds: kindSwatches().text,
    "sample-thumb": sampleThumb().text,
  };
  let out = body;
  for (const [name, text] of Object.entries(fills)) {
    if (!out.includes(`<!--${name}-->`)) throw new Error(`The landing page has no <!--${name}--> marker.`);
    out = out.replace(`<!--${name}-->`, text);
  }
  return out;
}

function shell(p: Page): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title>
<meta name="description" content="UnderGit shows what is inside a TypeScript or JavaScript app with Supabase, and what changed between two commits.">
${ICON_LINKS}
${p.card ? `${SOCIAL_TAGS}\n` : ""}<script src="/site/theme.js"></script>
<link rel="stylesheet" href="/site/site.css">
<script type="module" src="/site/site.js"></script>
${p.script ? `<script type="module" src="${p.script}"></script>\n` : ""}</head>
<body>
${TOP_BAR}
${p.nav === false ? p.body : `<main class="main site-main" id="main">\n${p.body}</main>`}
${SITE_PAGE_FOOTER}
</body>
</html>
`;
}

/**
 * The favicon's own policy: it may load nothing, and its one <style> (the ink for a dark tab) is allowed by hash, as
 * a browser that applies a CSP to an SVG image would otherwise refuse it. No page's policy changes.
 */
export const FAVICON_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${createHash("sha256").update(faviconStyle(faviconColours()), "utf8").digest("base64")}'`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The site's rules for dist/_headers: one rule per address, so no rule sets a header twice for one address. */
export function siteHeaders(): string {
  const rule = (path: string, csp: string, permissions = BASE_HEADERS["permissions-policy"]!) =>
    headerRule(path, { "permissions-policy": permissions, "content-security-policy": csp, "cache-control": "no-cache" });
  // The sample's "Copy as a prompt" writes the clipboard from the page itself, as the app's does.
  const sampleClipboard = clipboardPermissions();
  return `# Made by src/web/build/site.ts: the public site's response headers (docs/architecture.md §8, §9).
${rule("/", SITE_CSP)}${headerRule(ICON_PATHS.svg, { "content-security-policy": FAVICON_CSP })}${rule("/privacy/*", SITE_CSP)}${rule("/terms/*", SITE_CSP)}${rule("/site/*", SITE_CSP)}${rule("/404.html", SITE_CSP)}${rule("/sample/*", SAMPLE_CSP, sampleClipboard)}${rule(NOTICES_PATH, SITE_CSP)}`;
}

async function bundle(entry: string, what: string, define: Record<string, string> = {}): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    define,
    build: {
      ...KEEP_LEGAL,
      write: false,
      minify: true,
      target: "es2022",
      reportCompressedSize: false,
      lib: { entry: join(SITE, entry), formats: ["es"], fileName: () => entry.replace(/\.ts$/, ".js") },
    },
  });
  return bundledCode(result, what);
}

export type SiteBuild = { files: string[]; headers: string };

export async function buildPublicSite(outDir: string): Promise<SiteBuild> {
  const body = (name: string) => readFileSync(join(SITE, "pages", name), "utf8");
  const pages: Page[] = [
    { file: "index.html", title: "UnderGit: see what is inside your app's code", body: fillLanding(body("landing.html")), card: true, script: "/site/hero.js" },
    { file: "privacy/index.html", title: "Privacy · UnderGit", body: body("privacy.html") },
    { file: "terms/index.html", title: "Terms · UnderGit", body: body("terms.html") },
    { file: "sample/index.html", title: "Sample report · UnderGit", body: body("sample.html"), script: "/sample/sample.js", nav: false },
    { file: "404.html", title: "Not found · UnderGit", body: body("404.html") },
  ];
  const files: [string, string][] = pages.map((p) => [p.file, shell(p)]);
  for (const [, html] of files) if (/<script>|<style|style=/.test(html)) throw new Error("A site page holds an inline script or style, which its CSP refuses.");
  const css = webStylesheet([join(SITE, "site.css"), join(SITE, "site-landing.css"), join(SITE, "site-hero.css")], "site.css");
  files.push(
    ["site/site.css", css],
    ["site/theme.js", readAsset("theme.js")],
    ["site/site.js", await bundle("site.ts", "The site's script")],
    ["site/hero.js", await bundle("hero.ts", "The landing page's graph", { __HERO__: JSON.stringify(landingGraph().data) })],
    ["sample/sample.js", await bundle("sample.ts", "The sample", { __SAMPLE__: readFileSync(SAMPLE_SNAPSHOT, "utf8") })],
    ["_routes.json", JSON.stringify(ROUTES) + "\n"],
    [ICON_PATHS.svg.slice(1), favicon()],
  );
  for (const [name, text] of files) {
    mkdirSync(join(outDir, name, ".."), { recursive: true });
    writeFileSync(join(outDir, name), text);
  }
  const fonts = copyFonts(join(outDir, "site", "fonts"));
  const notices = copyNotices(outDir);
  const images = [ICON_PATHS.png, ICON_PATHS.touch, SOCIAL_CARD_PATH].map((p) => p.slice(1));
  for (const name of images) copyFileSync(join(KIT, name), join(outDir, name));
  return { files: [...files.map(([n]) => n), ...images, ...fonts.map((f) => `site/fonts/${f}`), notices], headers: siteHeaders() };
}
