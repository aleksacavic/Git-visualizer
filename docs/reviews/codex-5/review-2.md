# Codex review 5 — round 2

**Commit reviewed:** `7a5ce036ef6b12d5100d163e2f784056fdc2c7bc`  
**Scope:** Revised `docs/architecture.md` §24, D-25 and the round-one answers. Intervening implementation work excluded from review.

**Result:** 9 resolved, 5 partly resolved. Four new findings.

| Open findings | High | Medium | Low |
|---|---:|---:|---:|
| From round 1 | 2 | 3 | 0 |
| New in round 2 | 0 | 3 | 1 |
| **Total** | **2** | **6** | **1** |

The revision substantially improves the design. The remaining blockers concern CPU accounting, lock lifetime, snapshot correctness and several contracts that cannot yet be implemented or tested exactly as written.

## 1. Round-one findings

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| SR-1 | High | **Partly** | Worst-case reservations and corrected arithmetic are appropriate. Reconciliation can still release CPU budget that has already been spent or committed. |
| SR-2 | High | **Resolved** | Real skipped paths, separate presentation names and `outside.unread` restore migration completeness information. The proposed tests cover both RLS directions, scopes and separate projects. |
| SR-3 | High | **Resolved** | Parsed-code caps, measured headroom, one active scan per isolate and streaming middleware address the design deficiency. Actual safe limits remain an S0 acceptance condition. |
| SR-4 | High | **Partly** | Acquisition identifiers fix stale releases. Fetch deadlines improve cancellation. The lock's lifetime still assumes a CPU limit provides a wall-clock guarantee. |
| SR-5 | High | **Resolved** | The revised audit covers the previously missed app, landing and accessible statements, explains whole-archive processing, and corrects lock retention. S6 precedes activation. |
| SR-6 | Medium | **Partly** | The generic comparison reason is sound when an exclusion example exists. A legitimate `leftOut` can change the hash without producing any such example. |
| SR-7 | Medium | **Resolved** | The unconditional fallback promise is removed. Cold worker and viewer failures are explicitly tested. |
| SR-8 | Medium | **Resolved** | Fixed same-origin POST, redirect rejection on both calls and replay tests address the original risk. |
| SR-9 | Medium | **Resolved** | Size checks precede allocation, metadata and numeric fields are bounded, and the reader drains through validated gzip completion. |
| SR-10 | Medium | **Partly** | Transport coverage is substantially better. The deployed-bundle replay still cannot express all the promised test inputs through the production interfaces. |
| SR-11 | Medium | **Partly** | The bounded stream and separate usage record are improvements. A success record can still precede a failed result, and middleware cannot guarantee delivery of the accounting row. |
| SR-12 | Medium | **Resolved** | The disposable private repository, both execution layers, logging checks and activation conditions address the design requirement. The platform facts themselves remain unverified. |
| SR-13 | Low | **Resolved** | Shared planning, distinct blob IDs, comparison unions and approximate estimates address the request-count error. |
| SR-14 | Low | **Resolved** | The middleware-enforced, default-off setting, direct POST tests and recorded D-25 decision provide the required rollout control. |

### SR-1 — Reconciliation can underestimate spending

**Severity:** High  
**Section:** §24.4, §24.9, §24.11 S0 and S5

The reservation-only design is conservative. The reconciliation design is not.

The proposed fallback of `cpuTimeP99 × request count` is not an upper bound on total CPU. A percentile explicitly permits observations above it.

For example, consider 1,000 requests with 995 using 1 second and five using 120 seconds. A 1-second P99 would produce an estimate of 1 million CPU-ms. Actual use is 1.595 million CPU-ms.

There is a second problem even if GraphQL provides an exact sum. A scan can reserve CPU before the analytics query's cutoff and still be running, or its invocation can be missing from the returned data because of reporting delay. Adding only reservations made after the cutoff loses that reservation.

