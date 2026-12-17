# Codex review 6, round 2

**Commit reviewed:** `b502d0be7c553f79513ba29b1151679c070cc193`  
**Range:** `d9903ac..b502d0b`

I found no high-severity issue. Two round-one findings remain partly resolved, and I found three new medium-severity issues and two new low-severity issues.

## 1. Round-one findings

| Finding | Status | Assessment |
|---|---|---|
| BR-1 | Resolved | Both clients share GitHub's rate state. Both identity walks finish before the first blob request, and the file plans are checked again afterwards. |
| BR-2 | Resolved | Both commits share the sliding window of request starts, including metadata and retries. The new test measures the combined job. |
| BR-3 | **Partly** | Admission and counter reservation are now synchronous after pacing. The per-client caps hold across concurrent retries. However, a request that loses its response can return its hourly reservation without evidence that GitHub returned the allowance. See below. |
| BR-4 | Resolved | Each attempt has an abortable deadline covering the request and streamed body. Stop remains distinguishable from deadline expiry. The per-commit pause and resume behaviour is preserved. |
| BR-5 | Resolved | A new lookup invalidates the old folder selection. The cache and launch checks include GitHub's repository ID, owner and name. The shared-commit fork regression test addresses the original scenario. |
| BR-6 | **Partly** | Folder aggregation is now linear before sorting, with a meaningful scale test. The recursive listing has an entry limit. The fallback top-level listing still bypasses that limit. See below. |
| BR-7 | Resolved | The landing page now accurately distinguishes fetching and counting other files from analysing their code. The test requires the corrected wording. |
| BR-8 | Resolved | `ownFetches` and `withRetries` now own the distinct-blob calculation and per-commit retry margins for both the estimate and worker. A separate admission issue remains in BR-12. |
| BR-9 | Resolved | The countdown tracks active periods for each commit separately, including the opening and history phases. It no longer compares the entire comparison's elapsed time with one commit's allowance. |
| BR-10 | Resolved | The rewritten test uses 40 files, holds seven requests open, fails the eighth and checks both the abort signals and the absence of a ninth request. |
| BR-11 | Resolved | The new checks inspect ordinary declarations, final declarations without semicolons and dark primitive references. The negative tests cover the original failures. |

### BR-3 — Medium — A lost response can release already-spent hourly allowance

`src/web/app/github/client.ts:166–171, 219–239, 290–300`

The local request counters are fixed. The remaining problem concerns GitHub's hourly allowance.

`settle()` decrements `Shared.out` even when `fetch` rejects without delivering headers. The last known `remaining` count is unchanged. The next attempt can therefore spend the same hourly allowance again.

**Failing scenario:** GitHub last reports three requests remaining. Three concurrent requests reach GitHub and consume those requests, but their connections break before the browser receives any response headers. All three reservations disappear from `out`. The client still sees three remaining and admits retries against them.

The same accounting gap exists for responses without a usable remaining header. The new retry tests supply rate headers on their simulated server errors, so they do not exercise this case.

**Fix:** Retain a conservative debit for requests whose consumption cannot be established from response headers. Reconcile it when a sufficiently recent authoritative rate observation permits that. Add tests in which the fake GitHub spends the request and then rejects the fetch or returns a response without rate headers.

### BR-6 — Medium — The fallback listing bypasses the tree-entry limit

`src/web/app/folders.ts:31–40, 88–91`  
`test/folder-list-scale.test.ts:35–45`

The new limit is applied to the recursive answer. When that answer is truncated, the second, nonrecursive answer is filtered, mapped and sorted without checking its entry count or whether it was itself truncated.

**Failing scenario:** GitHub returns a truncated recursive listing with fewer than 20,000 entries, followed by a top-level answer containing 25,000 folders. The picker accepts it and constructs all those rows synchronously. The worker subsequently refuses the tree. A truncated second answer can also present an incomplete set of selectable folders.

The scale test exercises only an oversized first answer.

**Fix:** Apply the entry bound to both answers before processing them. Refuse a truncated top-level answer consistently with `readTree`. Add regression tests for both fallback cases.

## 2. New findings

### BR-12 — Medium — Valid scans can fail solely because responses arrive out of order

