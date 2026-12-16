# Git Visualizer: brainstorm handover and request for review

> **Status:** exploration only. No code exists yet. This document captures a brainstorm between the project owner and Claude so other AI agents (Codex, ChatGPT, Gemini, and others) can review it. We want them to challenge it, research it and add to it before anything gets built.
>
> **Date:** 2026-12-16 · **Round:** 1 of review

---

## 0. Instructions for reviewers (read this first)

1. **Identify yourself on the very first line of your response**, in exactly this form:

   ```
   REVIEWER: <product> / <model name and version, if you know it>. Examples: "REVIEWER: Codex / GPT-5.x", "REVIEWER: Gemini / 3.x Pro", "REVIEWER: ChatGPT / ..."
   ```

   The owner will paste every review back into one conversation, so each one must say clearly where it came from.
2. **Argue.** The owner explicitly wants pushback. Say what is wrong, naive, over-scoped or missing. Don't just agree.
3. **Research where asked**, especially Section 8 (market, existing tools, open source vs commercial). Name real products and projects. **Mark anything you are unsure of as unverified.** Don't invent tools, prices or features.
4. Use the **response template in Section 10** so the reviews can be compared side by side.
5. The owner describes themselves as a novice in software architecture. Explain any jargon you introduce in one line.

---

## 1. Who and why

- **Owner:** a solo builder who ships projects mostly through AI coding agents (Claude Code, Codex). They typically use TypeScript/JavaScript front ends, often on Supabase (Postgres, Row Level Security, edge functions). They describe themselves as new to system architecture.
- **Core pain:** with agentic coding the owner rarely opens the code, so they have **lost their mental map of their own projects**. They don't want to keep asking agents "what's in here?", and they want a clear, visual answer instead.
- **Secondary uses:** presenting a project to other people, both technical ones (architects, CTOs, technical incubators) and non-technical ones (customers, investors, some incubators).
- **Commercial intent:** none at first. The tool is for themselves. They're open to it becoming a public, open-source or commercial product if there's a real need (see Section 8).

---

## 2. What the owner asked for (paraphrased from a voice conversation)

1. "A git visualizer that reads a repo and makes a fancy presentation." Later they clarified that "git" means **the way in**: you give it a git/GitHub link and it reads the code there.
2. **Two views, both visually stunning.** They should be simple where simple is needed, and include network-style graphs where they help:
   - **Technical / architect view.** The kind of deep analysis a senior architect would want, for example:
     - The architectural stack: front end, back end, edge functions, APIs, third-party services.
     - How the front end talks to the back end. Are there **elevated / privileged calls** to the database (for example, a Supabase service-role key used from client code)? Is there a **middle layer** controlling flow between the database, the framework and the front end, or does the client call the DB directly?
     - **TypeScript vs JavaScript:** percentages, and *which files* are still JS (a conversion to-do list).
     - **Testing:** how much there is and how it's split (unit, integration, e2e, by folder).
     - **Portability / deployment readiness:** Docker, Kubernetes, CI/CD and so on.
     - "Everything else a proper senior architect would want to see, because I'll forget something."
   - **Plain-language view** for customers or less technical incubators: the same project in layman's terms.
3. **Personal overview.** File counts, distribution, what's in which language, what needs converting, all shown nicely. The owner says this is really the main reason to build it.
4. **Snapshots and comparison.** Take a snapshot now, take another later (for example "latest main"), and get **a Compare tab showing the delta** between them.
5. **Other ways in** besides a git link (zip upload, Docker image?). Concern: a user could upload two unrelated projects and compare them, which would be meaningless. How do we prevent that?
6. **Commercial question:** is there a need, does it already exist, and should it be open source or commercial?

---

## 3. What Claude said in the brainstorm (positions taken)

| # | Position | Reasoning |
|---|----------|-----------|
| P1 | **Most of the requested facts come from the current code, not from git history.** The product is really a *codebase analyser* that uses git as (a) the access route and (b) a history layer. | TS/JS split, tests, service-role usage, Docker and layering all live in the files at one commit. History adds churn, hotspots, contributors, timelines and "what changed". |
| P2 | **One analysis underneath, several views on top.** Don't build two products. | Both views draw on the same facts, so they can't contradict each other. The architect view zooms in; the plain-language view zooms out. |
| P3 | **A deterministic core plus an AI interpretation layer on top.** | Facts (file counts, languages, dependencies, test files, Docker presence, import graph) are computed deterministically and give the same result on every run. The AI then reads those facts plus selected code excerpts and writes the interpretation ("your client calls the DB directly with no middle layer"). |
| P4 | **Every AI claim must cite its evidence** (a fact ID or file:line), with a confidence level. | That makes the AI checkable instead of trusted blindly. A readiness verdict such as "production-ready" is a judgement, so be honest about uncertainty. |
| P5 | **Git link as the primary input. Zip upload or a local CLI as fallbacks.** | Dockerfiles, k8s manifests, CI configs and Supabase migrations are just files in the repo, so the input method doesn't change the analysis. A local CLI also answers "do I trust you with my code?". |
| P6 | **Private repos need GitHub sign-in** (ideally a read-only GitHub App) and a clear "we don't keep your code" story. | Most real startup repos are private. |
| P7 | **Snapshots are tied to a commit SHA.** Comparing two snapshots of the same repo is trivial and trustworthy. | It also makes the "what changed since I last looked" use case nearly free. |
| P8 | **For zips: don't try to guarantee sameness, make mistakes hard.** Snapshots live inside a named *project*. On upload, run a fingerprint check (package name in package.json, git remote if `.git` is included, % of overlapping file paths). If overlap is low, **warn** ("these look like different projects, compare anyway?") rather than block. | This is a good argument for git being the main route. |
| P9 | **The personal view should show deltas and to-dos, not just a snapshot.** | "12 files still JS", "this folder has no tests", "new edge function since last snapshot". |
| P10 | **Partially overlapping tools exist** (see Section 8). The unusual angle is *one analysis told to an architect, to a non-technical audience and to the owner themselves*. | Build it for yourself first. If it really helps you, that's evidence it might help others. |

