// Supabase in the code (spec §4, "Supabase"): clients and the kind of key they use, table and bucket access, RPC calls,
// edge function calls, and the edge functions themselves. Simple patterns over the parsed tree; what can't be followed
// is `unknown` or an unresolved relationship, never a guess. A key's value is read only to tell its kind and is never
// stored (AGENTS.md P0).
import { ts } from "../ts.ts";
import type { Context, Evidence, Fact, FileEntry, Relationship } from "../schema.ts";
import { categoryOf, languageOf } from "./classify.ts";
import { lineOf, type Parsed } from "./parse.ts";
import { classifyKey, findDecl, literal, optionKey, unwrap, type Exposure } from "./supabase-keys.ts";
import { clientBindings, exportedClients, factoryCalls, factoryOf, importsOf, isGuarded, type Creation, type FileInfo } from "./supabase-clients.ts";
export { isSupabaseSpecifier } from "./supabase-clients.ts";

type TableOp = "select" | "insert" | "update" | "upsert" | "delete";
type BucketOp = "upload" | "download" | "list" | "remove" | "move" | "copy" | "url";

/** The factories whose second argument is the key. */
const KEY_SECOND = new Set(["createClient", "createBrowserClient", "createServerClient", "SupabaseClient"]);
const TABLE_OPS: ReadonlySet<string> = new Set<TableOp>(["select", "insert", "update", "upsert", "delete"]);
const BUCKET_OPS: Record<string, BucketOp> = {
  upload: "upload", update: "upload", uploadToSignedUrl: "upload", createSignedUploadUrl: "upload",
  download: "download", list: "list", remove: "remove", move: "move", copy: "copy",
  getPublicUrl: "url", createSignedUrl: "url", createSignedUrls: "url",
};
/** Next.js pages-router data functions: they run on the server, and Next removes them from the browser bundle. */
const NEXT_SERVER_FUNCTIONS = new Set(["getServerSideProps", "getStaticProps", "getStaticPaths"]);

export type SupabaseInput = {
  inventory: FileEntry[];
  parsed: Map<string, Parsed>;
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
};

