# Phase 5 audit

Range: `db0e5d0..HEAD` (134c3f8, ea5086d, f237231, ee75e9e, c034eda). I read AGENTS.md, the spec, DECISIONS.md (D-9 to D-11), every changed source file and the tests that changed. At HEAD, `npm test` passes (259 tests) and `npm run typecheck` is clean. Every experiment below ran through the real `scan`/`buildMap`/`renderMap`/`readMigrations` on throwaway repos, with `TMPDIR` set to the scratch folder `/tmp/claude-0/s/666849212187/scratchpad/audit5/`. I edited nothing in the repository.

---

### P5-1 · high · A service_role client in `scripts/`, `tools/` or `docs/` that app code imports is no longer reported (SB-KEY-BROWSER missed)
**Where:** `src/analyse/classify.ts:126-127`, together with `src/analyse/supabase.ts:59` (only `source` files are analysed) and `src/analyse/parse.ts:13` (`tooling` is not parsed).

**What is wrong:** the `tooling` category is decided by path alone. If application code imports such a file, the file is bundled into the app. But gitviz never parses it and never looks at it for Supabase clients, so a service-role key created there is not seen. The import itself is still resolved. The tooling file also picks up the importer's context. Both break spec §4, which says tooling is not in "the import graph, contexts … or the Supabase calls".

**Input (confirmed):** Vite app.
- `scripts/admin.ts`: `import { createClient } from "@supabase/supabase-js"; export const admin = createClient("https://x.supabase.co", import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY);`
- `src/main.ts`: `import { admin } from "../scripts/admin"; export const rows = () => admin.from("notes").select();`

Result: no SB-KEY-BROWSER finding and no `supabase.client` fact. `scripts/admin.ts` is `tooling` with context `browser`. There is a relationship `imports:src/main.ts:scripts/admin.ts`, and the table access drops to `inferred`. Put the same file at `lib/admin.ts` and the result is `SB-KEY-BROWSER: fail`.

**Fix:** a tooling-path file that application code reaches through a runtime import is application code. Re-categorise it as `source` (or analyse it as source) after the graph is built, or leave the tooling category only to files no application file imports. Add a test with exactly this input, and one showing a tooling file stays out of the graph and contexts when nothing imports it.

### P5-2 · medium · "N calls, M unnamed" on the RPC box counts files and (file, function) pairs, not calls
**Where:** `src/report/map.ts:114-119` and `:138-141`; `src/analyse/supabase.ts:137-138` (one `calls-rpc:<file>:<dynamic>` relationship per file).

**What is wrong:** every `.rpc(x)` in a file whose name gitviz can't read collapses into one relationship, so "unnamed" is really the number of files with at least one. "calls" is the number of relationships, so repeated calls to one function from one file count once. The spec (§7: "says how many there were (`29 calls, 5 unnamed`)") and the commit message both present these as call counts. That is a wrong number under AGENTS P1.

**Input (confirmed):** one file with `db.rpc(RPC.a)`, `db.rpc(RPC.b)`, `db.rpc(RPC.c)` and `db.rpc("lit")` twice. The box says `2 calls, 1 unnamed`; the truth is 5 calls, 3 unnamed. The phase-5 test has a single call, so it can't catch this.

**Fix:** count evidence lines (one per call site), or label the numbers for what they count ("2 files, 1 with unnamed calls"). Add a test with several calls in one file.

### P5-3 · medium · `CREATE MATERIALIZED VIEW` is treated as "not a call", but it runs its query during the migration
**Where:** `src/analyse/sql.ts:175` (`NOT_A_CALL` includes `MATERIALIZED`). Spec §4 copies the same claim: "nor is a policy or view that refers to it (it runs at query time, not in the migration)".

**What is wrong:** a materialized view is filled when it is created (unless it says `WITH NO DATA`), so any function in its query runs inside the migration. A function that changes RLS and is called this way leaves the table's RLS reported as known.

