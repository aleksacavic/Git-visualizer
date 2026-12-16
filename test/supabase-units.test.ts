// The Supabase readers on their own: SQL statement splitting and RLS (sql.ts), key kinds (supabase.ts), and how a scan
// treats migrations it can't read or that sit outside the scope.
import { describe, expect, it } from "vitest";
import { ts } from "ts-morph";
import { readMigrations, splitStatements } from "../src/analyse/sql.ts";
import { enclosingName, isSupabaseSpecifier } from "../src/analyse/supabase.ts";
import { classifyKey, nameKind } from "../src/analyse/supabase-keys.ts";
import { scan } from "../src/analyse/scan.ts";
import { makeRepo } from "./helpers/repo.ts";

const rls = (sql: string | null, path = "supabase/migrations/1.sql") => {
  const r = readMigrations([{ path, text: sql }]);
  return Object.fromEntries([...r.tables].map(([k, t]) => [k, [t.enabled, t.policiesUnknown ? null : t.policies.size]]));
};

describe("SQL statements", () => {
  it("skips comments (nested too), strings, E'' escapes, quoted names and dollar bodies", () => {
    const { statements, complete } = splitStatements(
      "/* a /* nested */ comment; */ select 'it''s; fine';\n" +
        "select E'back\\'slash;';\n" +
        'create table "semi;colon" (id int);\n' +
        "create function f() returns int as $body$ select 1; $body$ language sql;\n" +
        "-- trailing; comment\n",
    );
    expect(complete).toBe(true);
    expect(statements.map((s) => [s.sql, s.line])).toEqual([
      ["select ''", 1],
      ["select E''", 2],
      ['create table "semi;colon" (id int)', 3],
      ["create function f() returns int as $$ language sql", 4],
    ]);
    expect(statements[3]!.bodies).toEqual([" select 1; "]);
  });

  it("reports an unclosed string, comment or body, keeping the statements before it", () => {
    for (const tail of ["select 'oops", "/* never closed", "do $$ begin"]) {
      const r = splitStatements("create table t (id int);\n" + tail);
      expect([r.complete, r.statements.length]).toEqual([false, 1]);
    }
  });
});

describe("RLS from migrations", () => {
  it("follows DROP TABLE, SET SCHEMA, ALTER POLICY … RENAME and quoted names", () => {
    expect(
      rls(`create table a (id int); create table b (id int); drop table if exists a, public.b;
           create table c (id int); alter table c enable row level security; alter table c set schema private;
           create table d (id int); create policy p on d using (true); alter policy p on d rename to q; drop policy q on d;
           create table "Quoted" (id int); ALTER TABLE "Quoted" ENABLE ROW LEVEL SECURITY;`),
    ).toEqual({ "private.c": ["yes", 0], "public.d": ["undeclared", 0], "public.Quoted": ["yes", 0] });
  });

  it("a DO block that touches RLS without naming tables makes every existing table unknown, but not later ones", () => {
    expect(
      rls(`create table a (id int); alter table a enable row level security;
           do $$ declare t record; begin for t in select tablename from pg_tables loop
             execute format('alter table %I enable row level security', t.tablename); end loop; end $$;
           create table later (id int);`),
    ).toEqual({ "public.a": ["unknown", null], "public.later": ["undeclared", 0] });
  });

  it("a DO block that doesn't touch RLS changes nothing; a later explicit ENABLE settles `enabled` but not the count", () => {
    expect(rls(`create table a (id int); do $$ begin raise notice 'hi'; end $$;`)).toEqual({ "public.a": ["undeclared", 0] });
    expect(rls(`create table a (id int); do $$ begin create policy p on a using (true); end $$; alter table a enable row level security;`)).toEqual({ "public.a": ["yes", null] });
  });

  it("a migration that can't be read makes the tables that exist by then unknown", () => {
    const r = readMigrations([
      { path: "supabase/migrations/1.sql", text: "create table a (id int); alter table a enable row level security;" },
      { path: "supabase/migrations/2.sql", text: null },
      { path: "supabase/migrations/3.sql", text: "create table b (id int); select 'unclosed" },
    ]);
    expect(r.tables.get("public.a")?.enabled).toBe("unknown");
    expect(r.tables.get("public.b")?.enabled).toBe("unknown");
    expect(r.unparsed).toEqual(["supabase/migrations/3.sql"]);
    expect(r.incomplete).toHaveLength(2);
  });

  it("temporary tables are not part of the schema", () => {
    expect(rls("create temp table scratch (id int); create unlogged table u (id int);")).toEqual({ "public.u": ["undeclared", 0] });
  });
});

