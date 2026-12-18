// Import extraction and resolution (spec §4, "Import graph"). Local imports only: relative paths and tsconfig/jsconfig
// path aliases, read as JSON. A bare name is a package when the workspace declares it (or it is a Node builtin);
// anything else that looks local but resolves to nothing is reported as unresolved, never silently dropped.
import { NODE_BUILTINS } from "../builtins.ts";
import * as posix from "../path.ts";
import { decodeText } from "../text.ts";
import { ts } from "../ts.ts";
import { lineOf } from "./parse.ts";

export type ImportRef = {
  /** null for an import() or require() whose argument is not a string literal. */
  specifier: string | null;
  line: number;
  /** import(): loaded on demand, so not part of a load-time cycle. */
  lazy: boolean;
  /** `import { type A } from` / `export { type B } from`: every name is a type. Erased unless verbatimModuleSyntax. */
  inlineTypeOnly: boolean;
};

/** Runtime imports of a file, in source order. Walks the tree with an explicit stack: no recursion to overflow. */
export function extractImports(sf: ts.SourceFile): ImportRef[] {
  const out: ImportRef[] = [];
  const stack: ts.Node[] = [sf];
  while (stack.length) {
    const node = stack.pop() as ts.Node;
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause?.isTypeOnly) {
        const named = clause?.namedBindings;
        const inline = !!clause && !clause.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
        out.push({ specifier: node.moduleSpecifier.text, line: lineOf(sf, node), lazy: false, inlineTypeOnly: inline });
      }
      continue;
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) {
        const c = node.exportClause;
        const inline = !!c && ts.isNamedExports(c) && c.elements.length > 0 && c.elements.every((e) => e.isTypeOnly);
        out.push({ specifier: node.moduleSpecifier.text, line: lineOf(sf, node), lazy: false, inlineTypeOnly: inline });
      }
      continue;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const e = node.moduleReference.expression;
      if (!node.isTypeOnly && ts.isStringLiteral(e)) out.push({ specifier: e.text, line: lineOf(sf, node), lazy: false, inlineTypeOnly: false });
      continue;
    }
    if (ts.isCallExpression(node)) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1;
      if (isImport || isRequire) {
        const arg = node.arguments[0];
        const literal = arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) ? arg.text : null;
        out.push({ specifier: literal, line: lineOf(sf, node), lazy: isImport, inlineTypeOnly: false });
      }
    }
    const kids: ts.Node[] = [];
    ts.forEachChild(node, (k) => {
      kids.push(k);
    });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i] as ts.Node);
  }
  return out;
}

export type Resolution =
  | { kind: "local"; path: string } // a code file inside the scan
  | { kind: "missing" } // looks local (or is an undeclared package) but resolves to nothing: unresolved
  | { kind: "external" } // a declared package, a builtin, or a URL-like specifier
  | { kind: "asset" } // a stylesheet, image, JSON… or a loader query (?raw): not part of the code graph
  | { kind: "outside" }; // a real file of the repository outside the scanned scope

export type ResolverInput = {
  /** Files in the scan (inside the scope). */
  scanned: Iterable<{ path: string; code: boolean }>;
  /** Every regular file in the repository, inside the scope or not. */
  allPaths: ReadonlySet<string>;
  /** Content of any path in allPaths (files outside the scope are read on demand, for configs only). */
  contentOf: (path: string) => Uint8Array | null;
  /** The tsconfig/jsconfig files that can govern scanned files: those in the scope and in folders above it. */
  configFiles: string[];
  /** true / false: the file's workspace declares (or doesn't) this package. null: no way to tell. */
  isDeclared: (from: string, pkg: string) => boolean | null;
  /** The repository's own workspace packages, by name: their folder and the parsed package.json. null: a name two
   * folders share, so neither is resolved. */
  workspacePackages?: ReadonlyMap<string, WorkspacePackage | null>;
};

export type WorkspacePackage = { dir: string; manifest: Record<string, unknown> };

