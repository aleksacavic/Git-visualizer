// Supabase in the code (spec §4, "Supabase"): clients and the kind of key they use, table and bucket access, RPC calls,
// edge function calls, and the edge functions themselves. Simple patterns over the parsed tree; what can't be followed
// is `unknown` or an unresolved relationship, never a guess. A key's value is read only to tell its kind and is never
// stored (AGENTS.md P0).
import { ts } from "ts-morph";
import type { Context, Evidence, Fact, FileEntry, Relationship } from "../schema.ts";
import { lineOf, type Parsed } from "./parse.ts";

type KeyKind = "publishable" | "anon" | "secret" | "service_role" | "unknown";
type KeyEvidence = "literal-prefix" | "env-name" | "unknown";

/** Packages that create a Supabase client, and the factories each one exports. */
const FACTORIES = new Set([
  "createClient", "createBrowserClient", "createServerClient",
  // @supabase/auth-helpers-*: they take the key from the environment unless given one
  "createClientComponentClient", "createServerComponentClient", "createRouteHandlerClient", "createMiddlewareClient",
  "createServerActionClient", "createPagesBrowserClient", "createPagesServerClient", "createBrowserSupabaseClient",
  "createServerSupabaseClient",
]);
/** The factories whose second argument is the key. */
const KEY_SECOND = new Set(["createClient", "createBrowserClient", "createServerClient"]);
type TableOp = "select" | "insert" | "update" | "upsert" | "delete";
type BucketOp = "upload" | "download" | "list" | "remove" | "move" | "copy" | "url";
const TABLE_OPS: ReadonlySet<string> = new Set<TableOp>(["select", "insert", "update", "upsert", "delete"]);
const BUCKET_OPS: Record<string, BucketOp> = {
  upload: "upload", update: "upload", uploadToSignedUrl: "upload", createSignedUploadUrl: "upload",
  download: "download", list: "list", remove: "remove", move: "move", copy: "copy",
  getPublicUrl: "url", createSignedUrl: "url", createSignedUrls: "url",
};

/** A module specifier that is a Supabase package: npm, jsr:, npm:, an esm.sh-style URL, or a Deno import-map alias. */
export function isSupabaseSpecifier(spec: string): boolean {
  if (spec.startsWith(".") || spec.startsWith("/")) return false;
  return /(^|[/:])@supabase\//.test(spec) || /^(npm:|jsr:)?supabase(@|\/|$)/.test(spec) || /^https?:\/\/.*supabase/i.test(spec);
}

export type SupabaseInput = {
  inventory: FileEntry[];
  parsed: Map<string, Parsed>;
  /** Where an import from `from` leads, when it is a file of the scan. */
  resolveLocal: (from: string, specifier: string) => string | null;
  /** Whether the file's workspace (or one above it) declares a @supabase/* package. */
  declaresSupabase: (path: string) => boolean;
};

export type SupabaseCode = {
  clients: (Fact & { kind: "supabase.client" })[];
  accesses: (Fact & { kind: "supabase.table-access" | "supabase.bucket-access" })[];
  /** Tables named in code ("schema.name"), with the call sites, for table facts of tables no migration mentions. */
  tablesUsed: Map<string, Evidence[]>;
  buckets: Map<string, Evidence[]>;
  rpcs: Map<string, Evidence[]>;
  invokes: { file: string; name: string | null; line: number }[];
  relationships: Relationship[];
  /** Files with a Supabase call whose target is not a literal (`.from(name)`): an unresolved-call limitation each. */
  unresolved: string[];
};

type FileInfo = {
  path: string;
  sf: ts.SourceFile;
  /** Local names of the factories imported from Supabase packages; namespace imports by their local name. */
  factories: Map<string, string>;
  namespaces: Set<string>;
  /** Names imported from local files that create a client. */
  fromClientFiles: Set<string>;
  importsSupabase: boolean;
};

