// Puts the Supabase picture together (spec §3.3, §4): code facts from supabase.ts, RLS from the migrations (sql.ts),
// edge functions, and the two Supabase findings, SB-KEY-BROWSER and SB-RLS-BROWSER.
import type { Evidence, Fact, FileEntry, Finding, Relationship } from "../schema.ts";
import { readMigrations, type MigrationResult } from "./sql.ts";
import { edgeFunctions, type SupabaseCode } from "./supabase.ts";

export const MIGRATION_PATH = /(^|\/)supabase\/(migrations|schemas)\/.+\.sql$/;
const DASHBOARD = "RLS may be set in the Supabase dashboard.";

export type SupabaseResult = {
  facts: Fact[];
  relationships: Relationship[];
  findings: Finding[];
  /** Migration files that could not be read to the end. */
  unparsed: string[];
};

export function supabaseResult(input: {
  inventory: FileEntry[];
  code: SupabaseCode;
  /** Every migration file, in or out of the scope, with its text (null when it could not be read). */
  migrations: { path: string; text: string | null }[];
  /** Imports relationships, to show which browser files pull in a leaked client. */
  imports: Relationship[];
}): SupabaseResult {
  const { code } = input;
  const db = readMigrations([...input.migrations].sort((a, b) => (a.path < b.path ? -1 : 1)));
  const facts: Fact[] = [...code.clients, ...code.accesses];
  const relationships: Relationship[] = [...code.relationships];

  const { tables, unknowns } = tableFacts(db, code);
  facts.push(...tables.values());
  for (const [name, sites] of code.buckets) facts.push({ id: `supabase.bucket:${name}`, kind: "supabase.bucket", data: { name }, evidence: sortEv(sites) });
  for (const [name, sites] of code.rpcs) {
    const key = name.includes(".") ? name : `public.${name}`;
    facts.push({ id: `supabase.rpc:${name}`, kind: "supabase.rpc", data: { name, declaredIn: db.functions.get(key) ?? null }, evidence: sortEv(sites) });
  }

  const functions = edgeFunctions(input.inventory);
  facts.push(...functions);
  for (const inv of code.invokes) {
    const ev = { file: inv.file, line: inv.line };
    if (inv.name === null) {
      addEvidence(relationships, { id: `invokes-function:${inv.file}:<dynamic>`, kind: "invokes-function", from: { type: "file", path: inv.file }, to: null, certainty: "unresolved", evidence: [ev] });
      continue;
    }
    const candidates = functions.filter((f) => f.data.name === inv.name);
    // In a repository with several Supabase projects, the one whose folder holds the caller; else the first.
    const target = candidates.find((f) => inv.file.startsWith(f.data.path.replace(/supabase\/functions\/[^/]+$/, ""))) ?? candidates[0];
    addEvidence(relationships, {
      id: `invokes-function:${inv.file}:${inv.name}`,
      kind: "invokes-function",
      from: { type: "file", path: inv.file },
      to: target ? { type: "fact", id: target.id } : null,
      certainty: target ? "resolved" : "unresolved",
      evidence: [ev],
    });
  }
  for (const r of relationships) r.evidence = sortEv(r.evidence);

  return {
    facts,
    relationships,
    findings: [...keyFindings(input.inventory, code, input.imports), ...rlsFindings(tables, unknowns, code, relationships)],
    unparsed: db.unparsed,
  };
}

type TableFact = Fact & { kind: "supabase.table" };

/** One fact per table the migrations or the code mention, and why its RLS is unknown, where it is. */
function tableFacts(db: MigrationResult, code: SupabaseCode): { tables: Map<string, TableFact>; unknowns: Map<string, string[]> } {
  const out = new Map<string, TableFact>();
  const unknownsOf = new Map<string, string[]>();
  for (const [key, t] of db.tables) {
    out.set(key, {
      id: `supabase.table:${key}`,
      kind: "supabase.table",
      data: { schema: t.schema, name: t.name, rls: { enabled: t.enabled, policyCount: t.policiesUnknown ? null : t.policies.size, source: "migrations" } },
      evidence: sortEv(t.evidence),
    });
    unknownsOf.set(key, t.unknowns);
  }
  // A table the code uses but no migration mentions: its RLS is not in the migrations (or, when a migration could not
  // be read, unknown).
  for (const key of code.tablesUsed.keys()) {
    if (out.has(key)) continue;
    const dot = key.indexOf(".");
    out.set(key, {
      id: `supabase.table:${key}`,
      kind: "supabase.table",
      data: { schema: key.slice(0, dot), name: key.slice(dot + 1), rls: { enabled: db.incomplete.length ? "unknown" : "undeclared", policyCount: null, source: "migrations" } },
      evidence: [],
    });
    unknownsOf.set(key, db.incomplete);
  }
  return { tables: out, unknowns: unknownsOf };
}

