// Recognising Supabase clients in a file (spec §4, "Supabase"): which names are factories imported from a Supabase
// package (by import, namespace, require() or import()), where clients are created, and which names a file binds to a
// client, locally or by import from a local file that creates one.
import { ts } from "../ts.ts";
import { directivesOf } from "./parse.ts";
import { literal, unwrap } from "./supabase-keys.ts";
import type { SupabaseInput } from "./supabase.ts";

/** What Supabase packages export to create a client. */
export const FACTORIES = new Set([
  "createClient", "createBrowserClient", "createServerClient", "SupabaseClient",
  // @supabase/auth-helpers-*: they take the key from the environment unless given `supabaseKey`
  "createClientComponentClient", "createServerComponentClient", "createRouteHandlerClient", "createMiddlewareClient",
  "createServerActionClient", "createPagesBrowserClient", "createPagesServerClient", "createBrowserSupabaseClient",
  "createServerSupabaseClient",
]);
/**
 * The methods whose calls the Supabase pass 2 reads (supabase-calls.ts): `x.from(…)` (tables and buckets),
 * `x.rpc(…)` and `x.functions.invoke(…)`. The one list: pass 2 switches over it, and file-facts.ts uses it to tell
 * which files pass 2 must parse again, so the two can't disagree (test/lean-analysis.test.ts).
 */
export const SUPABASE_CALLS = ["from", "rpc", "invoke"] as const;
export type SupabaseCall = (typeof SUPABASE_CALLS)[number];
const CALLS: ReadonlySet<string> = new Set(SUPABASE_CALLS);
export function isSupabaseCall(method: string): method is SupabaseCall {
  return CALLS.has(method);
}

/** A module specifier that is a Supabase package: npm, jsr:, npm:, an esm.sh-style URL, or a Deno import-map alias. */
export function isSupabaseSpecifier(spec: string): boolean {
  if (spec.startsWith(".") || spec.startsWith("/")) return false;
  return /(^|[/:])@supabase\//.test(spec) || /^(npm:|jsr:)?supabase(@|\/|$)/.test(spec) || /^https?:\/\/.*supabase/i.test(spec);
}

export type Creation = ts.CallExpression | ts.NewExpression;

export type FileInfo = {
  path: string;
  sf: ts.SourceFile;
  /** Local names of the factories imported from Supabase packages. */
  factories: Map<string, string>;
  /** Local names of whole-module imports of a Supabase package (`import * as sb`, `const sb = require(...)`). */
  namespaces: Set<string>;
  /** Names imported from local files that are clients there (or functions returning one). */
  fromClientFiles: Set<string>;
  /** Namespace imports of local client files, with the client names each exports. */
  clientNamespaces: Map<string, Set<string>>;
  /** Named imports from local files: local name → [file, exported name], to follow a key constant. */
  localImports: Map<string, [string, string]>;
  importsSupabase: boolean;
};

/** `'use server'` or `import "server-only"`: the file never reaches the browser bundle as code. */
export function isGuarded(sf: ts.SourceFile): boolean {
  if (directivesOf(sf).has("use server")) return true;
  return sf.statements.some((st) => ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === "server-only");
}

export function importsOf(path: string, sf: ts.SourceFile, input: Pick<SupabaseInput, "isSupabaseWorkspacePackage">): FileInfo {
  const info: FileInfo = {
    path, sf, factories: new Map(), namespaces: new Set(), fromClientFiles: new Set(), clientNamespaces: new Map(), localImports: new Map(), importsSupabase: false,
  };
  const supabaseSpec = (spec: string) => isSupabaseSpecifier(spec) || input.isSupabaseWorkspacePackage(spec);
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (input.isSupabaseWorkspacePackage(st.moduleSpecifier.text)) info.importsSupabase = true;
    if (!isSupabaseSpecifier(st.moduleSpecifier.text)) continue;
    info.importsSupabase = true;
    const b = st.importClause?.namedBindings;
    if (b && ts.isNamedImports(b)) {
      for (const e of b.elements) {
        const imported = (e.propertyName ?? e.name).text;
        if (FACTORIES.has(imported)) info.factories.set(e.name.text, imported);
      }
    } else if (b && ts.isNamespaceImport(b)) info.namespaces.add(b.name.text);
  }
  // require("…") and import("…"), anywhere: `const { createClient } = require(…)`, `= await import(…)`, `const sb = require(…)`.
  const stack: ts.Node[] = [sf];
  while (stack.length) {
    const node = stack.pop()!;
    const spec = moduleOf(node);
    if (spec !== null && supabaseSpec(spec)) info.importsSupabase = true;
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const s = moduleOf(unwrap(node.initializer));
      if (s !== null && isSupabaseSpecifier(s)) {
        if (ts.isObjectBindingPattern(node.name)) {
          for (const el of node.name.elements) {
            const imported = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : "";
            if (FACTORIES.has(imported) && ts.isIdentifier(el.name)) info.factories.set(el.name.text, imported);
          }
        } else if (ts.isIdentifier(node.name)) info.namespaces.add(node.name.text);
      }
    }
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return info;
}