The single monthly counter also does not identify which reservations are outstanding. The current `counters` table has `(day, key)` as its primary key, so the monthly row needs a canonical day value as well.

Consequently, §24.4's assertion that the counter is never guessed down and §24.9's unconditional cost claim are unsupported.

**Fix:** Keep worst-case reservations for the whole billing period unless S0 establishes an authoritative, complete CPU total and a reliable reconciliation boundary. Never release budget from percentiles. If reconciliation is retained, preserve outstanding and unconfirmed reservations, account for delayed data, and make the update atomic against concurrent admissions. Define the billing-period key and test month boundaries, late invocations, reporting lag and concurrent reconciliation.

The simplest safe first release is reservation-only admission with analytics used for display.

### SR-4 — Lock expiry still permits overlapping work

**Severity:** High  
**Section:** §24.2, §24.4, §24.5, §24.10

The `lock_id` change correctly prevents an old request from deleting its replacement's lock.

The remaining issue is the statement that after the lock's lifetime a request can only be sending a finished answer. The design derives this from three minutes of fetching, up to two minutes of CPU and one minute of margin.

CPU time does not establish a maximum elapsed duration. Scheduling delays, suspension or waiting on progress-stream backpressure can consume elapsed time without consuming the corresponding CPU allowance. The synchronous analyser also cannot observe an ordinary abort callback while running.

For example, a request begins analysis shortly before the fetch deadline, spends substantial elapsed time suspended or blocked, and remains capable of doing work when its D1 lock expires. A second request can then acquire the lock. Both requests have valid CPU reservations.

**Fix:** Establish an enforceable execution lifetime in S0, including suspension and response backpressure. Alternatively, introduce lease renewal and ownership checks at asynchronous boundaries, bound progress delivery, and establish what prevents synchronous work from outliving its lease. If strict exclusion cannot be guaranteed, document that explicitly and obtain the owner's agreement to the weaker guarantee.

Add a test where elapsed time advances independently of consumed CPU and a replacement request arrives while the original can still work.

### SR-6 — An absent folder leaves no evidence for the comparison reason

**Severity:** Medium  
**Section:** §24.6, §24.10

The revised reason depends on an `excluded` example ending in `/`.

Consider a comparison of commits A and B. Only B contains `docs/`. The visitor unticks `docs/` in the union picker, and saves A's snapshot. Its `configHash` includes `docs/`, but it has no excluded file under that folder and therefore no folder example.

The visitor later imports that snapshot and compares it with an ordinary full scan of A. The hashes differ solely because of `leftOut`. Neither snapshot has an exclusion example. The core reports:

> Different scan options (size limits or untracked files).

Neither of those options changed.

The same problem arises when the only excluded files are outside a scoped scan, since §24.6 deliberately omits those files from limitations.

**Fix:** Make the reason for an unexplained hash difference genuinely generic, such as “Different scan options.” Alternatively, preserve sufficient versioned information to identify option differences reliably.

Add both absent-folder and outside-scope reload cases. If truthful wording requires changing an existing comparison golden, update that golden deliberately. Preserving it cannot take precedence over correctness.

### SR-10 — The deployed-bundle replay has no way to supply all its inputs

**Severity:** Medium  
**Section:** §24.1, §24.4, §24.10, §24.11 S4

The revised transport tests correctly account for the 17 successful snapshots, the invalid-name refusal and the non-default `largeFileLines` case.

The separate deployed-bundle requirement still promises the same replays with identical options and timestamps.

The scanner endpoint expressly refuses `config`. The browser's `ScanJob` and `src/web/app/worker.ts` also provide no configuration or clock input. The underlying `scanGitHub()` supports an injected clock, but those production entry points do not expose it.

A replay using the non-default configuration therefore cannot be performed through both stated production interfaces as written.

**Fix:** Specify two distinct acceptance suites.

