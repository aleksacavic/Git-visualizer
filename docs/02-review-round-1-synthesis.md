# Review round 1: synthesis

> Input: `01-brainstorm-handover.md`, reviewed by **Gemini** (self-identified "Gemini / Google AI") and **Codex**
> (self-identified "Codex / GPT-6"). Synthesised by Claude, 2026-12-16.
> The reviews are kept verbatim in `docs/reviews/round-1/`.
>
> Market facts the reviewers cite (prices, the CodeSee acquisition, Supabase's newer key formats, licences) were **not
> independently re-checked** for this synthesis. Treat them as the reviewers' claims until verified.

---

## 1. One-line verdict

Both reviewers say **build it, but smaller**:
- a local, deterministic, personal tool for TS/JS + Supabase;
- no hosting, no AI and no audience presentations yet;
- open source later if the owner keeps using it, and no SaaS now.

The main thing they disagree on is whether **Compare** belongs in the first version.

---

## 2. Where both reviewers agree (adopt)

| # | Agreement | Effect on the plan |
|---|---|---|
| A1 | **Personal use first.** Validate repeated use before anything commercial. | D7 confirmed. |
| A2 | **Deterministic facts first, AI later.** The most important decision in the document. | D4 confirmed. AI moves to v0.3. |
| A3 | **TS/JS + Supabase only.** Depth beats breadth, and opinionated checks are the value. | D5 confirmed. |
| A4 | **Local CLI + offline static HTML report.** No hosting, accounts, GitHub sign-in, zip upload or desktop app. | Q1 settled. |
| A5 | **Reuse AST tooling; don't hand-write parsers.** Use the TypeScript compiler API or ts-morph, and evaluate dependency-cruiser or Madge for import graphs. Use simple file checks only for Dockerfiles, CI, migrations and test filenames. | Q2 settled. |
| A6 | **The MVP was too big.** Cut the plain-language view, AI, zip, cloning from URLs and the plug-in architecture. | Section 6 below. |
| A7 | **No single "production-ready" score.** Use separate evidence-based checks with pass / warn / fail / unknown / not applicable. Base them on Twelve-Factor + OpenSSF Scorecard (Codex adds OWASP ASVS). | Q5 settled. |
| A8 | **Beware the hairball.** A force-directed graph of every file is useless. Use a layered architecture diagram (UI → API/hooks → edge functions → tables) and a treemap. Reveal detail on demand: app → module → file → line. | Q6 settled. |
| A9 | **Stamp snapshots with versions** (`analyserVersion`, plus a ruleset version), so a new rule doesn't look like a code regression. | D1 modified. |
| A10 | **Security of the analyser:** never execute repo code (including project config files that are themselves JS), don't follow symlinks out of the repo, cap file sizes and counts, and escape everything rendered into HTML. | Q10 settled. |
| A11 | **"Three audiences" is not a moat.** Anyone can add a layman toggle. The defensible parts are accurate Supabase understanding and meaningful change tracking. | M4 settled. |
| A12 | **The biggest risk is one-time use:** "a beautiful report opened once", or "why wouldn't I just ask Claude Code?". The tool must fit into the agent workflow. | M5 settled. Drives the D8 workflow below. |
| A13 | **Open source later (MIT or Apache-2.0), not SaaS now.** A local open-source tool also solves "do I trust you with my code". | M3/M6 settled for now. |
| A14 | **Monorepos:** detect workspaces (`workspaces`, pnpm, Turborepo, Nx). v0.1 just lets the owner pick a directory. | Q9 settled. |
| A15 | **Reuse the design tokens; don't polish the UI before the data is right.** Codex warns that a consumer design system may be too airy for dense tables. | D6 done: tokens copied (`design-system/README.md`). Information density is decided per screen. |

---

## 3. Where they differ, and my recommendation

| # | Topic | Gemini | Codex | Recommendation |
|---|---|---|---|---|
| X1 | **Compare in v0.1?** | Cut snapshot diffing for now; it's over-scoping. | Make Compare central from day one; it's the reason to come back. | **Codex.** Compare is the recurring-use feature both reviewers' biggest risk calls for (A12). If the snapshot is plain JSON, a first diff (files added/removed, JS→TS progress, new dependencies, new edge functions and tables, new findings) is cheap. Rename detection and the green/amber/red compatibility check can come later. |
| X2 | **Views** | Technical only; drop the plain-language view until v1.0. | Four views eventually (Overview, Architecture, Compare, Presentation), with **Overview** as the landing page. | **Both, staged.** v0.1 = Overview (landing) + Compare, and Overview links into detail tables. Architecture deepens in v0.2; Presentation comes in v0.4. |
| X3 | **Client calls `supabase.from()` directly** | Flag it as a red flag. | It's legitimate Supabase architecture when RLS is right. Classify it, don't condemn it, and give RLS a five-state status (policies detected / enabled with no policy / disabled / no declaration / unknown). | **Codex.** A tool that cries wolf gets ignored. Report direct access as a *fact*; raise a *finding* only when it combines with missing RLS or a privileged key in browser code. |
| X4 | **Snapshot shape** | Keep it flat and simple. | Separate facts, relationships, findings and limitations; add `rulesetVersion` and `configurationHash`. | **Codex's structure, Gemini's restraint.** Four top-level arrays plus versions; no plug-in registry. The `limitations` array is cheap and builds trust. |
| X5 | **How the map stays fresh** | A git post-commit hook, or expose the map over MCP so agents read it. | An agent-friendly CLI (`gitviz scan`, `gitviz compare main~20 main`) plus a ritual: take a baseline before an agent session, then compare after. | **Both, staged.** v0.1: a CLI that agents can run, plus a short documented "before/after an agent session" routine. v0.2: an optional git hook. Later: an MCP output (Gemini's idea), so agents read the map before writing code. |
| X6 | **What goes to the AI** (v0.3) | Only the compact JSON snapshot, never source. | Snapshot by default; source excerpts only when explicitly opted in, with a preview of what will be sent; reject citations that don't exist. | **Codex**, with Gemini's default. Facts-only is the default; excerpts are opt-in with a preview. |
| X7 | **Commercial outlook** | Don't commercialise. Open-source the CLI if the owner still uses it after 30 days. | Same, but **agencies** (client handover and monthly reports) are the strongest revenue hypothesis, at 60% confidence. | **Gemini's path, with Codex's hypothesis noted.** Nothing commercial until the validation in §7 passes; then talk to agencies. |
| X8 | **Git history (contributors, hotspots, timeline)** | Not discussed. | Excluded from v0.1. | **Agree with Codex.** It's ironic given the repo's name, but history is the "fancy presentation" layer, not the core question. It returns in v0.2–v0.4. |

---

## 4. Good ideas only one reviewer raised (adopt unless noted)

From **Codex**:
- **Uncertainty report:** how many files were examined, excluded, unparseable, with dynamic imports unresolved or relationships uncertain. *Adopt in v0.1.*
- **Exact metric definitions:** "91% TypeScript" must say files, lines or bytes, with tests, generated code, config and `.d.ts` counted separately. *Adopt in v0.1.*
- **Evidence viewer:** every finding links to file:line, with a confidence level and what is unknown. *Adopt in v0.1 for findings; there are few in v0.1 anyway.*
- **Owner corrections file:** mark folders as generated, JS as intentional, a choice as deliberate. These are kept apart from the generated analysis. *v0.2.*
- **Owner-maintained project description** (purpose, capabilities, approved claims), which the Presentation view will need. *v0.4.*
- **Business-capability map** (subscription management → UI, server, tables, Stripe, tests). *Promising but hard to automate; v0.3+, owner-confirmed.*
- **Declared vs observed architecture ("drift").** *v0.2+.*
- **Benchmark fixture repos** with expected results (Vite, Next server/client, mixed TS/JS, monorepo, renames). *Adopt from the start as the test strategy.*
- **Private vs shareable reports:** hiding a section with CSS still ships its data inside the file. *v0.4, but keep it in mind for the snapshot design.*
- **Validation protocol** (§7 below). *Adopt.*

From **Gemini**:
- **AI-spaghetti metrics:** god files over 400 lines, circular imports, duplicate helpers across folders, swallowed `try/catch`. *v0.1: file size and circular imports (cheap). The rest in v0.2.*
- **Database map:** tables, foreign keys and RLS status, next to the code that touches each table. *v0.2. This is the Supabase signature view.*
- **Concrete Supabase detection recipes** (service-role key reachable from front-end entry points; `CREATE TABLE` vs `ENABLE ROW LEVEL SECURITY` + `CREATE POLICY`; `supabase/functions/*` vs `.functions.invoke()`; SQL functions vs `.rpc()`). *Use as the v0.1/v0.2 spec. Codex adds that the newer `sb_publishable_` / `sb_secret_` keys must be supported alongside the legacy `anon` / `service_role` keys.*
- **knip** for unused files, dependencies and exports. *v0.2.*

---

## 5. Revised decisions (v2, proposed)

- **D1:** an immutable snapshot JSON containing `schemaVersion`, `analyserVersion`, `rulesetVersion`, `commitSha` (or "working tree"), `scope`, `facts[]`, `relationships[]`, `findings[]` and `limitations[]`. Findings can be recomputed from stored facts when the rules change.
- **D2:** views are **Overview** (landing) and **Compare** in v0.1; **Architecture** in v0.2; **Presentation** in v0.4.
- **D3:** input is a **local repo**, at a commit or the working tree. No URL cloning, zip upload or GitHub sign-in in v0.1.
- **D4:** deterministic only in v0.1. AI comes in v0.3: facts-only by default, every claim cites a fact ID, and citations that don't exist are rejected.
- **D5:** TS/JS + Supabase only.
- **D6:** **done.** Costing-model's 3-layer token CSS has been copied into `design-system/`, to be pruned with its own "every token used" test once the viewer exists.
- **D7:** personal use first. Run the §7 validation before any public or commercial step.
- **D8 (new):** **fit into the agent workflow.** The CLI is designed to be run by Claude Code or Codex, and the documented routine is: baseline → agent session → compare.
- **D9 (new):** **findings are facts first, judgements second.** Direct client DB access is a fact; it becomes a finding only with corroborating evidence. Every check can return "unknown".

---

## 6. Revised v0.1: "What's inside my app, and what changed?"

**In:**
- A CLI with three commands:
  - `scan <dir> [--commit <sha>]` → `snapshot.json` + `report.html`;
  - `compare <a> <b>` (two snapshot files or two commits) → a compare report;
  - `open`.
- Inventory, with explicit metric definitions: source / tests / generated / config / assets; **TS vs JS by files and lines, plus a list of the JS files remaining**.
- Test inventory: file count, split unit/e2e by convention, folders with no tests.
- Framework and direct dependencies (from `package.json`).
- Basic Supabase inventory:
  - where clients are created and which key type each uses;
  - `.from()` tables;
  - edge functions and their callers;
  - `.rpc()` calls;
  - RLS state per table from migrations, using the five states.
- Docker, CI and env-example detection.
- Import graph, used to count circular imports and to show a **folder-level** layered map. No file hairball.
- Large-file list.
- The uncertainty report.
- Evidence links (file:line) on every finding.
- An offline HTML report built on the design tokens.

**Out (moved later):** URL cloning, auth, hosting, AI, Presentation view, plain-language view, zip/Docker input, git-history charts, hotspots, readiness score, MCP, git hook, PDF export, plug-in system, desktop app.

**Proposed stack** (Codex's suggestion; the owner to confirm the viewer choice):
- TypeScript on Node;
- ts-morph or the TS compiler API;
- Zod for the snapshot schema;
- a small CLI library;
- Vitest with fixture repos;
- a viewer built with Vite into one self-contained HTML file.

For the viewer framework, Codex suggests React. The token CSS works with anything: Costing-model is vanilla TS, Steerly is React.

---

## 7. Validation before going public (from Codex, adopted)

Before scanning anything, the owner answers these from memory for 3 real projects, without an agent:

1. How many JS application files remain?
2. Which external services does it depend on?
3. How many apps and deployable functions are there?
4. Which parts talk to Supabase?
5. What changed in the last agent session?
6. Which parts do you understand least?
7. What should be done next?

Then compare those answers with the report. Use the tool for 10 real agent sessions. It passes if:
- the owner opens the report after at least 7 of the 10 sessions without being prompted;
- it produces 3 or more discoveries the owner didn't know about;
- the owner can explain the architecture to someone else using the report;
- false alarms are rare enough that findings still get read.

---

## 8. Do we need a review round 2?

**Recommendation: no full round.** The reviewers converged on almost everything, and the differences (§3) are judgement calls the owner can make now. Better uses of the reviewers from here on:

- a **short targeted check** of §6 (v0.1 scope) and D1 (snapshot shape), if the owner wants a second opinion before code is written;
- **independent code review** of the first real PRs.

## 9. Decisions needed from the owner

1. Is **Compare in v0.1** (X1)? Recommended: yes.
2. **Viewer:** React or vanilla TypeScript? Recommended: Preact/React only if the viewer grows interactive; vanilla TS + Vite is enough for a static report.
3. A **targeted round 2** on §6 + D1, or proceed to building?
4. The **working name** can wait (Codex lists RepoLens, Code Atlas, Project X-Ray and others; availability unverified). The repo stays `Git-visualizer` for now.
