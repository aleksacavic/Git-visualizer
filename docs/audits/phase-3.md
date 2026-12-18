# Phase 3 audit

Scope: `c246f50..425711d` (src/analyse/sql.ts, supabase.ts, supabase-facts.ts, their wiring in scan.ts and schema.ts, fixtures 02–05 and 07, and the tests). `npm test` (172 passed) and `npx tsc --noEmit` both pass. I reproduced every finding below. For each one I built a throwaway git repository under the OS temp dir with `test/helpers/repo.ts`, ran `scan()` on it (and `compareSnapshots()` where it applies), and for SQL-only cases called `readMigrations()` directly. Nothing in the repository was edited.

I found no key value, or part of one, in any snapshot. I tried literal `sb_secret_…` keys passed through `||`, `new SupabaseClient`, object constants and template literals, and searched the output for them. I also found no code execution, no network call and no symlink being followed.

---

## P0: a wrong "all clear" on a real risk

### P3-1 (P0): a DO block with `EXECUTE` marks the wrong tables `unknown`, and a DO block with a string body is ignored
**Where:** `src/analyse/sql.ts:249-259`, plus the string branch at 76-91. The spec text is §4 "Unknown".

**What is wrong:**
- When a DO body runs `EXECUTE`, only the existing tables whose names appear as words in the body become `unknown`. The fallback ("all tables") applies only when no name appears.
- The usual "loop over every table" block often names one table, typically to exclude it. That narrows the effect to the excluded table, and the tables actually changed keep their old state.
- `DO 'begin … end'` (a body in a plain string, which is valid PostgreSQL) is not looked at at all. The body is replaced by `''` and is never added to `bodies`.

**Repro 1** (scan of a Vite app; `src/data.ts` reads `orders` and `profiles` on an anon client):
```sql
-- 1.sql
create table orders (id int); alter table orders enable row level security;
create table profiles (id int); alter table profiles enable row level security;
create table schema_versions (id int);
-- 2.sql
do $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_versions' loop
    execute format('alter table public.%I disable row level security', r.tablename);
  end loop; end $$;
```
- **Happens:** `orders` and `profiles` are `enabled: "yes"`, there are no findings, and only `schema_versions` is `unknown`.
- **Should:** both tables are `unknown`, and each gets an `SB-RLS-BROWSER` finding with status `unknown`.

**Repro 2:** `create table t…; alter table t enable row level security; DO 'begin alter table t disable row level security; end';` gives `t` as `["yes",0]`.

**Fix:**
- A DO block that touches RLS and uses `EXECUTE` should make every existing table `unknown`. Narrow it only by names in a `BODY_TABLE` position, never by words that merely appear in the body.
- A DO block whose body is a string literal should be treated the same as a dollar-quoted one.
- Update the spec sentence to match.

**Tests:** both migrations above, asserting `unknown` for every table that existed before the DO block.

### P3-2 (P0): RLS changed through a function or procedure that the migration calls is ignored
**Where:** `src/analyse/sql.ts:246-248` (CREATE FUNCTION only records the name). Nothing handles `SELECT f()`, `PERFORM`, `CALL`, `CREATE PROCEDURE` or `CREATE EVENT TRIGGER`.

**Repro:**
```sql
create table orders(id int); alter table orders enable row level security;
create function public.disable_all() returns void language plpgsql as $$
declare r record; begin for r in select tablename from pg_tables where schemaname='public' loop
  execute format('alter table public.%I disable row level security', r.tablename); end loop; end $$;
select public.disable_all();
```
- **Happens:** `orders` is `yes` and there is no finding with browser access.
- The same happens with `create procedure off() … $$ begin alter table orders disable row level security; end $$; call off();`, which gives `["yes",0]`.
- **Should:** `unknown`. The spec promises "anything it can't follow makes the affected table's RLS `unknown`".

**Fix:** remember which functions or procedures created in the migrations have a body that touches RLS or policies. A later statement that calls one (`SELECT`/`PERFORM` of the name, `CALL`, or `CREATE EVENT TRIGGER … EXECUTE FUNCTION`) is then treated like an `EXECUTE` DO block.

**Test:** the two migrations above, asserting `unknown`.

