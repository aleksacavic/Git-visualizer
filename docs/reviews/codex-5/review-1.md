# Codex review 5 — round 1

**Commit reviewed:** `e26650b922801fe889573168fffba7342ea07527`  
**Scope:** Proposed server scan mode, `docs/architecture.md` §24  
**Findings:** 5 high, 7 medium, 2 low

## High

### SR-1 — The daily caps can exceed the owner's $2 limit

**Section:** §24.4, §24.5, §24.9

The cost calculation contradicts the proposed caps. Using the design's own prices and estimates, a 30-day month permits 6,000 scans.

| CPU per scan | Monthly CPU-ms | Estimated overage |
|---|---:|---:|
| 10 seconds | 60 million | $0.60 |
| 30 seconds | 180 million | $3.00 |
| 240 seconds | 1,440 million | $28.20 |
| 300 seconds | 1,800 million | $35.40 |

Even the upper end of the expected workload exceeds $2. These figures exclude other account usage.

The design also assumes an account-wide spending limit that stops invocations. S0 must establish whether that enforcement actually exists and what it covers.

**Fix:** Make verified spending enforcement an S0 acceptance criterion. Introduce a monthly admission budget based on conservative CPU reservations, including failed scans, with headroom for other account usage. Refuse server scans when the remaining budget is insufficient. Correct the cost table and owner-facing claims.

### SR-2 — Leaving out migrations can produce incorrect security findings

**Section:** §24.6, §24.10

`src/core/analyse/analyse.ts:146–155` uses the actual paths of skipped migrations to establish that database analysis is incomplete.

Replacing those paths with `supabase/migrations/` loses that information. The folder fails `MIGRATION_PATH`.

For example, a repository has browser code reading `public.invoices` and a migration enabling RLS. Unticking the migrations folder can cause the analyser to report that migrations do not enable RLS, instead of reporting that RLS is unknown.

This violates the existing rules for unread migrations and the repository's P1 requirements.

**Fix:** Preserve the actual skipped path internally. Store the chosen folder separately for limitation presentation. Carry unread migration information through scoped scans too, without fetching the excluded bytes. Test omitted migrations that enable RLS, disable RLS, and belong to separate Supabase projects.

### SR-3 — The server memory design does not bound the actual working set

**Section:** §24.3, §24.4, §24.10, §24.11 S0

`src/core/analyse/parse.ts` retains TypeScript `SourceFile` trees for all parsed files. The 48 MiB content cap measures input bytes only. It does not bound decoded strings, syntax trees, analysis maps, snapshot objects or serialization.

A 40 MB repository of images and a 40 MB repository of densely written TypeScript have radically different memory requirements. Two approved visitors can also scan concurrently in one isolate.

The middleware introduces another peak by inspecting a final NDJSON line potentially containing 32 MiB of snapshot JSON.

**Fix:** Make S0 exercise the actual bundled scanner and middleware, including dense valid TS/JS, many small files, large output, repeated outside-analysis rounds and concurrent requests. Establish measured safe limits with headroom. Bound concurrent analysis per isolate or adopt an execution model with adequate isolation. Send usage counts separately so middleware need not buffer or parse the snapshot.

### SR-4 — The deadline and lock do not guarantee one running scan per person

**Section:** §24.4, §24.8, §24.9

`Client.check()` checks elapsed time between operations. Its body-reading loop does not enforce a deadline. Synchronous `analyse()` cannot be interrupted by another ordinary JavaScript callback.

A slow archive stream can therefore continue beyond the four-minute deadline. After six minutes, another request can acquire the expired lock. If the first request subsequently finishes and deletes the lock by email, it releases the second request's lock as well. A third scan can start.

The design also assumes that browser cancellation reliably cancels the binding and executes middleware cleanup.

**Fix:** Give each lock an acquisition identifier and release it conditionally. Enforce deadlines during fetches and stream consumption, propagate cancellation through the binding, and design for cleanup never running. Verify cancellation and expiry on the deployed platform. Test an old request finishing after its replacement acquired the lock.

### SR-5 — The privacy changes leave explicit false promises in the product

**Section:** §24.8, §24.11 S6, §24.13

The proposed copy changes miss several existing statements:

- `src/web/app/index.html:31` says analysis runs in the browser.
- `src/web/app/index.html:41` explicitly promises that the token is never sent to UnderGit.
- `site/pages/landing.html:155` says files are analysed in the visitor's tab.
- `site/pages/landing.html:253–258` contains a diagram and accessible label saying the server never sees code or tokens.