**Input (confirmed):**
```sql
CREATE TABLE public.t (id int);
ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.open_up() RETURNS int LANGUAGE plpgsql AS $$ BEGIN ALTER TABLE public.t DISABLE ROW LEVEL SECURITY; RETURN 1; END $$;
CREATE MATERIALIZED VIEW public.mv AS SELECT public.open_up() AS x;
```
Result: `public.t` is `enabled: "yes"` with no unknowns. It should be `unknown`.

**Fix:** drop `MATERIALIZED` from `NOT_A_CALL`, or keep it only for `… WITH NO DATA`. Also correct the spec sentence. A later `REFRESH MATERIALIZED VIEW` runs the function as well; treating it as a call to the routines its view names would be the careful choice.

### P5-4 · medium · Workspace-package `exports`: only the first condition is tried, and patterns and `null` don't follow Node's rules
**Where:** `src/analyse/imports.ts:94-134` (`exportTarget`, `packageTargets`).

**What is wrong:**
1. `exportTarget` returns the first condition present, in `CONDITIONS` order, without checking that its file exists. In the common internal-package shape `{ ".": { "import": "./dist/index.js", "types": "./src/index.ts" } }`, it returns only `dist` (not in the repository), so the package becomes "external" and its `src/` files stay `unknown` and off the map. That is the very problem ee75e9e set out to fix. The code comment ("types last, as the files it names may be the source itself") suggests a fallback was meant. The branch without `exports` does fall back (`main: dist/index.js, types: src/index.ts` resolves to `src`), so the two branches disagree.
2. Subpath patterns are tried in key order, taking the first match. Node uses the most specific (longest-prefix) key.
3. A `null` target (an excluded subpath) is skipped and the next pattern is used, where Node would refuse.

**Input (confirmed):** `packages/ui/package.json` has
`exports: { ".": { import: "./dist/index.js", types: "./src/index.ts" }, "./*": "./src/*.ts", "./icons/*": "./src/icons/*.tsx", "./internal/*": null }`.
- `@acme/ui` does not resolve.
- `@acme/ui/icons/a` tries `./src/icons/a.ts`, finds nothing and does not resolve (the file is `.tsx`).
- `@acme/ui/internal/z` resolves to `src/internal/z.ts`, which Node would refuse.
- Result: `packages/ui/src/index.ts` and `icons/a.tsx` stay `unknown`.

**Fix:** have `exportTarget` return every candidate, in order, and let the resolver take the first one that exists, as the no-`exports` branch does. Pick the most specific pattern key. Treat `null` as "not exported". Add tests for each case. If the fallback is wanted, the spec sentence "an entry that isn't in the repository leaves it a package" needs rewording.

### P5-5 · low · Arrows overlap when 14 or more leave one side of a box; dense maps silently drop counts
**Where:** `src/report/map.ts:354` (ports spaced `(NODE_H − 2·PAD)/(n+1)` and rounded) and `:375` (lane spacing shrinks to `(GAP_X − 2·margin)/(lanes−1)`).

**What is wrong:** the spec (§7) says "no arrow runs … along another, and no count covers a box or another count". On one box side, ports fall under 2 px apart from about 14 arrows: 46 px boxes, 8 px padding. Their horizontal stubs then lie on top of each other. Lanes collapse the same way when a gap is very crowded. When no free spot exists, a count pill is silently left out, while the spec says each arrow has its count on it.

**Input (confirmed with `test/helpers/map-geometry.ts`):**
- One browser box linked to 9 tables and 5 shared boxes (14 links): `mapProblems` reports 1 overlap. With 30 links: 34 overlaps.
- 9 browser boxes × 9 tables plus 9 × 9 imports: 324 problems, and 3 of 162 arrows have no count.

The crowded test (60 random edges) never fans many arrows out of one box, and it doesn't assert that every line has a count.

**Fix:** let a box grow, or merge ports by kind, when a side has more arrows than fit at the minimum spacing. Put a floor on lane spacing and widen the gap when needed. Add a fan-out case and an "every line has a count" check to `test/map-layout.test.ts`.

### P5-6 · low · Monorepo box labels can collide, and the rule applies to folders that aren't workspaces
**Where:** `src/report/map.ts:33-52` (`folderOf`, `shortName`).