export function analyseSupabase(input: SupabaseInput): SupabaseCode {
  const contextOf = new Map(input.inventory.map((f) => [f.path, (f.context ?? "unknown") as Context]));
  const files: FileInfo[] = [];
  for (const f of input.inventory) {
    if (f.category !== "source") continue; // the app's own code: not tests, generated or vendored files
    const p = input.parsed.get(f.path);
    if (!p?.sf || p.unparsed) continue;
    files.push(importsOf(f.path, p.sf));
  }

  // Pass 1: client creations, file by file.
  const clients: SupabaseCode["clients"] = [];
  const clientFiles = new Set<string>();
  const createdIn = new Map<string, ts.CallExpression[]>();
  for (const info of files) {
    const calls = factoryCalls(info);
    if (!calls.length) continue;
    clientFiles.add(info.path);
    createdIn.set(info.path, calls.map((c) => c.call));
    const counts = new Map<string, number>();
    for (const { call, factory } of calls) {
      const [keyKind, keyEvidence] = KEY_SECOND.has(factory) ? classifyKey(call.arguments[1], info.sf) : (["unknown", "unknown"] as const);
      const tuple = `${info.path}:${enclosingName(call)}:${factory}`;
      const n = (counts.get(tuple) ?? 0) + 1;
      counts.set(tuple, n);
      clients.push({
        id: `supabase.client:${tuple}#${n}`,
        kind: "supabase.client",
        data: { file: info.path, keyKind, keyEvidence },
        evidence: [{ file: info.path, line: lineOf(info.sf, call) }],
      });
    }
  }
  // Names imported from a file that creates a client (`import { supabase } from "@/lib/supabase"`) are clients too.
  for (const info of files) {
    for (const st of info.sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.importClause) continue;
      const to = input.resolveLocal(info.path, st.moduleSpecifier.text);
      if (!to || !clientFiles.has(to)) continue;
      const c = st.importClause;
      if (c.name) info.fromClientFiles.add(c.name.text);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) info.fromClientFiles.add(e.name.text);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) info.namespaces.add(c.namedBindings.name.text);
    }
  }

  // Pass 2: what the code does with Supabase.
  const accesses: SupabaseCode["accesses"] = [];
  const tablesUsed = new Map<string, Evidence[]>();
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

  for (const info of files) {
    const aware = info.importsSupabase || info.fromClientFiles.size > 0 || clientFiles.has(info.path) || input.declaresSupabase(info.path) || isEdgePath(info.path);
    if (!aware) continue;
    const known = clientBindings(info, new Set(createdIn.get(info.path) ?? []));
    const isClient = (e: ts.Expression): boolean => {
      const x = unwrap(e);
      if (ts.isIdentifier(x)) return known.has(x.text);
      if (ts.isCallExpression(x)) return factoryOf(x.expression, info) !== null || (ts.isIdentifier(x.expression) && info.fromClientFiles.has(x.expression.text));
      return false;
    };
    const context = contextOf.get(info.path) ?? "unknown";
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

      if (method === "from") {
        const storage = ts.isPropertyAccessExpression(recv) && recv.name.text === "storage";
        if (storage) {
          const certainty = isClient(recv.expression) ? "resolved" : "inferred";
          if (arg === null) {
            if (call.arguments.length) {
              addRel(`accesses-bucket:${info.path}:<dynamic>`, "accesses-bucket", info.path, null, "unresolved", ev);
              unresolved.add(info.path);
            }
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
          if (call.arguments.length) {
            addRel(`accesses-table:${info.path}:<dynamic>`, "accesses-table", info.path, null, "unresolved", ev);
            unresolved.add(info.path);
          }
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
        push(tablesUsed, table, ev);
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
          if (resolvedClient && call.arguments.length) {
            addRel(`calls-rpc:${info.path}:<dynamic>`, "calls-rpc", info.path, null, "unresolved", ev);
            unresolved.add(info.path);
          }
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

  return { clients, accesses, tablesUsed, buckets, rpcs, invokes, relationships: [...rels.values()], unresolved: [...unresolved].sort() };
}

/** Edge functions: each folder directly under a `supabase/functions/` folder that holds code, except `_shared`-style ones. */
export function edgeFunctions(inventory: FileEntry[]): (Fact & { kind: "supabase.edge-function" })[] {
  const byFolder = new Map<string, { prefix: string; name: string; files: string[] }>();
  for (const f of inventory) {
    if (!["ts", "tsx", "js", "jsx"].includes(f.language)) continue;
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
    return {
      id: edgeFunctionId(e.prefix, e.name),
      kind: "supabase.edge-function" as const,
      data: { name: e.name, path: folder },
      evidence: [{ file: entry }],
    };
  });
}

export function edgeFunctionId(prefix: string, name: string): string {
  return prefix ? `supabase.edge-function:${prefix}:${name}` : `supabase.edge-function:${name}`;
}

function isEdgePath(path: string): boolean {
  return path.startsWith("supabase/functions/") || path.includes("/supabase/functions/");
}

function importsOf(path: string, sf: ts.SourceFile): FileInfo {
  const info: FileInfo = { path, sf, factories: new Map(), namespaces: new Set(), fromClientFiles: new Set(), importsSupabase: false };
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && isSupabaseSpecifier(st.moduleSpecifier.text)) {
      info.importsSupabase = true;
      const b = st.importClause?.namedBindings;
      if (b && ts.isNamedImports(b)) {
        for (const e of b.elements) {
          const imported = (e.propertyName ?? e.name).text;
          if (FACTORIES.has(imported)) info.factories.set(e.name.text, imported);
        }
      } else if (b && ts.isNamespaceImport(b)) info.namespaces.add(b.name.text);
    }
    // const { createClient } = require("@supabase/supabase-js")
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer && unwrap(d.initializer);
        if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.expression.text !== "require") continue;
        const spec = literal(init.arguments[0]);
        if (spec === null || !isSupabaseSpecifier(spec)) continue;
        info.importsSupabase = true;
        if (ts.isObjectBindingPattern(d.name)) {
          for (const el of d.name.elements) {
            const imported = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : "";
            if (FACTORIES.has(imported) && ts.isIdentifier(el.name)) info.factories.set(el.name.text, imported);
          }
        } else if (ts.isIdentifier(d.name)) info.namespaces.add(d.name.text);
      }
    }
  }
  return info;
}