A visitor could read those promises, enter a private token and then use the recommended preselected server mode.

The proposed wording also promises immediate disappearance of data and lock deletion even though the design permits expired locks to survive until retention cleanup.

**Fix:** Audit every visible and accessible privacy statement before enabling server mode. Explain both modes at token entry, including that the server downloads the whole archive even when folders are unticked. Describe retention accurately, distinguish server storage from browser storage, and test the complete built pages for contradictory claims.

## Medium

### SR-6 — The comparison cannot recover `leftOut` from saved snapshot files

**Section:** §24.6, §24.10

`compatibilityOf()` in `src/core/compare/compare.ts` receives two snapshots. The viewer's strict protocol in `src/web/viewer/protocol.ts` also accepts snapshots without the proposed metadata.

A visitor downloads a partial snapshot, clears browser storage, imports it again and compares it with a full scan. The original folder list is gone. A changed `configHash` cannot reveal whether folders, size limits, or both changed. Limitation examples cannot reconstruct folders absent from that commit.

The proposed specific comparison reason and Overview sentence therefore cannot reliably work.

**Fix:** Either persist the canonical folder list in a versioned snapshot schema, or define an explicit metadata protocol and a truthful generic comparison reason when metadata is unavailable. Cover downloaded and reimported snapshots, CLI comparisons, missing folders and simultaneous option changes.

### SR-7 — Browser fallback after account shutdown is not guaranteed

**Section:** §24.5, §24.8

The existing `ScanRunner` creates a fresh `/app/worker.js` for every job. The viewer also loads `/viewer/` when a frame is created.

If the account-wide spending limit stops Pages Functions as described, an already open page can still fail to load either resource. Access to `api.github.com` alone does not establish that browser scanning and report display remain available.

**Fix:** Remove the unconditional availability claim. Test fallback with the site's network requests failing after the page opens, including a cold worker and a newly created viewer. Prefer disabling server scans before account-wide exhaustion.

### SR-8 — The token-bearing POST lacks an explicit redirect prohibition

**Section:** §24.1, §24.2, §24.5, §24.10

The archive redirect policy is detailed, but the page's own `/api/scan` fetch has no equivalent requirement.

A `307` or `308` from a routing change can replay the POST body, including the token, at another permitted destination. The existing app CSP permits both the site and GitHub's API. Checking the final response shape happens too late.

**Fix:** Set `redirect: "error"` on the browser's scan POST, use a fixed same-origin address, and prohibit redirects on the internal binding request. Test redirected POSTs to another site endpoint and to `api.github.com`, verifying that no second request receives the body.

### SR-9 — The archive reader needs stronger resource and completion rules

**Section:** §24.3, §24.10

Two concrete cases remain underspecified.

- An LFS-expanded entry declares hundreds of megabytes for a planned file whose Git blob is a tiny pointer. Buffering the wanted entry before comparing sizes can exhaust the isolate.
- A tar stream contains two zero blocks followed by a large compressed tail or an invalid gzip trailer. Stopping at the tar terminator can bypass expanded-byte accounting and gzip completion checks.

The first-entry prefix rule also needs to distinguish Git's global pax header from the first repository entry.

**Fix:** Reject or stream-discard size mismatches before allocating entry data. Bound numeric parsing and pending pax/GNU metadata, establish the prefix from the first actual repository entry, and drain through validated gzip EOF under the same caps. Add fragmented-stream, trailing-data, corrupt-trailer and oversized wanted-entry tests.

### SR-10 — The parity tests omit important differences between the transports

**Section:** §24.1, §24.3, §24.10, §24.11 S4

The existing `test/github-parity.test.ts` contains 18 commit replays, comprising 17 successful snapshots and one deliberate refusal for invalid UTF-8 names. It also passes a non-default `largeFileLines` configuration for one golden.

The proposed server endpoint cannot express that configuration. More importantly, exercising both sources through one shared Node fake does not establish that the deployed Worker bundle, parser, outside-file preload and fallback behave identically.

A scoped configuration extending an unpredicted JSON file can take different resolution paths through the two modes.