**What is wrong:** `shortName` removes `src`, so `apps/web/lib` and `apps/web/src/lib` both show as `web/lib`. Only the hover title tells them apart, and the connection table shows labels only. The rule also fires on any top-level `apps/`, `packages/`, `services/` or `libs/` folder, whether or not it holds a workspace. In a single-package repo, `services/payments/stripe/x.ts` becomes a box labelled `payments/stripe`, losing `services/` and going one level deeper than the spec's "two levels deep".

**Input (confirmed):** `apps/web/src/main.ts` imports both `../lib/b` and `./lib/a`. Result: two browser boxes, both labelled `web/lib`.

**Fix:** keep `src` in the label when dropping it would make two labels equal (or label them `web/src/lib`), and use the column-depth rule only for folders that really are workspaces, as the spec says.

### P5-7 · low · The read budget favours code, SQL and JSON by language only, so build output, vendored files and data JSON can still crowd out app code and migrations
**Where:** `src/analyse/files.ts:80-100` (`analysed`, `withinBudget`).

**What is wrong:** generated `dist/`, `.min.js`, test data and big data JSON (`public/data/*.json`) rank equal to `src/` and `supabase/migrations/`, then in path order. The failure from phase 5 (path order spending the budget) comes back with these files in place of screenshots. The spec's promise ("so a folder of screenshots can't crowd out the code") holds only for non-code files.

**Input (confirmed, `maxTotalBytes: 100_000`):** `dist/assets/index-abc.js` (99,930 B), `package.json`, `src/app.ts`, `supabase/migrations/1.sql`. Result: `src/app.ts` and the migration are `too-large`, and the tables' RLS becomes unknown.

**Fix:** rank by what gitviz actually analyses. Put migrations, manifests, configs and `source` code first, then generated, vendored and test data, then the rest. `categoryOf(path, null)` is available at that point.

### P5-8 · low · Hostile `exports`: work grows with imports × export keys, with no cache
**Where:** `src/analyse/imports.ts:115-134` (`Object.keys` and `Object.entries(map)` rebuilt and scanned for every import specifier).

**Input (confirmed):** a workspace package whose `package.json` (under the 1 MB cap) has 30,000 `"./kN/*"` keys.
| Imports from `src/main.ts` | Scan time |
|---|---|
| 0 | 0.2 s |
| 500 | 10 s |
| 2,000 | 34 s |

Deep nesting is handled: 200,000 nested `[` scan fine thanks to the depth limit of 8, and cycles can't occur in parsed JSON.

**Fix:** precompute each package's exports once (exact keys in a map, patterns sorted by specificity) and cache results per (package, subpath).

### P5-9 · low (suspected) · Expo / React Native seeding catches server files and mixed workspaces
**Where:** `src/analyse/context.ts:106`.

**What is wrong:**
- Expo Router server middleware (`app/+middleware.ts`, Expo SDK 54) runs on the server, but it gets `browser`. I confirmed gitviz's output; I did not confirm Expo's own behaviour here.
- A workspace that declares both `next` and `react-native` (Solito/Tamagui-style Next apps; even a `devDependencies` entry counts) seeds every file outside `app/` and `pages/` as `browser`. Server-only helpers there become `shared`, and a service-role client in them would raise SB-KEY-BROWSER.

**Fix:** treat `+middleware.*` like `+api.*`, and apply the Expo rule only when the workspace doesn't also declare `next` (or apply it only to runtime dependencies).

### P5-10 · low · `withoutComments` can remove real code after an `E'\''` escape or inside nested dollar quotes
**Where:** `src/analyse/sql.ts:178-200`.

**What is wrong:** it pairs quotes without knowing about backslash escapes or `$tag$` strings, so a `--` it believes is outside a string removes the rest of the line. This only matters for crafted or unusual code: it can hide RLS DDL in a function body, never add any.

