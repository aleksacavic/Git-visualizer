# Codex review 2: direction, money, licence, the website plan

Asked by the owner with a pasted brief (2026-12-16); Codex read branch `claude/brave-heisenberg-dyhhjm` at `5855ab0`.
The owner pasted the answer into the session chat. Saved verbatim below. What came of it is recorded in
`docs/06-public-site-plan.md` and, where the owner decides, in `docs/DECISIONS.md`.

---

Read-only review of claude/brave-heisenberg-dyhhjm at 5855ab0, including README, spec, website plan and D-10–D-17. No repository changes.

1. AGREE: rules first; CHANGE the AI boundary.
Deterministic, evidence-linked findings and before/after comparisons are the strongest foundation. Keep “unknown” visible; identical output does not guarantee correct analysis. AI should explain selected findings, cite evidence and label guesses without rewriting rule results. BYOK is reasonable, but show exactly what leaves the browser and require consent. Start with redacted facts, not whole repositories. Anthropic explicitly disables browser SDK use by default because credentials are exposed to page scripts [3].

2. AGREE to a small validation experiment; DISAGREE that demand is established.
The promising customer is a solo AI builder or small agency asking, “What did my agent change, and did it expose data?” File counts and generic explanations alone are weak paid features.

Checked: GitVizz already offers dependency graphs, repository chat and generated documentation, with MIT-licensed code [1]. Sourcegraph offers search, navigation and large-scale change tools [2]. CodeSee’s public action documents continuously updated visualizations [4]; its current commercial availability is UNSURE. AI agents are an obvious substitute for explanations. Your distinction should be repeatable, evidence-backed change review and Supabase-specific warnings.

Test $10–20/month with returning users; that is a pricing hypothesis, not verified willingness to pay. Current competitor prices could not be verified because vendor sites were blocked.

3. CHANGE: AGPL is reasonable, but understand its limits.
Choose AGPL-3.0 if sharing improvements matters more than frictionless commercial embedding. It permits competing paid hosting; relevant source obligations apply, but it does not prevent competition or guarantee revenue. Browser distribution also creates source-delivery obligations. MIT maximizes reuse, including proprietary reuse. BSL is source-available, not open source, and needs carefully drafted production-use restrictions. Closed source weakens inspectability. My preference: AGPL core, hosted convenience/support, with ownership and dependency compatibility checked before release.

4. AGREE with Access; CHANGE token storage and privacy wording.
GitHub officially supports REST CORS, including Authorization [5], so a relay is not automatically necessary. Still test private files, commit listings, archive redirects, truncation and rate limits.

Default “Remember token” OFF; prefer memory-only storage. Filing tokens under an email is not a security boundary against same-origin scripts. GitHub expiry invalidates a token; it does not delete the stored string. Access controls admission, not XSS or compromised application updates. Isolate repository reports from credential-bearing pages, ideally with a sandboxed frame. Protect pages.dev/preview aliases, validate JWTs and test session revocation.

Say “analysed locally in your browser”; separately disclose GitHub traffic, optional AI-provider disclosures and metadata logs. Never promise broadly that “code never leaves your browser.”

5. CHANGE the scope and schedule.
Five–six days is an optimistic prototype estimate, not a trustworthy private-repository launch. Cut the custom owner portal, compute dashboard, payments, scheduling and AI initially. Manage invitations manually in Cloudflare. Client-reported scan quotas are bypassable.

Buy the domain if checkout confirms roughly $12/year and the name still fits. Availability, renewal price and trademark clearance remain UNSURE.

6. CHANGE: defer Python until users request it.
Tree-sitter has browser/WASM support [6], but parsing does not solve imports, framework behavior or security semantics. Two–three weeks might produce a narrow Python prototype; “most languages in months” is unsupported. Start with one requested framework; Firebase is a separate integration, not Python coverage.

DO FIRST:
• Validate reports with five target users.
• Prove private GitHub fetching and browser/CLI parity.
• Ship scan/compare only; measure repeat use.

Hidden risks: false reassurance from migration-only RLS analysis, hostile repository content and AI prompt injection, browser memory limits, lost browser history, and PAT onboarding friction.

Sources:
[1] github.com/adithya-s-k/GitVizz
[2] github.com/sourcegraph/sourcegraph-public-snapshot
[3] github.com/anthropics/anthropic-sdk-typescript
[4] github.com/CodeSee-io/codesee-action
[5] docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests
[6] github.com/tree-sitter/tree-sitter/tree/master/lib/binding_web
