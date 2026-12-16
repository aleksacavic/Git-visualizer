// Row Level Security from Supabase migrations (spec §4, "Supabase"). A small, careful reader, not a SQL parser: it
// splits statements (skipping comments, strings and dollar-quoted bodies), then follows CREATE TABLE, ENABLE/DISABLE
// ROW LEVEL SECURITY, CREATE/DROP/ALTER POLICY, DROP TABLE, RENAME and CREATE FUNCTION. Anything it can't follow
// makes the affected table's RLS `unknown`, never a guess: a DO block that touches RLS or policies, a view, a migration
// that couldn't be read. Nothing is executed (AGENTS.md P0).
import type { Evidence } from "../schema.ts";

export type Enabled = "yes" | "no" | "undeclared" | "unknown";

export type TableState = {
  schema: string;
  name: string;
  enabled: Enabled;
  policies: Set<string>;
  /** The policy count can't be known (a DO block or unreadable migration may have added or dropped some). */
  policiesUnknown: boolean;
  unknowns: string[];
  evidence: Evidence[];
};

export type MigrationResult = {
  tables: Map<string, TableState>; // key: "schema.name"
  /** Functions created in the migrations ("schema.name" → the first file that creates it). */
  functions: Map<string, string>;
  /** Migration files that could not be read to the end. */
  unparsed: string[];
  /** Why the migrations are incomplete (a file unread or unparsed), so a table they never mention may still be in them. */
  incomplete: string[];
};

export type Statement = { sql: string; bodies: string[]; line: number };

/**
 * Splits SQL into statements. In `sql`, comments become a space, string literals become '' and dollar-quoted bodies
 * become $$ (their text goes to `bodies`), so a keyword inside a string or a function body can't be mistaken for a
 * statement. `complete` is false when a comment, string or body is never closed: `statements` then holds the ones
 * before it.
 */
export function splitStatements(text: string): { statements: Statement[]; complete: boolean } {
  const out: Statement[] = [];
  let sql = "";
  let bodies: string[] = [];
  let line = 1;
  let start = -1; // line of the statement's first token
  const n = text.length;
  let i = 0;
  const begin = () => {
    if (start === -1) start = line;
  };
  const countLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (text.charCodeAt(k) === 10) line++;
  };
  while (i < n) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? n : end;
      sql += " ";
      continue;
    }
    if (c === "/" && next === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (text[j] === "/" && text[j + 1] === "*") (depth++, (j += 2));
        else if (text[j] === "*" && text[j + 1] === "/") (depth--, (j += 2));
        else j++;
      }
      if (depth > 0) return { statements: out, complete: false };
      countLines(i, j);
      i = j;
      sql += " ";
      continue;
    }
    if (c === "'") {
      begin();
      const escapes = /[eE]/.test(text[i - 1] ?? "") && !/[A-Za-z0-9_$]/.test(text[i - 2] ?? "");
      let j = i + 1;
      for (;;) {
        if (j >= n) return { statements: out, complete: false };
        if (escapes && text[j] === "\\") j += 2;
        else if (text[j] === "'" && text[j + 1] === "'") j += 2;
        else if (text[j] === "'") break;
        else j++;
      }
      countLines(i, j + 1);
      i = j + 1;
      sql += "''";
      continue;
    }
    if (c === '"') {
      begin();
      let j = i + 1;
      for (;;) {
        if (j >= n) return { statements: out, complete: false };
        if (text[j] === '"' && text[j + 1] === '"') j += 2;
        else if (text[j] === '"') break;
        else j++;
      }
      sql += text.slice(i, j + 1);
      countLines(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "$" && !/[A-Za-z0-9_$]/.test(text[i - 1] ?? "")) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 66));
      if (m) {
        begin();
        const tag = m[0];
        const end = text.indexOf(tag, i + tag.length);
        if (end === -1) return { statements: out, complete: false };
        bodies.push(text.slice(i + tag.length, end));
        countLines(i, end + tag.length);
        i = end + tag.length;
        sql += "$$";
        continue;
      }
    }
    if (c === ";") {
      if (sql.trim()) out.push({ sql: sql.replace(/\s+/g, " ").trim(), bodies, line: start === -1 ? line : start });
      sql = "";
      bodies = [];
      start = -1;
      i++;
      continue;
    }
    if (c === "\n") line++;
    else if (!/\s/.test(c)) begin();
    sql += c;
    i++;
  }
  if (sql.trim()) out.push({ sql: sql.replace(/\s+/g, " ").trim(), bodies, line: start === -1 ? line : start });
  return { statements: out, complete: true };
}

