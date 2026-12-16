# Phase 2 audit

Scope: commit range 2b13b5e..4e49e01, checked against AGENTS.md, docs/04-v0.1-spec.md (§3, §4, §6, §8) and docs/DECISIONS.md. Baseline: `npx vitest run` passes (9 files, 68 tests) and `npx tsc --noEmit -p tsconfig.json` is clean.

Reproduction conventions:
- `W=/tmp/claude-0/s/666849212187/scratchpad/audit-p2` (the code)
- `S=/tmp/claude-0/s/666849212187/scratchpad/audit-scratch-p2`
- `$S/mk.sh <dir>` runs `git init`, `git add -A` and a commit.
- `node $S/run.ts <dir> [scope]` calls `scan({dir, commit:"HEAD", scope})` from `$W/src/analyse/scan.ts` and prints the inventory (`path category status context`), the fact ids with their data, the relationship ids with certainty, the finding ids and the limitations.

All scratch repos are still under `$S`.

---

## Findings

### P2-1 · P0 · Credentials in dependency versions are stored verbatim
`src/analyse/packages.ts:167` and `:170`. The `version` string from package.json is copied into `dependency` facts, and into `framework` facts for listed packages. Git and tarball URLs often carry tokens, for example `git+https://<token>:x-oauth-basic@github.com/...` or `https://user:pass@host/...tgz`. AGENTS.md P0 says no secret value may be stored in a snapshot.

Repro:
```
mkdir $S/tok && cd $S/tok
echo '{"dependencies":{"private-lib":"git+https://ghp_FAKE…1234:x-oauth-basic@github.com/acme/private-lib.git","other":"https://user:s3cretPass@npm.example.com/other-1.0.0.tgz"}}' > package.json
$S/mk.sh . && node $S/run.ts . | grep dependency
```
- **Expected:** the userinfo part of the URL is removed or redacted (e.g. `https://***@npm.example.com/...`).
- **Actual:** `"version":"https://user:s3cretPass@npm.example.com/other-1.0.0.tgz"` and the full `ghp_…` token are in the snapshot.

### P2-2 · P1 · A small, deeply nested file crashes the whole scan
`src/analyse/parse.ts:22` (`ts.createSourceFile`) and `src/analyse/imports.ts:56-75` (the recursive `visit`). Neither is guarded, so a `RangeError: Maximum call stack size exceeded` aborts the scan with no snapshot. The spec (§4) says a code file the parser cannot read becomes `unparsed`.

Measured with `node $S/depth.ts` and `node $S/depth2.ts`:
- `[` nested 1000 deep (2 KB) breaks the parser.
- `{a:` nested 1000 deep (4 KB) breaks the parser.
- `() =>` 5000 deep breaks the parser.
- A 5000-term `"a" + "a" + …` chain (30 KB) breaks the import visitor.
- A 5000-link `.then()` chain (70 KB) breaks the import visitor.

`generated` files such as committed `dist/` bundles are parsed too (`GRAPH_CATEGORIES`), so long concatenations or chains in minified or generated code will hit this.

Repro:
```
mkdir $S/crash && cd $S/crash
node -e 'require("fs").writeFileSync("a.ts","export const x = "+"[".repeat(1000)+"]".repeat(1000)+";\n")'
$S/mk.sh . && cd $W && node src/cli.ts scan $S/crash --out $S/crash-out
```
- **Expected:** `a.ts` gets `status:"unparsed"` plus an `unparsed` limitation.
- **Actual:** `gitviz: Maximum call stack size exceeded`, exit 1. The same happens with only the 5000-term `+` chain in the repo.

### P2-3 · P1 · A package.json with a UTF-8 BOM is reported as unparsed
`src/analyse/packages.ts:146`. `JSON.parse` rejects a leading U+FEFF, but npm and Node strip it. Valid manifests saved by Windows editors therefore lose all their dependencies and frameworks, and the workspace loses its Next/Vite seeds, so contexts change.

