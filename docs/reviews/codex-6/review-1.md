# Codex review 6, round 1

**Commit reviewed:** `d9903acbc89033a20d7e5e8ddbba5cdc06f8fd2c`  
**Range:** `4341d69..d9903ac`

I found seven medium-severity and four low-severity issues. I found no high-severity issue.

## Findings

### BR-1 — Medium — A comparison checks a stale GitHub allowance

`src/web/app/github.ts:141–152, 214, 246–250`

Each opened commit has its own `Client` and rate counters. Opening the second commit consumes requests without updating the first client's remaining allowance. The first client's preflight therefore uses an older number. The second client subsequently resumes with a number that predates the first commit's file fetches.

**Failing scenario:** The first tree response leaves 103 requests. Opening the second commit consumes three, leaving 100. The two file plans, including margins, require 102. The first client accepts the comparison and starts fetching files, although GitHub has already reported an insufficient allowance.

The second commit's remaining history walk can consume additional requests after the first commit has fetched its files.

**Fix:** Share the rate-window state across the comparison. Complete both identity walks before the first blob request, then check both plans against the latest remaining allowance. Keep each commit's own request and time limits separate. Add a boundary test where opening the second commit changes the answer from sufficient to insufficient.

### BR-2 — Medium — Comparison requests can exceed the stated pace

`src/web/app/github.ts:141, 214`  
`src/web/app/github/client.ts:63, 116–128`

The sliding window of request starts belongs to an individual `Client`. A comparison creates two of them.

**Failing scenario:** Both commits open quickly, consuming three requests each. The first commit then starts nine more requests within the same second. Its client sees twelve starts, while the job has actually made fifteen. Switching from the first commit's files to the second commit's files can cause another burst.

This contradicts §5's as-built promise that every request, including metadata, counts toward twelve starts in any second.

**Fix:** Give both clients the same pacing state for the job. Test the combined request timestamps across both openings and both file-fetch phases.

### BR-3 — Medium — The pool can exceed its request cap during retries

`src/web/app/github/client.ts:153–160`  
`src/web/app/github.ts:275–286`

The final request-cap check happens before `await this.pace()`. The request counter increments afterwards. Multiple lanes can pass the check before any of them increments the counter. Retries inside `Client.get` also bypass the pool's initial `ensureAllowance(inFlight + 1)` reservation.

**Failing scenario:** Several in-flight files need retries after earlier failures have consumed the retry margin. With one request remaining, multiple retrying lanes pass the cap check and await pacing. They can subsequently issue multiple requests against that last slot.

The same problem applies to a newly exhausted hourly allowance during a pacing or retry wait.

**Fix:** Make admission and counter reservation synchronous immediately before dispatch, after pacing. Apply the check to every attempt, including retries. Account for the comparison's remaining reservation and add tests with concurrent retries at both the authenticated and anonymous caps.

### BR-4 — Medium — The selected time limit does not interrupt a stalled request

`src/web/app/github/client.ts:91–96, 160, 240`  
`src/web/app/ui/scan-runner.ts:31`  
`src/web/app/scan-protocol.ts:30`

The client checks the deadline between operations. Neither the pending `fetch` nor a pending response-body read has a deadline that aborts it. The page's separate watchdog allows the entire job's time plus two minutes.

**Failing scenario:** A visitor chooses five minutes for a comparison. The first commit's initial request never returns. The worker can remain stuck until the twelve-minute job watchdog terminates it. A single scan can similarly run for seven minutes before termination.

**Fix:** Arm an abortable deadline for each active client, including response-body reads. Pause and resume it with the existing per-commit clock. Distinguish deadline expiry from Stop. Retain the page watchdog for synchronous analysis and worker failures. Test a never-resolving fetch and a stalled stream.

### BR-5 — Medium — The folder screen can start a scan against a different repository

`src/web/app/main.ts:99–126, 157–169, 212–216`  
`src/web/app/index.html:32–62, 78–92`

The Connect section remains available while choosing folders. A successful new lookup replaces `repo` and `commits` without clearing the existing folder selection or hiding its Start button. `scan()` combines the current repository with the previous selection's commit IDs and exclusions.

