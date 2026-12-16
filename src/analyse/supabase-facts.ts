// Puts the Supabase picture together (spec §3.3, §4): code facts from supabase.ts, RLS from the migrations (sql.ts),
// edge functions, and the two Supabase findings, SB-KEY-BROWSER and SB-RLS-BROWSER. Each `supabase/` folder is its own
// project, with its own database.
import type { Evidence, Fact, FileEntry, Finding, Ref, Relationship } from "../schema.ts";
import { chainOf, type Via } from "./context.ts";
import { readMigrations, type MigrationResult } from "./sql.ts";
import { edgeFunctions, edgeFunctionsAt, type SupabaseCode } from "./supabase.ts";

/** A migration: a top-level .sql file of `supabase/migrations/`, or any .sql file under `supabase/schemas/`. */
export const MIGRATION_PATH = /^(?:(.*)\/)?supabase\/(?:migrations\/[^/]+|schemas\/.+)\.sql$/;
const DASHBOARD = "RLS may be set in the Supabase dashboard.";
const AMBIGUOUS = "This repository has several Supabase projects, and UnderGit can't tell which one this code uses.";

export type SupabaseResult = {
  facts: Fact[];
  relationships: Relationship[];
  findings: Finding[];
  /** Migration files that could not be read to the end. */
  unparsed: string[];
};

type TableFact = Fact & { kind: "supabase.table" };