Repro:
```
mkdir -p $S/bom/app && cd $S/bom
printf '\xef\xbb\xbf{"dependencies":{"next":"15.0.0"}}' > package.json
printf 'export default 1;\n' > app/page.tsx
$S/mk.sh . && node $S/run.ts .
```
- **Expected:** a `dependency:.:next` fact, and `app/page.tsx` → `server`.
- **Actual:** `package.json config unparsed`, `facts: []`, an `unparsed` limitation, and `app/page.tsx` → `unknown`.

TS-side BOMs (tsconfig, .ts) are handled correctly.

### P2-4 · P1 · An unreadable tsconfig/jsconfig is silent, so a lost cycle shows as "Resolved"
`src/analyse/imports.ts:160-162`. Parse errors from `ts.parseConfigFileTextToJson` are ignored and the config's status stays `ok`, with no limitation. When the aliases can't be read, alias imports become unresolved or external and the CYCLE disappears. All member files are still `ok`, so compare puts it under **Resolved**. AGENTS.md P1 forbids reporting a finding as resolved when its basis wasn't analysed.

Repro:
```
mkdir -p $S/brk/src && cd $S/brk
echo '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}' > tsconfig.json
echo 'import {b} from "@/b"; export const a=b;' > src/a.ts
echo 'import {a} from "@/a"; export const b=a;' > src/b.ts
$S/mk.sh . && V1=$(git rev-parse HEAD)
printf '{"compilerOptions":{"baseUrl":".","paths":{"@/*":[src/*]}}}\n' > tsconfig.json
$S/mk.sh . && V2=$(git rev-parse HEAD)
cd $W && node src/cli.ts compare $V1 $V2 --repo $S/brk --out $S/brk-out
```
Then read `findings.resolved` in `$S/brk-out/compare.json`.
- **Expected:** `tsconfig.json` is `unparsed` with a limitation, and the cycle is "no longer detected".
- **Actual:** `resolved: ["CYCLE:src/a.ts,src/b.ts"]`, `tsconfig.json ok`, no limitations. The compatibility banner is GREEN.

### P2-5 · P1 · `--scope` silently loses aliases, cycles and contexts that come from outside the scope
`src/analyse/scan.ts:216-225`. Only files inside the scope reach `contentOf` and `findWorkspaces`. A root `tsconfig.json`, an `extends` to `../../tsconfig.base.json`, or a workspace `package.json` above a scoped subfolder is therefore invisible. Alias imports then fall through to "external": no relationship, no limitation. The spec says to follow a relative `extends` "inside the repository", not inside the scope.

Repro 1 (lost cycle):
```
mkdir -p $S/scope2/apps/web/src/lib && cd $S/scope2
echo '{"compilerOptions":{"baseUrl":".","paths":{"@web/*":["apps/web/src/*"]}}}' > tsconfig.json
echo '{"devDependencies":{"vite":"7"}}' > apps/web/package.json
echo 'import {b} from "./b"; export const a=b;' > apps/web/src/lib/a.ts
echo 'import {a} from "@web/lib/a"; export const b=a;' > apps/web/src/lib/b.ts
$S/mk.sh .; node $S/run.ts .; node $S/run.ts . apps/web
```
- **Full scan:** `CYCLE:apps/web/src/lib/a.ts,apps/web/src/lib/b.ts`.
- **Scoped scan:** no finding, and the `b.ts → a.ts` relationship is gone without trace.

Repro 2 (lost context): in `$S/scope3`, with `apps/web/package.json` listing vite and an `apps/web/src/a.ts`, `node $S/run.ts . apps/web/src` gives `a.ts` → `unknown` instead of `browser`.

### P2-6 · P1 · `*.e2e.*` and `*.cy.*` files outside test folders are counted as application source
`src/analyse/classify.ts:44` (`TEST_NAME` covers only `test|spec`) disagrees with `src/analyse/project-files.ts:182` and spec §4, which say test files include `*.e2e.*` and `*.cy.*`. These files get `category:"source"`. As a result they produce no `test-file` fact, they get a `browser` context, they count towards the TS/JS conversion metric (a wrong number), and they are eligible for LARGE-FILE.