**Failing scenario:** Choose folders for repository A. Use Find commits for repository B without leaving the folder screen. Click the existing Start button. The worker requests A's commit from B. It ordinarily fails, but a fork containing that commit can succeed and save the result under B.

The cached selection is also keyed only by commit IDs.

**Fix:** Bind `Choosing` to the repository's GitHub ID and owner/name. Invalidate and hide the existing selection when a new repository lookup starts. Verify that the repository still matches before launching the worker. Add a browser test using two repositories with a shared commit.

### BR-6 — Medium — Folder aggregation can freeze the browser

`src/web/app/folders.ts:77–100`

`under()` copies the entire file map into an array and filters it for every top-level folder and every child folder. This makes folder construction quadratic in the number of folders and files. It runs synchronously on the page.

**Failing scenario:** A repository contains 10,000 source files, each in its own top-level folder. Building the folder screen allocates and examines approximately 100 million map entries before rendering the rows. A comparison can make this substantially worse. The picker also accepts recursive listings before the worker enforces its tree-entry limit.

This is particularly problematic for the large repositories D-24 is intended to support.

**Fix:** Aggregate counts, bytes, notes and warning flags in one pass over the deduplicated paths, updating their top-level and second-level folders. Sort the resulting folder records afterwards. Bound the work done for oversized listings and add a large synthetic listing test.

### BR-7 — Medium — The landing page incorrectly promises that other files are not read

`site/pages/landing.html:179`  
`src/core/analyse/gather.ts:136–144`  
`src/web/app/github/plan.ts:74–86`  
`src/core/analyse/inventory.ts:11–20`  
`test/site.test.ts:169`

The landing page explicitly says that CSS, HTML, Python, Go, Vue and Svelte files are listed and counted but not read. The read budget includes those files. Their contents are fetched, checked and used for inventory processing, including binary detection and line counting.

**Failing scenario:** A visitor scans a repository containing a private Python implementation, relying on the coverage statement. Its bytes are downloaded and read in the browser when within budget.

I found no evidence that these bytes go to UnderGit's server. The public description of what the browser reads is nevertheless inaccurate. The current site test requires the inaccurate sentence.

**Fix:** Say that other files are fetched and counted within the scan limits, and that UnderGit does not perform its TS/JS code analysis on them. Update the test to require the accurate distinction.

### BR-8 — Low — The comparison estimate uses a different retry margin from the scan

`src/web/app/folders.ts:146–158`  
`src/web/app/github.ts:143–158`

The picker applies `ceil(files / 50) + 2` once to the union. The scanner applies it independently to each commit's own requests.

**Failing scenario:** Two commits each have ten distinct, unshared files. The picker estimates 29 requests including six metadata requests. The worker reserves 32. Near the allowance boundary, the page can say the comparison fits and the worker can immediately refuse it.

The margin definition also has two owners, contrary to AGENTS.md.

**Fix:** Extract the per-side distinct-blob accounting and retry margin into shared, platform-free planning code. Use it in the estimate and the worker, with a regression test at the allowance boundary.

### BR-9 — Low — The comparison feed displays the wrong elapsed-time budget

`src/web/app/main.ts:223–226`  
`src/web/app/feed.ts:40–47, 83–85`

The feed starts one timer for the entire job and displays it against one commit's chosen limit. The worker gives each commit its own active time allowance.

**Failing scenario:** With ten minutes selected, the first commit takes eight minutes and the second takes four. The feed displays twelve minutes of ten minutes while the comparison is still legitimately running.

**Fix:** Display elapsed active time for the current commit, accounting for the opening and pause phases, or label and display the whole job's elapsed time against its actual job budget. Add a two-commit feed test.

### BR-10 — Low — The pool failure test cannot establish that the pool stops

`test/github-source.test.ts:72–78, 188–199`

The fixture contains five files and the pool allows eight concurrent requests. The test asserts that at most eight blob requests were made. Fetching every file despite the failure satisfies that assertion.

`failedAt` is checked only for being positive. It is never used to establish whether more work started after failure.

**Failing scenario:** Remove the pool's abort-on-failure behaviour. The fixture can still request all five files and pass this test.