function keyFindings(inventory: FileEntry[], code: SupabaseCode, imports: Relationship[]): Finding[] {
  const contextOf = new Map(inventory.map((f) => [f.path, f.context]));
  const out: Finding[] = [];
  for (const c of code.clients) {
    const { file, keyKind } = c.data;
    if (keyKind !== "secret" && keyKind !== "service_role") continue;
    const ctx = contextOf.get(file);
    if (ctx !== "browser" && ctx !== "shared") continue;
    // The browser-side files that import it, as the path the key takes into the bundle.
    const via = imports.filter((r) => r.to?.type === "file" && r.to.path === file && r.from.type === "file" && ["browser", "shared"].includes(contextOf.get(r.from.path) ?? ""));
    out.push({
      id: `SB-KEY-BROWSER:${c.id.slice("supabase.client:".length)}`,
      ruleId: "SB-KEY-BROWSER",
      status: ctx === "browser" ? "fail" : "warn",
      confidence: ctx === "browser" ? "high" : "medium",
      title: `A ${keyKind === "service_role" ? "service_role" : "secret"} key is used in ${ctx === "browser" ? "browser" : "shared"} code (${file})`,
      refs: [{ type: "fact", id: c.id }, { type: "file", path: file }],
      relationshipIds: via.map((r) => r.id),
      evidence: [...c.evidence, ...via.flatMap((r) => r.evidence)],
      unknowns: ctx === "shared" ? ["This file is reached from browser code and from server code; whether the browser bundle keeps the key depends on how it is built."] : [],
    });
  }
  return out;
}

function rlsFindings(tables: Map<string, TableFact>, unknownsOf: Map<string, string[]>, code: SupabaseCode, rels: Relationship[]): Finding[] {
  const out: Finding[] = [];
  const byTable = new Map<string, typeof code.accesses>();
  for (const a of code.accesses) {
    if (a.kind !== "supabase.table-access" || (a.data.context !== "browser" && a.data.context !== "shared")) continue;
    byTable.set(a.data.table, [...(byTable.get(a.data.table) ?? []), a]);
  }
  for (const [key, accesses] of [...byTable].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const t = tables.get(key);
    if (!t) continue;
    const enabled = t.data.rls.enabled;
    if (enabled === "yes") continue;
    const browser = accesses.some((a) => a.data.context === "browser");
    const files = new Set(accesses.map((a) => a.evidence[0]!.file));
    const relIds = rels.filter((r) => r.kind === "accesses-table" && r.to?.type === "fact" && r.to.id === t.id && r.from.type === "file" && files.has(r.from.path)).map((r) => r.id);
    const where = browser ? "browser" : "shared";
    const base = {
      id: `SB-RLS-BROWSER:${key}`,
      ruleId: "SB-RLS-BROWSER",
      refs: [{ type: "fact" as const, id: t.id }, ...accesses.map((a) => ({ type: "fact" as const, id: a.id }))],
      relationshipIds: relIds,
      evidence: [...accesses.flatMap((a) => a.evidence), ...t.evidence],
    };
    if (enabled === "no") {
      out.push({ ...base, status: browser ? "fail" : "warn", confidence: browser ? "high" : "medium", title: `${key} is used from ${where} code and its RLS is off`, unknowns: [] });
    } else if (enabled === "undeclared") {
      out.push({ ...base, status: "warn", confidence: "medium", title: `${key} is used from ${where} code and the migrations don't enable RLS on it`, unknowns: [DASHBOARD] });
    } else {
      out.push({ ...base, status: "unknown", confidence: "low", title: `${key} is used from ${where} code and gitviz can't tell whether its RLS is on`, unknowns: unknownsOf.get(key) ?? [] });
    }
  }
  return out;
}

function addEvidence(rels: Relationship[], r: Relationship): void {
  const old = rels.find((x) => x.id === r.id);
  if (!old) return void rels.push(r);
  for (const e of r.evidence) if (!old.evidence.some((x) => x.line === e.line)) old.evidence.push(e);
}

function sortEv(ev: Evidence[]): Evidence[] {
  return [...ev].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
}
