// Import extraction and resolution (spec §4, "Import graph"). Local imports only: relative paths and tsconfig/jsconfig
// path aliases, read as JSON. Bare package names are external and left to the dependency facts. Type-only imports are
// skipped: they vanish at runtime, so they create neither a runtime dependency nor a cycle.
import { posix } from "node:path";
import { ts } from "ts-morph";
import type { FileEntry } from "../schema.ts";
import { CODE_LANGS } from "./classify.ts";
import { lineOf } from "./parse.ts";

export type ImportRef = { specifier: string | null; line: number; dynamic: boolean };

/** Runtime imports of a file. `specifier` is null for a dynamic import or require whose target is not a string literal. */
export function extractImports(sf: ts.SourceFile): ImportRef[] {
  const out: ImportRef[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.importClause?.isTypeOnly) out.push({ specifier: node.moduleSpecifier.text, line: lineOf(sf, node), dynamic: false });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) out.push({ specifier: node.moduleSpecifier.text, line: lineOf(sf, node), dynamic: false });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const e = node.moduleReference.expression;
      if (!node.isTypeOnly && ts.isStringLiteral(e)) out.push({ specifier: e.text, line: lineOf(sf, node), dynamic: false });
    } else if (ts.isCallExpression(node)) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1;
      if (isImport || isRequire) {
        const arg = node.arguments[0];
        const literal = arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) ? arg.text : null;
        out.push({ specifier: literal, line: lineOf(sf, node), dynamic: isImport || literal === null });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

type AliasConfig = { baseUrl: string | null; paths: [string, string[]][] }; // baseUrl and targets are repo-relative

export type Resolution = { kind: "local"; path: string } | { kind: "missing" } | { kind: "external" } | { kind: "asset" };

const EXTS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];

export class Resolver {
  private readonly paths: Set<string>;
  private readonly code: Set<string>;
  private readonly configs = new Map<string, AliasConfig>(); // config dir → aliases
  private readonly configDirs: string[];

  constructor(inventory: FileEntry[], contentOf: (path: string) => Buffer | null) {
    this.paths = new Set(inventory.map((f) => f.path));
    this.code = new Set(inventory.filter((f) => CODE_LANGS.has(f.language)).map((f) => f.path));
    const configFiles = inventory.filter((f) => /(^|\/)(tsconfig|jsconfig)\.json$/.test(f.path) && f.category === "config");
    for (const f of configFiles) {
      const dir = posix.dirname(f.path);
      if (this.configs.has(dir) && f.path.endsWith("jsconfig.json")) continue; // tsconfig.json wins
      this.configs.set(dir, loadAliases(f.path, contentOf, 0));
    }
    this.configDirs = [...this.configs.keys()].sort((a, b) => b.length - a.length);
  }

  resolve(from: string, specifier: string): Resolution {
    if (specifier.startsWith("./") || specifier.startsWith("../") || specifier === "." || specifier === "..") {
      const base = posix.normalize(posix.join(posix.dirname(from), specifier));
      if (base.startsWith("../") || base === "..") return { kind: "missing" };
      return this.tryBase(base) ?? { kind: "missing" };
    }
    if (specifier.startsWith("/") || /^[a-z]+:/i.test(specifier)) return { kind: "external" }; // absolute, node:, http:
    const cfg = this.configFor(from);
    if (cfg) {
      for (const [pattern, targets] of cfg.paths) {
        const star = matchPattern(pattern, specifier);
        if (star === null) continue;
        for (const t of targets) {
          const hit = this.tryBase(posix.normalize(t.replace("*", star)));
          if (hit) return hit;
        }
        return { kind: "missing" };
      }
      if (cfg.baseUrl !== null) {
        const hit = this.tryBase(posix.normalize(posix.join(cfg.baseUrl, specifier)));
        if (hit) return hit;
      }
    }
    return { kind: "external" };
  }

  private configFor(from: string): AliasConfig | undefined {
    for (const dir of this.configDirs) if (dir === "." || from.startsWith(dir + "/")) return this.configs.get(dir);
    return undefined;
  }

  private tryBase(base: string): Resolution | null {
    const b = base.replace(/^\.\//, "");
    if (this.paths.has(b)) return this.code.has(b) ? { kind: "local", path: b } : { kind: "asset" };
    const jsToTs = b.match(/^(.*)\.(js|jsx|mjs|cjs)$/);
    if (jsToTs) {
      const swap: Record<string, string[]> = { js: [".ts", ".tsx"], jsx: [".tsx"], mjs: [".mts"], cjs: [".cts"] };
      for (const e of swap[jsToTs[2] ?? ""] ?? []) if (this.code.has(jsToTs[1] + e)) return { kind: "local", path: jsToTs[1] + e };
    }
    for (const e of EXTS) if (this.code.has(b + e)) return { kind: "local", path: b + e };
    for (const e of EXTS) if (this.code.has(`${b}/index${e}`)) return { kind: "local", path: `${b}/index${e}` };
    return null;
  }
}

function matchPattern(pattern: string, spec: string): string | null {
  const i = pattern.indexOf("*");
  if (i === -1) return pattern === spec ? "" : null;
  const pre = pattern.slice(0, i), post = pattern.slice(i + 1);
  return spec.length >= pre.length + post.length && spec.startsWith(pre) && spec.endsWith(post) ? spec.slice(pre.length, spec.length - post.length) : null;
}

/** Reads `compilerOptions.baseUrl` and `paths` from a tsconfig/jsconfig, following relative `extends` up to 5 deep. */
function loadAliases(configPath: string, contentOf: (path: string) => Buffer | null, depth: number): AliasConfig {
  const empty: AliasConfig = { baseUrl: null, paths: [] };
  const text = contentOf(configPath)?.toString("utf8");
  if (text === undefined || depth > 5) return empty;
  const parsed = ts.parseConfigFileTextToJson(configPath, text);
  const cfg = parsed.config as { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } } | undefined;
  if (!cfg || typeof cfg !== "object") return empty;
  const dir = posix.dirname(configPath);
  let result = empty;
  if (typeof cfg.extends === "string" && cfg.extends.startsWith(".")) {
    let parent = posix.normalize(posix.join(dir, cfg.extends));
    if (!parent.endsWith(".json")) parent += ".json";
    if (!parent.startsWith("..")) result = loadAliases(parent, contentOf, depth + 1);
  }
  const co = cfg.compilerOptions ?? {};
  const baseUrl = typeof co.baseUrl === "string" ? posix.normalize(posix.join(dir, co.baseUrl)) : result.baseUrl;
  let paths = result.paths;
  if (co.paths && typeof co.paths === "object" && !Array.isArray(co.paths)) {
    const root = baseUrl ?? dir;
    paths = Object.entries(co.paths as Record<string, unknown>)
      .filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((t) => typeof t === "string"))
      .map(([p, targets]) => [p, targets.map((t) => posix.normalize(posix.join(root, t)))] as [string, string[]])
      // The longest prefix wins, as TypeScript does.
      .sort((a, b) => b[0].indexOf("*") - a[0].indexOf("*") || (a[0] < b[0] ? -1 : 1));
  }
  return { baseUrl, paths };
}