// Export conditions in the order a bundler for the app would try them. Every one present is a candidate, in this
// order, and the first that names a file in the repository wins: an internal package often points `import` at build
// output that isn't committed and `types` (or `source`) at its source.
const CONDITIONS = ["source", "browser", "import", "module", "default", "require", "node", "types"];

/** The targets an `exports` value names, best first, through nested conditions and arrays. null: not exported. */
function exportTargets(v: unknown, depth = 0): string[] | null {
  if (v === null) return null;
  if (depth > 8 || v === undefined) return [];
  if (typeof v === "string") return [v];
  const out: string[] = [];
  if (Array.isArray(v)) {
    for (const x of v) out.push(...(exportTargets(x, depth + 1) ?? []));
    return out;
  }
  if (typeof v !== "object") return [];
  const o = v as Record<string, unknown>;
  for (const c of CONDITIONS) if (Object.hasOwn(o, c)) out.push(...(exportTargets(o[c], depth + 1) ?? []));
  return out;
}

type Pattern = { pre: string; post: string; value: unknown };
/** A package's `exports`, compiled once: exact subpaths, and patterns from the most specific (Node's order). */
type Compiled = { exports: false } | { exports: true; exact: Map<string, unknown>; patterns: Pattern[] };

function compile(manifest: Record<string, unknown>): Compiled {
  const exp = Object.hasOwn(manifest, "exports") ? manifest["exports"] : undefined;
  if (exp === undefined || exp === null) return { exports: false };
  const map: Record<string, unknown> =
    typeof exp === "string" || Array.isArray(exp) || typeof exp !== "object" || !Object.keys(exp).some((k) => k.startsWith("."))
      ? { ".": exp }
      : (exp as Record<string, unknown>);
  const exact = new Map<string, unknown>();
  const patterns: Pattern[] = [];
  for (const [k, value] of Object.entries(map)) {
    const star = k.indexOf("*");
    if (star < 0) exact.set(k, value);
    else if (k.indexOf("*", star + 1) < 0) patterns.push({ pre: k.slice(0, star), post: k.slice(star + 1), value });
  }
  // Node: the longest part before the star first, then the longest key.
  patterns.sort((a, b) => b.pre.length - a.pre.length || b.pre.length + b.post.length - (a.pre.length + a.post.length));
  return { exports: true, exact, patterns };
}

/** The files a subpath ("." or "./x") of a workspace package may be, relative to the package folder, best first. */
function packageTargets(manifest: Record<string, unknown>, c: Compiled, subpath: string): string[] {
  if (c.exports) {
    if (c.exact.has(subpath)) return exportTargets(c.exact.get(subpath)) ?? [];
    const p = c.patterns.find((x) => subpath.startsWith(x.pre) && subpath.endsWith(x.post) && subpath.length >= x.pre.length + x.post.length);
    if (!p) return []; // a package with exports allows nothing else
    const star = subpath.slice(p.pre.length, subpath.length - p.post.length);
    return (exportTargets(p.value) ?? []).map((t) => t.replaceAll("*", star));
  }
  if (subpath !== ".") return [subpath];
  const out: string[] = [];
  for (const f of ["source", "module", "main", "types", "typings"]) if (typeof manifest[f] === "string") out.push(manifest[f] as string);
  return [...out, "."];
}

type Paths = { patterns: [string, string[]][]; dir: string };
type RawOptions = { baseUrl?: string; paths?: Paths; verbatim?: boolean };
type Config = {
  baseUrl: string | null;
  patterns: { key: string; prefix: string; suffix: string; wildcard: boolean; targets: string[] }[];
  verbatim: boolean;
};

