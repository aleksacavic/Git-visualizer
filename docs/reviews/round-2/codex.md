REVIEWER: Codex / GPT-6  
ROUND 1: yes

# Git Visualizer — Round 2 review

I have reviewed the revised brief and the linked Round 1 synthesis. The direction is sound. My remaining concerns relate primarily to snapshot identity, comparison accuracy and the amount of Supabase analysis expected in v0.1.

## R1. Scope

**Slightly too ambitious for 2–4 weeks.** Achievable with coding agents if the owner accepts limited detection capabilities and avoids spending the first fortnight polishing visualisations.

### Keep in v0.1

- Local repository and working-directory scanning.
- Commit-specific scanning.
- Inventory, language distribution and conversion list.
- Dependency and framework identification.
- Test inventory.
- Basic Supabase detection.
- Snapshot comparison.
- Offline HTML report.
- Evidence and uncertainty reporting.

### Simplify

| Feature | v0.1 recommendation |
|---|---|
| RLS analysis | Recognise straightforward migration declarations. Return unknown for complex SQL. |
| Browser reachability | Support explicitly recognised framework conventions. Avoid claiming complete detection. |
| Circular imports | Detect resolved local import cycles only. |
| Architecture map | Folder-level relationships with limited depth. |
| Test classification | Add an `unknown` category. |
| Large files | Configurable threshold with a documented default. |

### Add

```bash
gitviz scan . --out ./baseline
gitviz scan . --out ./after
gitviz compare ./baseline/snapshot.json ./after/snapshot.json
```

Without an explicit output location, the second scan could overwrite the baseline.

Automatically exclude Gitviz's own generated outputs from subsequent scans.

## R2. Compare in v0.1

**Strongly agree. Keep it.**

The baseline → agent session → comparison workflow is the most compelling reason to use this product repeatedly.

However, separate simple comparison from sophisticated interpretation.

**Required initially**

- Added, removed and modified files.
- Exact-content renames.
- Language distribution changes.
- Direct dependency changes.
- Supabase inventory changes.
- Findings differences.

**Defer**

- Complex rename detection.
- Automatic recognition of heavily rewritten JS→TS conversions.
- Semantic explanations of architectural changes.
- Cross-version snapshot migration.

A finding disappearing because its underlying file could no longer be analysed must never be presented as resolved.

## R3. Snapshot format

The proposed structure is good. I would make five changes before implementation.

### 1. Improve repository identity

Repository names are insufficient. Two unrelated projects can both be named `frontend`.

```ts
source: {
  repoId: string;
  repoName: string;
  mode: "commit" | "working-tree";
  commitSha: string | null;
  baseCommitSha: string | null;
  dirty: boolean;
  includesUntracked: boolean;
  scope: string;
  configHash: string;
  scannedAt: string;
}
```

`baseCommitSha` identifies the commit underlying an uncommitted working directory.

Use a persistent local project identifier, with Git metadata supporting identification across clones.

### 2. Retain separate inventory

**Agree with the proposed separation.**

Inventory describes files. Facts describe things discovered inside those files. Relationships describe connections between them.

Combining everything would unnecessarily complicate queries.

### 3. Define stable IDs carefully

Use natural identifiers wherever possible.

```text
supabase.table:public.orders
supabase.edge-function:create-checkout
dependency:apps/web:react
```

For anonymous calls, derive identity from the following inputs.

```text
relative file path
+ enclosing function
+ operation
+ resolved target
+ occurrence discriminator
```

Use a deterministic hash of those values.

Never use line numbers as the primary identifier. Adding a comment would otherwise create artificial changes.

Accept that some anonymous calls cannot be reliably matched after substantial refactoring.

### 4. Replace untyped fact data

This is my strongest schema objection.

```ts
data: Record<string, unknown>
```

This sacrifices much of TypeScript's value.

Use a discriminated union — a structure where the `kind` field determines which data fields are valid.

```ts
type TableFact = {
  id: string;
  kind: "supabase.table";
  data: {
    schema: string;
    name: string;
    rls: RlsState;
  };
  evidence: Evidence[];
};
```

Create equivalent Zod schemas for each supported fact type.

### 5. Improve findings and relationships

Findings should support evidence beyond facts.

```ts
relationshipIds: string[];
filePaths: string[];
evidence: Evidence[];
```