**Input (confirmed):** body `x := E'\'--'; ALTER TABLE public.t DISABLE ROW LEVEL SECURITY; RETURN 1;` followed by `SELECT public.open_up();`. Result: `public.t` stays `enabled: "yes"`.

**Fix:** strip comments with the same scanner `splitStatements` uses (E-strings and dollar quotes included), or only remove comments that splitting a body confirms.

### P5-11 · low · Where "tooling" applies differs from the spec, and tooling now overrides test and config
**Where:** `src/analyse/classify.ts:126`.

**What is wrong:**
- Spec and D-11 say "at the root of the repository or of a workspace". gitviz's own workspaces are any folder with a `package.json`, but the code only knows `apps|packages|services|libs/<x>/`. So `mobile/scripts/build.ts`, in a `mobile/` workspace, stays `source` and can still raise LARGE-FILE.
- The tooling check runs before the test and config checks. So `scripts/__tests__/x.test.ts` is no longer a test (it drops out of the test facts), and `docs/vite.config.ts` is no longer config. Neither is documented.

**Fix:** use the workspace list (or say exactly which folders count in the spec), and decide and document how tooling ranks against test and config.

### P5-12 · low · Text left untrue by the change
- `src/report/report.ts:142`: the report's own TS-share definition reads "leaving out .d.ts, generated, vendored, test and config files"; tooling is missing. Spec §4 and D-11 now exclude tooling.
- `src/version.ts:5`: the ruleset-4 comment lists RLS routines, tooling and Expo. It leaves out the read-budget order (ea5086d) and workspace-package imports (ee75e9e), which also change snapshots.
- `src/report/map.ts:436`: the aria-label still says "from browser to Supabase"; the first tier is now "App UI".

### P5-13 · low · A second manifest parser, with its own rules
**Where:** `src/analyse/scan.ts:106-116`.

**What is wrong:** every `package.json` is parsed a third time: `packages.ts` owns this, and `supabasePackages` already re-parses. That is an AGENTS P2 second copy. It also differs from the owner: it doesn't skip manifests whose status isn't `ok`, and on a name clash it keeps the first folder in path order. So an `examples/ui-copy/package.json` named `@acme/ui` would shadow `packages/ui`.

**Fix:** have `packageFacts` return each workspace's parsed manifest (and name) and use that here. Only treat a clash as resolvable when one folder is a declared workspace, or leave clashing names unresolved.

---

## Checked and found fine
- **Safety:** workspace-package resolution and `exports` targets are only looked up in in-memory path sets, nothing is read from disk, and `tryBase` refuses `../`. Absolute and `..` targets can't leave the root. No new process, network call or file read was added. The new `withinBudget` keeps `O_NOFOLLOW` reads and the per-file cap.
- **HTML:** the map's new SVG (titles, labels, `marker-start`, `markerUnits`, two-way labels) goes through the `html` escaper. Paths hold only numbers. `expectSafe` now renders a page with a map, and it passes.
- **Secrets:** P3-21 (a JWT value never reaches the snapshot) still holds after moving to `bin/`. No secret value is added anywhere.
- **RLS routines:** comments and the bare word "policy" no longer count. `ALTER`, `COMMENT ON`, `GRANT`, `REVOKE` and `DROP FUNCTION`, policies and plain views are not calls. Real RLS or policy DDL, including `format('CREATE POLICY …')` and `EXECUTE 'ALTER TABLE … DISABLE ROW LEVEL SECURITY'`, is still caught. DO blocks that drop policies in a loop still make the policy count unknown. The phase-5 SQL tests fail without the fix.
- **Read budget:** it is deterministic, handles commit and working-tree modes (sparse entries included) the same way, and still fills in later smaller files after skipping a big one. The budget test fails on the old code.
- **Expo:** contexts in a plain Expo app (`browser`, `+api` → `server`, the edge marker still wins), and SB-KEY-BROWSER applies there.
- **Tooling, when nothing imports it:** kept out of the TS share, the JS files remaining, LARGE-FILE, parsing, Supabase calls and the map. `src/tools/` and `apps/docs/` stay application code. The `Category` enum, spec type, report wording and `RULESET_VERSION` were all updated.
- **Workspace packages:** the cases in the test resolve correctly (`exports` with conditions and a subpath, `main` only, a `dist/` entry staying a package). Deeply nested `exports` doesn't crash.
- **Map routing:** paths are only straight runs and quarter turns. No run goes through a box. Two-way links share one line. Fixtures 03, 05, 06 and random crowded maps of up to about 80 edges come out clean. The layout is deterministic.
- **Docs:** DECISIONS D-10 and D-11 are recorded verbatim. No private repository's names, paths or tables appear in the tests or docs. Apart from P5-3, P5-4, P5-6, P5-11 and P5-12, the spec matches the code.
- **Checks:** `npm test` (259 passed) and `npm run typecheck` are clean.

