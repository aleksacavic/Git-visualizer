// The one owner of "what kind of file is this" (spec §4): category, language, and which files count towards the
// TS/JS conversion metric. Rules are path-based, plus a header check for generated code.
import type { Category, Language } from "../schema.ts";
import { decodeLatin1 } from "../text.ts";

const VENDOR_DIRS = new Set(["node_modules", "vendor", "third_party", "bower_components", "jspm_packages"]);
const GENERATED_DIRS = new Set([
  "dist", ".next", ".nuxt", ".output", ".svelte-kit", ".vercel", ".turbo", ".astro",
  "coverage", "storybook-static", "generated", "__generated__",
]);
// Only generated when they sit at the root of the repo or of a workspace (apps/x/build), since src/build/ may be code.
const GENERATED_ROOT_DIRS = new Set(["build", "out"]);
const WORKSPACE_DIRS = new Set(["apps", "packages", "services", "libs"]);
// Code here runs on a developer's machine (build and review scripts, code generators, doc helpers), not in the
// application (D-11). Only at the root of the repo or of a workspace: src/tools/ is the application's own code. Tests
// and config under these folders keep their own category.
const TOOLING_ROOT_DIRS = new Set(["scripts", "tools", "docs"]);
const TEST_DIRS = new Set(["test", "tests", "__tests__", "__mocks__", "__fixtures__", "e2e", "cypress"]);
// Inside a test folder, these hold test data (sample repos, inputs), not the project's own tests.
const TEST_DATA_DIRS = new Set(["fixtures", "__fixtures__", "testdata", "test-data"]);

/** Test data: files under a fixtures-style folder. They are listed and counted but not analysed as code. */
export function isTestData(path: string): boolean {
  return path.split("/").slice(0, -1).some((d) => TEST_DATA_DIRS.has(d));
}
/** A migration: a top-level .sql file of `supabase/migrations/`, or any .sql file under `supabase/schemas/`. */
export const MIGRATION_PATH = /^(?:(.*)\/)?supabase\/(?:migrations\/[^/]+|schemas\/.+)\.sql$/;

const CONFIG_DIRS = new Set([".github", ".vscode", ".devcontainer", ".husky", ".circleci", ".changeset"]);
const CONFIG_NAMES = new Set([
  "package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "pnpm-workspace.yaml",
  "bun.lockb", "bun.lock", "jsconfig.json", "deno.json", "deno.jsonc", "vercel.json", "netlify.toml",
  "wrangler.toml", "wrangler.json", "wrangler.jsonc", "turbo.json", "nx.json", "lerna.json", "components.json",
  "biome.json", "biome.jsonc", "Procfile", "Makefile", ".gitignore", ".gitattributes", ".editorconfig", ".npmrc",
  ".nvmrc", ".node-version", ".dockerignore", ".prettierignore", ".eslintignore", ".env.example", ".env.sample",
  ".env.template",
]);
const CONFIG_PATTERNS = [
  /^tsconfig(\..+)?\.json$/,
  /\.config\.[cm]?[jt]s$/,
  /\.config\.json$/,
  /^\.(eslintrc|prettierrc|babelrc|stylelintrc|swcrc|lintstagedrc)(\..+)?$/,
  /^Dockerfile(\..+)?$/,
  /^(docker-)?compose(\..+)?\.ya?ml$/,
  /\.(ya?ml|toml|ini)$/,
  /^\.env\..*(example|sample|template)$/,
];
const ASSET_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp", "tif", "tiff", "woff", "woff2", "ttf", "otf",
  "eot", "mp3", "mp4", "webm", "wav", "ogg", "mov", "pdf", "zip", "gz", "tgz",
]);
const SOURCE_EXT = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte", "astro", "sql", "css", "scss", "sass",
  "less", "html", "htm", "py", "go", "rs", "rb", "java", "kt", "swift", "php", "c", "h", "cc", "cpp", "hpp", "cs",
  "sh", "bash", "ps1", "graphql", "gql", "prisma",
]);
const GENERATED_NAME = [/^database\.types\.ts$/, /\.generated\.[^.]+$/, /\.gen\.[cm]?[jt]sx?$/];
const VENDORED_NAME = [/\.min\.(js|css)$/];
const TEST_NAME = [/\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/];
const GENERATED_HEADER = /@generated|do not edit|auto-?generated/i;
const HEADER_LANGS = new Set<Language>(["ts", "tsx", "js", "jsx", "dts", "sql", "css"]);

