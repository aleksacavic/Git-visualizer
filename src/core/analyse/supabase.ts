// Supabase in the code (spec §4, "Supabase"): clients and the kind of key they use, table and bucket access, RPC calls,
// edge function calls, and the edge functions themselves. Simple patterns over the parsed tree; what can't be followed
// is `unknown` or an unresolved relationship, never a guess. A key's value is read only to tell its kind and is never
// stored (AGENTS.md P0).
import { ts } from "../ts.ts";
import type { Context, Evidence, Fact, FileEntry, Relationship } from "../schema.ts";
import { ownCopy } from "../text.ts";
import { categoryOf, languageOf } from "./classify.ts";
import { lineOf, type Parsed } from "./parse.ts";
import { classifyKey, findDecl, optionKey, type Exposure } from "./supabase-keys.ts";
import { exportedClients, factoryCalls, importsOf, isGuarded, type Creation, type FileInfo } from "./supabase-clients.ts";
import { enclosingName, inNextServerFunction, newCallResults, readCalls } from "./supabase-calls.ts";
export { isSupabaseSpecifier } from "./supabase-clients.ts";
export { enclosingName } from "./supabase-calls.ts";

/** The factories whose second argument is the key. */
const KEY_SECOND = new Set(["createClient", "createBrowserClient", "createServerClient", "SupabaseClient"]);

export type SupabaseInput = {
  inventory: FileEntry[];
  parsed: Map<string, Parsed>;
  /**
   * Parses a file of `parsed` again (its syntax tree was dropped once its facts were taken, parse.ts). null when the
   * parse fails or finds errors this time: the file is then reported unparsed (`reparseFailed`), never guessed.
   */
  load: (path: string) => ts.SourceFile | null;
  /** Where an import from `from` leads, when it is a file of the scan. */
  resolveLocal: (from: string, specifier: string) => string | null;
  /** Whether the file's workspace (or one above it) declares a @supabase/* package. */
  declaresSupabase: (path: string) => boolean;
  /** Whether a specifier names a workspace package of this repository that declares a @supabase/* package. */
  isSupabaseWorkspacePackage: (specifier: string) => boolean;
};

export type SupabaseCode = {
  clients: (Fact & { kind: "supabase.client" })[];
  /** Clients created inside getServerSideProps and the like: server code, whatever the file's context. */
  serverOnlyClients: Set<string>;
  /** Per client: whether its key reaches the browser bundle, and the environment variable it came from. */
  keyExposure: Map<string, { exposure: Exposure; env: string | null }>;
  /** Files whose own marker keeps them out of the browser bundle: `'use server'` or `import "server-only"`. */
  guardedFiles: Set<string>;
  accesses: (Fact & { kind: "supabase.table-access" | "supabase.bucket-access" })[];
  buckets: Map<string, Evidence[]>;
  rpcs: Map<string, Evidence[]>;
  invokes: { file: string; name: string | null; line: number }[];
  relationships: Relationship[];
  /** Files with a Supabase call whose target is not a literal (`.from(name)`): an unresolved-call limitation each. */
  unresolved: string[];
  /**
   * Files that parsed cleanly the first time but not when this pass parsed them again (`load` gave null). What they
   * hold is not read here: analyse.ts reports each as unparsed, as if its first parse had failed (D-32).
   */
  reparseFailed: string[];
};