describe("Supabase keys", () => {
  const keyOf = (code: string) => {
    const sf = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    let arg: ts.Expression | undefined;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "createClient") arg = n.arguments[1];
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return classifyKey(arg, sf).slice(0, 2);
  };
  const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.c2ln`;

  it("tells a legacy JWT key by its role claim, without keeping it", () => {
    expect(keyOf(`createClient(u, "${jwt("service_role")}")`)).toEqual(["service_role", "literal-prefix"]);
    expect(keyOf(`createClient(u, "${jwt("anon")}")`)).toEqual(["anon", "literal-prefix"]);
    expect(keyOf(`createClient(u, "eyJ.not-json.x")`)).toEqual(["unknown", "unknown"]); // not recognised: no evidence (P3-19)
  });

  it("reads environment variables in every common form, and follows a constant", () => {
    expect(keyOf(`createClient(u, process.env["SUPABASE_SECRET_KEY"]!)`)).toEqual(["secret", "env-name"]);
    expect(keyOf(`createClient(u, Deno.env.get("SUPABASE_ANON_KEY") ?? "")`)).toEqual(["anon", "env-name"]);
    expect(keyOf(`createClient(u, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string)`)).toEqual(["publishable", "env-name"]);
    expect(keyOf(`const k = process.env.SUPABASE_SERVICE_ROLE_KEY; createClient(u, k)`)).toEqual(["service_role", "env-name"]);
    expect(keyOf(`createClient(u, config.serviceRoleKey)`)).toEqual(["service_role", "env-name"]);
    expect(keyOf(`createClient(u, getKey())`)).toEqual(["unknown", "unknown"]);
    expect(keyOf(`createClient(u)`)).toEqual(["unknown", "unknown"]);
  });

  it("names: service role before secret before publishable before anon", () => {
    expect(["NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY", "SB_SECRET", "PUBLISHABLE", "anonKey", "SUPABASE_KEY"].map(nameKind)).toEqual(["service_role", "secret", "publishable", "anon", "unknown"]);
  });

  it("knows Supabase package specifiers, not look-alikes", () => {
    expect(["@supabase/supabase-js", "npm:@supabase/supabase-js@2", "jsr:@supabase/supabase-js", "https://esm.sh/@supabase/supabase-js@2", "supabase"].every(isSupabaseSpecifier)).toBe(true);
    expect(["./supabase", "../lib/supabase", "supabase-like", "@acme/supabase-wrapper"].some(isSupabaseSpecifier)).toBe(false);
  });

  it("names the innermost named function, and falls back to the module", () => {
    const sf = ts.createSourceFile("x.ts", "export default function () { go(); }\nclass A { m() { go(); } }\nconst o = { p: () => go() };\ngo();", ts.ScriptTarget.Latest, true);
    const calls: ts.CallExpression[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) calls.push(n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(calls.map(enclosingName)).toEqual(["default", "m", "p", "module"]);
  });
});

describe("Supabase in a scan", () => {
  const app = {
    "package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.50.0" }, devDependencies: { vite: "7.0.0" } }),
    "src/data.ts": 'import { createClient } from "@supabase/supabase-js";\nconst s = createClient("u", "k");\nexport const go = () => s.from("orders").select();\n',
  };

  it("a scoped scan reads the migrations outside its scope, so RLS is not reported missing", () => {
    const repo = makeRepo({ ...app, "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security;" });
    try {
      const snap = scan({ dir: repo.dir, commit: repo.commit("x"), scope: "src" });
      expect(snap.facts.find((f) => f.id === "supabase.table:public.orders")?.data).toMatchObject({ rls: { enabled: "yes" } });
      expect(snap.findings).toEqual([]);
    } finally {
      repo.cleanup();
    }
  });

  it("a migration that can't be parsed is unparsed, and the tables it may change are unknown, not undeclared", () => {
    const repo = makeRepo({ ...app, "supabase/migrations/1.sql": "create table other (id int);\nselect 'never closed;" });
    try {
      const snap = scan({ dir: repo.dir, commit: repo.commit("x") });
      expect(snap.inventory.find((f) => f.path === "supabase/migrations/1.sql")?.status).toBe("unparsed");
      expect(snap.limitations).toContainEqual({ kind: "unparsed", count: 1, examples: ["supabase/migrations/1.sql"] });
      expect(snap.facts.find((f) => f.id === "supabase.table:public.orders")?.data).toMatchObject({ rls: { enabled: "unknown" } });
      expect(snap.findings.map((f) => [f.id, f.status])).toEqual([["SB-RLS-BROWSER:public.orders", "unknown"]]);
    } finally {
      repo.cleanup();
    }
  });

  it("a migration over the size cap is not read: its tables are unknown", () => {
    const repo = makeRepo({ ...app, "supabase/migrations/1.sql": "create table orders (id int);" + " ".repeat(2000) });
    try {
      const snap = scan({ dir: repo.dir, commit: repo.commit("x"), maxFileBytes: 1000 });
      expect(snap.facts.find((f) => f.id === "supabase.table:public.orders")?.data).toMatchObject({ rls: { enabled: "unknown", policyCount: null } });
    } finally {
      repo.cleanup();
    }
  });

  it("no Supabase package, no Supabase facts: another library's .from('x').select() is not a table", () => {
    const repo = makeRepo({
      "package.json": JSON.stringify({ dependencies: { knex: "3.0.0" } }),
      "src/q.ts": 'import knex from "knex";\nexport const q = (db: ReturnType<typeof knex>) => db.from("users").select("*");\n',
    });
    try {
      const snap = scan({ dir: repo.dir, commit: repo.commit("x") });
      expect(snap.facts.filter((f) => f.kind.startsWith("supabase"))).toEqual([]);
    } finally {
      repo.cleanup();
    }
  });
});