export const TS_LANGS: ReadonlySet<Language> = new Set(["ts", "tsx"]);
export const JS_LANGS: ReadonlySet<Language> = new Set(["js", "jsx"]);
export const CODE_LANGS: ReadonlySet<Language> = new Set(["ts", "tsx", "js", "jsx", "dts"]);

function ext(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function languageOf(path: string): Language {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (/\.d\.[cm]?ts$/.test(name)) return "dts";
  switch (ext(name)) {
    case "ts": case "mts": case "cts": return "ts";
    case "tsx": return "tsx";
    case "js": case "mjs": case "cjs": return "js";
    case "jsx": return "jsx";
    case "sql": return "sql";
    case "json": case "jsonc": return "json";
    case "css": case "scss": case "sass": case "less": return "css";
    case "html": case "htm": return "html";
    case "md": case "mdx": return "md";
    default: return "other";
  }
}

/**
 * The category of a file. `head` is the start of its content (or null when not read), used only to spot a
 * generated-code header in code files.
 */
/**
 * The comments at the very top of a file (after a byte-order mark and a #! line): where code generators put their
 * "@generated" / "DO NOT EDIT" banner. Text further down (a UI string, an identifier) never marks a file generated.
 */
export function leadingComments(text: string): string {
  let i = 0;
  const n = text.length;
  if (text.startsWith("\u00ef\u00bb\u00bf")) i = 3; // UTF-8 BOM, read as latin1
  if (text.startsWith("#!", i)) i = text.indexOf("\n", i) === -1 ? n : text.indexOf("\n", i) + 1;
  let out = "";
  for (;;) {
    while (i < n && /\s/.test(text[i]!)) i++;
    if (text.startsWith("//", i) || text.startsWith("--", i)) {
      const end = text.indexOf("\n", i);
      out += text.slice(i, end === -1 ? n : end) + "\n";
      i = end === -1 ? n : end + 1;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      out += text.slice(i, end === -1 ? n : end + 2) + "\n";
      i = end === -1 ? n : end + 2;
    } else return out;
  }
}

/**
 * `workspaces`: the folders holding a package.json (see workspaceDirsOf). Without them, a workspace is assumed at
 * apps|packages|services|libs/<name>, which is enough for the callers that only rank or filter by category.
 */
/** The folders of a file list that hold a package.json of the project (not vendored, generated or test data). */
export function workspaceDirsOf(paths: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const p of paths) if (p.endsWith("/package.json") && categoryOf(p, null) === "config") out.add(p.slice(0, -"/package.json".length));
  return out;
}

export function categoryOf(path: string, head: Uint8Array | null, workspaces?: ReadonlySet<string>): Category {
  const segs = path.split("/");
  const name = segs[segs.length - 1] ?? "";
  const dirs = segs.slice(0, -1);
  const language = languageOf(path);

  if (dirs.some((d) => VENDOR_DIRS.has(d)) || VENDORED_NAME.some((r) => r.test(name))) return "vendored";
  if (dirs.some((d) => GENERATED_DIRS.has(d))) return "generated";
  if (dirs.some((d, i) => GENERATED_ROOT_DIRS.has(d) && (i === 0 || (i === 2 && WORKSPACE_DIRS.has(dirs[0] ?? "")))))
    return "generated";
  if (GENERATED_NAME.some((r) => r.test(name))) return "generated";
  if (head && HEADER_LANGS.has(language) && GENERATED_HEADER.test(leadingComments(decodeLatin1(head.subarray(0, 2048)))))
    return "generated";
  if (dirs.some((d) => TEST_DIRS.has(d)) || TEST_NAME.some((r) => r.test(name))) return "test";
  if (dirs.some((d) => CONFIG_DIRS.has(d)) || CONFIG_NAMES.has(name) || CONFIG_PATTERNS.some((r) => r.test(name)))
    return "config";
  const e = ext(name);
  const atWorkspaceRoot = (i: number) =>
    i === 0 || (workspaces ? workspaces.has(dirs.slice(0, i).join("/")) : i === 2 && WORKSPACE_DIRS.has(dirs[0] ?? ""));
  if (SOURCE_EXT.has(e) && dirs.some((d, i) => TOOLING_ROOT_DIRS.has(d) && atWorkspaceRoot(i))) return "tooling";
  if (ASSET_EXT.has(e)) return "asset";
  if (SOURCE_EXT.has(e)) return "source";
  return "other";
}