Repro:
```
mkdir -p $S/e2e/src && cd $S/e2e
echo '{"devDependencies":{"vite":"7"}}' > package.json
echo 'cy.visit("/");' > src/login.cy.ts
echo 'import {test} from "@playwright/test";' > src/checkout.e2e.ts
$S/mk.sh . && node $S/run.ts .
```
- **Expected:** both files are `test` with `test-file` facts typed `e2e`.
- **Actual:** `src/checkout.e2e.ts source ok browser`, `src/login.cy.ts source ok browser`, and no `test-file` facts.

### P2-7 · P1 · Inherited `paths` are resolved against the parent's folder even when the child sets `baseUrl`
`src/analyse/imports.ts:171-180`. The parent's `paths` are resolved to repo-relative targets before the child's `baseUrl` is known. TypeScript instead resolves the merged `paths` against the effective `baseUrl`. The import ends up wrongly unresolved, so a cycle through it can be missed.

Repro:
```
mkdir -p $S/ext/configs $S/ext/src/lib && cd $S/ext
echo '{"compilerOptions":{"paths":{"@lib/*":["src/lib/*"]}}}' > configs/base.json
echo '{"extends":"./configs/base.json","compilerOptions":{"baseUrl":"."}}' > tsconfig.json
echo 'export const x=1;' > src/lib/x.ts
echo 'import {x} from "@lib/x"; export const y=x;' > src/main.ts
$S/mk.sh . && node $S/run.ts .
```
- **gitviz:** `imports:src/main.ts:@lib/x unresolved`.
- **tsc** (`node $S/tsres.ts $S/ext src/main.ts @lib/x`, which uses the bundled TS module resolver): resolves to `src/lib/x.ts`.

### P2-8 · P2 · An exact `paths` key loses to a wildcard key
`src/analyse/imports.ts:179`. Keys without `*` sort last (`indexOf("*")` is -1), but TypeScript tries exact keys first.

Repro (`$S/exact`): `paths: {"@app/*":["src/app/*"], "@app/config":["src/special/config.ts"]}` with `import "@app/config"`.
- **gitviz:** `imports:src/main.ts:@app/config unresolved`.
- **tsc:** resolves to `src/special/config.ts`.

### P2-9 · P2 · A config in a one-character folder is shadowed by the root config
`src/analyse/imports.ts:100` and `:130`. `configDirs` is sorted by length only, so `"."` ties with any one-character folder. When the root config comes first in inventory order (folder name sorts after `tsconfig.json`, e.g. `w/`, `x/`, `z/`), the root config is used for files in that folder.

Repro (`$S/onechar`): a root `tsconfig.json` with `@/*`, and `w/tsconfig.json` with `~/*`. `w/src/main.ts` imports `~/util`.
- **Actual:** no relationship at all (silently external).
- The same repo with the folder renamed to `ww/` (`$S/twochar`) gives `imports:ww/src/main.ts:ww/src/util.ts resolved`.

### P2-10 · P2 · An `extends` array and `${configDir}` are ignored
`src/analyse/imports.ts:165`. `extends: ["../../tsconfig.base.json"]` (TS ≥ 5.0) and `"paths": {"@/*": ["${configDir}/src/*"]}` (TS ≥ 5.5, common in shared monorepo bases) are both dropped.

Repro (`$S/cfgdir`): gitviz gives `rels: []`. tsc (`node $S/tsres.ts $S/cfgdir/apps/web src/m.ts @/u`) resolves to `apps/web/src/u.ts`.