### P3-3 (P0): a service_role or secret key in browser code is not flagged when it is written in common ways
**Where:** `src/analyse/supabase.ts`:
- 405-427: `classifyKey` reads only the left side of `??`/`||`, and follows only top-level constants;
- 446-453: `nameKind`;
- 13-21: no `SupabaseClient` constructor among the factories.

**Repro:** a Vite app where every file is under `src/` (all browser). Each of these gives no `SB-KEY-BROWSER` finding:
- `createClient("u", import.meta.env.VITE_SUPABASE_SERVICE_KEY)`: keyKind `unknown`. "service_key" is a very common name, and a `VITE_` variable really is bundled.
- `export function admin(){ const key = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY; return createClient("u", key); }`: `unknown`. The spec says "a constant in the same file is followed".
- `createClient("u", import.meta.env.VITE_SUPABASE_KEY || "sb_secret_…")`: `unknown`, although a hard-coded secret literal is in the bundle.
- `const SUPABASE = { key: "sb_secret_…" }; createClient(SUPABASE.url, SUPABASE.key)`: `unknown`.
- `new SupabaseClient("u", "sb_secret_…")`: no client fact at all.

**Should:** each is `secret` or `service_role`, giving an `SB-KEY-BROWSER` fail.

**Fix:**
- Classify both sides of `??`/`||` and take the worst.
- Follow `const` declarations in enclosing scopes, and properties of a same-file object-literal constant.
- Treat `service` + `key` (with no `role`) as service_role. This needs an owner decision, because it changes the spec's name list.
- Recognise `new SupabaseClient(url, key)`.

**Tests:** one fixture-style case for each line above.

### P3-4 (P0): a secret client in a `*.server.*` file imported by a client component is never flagged
**Where:**
- `src/analyse/supabase-facts.ts:106-107`. Only the creating file's own context counts, and an own marker (`*.server.*`) pins it to `server`.
- `docs/04-v0.1-spec.md`, the SB-KEY-BROWSER row. Phase 3 rewrote it from "created in, **or imported into**, a browser or shared file" to "created in". There is no owner decision for this in `DECISIONS.md`, which CLAUDE.md requires.

**Repro:** a Next app.
- `lib/admin.server.ts`: `export const admin = createClient("https://x.supabase.co", "sb_secret_…")`.
- `app/widget.tsx`: `"use client"; import { admin } from "../lib/admin.server"; …`.
- **Happens:** contexts are widget=`browser` and admin.server=`server`. The client is `secret`, but there is no SB-KEY-BROWSER finding.
- Next.js does not strip `.server` files, so the literal is in the client bundle.

**Should:** fail. At least, a secret client whose file is imported at runtime by a browser file should be flagged, as the pre-phase-3 spec said. `'use server'` files are the real exception, because their exports become action references. `server-only` imports fail the build.

**Test:** the repo above, expecting `SB-KEY-BROWSER:lib/admin.server.ts:module:createClient#1` fail. A companion case keeps `'use server'` unflagged (fixture 03 already has one).

---

## P1: wrong result on realistic input

### P3-5 (P1): in a monorepo, browser code using a client from a workspace package is not read at all
**Where:** `src/analyse/supabase.ts:133` (the `aware` gate), with `resolveLocal` returning null for workspace packages.

**Repro:**
- Root `package.json` declares workspaces `apps/*` and `packages/*`.
- `packages/db` (`@acme/db`, depends on `@supabase/supabase-js`) exports `supabase = createClient(...)`.
- `apps/web` is Vite and depends on `@acme/db` only. `apps/web/src/orders.ts` contains `import { supabase } from "@acme/db"; … supabase.from("orders").select("*")`.
- `supabase/migrations/1.sql` contains `create table orders…; alter table orders disable row level security;`.
- **Happens:** `orders` is `no`, but there is no table-access fact, no relationship and no finding.

**Should:** at least an inferred table access, and `SB-RLS-BROWSER:public.orders` fail. `.from("t").select()` already has its own guard against false positives, so the gate could also accept a file that imports a workspace package declaring `@supabase/*`.

**Test:** this repo, expecting the fail.

### P3-6 (P1): several Supabase projects in one repository are merged into one database
**Where:** `src/analyse/supabase-facts.ts:27`; `sql.ts:182-186` (table keys carry no project). The spec says "as one database", yet edge functions *are* kept apart per project (`supabase.edge-function:apps/api:…`).