const RUNTIME_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];
const TYPES_EXTS = [".d.ts"];
const SWAP: Record<string, string[]> = { ".js": [".ts", ".tsx", ".d.ts"], ".jsx": [".tsx"], ".mjs": [".mts", ".d.mts"], ".cjs": [".cts", ".d.cts"] };
// Imports of these are never part of the code graph, whether the file exists or not.
const ASSET_EXT = /\.(css|scss|sass|less|styl|pcss|svg|png|jpe?g|gif|webp|avif|ico|bmp|json|jsonc|json5|wasm|html?|md|mdx|txt|csv|ya?ml|toml|graphql|gql|woff2?|ttf|otf|eot|mp3|mp4|webm|wav|ogg|vue|svelte|astro)$/i;
const BUILTINS = new Set(NODE_BUILTINS);
const PKG_NAME = /^(@[a-z0-9][\w.-]*\/[a-z0-9_.][\w.-]*|[a-z0-9_.][\w.-]*)(\/|$)/i;
const CONFIG_NAME = /(^|\/)(tsconfig|jsconfig)\.json$/;

export class Resolver {
  private readonly code = new Set<string>();
  private readonly scanned = new Set<string>();
  private readonly configs = new Map<string, Config>(); // governing dir → merged config
  private readonly configDirs: string[];
  /** Configs (and files they extend) that could not be read: their aliases are unknown. */
  readonly unparsed: string[] = [];

  private readonly input: ResolverInput;

  constructor(input: ResolverInput) {
    this.input = input;
    for (const f of input.scanned) {
      this.scanned.add(f.path);
      if (f.code) this.code.add(f.path);
    }
    const byDir = new Map<string, string>();
    for (const p of [...input.configFiles].sort()) {
      if (!CONFIG_NAME.test(p)) continue;
      const dir = posix.dirname(p);
      if (byDir.has(dir) && p.endsWith("jsconfig.json")) continue; // tsconfig.json wins in the same folder
      byDir.set(dir, p);
    }
    const broken = new Set<string>();
    for (const [dir, p] of byDir) {
      const loaded = this.load(p, 0, new Set(), broken);
      if (loaded === null) continue; // not read (too large, binary): nothing known, nothing claimed
      let opts = loaded;
      if (!opts.paths && opts.baseUrl === undefined) opts = { ...this.fromReferences(p, broken), verbatim: opts.verbatim };
      this.configs.set(dir, finish(opts, dir));
    }
    this.unparsed = [...broken].sort();
    // Deepest folder first; the root (".") always last, whatever the length of the other names.
    this.configDirs = [...this.configs.keys()].sort((a, b) => depthOf(b) - depthOf(a) || b.length - a.length || (a < b ? -1 : 1));
  }

  keepsInlineTypeImports(from: string): boolean {
    return this.configFor(from)?.verbatim ?? false;
  }

  resolve(from: string, specifier: string): Resolution {
    if (specifier.includes("?")) return { kind: "asset" }; // a bundler loader query: ./x.svg?react, ./y.ts?raw
    if (ASSET_EXT.test(specifier)) return { kind: "asset" };
    if (specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../")) {
      const base = posix.normalize(posix.join(posix.dirname(from), specifier));
      if (base === ".." || base.startsWith("../")) return { kind: "missing" };
      return this.tryBase(base, specifier.endsWith("/")) ?? { kind: "missing" };
    }
    if (specifier.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(specifier)) return { kind: "external" }; // node:, jsr:, https:, virtual:
    const cfg = this.configFor(from);
    if (cfg) {
      for (const p of cfg.patterns) {
        const star = match(p, specifier);
        if (star === null) continue;
        for (const t of p.targets) {
          const hit = this.tryBase(posix.normalize(t.replace("*", star)), false);
          if (hit) return hit;
        }
        break; // the best-matching pattern failed: like TypeScript, go on to baseUrl and packages
      }
      if (cfg.baseUrl !== null) {
        const hit = this.tryBase(posix.normalize(posix.join(cfg.baseUrl, specifier)), false);
        if (hit) return hit;
      }
    }
    const m = PKG_NAME.exec(specifier);
    if (!m || specifier.startsWith("#")) return { kind: "missing" }; // @/x, ~/x, #x: an alias UnderGit couldn't follow
    const pkg = m[1] as string;
    const own = this.input.workspacePackages?.get(pkg);
    if (own) {
      const hit = this.workspacePackage(pkg, own, "." + specifier.slice(pkg.length));
      if (hit) return hit;
      // Its entry is build output that isn't in the repository (dist/), or not exported: a package, as from a registry.
    }
    if (BUILTINS.has(pkg) || BUILTINS.has(specifier)) return { kind: "external" };
    return this.input.isDeclared(from, pkg) === false ? { kind: "missing" } : { kind: "external" };
  }