### P2-11 · P2 · A too-large or binary package.json is relabelled `unparsed` and counted twice
`src/analyse/scan.ts:228` and `src/analyse/packages.ts:143-150`. A manifest that was never read (`too-large`) or is `binary` is fed to `JSON.parse("")`, fails, and then has its status overwritten to `unparsed`. It appears in both the `too-large` and `unparsed` limitations. That contradicts §3.1: `too-large` means "not read".

Repro (`$S/bigpkg2`): a 1.1 MB root `package.json`, plus `apps/web/package.json` containing a NUL byte.
- **Actual:** both are `config unparsed`, `too-large` count is 1, `unparsed` count is 2.
- **Expected:** they stay `too-large` / `binary` and are not added to `unparsed`.

### P2-12 · P2 · Quadratic time on hostile but within-cap input
Two places:
- `src/analyse/packages.ts:152-156`: `lineOfKey` scans every line for every dependency. A package.json with 8000 deps (199 KB) takes 6.1 s. One with 40,000 deps (1.03 MB, under the 1 MiB cap) took **172 s** (`$S/pk8000`, `$S/bigpkg`).
- `src/analyse/graph.ts:214`: `evidence.some(...)` per import. A file with 70,000 copies of `import "./b";` (980 KB) takes 5.6 s; 20,000 copies take 0.5 s (`$S/quad`).

Expected: roughly linear time, e.g. one pass that builds a key→line map, and a Set of lines.

### P2-13 · P2 · Missing stylesheets and asset imports with query suffixes appear in the graph as unresolved
`src/analyse/imports.ts:136-144`. The spec says imports of stylesheets, images and JSON are not part of the graph. In practice only *existing* non-code files are dropped. A missing `./gone.css`, or Vite-style `./logo.svg?react` and `./x.ts?raw`, each produce an `unresolved` `imports` relationship.

Repro: `$S/q`, `node $S/run.ts .` gives `imports:src/a.ts:./gone.css unresolved`, `…:./logo.svg?react unresolved` and `…:./x.ts?raw unresolved`.

### P2-14 · P2 · A trailing-slash specifier doesn't resolve
`src/analyse/imports.ts:105` and `:143`. `posix.normalize` keeps the trailing `/`, so the index probe becomes `src/lib//index.ts`.

Repro (`$S/misc`): `import "./lib/";` with an existing `src/lib/index.ts` gives `imports:src/a.ts:./lib/ unresolved`. Node and TS both resolve it.

### P2-15 · P2 · A `.d.ts` sibling hides the runtime `.js` file, so real cycles are missed
`src/analyse/imports.ts:83` and `:142`. The extension order (`.ts, .tsx, .d.ts, .js…`, the same order the spec gives) sends `./b` to `b.d.ts` when `b.js` and `b.d.ts` sit side by side, which is common in JS packages that ship types. The graph, contexts and cycles are meant to be runtime, so the eager cycle `a.js ↔ b.js` is missed. A `.d.ts` file also receives a context. Separately, `./types.js` → `types.d.ts` is never tried.

Repro (`$S/dts`): gives `imports:src/a.js:src/b.d.ts`, and no `CYCLE:src/a.js,src/b.js`.

Recommendation: for the runtime graph, prefer the runtime file and use `.d.ts` only when no runtime file exists. Update spec §4 to match.

### P2-16 · P2 · Inline type-only imports count as runtime imports and create false cycles
`src/analyse/imports.ts:58` and `:60`. Only `import type` and `export type` are skipped. `import { type T } from "./t"` and `export { type U } from "./u"` are kept. Under default TS emit these are erased. Under `verbatimModuleSyntax` the import is kept as `import {} from`. The spec flatly says "type-only imports are left out", so code and spec disagree, and the case is ambiguous.

Repro (`$S/q`): gives `CYCLE:src/a.ts,src/t.ts,src/u.ts`, where `t.ts` and `u.ts` are reached only through inline-type imports. The spec should state the rule; a reasonable one is to treat an import whose specifiers are all `type` as type-only unless the nearest tsconfig sets `verbatimModuleSyntax`.