export function analyseSupabase(input: SupabaseInput): SupabaseCode {
  const contextOf = new Map(input.inventory.map((f) => [f.path, (f.context ?? "unknown") as Context]));
  // The app's own code (not tests, generated or vendored files) that parsed. Syntax trees are parsed again here, one
  // file at a time, and only for the files whose facts say this pass can find something in them (parse.ts): files
  // that create a client stay in memory to the end, since both passes use their nodes; the others are dropped after
  // pass 2. A file with neither is parsed only if a client's key constant is imported from it (`treeOf`).
  const eligible = new Set<string>();
  const wanted: string[] = [];
  for (const f of input.inventory) {
    if (f.category !== "source") continue;
    const p = input.parsed.get(f.path);
    if (!p?.facts || p.unparsed) continue;
    eligible.add(f.path);
    const sb = p.facts.supabase;
    if (!sb || sb.creates || sb.calls) wanted.push(f.path);
  }
  const failed = new Set<string>();
  const reload = (path: string): ts.SourceFile | null => {
    if (failed.has(path)) return null;
    const sf = input.load(path);
    if (!sf) failed.add(path);
    return sf;
  };
  const held = new Map<string, FileInfo>(); // files that create a client, in inventory order
  const lookupTrees = new Map<string, ts.SourceFile | null>(); // key constants' files, parsed when first followed
  const treeOf = (path: string): ts.SourceFile | null => {
    if (!eligible.has(path)) return null;
    const h = held.get(path);
    if (h) return h.sf;
    if (!lookupTrees.has(path)) lookupTrees.set(path, reload(path));
    return lookupTrees.get(path) ?? null;
  };

  // Pass 1: client creations, and the names each file binds to a client.
  const creations = new Map<string, { node: Creation; factory: string }[]>();
  const exported = new Map<string, Set<string>>(); // client file → the names it exports that are clients
  for (const path of wanted) {
    if (input.parsed.get(path)!.facts!.supabase?.creates === false) continue;
    const sf = reload(path);
    if (!sf) continue;
    const info = importsOf(path, sf, input);
    const calls = factoryCalls(info);
    if (!calls.length) continue;
    held.set(path, info);
    creations.set(info.path, calls);
    exported.set(info.path, exportedClients(info.sf, new Set(calls.map((c) => c.node))));
  }
  // The names a file imports from client files. Needs `exported` complete; done per file, when the file is in memory.
  const link = (info: FileInfo): FileInfo => {
    for (const st of info.sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause) continue;
      const to = input.resolveLocal(info.path, st.moduleSpecifier.text);
      if (!to) continue;
      const c = st.importClause;
      const names = exported.get(to);
      if (c.name && names?.has("default")) info.fromClientFiles.add(c.name.text);
      const b = c.namedBindings;
      if (b && ts.isNamedImports(b)) {
        for (const e of b.elements) {
          const imported = (e.propertyName ?? e.name).text;
          info.localImports.set(e.name.text, [to, imported]);
          if (names?.has(imported)) info.fromClientFiles.add(e.name.text);
        }
      }
      if (b && ts.isNamespaceImport(b) && names) info.clientNamespaces.set(b.name.text, names);
    }
    return info;
  };
  for (const info of held.values()) link(info);

  const clients: SupabaseCode["clients"] = [];
  const serverOnlyClients = new Set<string>();
  const keyExposure: SupabaseCode["keyExposure"] = new Map();
  const guardedFiles = new Set<string>();
  for (const info of held.values()) {
    const calls = creations.get(info.path)!;
    if (isGuarded(info.sf)) guardedFiles.add(info.path);
    const lookup = (name: string): [ts.Expression, ts.SourceFile] | null => {
      const imp = info.localImports.get(name);
      const other = imp ? treeOf(imp[0]) : null;
      const decl = other && imp && findDecl(other, imp[1]);
      return other && decl?.initializer ? [decl.initializer, other] : null;
    };
    const counts = new Map<string, number>();
    for (const { node, factory } of calls) {
      const args = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
      const [keyKind, keyEvidence, exposure, env] = KEY_SECOND.has(factory) ? classifyKey(args[1], info.sf, lookup) : optionKey(args, info.sf, lookup);
      // Names from the tree are copied, so they don't keep its text alive (D-32).
      const tuple = `${info.path}:${ownCopy(enclosingName(node))}:${ownCopy(factory)}`;
      const n = (counts.get(tuple) ?? 0) + 1;
      counts.set(tuple, n);
      const id = `supabase.client:${tuple}#${n}`;
      if (inNextServerFunction(node)) serverOnlyClients.add(id);
      keyExposure.set(id, { exposure, env: env === null ? null : ownCopy(env) });
      clients.push({ id, kind: "supabase.client", data: { file: info.path, keyKind, keyEvidence }, evidence: [{ file: info.path, line: lineOf(info.sf, node) }] });
    }
  }
  // A key constant's file is used again only if pass 2 reads it too.
  const wantedSet = new Set(wanted);
  for (const path of [...lookupTrees.keys()]) if (!wantedSet.has(path)) lookupTrees.delete(path);

  // Pass 2: what the code does with Supabase (supabase-calls.ts). A file not held is dropped after its turn.
  const out = newCallResults();
  for (const path of wanted) {
    let info = held.get(path);
    if (!info) {
      const sf = lookupTrees.has(path) ? lookupTrees.get(path)! : reload(path);
      lookupTrees.delete(path);
      if (!sf) continue;
      info = link(importsOf(path, sf, input));
    }
    const aware = info.importsSupabase || info.fromClientFiles.size > 0 || info.clientNamespaces.size > 0 || creations.has(info.path) ||
      input.declaresSupabase(info.path) || isEdgePath(info.path);
    if (!aware) continue;
    readCalls(info, new Set((creations.get(info.path) ?? []).map((c) => c.node)), contextOf.get(info.path) ?? "unknown", out);
  }

  return {
    clients, serverOnlyClients, keyExposure, guardedFiles,
    accesses: out.accesses, buckets: out.buckets, rpcs: out.rpcs, invokes: out.invokes,
    relationships: [...out.rels.values()],
    unresolved: [...out.unresolved].sort(),
    reparseFailed: [...failed].sort(),
  };
}

