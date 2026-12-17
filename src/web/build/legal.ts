// What the website's files must carry beside the code (audit P6-7): the fonts with their licence (SIL OFL 1.1) in
// every fonts/ folder, the third-party notices (THIRD-PARTY-NOTICES.txt, served at NOTICES_PATH), and the bundles'
// own licence comments (`/*! … */`, `@license`), which Vite's minifier would otherwise drop. Every bundle is checked
// against the notices: a package Vite reports as bundled that the notices don't name, at its version, stops the build.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NOTICES_PATH } from "../../server/links.ts";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FONT_DIR = join(ROOT, "design-system", "fonts");

export const FONTS = ["BricolageGrotesque-Bold.woff2", "Figtree-Regular.woff2", "Figtree-SemiBold.woff2", "JetBrainsMono-Medium.woff2"];
export const FONT_LICENCES = ["OFL-BricolageGrotesque.txt", "OFL-Figtree.txt", "OFL-JetBrainsMono.txt"];
export const NOTICES_FILE = join(ROOT, "THIRD-PARTY-NOTICES.txt");

/** Copies the fonts and their licences into `dir`; returns the names written. */
export function copyFonts(dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  const names = [...FONTS, ...FONT_LICENCES];
  for (const f of names) copyFileSync(join(FONT_DIR, f), join(dir, f));
  return names;
}

/** Copies the notices to their address in `outDir`; returns the file's name there. */
export function copyNotices(outDir: string): string {
  const name = NOTICES_PATH.slice(1);
  copyFileSync(NOTICES_FILE, join(outDir, name));
  return name;
}

const LICENCE_JSON = "licences.json";

/** Vite build options that keep licence comments and report the bundled packages (read by `bundledCode`). */
export const KEEP_LEGAL = { license: { fileName: LICENCE_JSON }, rolldownOptions: { output: { comments: { legal: true } } } } as const;

type Output = { type: string; fileName: string; code?: string; source?: string | Uint8Array };

/** The one script of a Vite build made with KEEP_LEGAL, after checking every bundled package is in the notices. */
export function bundledCode(result: unknown, what: string): string {
  const outputs = (Array.isArray(result) ? result : [result]) as { output: Output[] }[];
  const all = outputs.flatMap((o) => o.output);
  const chunks = all.filter((o) => o.type === "chunk");
  if (chunks.length !== 1) throw new Error(`${what} bundled into ${chunks.length} scripts, not one.`);
  const licences = all.find((o) => o.type === "asset" && o.fileName.endsWith(LICENCE_JSON));
  if (!licences) throw new Error(`Vite reported no bundled packages for ${what}.`);
  const text = typeof licences.source === "string" ? licences.source : new TextDecoder().decode(licences.source);
  const notices = readFileSync(NOTICES_FILE, "utf8");
  for (const p of JSON.parse(text) as { name: string; version: string }[])
    if (!notices.includes(`${p.name} ${p.version}`)) throw new Error(`${what} bundles ${p.name} ${p.version}, which THIRD-PARTY-NOTICES.txt doesn't list.`);
  return chunks[0]!.code!;
}