export function supabaseResult(input: {
  inventory: FileEntry[];
  code: SupabaseCode;
  /** Every migration file, in or out of the scope, with its text (null when it could not be read). */
  migrations: { path: string; text: string | null }[];
  /** Imports relationships, to show which browser files pull in a leaked client. */
  imports: Relationship[];
  /** How each file got its context, to name the files a finding rests on. */
  via: Via;
  /** Repository files outside the scope: edge functions there exist, though they are not reported. */
  outsidePaths: Iterable<string>;
}): SupabaseResult {
  const { code } = input;
  const contextOf = new Map(input.inventory.map((f) => [f.path, f.context]));

  // One database per supabase/ folder, keyed by the folder's parent ("" for the root).
  const byProject = new Map<string, { path: string; text: string | null }[]>();
  for (const m of [...input.migrations].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const prefix = MIGRATION_PATH.exec(m.path)?.[1] ?? "";
    byProject.set(prefix, [...(byProject.get(prefix) ?? []), m]);
  }
  const dbs = new Map<string, MigrationResult>([...byProject].map(([p, files]) => [p, readMigrations(files)]));
  /** The project a file belongs to: the deepest supabase/ folder's parent above it; null when that can't be told. */
  const projectOf = (file: string): string | null => {
    const holding = [...dbs.keys()].filter((p) => p === "" || file.startsWith(p + "/")).sort((a, b) => b.length - a.length);
    if (holding.length) return holding[0]!;
    if (dbs.size <= 1) return [...dbs.keys()][0] ?? "";
    return null;
  };
  const tableId = (prefix: string, key: string) => (prefix ? `supabase.table:${prefix}/supabase:${key}` : `supabase.table:${key}`);

  // Tables: those the migrations mention, then those only the code uses.
  const tables = new Map<string, TableFact>();
  const unknowns = new Map<string, string[]>();
  for (const [prefix, db] of dbs) {
    for (const [key, t] of db.tables) {
      const id = tableId(prefix, key);
      tables.set(id, {
        id,
        kind: "supabase.table",
        data: { schema: t.schema, name: t.name, rls: { enabled: t.enabled, policyCount: t.policiesUnknown ? null : t.policies.size, source: "migrations" } },
        evidence: sortEv(t.evidence),
      });
      unknowns.set(id, t.unknowns);
    }
  }
  const tableOfAccess = new Map<string, string>(); // `${file}\0${schema.table}` → table fact id
  for (const a of code.accesses) {
    if (a.kind !== "supabase.table-access") continue;
    const file = a.evidence[0]!.file;
    const project = projectOf(file);
    const id = tableId(project ?? "", a.data.table);
    tableOfAccess.set(`${file}\0${a.data.table}`, id);
    if (tables.has(id)) continue;
    const db = project === null ? null : dbs.get(project);
    const why = project === null ? [AMBIGUOUS] : (db?.incomplete ?? []);
    const dot = a.data.table.indexOf(".");
    tables.set(id, {
      id,
      kind: "supabase.table",
      data: { schema: a.data.table.slice(0, dot), name: a.data.table.slice(dot + 1), rls: { enabled: why.length ? "unknown" : "undeclared", policyCount: null, source: "migrations" } },
      evidence: [],
    });
    unknowns.set(id, why);
  }

  const facts: Fact[] = [...code.clients, ...code.accesses, ...tables.values()];
  const rels = new Map<string, Relationship>();
  for (const r of code.relationships) {
    if (r.kind === "accesses-table" && r.to?.type === "fact" && r.from.type === "file") {
      const id = tableOfAccess.get(`${r.from.path}\0${r.to.id.slice("supabase.table:".length)}`);
      if (id) r.to = { type: "fact", id };
    }
    rels.set(r.id, r);
  }
  for (const [name, sites] of code.buckets) facts.push({ id: `supabase.bucket:${name}`, kind: "supabase.bucket", data: { name }, evidence: sortEv(sites) });
  for (const [name, sites] of code.rpcs) {
    const key = name.includes(".") ? name : `public.${name}`;
    const home = projectOf(sites[0]!.file);
    const declaredIn = (home !== null ? dbs.get(home)?.functions.get(key) : undefined) ?? [...dbs.values()].map((d) => d.functions.get(key)).find((x) => x) ?? null;
    facts.push({ id: `supabase.rpc:${name}`, kind: "supabase.rpc", data: { name, declaredIn }, evidence: sortEv(sites) });
  }

  // Edge functions in the scope are facts; those outside it only tell that a call is not to a missing function.
  const functions = edgeFunctions(input.inventory);
  const outside = edgeFunctionsAt(input.outsidePaths);
  facts.push(...functions);
  for (const inv of code.invokes) {
    const ev = { file: inv.file, line: inv.line };
    const from = { type: "file" as const, path: inv.file };
    if (inv.name === null) {
      addRel(rels, { id: `invokes-function:${inv.file}:<dynamic>`, kind: "invokes-function", from, to: null, certainty: "unresolved", evidence: [ev] });
      continue;
    }
    const pick = (fs: typeof functions) => {
      const named = fs.filter((f) => f.data.name === inv.name);
      return named.find((f) => inv.file.startsWith(f.data.path.replace(/supabase\/functions\/[^/]+$/, ""))) ?? named[0];
    };
    const target = pick(functions);
    if (!target && pick(outside)) continue; // a function outside the scope: left out, as imports are
    addRel(rels, { id: `invokes-function:${inv.file}:${inv.name}`, kind: "invokes-function", from, to: target ? { type: "fact", id: target.id } : null, certainty: target ? "resolved" : "unresolved", evidence: [ev] });
  }
  const relationships = [...rels.values()];
  for (const r of relationships) r.evidence = sortEv(r.evidence);

  // The files a browser-side finding rests on: each file and the files its browser context came through.
  const browserChain = (path: string): Ref[] => chainOf(input.via, path, "browser").map((p) => ({ type: "file" as const, path: p }));

  return {
    facts,
    relationships,
    findings: [...keyFindings(code, contextOf, input.imports, browserChain), ...rlsFindings(tables, unknowns, code, relationships, tableOfAccess, browserChain)],
    unparsed: [...dbs.values()].flatMap((d) => d.unparsed),
  };
}

const isBrowserSide = (c: string | null | undefined) => c === "browser" || c === "shared";