export function analyseSupabase(input: SupabaseInput): SupabaseCode {
  const contextOf = new Map(input.inventory.map((f) => [f.path, (f.context ?? "unknown") as Context]));
  const files: FileInfo[] = [];
  for (const f of input.inventory) {
    if (f.category !== "source") continue; // the app's own code: not tests, generated or vendored files
    const p = input.parsed.get(f.path);
    if (!p?.sf || p.unparsed) continue;
    files.push(importsOf(f.path, p.sf, input));
  }
  const byPath = new Map(files.map((f) => [f.path, f]));

  // Pass 1: client creations, and the names each file binds to a client.
  const creations = new Map<string, { node: Creation; factory: string }[]>();
  const exported = new Map<string, Set<string>>(); // client file → the names it exports that are clients
  for (const info of files) {
    const calls = factoryCalls(info);
    if (!calls.length) continue;
    creations.set(info.path, calls);
    exported.set(info.path, exportedClients(info.sf, new Set(calls.map((c) => c.node))));
  }
  for (const info of files) {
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
  }

  const clients: SupabaseCode["clients"] = [];
  const serverOnlyClients = new Set<string>();
  const keyExposure: SupabaseCode["keyExposure"] = new Map();
  const guardedFiles = new Set<string>();
  for (const info of files) {
    const calls = creations.get(info.path);
    if (!calls) continue;
    if (isGuarded(info.sf)) guardedFiles.add(info.path);
    const lookup = (name: string): [ts.Expression, ts.SourceFile] | null => {
      const imp = info.localImports.get(name);
      const other = imp && byPath.get(imp[0]);
      const decl = other && findDecl(other.sf, imp[1]);
      return other && decl?.initializer ? [decl.initializer, other.sf] : null;
    };
    const counts = new Map<string, number>();
    for (const { node, factory } of calls) {
      const args = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
      const [keyKind, keyEvidence, exposure, env] = KEY_SECOND.has(factory) ? classifyKey(args[1], info.sf, lookup) : optionKey(args, info.sf, lookup);
      const tuple = `${info.path}:${enclosingName(node)}:${factory}`;
      const n = (counts.get(tuple) ?? 0) + 1;
      counts.set(tuple, n);
      const id = `supabase.client:${tuple}#${n}`;
      if (inNextServerFunction(node)) serverOnlyClients.add(id);
      keyExposure.set(id, { exposure, env });
      clients.push({ id, kind: "supabase.client", data: { file: info.path, keyKind, keyEvidence }, evidence: [{ file: info.path, line: lineOf(info.sf, node) }] });
    }
  }

  // Pass 2: what the code does with Supabase.
  const accesses: SupabaseCode["accesses"] = [];
  const buckets = new Map<string, Evidence[]>();
  const rpcs = new Map<string, Evidence[]>();
  const invokes: SupabaseCode["invokes"] = [];
  const rels = new Map<string, Relationship>();
  const unresolved = new Set<string>();
  const push = <K>(m: Map<K, Evidence[]>, k: K, ev: Evidence) => m.set(k, [...(m.get(k) ?? []), ev]);
  const addRel = (id: string, kind: Relationship["kind"], from: string, to: Relationship["to"], certainty: Relationship["certainty"], ev: Evidence) => {
    const r = rels.get(id);
    if (!r) return void rels.set(id, { id, kind, from: { type: "file", path: from }, to, certainty, evidence: [ev] });
    if (!r.evidence.some((e) => e.line === ev.line)) r.evidence.push(ev);
    if (certainty === "resolved" && r.certainty === "inferred") r.certainty = "resolved";
  };
  const dynamic = (kind: Relationship["kind"], path: string, ev: Evidence) => {
    addRel(`${kind}:${path}:<dynamic>`, kind, path, null, "unresolved", ev);
    unresolved.add(path);
  };

  for (const info of files) {
    const aware = info.importsSupabase || info.fromClientFiles.size > 0 || info.clientNamespaces.size > 0 || creations.has(info.path) ||
      input.declaresSupabase(info.path) || isEdgePath(info.path);
    if (!aware) continue;
    const known = clientBindings(info, new Set((creations.get(info.path) ?? []).map((c) => c.node)));
    const isClient = (e: ts.Expression): boolean => {
      const x = unwrap(e);
      if (ts.isIdentifier(x)) return known.has(x.text);
      if (ts.isCallExpression(x) || ts.isNewExpression(x)) return factoryOf(x.expression, info) !== null || (ts.isIdentifier(x.expression) && info.fromClientFiles.has(x.expression.text));
      if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression)) return info.clientNamespaces.get(x.expression.text)?.has(x.name.text) ?? false;
      return false;
    };
    const fileContext = contextOf.get(info.path) ?? "unknown";
    const counts = new Map<string, number>();
    const nth = (tuple: string) => {
      const n = (counts.get(tuple) ?? 0) + 1;
      counts.set(tuple, n);
      return n;
    };

    for (const call of callsIn(info.sf)) {
      const callee = call.expression;
      if (!ts.isPropertyAccessExpression(callee)) continue;
      const method = callee.name.text;
      const recv = callee.expression;
      const line = lineOf(info.sf, call);
      const ev = { file: info.path, line };
      const arg = literal(call.arguments[0]);
      const fn = enclosingName(call);
      const context: Context = inNextServerFunction(call) ? "server" : fileContext;

      if (method === "from") {
        const storage = ts.isPropertyAccessExpression(recv) && recv.name.text === "storage";
        if (storage) {
          const certainty = isClient(recv.expression) ? "resolved" : "inferred";
          if (arg === null) {
            if (call.arguments.length) dynamic("accesses-bucket", info.path, ev);
            continue;
          }
          const op: BucketOp | "unknown" = BUCKET_OPS[nextMethod(call) ?? ""] ?? "unknown";
          accesses.push({
            id: `supabase.bucket-access:${arg}:${info.path}:${fn}:${op}#${nth(`b:${arg}:${fn}:${op}`)}`,
            kind: "supabase.bucket-access",
            data: { bucket: arg, operation: op, context },
            evidence: [ev],
          });
          push(buckets, arg, ev);
          addRel(`accesses-bucket:${info.path}:${arg}`, "accesses-bucket", info.path, { type: "fact", id: `supabase.bucket:${arg}` }, certainty, ev);
          continue;
        }
        // `.schema("x").from(...)` reads a table of schema x.
        let schema = "public";
        let client = recv;
        if (ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "schema") {
          const s = literal(recv.arguments[0]);
          if (s === null) continue;
          schema = s;
          client = recv.expression.expression;
        }
        const next = nextMethod(call);
        const resolvedClient = isClient(client);
        // On something not known to be a client, only `.from("name").select(...)` and its kin count: Array.from,
        // Buffer.from and query builders such as Drizzle's `.from(table)` don't look like that.
        if (!resolvedClient && (arg === null || !next || !TABLE_OPS.has(next))) continue;
        if (arg === null) {
          if (call.arguments.length) dynamic("accesses-table", info.path, ev);
          continue;
        }
        const table = `${schema}.${arg}`;
        const op = next && TABLE_OPS.has(next) ? (next as TableOp) : "unknown";
        accesses.push({
          id: `supabase.table-access:${table}:${info.path}:${fn}:${op}#${nth(`t:${table}:${fn}:${op}`)}`,
          kind: "supabase.table-access",
          data: { table, operation: op, context },
          evidence: [ev],
        });
        // The target is the table fact; supabase-facts.ts points it at the right Supabase project's table.
        addRel(`accesses-table:${info.path}:${table}`, "accesses-table", info.path, { type: "fact", id: `supabase.table:${table}` }, resolvedClient ? "resolved" : "inferred", ev);
      } else if (method === "rpc") {
        let schema: string | null = null;
        let client = recv;
        if (ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "schema") {
          schema = literal(recv.arguments[0]);
          if (schema === null) continue;
          client = recv.expression.expression;
        }
        const resolvedClient = isClient(client);
        if (arg === null) {
          if (resolvedClient && call.arguments.length) dynamic("calls-rpc", info.path, ev);
          continue;
        }
        const name = schema ? `${schema}.${arg}` : arg;
        push(rpcs, name, ev);
        addRel(`calls-rpc:${info.path}:${name}`, "calls-rpc", info.path, { type: "fact", id: `supabase.rpc:${name}` }, resolvedClient ? "resolved" : "inferred", ev);
      } else if (method === "invoke" && ts.isPropertyAccessExpression(recv) && recv.name.text === "functions") {
        if (arg === null && call.arguments.length === 0) continue;
        if (arg === null) unresolved.add(info.path);
        invokes.push({ file: info.path, name: arg, line });
      }
    }
  }

  return { clients, serverOnlyClients, keyExposure, guardedFiles, accesses, buckets, rpcs, invokes, relationships: [...rels.values()], unresolved: [...unresolved].sort() };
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