- Run all 18 configured replays through the shared transport interfaces with injected clocks.
- Run the production bundles through their real entry points using supported default options, comparing with default-option reference results and normalizing only `scannedAt` if necessary.

Alternatively, define a test harness that invokes the exact bundled implementation without extending the public request schema. State how it supplies the fake GitHub transport, configuration and clock.

### SR-11 — A successful usage line can precede a failed scan

**Severity:** Medium  
**Section:** §24.1.1, §24.9, §24.10

Consider a scanner that emits a successful `usage` line and begins sending a 30 MiB `done` line. The Worker terminates, or the stream breaks halfway through the snapshot.

The page correctly discards the result and reports `server-unavailable`. The middleware has already received a successful usage record. The specified fallback applies only when there was no usage line.

The portal can therefore report a successful scan that produced no usable result. A complete usage line followed by no terminal line has the same problem.

There is also no guarantee that cleanup or `waitUntil` registration will run after every cancellation or platform termination.

**Fix:** Define whether usage measures scanner completion, successful stream completion or receipt of a validated result. For stream completion, retain the bounded usage record until clean EOF, track terminal framing without buffering the snapshot, and classify interrupted transmission as failure. Describe usage writes as best effort where platform termination can prevent them.

Test interruption after successful usage, interruption inside `done`, missing terminal after usage, cancellation and accounting-write failure.

## 2. New findings

### SR-15 — Leaving out outside files can create false unresolved relationships

**Severity:** Medium  
**Section:** §24.6, §24.10, §24.11 S1

The new `outside.unread` preserves information for migrations, but §24.6 explicitly removes excluded outside files from `outside.paths`.

That set has other consumers.

- `src/core/analyse/analyse.ts:70` constructs `allPaths` from inventory contents and `outside.paths`.
- `src/core/analyse/imports.ts:273` uses membership in `allPaths` to distinguish an existing outside file from a missing import.
- `src/core/analyse/analyse.ts:156` passes `outside.paths` to Supabase analysis.
- `src/core/analyse/supabase-facts.ts` uses those paths to distinguish existing outside edge functions from unresolved invocations.

Consider a scoped scan of `app/` containing an import of `../shared/client.ts` and an invocation of the existing `supabase/functions/invoice` function.

If the visitor unticks `shared/` and `supabase/functions/`, both targets disappear from the existence sets. The analyser can now record unresolved relationships even though the verified tree established that both targets exist.

The new migration tests do not cover this.

**Fix:** Separate knowledge that a path exists from permission to read its contents. Preserve excluded outside paths for existence-only resolution, including imports and edge functions, while making their bytes unavailable to readers. Audit the remaining `outside.paths` consumers for the same distinction.

Add scoped fixtures covering existing excluded imports, edge functions and genuinely missing targets. Assert the relationships that must not be reported.

### SR-16 — The progress protocol has no shared folder-index mapping

**Severity:** Medium  
**Section:** §24.1, §24.1.1, §24.6, §24.8

The progress schema defines `folder` as an index in the request's folder order. The request contains `leftOut`, but no ordered folder list. The scanner independently reads one commit's tree.

The page can have a different list because it displays the union of both commits or because its initial recursive listing was truncated.

For example:

| Folder index | Commit A | Commit B | Page's union |
|---|---|---|---|
| 0 | `app/` | `app/` | `app/` |
| 1 | `src/` | `docs/` | `docs/` |
| 2 | — | `src/` | `src/` |

A progress event for index 1 from A can mark `docs/` as processed while the scanner is actually reading `src/`.

The result is a misleading live feed, despite both sides individually using deterministic sorting.

**Fix:** Define a canonical per-commit folder ordering that both sides can derive and retain, with an explicit mapping to the display union. Bind the mapping to the verified tree or disable folder-specific progress when the mapping cannot be established. Define treatment of root files, nested folders and excluded folders.

Test comparisons with different top-level folders, truncated picker listings and differing folder orders.

### SR-17 — S0 requires the production scanner and middleware before they exist

