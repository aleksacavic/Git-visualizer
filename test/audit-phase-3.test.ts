// Regression tests for the phase 3 audit (docs/audits/phase-3.md). Each one failed before its fix.
import { describe, expect, it } from "vitest";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { scan, type ScanOptions } from "../src/analyse/scan.ts";
import { readMigrations } from "../src/analyse/sql.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import type { Snapshot } from "../src/schema.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const VITE = JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.50.0" }, devDependencies: { vite: "7.0.0" } });
const NEXT = JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.50.0", next: "16.0.0", react: "19.2.0" } });
const CLIENT = 'import { createClient } from "@supabase/supabase-js";\n';

function withRepo<T>(files: Record<string, string>, fn: (repo: Repo) => T): T {
  const repo = makeRepo(files);
  try {
    return fn(repo);
  } finally {
    repo.cleanup();
  }
}
const scanCommit = (files: Record<string, string>, opts: Partial<ScanOptions> = {}): Snapshot =>
  withRepo(files, (repo) => scan({ dir: repo.dir, commit: repo.commit("x"), ...opts }));
const rlsOf = (s: Snapshot, id: string) => (s.facts.find((f) => f.id === id)?.data as { rls?: unknown } | undefined)?.rls;
const findings = (s: Snapshot) => s.findings.map((f) => [f.id, f.status]);
const tables = (sql: string[]) => {
  const r = readMigrations(sql.map((text, i) => ({ path: `supabase/migrations/${i}.sql`, text })));
  return Object.fromEntries([...r.tables].map(([k, t]) => [k, [t.enabled, t.policiesUnknown ? null : t.policies.size]]));
};
const readsOrdersAndProfiles = `${CLIENT}const s = createClient("u", import.meta.env.VITE_SUPABASE_ANON_KEY);
export const go = () => [s.from("orders").select("*"), s.from("profiles").select("*")];\n`;

