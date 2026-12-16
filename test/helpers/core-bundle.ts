// Builds the core (src/core/index.ts), or a scan worker that uses it, into one ES module for the browser with Vite
// (D-19), the way the website's scan worker will load it. Local files only: nothing is fetched.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";

const ROOT = resolve(import.meta.dirname, "..", "..");

export type CoreBundle = { code: string };

/** Bundles the core (or another entry, with everything it imports) into `outDir`/core.js and returns its text. */
export async function buildCoreBundle(outDir: string, entry = join(ROOT, "src", "core", "index.ts")): Promise<CoreBundle> {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    build: {
      outDir,
      emptyOutDir: true,
      write: true,
      minify: false,
      target: "es2023",
      reportCompressedSize: false,
      lib: { entry, formats: ["es"], fileName: () => "core.js" },
    },
  });
  return { code: readFileSync(join(outDir, "core.js"), "utf8") };
}
