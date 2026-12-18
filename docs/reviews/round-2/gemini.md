REVIEWER: Google / Gemini
ROUND 1: no

R1: **Scope.** Yes, 2–4 weeks with AI coding agents is realistic if you guard against two hidden time sinks:
- **SQL migration parsing:** Parsing arbitrary SQL (`DO $$` blocks, schema prefixes, conditional statements) is complex. Stick to straightforward pattern matching for `ENABLE ROW LEVEL SECURITY` and `CREATE POLICY ... ON <table>`, and fall back to `unknown` on anything complex.
- **Folder-level layered map:** Automatic graph layout (positioning boxes and routing arrows without overlaps) is tricky in plain TypeScript. Render a deterministic top-down tier grid (e.g., UI → Hooks/Lib → Supabase/Data) instead of a free-form node-and-edge canvas.
- Cut nothing else; add nothing.

R2: **Compare in v0.1.** Keeping `compare` in v0.1 is the right call because spotting what an AI agent changed is your core use case. However, allowing `gitviz compare <a> <b>` to accept raw git commit SHAs creates friction: `ts-morph` expects files on disk, meaning you would have to spin up temporary `git worktree` checkouts (isolated temporary folders linked to a repo) and clean them up safely. Make `gitviz compare <snapA.json> <snapB.json>` accept **snapshot files only** in v0.1, and let `gitviz scan --commit <sha>` generate those snapshots.

R3: **Snapshot format.**
- **Stable IDs:** For anonymous call-sites like `.from('orders')`, derive `Fact.id` as `<kind>:<target>:<file>#<index>` (e.g., `supabase.table-access:orders:src/lib/api.ts#1`), where `#1` is the 1-based occurrence order *within that file*. Never put line numbers inside `Fact.id`—if an agent inserts three lines at the top of a file, line-based IDs break matching and report fake "removed + added" churn.
- **Separate `inventory`:** Keep `inventory` separate from `facts`. `inventory` is a complete file manifest needed for rename matching and line totals, whereas `facts` are semantic observations extracted from code.
- **Missing or painful to change later:**
  1. Add `untrackedIncluded: boolean` to `Snapshot.source` alongside `dirty`, since AI agents often create brand-new untracked files.
  2. Replace `"reads-table" | "writes-table"` in `Relationship.kind` with `"accesses-table"` (and store `operation?: "select" | "insert" | "update" | "delete" | "unknown"` in `data`), because chained queries (`.from('x').select()`) often wrap or obscure the verb.

R4: **Supabase checks.** The five RLS states and two Supabase findings are right. Rename `"no declaration"` to `"no-rls-in-migrations"` so users don't mistake missing SQL for proof that production RLS is off. Design for three false-positive traps:
- **Server vs. browser reachability:** *Reachability* (tracing import chains from an entry file) is essential. Treat `supabase/functions/**`, `app/api/**`, and Next.js files without `'use client'` as server roots; only flag `service_role` or `sb_secret_` keys if reachable from a browser root or an ambiguous shared module.
- **Dynamic table/key names:** Record expressions like `.from(tableName)` as `certainty: "unresolved"` in `limitations` rather than failing the scan.
- **Dashboard-configured RLS:** Always include `"RLS may be configured in the Supabase Dashboard outside migrations"` in `Finding.unknowns` whenever a table has `no-rls-in-migrations`.

R5: **Viewer.**
- **No framework:** Plain TypeScript + CSS tokens is the right choice for v0.1's mostly static tables and tier diagram. (If v0.2 adds interactive pan/zoom/filtering across views, Preact at ~4 KB is an easy upgrade.)
- **Single HTML file (~0.5 MB):** Yes—it avoids browser `file://` security restrictions (CORS) and archives cleanly next to `snapshot.json`. Subset any inlined WOFF2 fonts to Latin characters so fonts don't bloat the file past 1 MB.

R6: **Metric definitions.**
- **Line counts:** Store both physical `lines` and `codeLines` (SLOC—source lines of code excluding blank lines and comments) in `FileEntry`, and compute the JS→TS percentage from `codeLines` so verbose AI-generated comments don't skew progress.
- **Generated/types exclusion:** Exclude `.d.ts` declaration files (especially Supabase's auto-generated `database.types.ts`), `generated`, `config`, and `assets` from the TS vs. JS ratio denominator so a single generated type file doesn't make a half-JS repo appear 95% TypeScript.

R7: **Fixtures.** Five minimal repos (10–15 files each) will catch most regressions:
1. `clean-ts-supabase`: Browser uses `anon` key, edge function uses `service_role`, migrations enable RLS + policies → 0 findings.
2. `leaky-browser-key`: Browser component imports a shared helper using `service_role` and queries a table with `DISABLE ROW LEVEL SECURITY` → triggers both Supabase findings.
3. `mixed-js-ts-cycles`: Half `.js`, half `.ts`, includes `database.types.ts` and a 2-file + 3-file import loop → tests SLOC exclusion and cycle counting.
4. `unparseable-and-dynamic`: Includes a syntax-broken TS file, `import(variable)`, and `.from(variable)` → tests graceful recovery and `limitations` counts.
5. `compare-diff-pair`: Two snapshots where a file is renamed, one `.js` file converts to `.ts`, and a new unguarded `.from()` call is added → tests `compare` accuracy.

R8: **Decisions D1–D9.** The synthesis document (`02-review-round-1-synthesis.md`) was inaccessible from this environment, so I could not inspect D1–D9 directly. Based on the v0.1 spec alone, the only prior choice I would narrow is restricting `compare` to snapshot files rather than raw commit SHAs (see R2).

Top change I'd make before coding: Restrict `gitviz compare` to two `snapshot.json` files in v0.1, add `untrackedIncluded: boolean` to `Snapshot.source`, and standardize anonymous `Fact.id` keys on `<kind>:<target>:<file>#<occurrenceIndex>` instead of line numbers.