### P2-17 · P2 · Alias-looking specifiers with no matching config vanish without trace
`src/analyse/imports.ts:126`. `@/x` and `~/x` are not valid package names. When the alias lives only in `vite.config.ts`, in `tsconfig.app.json` (the Vite template), or in a config gitviz can't read (P2-4, P2-5, P2-9, P2-10), the import becomes "external". It gets no relationship and no limitation, so the graph quietly under-reports.

Suggestion: treat specifiers that can't be package names (`@/`, `~/`, `#…` without a package.json `imports` entry), or names that are not declared dependencies, as `unresolved` or as a limitation.

### P2-18 · P2 · CYCLE evidence includes lazy `import()` edges
`src/analyse/rules.ts:245`. The relationships are filtered only by "both ends inside the group", so a lazy edge between members is listed as cycle evidence. That contradicts "counting eager imports only".

Repro (`$S/lazy`, `node $S/cyc.ts .`): `relationshipIds` includes `imports:c.ts:b.ts`, which is the `import("./b")` on line 2, and the evidence includes `c.ts:2`.

### P2-19 · P2 · Dependency names that exist on `Object.prototype` become frameworks
`src/analyse/packages.ts:168`. `FRAMEWORKS[name]` looks up inherited properties.

Repro (`$S/proto`): dependencies `constructor`, `toString` and `__proto__` each produce a `framework:.:<name>` fact. Use `Object.hasOwn` or a `Map`.

### P2-20 · P2 · Dependency evidence line is the first textual match, not the dependency entry
`src/analyse/packages.ts:154`. With a `peerDependencies` block before `dependencies` (`$S/peer`), `dependency:.:react` points at line 4 (the peer entry) instead of line 7. A dependency called `name` would point at the `"name":` line.

### P2-21 · P2 · Test-fixture data takes part in the graph and the findings
`src/analyse/parse.ts:12`. `GRAPH_CATEGORIES` includes `test`, and `test` covers test data (e.g. `test/fixtures/**`), which spec §4 treats as "test data" elsewhere. Scanning this repository (`node src/cli.ts scan $W --out $S/self`) reports `CYCLE:test/fixtures/06-import-graph/files/src/a.ts,…/b.ts`, an `unparsed` limitation and two `dynamic-import` limitations. All of them come from fixture data, not from gitviz's own code. The spec should say whether fixture data feeds cycles and limitations.

### P2-22 · P2 · Ruleset version not bumped
`src/version.ts:3`. `RULESET_VERSION` is still `"1"`. Phase 2 changes how `context` is worked out (from always `unknown` to computed) and adds facts and findings. The file's own comment says to bump it "when a fact, metric or finding is worked out differently". In practice the new `largeFileLines` key changes `configHash`, so compare goes amber anyway, but the version doesn't say why.

### P2-23 · P2 · Docs that are untrue after this phase
- `README.md:10` still says "Status: phase 1 of 5 in progress".
- Spec §3.3 says `test-file` has `runner?` and the deploy kinds have `provider?`. The schema (`src/schema.ts:48-51`) requires `runner: string | null` and a required `provider` on `deploy.ci`.
- In CLI `compare`, `--large-file-lines` is silently ignored for sides given as snapshot files (`src/cli.ts:107-108`). Neither the usage text nor the spec says so.
- Spec §4's context table was rewritten (a new `edge` row and new rules) with no DECISIONS entry. That is probably fine under D-6, but noted.

