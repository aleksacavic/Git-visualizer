REVIEWER: Codex / GPT-6

# Git Visualizer — Round 1 independent review

## Overall take

I would build this, but I would change the centre of gravity of the product. The most interesting problem is **how someone who builds software through AI agents can retain ownership and understanding of what they have built.** Repository visualisation, code-quality dashboards and AI-generated documentation already exist in considerable numbers. The opportunity is to combine them into a trustworthy, continuously updated understanding of a project, particularly for people who aren't experienced software engineers.

My strongest disagreement with the brainstorm is that the proposed MVP is already too large, while simultaneously underspecifying the most valuable feature — understanding what changed, why it matters, and whether the owner needs to do anything about it.

## 1. Decisions D1–D7

| Decision | Verdict | Reasoning |
|---|---|---|
| D1 — Immutable snapshots | Agree with modifications | Separate observed facts, inferred relationships and judgements. Version the analysis rules as well as the data format. |
| D2 — Multiple views | Modify | Give the personal overview its own first-class view. It has different priorities from an architect's assessment. |
| D3 — Git first | Agree | Start with an existing local clone. Add repository URLs later. Avoid making authentication and downloading prerequisites for validating the idea. |
| D4 — Deterministic first | Strongly agree | Repeatable measurements are the most important architectural decision in the document. |
| D5 — Owner's stack first | Strongly agree | Deep understanding of Supabase and TypeScript is more useful than shallow support for 20 languages. |
| D6 — Shared design tokens | Agree conditionally | Reuse the visual foundations. Avoid importing another application's entire component architecture. |
| D7 — Personal use first | Strongly agree | Validate recurring personal usefulness before spending time on commercial infrastructure. |

### D1 — Separate evidence from conclusions

| Layer | Example | Reliability |
|---|---|---|
| Observed fact | A component calls `supabase.from('orders')` | High |
| Inferred relationship | The browser appears to access the orders table through Supabase | Depends on client and execution context |
| Assessment | The application's access controls may need review | Depends on additional evidence |
| Recommendation | Review the relevant database policies | Actionable judgement |

A future improvement to the assessment rules should be able to reassess an existing snapshot without pretending the underlying code changed.

```json
{
  "schemaVersion": "1.0",
  "analyserVersion": "0.1.0",
  "rulesetVersion": "0.1.0",
  "repositoryId": "local-project-001",
  "commitSha": "abc123...",
  "scope": "apps/web",
  "configurationHash": "...",
  "facts": [],
  "relationships": [],
  "findings": [],
  "limitations": []
}
```

A schema is the agreed structure of the stored data. A ruleset contains the checks used to interpret that data. The limitations field is particularly important. If the analyser cannot understand part of a project, that information should appear in the report.

### D2 — Four views, eventually

| View | Question it answers |
|---|---|
| Overview | What have I built, and what needs my attention? |
| Architecture | How does it work, and where are the technical risks? |
| Compare | What changed since the last time I looked? |
| Presentation | How can I explain this project to someone else? |

Make Overview the landing page. I expect the owner to spend most of their time in Overview and Compare. Customers, investors and architects are distinct audiences. Defer audience selection in Presentation until the analysis is reliable.

### D6 — One design warning

A consumer SaaS design system may have excessive spacing, oversized cards, decorative animations and insufficient support for dense tables. Reuse colours, typography, spacing scales and visual identity. Let this application develop its own information density.

## 2. Open questions

### Q1. Delivery form

**Use a local analysis library, a command-line interface and a static web viewer.** A CLI is a program operated through a terminal. A library contains the reusable functionality behind it.

The owner should eventually be able to ask their coding agent to run these commands.

```bash
gitviz scan .
gitviz compare main~20 main
gitviz compare previous.json current.json
```

```text
                  Local Git repository
                           │
                    Repository reader
                           │
                    Analysis library
                    ┌──────┴──────┐
                 Inventory    Relationships
                    └──────┬──────┘
                    Snapshot of facts
                           │
                     Assessment rules
                  ┌────────┴────────┐
             HTML viewer       Comparison
```

Private code stays local. Existing Git authentication can be reused. No hosting or database is required initially. Agents can operate the tool directly and reports can be archived alongside project documentation. The HTML viewer should work offline, including fonts, scripts and diagrams.