**Fix:** Explicitly replay all 18 outcomes, including matching refusal kinds. Separate configurable transport tests from endpoint tests. Add chained outside configs, truncated trees, Unicode names, duplicate blob IDs, alternate archive order, missing entries and preload-budget boundaries. Compare the actual Worker bundle with the browser build using identical inputs and fixed timestamps.

### SR-11 — The NDJSON and usage contracts are incomplete

**Section:** §24.1, §24.8, §24.9, §24.10

The final `done` line contains a snapshot and existing `GitHubMeta`. That metadata's `bytes` measures GitHub network traffic, while the proposed usage row requires compressed archive bytes specifically. A `failed` line does not define those counters.

A stream can also end halfway through a snapshot, contain multiple terminal lines or deliver an oversized line. Once HTTP streaming starts, the middleware cannot replace that response with a normal JSON error.

Additionally, `functions/_middleware.ts` currently exposes no `waitUntil` through its context type or middleware interface.

**Fix:** Specify strict, bounded message schemas, terminal ordering, failure counters and interrupted-stream behavior. Give middleware a small separate accounting record, pass the execution context explicitly, and validate the complete result before saving or displaying it. Test fragmented UTF-8, malformed lines, duplicate terminals, truncation, cancellation and usage-write failures.

### SR-12 — S0 does not verify the private archive and logging assumptions

**Section:** §24.2, §24.5, §24.11 S0 and S8

S0 proposes testing a public repository with and without authentication. That does not establish how private archive redirects behave or whether a signed codeload URL appears in platform telemetry.

The proposed checks for `console.*`, Workers Logs, Logpush and Tail Workers are useful, but they do not establish the behavior of both deployed execution layers, subrequest tracing, exception reporting or other enabled account-level collection.

**Fix:** Before S1, use an owner-authorized disposable private repository and a narrowly scoped disposable token. Verify the actual redirect path, signed query, token-free codeload request, failure handling, caching behavior and available telemetry on both layers. Keep secrets out of the live-check output. Treat unverified logging behavior as an unresolved privacy condition.

## Low

### SR-13 — The folder estimate overstates request savings

**Section:** §24.6, §24.7

The design says unticking 600 documents saves exactly 600 requests. `gatherGitHub()` already deduplicates reads by blob ID and applies file and content budgets.

Six hundred identical files may require only one blob request, or none additional if the same blob is needed elsewhere.

**Fix:** Derive estimates from the shared read plan and comparison union. Label estimates as approximate when history, outside reads or truncated listings remain unknown.

### SR-14 — The rollout needs an enforceable off switch

**Section:** §14, §24.11, §24.12

The build order says server mode stays off until S8, but S5 adds the endpoint and S6 adds the UI. Hiding an option does not disable direct requests from approved visitors.

The owner-only alternative also requires enforcement in middleware.

**Fix:** Add a server-side setting defaulting to disabled, with explicit owner-only and approved-user states. Test each state, including direct POSTs. Record the owner's decisions concerning D-16 and D-21 before enabling the feature.

## What I checked and found sound

- **Architecture separation.** The dedicated scanner Worker keeps the parser out of ordinary site requests and preserves the offline CLI boundary.
- **Access control.** Placing the endpoint at middleware step 6 preserves the existing host, path, JWT, owner and current-grant checks. The additional origin, header, body and schema checks are appropriate.
- **Archive destination control.** Manual redirects, exact HTTPS host validation, no credentials on the codeload request and refusal of further redirects form a sound SSRF boundary.
- **Git integrity.** Retaining the verified Git tree as the inventory and checking archive bytes against blob IDs is the right design. Missing and transformed entries require the proposed blob fallback.
- **Filesystem safety.** Exact path lookup without extraction, combined with tree modes and skipped links, avoids filesystem traversal and link-following hazards.
- **Shared analysis.** Reusing the gather plan, identity walk, hashing and analyser avoids a second implementation of the rules.
- **Browser improvements.** Sharing verified blobs across comparison sides addresses the owner's request-budget problem. The fixed pool and pacing are reasonable improvements.
- **Compatibility.** Omitting an empty `leftOut` from `configHash` preserves existing hashes. Keeping the original goldens unchanged is an appropriate acceptance criterion.
- **Testing boundaries.** Keeping ordinary tests offline and separating deployed feasibility checks follows `AGENTS.md`.

This was a read-only design review. I made no changes, ran no tests and made no network calls. Cloudflare platform behavior and current pricing remain unverified, as required by the handoff.

**verdict=CHANGES**