**Repro:**
- `apps/a/supabase/migrations/1.sql`: `create table profiles…; enable rls; create policy p…`.
- `apps/b/supabase/migrations/1.sql`: `create table profiles (id int);`.
- `apps/b/src/data.ts` (Vite) reads `profiles`.
- **Happens:** `profiles` is `yes` with policy count 1, and there is no finding.

**Should:** project b's `profiles` is `undeclared`, giving a warn. The fix is to key tables by Supabase folder, or at least make a table `unknown` when more than one folder defines it.

**Test:** this repo.

### P3-7 (P1): a migration that is skipped (symlink, excluded path) silently disappears instead of making tables `unknown`
**Where:** `src/analyse/scan.ts:139-146`. Only `too-large` and `missing-object` paths are added to the unread set, so `symlink-skipped` and `excluded` paths are lost.

**Repro:**
- `supabase/migrations/1.sql` enables RLS on `orders` and adds a policy.
- `supabase/migrations/2.sql` is a symlink to `db/shared/2.sql`, which contains `alter table orders disable row level security;`.
- Browser code reads `orders`.
- **Happens** in both commit and working-tree mode: `orders` is `yes`, 1 policy, no finding. The only trace is a `symlink-skipped` limitation.

**Should:** `unknown`, as the spec says for "a migration that can't be read".

**Test:** this repo in both modes.

### P3-8 (P1): Next.js pages router, where server-only code in `pages/**` is flagged as browser
**Where:** `src/analyse/supabase-facts.ts:107` and `:129`, using the phase-2 rule "`pages/**` is browser".

**Repro:** `pages/orders.tsx` contains:
```tsx
export async function getServerSideProps() {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data } = await admin.from("orders").select("*");
  return { props: { data } };
}
```
- **Happens:** `SB-KEY-BROWSER:pages/orders.tsx:getServerSideProps:createClient#1` fail/high, plus `SB-RLS-BROWSER:public.orders` warn.
- Next removes `getServerSideProps`, `getStaticProps` and `getStaticPaths`, and whatever only they use, from the client bundle.

**Should:** clients and accesses whose enclosing function is one of those exports count as server.

**Test:** this file, expecting no findings.

### P3-9 (P1): compare shows Supabase findings as "resolved" when the browser file that gave the context was not analysed
**Where:** `src/compare/compare.ts:185-191` (`filesOf`); `src/analyse/supabase-facts.ts:146`. SB-RLS-BROWSER evidence holds only the access sites and the migrations. SB-KEY-BROWSER evidence holds only *direct* importers.

**Repro:** a Next app with three files: `app/widget.tsx` (`"use client"`) imports `lib/hook.ts`, which imports `lib/admin.ts`. `lib/admin.ts` contains a `NEXT_PUBLIC_…SERVICE_ROLE_KEY` client and `.from("orders").select()`.
- Side A: both `SB-KEY-BROWSER` and `SB-RLS-BROWSER` are raised.
- Side B: only `app/widget.tsx` changes, to malformed TS, so it is `unparsed`.
- **Happens:** compare reports both findings as `resolved`. AGENTS.md P1 says exactly this must not happen.

**Should:** "no longer detected". The evidence (or `filesOf`) needs to include the context chain back to the browser seed, or compare should treat a finding as resting on its files' contexts.

**Test:** this two-commit compare.

---

## P2: lesser correctness, spec mismatches, test gaps

### P3-10 (P2): in a scoped scan, a fixed SB-RLS-BROWSER is always "no longer detected"
**Where:** `src/compare/compare.ts:150-153`. The migration evidence lies outside the scope, so it is never in `analysedInB`.

**Repro:** scope `src`. Side A has `orders` with no RLS (warn). Side B adds `supabase/migrations/2.sql`, which enables RLS.
- **Happens:** the finding is in `noLongerDetected`.
- **Should:** `resolved`.

**Test:** this compare.

### P3-11 (P2): every name imported from a client file is treated as a client
**Where:** `src/analyse/supabase.ts:103-113` and `136-140`.

**Repro:** `src/lib/supabase.ts` exports `supabase` and also `Money = { from: (s) => … }`. `src/price.ts` calls `Money.from("12.00")` and `Money.from(xs[0])`.
- **Happens:**
  - a `supabase.table-access:public.12.00…` fact;
  - `SB-RLS-BROWSER:public.12.00` warn;
  - an unresolved `accesses-table:src/price.ts:<dynamic>`, plus an `unresolved-call` limitation.
