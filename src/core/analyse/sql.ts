// Row Level Security from Supabase migrations (spec §4, "Supabase"). A small, careful reader, not a SQL parser: it
// splits statements (setting aside comments, strings and dollar-quoted bodies), then follows CREATE TABLE,
// ENABLE/DISABLE ROW LEVEL SECURITY, CREATE/DROP/ALTER POLICY, DROP TABLE, DROP SCHEMA, RENAME, SET SCHEMA and
// CREATE FUNCTION. Anything it can't follow makes the affected tables' RLS `unknown`, never a guess: a DO block, a
// function, procedure or event trigger that touches RLS or policies, a view, a changed search_path, a migration that
// couldn't be read. Nothing is executed (AGENTS.md P0).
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

/** `sql`: the statement with comments, strings ('') and dollar bodies ($$) set aside; `bodies` and `strings` hold those. */
export type Statement = { sql: string; bodies: string[]; strings: string[]; line: number };

/**
 * Splits SQL into statements. In `sql`, comments become a space, string literals become '' (their text goes to
 * `strings`) and dollar-quoted bodies become $$ (their text goes to `bodies`), so a keyword inside a string or a
 * function body can't be mistaken for a statement. Whitespace outside quoted names is collapsed to one space.
 * `complete` is false when a comment, string, quoted name or body is never closed: `statements` then holds the ones
 * before it.
 */
export function splitStatements(text: string): { statements: Statement[]; complete: boolean } {
  const out: Statement[] = [];
  let sql = "";
  let bodies: string[] = [];
  let strings: string[] = [];
  let line = 1;
  let start = -1; // line of the statement's first token
  const n = text.length;
  let i = 0;
  const begin = () => {
    if (start === -1) start = line;
  };
  const space = () => {
    if (sql !== "" && !sql.endsWith(" ")) sql += " ";
  };
  const countLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (text.charCodeAt(k) === 10) line++;
  };
  const flush = () => {
    if (sql.trim()) out.push({ sql: sql.trim(), bodies, strings, line: start === -1 ? line : start });
    sql = "";
    bodies = [];
    strings = [];
    start = -1;
  };
  const fail = () => ({ statements: out, complete: false });
  while (i < n) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? n : end;
      space();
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
      if (depth > 0) return fail();
      countLines(i, j);
      i = j;
      space();
      continue;
    }
    if (c === "'") {
      begin();
      const escapes = /[eE]/.test(text[i - 1] ?? "") && !/[\p{L}\p{N}_$]/u.test(text[i - 2] ?? "");
      let j = i + 1;
      let value = "";
      for (;;) {
        if (j >= n) return fail();
        if (escapes && text[j] === "\\") (value += text.slice(j, j + 2), (j += 2));
        else if (text[j] === "'" && text[j + 1] === "'") (value += "'", (j += 2));
        else if (text[j] === "'") break;
        else value += text[j++];
      }
      countLines(i, j + 1);
      i = j + 1;
      sql += "''";
      strings.push(value);
      continue;
    }
    if (c === '"') {
      begin();
      let j = i + 1;
      for (;;) {
        if (j >= n) return fail();
        if (text[j] === '"' && text[j + 1] === '"') j += 2;
        else if (text[j] === '"') break;
        else j++;
      }
      sql += text.slice(i, j + 1);
      countLines(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "$" && !/[\p{L}\p{N}_$]/u.test(text[i - 1] ?? "")) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 66));
      if (m) {
        begin();
        const tag = m[0];
        const end = text.indexOf(tag, i + tag.length);
        if (end === -1) return fail();
        bodies.push(text.slice(i + tag.length, end));
        countLines(i, end + tag.length);
        i = end + tag.length;
        sql += "$$";
        continue;
      }
    }
    if (c === ";") {
      flush();
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      if (c === "\n") line++;
      space();
    } else {
      begin();
      sql += c;
    }
    i++;
  }
  flush();
  return { statements: out, complete: true };
}