  private readonly compiled = new Map<string, Compiled>();
  private readonly packageHits = new Map<string, Resolution | null>();

  private workspacePackage(name: string, own: WorkspacePackage, subpath: string): Resolution | null {
    const key = `${name}\u0000${subpath}`;
    if (this.packageHits.has(key)) return this.packageHits.get(key)!;
    let c = this.compiled.get(name);
    if (!c) this.compiled.set(name, (c = compile(own.manifest)));
    let found: Resolution | null = null;
    for (const t of packageTargets(own.manifest, c, subpath)) {
      const hit = this.tryBase(posix.normalize(posix.join(own.dir === "." ? "" : own.dir, t)), false);
      if (hit && (hit.kind === "local" || hit.kind === "outside")) {
        found = hit;
        break;
      }
    }
    this.packageHits.set(key, found);
    return found;
  }

  private configFor(from: string): Config | undefined {
    for (const dir of this.configDirs) if (dir === "." || from.startsWith(dir + "/")) return this.configs.get(dir);
    return undefined;
  }

  private probe(p: string): Resolution | null {
    if (this.code.has(p)) return { kind: "local", path: p };
    if (this.scanned.has(p)) return { kind: "asset" };
    if (this.input.allPaths.has(p)) return { kind: "outside" };
    return null;
  }