- **Should:** only names bound to a client in the exporting file count. Failing that, apply the same "followed by select/insert/…" guard as for unknown receivers.

**Test:** this repo, expecting no Supabase facts for `price.ts`.

### P3-12 (P2): `supabase/functions/tests/` is reported as an edge function
**Where:** `src/analyse/supabase.ts:244-256`. It ignores the file category, and `tests` is Supabase's documented folder for function tests.

**Repro:** `supabase/functions/tests/hello-test.ts` gives `supabase.edge-function:tests`.

**Should:** skip test-category files and folders.

**Test:** add that file to fixture 05's `mustNotContain`.

### P3-13 (P2): duplicate edge-function ids make the scan crash
**Where:** `src/analyse/supabase.ts:269-271`.

**Repro:** `supabase/functions/y:z/index.ts` and `y/supabase/functions/z/index.ts` both get the id `supabase.edge-function:y:z`. The scan then throws `ZodError: duplicate id in facts`.

**Should:** use an id scheme that can't collide (escape `:` or use the folder path), or dedupe deterministically.

**Test:** this repo; the scan must succeed.

### P3-14 (P2): a finding title over 4096 characters makes the scan crash
**Where:** `src/analyse/supabase-facts.ts:115` and `149-153`. Titles embed the table name and the file path, and the schema caps `title` at 4096.

**Repro:** browser code with `s.from("t…t" /* 4100 chars */).select()`. The scan throws `ZodError … findings[0].title too_big`. A path near 4096 characters does the same for SB-KEY-BROWSER.

**Should:** truncate the names inside titles.

**Test:** this input.

### P3-15 (P2): scoped scans miss edge functions outside the scope and list out-of-scope migrations as limitations
**Where:** `src/analyse/supabase-facts.ts:39` (`edgeFunctions(input.inventory)`); `src/analyse/scan.ts:147-151`.

**Repro:** scope `src`, with `supabase/functions/hello/index.ts` present and `src/data.ts` calling `functions.invoke("hello")`.
- **Happens:** `invokes-function:src/data.ts:hello` is `unresolved`, although the function exists ("A call of a function that isn't there is unresolved").
- An unparsed migration outside the scope also shows up as an `unparsed` limitation example, although the spec says a scoped scan reports only what is inside the scope.

**Test:** this repo.

### P3-16 (P2): SB-KEY-BROWSER confidence is backwards in some cases; fixture 03's comment is untrue
**Where:**
- `src/analyse/supabase-facts.ts:113-115`.
- `test/fixtures/03-next-boundaries/files/lib/leaky-admin.ts:3-5`, whose comment says "the service_role key ends up in the browser".

**What is wrong:**
- `process.env.SUPABASE_SERVICE_ROLE_KEY` has no `NEXT_PUBLIC_` prefix, so it is `undefined` in a Next client bundle. Vite likewise exposes only `VITE_` variables.
- Yet the finding is fail/high.
- A `VITE_…SERVICE_KEY` name, a real leak, is missed (P3-3).

**Should:** an owner decision. One option: fail/high for literals and public-prefixed names (`NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`), and warn/medium for a non-public name, worded as "server key referenced in browser code".

**Test:** the fixture 03 expectations, once decided.

### P3-17 (P2): the common idempotent-policy DO block turns a protected table `unknown`
**Where:** `src/analyse/sql.ts:150` and `254-262`.

**Repro:** `create table orders…; alter table orders enable row level security; do $$ begin if not exists (select 1 from pg_policies where policyname='p') then create policy p on orders using (true); end if; end $$;` gives `orders` as `["unknown",null]`, so browser access gets an `unknown` finding.

**Should:** a body that only creates or drops policies (with no `ROW LEVEL SECURITY` in it) leaves `enabled` alone and makes only the policy count unknown. This needs an owner decision, because the spec currently says RLS becomes `unknown`.

**Test:** this migration.