const ID = String.raw`(?:(?:U&)?"(?:[^"]|"")+"|[\p{L}_][\p{L}\p{N}_$]*)`;
const QN = String.raw`${ID}(?:\s*\.\s*${ID})?`;
const re = (s: string) => new RegExp(s, "iu");
const CREATE_TABLE = re(String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QN})`);
const CREATE_VIEW = re(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY)\s+)?(?:RECURSIVE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QN})`);
const ALTER_TABLE = re(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${QN})\s*\*?\s+(.*)$`);
const CREATE_POLICY = re(String.raw`^CREATE\s+POLICY\s+(${ID})\s+ON\s+(${QN})`);
const DROP_POLICY = re(String.raw`^DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?(${ID})\s+ON\s+(${QN})`);
const RENAME_POLICY = re(String.raw`^ALTER\s+POLICY\s+(${ID})\s+ON\s+(${QN})\s+RENAME\s+TO\s+(${ID})`);
const DROP_TABLE = re(String.raw`^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(${QN}(?:\s*,\s*${QN})*)`);
const DROP_SCHEMA = re(String.raw`^DROP\s+SCHEMA\s+(?:IF\s+EXISTS\s+)?(${ID}(?:\s*,\s*${ID})*)`);
const CREATE_ROUTINE = re(String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+(${QN})\s*\(`);
const CREATE_EVENT_TRIGGER = re(String.raw`^CREATE\s+EVENT\s+TRIGGER\b.*\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+(${QN})`);
const SET_PATH = re(String.raw`^SET\s+(?:SESSION\s+|LOCAL\s+)?search_path\s*(?:TO|=)\s*(.*)$`);
const RLS_ACTION = /\b(ENABLE|DISABLE)\s+ROW\s+LEVEL\s+SECURITY\b/giu;
// What changes RLS or policies when it runs: RLS switched, or a policy created, altered or dropped. The bare word
// "policy" (in a message, a column name) is not enough (phase 5: a pg_dump baseline whose functions only mention one).
const TOUCHES_RLS = /ROW\s+LEVEL\s+SECURITY|\b(?:CREATE|ALTER|DROP)\s+POLICY\b/iu;
// Statements that name a routine without running it, or whose expressions run only later, at query time: changing,
// describing, granting or dropping the routine, and a policy or plain view that refers to it. A materialized view
// runs its query when it is created, unless it is created WITH NO DATA.
const NOT_A_CALL = /^(?:(?:ALTER|DROP)\s+(?:FUNCTION|PROCEDURE|ROUTINE)\b|COMMENT\s+ON\s+(?:FUNCTION|PROCEDURE|ROUTINE)\b|(?:GRANT|REVOKE)\b.*?\bON\s+(?:ALL\s+)?(?:FUNCTIONS?|PROCEDURES?|ROUTINES?)\b|(?:CREATE|ALTER)\s+POLICY\b|CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|RECURSIVE)\s+)*VIEW\b|CREATE\s+MATERIALIZED\s+VIEW\b.*\bWITH\s+NO\s+DATA\s*$)/iu;

/**
 * The code of a routine body, comments removed, read with the same scanner as a migration (E'' escapes and nested
 * dollar quotes included): its statements, the strings in them (EXECUTE 'ALTER TABLE …'), and nested bodies. A body
 * the scanner can't finish is kept whole, comments and all: that can only add a reason, never hide one.
 */
export function withoutComments(sql: string, depth = 0): string {
  const { statements, complete } = splitStatements(sql);
  if (!complete || depth > 8) return sql;
  return statements.map((st) => [st.sql, ...st.strings, ...st.bodies.map((b) => withoutComments(b, depth + 1))].join("\n")).join("\n");
}
// A table named in a body, not one whose name is built at run time (public.%I).
const BODY_TABLE = String.raw`(?:\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?|\bPOLICY\s+${ID}\s+ON\s+)(${QN})(?![\s]*\.|[%\p{L}\p{N}_$"])`;
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

/** An identifier as Postgres reads it: unquoted names fold ASCII letters to lower case, quoted names are kept. */
function ident(raw: string): string {
  const s = raw.trim();
  if (/^U&"/i.test(s)) {
    return s.slice(3, -1).replace(/""/g, '"').replace(/\\(\\|\+[0-9A-Fa-f]{6}|[0-9A-Fa-f]{4})/g, (_m, e: string) =>
      e === "\\" ? "\\" : String.fromCodePoint(parseInt(e.replace("+", ""), 16)));
  }
  return s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s.replace(/[A-Z]+/g, (x) => x.toLowerCase());
}

/** A possibly schema-qualified name, as [schema, name, qualified]; no schema means `public`. */
export function qualified(raw: string): [string, string, boolean] {
  const parts = raw.match(new RegExp(ID, "gu")) ?? [];
  if (parts.length >= 2) return [ident(parts[0]!), ident(parts[1]!), true];
  return ["public", ident(parts[0] ?? raw), false];
}

const keyOf = (schema: string, name: string) => `${schema}.${name}`;