function keyFindings(code: SupabaseCode, contextOf: Map<string, string | null>, imports: Relationship[], chain: (p: string) => Ref[]): Finding[] {
  const out: Finding[] = [];
  for (const c of code.clients) {
    const { file, keyKind } = c.data;
    if (keyKind !== "secret" && keyKind !== "service_role") continue;
    // Inside getServerSideProps and the like, or in a file marked 'use server' / server-only: never browser code.
    if (code.serverOnlyClients.has(c.id) || code.guardedFiles.has(file)) continue;
    const ctx = contextOf.get(file);
    // Created in browser-side code, or imported into it (a *.server.* name doesn't keep a file out of the bundle).
    const via = imports.filter((r) => r.to?.type === "file" && r.to.path === file && r.from.type === "file" && isBrowserSide(contextOf.get(r.from.path)));
    if (!isBrowserSide(ctx) && via.length === 0) continue;
    const browser = ctx === "browser" || via.some((r) => r.from.type === "file" && contextOf.get(r.from.path) === "browser");
    // D-8: a key read from a variable without a public prefix is undefined in the browser bundle: wrong, not leaked.
    const { exposure, env } = code.keyExposure.get(c.id) ?? { exposure: "unknown", env: null };
    const shipped = exposure !== "server-only";
    const kindName = keyKind === "service_role" ? "service_role" : "secret";
    const refs = uniqueRefs([{ type: "fact", id: c.id }, ...(isBrowserSide(ctx) ? chain(file) : [{ type: "file" as const, path: file }]), ...via.flatMap((r) => (r.from.type === "file" ? chain(r.from.path) : []))]);
    out.push({
      id: `SB-KEY-BROWSER:${c.id.slice("supabase.client:".length)}`,
      ruleId: "SB-KEY-BROWSER",
      status: browser && shipped ? "fail" : "warn",
      confidence: browser && shipped ? "high" : "medium",
      title: shipped ? `A ${kindName} key is used in ${browser ? "browser" : "shared"} code (${short(file)})` : `A server key is referenced in ${browser ? "browser" : "shared"} code (${short(file)})`,
      refs,
      relationshipIds: via.map((r) => r.id),
      evidence: [...c.evidence, ...via.flatMap((r) => r.evidence)],
      unknowns: [
        ...(shipped ? [] : [`${short(env ?? "The variable")} has no public prefix (NEXT_PUBLIC_, VITE_…), so it is undefined in the browser bundle: the code is wrong, but the ${kindName} key itself is not shipped.`]),
        ...(browser ? [] : ["This file is reached from browser code and from server code; whether the browser bundle keeps the key depends on how it is built."]),
      ],
    });
  }
  return out;
}

function rlsFindings(
  tables: Map<string, TableFact>, unknownsOf: Map<string, string[]>, code: SupabaseCode, rels: Relationship[],
  tableOfAccess: Map<string, string>, chain: (p: string) => Ref[],
): Finding[] {
  const out: Finding[] = [];
  const byTable = new Map<string, typeof code.accesses>();
  for (const a of code.accesses) {
    if (a.kind !== "supabase.table-access" || !isBrowserSide(a.data.context)) continue;
    const id = tableOfAccess.get(`${a.evidence[0]!.file}\0${a.data.table}`);
    if (id) byTable.set(id, [...(byTable.get(id) ?? []), a]);
  }
  for (const [id, accesses] of [...byTable].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const t = tables.get(id)!;
    const enabled = t.data.rls.enabled;
    if (enabled === "yes") continue;
    const browser = accesses.some((a) => a.data.context === "browser");
    const files = [...new Set(accesses.map((a) => a.evidence[0]!.file))];
    const name = short(`${t.data.schema}.${t.data.name}`);
    const where = browser ? "browser" : "shared";
    const base = {
      id: `SB-RLS-BROWSER:${id.slice("supabase.table:".length)}`,
      ruleId: "SB-RLS-BROWSER",
      refs: uniqueRefs([{ type: "fact" as const, id }, ...accesses.map((a) => ({ type: "fact" as const, id: a.id })), ...files.flatMap(chain)]),
      relationshipIds: rels.filter((r) => r.kind === "accesses-table" && r.to?.type === "fact" && r.to.id === id && r.from.type === "file" && files.includes(r.from.path)).map((r) => r.id),
      evidence: [...accesses.flatMap((a) => a.evidence), ...t.evidence],
    };
    if (enabled === "no") {
      out.push({ ...base, status: browser ? "fail" : "warn", confidence: browser ? "high" : "medium", title: `${name} is used from ${where} code and its RLS is off`, unknowns: [] });
    } else if (enabled === "undeclared") {
      out.push({ ...base, status: "warn", confidence: "medium", title: `${name} is used from ${where} code and the migrations don't enable RLS on it`, unknowns: [DASHBOARD] });
    } else {
      out.push({ ...base, status: "unknown", confidence: "low", title: `${name} is used from ${where} code and UnderGit can't tell whether its RLS is on`, unknowns: unknownsOf.get(id) ?? [] });
    }
  }
  return out;
}

/** Names and paths in titles are cut to 200 characters: a title is a label, the evidence has the rest. */
function short(s: string): string {
  return s.length > 200 ? s.slice(0, 199) + "…" : s;
}

function uniqueRefs(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const k = r.type === "fact" ? `f:${r.id}` : `p:${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function addRel(rels: Map<string, Relationship>, r: Relationship): void {
  const old = rels.get(r.id);
  if (!old) return void rels.set(r.id, r);
  for (const e of r.evidence) if (!old.evidence.some((x) => x.line === e.line)) old.evidence.push(e);
}

function sortEv(ev: Evidence[]): Evidence[] {
  return [...ev].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
}