**Severity:** Medium  
**Section:** §24.4, §24.10, §24.11 S0–S5

S0 must establish measured memory and CPU limits using the bundled scanner and real middleware before S1.

However:

- S3 builds the tar reader.
- S4 builds the archive transport and scanner bundle.
- S5 builds the scanner Worker, stream reader, middleware route and binding.

The S0 throwaway Worker can establish platform capabilities and measure the existing parser. It cannot establish the actual peak of the later archive transport, outside preload, response serialization and middleware combination without implementing those components early.

A prototype using a synthetic `Gathered` object could pass the proposed memory threshold while the final scanner fails because it simultaneously retains additional archive buffers, decoded content and serialized output.

The design currently lacks a mandatory repeat of the full S0 resource suite against the completed system.

**Fix:** Split feasibility and production acceptance.

- **S0:** Verify platform limits, binding behavior, private archive handling, logging, billing and preliminary parser measurements.
- **After S5, before activation:** Repeat every resource case from §24.4 against the actual bundled scanner and middleware deployed in a controlled environment. Finalize caps and CPU reservations from those results.
- **S8:** Confirm that the deployed artifact and settings match the measured versions.

Keep `SERVER_SCAN` off for ordinary visitors until the production measurements pass.

### SR-18 — The portal counts server comparisons differently from browser comparisons

**Severity:** Low  
**Section:** §24.1, §24.9, §24.11 S7

A browser comparison produces one `compare` usage row. `src/web/app/main.ts:168` sums both sides into that row.

A server comparison produces two separate requests, each carrying `compare: true`. Each successful request produces a `compare` row.

The existing aggregation in `src/server/store.ts:185–186` sums rows by kind. Without another change, one server comparison appears as two comparisons, while one browser comparison appears as one. If the second server request fails, the portal can show one successful comparison and one failure even though the comparison never completed.

Counting two admissions against the owner's daily scan cap is intentional. The portal's comparison count has a different meaning.

**Fix:** Define the portal's unit explicitly. The simplest option is to label server rows as individual scan requests or comparison sides and keep them separate from completed comparison counts. If completed comparisons are required, introduce a privacy-safe way to correlate the two requests and their outcomes.

Test a successful pair, a failed second side and a cancelled pair.

## 3. What I checked and found sound

- **Architecture separation.** The dedicated scanner Worker preserves the offline CLI and keeps the parser out of ordinary site requests.
- **Owner decisions.** D-25 records the default mode, approved audience and daily caps. The default-off middleware control makes staged rollout enforceable.
- **Authentication and authorization.** The proposed endpoint retains the existing host, path, Access JWT and current-grant checks before scanner admission.
- **Token and redirect handling.** The fixed POST address, redirect rejection, manually validated archive destination and credential-free codeload request form an appropriate boundary.
- **Archive integrity.** The verified Git tree remains authoritative. Exact lookup, preallocation size checks, blob verification and fallback preserve the distinction between Git contents and archive transformations.
- **Archive completion.** The revised handling of fragmented metadata, oversized entries, tar termination and gzip completion addresses the original resource and integrity concerns.
- **Migration completeness.** Preserving real skipped migration paths is the correct fix. The additional scoped unread set is appropriate for database analysis.
- **Browser improvements.** Blob sharing, union planning, bounded concurrency and pacing address the owner's large-repository problem.
- **Privacy rollout.** The explicit inventory of claims, accessible-name coverage, private-repository checks and activation conditions materially improve the proposal.
- **Testing boundaries.** Ordinary tests remain offline. Deployed feasibility checks belong in `test/live/`, with the repository's network rules amended before those checks are implemented.

This was a read-only design review of commit `7a5ce03`. I made no edits or commits, ran no tests and made no network calls. Cloudflare pricing, runtime guarantees, analytics completeness, logging behavior and private GitHub archive behavior remain matters for the specified live checks.

**verdict=CHANGES**