/** Every call expression in the file, in source order, without recursion. */
function callsIn(sf: ts.SourceFile): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const stack: ts.Node[] = [sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isCallExpression(node)) out.push(node);
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return out.sort((a, b) => a.getStart(sf) - b.getStart(sf));
}

/** The method called straight after this call (`.from("t").select()` → "select"), or null. */
function nextMethod(call: ts.CallExpression): string | null {
  const p = call.parent;
  if (p && ts.isPropertyAccessExpression(p) && p.expression === call && p.parent && ts.isCallExpression(p.parent)) return p.name.text;
  return null;
}

/** The name a function-like node goes by: its own, its variable's or its property's; null when anonymous. */
function functionName(p: ts.Node): string | null {
  if (ts.isFunctionDeclaration(p)) return p.name?.text ?? (p.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ? "default" : null);
  if ((ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return p.name.text;
  if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
    const holder = p.parent;
    if (holder && ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
    if (holder && ts.isPropertyAssignment(holder) && (ts.isIdentifier(holder.name) || ts.isStringLiteral(holder.name))) return holder.name.text;
    if (ts.isFunctionExpression(p) && p.name) return p.name.text;
  }
  return null;
}

/** The innermost named function, method or function-valued variable around a node; "module" at the top level. */
export function enclosingName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    const name = functionName(p);
    if (name) return name;
  }
  return "module";
}

/** Inside getServerSideProps, getStaticProps or getStaticPaths, at any depth. */
function inNextServerFunction(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (NEXT_SERVER_FUNCTIONS.has(functionName(p) ?? "")) return true;
  return false;
}
