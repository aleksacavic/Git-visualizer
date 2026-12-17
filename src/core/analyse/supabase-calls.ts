// Pass 2 of the Supabase pass (supabase.ts): what one file's code does with Supabase, read from its calls of the
// methods in SUPABASE_CALLS (supabase-clients.ts): table and bucket access, RPC calls and edge function calls. Every
// name read from the tree is copied (`ownCopy`) before it is kept, so the tree's file text can be freed (D-32).
import { ts } from "../ts.ts";
import type { Context, Evidence, Relationship } from "../schema.ts";
import { ownCopy } from "../text.ts";
import { lineOf } from "./parse.ts";
import { clientBindings, factoryOf, isSupabaseCall, type Creation, type FileInfo } from "./supabase-clients.ts";
import { literal, unwrap } from "./supabase-keys.ts";
import type { SupabaseCode } from "./supabase.ts";

type TableOp = "select" | "insert" | "update" | "upsert" | "delete";
type BucketOp = "upload" | "download" | "list" | "remove" | "move" | "copy" | "url";

const TABLE_OPS: ReadonlySet<string> = new Set<TableOp>(["select", "insert", "update", "upsert", "delete"]);
const BUCKET_OPS: Record<string, BucketOp> = {
  upload: "upload", update: "upload", uploadToSignedUrl: "upload", createSignedUploadUrl: "upload",
  download: "download", list: "list", remove: "remove", move: "move", copy: "copy",
  getPublicUrl: "url", createSignedUrl: "url", createSignedUrls: "url",
};
/** Next.js pages-router data functions: they run on the server, and Next removes them from the browser bundle. */
const NEXT_SERVER_FUNCTIONS = new Set(["getServerSideProps", "getStaticProps", "getStaticPaths"]);

/** What pass 2 collects over all files. */
export type CallResults = Pick<SupabaseCode, "accesses" | "buckets" | "rpcs" | "invokes"> & { rels: Map<string, Relationship>; unresolved: Set<string> };

export function newCallResults(): CallResults {
  return { accesses: [], buckets: new Map(), rpcs: new Map(), invokes: [], rels: new Map(), unresolved: new Set() };
}

/** A name read from a tree, copied so it doesn't keep the file's text alive; null stays null. */
function own<T extends string | null>(s: T): T {
  return (s === null ? s : ownCopy(s)) as T;
}

/** Reads one file's Supabase calls into `out`. `created`: the clients the file creates itself (pass 1). */
export function readCalls(info: FileInfo, created: Set<Creation>, fileContext: Context, out: CallResults): void {
  const known = clientBindings(info, created);
  const isClient = (e: ts.Expression): boolean => {
    const x = unwrap(e);
    if (ts.isIdentifier(x)) return known.has(x.text);
    if (ts.isCallExpression(x) || ts.isNewExpression(x)) return factoryOf(x.expression, info) !== null || (ts.isIdentifier(x.expression) && info.fromClientFiles.has(x.expression.text));
    if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression)) return info.clientNamespaces.get(x.expression.text)?.has(x.name.text) ?? false;
    return false;
  };
  const push = <K>(m: Map<K, Evidence[]>, k: K, ev: Evidence) => m.set(k, [...(m.get(k) ?? []), ev]);
  const addRel = (id: string, kind: Relationship["kind"], from: string, to: Relationship["to"], certainty: Relationship["certainty"], ev: Evidence) => {
    const r = out.rels.get(id);
    if (!r) return void out.rels.set(id, { id, kind, from: { type: "file", path: from }, to, certainty, evidence: [ev] });
    if (!r.evidence.some((e) => e.line === ev.line)) r.evidence.push(ev);
    if (certainty === "resolved" && r.certainty === "inferred") r.certainty = "resolved";
  };
  const dynamic = (kind: Relationship["kind"], path: string, ev: Evidence) => {
    addRel(`${kind}:${path}:<dynamic>`, kind, path, null, "unresolved", ev);
    out.unresolved.add(path);
  };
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
    if (!isSupabaseCall(method)) continue;
    const recv = callee.expression;
    const line = lineOf(info.sf, call);
    const ev = { file: info.path, line };
    const arg = own(literal(call.arguments[0]));
    const fn = own(enclosingName(call));
    const context: Context = inNextServerFunction(call) ? "server" : fileContext;

    switch (method) {
      case "from": {
        const storage = ts.isPropertyAccessExpression(recv) && recv.name.text === "storage";
        if (storage) {
          const certainty = isClient(recv.expression) ? "resolved" : "inferred";
          if (arg === null) {
            if (call.arguments.length) dynamic("accesses-bucket", info.path, ev);
            continue;
          }
          const op: BucketOp | "unknown" = BUCKET_OPS[nextMethod(call) ?? ""] ?? "unknown";
          out.accesses.push({
            id: `supabase.bucket-access:${arg}:${info.path}:${fn}:${op}#${nth(`b:${arg}:${fn}:${op}`)}`,
            kind: "supabase.bucket-access",
            data: { bucket: arg, operation: op, context },
            evidence: [ev],
          });
          push(out.buckets, arg, ev);
          addRel(`accesses-bucket:${info.path}:${arg}`, "accesses-bucket", info.path, { type: "fact", id: `supabase.bucket:${arg}` }, certainty, ev);
          continue;
        }
        // `.schema("x").from(...)` reads a table of schema x.
        let schema = "public";
        let client = recv;
        if (ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "schema") {
          const s = own(literal(recv.arguments[0]));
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
        const op = next && TABLE_OPS.has(next) ? (own(next) as TableOp) : "unknown";
        out.accesses.push({
          id: `supabase.table-access:${table}:${info.path}:${fn}:${op}#${nth(`t:${table}:${fn}:${op}`)}`,
          kind: "supabase.table-access",
          data: { table, operation: op, context },
          evidence: [ev],
        });
        // The target is the table fact; supabase-facts.ts points it at the right Supabase project's table.
        addRel(`accesses-table:${info.path}:${table}`, "accesses-table", info.path, { type: "fact", id: `supabase.table:${table}` }, resolvedClient ? "resolved" : "inferred", ev);
        break;
      }
      case "rpc": {
        let schema: string | null = null;
        let client = recv;
        if (ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "schema") {
          schema = own(literal(recv.arguments[0]));
          if (schema === null) continue;
          client = recv.expression.expression;
        }
        const resolvedClient = isClient(client);
        if (arg === null) {
          if (resolvedClient && call.arguments.length) dynamic("calls-rpc", info.path, ev);
          continue;
        }
        const name = schema ? `${schema}.${arg}` : arg;
        push(out.rpcs, name, ev);
        addRel(`calls-rpc:${info.path}:${name}`, "calls-rpc", info.path, { type: "fact", id: `supabase.rpc:${name}` }, resolvedClient ? "resolved" : "inferred", ev);
        break;
      }
      case "invoke": {
        if (!ts.isPropertyAccessExpression(recv) || recv.name.text !== "functions") continue;
        if (arg === null && call.arguments.length === 0) continue;
        if (arg === null) out.unresolved.add(info.path);
        out.invokes.push({ file: info.path, name: arg, line });
        break;
      }
      default: {
        const unhandled: never = method; // a method added to SUPABASE_CALLS must be read here
        throw new Error(`no reader for .${String(unhandled)}()`);
      }
    }
  }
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
export function inNextServerFunction(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (NEXT_SERVER_FUNCTIONS.has(functionName(p) ?? "")) return true;
  return false;
}
