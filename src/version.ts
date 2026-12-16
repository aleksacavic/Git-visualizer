// The three versions a snapshot carries (spec §3.1). Bump SCHEMA_VERSION when the snapshot's shape changes,
// RULESET_VERSION when a fact, metric or finding is worked out differently, ANALYSER_VERSION with every release.
export const SCHEMA_VERSION = 1 as const;
// 2: phase 2 (contexts, import graph, project facts, CYCLE, LARGE-FILE). 3: phase 3 (Supabase facts, SB-KEY-BROWSER,
// SB-RLS-BROWSER). 4: phase 5 (RLS routines in pg_dump baselines, the read budget's order, the tooling category,
// Expo / React Native contexts, imports of the repository's own workspace packages).
export const RULESET_VERSION = "4";
export const ANALYSER_VERSION = "0.1.0";