`src/web/app/github/client.ts:155–168, 238–239, 290–300`  
`test/github-job.test.ts:91–115`  
`docs/architecture.md:457–459`

Subtracting outstanding requests from GitHub's last remaining count is conservative, as the round-one answers acknowledge. The problem is that temporary uncertainty immediately becomes a terminal failure.

**Failing scenario:** A scan has ten files and exactly thirteen requests remaining after metadata, including its three-request retry margin. Eight blob requests start. GitHub processes all eight, and the eighth response arrives first, reporting five remaining.

Seven requests are still outstanding from the browser's perspective. The next lane calculates `5 - 7`, throws `rate-limit` and aborts the pool. Only two more requests were actually needed. No external allowance was spent, no request failed, and the plan fit.

The same failure can occur with a comparison's second-commit reservation. The existing boundary test uses the fake's ordinary response ordering.

This contradicts the new assurance that a comparison whose estimate fits will not be refused for its allowance.

**Fix:** When outstanding requests are the only reason admission fails, wait for additional responses and reconsider admission. Fail when the available evidence establishes insufficiency. Keep the reservation synchronous and preserve the deadline and Stop behaviour.

Add a deterministic test that holds the first seven responses and delivers the eighth, with its lower remaining count, first. The scan should finish without overdrawing the allowance.

### BR-13 — Medium — Choosing another repository can hide Stop while the original scan continues

`src/web/app/main.ts:99–128, 158–174, 207–212, 235–259`  
`src/web/app/ui/scan-screen.ts:20–48`  
`src/web/app/ui/scan-runner.ts:25–32`

Connect remains available during a scan. `forgetFolders()` deliberately preserves the scanning section while the worker runs, but `chooseFolders()` then unconditionally calls `scanScreen.hide()`.

That hides the active scan and stops its countdown without stopping its worker. There is also one shared `ScanScreen` for every invocation of `scan()`.

**Failing scenario:**

1. Start a slow scan of repository A.
2. Use Find commits for repository B.
3. Pick a commit of B and click Scan.

A continues fetching from GitHub, but its feed and Stop button disappear. If A finishes, it can clear B's `choosing` state and open A's report over B's selection.

If B is started before A finishes, `runner.run()` stops A. A's asynchronous `catch` and `finally` can then hide B's newly created feed and cancel B's countdown interval.

The fork test covers replacing a folder selection before starting a scan. It does not cover switching repositories during an active job.

**Fix:** Enforce one coherent foreground scan lifecycle. Either prevent repository and commit changes while a worker is running, or explicitly cancel and settle the old scan before entering another folder selection. Bind cleanup and result handling to the individual job so a superseded invocation cannot change its successor's screen.

Add a browser test with A's requests held open while the visitor attempts to select and start B. Verify that the active worker always has its own visible Stop control, and that A cannot overwrite B's state.

### BR-14 — Medium — A truncated listing can show unfinished folders as done

`src/web/app/feed.ts:102–107, 166–175`  
`src/web/app/folders.ts:188–190`  
`test/scan-feed.test.ts:84–100`

When the picker lacks a full listing, `folderTotals` returns `null`. The feed substitutes the number of files already completed or currently fetching for the unknown total.

Once any files phase starts, the condition for `done` also accepts `0 >= 0` for every untouched folder.

**Failing scenario:** GitHub truncates the picker listing. The top-level answer names `docs/` and `src/`. The worker obtains the full tree and starts fetching files from `docs/`. Before any `src/` file starts, the feed displays `src/` as **done, 0 of 0**.

If the scan fails during `docs/`, `src/` remains done in the frozen feed, although its files were never fetched. A folder whose first few requests finish before later requests start can likewise switch from done back to fetching.

The cut-listing test sends file events without the preceding `files` progress event, which avoids the real worker sequence that exposes this failure.

**Fix:** Preserve the distinction between an unknown total and a verified zero. Prefer sending the verified folder totals from the worker once it has built the complete plans. Otherwise, keep unconfirmed folders waiting or in progress until completion is established, and show an unknown denominator.

Test the actual event sequence, including a failure before a known top-level folder receives its first file.

### BR-15 — Low — Failed feeds still describe individual requests as fetching

`src/web/app/feed.ts:135–140, 166–179`  
`src/web/app/ui/feed.ts:34–39, 70–81`