### P3-18 (P2): smaller SQL reading gaps that give a definite but wrong state
All in `src/analyse/sql.ts`. Each was checked with `readMigrations`:
- **`SET search_path`** is not followed: unqualified names always go to `public`. For example, `create table public.orders…; set search_path = app; create table orders…; alter table orders enable row level security;` reports `public.orders` as `yes`.
- **`DROP SCHEMA … CASCADE`** is not followed: a re-created `app.t` keeps the old `yes`.
- **Quoted identifiers** have their inner whitespace collapsed by line 121: `"my  table"` becomes `my table`.
- **`U&"d\0061ta"`** is read as table `u`.
- **Unquoted non-ASCII names** are truncated: `café` becomes `caf`.
- **Folders inside `supabase/migrations/`** are read too (`MIGRATION_PATH` matches `.+\.sql`) and sort after the timestamped files. Unverified against the Supabase CLI: it most likely applies only top-level `<version>_name.sql` files.

**Fix:** make these cases `unknown` rather than guess. That means `SET search_path` and `DROP SCHEMA`, and statements whose identifiers this reader can't parse. Also keep quoted identifiers verbatim.

**Tests:** one `readMigrations` case for each.

### P3-19 (P2): `keyEvidence: "literal-prefix"` is given for literals that weren't recognised
**Where:** `src/analyse/supabase.ts:410`; the unit test in `test/supabase-units.test.ts` expects `["unknown","literal-prefix"]`.

**Repro:** `createClient("u", "k")` gives `{keyKind:"unknown", keyEvidence:"literal-prefix"}`. Spec §3.3 defines `literal-prefix` as a key told *by* its prefix or JWT role.

**Should:** `keyEvidence: "unknown"` when the kind is unknown, or change the spec.

### P3-20 (P2): spec rules changed without a recorded owner decision
`docs/04-v0.1-spec.md` changed in phase 3:
- SB-KEY-BROWSER dropped "or imported into";
- SB-RLS-BROWSER now fires on `unknown`;
- the migration model became "every `supabase/` folder as one database".

None of these has an entry in `docs/DECISIONS.md`; the last entry is D-7. CLAUDE.md asks for the owner's answer to be recorded verbatim.

### P3-21 (P2): tests don't prove what §6 claims for the risky paths
- Fixture 04's "`DO $$` → unknown" uses a block that names its table in a string, so it passes only through the "names" rule that P3-1 shows is unsafe.
- The JWT unit test checks the classification but never that the JWT value is absent from a snapshot. No fixture has a JWT literal in `mustNotContain`.
- There is no compare test for SB-KEY-BROWSER or SB-RLS-BROWSER being resolved versus no longer detected. Fixture 07 covers only CYCLE.
- Nothing covers the false-positive or false-negative boundaries above: `.server.` files, the pages router, monorepo packages, several Supabase folders.

---

## Suspected, not confirmed
- **Clients from a dynamic import** (`const { createClient } = await import("@supabase/supabase-js")`) or from `require(...).createClient(...)` are probably not detected at all. I read the code but didn't run it.
- **Auth-helpers factories** given an explicit `{ supabaseKey: … }` option are always `unknown`, so a service_role key passed this way would be missed.
- **Commit-mode scans of an LFS-tracked migration:** `gatherCommit` doesn't seem to check filter attributes, so it would parse the LFS pointer text as SQL, which looks like a migration with no statements, instead of treating the file as unreadable.
- **Supabase's recommended event trigger that auto-enables RLS** (`rls_auto_enable`) would leave later tables `undeclared`, giving warnings where RLS is actually on. That errs safe but adds noise.
- **Keys defined in another file** (`import { KEY } from "./env"`) are classified only by the local name. A neutral name like `SUPABASE_KEY` hides a service_role value.
- **`addEvidence` in `supabase-facts.ts`** searches the relationship list linearly for each call, so a repository with very many `functions.invoke` calls could get slow (quadratic). I didn't measure it.

---

## Fixes (2026-12-16)

The report above is verbatim. Every finding got a test in `test/audit-phase-3.test.ts` that failed before its fix,
except where noted. Commits: 1ee4ca6 (everything that needed no owner decision), then the commit that adds this
section (the owner's D-8 answers: P3-3's names, P3-16, P3-17, P3-20).