---

## 4. Proposed convergence (tentative decisions, please challenge)

- **D1. Product shape:** a repo analyser that produces an immutable **snapshot** (a deterministic, schema-versioned JSON of facts with evidence references), rendered by multiple **views**.
- **D2. Views:**
  - (a) **Technical view**, which includes the owner's personal map and to-dos.
  - (b) **Plain-language view.**
  - (c) **Compare view** (snapshot A vs snapshot B).
- **D3. Input:** git first (local path or URL, pinned to a commit SHA). Zip is a later fallback.
- **D4. Deterministic first; AI later.** The AI layer only adds narrative on top of facts and must cite them.
- **D5. Build for the owner's own stack first** (TypeScript/JavaScript, React/Next/Vite-type front ends, Supabase). Generalise later.
- **D6. A clean design-token CSS layer from day one** (fonts, spacing, colour, radii, motion), adopted from one of the owner's existing projects. That's being assessed separately.
- **D7. Personal use first.** Commercial decisions come later, informed by Section 8.

---

## 5. Draft architecture (for critique, not final)

```
 ┌───────────┐   ┌──────────────┐   ┌─────────────────────────┐   ┌──────────────┐
 │  Acquire  │ → │  Inventory   │ → │  Extractors (plug-ins)  │ → │   Snapshot   │
 │ git clone │   │ files, langs │   │ deps, framework, supa-  │   │ JSON (facts  │
 │ @ SHA /   │   │ LOC, sizes   │   │ base, edge fns, API     │   │ + evidence   │
 │ zip / dir │   │ ignore rules │   │ routes, tests, docker,  │   │ + schema ver)│
 └───────────┘   └──────────────┘   │ CI, env/secrets, import │   └──────┬───────┘
                                    │ graph, git history      │          │
                                    └─────────────────────────┘          ▼
                    ┌─────────────────┐   ┌───────────────────┐   ┌──────────────┐
                    │ Views: Tech /   │ ← │ AI narrative      │ ← │ Rules engine │
                    │ Plain / Compare │   │ (optional, cites  │   │ findings w/  │
                    │ (static web UI) │   │  finding IDs)     │   │ severity+evid│
                    └─────────────────┘   └───────────────────┘   └──────────────┘
```

Example extractor outputs (illustrative):

- `languages`: `{ ts: { files: 212, loc: 18_400 }, js: { files: 14, loc: 1_900, list: [...] } }`
- `supabase.clientServiceRoleUsage`: `[{ file: "src/lib/admin.ts", line: 12, severity: "high" }]`
- `supabase.directTableAccessFromClient`: count plus locations (`supabase.from('x')` in UI components)
- `edgeFunctions`: `[{ name, path, invokedFrom: [...] }]`
- `tests`: `{ files: 41, byKind: { unit: 30, e2e: 11 }, untestedFolders: [...] }`
- `deploy`: `{ dockerfile: true, compose: false, k8s: false, ci: ["github-actions"], envExample: true }`
- `importGraph`: nodes and edges for the network visualisation
- `history`: commits over time, churn hotspots, contributors, last-changed per folder

**Hard safety rule:** never execute code from the analysed repo (no `npm install`, no running tests). Static analysis only.

---

## 6. Proposed MVP vs explicitly out of scope

**MVP (v0.1), for the owner only:**
- Local CLI (or local web app) pointed at a local clone, or at a git URL it clones.
- Deterministic snapshot for TS/JS + Supabase projects: inventory, TS vs JS with a file list, test inventory, dependencies, framework detection, Supabase client/service-role/edge-function detection, Docker/CI presence, import graph, basic git history.
- Static HTML viewer with the **Technical view** and a **Compare** of two snapshot files.
- Built on the shared design-token layer.