const ID = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const QN = String.raw`${ID}(?:\s*\.\s*${ID})?`;
const re = (s: string) => new RegExp(s, "i");
const CREATE_TABLE = re(String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QN})`);
const CREATE_VIEW = re(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?(?:RECURSIVE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QN})`);
const ALTER_TABLE = re(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${QN})\s*\*?\s+(.*)$`);
const CREATE_POLICY = re(String.raw`^CREATE\s+POLICY\s+(${ID})\s+ON\s+(${QN})`);
const DROP_POLICY = re(String.raw`^DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?(${ID})\s+ON\s+(${QN})`);
const RENAME_POLICY = re(String.raw`^ALTER\s+POLICY\s+(${ID})\s+ON\s+(${QN})\s+RENAME\s+TO\s+(${ID})`);
const DROP_TABLE = re(String.raw`^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(${QN}(?:\s*,\s*${QN})*)`);
const CREATE_FUNCTION = re(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(${QN})\s*\(`);
const RLS_ACTION = /\b(ENABLE|DISABLE)\s+ROW\s+LEVEL\s+SECURITY\b/gi;
const TOUCHES_RLS = /ROW\s+LEVEL\s+SECURITY|\bPOLICY\b|\bPOLICIES\b/i;
const BODY_TABLE = re(String.raw`(?:\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?|\bPOLICY\s+${ID}\s+ON\s+)(${QN})(?!\s*\.|[%\w$"])`); // not a name built at run time (public.%I)

/** An identifier as Postgres reads it: unquoted names fold to lower case, quoted names are kept as written. */
function ident(raw: string): string {
  const s = raw.trim();
  return s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s.toLowerCase();
}

/** A possibly schema-qualified name, as [schema, name]; no schema means `public`. */
export function qualified(raw: string): [string, string] {
  const parts = raw.match(new RegExp(ID, "g")) ?? [];
  if (parts.length >= 2) return [ident(parts[0]!), ident(parts[1]!)];
  return ["public", ident(parts[0] ?? raw)];
}

const keyOf = (schema: string, name: string) => `${schema}.${name}`;

/**
 * Reads the migrations in the order given (path order, which is timestamp order for Supabase's migration names).
 * `text` is null for a migration that could not be read at all.
 */