/**
 * Edge functions: each folder directly under a `supabase/functions/` folder that holds application code, except
 * `_shared`-style folders. Tests (`supabase/functions/tests/`) are not functions.
 */
export function edgeFunctions(files: Pick<FileEntry, "path" | "language" | "category">[]): (Fact & { kind: "supabase.edge-function" })[] {
  const byFolder = new Map<string, { prefix: string; name: string; files: string[] }>();
  for (const f of files) {
    if (!["ts", "tsx", "js", "jsx"].includes(f.language) || f.category !== "source") continue;
    const m = /^(?:(.*)\/)?supabase\/functions\/([^/]+)\/(.+)$/.exec(f.path);
    if (!m) continue;
    const [, prefix = "", name = ""] = m;
    if (name.startsWith("_") || name.startsWith(".")) continue;
    const folder = `${prefix ? prefix + "/" : ""}supabase/functions/${name}`;
    const e = byFolder.get(folder) ?? { prefix, name, files: [] };
    e.files.push(f.path);
    byFolder.set(folder, e);
  }
  return [...byFolder].map(([folder, e]) => {
    const files = e.files.sort();
    const entry = files.find((p) => /\/index\.[jt]sx?$/.test(p) && p.split("/").length === folder.split("/").length + 1) ?? files[0]!;
    return { id: edgeFunctionId(e.prefix, e.name), kind: "supabase.edge-function" as const, data: { name: e.name, path: folder }, evidence: [{ file: entry }] };
  });
}

/** Edge functions among paths that are not in the inventory (outside a scope), told by path alone. */
export function edgeFunctionsAt(paths: Iterable<string>): (Fact & { kind: "supabase.edge-function" })[] {
  return edgeFunctions([...paths].map((path) => ({ path, language: languageOf(path), category: categoryOf(path, null) })));
}

/**
 * `supabase.edge-function:<name>` for the root `supabase/` folder; `…:<parent>/supabase:<name>` for one further down.
 * A function name has no `/`, so the last "/supabase:" splits an id unambiguously.
 */
export function edgeFunctionId(prefix: string, name: string): string {
  return prefix ? `supabase.edge-function:${prefix}/supabase:${name}` : `supabase.edge-function:${name}`;
}

function isEdgePath(path: string): boolean {
  return path.startsWith("supabase/functions/") || path.includes("/supabase/functions/");
}
