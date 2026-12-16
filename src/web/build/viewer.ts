// Builds the viewer (docs/architecture.md §7, AR-15): one self-contained HTML file at dist/viewer/index.html, with the
// bundled script and the stylesheet inline and the fonts as data: addresses, and its response headers in dist/_headers
// (Pages' static header file; the middleware of step E sets the same). The last step reads the inline contents back
// from the finished file and computes the CSP's hashes from them, so the policy matches the bytes that are served.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { asHashed, inlineStylesheet, readAsset } from "../../node/assets.ts";
import { mapGeometry } from "../../report/map.ts";
import { html } from "../../report/html.ts";
import { page } from "../../report/shell.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const VIEWER = join(ROOT, "src", "web", "viewer");

/** The site's own origins (§9): the only parents the viewer says hello to, and the only ones that may frame it. */
export const SITE_ORIGINS = ["https://undergit.pages.dev", "https://undergit.dev"] as const;
/** The viewer's one address. Nothing else is served under it (§7 step 5). */
export const VIEWER_PATH = "/viewer/";

export type ViewerBuild = { html: string; csp: string; headers: string };

/** The viewer's script, bundled by Vite (D-19) into one classic script, with the build's constants in it. */
export async function bundleViewer(): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    define: { __VIEWER_ORIGINS__: JSON.stringify(SITE_ORIGINS), __VIEWER_MAP__: JSON.stringify(mapGeometry()) },
    build: {
      write: false,
      minify: true,
      target: "es2022",
      reportCompressedSize: false,
      lib: { entry: join(VIEWER, "main.ts"), formats: ["iife"], name: "undergitViewer", fileName: () => "viewer.js" },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  const chunks = outputs.flatMap((o) => o.output).filter((o) => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`The viewer bundled into ${chunks.length} scripts, not one.`);
  return chunks[0]!.code!;
}

const sha256 = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;

/** The policy of the page itself; the response adds the sandbox and frame-ancestors, which a <meta> can't carry. */
function pagePolicy(scripts: string[], styles: string[]): string {
  return [
    "default-src 'none'",
    `script-src ${scripts.map(sha256).join(" ")}`,
    `style-src ${styles.map(sha256).join(" ")}`,
    "img-src data:",
    "font-src data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

/** The inline scripts and stylesheets of a finished page, as the browser hashes them. */
export function inlineContents(page: string): { scripts: string[]; styles: string[] } {
  const all = (tag: string) => [...page.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
  return { scripts: all("script"), styles: all("style") };
}

/** The response's policy for the viewer: sandboxed, hash-only, no network, framed only by the site (§7). */
export function viewerPolicy(page: string): string {
  const { scripts, styles } = inlineContents(page);
  return `sandbox allow-scripts; ${pagePolicy(scripts, styles)}; frame-ancestors ${SITE_ORIGINS.join(" ")}`;
}

/** Pages' _headers for the viewer. Every response under /viewer/ is the sandboxed viewer, or nothing. */
export function headersFile(csp: string): string {
  return `# Made by src/web/build/viewer.ts: the viewer's response headers (docs/architecture.md §7, §8, §9).
${VIEWER_PATH}*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()
  Strict-Transport-Security: max-age=31536000
  X-Robots-Tag: noindex
  Cache-Control: no-cache
`;
}

/** Builds the viewer into `outDir` (viewer/index.html and _headers) and returns the page, its policy and the headers. */
export async function buildViewer(outDir: string): Promise<ViewerBuild> {
  const script = asHashed(await bundleViewer());
  const theme = asHashed(readAsset("theme.js"));
  const read = (name: string) => (name === "viewer.css" ? readFileSync(join(VIEWER, name), "utf8") : readAsset(name));
  const style = inlineStylesheet(["primitives.css", "meaning.css", "component.css", "report.css", "viewer.css"], read);
  for (const [what, text, end] of [["script", script, "</script"], ["script", theme, "</script"], ["stylesheet", style, "</style"]] as const)
    if (text.toLowerCase().includes(end) || text.includes("<!--")) throw new Error(`The viewer's ${what} holds ${end} or <!--, which would end it early.`);
  const body = html`<div id="viewer"><p class="viewer-notice">The report needs JavaScript.</p></div>`;
  const out = page("UnderGit report", body, { style, scripts: [theme, script], csp: pagePolicy([theme, script], [style]) });
  // The last step: the hashes again, from the finished file, and they must be the ones its <meta> already names.
  const back = inlineContents(out);
  if (back.scripts.length !== 2 || back.styles.length !== 1 || back.scripts[0] !== theme || back.scripts[1] !== script || back.styles[0] !== style)
    throw new Error("The viewer's inline contents changed while the page was put together.");
  const csp = viewerPolicy(out);
  const headers = headersFile(csp);
  mkdirSync(join(outDir, "viewer"), { recursive: true });
  writeFileSync(join(outDir, "viewer", "index.html"), out);
  writeFileSync(join(outDir, "_headers"), headers);
  return { html: out, csp, headers };
}