Pre-existing, outside this range, noted only: `gatherWorkingTree` reads every sparse-checkout (skip-worktree) blob with `readBlobs` before any size check, so one huge sparse entry is read in full even though it is then marked too-large.

---

## Fixes (2026-12-16)

Each fix has a test in `test/audit-phase-5.test.ts` (the sparse read in `test/audit-phase-5-sparse.test.ts`) that failed
before it. 274 tests pass; `npm run typecheck` is clean.

| Finding | Fix |
|---|---|
| P5-1 | After the import graph is built, a tooling file that application (or generated) code imports becomes `source`, and so does what it imports in turn, until nothing new is reached; those files are then parsed and analysed like the rest. A tooling file nothing in the application imports stays outside the graph and contexts. |
| P5-2 | The RPC box counts call sites (one evidence line each), named and unnamed: one file with five calls, three unnamed, reads `5 calls, 3 unnamed`. |
| P5-3 | `CREATE MATERIALIZED VIEW` is a call unless it ends `WITH NO DATA`. The spec says so, and that `REFRESH MATERIALIZED VIEW` is not followed back to its view's routines (left as a stated gap). |
| P5-4 | `exports` is compiled once per package: exact subpaths, then patterns from the most specific (Node's order); `null` means not exported. Every condition present is a candidate, in a fixed order, and the first that names a file in the repository wins, as in the no-`exports` branch. |
| P5-5 | A box grows when one side has more arrows than fit a step apart; a gap widens when it needs more lanes (lanes stay a step apart). Ports sit on a grid, the left sides half a step off the right sides, so stubs in one gap never meet. The fan-outs of 14 and 30 and the 9×9×2 case are clean, with a count on every line; the crowded-map test now also checks every line has its count. |
| P5-6 | Map folders follow real workspaces (folders below the root with a `package.json`), not folder names; `services/payments/stripe` in a single-package repo is `services/payments` again. Clashing labels keep `src/`, then show the whole path. |
| P5-7 | The read budget ranks the project's own analysed files (source, config, tests, tooling, not test data) first, then other analysed files (build output, vendored, test data), then the rest. |
| P5-8 | Exports are compiled once per package and each (package, subpath) is resolved once. 500 imports against 30,000 patterns: the whole scan takes about 0.5 s, was about 10 s. |
| P5-9 | `+middleware.*` is server code in an Expo workspace; the Expo / React Native rule doesn't apply in a workspace that also declares Next.js. |
| P5-10 | A routine body's comments are removed by the migration scanner itself (E-strings, nested dollar quotes), recursively; a body it can't finish is kept whole (which can add a reason, never hide one). |
| P5-11 | Tooling applies at the root of any workspace (any folder with its own `package.json`, read from the file list), and after the test and config checks, so tests and config under `scripts/`, `tools/` or `docs/` keep their category. Spec updated. |
| P5-12 | The report's TS-share definition names tooling; the ruleset-4 note lists the read budget and workspace packages; the map's aria-label says "from the app's UI to Supabase". |
| P5-13 | `packageFacts` returns each parsed manifest (only those it read: status `ok`); workspace packages and Supabase workspace packages both use it, so the extra parsers are gone. A name two folders share resolves to neither. |
| Noted, pre-existing | Sparse-checkout entries are read from git only when they are within the caps and budget. |