/**
 * Reads the migrations of one Supabase project in the order given (path order, which is timestamp order for
 * Supabase's migration names). `text` is null for a migration that could not be read at all.
 */
export function readMigrations(files: { path: string; text: string | null }[]): MigrationResult {
  const tables = new Map<string, TableState>();
  const functions = new Map<string, string>();
  const unparsed: string[] = [];
  const incomplete: string[] = [];
  /** Functions and procedures whose body touches RLS or policies (unqualified, lower-case names). */
  const rlsRoutines = new Set<string>();
  /** Set once an event trigger that changes RLS exists: every table created after it is unknown. */
  let eventTrigger: string | null = null;
  /** Set once search_path no longer starts with public: an unqualified name may then mean another schema. */
  let pathChanged: string | null = null;

  const makeUnknown = (t: TableState, why: string) => {
    t.enabled = "unknown";
    t.policiesUnknown = true;
    if (!t.unknowns.includes(why)) t.unknowns.push(why);
  };
  const table = (schema: string, name: string): TableState => {
    const key = keyOf(schema, name);
    let t = tables.get(key);
    if (!t) tables.set(key, (t = { schema, name, enabled: "undeclared", policies: new Set(), policiesUnknown: false, unknowns: [], evidence: [] }));
    return t;
  };
  /** The table a name refers to; unknown when search_path was changed and the name is unqualified. */
  const named = (raw: string, create = false): TableState => {
    const [schema, name, isQualified] = qualified(raw);
    const t = create ? table(schema, name) : (tables.get(keyOf(schema, name)) ?? table(schema, name));
    if (!isQualified && pathChanged) makeUnknown(t, pathChanged);
    return t;
  };
  const everyTable = (why: string, ev: Evidence) => {
    for (const t of tables.values()) {
      t.evidence.push(ev);
      makeUnknown(t, why);
    }
  };
  // A migration that couldn't be read (or read to the end) may have changed any table that exists at that point.
  const lost = (path: string, why = `The migration ${path} could not be read, so it may change this table's RLS.`) => {
    incomplete.push(why);
    for (const t of tables.values()) makeUnknown(t, why);
  };
  const callsRoutine = (text: string): string | null => {
    for (const r of rlsRoutines) if (new RegExp(String.raw`(?<![\p{L}\p{N}_$])${r.replace(/[$]/g, "\\$")}\s*\(`, "iu").test(text)) return r;
    return null;
  };

  for (const f of files) {
    if (f.text === null) {
      lost(f.path);
      continue;
    }
    if (f.text.startsWith(LFS_POINTER)) {
      lost(f.path, `The migration ${f.path} is a Git LFS pointer, not its SQL, so it may change this table's RLS.`);
      continue;
    }
    const { statements, complete } = splitStatements(f.text);
    for (const st of statements) {
      const ev = { file: f.path, line: st.line };
      const s = st.sql;
      const inner = [...st.bodies.map((b) => withoutComments(b)), ...st.strings].join("\n");
      let m: RegExpExecArray | null;
      if ((m = CREATE_ROUTINE.exec(s))) {
        const [schema, name] = qualified(m[1]!);
        if (!functions.has(keyOf(schema, name))) functions.set(keyOf(schema, name), f.path);
        if (TOUCHES_RLS.test(inner) || callsRoutine(inner)) rlsRoutines.add(name.toLowerCase());
        continue;
      }
      if ((m = CREATE_EVENT_TRIGGER.exec(s))) {
        const [, name] = qualified(m[1]!);
        if (rlsRoutines.has(name.toLowerCase())) eventTrigger = `An event trigger in ${f.path} changes RLS on tables as they are created.`;
        continue;
      }
      const called = NOT_A_CALL.test(s) ? null : callsRoutine(`${s}\n${inner}`);
      if (called) {
        everyTable(`${f.path} calls ${called}(), which changes RLS or policies in a way UnderGit can't follow.`, ev);
        continue;
      }
      if ((m = SET_PATH.exec(s)) || (/\bset_config\s*\(/i.test(s) && st.strings.includes("search_path"))) {
        // Unqualified names are created in the first schema of the path ("$user" aside); only `public` is followed.
        const value = m ? m[1]! : (st.strings[st.strings.indexOf("search_path") + 1] ?? "");
        const items = value.split(",").map((x) => x.trim().replace(/^"|"$/g, "").replace(/^''$/, "").toLowerCase());
        const first = items.find((x) => x !== "$user") ?? "";
        const reset = !!m && /^default$/i.test(value.trim());
        pathChanged = reset || first === "public" ? null : `${f.path} changes search_path, so an unqualified table name may not mean public.`;
        continue;
      }
      if (/^RESET\s+search_path\b/i.test(s)) {
        pathChanged = null;
        continue;
      }
      if ((m = CREATE_TABLE.exec(s))) {
        if (m[1] && /^TEMP/i.test(m[1])) continue; // a temporary table is not part of the schema (UNLOGGED ones are)
        const t = named(m[2]!, true);
        t.evidence.push(ev);
        if (eventTrigger) makeUnknown(t, eventTrigger);
      } else if ((m = CREATE_VIEW.exec(s))) {
        const t = named(m[1]!, true);
        t.evidence.push(ev);
        makeUnknown(t, "This is a view: whether RLS applies depends on its underlying tables and its security_invoker setting.");
      } else if ((m = ALTER_TABLE.exec(s))) {
        const [schema, name, isQualified] = qualified(m[1]!);
        const rest = m[2]!;
        const rename = re(String.raw`^RENAME\s+TO\s+(${ID})\s*$`).exec(rest);
        const move = re(String.raw`^SET\s+SCHEMA\s+(${ID})\s*$`).exec(rest);
        if (rename || move) {
          const old = tables.get(keyOf(schema, name));
          if (!old) continue;
          tables.delete(keyOf(schema, name));
          const to = rename ? { schema, name: ident(rename[1]!) } : { schema: ident(move![1]!), name };
          const t = { ...old, ...to, evidence: [...old.evidence, ev] };
          tables.set(keyOf(to.schema, to.name), t);
          if (!isQualified && pathChanged) makeUnknown(t, pathChanged);
          continue;
        }
        let last: string | null = null;
        for (const a of rest.matchAll(RLS_ACTION)) last = a[1]!.toUpperCase();
        if (!last) continue;
        const t = tables.get(keyOf(schema, name)) ?? table(schema, name);
        t.enabled = last === "ENABLE" ? "yes" : "no";
        if (!isQualified && pathChanged) makeUnknown(t, pathChanged);
        t.evidence.push(ev);
      } else if ((m = CREATE_POLICY.exec(s))) {
        const t = named(m[2]!);
        t.policies.add(ident(m[1]!));
        t.evidence.push(ev);
      } else if ((m = DROP_POLICY.exec(s))) {
        const t = tables.get(keyOf(...(qualified(m[2]!).slice(0, 2) as [string, string])));
        if (!t) continue;
        t.policies.delete(ident(m[1]!));
        t.evidence.push(ev);
      } else if ((m = RENAME_POLICY.exec(s))) {
        const t = tables.get(keyOf(...(qualified(m[2]!).slice(0, 2) as [string, string])));
        if (!t || !t.policies.delete(ident(m[1]!))) continue;
        t.policies.add(ident(m[3]!));
      } else if ((m = DROP_TABLE.exec(s))) {
        for (const part of m[1]!.match(new RegExp(QN, "gu")) ?? []) {
          const [schema, name, isQualified] = qualified(part);
          if (!isQualified && pathChanged) continue; // which schema it dropped from is unknown: keep, as unknown
          tables.delete(keyOf(schema, name));
        }
      } else if ((m = DROP_SCHEMA.exec(s))) {
        const gone = new Set((m[1]!.match(new RegExp(ID, "gu")) ?? []).map(ident));
        for (const [key, t] of tables) if (gone.has(t.schema)) tables.delete(key);
      } else if (/^DO\b/i.test(s)) {
        if (!TOUCHES_RLS.test(inner)) continue;
        // The tables it names in ALTER TABLE / POLICY … ON; when it runs SQL built at run time (EXECUTE), or names
        // none, every table that exists by then.
        const affected = new Set<TableState>([...inner.matchAll(new RegExp(BODY_TABLE, "giu"))].map((x) => named(x[1]!)));
        if (/\bEXECUTE\b/i.test(inner) || affected.size === 0) for (const t of tables.values()) affected.add(t);
        // D-8: one that only creates or drops policies leaves RLS on or off as it was; only the policy count is unknown.
        const switchesRls = /ROW\s+LEVEL\s+SECURITY/i.test(inner);
        for (const t of affected) {
          t.evidence.push(ev);
          if (switchesRls) makeUnknown(t, `A DO block in ${f.path} changes RLS or policies in a way UnderGit can't follow.`);
          else {
            t.policiesUnknown = true;
            const why = `A DO block in ${f.path} creates or drops policies in a way UnderGit can't follow.`;
            if (!t.unknowns.includes(why)) t.unknowns.push(why);
          }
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
