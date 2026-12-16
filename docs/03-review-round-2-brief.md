# Git Visualizer: review round 2 (short, targeted)

> **Status:** planning. No product code yet. **Round 2 of 2.**
> Round 1 (Gemini, Codex) has been folded into a revised plan:
> [`02-review-round-1-synthesis.md`](https://github.com/aleksacavic/Git-visualizer/blob/claude/brave-heisenberg-dyhhjm/docs/02-review-round-1-synthesis.md).
> This round checks only **the v0.1 scope and the snapshot format** before code is written. Please don't reopen the
> settled questions (product direction, market, open source vs SaaS) unless you think something is seriously wrong.

## Instructions for reviewers

1. The first line of your response must be: `REVIEWER: <product> / <model and version>`. The second line: `ROUND 1: yes / no` (did you review round 1?).
2. **Keep it short: at most about 1,200 words.** Answer by number (R1–R8). "Agree, nothing to add" is a valid answer.
3. Be concrete: name the field, the command or the check you would change, and why.
4. The owner is a novice in architecture, so explain any jargon in one line.

---

## Context in five lines

- **Who it's for:** a solo builder who ships TS/JS + Supabase apps through AI coding agents and has lost their mental map of their own code.
- **v0.1 question:** "What's inside my app, and what changed since I last looked?"
- **How it works:** a local CLI scans a local git repo (no execution of repo code, no network, no AI) and writes `snapshot.json` plus an offline HTML report.
- **What it's for:** taking a baseline before an AI agent session, then comparing after.
- **Design tokens:** already chosen (a three-layer CSS token system copied from the owner's Costing-model project).

## The v0.1 scope under review

**Commands**

```bash
gitviz scan <dir> [--commit <sha>]   # → snapshot.json + report.html (default: working tree)
gitviz compare <a> <b>               # a, b = snapshot files or commits → compare.html
gitviz open                          # open the latest report
```

**What a scan reports:**

- **Inventory**, split into source / tests / generated / config / assets. TS vs JS is given by both files and lines, with the list of JS files remaining.
- **Tests:** test files, split into unit and e2e by naming convention, plus folders that have no tests.
- **Dependencies:** frameworks and direct dependencies, from `package.json`.
- **Supabase basics:**
  - where clients are created, and which key type each uses (`anon` / `service_role` / `sb_publishable_` / `sb_secret_`);
  - `.from('table')` calls;
  - edge functions (`supabase/functions/*`) and the `.functions.invoke()` calls that reach them;
  - `.rpc()` calls;
  - RLS state per table, read from migrations, in five states: *policies detected / enabled with no policies / explicitly disabled / no declaration / unknown*.
- **Deploy and config:** Dockerfile, compose, CI workflows, `.env.example`.
- **Code structure:** an import graph, used only to count circular imports and to draw a *folder-level* layered map (no all-files network graph); a list of large files.
- **Uncertainty report:** counts of files excluded, unparseable files, unresolved dynamic imports and uncertain relationships.
- **Evidence:** every finding links to the files and lines behind it.

**Comparing two scans** shows files added, removed and renamed; JS→TS progress; dependencies added, removed or upgraded; new or removed edge functions, tables and RPCs; RLS state changes; findings that are new, resolved or no longer detected; and a warning when the two snapshots were made by different analyser or ruleset versions.

**Findings in v0.1** (deliberately few):

- service-role or secret key reachable from browser code;
- a table that the browser accesses, where RLS is disabled or undeclared;
- circular imports;
- very large files.

Direct browser access to Supabase on its own is recorded as a **fact**, not a finding, because it is legitimate when RLS is right.

**Out of v0.1:** AI, hosting/auth, cloning from a URL, zip upload, git-history charts, hotspots, readiness scores, the presentation and plain-language views, MCP, git hooks, PDF export, plug-ins.

**Proposed stack:**

- TypeScript on Node, with ts-morph (an easier wrapper round the TypeScript compiler) for parsing;
- Zod (a schema validation library) for the snapshot format;
- Vitest plus small fixture repos with expected results;
- a Vite-built single-file HTML viewer, with fonts and scripts inlined so it works offline, written in **TypeScript with no UI framework** (the owner's default, matching Costing-model, which uses the same tokens with plain TS).

## The snapshot format under review (draft)

```ts
type Snapshot = {
  schemaVersion: "1";
  analyser: { version: string; rulesetVersion: string };
  source: {
    repoName: string;
    commitSha: string | null;   // null = working tree
    dirty: boolean;             // uncommitted changes included?
    scope: string;              // sub-directory scanned, "." = whole repo
    configHash: string;         // hash of exclusions/options, so compare can warn on scope change
    scannedAt: string;          // ISO time; ignored by compare
  };
  inventory: FileEntry[];       // one per file: path, category, language, lines, bytes, contentHash
  facts: Fact[];                // things observed in code/config
  relationships: Relationship[];// edges between things (imports, invokes, reads-table, calls-rpc)
  findings: Finding[];          // judgements; recomputable from facts + ruleset
  limitations: Limitation[];    // what the analyser could not see or resolve
};

type Evidence = { file: string; line?: number; endLine?: number };

type Fact = {
  id: string;                   // STABLE: derived from kind + identifying key (e.g. "supabase.table:orders"),
                                // never a running number, so compare can match facts across snapshots
  kind: "framework" | "dependency" | "supabase.client" | "supabase.table" | "supabase.edge-function"
      | "supabase.rpc" | "supabase.table-access" | "deploy.docker" | "deploy.ci" | "env.example" | "test-file";
  data: Record<string, unknown>;
  evidence: Evidence[];
};

type Relationship = {
  id: string; kind: "imports" | "invokes" | "reads-table" | "writes-table" | "calls-rpc";
  from: string; to: string;     // fact ids or file paths
  certainty: "resolved" | "inferred" | "unresolved";
  evidence: Evidence[];
};

type Finding = {
  id: string; ruleId: string;
  status: "pass" | "warn" | "fail" | "unknown" | "not-applicable";
  confidence: "high" | "medium" | "low";
  title: string;
  factIds: string[];            // must point at existing facts
  unknowns: string[];           // what would change the verdict, e.g. "deployed RLS may differ from migrations"
};

type Limitation = { kind: "excluded" | "unparsed" | "dynamic-import" | "unresolved-call" | "too-large"; count: number; examples: string[] };
```

---

## Questions

- **R1. Scope.** Is this v0.1 small enough for one person working with agents to finish in about 2–4 weeks and still be useful? What exactly would you cut or add?
- **R2. Compare in v0.1.** Round 1 split on this: Gemini said defer it, Codex said it's central. We've decided to include it. Do you see a reason that's a mistake?
- **R3. Snapshot format.**
  - Are the stable IDs workable? How would you derive them for things with no natural name, such as an anonymous `.from()` call?
  - Should `inventory` be separate from `facts`, as drafted?
  - Is anything missing that Compare will need, or anything that will be painful to change later?
- **R4. Supabase checks.**
  - Are the five RLS states and the two Supabase findings right?
  - Which false-positive traps should we design for? For example: service-role keys are legitimate in edge functions and server code; Next.js server vs client components; a shared module imported from both sides; RLS enabled in the dashboard but not in migrations.
- **R5. Viewer.**
  - The default is TypeScript with no framework, for a mostly static single-file offline report with a few interactive tables and a layered diagram. Would a framework (React, Preact, Svelte) clearly pay off, now or when the drill-down Architecture view arrives in v0.2? Argue only if yes.
  - Is a single self-contained HTML file (fonts inlined, roughly 0.5 MB) the right output?
- **R6. Metric definitions.** How should "lines" be counted (physical lines, or non-blank non-comment lines), and how should `.d.ts`, generated files and vendored code be treated so that "X% TypeScript" means something?
- **R7. Fixtures.** What is the smallest set of fixture repos that would catch most regressions? List them.
- **R8. Anything else in decisions D1–D9** (in the synthesis doc) that you would still overturn before code starts? One line each, or "none".

## Response template

```
REVIEWER: <product> / <model and version>
ROUND 1: yes / no

R1: ...
R2: ...
R3: ...
R4: ...
R5: ...
R6: ...
R7: ...
R8: ...

Top change I'd make before coding: ...
```