**Not in MVP (deliberately):**
- Hosted SaaS, accounts, GitHub OAuth/App, billing.
- AI narrative layer. Design the snapshot so AI can plug in later.
- Plain-language view. It comes after the technical facts are trustworthy.
- Zip/Docker-image upload and fingerprinting.
- Languages and ecosystems beyond TS/JS (Python, Go and others).
- Running tests or measuring real code coverage. Count and classify test files only.
- Exporting to slides/PDF.

---

## 7. Open questions (please answer by number)

- **Q1. Delivery form.** Local CLI that emits static HTML, a hosted web app, or a desktop app? Claude leans towards a core library/CLI that produces snapshot JSON, plus a static web viewer, with hosting later. Agree?
- **Q2. Analysis engine.** For TS/JS, should detection use real ASTs (TypeScript compiler API, ts-morph, tree-sitter, dependency-cruiser, madge) or regex/heuristics at first? What existing open-source analysers could we *reuse* instead of writing our own?
- **Q3. Architect checklist.** What does a senior architect actually want to see about a codebase? Please give a concrete, prioritised list (for example: layering violations, secrets in repo, RLS coverage on Supabase tables, dependency freshness/vulnerabilities, bundle size, error handling, logging/observability, config/env management, migrations, API surface, auth flows).
- **Q4. Supabase-specific checks.** How would you reliably detect: service-role key exposure, client-side direct table access, tables without RLS policies (from migrations), edge function usage, RPC usage?
- **Q5. Deployment-readiness rubric.** Is there an established framework (Twelve-Factor App, the CNCF/Kubernetes readiness lists, the DORA metrics, the OpenSSF Scorecard) that we should base the readiness score on instead of inventing one?
- **Q6. Visualisations.** Which visual forms actually *communicate* rather than just look impressive? Candidates: treemap/sunburst of the codebase coloured by language, layered architecture diagram, import/dependency network graph, timeline of growth, hotspot heatmap, Sankey of front end → API → DB calls. What is the risk of "pretty but useless"?
- **Q7. Snapshot diff semantics.** How should renames, moved folders and analyser-version changes between snapshots be handled?
- **Q8. AI layer.** What context should be sent to the model, how should claims be verified against the facts, what does it cost per analysis, and what are the privacy implications of sending code to a third-party LLM?
- **Q9. Monorepos and multi-app repos.** How should we detect and present them?
- **Q10. Security of the analyser itself.** Untrusted repos: zip bombs, symlinks, huge files, malicious paths. What's the minimum we need?
- **Q11. Is "one analysis, multiple views" right**, or do the technical and plain-language audiences need fundamentally different data?

---

## 8. Commercial and market research (please actually research this)

The owner wants an honest outside view. Please answer each point:

- **M1. Does this already exist?** List existing products and open-source projects that overlap: what each does, whether it is free, open source or paid, and **which part of this idea it does NOT cover**. Starting points the brainstorm mentioned (please verify and extend):
  - **Gource:** animated visualisation of git history.
  - **SonarQube / SonarCloud:** code quality and static analysis.
  - **CodeScene:** combines git history with code-health metrics.
  - Others worth checking: GitHub's own insights and dependency graph, Sourcegraph, CodeClimate, Snyk, OpenSSF Scorecard, repo-visualisation tools, architecture-diagram-from-code tools, AI "explain this repo" tools (DeepWiki-style), technical due-diligence services.
- **M2. Is there real demand?** Who would pay, if anyone? Candidate segments:
  - (a) solo or "vibe-coding" founders who build with AI agents and lose track of their code;
  - (b) investors and incubators doing technical due diligence;
  - (c) agencies showing clients what was built;
  - (d) engineering managers onboarding people.

  Which segment is strongest, and what is the evidence?
- **M3. Open source vs commercial vs open-core.** What do you recommend and why? Consider trust (people won't upload private code to an unknown SaaS), distribution, and how comparable tools make money.
- **M4. Differentiation.** What, if anything, makes this defensible? Is "the same facts told to three audiences, with AI narrative that cites evidence" a real wedge or a feature others will add?
- **M5. Biggest risk to usefulness or adoption**, in one paragraph.
- **M6. Verdict:** keep it a personal tool, release it as open source, or pursue it commercially? Give a confidence level.

---

## 9. What the owner wants from this round

- Confirm or overturn decisions D1–D7.
- Answer Q1–Q11 and M1–M6.
- Point out anything missing from the architect checklist.
- Suggest a sharper MVP if this one is still too big.

After this round the owner will paste all reviews back to Claude. Claude will then summarise where the reviewers **agree**, where they **differ**, and what remains **open**, decide whether a second round is needed, and then set up the build workflow.

---

## 10. Response template

```
REVIEWER: <product> / <model and version>

## Overall take (3–5 sentences)

## Decisions D1–D7
- D1: agree / disagree / modify — why
- ...

## Open questions
- Q1: ...
- ...

## Market research (M1–M6)
- M1: table of existing tools: name | what it does | free/OSS/paid | what it doesn't cover | verified? (yes/unverified)
- M2: ...
- M6: verdict + confidence

## Missing from this plan

## Biggest risks

## Your top 3 recommendations
1.
2.
3.
```