A circular import involves relationships, while a large-file finding involves inventory.

Also permit unresolved relationships to have a null destination.

```ts
to: string | null;
```

Add a typed distinction between file references and fact references to prevent ambiguous identifiers.

## R4. Supabase checks

The five states are sensible for display, but I would store RLS activation and policy presence separately.

```ts
type RlsState = {
  enabled: "yes" | "no" | "undeclared" | "unknown";
  policyCount: number | null;
  source: "migrations";
};
```

A table can have policies defined while RLS remains disabled. A single five-state field can conceal this distinction.

### False-positive prevention

| Situation | Expected treatment |
|---|---|
| Privileged key in an edge function | Legitimate server-side usage |
| Privileged key in server-only module | No browser exposure finding |
| Shared module | Investigate execution context |
| Environment variable name only | Inferred classification |
| Missing RLS declarations | Unknown deployed protection |
| RLS enabled without policies | Potentially intentional deny-by-default behaviour |
| Policies present | No automatic security approval |
| Dynamic table name | Unresolved relationship |

Also distinguish database access from storage access. Both can involve `.from()` calls.

Record confirmed browser exposure separately from suspected exposure. Never store credential values.

## R5. Viewer

**Agree with plain TypeScript.**

React, Preact and Svelte provide insufficient additional value for the proposed v0.1 viewer.

Keep rendering responsibilities separate from analysis and comparison logic. That preserves the option to introduce a framework later.

A single self-contained HTML file is an excellent output format.

The proposed 0.5 MB should be a target for the viewer shell. Total size will depend on repository inventory and evidence.

- No external fonts or scripts.
- No runtime network requests.
- Safe rendering of repository-derived text.
- No embedded credentials.
- Functional offline operation through `file://`.

## R6. Metric definitions

Use physical lines initially. They are straightforward, reproducible and inexpensive to count.

Report both file-based and line-based percentages.

```text
TS percentage =
TS application source lines
÷ (TS + JS application source lines)
× 100
```

| File category | Include in conversion metric? |
|---|---|
| `.ts`, `.tsx`, `.mts`, `.cts` | Yes |
| `.js`, `.jsx`, `.mjs`, `.cjs` | Yes |
| `.d.ts`, `.d.mts`, `.d.cts` | No |
| Generated files | No |
| Vendored third-party code | No |
| Tests | Separate metric |
| Configuration | Separate metric |

Count an empty file as zero lines and avoid adding a phantom line for a trailing newline.

The primary progress indicator should remain **eligible JavaScript files remaining**.

## R7. Fixtures

A fixture is a small controlled example project with known expected results.

I would start with eight.

| Fixture | Validates |
|---|---|
| 01 — Mixed TS/JS | Counts, percentages, declarations and exclusions |
| 02 — React/Vite | Browser context and ordinary Supabase access |
| 03 — Next.js | Client/server boundaries and shared modules |
| 04 — Supabase migrations | RLS changes, policies, tables and RPCs |
| 05 — Edge functions | Function discovery, invocation and legitimate elevated access |
| 06 — Import graph | Cycles, aliases, dynamic imports and unresolved modules |
| 07 — Two-version repository | Renames, conversions, dependencies and finding transitions |
| 08 — Hostile/incomplete repository | Unsafe paths, oversized files, malformed source and HTML escaping |

Each should include expected snapshot results and assertions for things that must **not** be reported.

## R8. Decisions D1–D9

| Decision | Verdict |
|---|---|
| D1 — Immutable snapshots | Agree with R3 amendments |
| D2 — View roadmap | Agree |
| D3 — Local repository | Agree |
| D4 — Deterministic first | Agree |
| D5 — TS/JS and Supabase | Agree |
| D6 — Design tokens | Agree |
| D7 — Personal validation | Agree |
| D8 — Agent workflow | Strongly agree |
| D9 — Facts before judgements | Strongly agree |

None require overturning.

---

## Top change I'd make before coding

**Finalise the snapshot schema and comparison behaviour together, then write the fixture repositories before building the viewer.**

The first successful milestone should be two controlled repository scans producing predictable snapshots and an accurate comparison.

Once that works, the rest of the application has a trustworthy foundation.

**Verdict — proceed to implementation. No third review round needed.**