/** The module a `require("…")` or `import("…")` call loads, or null. */
export function moduleOf(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
  if (!isRequire && node.expression.kind !== ts.SyntaxKind.ImportKeyword) return null;
  return literal(node.arguments[0]);
}

/** The factory a callee names (`createClient`, `sb.createClient`, `require("@supabase/…").createClient`), or null. */
export function factoryOf(callee: ts.Expression, info: FileInfo): string | null {
  if (ts.isIdentifier(callee)) return info.factories.get(callee.text) ?? null;
  if (!ts.isPropertyAccessExpression(callee) || !FACTORIES.has(callee.name.text)) return null;
  const obj = unwrap(callee.expression);
  if (ts.isIdentifier(obj) && info.namespaces.has(obj.text)) return callee.name.text;
  const spec = moduleOf(obj);
  return spec !== null && isSupabaseSpecifier(spec) ? callee.name.text : null;
}

export function factoryCalls(info: FileInfo): { node: Creation; factory: string }[] {
  if (!info.importsSupabase) return [];
  const out: { node: Creation; factory: string }[] = [];
  const stack: ts.Node[] = [info.sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const factory = factoryOf(node.expression, info);
      if (factory) out.push({ node, factory });
    }
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return out.sort((a, b) => a.node.getStart(info.sf) - b.node.getStart(info.sf));
}

/**
 * The names a client file exports that are clients, or functions that create one: `export const supabase =
 * createClient(…)`, `export function createClient() { return createServerClient(…) }`, `export { x as y }`,
 * `export default createClient(…)` ("default").
 */
export function exportedClients(sf: ts.SourceFile, created: Set<Creation>): Set<string> {
  const holds = (node: ts.Node): boolean => {
    const stack = [node];
    while (stack.length) {
      const n = stack.pop()!;
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && created.has(n)) return true;
      ts.forEachChild(n, (k) => {
        stack.push(k);
      });
    }
    return false;
  };
  const isExported = (st: ts.Statement) => ts.canHaveModifiers(st) && (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const clientNames = new Set<string>();
  const out = new Set<string>();
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer || !holds(d.initializer)) continue;
        clientNames.add(d.name.text);
        if (isExported(st)) out.add(d.name.text);
      }
    } else if (ts.isFunctionDeclaration(st) && st.name && st.body && holds(st.body)) {
      clientNames.add(st.name.text);
      if (isExported(st)) out.add(st.name.text);
    }
  }
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const e of st.exportClause.elements) if (clientNames.has((e.propertyName ?? e.name).text)) out.add(e.name.text);
    } else if (ts.isExportAssignment(st)) {
      const x = unwrap(st.expression);
      if ((ts.isIdentifier(x) && clientNames.has(x.text)) || holds(x)) out.add("default");
    }
  }
  return out;
}

/** Names bound in a file to a client: `const supabase = createClient(...)`, `= await createClient()` from a client file, or imported from one. */
export function clientBindings(info: FileInfo, created: Set<Creation>): Set<string> {
  const known = new Set(info.fromClientFiles);
  const stack: ts.Node[] = [info.sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrap(node.initializer);
      if ((ts.isCallExpression(init) || ts.isNewExpression(init)) && (created.has(init) || (ts.isIdentifier(init.expression) && info.fromClientFiles.has(init.expression.text))))
        known.add(node.name.text);
    }
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return known;
}