/** The factory a callee names (`createClient`, `sb.createClient`), or null. */
function factoryOf(callee: ts.Expression, info: FileInfo): string | null {
  if (ts.isIdentifier(callee)) return info.factories.get(callee.text) ?? null;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && info.namespaces.has(callee.expression.text) && FACTORIES.has(callee.name.text))
    return callee.name.text;
  return null;
}

function factoryCalls(info: FileInfo): { call: ts.CallExpression; factory: string }[] {
  if (info.factories.size === 0 && info.namespaces.size === 0) return [];
  const out: { call: ts.CallExpression; factory: string }[] = [];
  for (const call of callsIn(info.sf)) {
    const factory = factoryOf(call.expression, info);
    if (factory) out.push({ call, factory });
  }
  return out;
}

/** Names bound in a file to a client: `const supabase = createClient(...)`, `= await createClient()` from a client file, or imported from one. */
function clientBindings(info: FileInfo, created: Set<ts.CallExpression>): Set<string> {
  const known = new Set(info.fromClientFiles);
  const stack: ts.Node[] = [info.sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrap(node.initializer);
      if (ts.isCallExpression(init) && (created.has(init) || (ts.isIdentifier(init.expression) && info.fromClientFiles.has(init.expression.text)))) known.add(node.name.text);
    }
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return known;
}

/** Every call expression in the file, in source order, without recursion. */
function callsIn(sf: ts.SourceFile): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const stack: ts.Node[] = [sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isCallExpression(node)) out.push(node);
    const kids: ts.Node[] = [];
    ts.forEachChild(node, (k) => {
      kids.push(k);
    });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out.sort((a, b) => a.getStart(sf) - b.getStart(sf));
}

/** The method called straight after this call (`.from("t").select()` → "select"), or null. */
function nextMethod(call: ts.CallExpression): string | null {
  const p = call.parent;
  if (p && ts.isPropertyAccessExpression(p) && p.expression === call && p.parent && ts.isCallExpression(p.parent)) return p.name.text;
  return null;
}

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isAwaitExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    else return x;
  }
}

function literal(e: ts.Expression | undefined): string | null {
  if (!e) return null;
  const x = unwrap(e);
  return ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) ? x.text : null;
}