describe("phase 3 audit", () => {
  it("P3-1: a DO block running EXECUTE affects every existing table, even one it names to exclude", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/data.ts": readsOrdersAndProfiles,
      "supabase/migrations/1.sql": `create table orders (id int); alter table orders enable row level security;
        create table profiles (id int); alter table profiles enable row level security;
        create table schema_versions (id int);`,
      "supabase/migrations/2.sql": `do $$ declare r record; begin
        for r in select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_versions' loop
          execute format('alter table public.%I disable row level security', r.tablename);
        end loop; end $$;`,
    });
    expect(rlsOf(s, "supabase.table:public.orders")).toMatchObject({ enabled: "unknown" });
    expect(rlsOf(s, "supabase.table:public.profiles")).toMatchObject({ enabled: "unknown" });
    expect(findings(s)).toEqual([["SB-RLS-BROWSER:public.orders", "unknown"], ["SB-RLS-BROWSER:public.profiles", "unknown"]]);
  });

  it("P3-1: a DO block whose body is a plain string is read too", () => {
    expect(tables(["create table t (id int); alter table t enable row level security; DO 'begin alter table t disable row level security; end';"]))
      .toEqual({ "public.t": ["unknown", null] });
    expect(tables(["create table t (id int); alter table t enable row level security; do language plpgsql 'begin execute ''alter table t disable row level security''; end';"]))
      .toEqual({ "public.t": ["unknown", null] });
  });

  it("P3-2: calling a function or procedure that changes RLS makes the tables unknown", () => {
    expect(tables([`create table orders(id int); alter table orders enable row level security;
      create function public.disable_all() returns void language plpgsql as $$
      declare r record; begin for r in select tablename from pg_tables where schemaname='public' loop
        execute format('alter table public.%I disable row level security', r.tablename); end loop; end $$;
      select public.disable_all();`])).toEqual({ "public.orders": ["unknown", null] });
    expect(tables([`create table orders(id int); alter table orders enable row level security;
      create procedure off() language plpgsql as $$ begin alter table orders disable row level security; end $$;`,
      "call off();"])).toEqual({ "public.orders": ["unknown", null] });
    // Defining one without calling it changes nothing.
    expect(tables([`create table orders(id int); alter table orders enable row level security;
      create procedure off() language plpgsql as $$ begin alter table orders disable row level security; end $$;`]))
      .toEqual({ "public.orders": ["yes", 0] });
  });

  it("P3-2: an event trigger whose function changes RLS makes the tables created after it unknown", () => {
    expect(tables([`create table before_t (id int);
      create function rls_auto_enable() returns event_trigger language plpgsql as $$
      begin execute 'alter table ' || 'x' || ' enable row level security'; end $$;
      create event trigger ensure_rls on ddl_command_end execute function rls_auto_enable();
      create table after_t (id int);`])).toEqual({ "public.before_t": ["undeclared", 0], "public.after_t": ["unknown", null] });
  });

  it("P3-3: keys written in common ways are classified, so a browser leak is flagged", () => {
    const cases: Record<string, string> = {
      local: `export function admin() { const key = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY; return createClient("u", key); }`,
      fallback: `export const c = createClient("u", import.meta.env.VITE_SUPABASE_KEY || "sb_secret_AUDIT0000A");`,
      object: `const SUPABASE = { url: "u", key: "sb_secret_AUDIT0000B" };\nexport const c = createClient(SUPABASE.url, SUPABASE.key);`,
      template: "export const c = createClient(\"u\", `sb_secret_${\"AUDIT0000C\"}`);",
    };
    for (const [name, code] of Object.entries(cases)) {
      const s = scanCommit({ "package.json": VITE, "src/c.ts": CLIENT + code + "\n" });
      expect([name, s.findings.map((f) => [f.ruleId, f.status])]).toEqual([name, [["SB-KEY-BROWSER", "fail"]]]);
      expect(JSON.stringify(s)).not.toContain("AUDIT0000");
    }
    const ctor = scanCommit({ "package.json": VITE, "src/c.ts": 'import { SupabaseClient } from "@supabase/supabase-js";\nexport const c = new SupabaseClient("u", "sb_secret_AUDIT0000D");\n' });
    expect(ctor.findings.map((f) => [f.ruleId, f.status])).toEqual([["SB-KEY-BROWSER", "fail"]]);
  });

  it("P3-4: a secret client in a *.server.* file imported into a client component is flagged; server-only and 'use server' are not", () => {
    const s = scanCommit({
      "package.json": NEXT,
      "lib/admin.server.ts": `${CLIENT}export const admin = createClient("https://x.supabase.co", "sb_secret_AUDIT0000E");\n`,
      "lib/guarded.ts": `import "server-only";\n${CLIENT}export const guarded = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!);\n`,
      "app/actions.ts": `"use server";\n${CLIENT}const a = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!);\nexport async function act() { return a; }\n`,
      "app/widget.tsx": `"use client";\nimport { admin } from "../lib/admin.server";\nimport { guarded } from "../lib/guarded";\nimport { act } from "./actions";\nexport default function W() { return <b onClick={() => act()}>{String(!!admin && !!guarded)}</b>; }\n`,
    });
    expect(s.findings.filter((f) => f.ruleId === "SB-KEY-BROWSER").map((f) => [f.id, f.status])).toEqual([["SB-KEY-BROWSER:lib/admin.server.ts:module:createClient#1", "fail"]]);
  });

  it("P3-5: browser code using a client from a workspace package is read", () => {
    const s = scanCommit({
      "package.json": JSON.stringify({ private: true, workspaces: ["apps/*", "packages/*"] }),
      "packages/db/package.json": JSON.stringify({ name: "@acme/db", dependencies: { "@supabase/supabase-js": "2.50.0" } }),
      "packages/db/index.ts": `${CLIENT}export const supabase = createClient("u", "k");\n`,
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { "@acme/db": "*" }, devDependencies: { vite: "7.0.0" } }),
      "apps/web/src/orders.ts": 'import { supabase } from "@acme/db";\nexport const list = () => supabase.from("orders").select("*");\n',
      "supabase/migrations/1.sql": "create table orders (id int); alter table orders disable row level security;",
    });
    expect(findings(s)).toEqual([["SB-RLS-BROWSER:public.orders", "fail"]]);
  });

  it("P3-6: each supabase/ folder is its own database", () => {
    const s = scanCommit({
      "package.json": JSON.stringify({ private: true }),
      "apps/a/supabase/migrations/1.sql": "create table profiles (id int); alter table profiles enable row level security; create policy p on profiles using (true);",
      "apps/b/package.json": VITE,
      "apps/b/supabase/migrations/1.sql": "create table profiles (id int);",
      "apps/b/src/data.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.from("profiles").select("*");\n`,
    });
    expect(rlsOf(s, "supabase.table:apps/a/supabase:public.profiles")).toMatchObject({ enabled: "yes", policyCount: 1 });
    expect(rlsOf(s, "supabase.table:apps/b/supabase:public.profiles")).toMatchObject({ enabled: "undeclared" });
    expect(findings(s)).toEqual([["SB-RLS-BROWSER:apps/b/supabase:public.profiles", "warn"]]);
  });

  it("P3-7: a migration skipped as a symlink makes the tables unknown, in both modes", () => {
    withRepo({
      "package.json": VITE,
      "src/data.ts": readsOrdersAndProfiles.replace(', s.from("profiles").select("*")', ""),
      "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security; create policy p on orders using (true);",
      "db/shared/2.sql": "alter table orders disable row level security;",
    }, (repo) => {
      symlinkSync("../../db/shared/2.sql", join(repo.dir, "supabase/migrations/2.sql"));
      const commit = scan({ dir: repo.dir, commit: repo.commit("x") });
      const tree = scan({ dir: repo.dir });
      for (const s of [commit, tree]) {
        expect(rlsOf(s, "supabase.table:public.orders")).toMatchObject({ enabled: "unknown" });
        expect(findings(s)).toEqual([["SB-RLS-BROWSER:public.orders", "unknown"]]);
      }
    });
  });

  it("P3-8: Next's getServerSideProps / getStaticProps code is server code", () => {
    const s = scanCommit({
      "package.json": NEXT,
      "pages/orders.tsx": `${CLIENT}export async function getServerSideProps() {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data } = await admin.from("orders").select("*");
  return { props: { data } };
}
export const getStaticProps = async () => ({ props: { n: await createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!).from("orders").select("id") } });
export default function Orders() { return null; }\n`,
    });
    expect(s.findings).toEqual([]);
    expect(s.facts.filter((f) => f.kind === "supabase.table-access").map((f) => (f.data as { context: string }).context)).toEqual(["server", "server"]);
  });

  it("P3-9: compare doesn't call a Supabase finding resolved when the browser file that gave the context wasn't analysed", () => {
    withRepo({
      "package.json": NEXT,
      "app/widget.tsx": '"use client";\nimport { useAdmin } from "../lib/hook";\nexport default function W() { useAdmin(); return null; }\n',
      "lib/hook.ts": 'import { admin } from "./admin";\nexport const useAdmin = () => admin;\n',
      "lib/admin.ts": `${CLIENT}export const admin = createClient("u", process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!);\nexport const list = () => admin.from("orders").select();\n`,
    }, (repo) => {
      const a = scan({ dir: repo.dir, commit: repo.commit("a") });
      repo.write({ "app/widget.tsx": '"use client";\nexport default function W( {\n' });
      const b = scan({ dir: repo.dir, commit: repo.commit("b") });
      expect(a.findings.map((f) => f.ruleId)).toEqual(["SB-KEY-BROWSER", "SB-RLS-BROWSER"]);
      const c = compareSnapshots(a, b);
      expect(c.findings.resolved).toEqual([]);
      expect(c.findings.noLongerDetected.map((f) => f.ruleId)).toEqual(["SB-KEY-BROWSER", "SB-RLS-BROWSER"]);
    });
  });

  it("P3-10: in a scoped scan, an RLS fix in a migration outside the scope is resolved", () => {
    withRepo({
      "package.json": VITE,
      "src/data.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.from("orders").select("*");\n`,
      "supabase/migrations/1.sql": "create table orders (id int);",
    }, (repo) => {
      const a = scan({ dir: repo.dir, commit: repo.commit("a"), scope: "src" });
      repo.write({ "supabase/migrations/2.sql": "alter table orders enable row level security;" });
      const b = scan({ dir: repo.dir, commit: repo.commit("b"), scope: "src" });
      const c = compareSnapshots(a, b);
      expect(c.findings.resolved.map((f) => f.id)).toEqual(["SB-RLS-BROWSER:public.orders"]);
    });
  });

  it("P3-11: only the names a client file binds to a client are clients", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/lib/supabase.ts": `${CLIENT}export const supabase = createClient("u", "k");\nexport const Money = { from: (x: string) => Number(x) };\n`,
      "src/price.ts": 'import { Money } from "./lib/supabase";\nexport const p = (xs: string[]) => [Money.from("12.00"), Money.from(xs[0]!)];\n',
    });
    expect(s.facts.filter((f) => f.kind !== "supabase.client" && f.id.includes("price.ts"))).toEqual([]);
    expect(s.relationships.filter((r) => r.kind !== "imports")).toEqual([]);
    expect(s.limitations).toEqual([]);
  });

  it("P3-12: supabase/functions/tests/ is not an edge function", () => {
    const s = scanCommit({ "supabase/functions/hello/index.ts": "Deno.serve(() => new Response());\n", "supabase/functions/tests/hello-test.ts": "Deno.test('x', () => {});\n" });
    expect(s.facts.filter((f) => f.kind === "supabase.edge-function").map((f) => f.id)).toEqual(["supabase.edge-function:hello"]);
  });

  it("P3-13: edge function ids can't collide", () => {
    const s = scanCommit({ "supabase/functions/y:z/index.ts": "export {};\n", "y/supabase/functions/z/index.ts": "export {};\n" });
    expect(s.facts.filter((f) => f.kind === "supabase.edge-function")).toHaveLength(2);
  });

  it("P3-14: a very long table name or path doesn't break the scan", () => {
    const s = scanCommit({ "package.json": VITE, "src/d.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.from("${"t".repeat(4100)}").select();\n` });
    expect(s.findings).toHaveLength(1);
    expect(s.findings[0]!.title.length).toBeLessThan(1000);
  });

  it("P3-15: a scoped scan leaves out calls of edge functions outside the scope, and reports no limitation outside it", () => {
    const s = scanCommit({
      "package.json": VITE,
      "supabase/functions/hello/index.ts": "Deno.serve(() => new Response());\n",
      "supabase/migrations/1.sql": "create table t (id int); select 'never closed",
      "src/data.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.functions.invoke("hello");\n`,
    }, { scope: "src" });
    expect(s.relationships.filter((r) => r.kind === "invokes-function")).toEqual([]);
    expect(s.limitations).toEqual([]);
  });

  it("P3-18: search_path, DROP SCHEMA, quoted and Unicode names, U& names", () => {
    expect(tables(["set search_path = app; create table orders (id int); alter table orders enable row level security;"]))
      .toEqual({ "public.orders": ["unknown", null] });
    expect(tables(["set search_path to default; create table orders (id int); alter table orders enable row level security;"]))
      .toEqual({ "public.orders": ["yes", 0] });
    expect(tables(["select pg_catalog.set_config('search_path', '', false); create table public.a (id int); alter table public.a enable row level security;"]))
      .toEqual({ "public.a": ["yes", 0] });
    expect(tables(["create table app.t (id int); alter table app.t enable row level security; drop schema app cascade; create table app.t (id int);"]))
      .toEqual({ "app.t": ["undeclared", 0] });
    expect(Object.keys(tables(['create table "my  table" (id int);', "create table café (id int);", 'create table U&"d\\0061ta" (id int);']))).toEqual(["public.my  table", "public.café", "public.data"]);
  });

  it("P3-18: only top-level files of supabase/migrations/ are migrations", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/d.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.from("orders").select();\n`,
      "supabase/migrations/1_init.sql": "create table orders (id int); alter table orders enable row level security;",
      "supabase/migrations/archive/old.sql": "alter table orders disable row level security;",
    });
    expect(rlsOf(s, "supabase.table:public.orders")).toMatchObject({ enabled: "yes" });
  });

  it("P3-19: a literal key that isn't recognised has no evidence kind", () => {
    const s = scanCommit({ "package.json": VITE, "src/c.ts": `${CLIENT}export const c = createClient("u", "k");\n` });
    expect(s.facts.find((f) => f.kind === "supabase.client")?.data).toMatchObject({ keyKind: "unknown", keyEvidence: "unknown" });
  });

  it("P3-21: a legacy JWT key's value never reaches the snapshot", () => {
    const jwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.QVVESVQwMDAwSldU`;
    const s = scanCommit({ "package.json": VITE, "scripts/seed.ts": `${CLIENT}export const c = createClient("u", "${jwt}");\n` });
    expect(s.facts.find((f) => f.kind === "supabase.client")?.data).toMatchObject({ keyKind: "service_role" });
    const text = JSON.stringify(s);
    for (const part of jwt.split(".")) expect(text).not.toContain(part);
  });

  it("suspected: clients from require() or import(), and auth-helpers given a key, are found", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/a.ts": 'export const a = require("@supabase/supabase-js").createClient("u", "sb_secret_AUDIT0000F");\n',
      "src/b.ts": 'export async function b() { const { createClient } = await import("@supabase/supabase-js"); return createClient("u", import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY); }\n',
      "src/c.ts": 'import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";\nexport const c = createClientComponentClient({ supabaseKey: "sb_secret_AUDIT0000G" });\n',
    });
    expect(s.facts.filter((f) => f.kind === "supabase.client").map((f) => [(f.data as { file: string }).file, (f.data as { keyKind: string }).keyKind])).toEqual([
      ["src/a.ts", "secret"], ["src/b.ts", "service_role"], ["src/c.ts", "secret"],
    ]);
    expect(JSON.stringify(s)).not.toContain("AUDIT0000");
  });

  it("suspected: a key constant imported from a local file is followed", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/env.ts": "export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;\n",
      "src/c.ts": `${CLIENT}import { SUPABASE_KEY } from "./env";\nexport const c = createClient("u", SUPABASE_KEY);\n`,
    });
    expect(s.facts.find((f) => f.kind === "supabase.client")?.data).toMatchObject({ keyKind: "service_role", keyEvidence: "env-name" });
  });

  it("suspected: a migration that is an LFS pointer is not read as SQL", () => {
    const s = scanCommit({
      "package.json": VITE,
      "src/d.ts": `${CLIENT}const s = createClient("u", "k");\nexport const go = () => s.from("orders").select();\n`,
      "supabase/migrations/1.sql": "create table orders (id int); alter table orders enable row level security;",
      "supabase/migrations/2.sql": "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 123\n",
    });
    expect(rlsOf(s, "supabase.table:public.orders")).toMatchObject({ enabled: "unknown" });
  });

  it("P3-3 (D-8): names with \"service\" and \"key\" are service_role keys", () => {
    const s = scanCommit({ "package.json": VITE, "src/c.ts": `${CLIENT}export const c = createClient("u", import.meta.env.VITE_SUPABASE_SERVICE_KEY);\n` });
    expect(s.facts.find((f) => f.kind === "supabase.client")?.data).toMatchObject({ keyKind: "service_role", keyEvidence: "env-name" });
    expect(s.findings.map((f) => [f.ruleId, f.status])).toEqual([["SB-KEY-BROWSER", "fail"]]);
  });

  it("P3-16 (D-8): a key that really ships fails; a server-only env name in browser code is a warning", () => {
    const shipped = scanCommit({ "package.json": VITE, "src/c.ts": `${CLIENT}export const c = createClient("u", import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY);\n` });
    expect(shipped.findings.map((f) => [f.status, f.confidence])).toEqual([["fail", "high"]]);
    const unshipped = scanCommit({ "package.json": VITE, "src/c.ts": `${CLIENT}export const c = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY!);\n` });
    expect(unshipped.findings.map((f) => [f.status, f.confidence, f.title])).toEqual([["warn", "medium", "A server key is referenced in browser code (src/c.ts)"]]);
    expect(unshipped.findings[0]!.unknowns.join(" ")).toContain("SUPABASE_SERVICE_ROLE_KEY");
  });

  it("P3-17 (D-8): a DO block that only creates policies keeps the table's RLS on; only the count becomes unknown", () => {
    expect(tables([`create table orders (id int); alter table orders enable row level security;
      do $$ begin if not exists (select 1 from pg_policies where policyname = 'p') then
        create policy p on orders using (true); end if; end $$;`])).toEqual({ "public.orders": ["yes", null] });
    expect(tables([`create table a (id int); alter table a disable row level security;
      do $$ begin execute 'create policy p on ' || 'a' || ' using (true)'; end $$;`])).toEqual({ "public.a": ["no", null] });
  });
});