A desktop application adds packaging, operating-system support, signing and updating. I see little justification for that investment initially. Make the CLI easy for Claude Code, Codex and similar agents to invoke. That fits the owner's workflow and offers a distribution channel.

### Q2. Analysis engine

Combine real code parsing with inexpensive file checks. An AST, or abstract syntax tree, represents programming constructs without running the code.

| Tool | Purpose | Recommendation |
|---|---|---|
| [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) | Parse JS and TS, understand imports and symbols | Core engine |
| [ts-morph](https://github.com/dsherret/ts-morph) | Easier access to the compiler | Good for faster development |
| [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) | Graphs, cycles and architectural rules | Evaluate for reuse |
| [Madge](https://github.com/pahen/madge) | Module graphs and circular dependencies | Alternative graph engine |
| [GitHub Linguist](https://github.com/github-linguist/linguist) | Languages and generated files | Borrow conventions |
| [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) | Multi-language parsing | Later expansion |
| [Knip](https://knip.dev/) | Potentially unused files, dependencies and exports | Later integration |
| [Gitleaks](https://github.com/gitleaks/gitleaks) | Accidentally committed secrets | Optional specialist integration |
| [OSV-Scanner](https://github.com/google/osv-scanner) | Known dependency vulnerabilities | Later assessment |
| [cloc](https://github.com/AlDanial/cloc) | Source line counts | Reference implementation |

Do not integrate all of these. Start with TypeScript, ts-morph or the compiler API, a controlled Git reader and ordinary JSON and file parsers.

Simple patterns can locate Dockerfiles, GitHub Actions workflows, test filenames, extensions, configuration and migrations. Use real parsing to identify browser-side database access, renamed imports, helper functions, execution context and API relationships.

Several tools load project configuration that can execute JavaScript. Use analyser-controlled configuration and disable executable project configurations, plugins and package scripts.

### Q3. What a senior architect actually wants to see

The checklist puts too much weight on counting things. Architects also need boundaries, responsibilities, dependencies and failure modes.

**Priority 0 — Understand the system**

| Area | Information to extract |
|---|---|
| System boundaries | Applications, services, databases and external providers |
| Entry points | Pages, API routes, background jobs, webhooks and edge functions |
| Data flows | Which parts communicate with which other parts |
| Authentication | Where identity is established and checked |
| Authorisation | Where permissions are enforced |
| Privileged operations | Where elevated access is required |
| Data ownership | Which parts read or modify which data |
| External dependencies | Payments, email, storage, analytics and AI providers |
| Uncertainty | Connections the analyser could not establish |

**Priority 1 — Maintainability**

Look for tightly coupled modules, circular dependencies, mixing of presentation and business logic with data access, complex functions, duplication, widely used utilities, frequently changed complex areas, test distribution, migration history and outdated, unsupported or vulnerable dependencies. Coupling describes how heavily modules depend on one another. Circular dependencies lead back to the starting module.

**Priority 2 — Operations**

Review error handling, recovery, monitoring, environment configuration, automated checks and deployments, backups and restoration, migration rollback, rate limits, data retention and deletion, accessibility, performance budgets, licensing, operational documentation and separation of development and production environments.

**The missing dimension is business capabilities.** Owners think about registration, accounts, payments, reporting, administration, notifications and subscriptions. Connect those concepts to their implementation.

```text
Subscription management
├── User interface
│   └── Billing settings
├── Server operations
│   ├── Create checkout
│   └── Process payment notification
├── Data
│   ├── subscriptions
│   └── invoices
├── External services
│   └── Stripe
└── Tests
    └── 3 related test files detected
```

This example is illustrative. Automatic identification will be difficult. Let owners name, group and correct capabilities.

### Q4. Supabase-specific checks

This could be the most distinctive technical feature and the area where misleading conclusions do the most damage.

**A frontend communicating directly with Supabase is legitimate architecture.** Supabase supports client access through APIs with authentication, database privileges and Row Level Security (RLS), which determines which records a user may access. An unnecessary backend can increase complexity without improving security.

| Check | Approach | Limitation |
|---|---|---|
| Client detection | Trace SDK imports and client creation | Custom wrappers |
| Key classification | Distinguish publishable and privileged credentials | Variable names cannot establish actual values |
| Execution context | Classify browser, server, edge and shared modules | Framework boundaries can be ambiguous |
| Database access | Parse table references and operation types | Dynamic references may remain unresolved |
| RLS | Interpret migration declarations and policies in order | Deployed configuration may differ |
| Edge functions | Inventory directories and identifiable callers | External callers may be invisible |
| RPC | Connect remote procedure calls to SQL declarations | Dynamically constructed calls may be unknown |
| Storage | Identify bucket references and policies | Live settings may be absent |
| Realtime | Identify subscriptions and channels | Actual behaviour remains uncertain |

RPC means calling a database function through the API. Support publishable keys (`sb_publishable_`), secret keys (`sb_secret_`) and legacy `anon` and `service_role` keys.

Sources — [Supabase API keys](https://supabase.com/docs/guides/api/api-keys) and [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

| RLS status | Meaning |
|---|---|
| Enabled, policies detected | Repository evidence of both |
| Enabled, no policies detected | Access may intentionally be restricted |
| Explicitly disabled | Migration evidence indicates disabled RLS |
| No declaration detected | Insufficient evidence |
| Unknown | Configuration cannot be reconstructed |
| Live configuration verified | Reserved for separately authorised database integration |

The existence of a policy does not prove correctness. Inventory the declared access model first. A comprehensive database security audit is a separate undertaking. Never include raw credentials in snapshots, HTML, logs or AI prompts.

### Q5. Deployment-readiness rubric

Reject an overall production-readiness score initially. Automated deployment and Kubernetes can coexist with mishandled user data. A small Vercel and Supabase application may be entirely appropriate without Kubernetes.

| Framework | Useful for | Limitation |
|---|---|---|
| [Twelve-Factor App](https://12factor.net/) | Configuration, deployment, operations | Incomplete security coverage |
| [OpenSSF Scorecard](https://scorecard.dev/) | Repository and supply-chain practices | Cannot establish correctness |
| [DORA](https://dora.dev/) | Delivery performance | Needs operational evidence |
| [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) | Application security requirements | Many checks need deeper assessment |
| [NIST SSDF](https://csrc.nist.gov/Projects/ssdf) | Secure development practices | Broader than repository analysis |
| [CNCF Landscape](https://landscape.cncf.io/) | Cloud-native technologies | A technology catalogue |

Show independent evidence-based dimensions. For example, deployment and migrations might have evidence, automated checks partial evidence, access controls need review and monitoring and backups remain unknown. Explain what remains unknown. Allow “Not applicable” where appropriate.

### Q6. Visualisations

Choose the visualisation according to the question.

| Visualisation | Best use | Priority |
|---|---|---|
| Layered architecture diagram | How the system fits together | Essential |
| Expandable folder tree | Finding files | Essential |
| Horizontal stacked bars | Languages and conversion progress | Essential |
| Comparison cards | Recent changes | Essential |
| Sortable tables | Actionable details | Essential |
| Treemap | Concentrations of code volume | High |
| Dependency matrix | Relationships between modules | High |
| Hotspot heatmap | Frequently changed or complex areas | Later |
| Timeline | Project evolution | Later |
| Network graph | Exploring a selected module | Later |
| Sankey diagram | Measured quantities moving between systems | Low |
| Sunburst | Compact nested structures | Low |
| Animated Git history | Presentation | Optional |

Sankey line widths represent quantities. Static code cannot generally establish runtime traffic. Avoid implying that it can.

Illustrative overview with invented data:

```text
MY PROJECT                                    main · Latest scan
Overview     Architecture     Compare     Presentation

246 files        91% TypeScript       32 tests        8 changes

SYSTEM MAP                          NEEDS ATTENTION
         Frontend                   14 JS files remain
         /      \                    3 new integrations
       API     Supabase              2 checks uncertain
        │          │
      Stripe    Database

SINCE YOUR LAST SCAN
+ Added subscription management
+ Added two database migrations
✓ Converted five JavaScript files
? New external dependency requires review
```

Use progressive disclosure, showing a simple overview and revealing detail on request. Start with five to ten applications and external systems. Select an application to see modules, a module to see relationships and a relationship to see files and lines. A graph with 700 files and 4,000 connections can be accurate and unreadable.

### Q7. Snapshot comparison

I disagree with P7. Commit hashes identify the source analysed. Comparability also depends on the analysis itself.

| Change | Expected behaviour |
|---|---|
| Added or deleted file | Report addition or deletion |
| Rename | Preserve identity where supported |
| Folder move | Group related moves |
| JS to TS | Report conversion when evidence supports it |
| Function moved | Preserve relationships if identifiable |
| Dependency upgraded | Show earlier and later versions |
| New finding | Explain why it appeared |
| Finding disappears | Distinguish resolution from loss of detection |
| Analyser updated | Identify changes in capability |
| Ignore rules changed | Warn about scope differences |

Git detects renames through similarity. Substantial editing during a conversion can appear as deletion and addition.

- **Green** — Same project, compatible analyser and rules, same scope and compatible configuration.
- **Amber** — Different branches, restructuring, changed exclusions or versions, incomplete history.
- **Red** — Apparently unrelated projects, incompatible snapshot structures or substantially different scopes require an explicit decision.

Where possible, reanalyse both commits using the same current analyser. Distinguish committed snapshots, working-directory snapshots and snapshots including untracked files. Never present uncommitted changes as part of a recorded commit.

Illustrative comparison:

```text
Architecture
+ Introduced a payment integration
+ Added a background processing function
Migration progress
✓ 8 JavaScript files converted, 12 remaining
Testing
+ 6 test files
? No related tests identified for the new billing module
Dependencies
+ 3 packages
- 1 package
Review
! One newly detected privileged operation
? Two previously analysed modules could not be resolved
```

This is potentially the product's strongest recurring-use feature.

### Q8. AI interpretation layer

Send a carefully prepared representation of the project. Start with inventory, relationships, frameworks and services, known facts, assessments, snapshot differences and relevant documentation. Include selected, explicitly permitted source excerpts only when needed.

```json
{
  "claim": "The application uses Supabase for authentication.",
  "evidenceIds": ["dependency-004", "auth-call-012"],
  "confidence": "high",
  "limitations": ["Other authentication providers may also exist."]
}
```

Make evidence clickable. A model can cite a real file and misunderstand it. Reject nonexistent references, calculate numbers independently, separate observations from interpretation, block unsupported claims from appearing verified, preserve conflicting evidence and record model and prompt versions. Treat instructions embedded in repository content as untrusted.

**Illustrative costs.** Current provider prices were unverified during the review. Tokens are units of text used to calculate model usage. Assume 30,000 input and 3,000 output tokens.

| Hypothetical price per million tokens | Per analysis |
|---|---:|
| $0.50 input / $2 output | $0.021 |
| $2 input / $10 output | $0.090 |
| $10 input / $50 output | $0.450 |

Multiple passes, retries, tools and larger inputs increase costs. Reuse interpretations when the underlying evidence is unchanged.

Offer offline mode with no transmission, facts-only mode with selected sanitised metadata and enhanced interpretation with explicitly selected source excerpts. Even table names, features, paths and service relationships can disclose commercial information. Let the user preview transmissions before enabling an external model.

### Q9. Monorepos and multi-app repositories

A monorepo contains multiple applications or packages. Detect multiple package.json files, npm or Yarn workspaces, pnpm-workspace.yaml, Turborepo, Nx, multiple entry points and shared packages.

```text
Acme Platform
├── Applications
│   ├── Customer portal
│   ├── Administration portal
│   └── Marketing website
├── Shared packages
│   ├── UI components
│   ├── Database types
│   └── Authentication
└── Infrastructure
    ├── Supabase
    └── Deployment configuration
```

Allow repository-wide and application views. Count shared packages once in totals. For v0.1, recognise multiple applications and let the owner select a directory.

### Q10. Security of the analyser itself

**Never execute analysed repository code.**

| Risk | Required protection |
|---|---|
| Malicious configuration | Disable executable repository configuration |
| Symbolic links | Avoid following links outside the analysis root |
| Excessive files and repositories | Limit file size, count, storage and processing |
| Archive expansion | Enforce decompressed-size and entry limits before accepting archives |
| Malicious paths | Normalise paths and reject unsafe paths |
| HTML injection | Treat all filenames and extracted strings as untrusted text |
| Sensitive information | Redact credentials and minimise retained excerpts |
| Network access | Disable by default |
| Excessive processing | Memory and time limits |
| Malicious snapshots | Validate structures and sizes |
| AI prompt injection | Separate repository content from model instructions |

A symbolic link points to another filesystem location and can cause a scan to read outside the intended repository.

The report itself is a security boundary. Investor reports could expose table names, security findings, customer fixtures, infrastructure details and paths. Generate separate private and shareable reports with an explicit preview. Hiding sections through CSS leaves their contents inside the file.

### Q11. One analysis, multiple views

Use a common factual foundation. The audiences also need different context.

| Information | Technical view | Plain-language view |
|---|---|---|
| Schema and dependency versions | Important | Usually unnecessary |
| User journeys | Helpful | Essential |
| Business problem | Context | Essential |
| Customer benefits | Secondary | Essential |
| Data protection | Technical detail | Plain explanation |
| Architecture | Detailed | Simplified |
| Known limitations | Explicit | Appropriately summarised |

Repositories rarely establish why customers should care. An AI-generated presentation might infer unproven benefits. Add an optional owner-maintained description.

```yaml
name: Example Product
purpose: >
  Help small businesses manage customer appointments.
audiences:
  - business owners
  - reception staff
capabilities:
  - appointment booking
  - customer management
  - reminders
approvedClaims:
  - Customers can book appointments online.
```

Distinguish owner-provided information, detected functionality and AI interpretation.

## 3. Market research — M1–M6

### M1. Does this already exist?

**Substantial parts already exist.** “Yes” means the principal description was checked against an accessible primary source during this review. Products were not exhaustively tested. Gaps indicate capabilities I could not establish as core advertised features. These assessments are provisional. OSS means open-source software.

#### Repository visualisation and architecture

| Product | What it does | Model | Gap | Verified? |
|---|---|---|---|---|
| [Gource](https://github.com/acaudwell/Gource) | Animated development history | Free GPL-3.0 OSS | Architecture, database relationships and conversion tasks | Yes |
| [GitHub Repo Visualizer](https://github.com/githubocto/repo-visualizer) | SVG repository structure | Free MIT OSS | Behaviour, assessment and comparison | Yes |
| [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram) | Interactive architecture diagrams and explainer videos | Free offering, MIT OSS | Deterministic assessment and migration progress | Yes |
| [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) | Graphs and dependency rules | Free MIT OSS | Owner dashboard and presentation | Yes |
| [Madge](https://github.com/pahen/madge) | Module graphs and cycles | OSS | Broader project understanding | Unverified |
| [CodeSee](https://www.codesee.io/) | Historically code maps and changes | Current offering uncertain | Availability and capabilities require confirmation | Unverified |
| [Structurizr](https://structurizr.com/) | C4 architecture modelling | Mixed, terms unverified | Automatic extraction of owner-focused facts | Unverified |
| [CodeCharta](https://codecharta.com/) | Software-city visualisations of code metrics | OSS, terms unverified | Plain-language and Supabase understanding | Unverified |

#### Code quality, security and engineering intelligence

| Product | What it does | Model | Gap | Verified? |
|---|---|---|---|---|
| [SonarQube](https://www.sonarsource.com/plans-and-pricing/) | Static analysis, quality and security | Free and paid | Founder explanation and personal maps | Yes |
| [CodeScene](https://codescene.com/pricing) | History, change hotspots and code health | Paid, free OSS project offering | Owner and Supabase maps | Yes |
| [GitHub dependency graph](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/about-the-dependency-graph) | Dependency relationships | Platform feature | Business capabilities, architecture and tasks | Yes |
| [Snyk](https://snyk.io/plans/) | Code and dependency security | Free and paid | Project explanations and feature mapping | Yes |
| [OpenSSF Scorecard](https://github.com/ossf/scorecard) | Open-source security practices | Free Apache-2.0 OSS | Behaviour and business functionality | Yes |
| [Qlty / Code Climate Quality migration](https://docs.qlty.sh/migration/guide) | Maintainability and coverage tools | Free CLI and cloud offering | Founder summaries and architecture | Yes, migration and CLI |
| [Sourcegraph](https://sourcegraph.com/) | Large-codebase search and intelligence | Commercial, plans unverified | Owner snapshot assessment | Unverified |
| [NDepend](https://www.ndepend.com/) | .NET architecture analysis | Commercial, terms unverified | TS/JS and Supabase | Unverified |

Qlty provides an official migration guide for Code Climate users.

#### AI repository explanation and documentation

| Product | What it does | Model | Gap | Verified? |
|---|---|---|---|---|
| [DeepWiki](https://docs.devin.ai/work-with-devin/deepwiki) | Documentation, diagrams and source links | Free public repositories and Devin options | Conversion progress and deterministic assessment | Yes |
| [DeepWiki-Open](https://github.com/AsyncFuncAI/deepwiki-open) | AI wikis and diagrams | MIT OSS, model costs possible | Historical assessment and Supabase rules | Yes |
| [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram) | Visual and narrative explanations | Free and MIT OSS | Evidence-based health and progress tracking | Yes |
| [Repomix](https://repomix.com/) | Prepares repositories for AI | OSS, terms unverified | Visual assessment workflow | Unverified |
| [Swimm](https://swimm.io/) | Code understanding and documentation | Commercial, offering unverified | Owner dashboard and assessment | Unverified |

#### Technical due diligence

| Product | What it does | Model | Gap | Verified? |
|---|---|---|---|---|
| [CAST Highlight](https://www.castsoftware.com/products/highlight) | Portfolio analysis and due diligence | Commercial, terms unverified | Lightweight personal workflow | Yes, scope |
| [Software Improvement Group](https://www.softwareimprovementgroup.com/) | Quality and technical due diligence | Commercial services | Personal local workflow | Unverified |
| [Black Duck](https://www.blackduck.com/) | Security and software composition | Commercial | Whole-product visual explanation | Unverified |

Study **DeepWiki** for automatic understanding, **GitDiagram** for presentation, **CodeScene** for historical intelligence, **SonarQube** for actionable findings and **CAST Highlight** for commercial assessment. Diagram generation, AI explanation and source links already exist. The product needs a reason for weekly use.

### M2. Is there real demand?

Adjacent markets show demand. Evidence for this precise combination remains insufficient. The ratings below are judgements, not measured statistics.

| Segment | Need | Willingness to pay | Acquisition difficulty | Initial suitability |
|---|---|---|---|---|
| AI-assisted solo founders | High | Low–medium | Low–medium | Excellent |
| Small agencies | High | Medium–high | Medium | Very good |
| Engineering managers | High | Medium–high | High | Moderate |
| Technical incubators | Medium–high | Medium | Medium–high | Good later |
| Investors | Variable | Potentially high | High | Poor initially |
| Enterprise teams | High | High | Very high | Poor initially |

**Solo founders** are the best initial users. “I have built a working application with AI, but I no longer understand everything inside it.” Public explanation tools and popular visualisation projects suggest interest. Willingness to pay remains unknown. Many founders already pay for agents that can answer questions. Persistent project understanding must add value.

**Investors and incubators** have different needs. CAST Highlight illustrates an established diligence market. Investors may require independent verification, historical evidence, intellectual property, licensing, security, technical debt, team risk and professional accountability. A repository cannot establish all of these. Incubators preparing founders for review are more plausible early customers.

**Agencies** are my strongest early revenue hypothesis. They repeatedly explain deliverables, changes, ownership, organisation, unfinished work and maintenance. Branded handovers and monthly reports could save billable time across multiple projects. Validate through interviews and paid trials.

**Engineering managers** have established alternatives such as CodeScene, Sourcegraph and SonarQube. They expect integrations, organisation-wide analysis, access controls, history, configurable rules and workflow support. Avoid direct competition initially.

### M3. Open source, commercial or open-core?

Develop privately, release a useful open-source local tool if validated, then consider paid collaboration and reporting. Open-core combines a functional open-source foundation with paid capabilities.

| Local open-source product | Potential paid offering |
|---|---|
| Repository scanning | Scheduled scans |
| Deterministic analysis | Hosted history |
| Architecture maps | Cross-project dashboards |
| Snapshot comparison | Team collaboration |
| Local HTML reports | Branded customer reports |
| Supabase analysis | Managed integrations |
| Community rules | Organisation policies |
| User-selected AI provider | Managed interpretation |
| Offline operation | Controlled sharing |

Keep the local product genuinely useful. Trust matters for private intellectual property. Consider Apache-2.0 for explicit patent provisions or MIT for simplicity, subject to dependency licences. Open source alone guarantees neither distribution nor defensibility.

### M4. Differentiation and defensibility

Three audience presentations are relatively easy to replicate.

| Capability | Defensibility |
|---|---|
| Attractive diagrams, AI summaries, audience selection | Low |
| Source-linked explanations | Low–medium |
| Repeatable versioned assessments | Medium |
| Accurate Supabase understanding | Medium–high |
| Meaningful comparisons across sessions | High potential |
| Owner-confirmed business capability maps | High potential |
| Agent workflow integration | High potential |

Semantic comparison describes what changes mean. Illustrative interpretations require supporting evidence.

| Git change | Potential interpretation |
|---|---|
| 27 files changed | Subscription management introduced |
| 3 SQL files added | Billing subsystem added |
| 8 files renamed | Eight apparent TypeScript conversions |
| 2 dependencies added | Reliance on a payment provider |
| 1 function modified | Changes to data-access responsibilities |

**Understand what your AI coding agents have built, what changed and what needs your attention.**

Git Visualizer suggests branch history. Possible working names include Project Atlas, Code Atlas, RepoLens, BuildMap, Project X-Ray and Code Compass. Availability and trademarks are unverified. Defer naming.

### M5. Biggest risk to usefulness or adoption

The biggest risk is a beautiful report someone opens once, admires and never opens again. Recurring value depends on detecting meaningful changes, remembering decisions and identifying work. If owners still need an agent to establish whether findings are accurate or relevant, much of the original problem remains. Earn trust through transparent evidence, useful comparisons and honest uncertainty.

### M6. Verdict and confidence

| Recommendation | Subjective confidence |
|---|---:|
| Build a personal version | 95% |
| Focus on TypeScript and Supabase | 90% |
| Make comparison central | 90% |
| Eventually release a useful open-source version | 75% |
| Explore paid agency reporting | 60% |
| Immediately build hosted commercial SaaS | 20% |

These estimates express judgement, not measured market probabilities. Build for personal use, design for open-source distribution and postpone commercial infrastructure.

## 4. Missing from this plan

### 4.1 Owner corrections

Let the owner identify generated folders, intentional JavaScript, feature membership, unused integrations, deliberate architectural choices and archived applications. Keep corrections separate from generated analysis to avoid repeated irrelevant findings.

### 4.2 Discovered and declared architecture

Compare intended relationships with observed ones.

```text
Expected
Frontend → API → Database

Observed
Frontend → API → Database
Frontend → Supabase Data API
```

Explain the discrepancy and let the owner decide whether it is intentional. This divergence is called architectural drift.

### 4.3 Explicit metric definitions

“91% TypeScript” could refer to files, lines or bytes. State exclusions and report application source files, application lines, tests, generated code, configuration and assets separately. Account for declaration files and third-party libraries. Track eligible JavaScript application files remaining.

### 4.4 Evidence viewer

```text
Finding          Direct table access detected
Evidence         src/features/orders/useOrders.ts, lines 24–31
Classification   Browser execution likely
Confidence       Medium
Unknown          Current deployed database policies
Suggested action Confirm the intended access model
```

### 4.5 Uncertainty dashboard

Illustrative completeness report:

```text
246 files examined
  8 generated files excluded
  3 files could not be parsed
 12 dynamic imports unresolved
  4 database relationships uncertain
  0 live infrastructure configurations examined
```

### 4.6 Benchmark repository collection

Create controlled examples with expected results for React/Vite, Next.js server and client components, projects with and without Supabase, mixed TS/JS, monorepos, generated code, intentional exceptions, renames, conversions, incomplete migrations and dynamic references. These become regression tests that check existing capabilities after changes.

### 4.7 AI development sessions

Capture a baseline before requesting a feature. Let the agent work, scan again, compare, then let the owner accept or investigate. Ask whether the feature appeared, services or dependencies were introduced, the database changed, tests were added, unrelated areas changed, conversion progressed or relationships became uncertain. This provides a reason to return after every substantial session.

## 5. A sharper MVP

### v0.1 — Personal project understanding

**Objective — answer what is inside my application and what changed.**

Include local Git input, commit or working directory selection, file inventory, generated-file exclusions, TS/JS breakdown, remaining JS list, test inventory, frameworks, direct dependencies, basic Supabase inventory, Docker and CI detection, a high-level system map, evidence links, snapshot JSON, offline HTML, two-snapshot comparison and explicit limitations.

Exclude hosting, authentication, billing, cloning, full network graphs, comprehensive policy analysis, complete privileged-key assessment, contributor statistics, hotspots, architecture scoring, AI summaries, presentation mode, ZIP uploads, Docker images, PDFs, a full plugin architecture and a desktop app.

| Component | Recommendation |
|---|---|
| Language and runtime | TypeScript and Node.js |
| Analysis | Compiler API or ts-morph |
| Schema validation | Zod |
| CLI | Commander or equivalent |
| Viewer | React and Vite |
| Charts | Lightweight SVG or focused chart library |
| Architecture layout | ELK or Dagre if needed |
| Storage | Versioned JSON files |
| Comparison | Dedicated deterministic module |
| Tests | Vitest with controlled examples |

No Supabase backend is required for the initial analyser.

### v0.2 — Architecture and trust

Improve imports, client/server boundaries, Supabase relationships, migration interpretation, dependencies, owner exceptions, change classification and accuracy.

### v0.3 — AI interpretation

Add evidence-linked explanations, semantic change summaries, capability mapping, owner context and questions about analysed facts.

### v0.4 — Presentation and distribution

Add sanitised reports, audience-specific presentation, branded exports, GitHub integration and open-source release assessment.

## 6. Biggest risks

| Rank | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | Confident incorrect conclusions | Critical | Evidence, uncertainty and benchmarks |
| 2 | Expanding MVP | Critical | Personal inventory and comparison |
| 3 | One-time use | High | Integrate with AI sessions |
| 4 | Sensitive reports | High | Local processing, redaction and separate exports |
| 5 | Existing AI explanations | High | Persistent measurements and history |
| 6 | Unreadable graphs | High | Hierarchical exploration |
| 7 | Framework complexity | Medium–high | Limit stacks and document boundaries |
| 8 | Misleading readiness scores | High | Checklists with unknown states |
| 9 | Incompatible snapshots | Medium–high | Version configuration and support reanalysis |
| 10 | Premature commercial infrastructure | High | Validate repeated usage |

## 7. Validation before commercialisation

Use three actual projects of differing size and structure. Before scanning, have the owner answer these questions without an AI agent.

1. How many JavaScript application files remain?
2. Which external services does the application depend on?
3. How many applications and deployable functions exist?
4. Which parts communicate with Supabase?
5. What changed during the last development session?
6. Which parts are least understood?
7. What technical work should happen next?

Run the analyser and compare answer speed and accuracy. Then use it for ten real AI-assisted sessions.

**Proposed validation targets**

- The owner voluntarily opens the report after at least seven of ten substantial sessions.
- At least three useful discoveries were previously overlooked.
- The owner can explain the architecture to another person using the report.
- Important findings consistently provide inspectable evidence.
- False alarms are infrequent enough that the owner continues reading recommendations.
- Comparison adds useful information beyond Git statistics.

If these conditions hold, investigate distribution. If usage fades after the initial excitement, revisit the product before adding commercial functionality.

## 8. My top three recommendations

1. **Reframe around ownership of AI-built software.** The strongest insight is the owner's frustration at losing their mental map as projects grow. Repository analysis is the mechanism.
2. **Make Compare central from day one.** Capture a baseline, let an agent work and help the owner understand the result. This fits the existing workflow and provides recurring utility.
3. **Build trust before intelligence.** Begin with reliable measurements, inspectable evidence, clear limitations and a few useful visualisations. AI can then explain the results while the owner retains independent ways to check them.

**Final recommendation — proceed with a tightly scoped personal prototype.** The most promising opportunity is helping people remain informed and in control of software they build through AI agents.