/** The innermost named function, method or function-valued variable around a node; "module" at the top level. */
export function enclosingName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p)) {
      if (p.name) return p.name.text;
      if (p.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return "default";
    }
    if ((ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return p.name.text;
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      const holder = p.parent;
      if (holder && ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name)) return holder.name.text;
      if (holder && ts.isPropertyAssignment(holder) && (ts.isIdentifier(holder.name) || ts.isStringLiteral(holder.name))) return holder.name.text;
      if (ts.isFunctionExpression(p) && p.name) return p.name.text;
    }
  }
  return "module";
}

/**
 * The kind of key passed to a client factory. A literal is told by its prefix (sb_publishable_, sb_secret_) or, for a
 * legacy JWT key, by its `role` claim; an environment variable, constant or property by its name. The value itself
 * is never kept.
 */
export function classifyKey(arg: ts.Expression | undefined, sf: ts.SourceFile, depth = 0): [KeyKind, KeyEvidence] {
  if (!arg || depth > 3) return ["unknown", "unknown"];
  let x = unwrap(arg);
  if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) x = unwrap(x.left);
  const lit = literal(x);
  if (lit !== null) return [literalKind(lit), "literal-prefix"];
  const env = envName(x);
  if (env !== null) return [nameKind(env), "env-name"];
  if (ts.isIdentifier(x)) {
    const decl = findConst(sf, x.text);
    if (decl?.initializer) {
      const inner = classifyKey(decl.initializer, sf, depth + 1);
      if (inner[0] !== "unknown") return inner;
    }
    const k = nameKind(x.text);
    return k === "unknown" ? ["unknown", "unknown"] : [k, "env-name"];
  }
  if (ts.isPropertyAccessExpression(x)) {
    const k = nameKind(x.name.text);
    return k === "unknown" ? ["unknown", "unknown"] : [k, "env-name"];
  }
  return ["unknown", "unknown"];
}

function literalKind(v: string): KeyKind {
  if (v.startsWith("sb_publishable_")) return "publishable";
  if (v.startsWith("sb_secret_")) return "secret";
  const parts = v.split(".");
  if (parts.length === 3 && parts[0]!.startsWith("eyJ")) {
    try {
      const role = (JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { role?: unknown }).role;
      if (role === "anon") return "anon";
      if (role === "service_role") return "service_role";
    } catch {
      return "unknown";
    }
  }
  return "unknown";
}

/** SUPABASE_SERVICE_ROLE_KEY → service_role, SUPABASE_SECRET_KEY → secret, …_PUBLISHABLE_KEY, …_ANON_KEY. */
export function nameKind(name: string): KeyKind {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (n.includes("servicerole")) return "service_role";
  if (n.includes("secret")) return "secret";
  if (n.includes("publishable")) return "publishable";
  if (n.includes("anon")) return "anon";
  return "unknown";
}

/** `process.env.X`, `process.env["X"]`, `import.meta.env.X`, `Deno.env.get("X")` → X. */
function envName(x: ts.Expression): string | null {
  const isEnvObject = (e: ts.Expression): boolean => {
    const u = unwrap(e);
    if (!ts.isPropertyAccessExpression(u) || u.name.text !== "env") return false;
    const o = unwrap(u.expression);
    return (ts.isIdentifier(o) && o.text === "process") || ts.isMetaProperty(o);
  };
  if (ts.isPropertyAccessExpression(x) && isEnvObject(x.expression)) return x.name.text;
  if (ts.isElementAccessExpression(x) && isEnvObject(x.expression)) return literal(x.argumentExpression);
  if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "get") {
    const o = unwrap(x.expression.expression);
    if (ts.isPropertyAccessExpression(o) && o.name.text === "env" && ts.isIdentifier(o.expression) && o.expression.text === "Deno") return literal(x.arguments[0]);
  }
  return null;
}

function findConst(sf: ts.SourceFile, name: string): ts.VariableDeclaration | null {
  for (const st of sf.statements) {
    const list = ts.isVariableStatement(st) ? st.declarationList : null;
    if (!list) continue;
    for (const d of list.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d;
  }
  return null;
}