| Finding | Fix |
|---|---|
| P3-1 (P0) | A DO block's text is its dollar-quoted bodies plus its plain strings. One that runs `EXECUTE`, or names no table, makes every table existing by then `unknown`. Names in `format(… %I …)` are no longer read as tables. Fixture 04's DO block was rewritten as a static one, so it no longer passes through the unsafe rule. |
| P3-2 (P0) | `CREATE FUNCTION`/`PROCEDURE` whose body touches RLS or policies (or calls such a routine) is remembered. A later call of it in a statement or DO block makes every existing table `unknown`. An event trigger running one makes every table created after it `unknown`. |
| P3-3 (P0) | Keys are followed through `?? / || / ?:` (most powerful wins), `process.env["X"]`, `Deno.env.get`, object-literal constants, enclosing scopes and named imports from local files. Template literals are told by their first part. D-8: names with "service" and "key" count as `service_role`. |
| P3-4 (P0) | A secret client in any file a browser-side file imports directly is flagged, whatever the creating file's own context. `'use server'` files and files importing `server-only` are exempt (D-8, rule 3). Fixture 03 was restructured so its shared case is reached only through `lib/shared-data.ts`. |
| P3-5 (P1) | A workspace package whose manifest declares `@supabase/*` counts as a Supabase specifier, so browser code using its client is read. |
| P3-6 (P1) | Each `supabase/` folder is its own project and database (D-8, rule 2). Its ids are `supabase.table:<prefix>/supabase:<key>`. A file that belongs to no single project gets `unknown` tables with a reason. |
| P3-7 (P1) | Migrations that are skipped, excluded, symlinked (in both modes; `Outside.symlinks` is new) or Git LFS pointers make every table existing by then `unknown`. |
| P3-8 (P1) | Code inside `getServerSideProps`, `getStaticProps` and `getStaticPaths` is server code: its clients are never flagged, and its accesses have context `server`. |
| P3-9 (P1) | Finding refs include the chain of files the browser context came through, so compare says "no longer detected" when one of them wasn't analysed. |
| P3-10 (P2) | Compare looks only at a finding's files inside the scanned scope. |
| P3-11 (P2) | Only names a client file binds to a client are clients. |
| P3-12 (P2) | Only source-category files make edge functions; `tests/`, `_shared/` and `import_map` are not functions. |
| P3-13 (P2) | Edge function ids carry their project prefix, so they can't collide. |
| P3-14 (P2) | Titles shorten names to 200 characters. |
| P3-15 (P2) | A scoped scan leaves out invokes of functions outside the scope, and reports limitations only for files inside it. |
| P3-16 (P2) | D-8: `fail`, high only when the key ships to the browser (a literal, or an env var with a public prefix); a non-public env name is `warn`, medium, "A server key is referenced in … code", with the variable in the unknowns. Fixture 03's leak now uses `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`, so its comment is true. |
| P3-17 (P2) | D-8: a DO block that only creates or drops policies keeps `enabled`; only the policy count becomes `unknown`. |
| P3-18 (P2) | `SET search_path`/`set_config`/`RESET` and `DROP SCHEMA` are followed. Quoted identifiers are kept verbatim, `U&"…"` names decoded and Unicode letters allowed. Only top-level files of `supabase/migrations/` are migrations. `UNLOGGED` tables are no longer skipped as temporary. |
| P3-19 (P2) | An unrecognised literal has `keyEvidence: "unknown"`. |
| P3-20 (P2) | The owner decided all three rules, recorded as D-8 in `docs/DECISIONS.md`. |
| P3-21 (P2) | A test proves that a JWT key's value never reaches the snapshot. **This test passed before any change**, so it adds coverage, not a fix. Fixtures 02 and 03 list their key values in `mustNotContain`. Compare tests cover resolved versus no longer detected for the Supabase findings. The boundary cases are covered by the P3-4, P3-5, P3-6 and P3-8 tests. |
| Suspected: `require()`/`import()` clients | Confirmed and fixed: both are found. |
| Suspected: auth-helpers `supabaseKey` | Confirmed and fixed: the option is classified. |
| Suspected: LFS migrations in commit mode | Confirmed and fixed: a pointer is unreadable, so its tables are `unknown`. |
| Suspected: `rls_auto_enable` event trigger | Event triggers that touch RLS make later tables `unknown` rather than `undeclared`. That is still noise, but now it is honest. |
| Suspected: keys from another file | Confirmed and fixed (see P3-3). |
| Suspected: quadratic `addEvidence` | Relationships are kept in a Map. Not measured. |

Untested here: real Next.js and Vite builds. What ships to the bundle is inferred from naming conventions, not from
running a bundler.