export function readMigrations(files: { path: string; text: string | null }[]): MigrationResult {
  const tables = new Map<string, TableState>();
  const functions = new Map<string, string>();
  const unparsed: string[] = [];
  const incomplete: string[] = [];
  // A migration that couldn't be read (or read to the end) may have changed any table that exists at that point.
  const lost = (path: string) => {
    const why = `The migration ${path} could not be read, so it may change this table's RLS.`;
    incomplete.push(why);
    for (const t of tables.values()) makeUnknown(t, why);
  };
  const table = (schema: string, name: string): TableState => {
    const key = keyOf(schema, name);
    let t = tables.get(key);
    if (!t) tables.set(key, (t = { schema, name, enabled: "undeclared", policies: new Set(), policiesUnknown: false, unknowns: [], evidence: [] }));
    return t;
  };
  const makeUnknown = (t: TableState, why: string) => {
    t.enabled = "unknown";
    t.policiesUnknown = true;
    if (!t.unknowns.includes(why)) t.unknowns.push(why);
  };

  for (const f of files) {
    if (f.text === null) {
      lost(f.path);
      continue;
    }
    const { statements, complete } = splitStatements(f.text);
    for (const st of statements) {
      const ev = { file: f.path, line: st.line };
      const s = st.sql;
      let m: RegExpExecArray | null;
      if ((m = CREATE_TABLE.exec(s))) {
        if (m[1] && /^TEMP/i.test(m[1])) continue; // a temporary table is not part of the schema (UNLOGGED ones are)
        const t = table(...qualified(m[2]!));
        t.evidence.push(ev);
      } else if ((m = CREATE_VIEW.exec(s))) {
        const t = table(...qualified(m[1]!));
        t.evidence.push(ev);
        makeUnknown(t, "This is a view: whether RLS applies depends on its underlying tables and its security_invoker setting.");
      } else if ((m = ALTER_TABLE.exec(s))) {
        const [schema, name] = qualified(m[1]!);
        const rest = m[2]!;
        const rename = re(String.raw`^RENAME\s+TO\s+(${ID})\s*$`).exec(rest);
        const move = re(String.raw`^SET\s+SCHEMA\s+(${ID})\s*$`).exec(rest);
        if (rename || move) {
          const old = tables.get(keyOf(schema, name));
          if (!old) continue;
          tables.delete(keyOf(schema, name));
          const to = rename ? { schema, name: ident(rename[1]!) } : { schema: ident(move![1]!), name };
          tables.set(keyOf(to.schema, to.name), { ...old, ...to, evidence: [...old.evidence, ev] });
          continue;
        }
        let last: string | null = null;
        for (const a of rest.matchAll(RLS_ACTION)) last = a[1]!.toUpperCase();
        if (!last) continue;
        const t = table(schema, name);
        t.enabled = last === "ENABLE" ? "yes" : "no";
        t.evidence.push(ev);
      } else if ((m = CREATE_POLICY.exec(s))) {
        const t = table(...qualified(m[2]!));
        t.policies.add(ident(m[1]!));
        t.evidence.push(ev);
      } else if ((m = DROP_POLICY.exec(s))) {
        const t = tables.get(keyOf(...qualified(m[2]!)));
        if (!t) continue;
        t.policies.delete(ident(m[1]!));
        t.evidence.push(ev);
      } else if ((m = RENAME_POLICY.exec(s))) {
        const t = tables.get(keyOf(...qualified(m[2]!)));
        if (!t || !t.policies.delete(ident(m[1]!))) continue;
        t.policies.add(ident(m[3]!));
      } else if ((m = DROP_TABLE.exec(s))) {
        for (const part of m[1]!.match(new RegExp(QN, "g")) ?? []) tables.delete(keyOf(...qualified(part)));
      } else if ((m = CREATE_FUNCTION.exec(s))) {
        const key = keyOf(...qualified(m[1]!));
        if (!functions.has(key)) functions.set(key, f.path);
      } else if (/^DO\b/i.test(s)) {
        const body = st.bodies.join("\n");
        if (!TOUCHES_RLS.test(body)) continue;
        // The tables it names in ALTER TABLE / POLICY … ON. When it builds SQL at run time (EXECUTE), also every
        // existing table whose name appears anywhere in it; if it names none, every table that exists by then.
        const affected = new Set<TableState>([...body.matchAll(new RegExp(BODY_TABLE.source, "gi"))].map((x) => table(...qualified(x[1]!))));
        if (/\bEXECUTE\b/i.test(body)) {
          const words = new Set((body.toLowerCase().match(/[a-z_][a-z0-9_$]*/g) ?? []));
          const mentioned = [...tables.values()].filter((t) => words.has(t.name.toLowerCase()));
          for (const t of mentioned.length ? mentioned : tables.values()) affected.add(t);
        } else if (affected.size === 0) for (const t of tables.values()) affected.add(t);
        for (const t of affected) {
          t.evidence.push(ev);
          makeUnknown(t, `A DO block in ${f.path} changes RLS or policies in a way gitviz can't follow.`);
        }
      }
    }
    if (!complete) {
      unparsed.push(f.path);
      lost(f.path);
    }
  }
  return { tables, functions, unparsed, incomplete };
}