`fail()` freezes the countdown and changes unfinished group states. It does not change the phase, progress text or individual file states.

**Failing scenario:** Expand a folder while eight files are fetching. One request fails and the other seven are aborted. The frozen folder badge says failed, the heading still says “Fetching files…”, and the individual rows continue to say “fetching” indefinitely. Stop has disappeared.

The failure message above the feed establishes that the scan ended, but the expanded details give contradictory information about what is still running.

**Fix:** Give the frozen view an explicit failed phase. Mark outstanding file lines as interrupted or unfinished, reserving “failed” for an individual file only when the worker identifies it as the cause. Keep completed and skipped lines intact.

Add an assertion covering an expanded folder after failure.

### BR-16 — Low — The new feed repeatedly rewrites every folder row, including unchanged rows

`src/web/app/feed.ts:152–163, 176–179`  
`src/web/app/ui/feed.ts:34–50, 70–81`  
`src/web/app/ui/scan-screen.ts:24–29`

The disclosure buttons retain their DOM identity, which protects focus. However, every drawing still rebuilds the view of every folder and writes every row's count, state, classes, attributes and visibility. Open folders additionally copy their entire file history before selecting 50 lines, then replace their file DOM.

**Failing scenario:** A repository has thousands of top-level folders, many containing identical files or files beyond the read budget. The worker can have relatively little fetching to do, yet each countdown tick and progress drawing updates thousands of unchanged DOM rows. Even a countdown-only tick triggers all that work.

The new scale test measures aggregation, and the browser test uses a small folder count. Neither measures the repeated drawing cost.

**Fix:** Cache the last rendered row state and update only changed rows. Separate countdown-only drawings from folder updates, and keep a bounded list of recent lines for each open folder. Consider windowing the list for very large folder counts.

Add a browser regression test that counts DOM mutations during a countdown-only update and during a change to one folder.

## 3. What I checked and found sound

### Request handling and comparison

- The shared rate record and pacing window are created once per job.
- Both commits are opened and their identity walks completed before planned blob fetching.
- The retry-margin definition and ownership of distinct blobs are shared between the page and worker.
- Request admission increments the local counters without an intervening await after the cap checks.
- Attempt deadlines are cancelled during cleanup. The body reader responds to an abort even when the stream stops producing chunks.
- Shared content continues to be checked against its Git blob ID before reuse.
- The strengthened pool-failure test now establishes that outstanding requests receive abort signals.

### Repository text, privacy and execution boundaries

- Folder names and file paths reach the new feed through text nodes and DOM attribute setters. I found no repository-derived HTML interpolation.
- Disclosure IDs are generated locally. Repository paths are not used to construct selectors or executable markup.
- The new feed, bar and countdown introduce no network destination.
- The GitHub request layer retains its fixed API origin, manual redirects, omitted credentials, no-referrer policy and authorization-header handling.
- The usage-report fields remain aggregate counts and fixed error kinds.
- The landing-page correction accurately describes the inventory reads.
- I found no change introducing command-line networking, execution of repository contents, secret-value storage or a new snapshot-format divergence.

### D-28 controls and presentation

- The time picker uses native radio buttons with a shared name and a labelled group. It derives its choices and default from the existing limits.
- The selected time passes through the existing validation before reaching the worker.
- The progress bar uses native `<progress>` semantics, with a file count during fetching and no value during other phases.
- The countdown has a textual warning as well as the warning colour.
- Disclosure state survives routine redraws, and stable button identity preserves keyboard focus.
- The per-folder accounting uses the scan's read plan and counts shared blobs once across the comparison.
- The new component tokens reference existing meaning tokens. The pending `web.css` primitive exception remains contained. I found no additional raw colour, font or dimensional literal in the changed component styles that requires a new exception.

### Review scope

This was a read-only review of the implementation, changed tests, round-one answers and relevant architecture and design decisions at `b502d0b`.

I made no file changes, commits, deployments or network calls. I did not run installation, build, test or Chromium commands under the handoff's read-only restriction. The findings are based on source inspection, and I am not claiming a runtime or deployed-site pass.

**Decision:** BR-3 and BR-6 still need completion. BR-12, BR-13 and BR-14 also require correction before approval.

verdict=CHANGES