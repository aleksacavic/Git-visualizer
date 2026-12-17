// Builds the public site (docs/architecture.md §3, §9; docs/06-public-site-plan.md §2) into dist/: the landing page
// (/), privacy (/privacy/), terms (/terms/), the sample (/sample/, the viewer fed a snapshot the command line made of
// fixture 02), the 404 page (Pages serves dist/404.html for any unknown address, so it never falls back to the landing
// page), the stylesheet (/site/site.css: the design system's three layers, the report's stylesheet and the site's
// own) with the fonts and theme.js beside it, and dist/_routes.json sending every path through the middleware (§9,
// fail closed). Also the site's rules for dist/_headers. The pages hold no inline script or style.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { readAsset } from "../../node/assets.ts";
import { BASE_HEADERS, SITE_CSP } from "../../server/headers.ts";
import { SITE_ORIGINS, VIEWER_PATH } from "./viewer.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const SITE = join(ROOT, "site");
const FONTS = ["BricolageGrotesque-Bold.woff2", "Figtree-Regular.woff2", "Figtree-SemiBold.woff2", "JetBrainsMono-Medium.woff2"];
/** The sample's snapshot: fixture 02 (a Vite app with Supabase), as the command line recorded it (test/golden/). */
export const SAMPLE_SNAPSHOT = join(ROOT, "test", "golden", "recorded", "fixture-02-vite-supabase", "commit", "snapshot.json");

/** The sample page's policy: the site's, plus the viewer as its only frame. */
export const SAMPLE_CSP = SITE_CSP.replace("frame-ancestors 'none'", `frame-src ${SITE_ORIGINS.map((o) => o + VIEWER_PATH).join(" ")}; frame-ancestors 'none'`);

/** Every route goes through the middleware: no exclusions (§9). */
export const ROUTES = { version: 1, include: ["/*"], exclude: [] as string[] };

type Page = { file: string; title: string; body: string; script?: string; nav?: boolean };

function shell(p: Page): string {
  const nav = `<nav class="site-nav" aria-label="Site"><a href="/sample/">Sample</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="/app/">Sign in</a></nav>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title>
<meta name="description" content="UnderGit shows what is inside a TypeScript or JavaScript app with Supabase, and what changed between two commits.">
<script src="/site/theme.js"></script>
<link rel="stylesheet" href="/site/site.css">
${p.script ? `<script type="module" src="${p.script}"></script>\n` : ""}</head>
<body>
<header class="top-bar"><div class="top-bar-inner"><a class="site-home" href="/"><span class="monogram" aria-hidden="true">ug</span><span class="top-title">UnderGit</span></a>${nav}</div></header>
${p.nav === false ? p.body : `<main class="main site-main">\n${p.body}</main>`}
<footer class="footer"><div class="main"><p class="note"><a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a> · <a href="https://github.com/aleksacavic/Git-visualizer">Source code</a> (AGPL-3.0)</p></div></footer>
</body>
</html>
`;
}

/** The site's rules for dist/_headers: one rule per address, so no rule sets a header twice for one address. */
export function siteHeaders(): string {
  const rule = (path: string, csp: string, permissions = BASE_HEADERS["permissions-policy"]!) => {
    const h: Record<string, string> = { ...BASE_HEADERS, "permissions-policy": permissions, "content-security-policy": csp, "cache-control": "no-cache" };
    return `${path}\n${Object.entries(h).map(([k, v]) => `  ${k}: ${v}`).join("\n")}\n`;
  };
  // The sample's "Copy as a prompt" writes the clipboard from the page itself, as the app's does.
  const sampleClipboard = BASE_HEADERS["permissions-policy"]!.replace("clipboard-write=()", "clipboard-write=(self)");
  return `# Made by src/web/build/site.ts: the public site's response headers (docs/architecture.md §8, §9).
${rule("/", SITE_CSP)}${rule("/privacy/*", SITE_CSP)}${rule("/terms/*", SITE_CSP)}${rule("/site/*", SITE_CSP)}${rule("/404.html", SITE_CSP)}${rule("/sample/*", SAMPLE_CSP, sampleClipboard)}`;
}

async function bundleSample(): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    define: { __SAMPLE__: readFileSync(SAMPLE_SNAPSHOT, "utf8") },
    build: {
      write: false,
      minify: true,
      target: "es2022",
      reportCompressedSize: false,
      lib: { entry: join(SITE, "sample.ts"), formats: ["es"], fileName: () => "sample.js" },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  const chunks = outputs.flatMap((o) => o.output).filter((o) => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`The sample bundled into ${chunks.length} scripts, not one.`);
  return chunks[0]!.code!;
}

export type SiteBuild = { files: string[]; headers: string };

export async function buildPublicSite(outDir: string): Promise<SiteBuild> {
  const body = (name: string) => readFileSync(join(SITE, "pages", name), "utf8");
  const pages: Page[] = [
    { file: "index.html", title: "UnderGit: see what is inside your app's code", body: body("landing.html") },
    { file: "privacy/index.html", title: "Privacy · UnderGit", body: body("privacy.html") },
    { file: "terms/index.html", title: "Terms · UnderGit", body: body("terms.html") },
    { file: "sample/index.html", title: "Sample report · UnderGit", body: body("sample.html"), script: "/sample/sample.js", nav: false },
    { file: "404.html", title: "Not found · UnderGit", body: body("404.html") },
  ];
  const files: [string, string][] = pages.map((p) => [p.file, shell(p)]);
  for (const [, html] of files) if (/<script>|<style|style=/.test(html)) throw new Error("A site page holds an inline script or style, which its CSP refuses.");
  const css = ["primitives.css", "meaning.css", "component.css", "report.css"].map(readAsset).join("\n") + "\n" + readFileSync(join(SITE, "site.css"), "utf8");
  for (const m of css.matchAll(/url\(([^)]*)\)/g)) if (!/^'fonts\/[A-Za-z-]+\.woff2'$/.test(m[1]!)) throw new Error(`site.css refers to ${m[1]}, which isn't one of the fonts.`);
  files.push(["site/site.css", css], ["site/theme.js", readAsset("theme.js")], ["sample/sample.js", await bundleSample()], ["_routes.json", JSON.stringify(ROUTES) + "\n"]);
  for (const [name, text] of files) {
    mkdirSync(join(outDir, name, ".."), { recursive: true });
    writeFileSync(join(outDir, name), text);
  }
  mkdirSync(join(outDir, "site", "fonts"), { recursive: true });
  for (const f of FONTS) copyFileSync(join(ROOT, "design-system", "fonts", f), join(outDir, "site", "fonts", f));
  return { files: [...files.map(([n]) => n), ...FONTS.map((f) => `site/fonts/${f}`)], headers: siteHeaders() };
}