### P2-24 · P2 · Test gaps (tests weaker than their names suggest)
- `test/fixture-06-import-graph.test.ts:57-60` checks facts with `toMatchObject` on a subset, and contexts on a subset. There is no "must not" list for facts, so a spurious `deploy.ci`, `test-file` or `framework` fact would pass. AGENTS.md asks every fixture's `expected.json` to include what must not be reported.
- Fixture 07: spec §6 lists "a dependency change" (react 18.3.1 → 19.2.0 is in v1/v2). Phase 2 now produces dependency facts, but `expected.json` and the test don't assert the change.
- `test/fixture-08-hostile.test.ts:31-32`: `outside.json` is never created, so the "extends outside the repo" case can't fail even if the guard were removed. Safety actually comes from the in-memory `contentOf`.
- Not covered anywhere:
  - `import x = require()`, `export * from`, jsconfig and baseUrl-only resolution, `.mjs`→`.mts`
  - the LARGE-FILE boundary: exactly 400 lines must not be flagged
  - `client-only`, and the rule that server+edge counts as `server`
  - BOMs, deep nesting, `--scope` with phase 2 facts, and tsconfig parse errors

---

## Checked and OK
- **Suite:** 68 tests pass and tsc is clean. The CLI scan of a fixture-06 copy prints the expected summary, and `--large-file-lines 0` / `abc` are rejected with exit 2.
- **No execution, no network:** the phase 2 modules (`parse`, `imports`, `graph`, `context`, `packages`, `project-files`, `rules`, `workspaces`) use no `fs`, `child_process` or `ts.sys`. Parsing is `ts.createSourceFile` / `parseConfigFileTextToJson` on in-memory text only. Config-category JS/TS (`vite.config.js`) is never parsed, and the fixture 08 marker stays absent.
- **No reads outside the scan root:** every read goes through `contentOf`, a map of gathered (in-scope, non-symlink, under-cap) files. `..` in relative imports, in `paths` targets and in `extends` can only produce a membership miss, giving `unresolved` or empty. Symlinked configs are skipped by phase 1.
- **No secret values beyond P2-1:** env-example, Docker, compose and CI facts store paths only. Test runner detection stores only the runner name.
- **Import extraction:** static `import`, `export … from`, `export *`, `import = require`, literal `require` (eager), and literal / no-substitution-template `import()` (lazy) all work. `import type`, `export type` and `import type = require` are skipped. `typeof import()` type nodes are ignored. Non-literal `import()`/`require()` gives `imports:<from>:<dynamic>`, unresolved, plus one `dynamic-import` limitation per file.
- **Resolution:** extension probing, `index.*`, `.js`→`.ts/.tsx` and `.mjs`→`.mts`, and an escape above the root → unresolved all work. jsconfig `baseUrl`-only resolution works. tsconfig wins over jsconfig in the same folder. Comments and trailing commas in tsconfig are fine. An `extends` self-loop terminates (depth cap). A tsconfig with a BOM parses.
- **Cycles:** iterative Tarjan (no recursion), with lazy-only loops excluded (fixture 06 main↔lazy). The id is `CYCLE:` plus sorted members, and self-imports are handled.
- **Contexts:** match spec §4 across the context.test scenarios and my own. Markers are fixed, tests are neither seeds nor carriers, `supabase/functions/**` is edge, browser+edge gives shared, and `src/app` / `src/pages` work under Next. CRLF and a BOM before `'use client'` work.
- **Dependencies and frameworks:** a runtime dependency wins over a dev one of the same name, frameworks are tracked per workspace, the nearest workspace wins, and a non-JSON manifest becomes `unparsed` without crashing.
- **Project facts:** Docker, compose, CI (5 providers), `.env.*.example` and test-file typing behave as specified. Vendored, generated and test-data copies are skipped.
- **LARGE-FILE:** uses `>` the threshold, covers source `ts/tsx/js/jsx` (including `.mjs/.cts` via language), and the threshold is in `configHash`.
- **Ids:** contain no line numbers. A comment inserted above the imports leaves every relationship and finding id unchanged.
- **Sorting:** facts, relationships and findings are sorted by id. Evidence is sorted by line, and limitation examples are sorted.
- **Determinism:** two commit scans are byte-identical apart from `scannedAt`, and a working-tree scan equals the commit scan for a clean tree.
- **Fixture 06 `expected.json`:** the resolved and unresolved lists, cycles, LARGE-FILE (401 lines), limitations and the listed facts and contexts are all correct for the fixture as written.

