REVIEWER: Gemini / Google AI

## Overall take (3–5 sentences)
This is a strong, clear-eyed problem statement—losing your mental map while building with AI agents is one of the sharpest pain points in modern solo development. However, the current plan suffers from **premature platform thinking**: you are designing a plug-in engine, snapshot diffing, multi-audience views, and a commercial thesis before proving that a single static scan gives you insights you wouldn't just ask Claude Code for directly. Furthermore, trying to serve both a senior architect and a non-technical investor from the exact same data model creates a tension between deep security/code-quality metrics and business value. Cut the MVP scope in half, lean heavily on existing open-source static analysis libraries instead of writing parsers from scratch, and build a tool you genuinely open every week before thinking about SaaS or investors.

---

## Decisions D1–D7
- **D1 (Repo analyser producing an immutable JSON snapshot): Agree, with a caveat** — Separating data extraction from the UI is great engineering, *provided* you keep the JSON schema flat and simple rather than over-engineering a plug-in registry on day one. *(Jargon check: **Immutable JSON snapshot** = a frozen, unchangeable text file storing your project's stats at one exact point in time.)*
- **D2 (Three views: Technical, Plain-language, Compare): Modify** — Drop the Plain-language view from your roadmap until v1.0 is proven. Right now, you are building for *yourself*; adding a stakeholder presentation layer splits your design energy before your core technical map is even trustworthy.
- **D3 (Git first, pinned to commit SHA; zip later): Agree** — A commit SHA (the unique 40-character ID Git gives every saved version of your code) guarantees you are comparing exact states rather than messy local folders.
- **D4 (Deterministic first; AI later): Strongly agree** — Code metrics must be deterministic (100% repeatable math/rules rather than AI guesses), otherwise you won't trust a "Compare" tab when numbers shift randomly between runs.
- **D5 (Build for TS/JS + Supabase first): Agree** — Narrowing to your exact stack (TypeScript/JavaScript + Supabase) is the single smartest decision in this document because it lets you write high-value, opinionated security checks instead of generic file counters.
- **D6 (Clean design-token CSS layer from day one): Modify** — Reuse existing CSS tokens if it takes 10 minutes, but do not spend days polishing visual polish before the underlying data extractors work.
- **D7 (Personal use first; commercial later): Agree** — If you don't organically use this tool after every three AI coding sessions, nobody else will pay for it either.

---

## Open questions
- **Q1 (Delivery form):** **Agree with a local CLI that generates a self-contained static HTML/JS report (or opens a local server).** Zero hosting costs, zero privacy friction, and instant execution on your machine. *(Jargon check: **CLI** = Command-Line Interface, a tool you run by typing a command in your terminal.)*
- **Q2 (Analysis engine):** **Do not write regex parsers for code structure—use existing AST tools.** *(Jargon check: **AST / Abstract Syntax Tree** = a structured tree map of your code that lets tools understand imports and functions accurately, unlike fragile text search.)* Reuse **dependency-cruiser** or **Madge** for your import graphs, **ts-morph** (or the native TypeScript compiler API) for finding Supabase calls and JS-to-TS files, and **knip** to detect unused files and dependencies.
- **Q3 (Architect checklist):** Ranked by real-world risk for AI-built Supabase apps:
  1. **Secrets & Auth boundaries:** Exposed `SUPABASE_SERVICE_ROLE_KEY` in client code, missing Row Level Security (RLS) policies, and unprotected API routes. *(Jargon check: **RLS** = database rules that restrict which rows a logged-in user can read or edit.)*
  2. **Data flow & Coupling:** UI components querying database tables directly instead of going through a clean data/API layer. *(Jargon check: **Coupling** = how tightly tangled two parts of your app are so changing one breaks the other.)*
  3. **Blast radius & Dead code:** Circular imports (File A imports File B, which imports File A), giant "god files" over 500 lines that AI agents love to create, and unused files/packages.
  4. **Schema & Migrations:** Whether database changes are tracked in version-controlled SQL migration files vs. manual dashboard edits.
  5. **Testing & CI/CD:** Test coverage distribution and automated checks running before deployment.
  6. **Observability:** Presence of structured error logging (like Sentry) vs. bare `console.log` statements.
- **Q4 (Supabase-specific checks):**
  - *Service-role exposure:* Scan AST imports/env references for `SUPABASE_SERVICE_ROLE_KEY` or `createClient(..., serviceKey)` inside any file reachable from your frontend entry points (`src/app`, `src/pages`, `src/components`).
  - *Direct table access:* Use AST matching to find `.from('table_name')` calls inside UI component folders rather than server actions, API routes, or dedicated service modules.
  - *Tables without RLS:* Parse `supabase/migrations/*.sql` files for every `CREATE TABLE <name>` statement and verify there is a matching `ALTER TABLE <name> ENABLE ROW LEVEL SECURITY` and at least one `CREATE POLICY` statement.
  - *Edge Functions & RPCs:* Cross-reference folder names in `supabase/functions/` against `.functions.invoke('name')` calls in your codebase, and match `CREATE FUNCTION` in SQL migrations against `.rpc('name')` calls.
- **Q5 (Deployment-readiness rubric):** Adapt the **Twelve-Factor App** methodology (specifically config/env separation, statelessness, and build/release parity) combined with **OpenSSF Scorecard** checks (dependency pinning, vulnerability scanning, branch protection). Do not invent an arbitrary 0–100 score from scratch; traffic-light pass/warn/fail checks tied to concrete risks are far more honest.
- **Q6 (Visualisations):** **The biggest risk of "pretty" graphs is the "hairball effect"**—a force-directed network graph of 200 files looks like a cool spiderweb in a screenshot but tells you nothing actionable.
  - *High communication value:* A **layered architecture flow diagram** (UI → API/Hooks → Edge Functions → Supabase Tables), a **treemap** sized by lines of code and coloured by TS vs. JS or test coverage, and a **delta checklist** ("+3 files, 1 new table without RLS").
  - *Low communication value:* Raw file-to-file network graphs without folder clustering.
- **Q7 (Snapshot diff semantics):** Track files by relative path *plus* a content hash (a digital fingerprint of the file's text). If a file disappears at path A and an identical/similar hash appears at path B, classify it as `moved/renamed` rather than `deleted + added`. Stamp every snapshot with `analyzerVersion`; if two snapshots were generated by different versions of your tool, warn the user before diffing so new rules don't look like sudden codebase regressions.
- **Q8 (AI layer):** Never send raw source files to an LLM by default. Send *only* the compact deterministic JSON snapshot (~5–15 KB of structured facts), which costs fractions of a cent per run with modern models, avoids leaking proprietary source code to third-party APIs, and forces the AI to cite exact fact IDs from your JSON.
- **Q9 (Monorepos):** Detect workspaces via `pnpm-workspace.yaml`, `turbo.json`, `nx.json`, or the `"workspaces"` field in root `package.json`. Treat each workspace package as a sub-project with its own mini-snapshot, plus a top-level dependency map showing how packages import each other.
- **Q10 (Security of the analyser):** Enforce strict static-only rules: (1) never resolve or follow symlinks outside the repo root (prevents path-traversal attacks reading `/etc/passwd` or `~/.ssh`); (2) skip files larger than 1 MB and binary files; (3) enforce a hard total file/size cap when extracting zips to block zip bombs; (4) sanitize all file paths and code snippets before rendering them in HTML to prevent Cross-Site Scripting (XSS).
- **Q11 ("One analysis, multiple views"):** **Partially flawed.** A senior architect cares about RLS policies, circular dependencies, and bundle weight. A non-technical investor cares about product capabilities, user flows, third-party integrations (e.g., Stripe, OpenAI, Supabase), and velocity. One underlying *extraction pass* can collect both, but they require different synthesis prompts—not just zooming out on technical metrics.

---

## Market research (M1–M6)

- **M1 (Existing tools):**

| Tool | What it does | Free / OSS / Paid | What it does NOT cover | Verified? |
| :--- | :--- | :--- | :--- | :--- |
| **DeepWiki** (by Cognition/Devin) | Auto-generates interactive wikis, architecture diagrams, and AI Q&A for GitHub repos. | Free for public repos; paid Devin account for private repos. | Deterministic snapshot diffing ("Compare" over time) and Supabase-specific security/RLS auditing. | Yes |
| **GitDiagram** | Turns any GitHub URL into an interactive Mermaid architecture diagram with clickable file links. | Open source (MIT) + hosted web app (BYO API key or hosted). | Personal code health inventory (TS/JS migration lists, test gaps) or snapshot comparisons. | Yes |
| **CodeScene** | Combines Git history with static "CodeHealth" metrics to spot hotspots, tech debt, and delivery risks. | Free for open source; paid SaaS (€18–€27/active author/mo). | Non-technical stakeholder views, stack-specific Supabase checks, and lightweight solo-founder UX. | Yes |
| **SonarQube / SonarCloud** | Deep static analysis for bugs, code smells, security vulnerabilities, and test coverage. | Open-source Community edition + paid commercial tiers. | Visual architecture mapping, Git-native mental maps, and plain-language summaries. | Yes (general knowledge) |
| **dependency-cruiser** | Validates and visualizes JS/TS import rules and dependency graphs. | Free & Open Source (MIT). | High-level dashboards, Git history, Supabase semantics, or non-technical views. | Yes |
| **Repomix** | Packs an entire repository into a single AI-friendly XML/Markdown/JSON file. | Free & Open Source (MIT). | Visual UI, deterministic dashboards, or snapshot diffing—it only prepares text for LLMs. | Yes |
| **Gource** | Renders an animated tree visualization of Git commit history over time. | Free & Open Source (GPL). | Everything architectural—pure eye candy with zero code-level or security insight. | Yes (general knowledge) |
| **CodeSee** | Provided automated interactive codebase maps and PR diagrams. | Acquired by GitKraken (May 2024); public site offline as of late 2026. | Illustrates the difficulty of selling standalone codebase maps as a standalone SaaS. | Yes |

- **M2 (Demand & strongest segment):** Segment **(a) solo / "vibe-coding" founders building with AI agents** has the strongest, fastest-growing demand because they are actively shipping code they didn't hand-write and feel anxious about hidden security flaws (like exposed Supabase keys) and spaghetti architecture. However, their willingness to pay for a *standalone* visualization dashboard is low—they already pay $20–$200/mo for Claude Code, Cursor, or Devin and expect codebase understanding to live inside those tools.
- **M3 (Open source vs commercial vs open-core):** **Open source (MIT or Apache 2.0) first.** As CodeSee's acquisition/wind-down shows, standalone codebase-mapping SaaS struggles against giant incumbents (GitHub, Cognition/Devin, SonarSource). Open-sourcing a fast local CLI solves the private-code trust problem immediately and builds distribution. If traction explodes, you can offer a hosted "dashboard + PR check + shareable investor link" cloud tier later (open-core).
- **M4 (Differentiation):** "Same facts told to three audiences" is a UI feature, not a defensible moat—DeepWiki or GitDiagram could add a "Layman mode" toggle in a weekend. Your genuine wedge is **opinionated, deterministic architectural guardrails for AI-generated full-stack apps** (specifically catching the exact security and structural mistakes Claude Code/Codex make in Next.js/React + Supabase repos).
- **M5 (Biggest risk):** **The "why wouldn't I just ask Claude Code?" trap.** Because you already use Claude Code and Codex, any visual tool that takes extra steps to run or goes stale the moment an agent edits 15 files will be abandoned—it must either run automatically on `git commit` or expose an MCP (Model Context Protocol) server so your coding agents read and update the map themselves.
- **M6 (Verdict):** **Build it as a personal tool first, then release the CLI as open source if you still use it after 30 days (Confidence: High).** Do not pursue it as a commercial SaaS product right now; the standalone code-visualization market has a graveyard of startups that got absorbed by AI coding platforms.

---

## Missing from this plan
- **An MCP (Model Context Protocol) output mode:** *(Jargon check: **MCP** = a standard way for AI tools like Claude Code to plug into external data sources.)* If your analyser outputs a compact `architecture-map.json` or serves via MCP, your AI coding agents can read the deterministic map *before* writing code—preventing them from creating duplicate helpers or breaking layer boundaries in the first place.
- **Database schema & RLS audit:** For a Supabase developer, visualizing the *database tables, foreign keys, and RLS status* alongside the frontend components that query them is arguably more valuable than visualizing TypeScript file imports.
- **AI-spaghetti metrics:** Specific detectors for common LLM coding habits—such as duplicate utility functions across folders, massive single-file components (>400 lines), and swallowed `try/catch` blocks.

---

## Biggest risks
1. **Over-scoping before validation:** Designing snapshot schema versioning, zip fingerprinting, and multi-persona views before building a single working AST extractor.
2. **Graph clutter ("pretty but useless"):** Spending weeks rendering interactive node-edge graphs that look impressive on 20 files but become unreadable noise on a real 300-file app.
3. **Staleness:** If generating a snapshot requires manual effort, you will stop running it while rapidly iterating with AI agents.

---

## Your top 3 recommendations
1. **Shrink the MVP to a single command (`npx repo-xray`):** Point it at a local folder, run `dependency-cruiser` + a custom TypeScript AST script for Supabase/TS/test checks, and output one clean, single-file HTML report + `snapshot.json`. No git cloning, no multi-view switcher, no AI API calls yet.
2. **Make Supabase + AI-code hygiene your signature superpower:** Prioritize detecting exposed service-role keys, client-side `.from()` database calls, tables missing RLS in SQL migrations, and files >400 lines—those concrete red flags will immediately save you from real production bugs.
3. **Automate snapshot capture via a Git hook or MCP:** Hook the snapshot generator into a post-commit script (or expose the JSON to Claude Code) so your architectural map updates silently every time your AI agent commits code.