  private tryBase(base: string, dirOnly: boolean): Resolution | null {
    const b = base.replace(/^\.\//, "").replace(/\/+$/, "");
    if (b === ".." || b.startsWith("../")) return null;
    const candidates: string[] = [];
    if (!dirOnly) {
      candidates.push(b);
      const ext = posix.extname(b);
      for (const e of SWAP[ext] ?? []) candidates.push(b.slice(0, -ext.length) + e);
      for (const e of [...RUNTIME_EXTS, ...TYPES_EXTS]) candidates.push(b + e);
    }
    const dir = b === "." || b === "" ? "" : b + "/";
    for (const e of [...RUNTIME_EXTS, ...TYPES_EXTS]) candidates.push(`${dir}index${e}`);
    for (const c of candidates) {
      const hit = this.probe(c);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * Reads one config's compiler options, following relative `extends` (a string or an array, later entries win).
   * Returns null when the file was not read at all. A file that can't be parsed, or that extends one that can't be
   * found or parsed, goes into `broken` (with the file at fault).
   */
  private load(path: string, depth: number, seen: Set<string>, broken: Set<string>): RawOptions | null {
    const content = this.input.contentOf(path);
    if (content === null) return null;
    const text = decodeText(content);
    const parsed = ts.parseConfigFileTextToJson(path, text);
    const cfg = parsed.config as { extends?: unknown; compilerOptions?: Record<string, unknown> } | undefined;
    if (parsed.error || !cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
      broken.add(path);
      return {};
    }
    const dir = posix.dirname(path);
    let merged: RawOptions = {};
    const parents = typeof cfg.extends === "string" ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : [];
    for (const ext of parents) {
      if (typeof ext !== "string" || !ext.startsWith(".")) continue; // packages (node_modules) are never read
      let target = posix.normalize(posix.join(dir, ext));
      if (!this.input.allPaths.has(target) && !target.endsWith(".json")) target += ".json";
      if (target.startsWith("../") || !this.input.allPaths.has(target) || seen.has(target) || depth >= 8) {
        broken.add(path); // TypeScript would fail on this config too
        continue;
      }
      const before = broken.size;
      const parent = this.load(target, depth + 1, new Set([...seen, path]), broken);
      if (parent === null || broken.size > before) broken.add(path);
      if (parent) merged = { ...merged, ...defined(parent) };
    }
    const co = cfg.compilerOptions && typeof cfg.compilerOptions === "object" ? cfg.compilerOptions : {};
    const own: RawOptions = {};
    if (typeof co.baseUrl === "string") own.baseUrl = co.baseUrl.includes("${configDir}") ? co.baseUrl : posix.normalize(posix.join(dir, co.baseUrl));
    if (co.paths && typeof co.paths === "object" && !Array.isArray(co.paths)) {
      const patterns = Object.entries(co.paths as Record<string, unknown>).filter(
        (e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((t) => typeof t === "string"),
      );
      own.paths = { patterns, dir };
    }
    if (typeof co.verbatimModuleSyntax === "boolean") own.verbatim = co.verbatimModuleSyntax;
    return { ...merged, ...defined(own) };
  }

  /** A solution-style tsconfig.json (`files: []` plus `references`, as in Vite's template): take aliases from them. */
  private fromReferences(path: string, broken: Set<string>): RawOptions {
    const bytes = this.input.contentOf(path);
    const text = bytes ? decodeText(bytes) : undefined;
    const refs = text === undefined ? undefined : (ts.parseConfigFileTextToJson(path, text).config as { references?: unknown } | undefined)?.references;
    if (!Array.isArray(refs)) return {};
    const dir = posix.dirname(path);
    for (const r of refs) {
      const rp = r && typeof r === "object" && typeof (r as { path?: unknown }).path === "string" ? (r as { path: string }).path : null;
      if (!rp) continue;
      let target = posix.normalize(posix.join(dir, rp));
      if (!target.endsWith(".json")) target = posix.join(target, "tsconfig.json");
      if (target.startsWith("../") || !this.input.allPaths.has(target)) continue;
      const opts = this.load(target, 1, new Set([path]), broken);
      if (opts && (opts.paths || opts.baseUrl !== undefined)) return opts;
    }
    return {};
  }
}

function defined(o: RawOptions): RawOptions {
  const out: RawOptions = {};
  if (o.baseUrl !== undefined) out.baseUrl = o.baseUrl;
  if (o.paths !== undefined) out.paths = o.paths;
  if (o.verbatim !== undefined) out.verbatim = o.verbatim;
  return out;
}

/**
 * Turns merged options into repo-relative patterns, as TypeScript does: `paths` targets are relative to `baseUrl`
 * when there is one, otherwise to the config that declared `paths`; `${configDir}` is the governing config's folder.
 * Exact keys come first, then wildcards with the longest prefix first.
 */
function finish(o: RawOptions, configDir: string): Config {
  const sub = (s: string) => s.replaceAll("${configDir}", configDir === "." ? "." : configDir);
  const baseUrl = o.baseUrl === undefined ? null : posix.normalize(sub(o.baseUrl));
  const root = baseUrl ?? o.paths?.dir ?? configDir;
  const patterns = (o.paths?.patterns ?? []).map(([key, targets]) => {
    const i = key.indexOf("*");
    return {
      key,
      wildcard: i !== -1,
      prefix: i === -1 ? key : key.slice(0, i),
      suffix: i === -1 ? "" : key.slice(i + 1),
      targets: targets.map((t) => (t.includes("${configDir}") ? posix.normalize(sub(t)) : posix.normalize(posix.join(root, t)))),
    };
  });
  patterns.sort((a, b) => Number(a.wildcard) - Number(b.wildcard) || b.prefix.length - a.prefix.length || (a.key < b.key ? -1 : 1));
  return { baseUrl, patterns, verbatim: o.verbatim ?? false };
}

function match(p: Config["patterns"][number], spec: string): string | null {
  if (!p.wildcard) return p.key === spec ? "" : null;
  return spec.length >= p.prefix.length + p.suffix.length && spec.startsWith(p.prefix) && spec.endsWith(p.suffix)
    ? spec.slice(p.prefix.length, spec.length - p.suffix.length)
    : null;
}

function depthOf(dir: string): number {
  return dir === "." ? -1 : dir.split("/").length;
}