---

## Fixes (recorded by Claude after the audit)

Every finding has a regression test in `test/audit-phase-2.test.ts`, named after it. All 24 of the tests for P2-1 to
P2-23 failed before the fixes and pass after them. The P2-24 tests cover behaviour that already worked, so they passed
from the start; that finding was about missing coverage.

| Finding | Fix |
|---|---|
| P2-1 (P0) | `redactVersion` in `packages.ts` replaces a URL's user part and query string with `***` before a version reaches a fact. |
| P2-2 | `parse.ts` catches the parser's `RangeError` and marks the file `unparsed`. `extractImports` walks the tree with an explicit stack, so it has no recursion. |
| P2-3 | A leading byte-order mark is stripped before `JSON.parse`. |
| P2-4 | A tsconfig/jsconfig that fails to parse, or whose `extends` can't be found or read, is `unparsed` with a limitation. When a finding disappears, compare also requires the nearest tsconfig/jsconfig and package.json above each of its files to be `ok` in B; otherwise the finding is "no longer detected". |
| P2-5 | The gather step exposes the repository's out-of-scope files for on-demand reads (same symlink and size rules). A scoped scan uses the manifests and configs above its scope for workspaces, frameworks, declared packages and aliases. It reports facts only for manifests inside the scope. |
| P2-6 | `TEST_NAME` covers `.e2e.` and `.cy.`. |
| P2-7 | Config options are merged first, then resolved: `paths` against the effective `baseUrl`, or against the config that declares them when there is none. |
| P2-8 | Exact `paths` keys sort before wildcards, then by longest prefix. |
| P2-9 | Config folders are sorted by depth, with the root always last. |
| P2-10 | `extends` may be an array, and `${configDir}` is substituted with the governing config's folder. |
| P2-11 | Manifests that are not `ok` are skipped, and a status is only changed from `ok` to `unparsed`. |
| P2-12 | Key lines come from one linear pass over the JSON. Evidence de-duplication uses a Set. |
| P2-13 | Asset extensions and `?` loader queries are left out of the graph, whether or not the file exists. |
| P2-14 | A trailing `/` resolves to the folder's index. |
| P2-15 | Runtime extensions are tried before `.d.ts`, and `.js` maps to `.d.ts` last. `.d.ts` targets get no context and take no part in cycles. |
| P2-16 | Imports and re-exports whose every name is inline `type` are type-only, unless the governing tsconfig sets `verbatimModuleSyntax`. |
| P2-17 | `@/`, `~/` and `#` specifiers, and bare packages the workspace doesn't declare, are `unresolved`. Builtins, URL-like specifiers, Deno edge functions and workspaces without a manifest are external. |
| P2-18 | CYCLE evidence keeps only eager edges between members. |
| P2-19 | `FRAMEWORKS` is a `Map`, and fields are read with `Object.hasOwn`. |
| P2-20 | The evidence line is the key's line inside its own dependency block. |
| P2-21 | Test data (test files under `fixtures/`, `__fixtures__/`, `testdata/`, `test-data/`) is not parsed and gives no test-file facts. `__fixtures__` is now a test folder. |
| P2-22 | `RULESET_VERSION` is now `"2"`. |
| P2-23 | README status updated. Spec §3.3 table corrected. Spec §4 notes that `--large-file-lines` applies only to sides scanned from commits. The context-table change is detection detail, not an owner decision, so it has no DECISIONS entry. |
| P2-24 | Fixture 06 asserts the exact list of fact ids (must-not). Fixture 07 asserts the react 18.3.1 → 19.2.0 change. Fixture 08 now creates a real config and source file outside the repo, extends and aliases into it, and checks that the tsconfig is `unparsed` and the imports unresolved. New tests cover `import = require`, `export *`, jsconfig `baseUrl`, `.mjs`→`.mts`, the exact 400-line boundary, `client-only`, and server+edge→server. |

Spec §4 and §5 were updated to describe all of the above.
