// Builds the owner portal (docs/architecture.md §9, docs/06-public-site-plan.md §6) into dist/admin/, the same way the
// app is built: the page (index.html), its script (admin.js, one ES module), the stylesheet (admin.css: the design
// system's three layers, the report's stylesheet, the app's parts and the portal's own) with the fonts beside it, and
// theme.js. No inline script or style. Also the portal's rules for dist/_headers. The middleware answers 404 to anyone
// but the owner before any of these files is served.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import { readAsset } from "../../node/assets.ts";
import { headerRule } from "../../server/headers.ts";
import { bundledCode, copyFonts, KEEP_LEGAL } from "./legal.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const ADMIN = join(ROOT, "src", "web", "admin");

/** The portal's policy: its own script and styles, and its own APIs; no frame, no form, nothing else. */
export const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function adminHeaders(): string {
  return `# Made by src/web/build/admin.ts: the owner portal's response headers (docs/architecture.md §8, §9).
${headerRule("/admin/*", { "x-robots-tag": "noindex", "cache-control": "private, no-store", "content-security-policy": ADMIN_CSP })}`;
}

async function bundle(entry: string): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    build: { ...KEEP_LEGAL, write: false, minify: true, target: "es2022", reportCompressedSize: false, lib: { entry, formats: ["es"], fileName: () => "admin.js" } },
  });
  return bundledCode(result, "admin.js");
}

export async function buildAdmin(outDir: string): Promise<{ files: string[]; headers: string }> {
  const dir = join(outDir, "admin");
  mkdirSync(dir, { recursive: true });
  const html = readFileSync(join(ADMIN, "index.html"), "utf8");
  if (/<script>|<style|\sstyle=|\son[a-z]+=/i.test(html)) throw new Error("The portal's page holds an inline script or style, which its CSP refuses.");
  const css = ["primitives.css", "meaning.css", "component.css", "report.css"].map(readAsset).join("\n") + "\n" +
    readFileSync(join(ROOT, "src", "web", "app", "app.css"), "utf8") + "\n" + readFileSync(join(ADMIN, "admin.css"), "utf8");
  for (const m of css.matchAll(/url\(([^)]*)\)/g)) if (!/^'fonts\/[A-Za-z-]+\.woff2'$/.test(m[1]!)) throw new Error(`admin.css refers to ${m[1]}, which isn't one of the fonts.`);
  const files: [string, string][] = [["index.html", html], ["admin.js", await bundle(join(ADMIN, "main.ts"))], ["admin.css", css], ["theme.js", readAsset("theme.js")]];
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
  const fonts = copyFonts(join(dir, "fonts"));
  return { files: [...files.map(([n]) => `admin/${n}`), ...fonts.map((f) => `admin/fonts/${f}`)], headers: adminHeaders() };
}