**Fix:** Use substantially more files than the concurrency limit. Hold several initial requests open, fail another deterministically, and assert that queued files never start and outstanding requests receive the abort signal.

### BR-11 — Low — The website token test permits undeclared raw-value exceptions

`test/ui-tokens.test.ts:207–236, 241–250`  
`design-system/web.css:13–25`

The new test extracts only custom-property declarations whose values end in semicolons. It checks the ordinary meaning and component blocks, but does not validate references in the dark override through the same layer checks.

**Failing scenario:** Add `color: red;` to an existing `:root` block in `web.css`. The rule count is unchanged and the custom-property extractor ignores that declaration. A dark primitive can also refer directly to a component token without the primitive-reference test inspecting it.

**Fix:** Validate every declaration in every block, reject ordinary declarations in the token file, and apply the primitive-reference checks to dark overrides. Add negative tests for both cases.

The current `web.css` exception itself appears contained. This finding concerns the enforcement that is supposed to keep it contained.

## What I checked and found sound

### Sign-in and authorization

- The Access assertion header takes precedence over the exact `CF_Authorization` cookie. An invalid nonempty header does not silently fall back to a valid cookie.
- Both paths reach the same signature, algorithm, issuer, audience, expiry, time-claim and email checks.
- JWKS retrieval uses `redirect: "manual"` and requires HTTP 200. Redirects cannot supply trusted keys through this path.
- The existing key-expiry and refresh protections remain in place.
- The sign-in failure page is restricted to the app entry point. The failure reason comes from the fixed verifier vocabulary and is further restricted before interpolation.
- API failures remain JSON refusals. The grant check and owner-only checks remain in force.

I found no new authentication bypass or fail-open path.

### Repository text, token handling and network boundaries

- Folder labels, warning text, feed paths, estimates and saved-scan notes use DOM text operations. Repository-derived attribute values use DOM setters.
- The report and comparison continue through the existing escaping and isolated viewer paths.
- The GitHub client constructs requests against the fixed API origin, omits credentials, prevents redirect following and supplies the token through `Authorization`.
- The token-help links contain fixed GitHub form parameters. They do not interpolate the visitor's token.
- The new worker file events contain paths and processing states. The usage-report construction continues to send aggregate counts and fixed error kinds.
- I found no new command-line network call, repository execution path or off-list automatic network destination.

### Left-out folders and snapshot correctness

- The read plan keeps real skipped paths separate from `shownAs` display examples.
- The analysis treats withheld contents as unavailable while retaining path existence for import resolution, edge functions and migration processing.
- The migration handling retains unread paths for RLS uncertainty, including scoped scans.
- The excluded limitation counts files and prioritizes the selected folder examples.
- Empty `leftOut` does not change the existing configuration hash. Nonempty lists are normalized and included.
- The comparison reason distinguishes what the snapshots establish from what remains unknown after downloading and reloading.
- Saved-scan metadata retains the explicit list, and the replacement key includes the configuration hash.
- Shared blobs are checked against their Git IDs before reuse. I found no new ordinary full-scan snapshot divergence from the command-line analysis.

### Headers, rendering and design

- The Hollow mark is fixed markup. The offline favicon is constructed from owned assets, and the website favicon has its own restrictive policy with the style hash.
- The landing page's social card and new script use the site's own assets.
- The `html-safety` helper removes only the exact expected mark and favicon after requiring each exactly once. It does not generally allow arbitrary SVG circles, links or external references.
- The pending `web.css` exception is confined to the website token layer in the current code. I found no corresponding spread of raw design values into the report, viewer or new control stylesheets.
- The landing page identifies its animated repository example as illustrative. The main browser-only analysis and token privacy statements agree with the implemented architecture, subject to BR-7's file-reading claim.

## Verification scope

This was a read-only source and test review. I made no file changes, commits, deployments or network calls. I did not run installation, build, test or browser commands because the handoff prohibits creating or modifying files. The findings are based on the checked-in implementation and its test coverage, without claiming a runtime or deployed-site pass.

**Decision:** The comparison's shared request accounting, request-cap enforcement, active deadline, repository-selection consistency, folder-list scalability and inaccurate public coverage statement need correction before approval.

verdict=CHANGES