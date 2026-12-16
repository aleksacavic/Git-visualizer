// Builds the app (docs/architecture.md §6, §9) into dist/app/: the page (index.html), its script (app.js, one ES
// module), the scan worker (worker.js, one ES module with the GitHub source and the core), the stylesheet (app.css:
// the design system's three layers, the report's stylesheet and the app's own) with the fonts beside it, and
// theme.js. No inline script or style, so the page's CSP allows 'self' only. Also the app's rules for dist/_headers:
// the page's CSP (frame-src naming only the viewer on the site's own origins) and the worker's own CSP.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { readAsset } from "../../node/assets.ts";
import { SITE_ORIGINS, VIEWER_PATH } from "./viewer.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const APP = join(ROOT, "src", "web", "app");
const FONTS = ["BricolageGrotesque-Bold.woff2", "Figtree-Regular.woff2", "Figtree-SemiBold.woff2", "JetBrainsMono-Medium.woff2"];

/** The app page's policy (§8, §9): its own scripts and styles only, GitHub's API, and the viewer as the only frame. */
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self' https://api.github.com",
  "img-src 'self' data:",
  "font-src 'self'",
  "worker-src 'self'",
  `frame-src ${SITE_ORIGINS.map((o) => o + VIEWER_PATH).join(" ")}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The scan worker's own policy (§9): GitHub's API and nothing else. */
export const WORKER_CSP = "default-src 'none'; connect-src https://api.github.com";

export type AppBuild = { files: string[]; headers: string; workerBytes: number };

/** One entry, bundled by Vite (D-19) into one ES module with everything it imports. */
async function bundle(entry: string, name: string, alias: Record<string, string> = {}): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    resolve: { alias },
    build: {
      write: false,
      minify: true,
      target: "es2022",
      reportCompressedSize: false,
      lib: { entry, formats: ["es"], fileName: () => name },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  const chunks = outputs.flatMap((o) => o.output).filter((o) => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`${name} bundled into ${chunks.length} scripts, not one.`);
  return chunks[0]!.code!;
}

/** The headers of every app response, and the two policies, as Pages' _headers rules (no rule sets a header twice). */
export function appHeaders(): string {
  return `# Made by src/web/build/app.ts: the app's response headers (docs/architecture.md §6, §8, §9).
/app/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(self)
  Strict-Transport-Security: max-age=31536000
  X-Robots-Tag: noindex
  Cache-Control: private, no-store
/app/
  Content-Security-Policy: ${APP_CSP}
/app/worker.js
  Content-Security-Policy: ${WORKER_CSP}
`;
}

/** Builds the app into `outDir`/app and returns the files written and its _headers rules. */
export async function buildApp(outDir: string): Promise<AppBuild> {
  const dir = join(outDir, "app");
  mkdirSync(join(dir, "fonts"), { recursive: true });
  const app = await bundle(join(APP, "main.ts"), "app.js");
  // The worker takes TypeScript straight from the file ts-morph bundles (ts-browser.js): 4.7 MB instead of 8.1 MB.
  const worker = await bundle(join(APP, "worker.ts"), "worker.js", { "ts-morph": join(import.meta.dirname, "ts-browser.js") });
  if (/ts-morph|createSourceFile/.test(app)) throw new Error("The page's script carries the parser: it belongs in the worker only.");
  const css = ["primitives.css", "meaning.css", "component.css", "report.css"].map(readAsset).join("\n") + "\n" + readFileSync(join(APP, "app.css"), "utf8");
  for (const m of css.matchAll(/url\(([^)]*)\)/g)) if (!/^'fonts\/[A-Za-z-]+\.woff2'$/.test(m[1]!)) throw new Error(`app.css refers to ${m[1]}, which isn't one of the fonts.`);
  const files: [string, string | Buffer][] = [
    ["index.html", readFileSync(join(APP, "index.html"), "utf8")],
    ["app.js", app],
    ["worker.js", worker],
    ["app.css", css],
    ["theme.js", readAsset("theme.js")],
  ];
  for (const [name, body] of files) writeFileSync(join(dir, name), body);
  for (const f of FONTS) copyFileSync(join(ROOT, "design-system", "fonts", f), join(dir, "fonts", f));
  return { files: [...files.map(([n]) => `app/${n}`), ...FONTS.map((f) => `app/fonts/${f}`)], headers: appHeaders(), workerBytes: Buffer.byteLength(worker) };
}
