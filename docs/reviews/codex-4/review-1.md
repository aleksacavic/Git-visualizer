# Codex review 4, round 1 (verbatim)

Run with the Codex CLI on 2026-12-17, on a frozen checkout of `8b0655a`.

---

# Codex review 4 — Phase 6

**Commit reviewed:** `8b0655a`  
**Range:** `baa2434..8b0655a`  
**Findings:** 1 high, 6 medium, 2 low.

## Findings

### CR-1 — High — A declined request can still grant access

**Location:** `src/server/admin.ts:82–86`, `src/server/store.ts:108–128`

The approval handler checks that a request is pending before performing the Cloudflare reads. The subsequent D1 batch conditions the grant on the membership revision, grant version and allocation, but never checks that the request is still pending. The return value ignores the request update's affected-row count.

**Failing scenario:** The owner opens two portal tabs. One starts approving a request. While it waits for Cloudflare, the other declines it. The approval then creates an active grant and advances the revision. The request remains declined, yet the applicant gains access and is added to the sign-in list.

**Fix:** For request-based approvals, include an `EXISTS` check for the matching pending request in the conditional grant statement. Ensure all three changes succeed together and return `changed` when the request has ceased to be pending. Add a concurrency test that pauses the approval's external reads while declining the request.

### CR-2 — Medium — Incomplete seat information can permit an approval

**Location:** `src/server/cloudflare.ts:130–143`, `test/helpers/fake-cloudflare.ts:72–73`

`readSeats` accepts a missing `gateway_seat` as false and treats absent or malformed pagination metadata as evidence that there is only one page. Both assumptions can undercount occupied seats. The fake Cloudflare implementation supplies the missing Gateway field and complete pagination information automatically.

**Failing scenario:** An account has one remaining seat according to the returned Access flags, but a user whose Gateway flag was omitted holds that seat. Alternatively, the response contains only the first page without usable pagination metadata. The approval succeeds against an understated account total.

**Fix:** Require sufficient evidence to establish both seat flags and the completeness of the listing. Reject missing or inconsistent information with `seats_unknown`. Add tests using incomplete raw API responses, including missing Gateway flags and incomplete pagination.

### CR-3 — Medium — Forgetting the token leaves an authenticated GitHub operation running

**Location:** `src/web/app/main.ts:67–74,87–101`, `src/web/app/commits.ts:21–29`

`onForgotten` stops the scan worker, but the Pick screen's GitHub client runs in the page and retains its own token. `listCommits` already accepts an abort signal. Its caller supplies none.

**Failing scenario:** A visitor starts connecting to a private repository and selects Forget token while the repository-details request is pending. When that request completes, the page can still issue the commits request with the forgotten token. The same issue applies when another tab initiates forgetting.

**Fix:** Give each Pick operation an `AbortController`. Abort it on forgetting, halting and replacement by a newer operation. Ignore stale completions. Test forgetting between the two GitHub requests and assert that no subsequent authenticated request occurs.

### CR-4 — Medium — An asynchronous report can reopen after access removal

**Location:** `src/web/app/main.ts:37–45,142–148,163–169`, `test/app.test.ts:188–209`

The usage request runs independently of report preparation. `halt()` closes the current viewer and hides the application, but `showReport()` can subsequently finish its IndexedDB reads and display a new viewer without checking `halted`.

**Failing scenario:** A scan completes for someone whose access was removed. `/api/usage` returns `not_approved` while the page is loading previous saved scans. The application displays the removal notice and then recreates the report beneath it.

The browser test checks immediately after the notice appears. It can pass before the outstanding report operation finishes.

**Fix:** Invalidate outstanding UI operations on halt. Check that the application is still active after asynchronous reads and before displaying reports, comparisons or other application controls. Add a browser test that deliberately delays IndexedDB completion until after the removal notice appears, then releases it and checks the final state.

### CR-5 — Medium — Saved comparisons can reverse the meaning of changes

**Location:** `src/web/app/main.ts:211,252`, `src/web/app/previous.ts:12–25`

The P6-9 fix uses commit dates for the automatic previous scan, but both manual saved-comparison entry points still order snapshots by scan time alone.

**Failing scenario:** A visitor scans Friday's commit first, then scans Monday's earlier commit. Selecting both saved scans compares Friday to Monday. A finding introduced on Friday can appear resolved, and a finding fixed on Friday can appear new.

**Fix:** Share one chronological ordering function between automatic and manual comparisons. Use the available commit dates with the documented scan-time fallback and tie-breaker. Test both manual entry points with commits scanned in reverse chronological order.

### CR-6 — Medium — Known Access signing keys never expire from the isolate's cache

**Location:** `src/server/jwt.ts:57–67`

A cached `kid` returns immediately, regardless of the age of the cached JWKS. Refresh occurs only when another key is requested.

**Failing scenario:** Access withdraws a signing key while a long-lived isolate still has it cached. Assertions signed with that key continue to pass the signature check in that isolate until expiry or an unrelated refresh, even though the team no longer publishes the key.

**Fix:** Give successful JWKS responses a bounded cache lifetime. Refresh expired entries before accepting them and fail closed when a required refresh fails. Retain the unknown-key refresh throttle. Test key withdrawal with an injected clock and changing JWKS responses.

### CR-7 — Medium — Cloudflare API requests follow redirects without enforcing the destination restriction

**Location:** `src/server/cloudflare.ts:44–48`

The shared Cloudflare API client supplies a bearer token but leaves redirect handling at the fetch implementation's default. The GitHub client and JWKS client both set explicit redirect policies.

**Failing scenario:** A Cloudflare API endpoint returns a redirect to a host outside the permitted services. The server can follow it, violating the repository's network restriction. Depending on the runtime's forwarding behaviour, authorization headers or a policy-write body containing approved email addresses could also travel with it.

**Fix:** Set `redirect: "error"` on the shared Cloudflare fetch. Treat redirects as unavailable or failed operations. Add a test covering reads and policy writes that verifies the explicit redirect setting.

### CR-8 — Low — The privacy notice promises immediate sign-in-list removal

**Location:** `site/pages/privacy.html:22`, `src/server/membership.ts:36–53,108–122`

The privacy notice says a removed person's email is taken off Cloudflare's sign-in list when they are removed. The architecture explicitly acknowledges failed and late policy writes, with hourly reconciliation.

**Failing scenario:** The owner removes a person while Cloudflare's policy API is unavailable. D1 immediately denies future application requests, but the email remains in Access's policy and may remain there until a successful repair.

**Fix:** Explain that application access is withdrawn on the next checked request, that the sign-in list is updated separately, and that failed updates are retried. Update the privacy-page test to cover this distinction.

### CR-9 — Low — The saved-scan limit is vulnerable to concurrent tabs

**Location:** `src/web/app/main.ts:177–188`, `src/web/app/ui/saved.ts:68–90`

The count, replacement decision and insertion occur in separate IndexedDB transactions.

**Failing scenario:** Two tabs each observe 49 saved scans and finish different scans at the same time. Both insert successfully, leaving 51 saved scans without asking the visitor which one to delete. Concurrent scans of the same commit can likewise create duplicates.

**Fix:** Recheck capacity and replacement eligibility in the transaction that writes the metadata and snapshot. Return a capacity conflict to the UI when a deletion choice is required. Test concurrent saves through two database connections.

## What I checked and found sound

- **Repository execution and CLI isolation.** The platform split preserves the read-only Git plumbing and its protections against hooks, filesystem monitors, signature verification and lazy fetching. The browser source reads repository objects as data. I found no new path that executes scanned repository code.
- **GitHub source integrity.** Tree reconstruction, Git byte ordering, subtree verification, blob-size and object-ID checks, first-parent traversal and bounded history handling are substantive safeguards. Truncated trees are handled explicitly.
- **Token destination.** The GitHub client confines requests to the API, uses authorization headers, omits credentials and refuses redirects. I found no path sending the GitHub token to UnderGit's usage endpoint, viewer or snapshot. CR-3 concerns continued use after forgetting.
- **HTML and prompt handling.** The reviewed rendering paths retain escaping and text-only DOM insertion. The P6-2 prompt fix quotes repository values, escapes control and direction characters, uses unpredictable fence markers and keeps the delimiters when shortening the prompt. I found no repository-controlled fence breakout.
- **Viewer isolation.** The opaque sandbox, owned-origin restrictions, hash-based viewer policy, fresh challenge, frame-source check, single transferred port, load ordering and teardown logic agree with the architecture. Clipboard requests are bounded and require transient user activation.
- **Middleware.** The host gate, unusual-path rejection, case-insensitive protected prefixes, owner-only routing, primary D1 grant checks, refusal matrix and gated response caching are consistent with the design. JWT algorithm, signature, issuer, audience and time checks are present. CR-6 concerns signing-key freshness.
- **D1 membership and owner protection.** The membership revision, conditional allocation check, canonical email handling, owner exclusion from grant mutations, removal independent of seat availability and whole-list reconciliation follow the intended design. The hourly worker's owner-hash check addresses the configuration mismatch identified in P6-11. CR-1 and CR-2 remain material exceptions.
- **Usage and public requests.** The strict usage schema, bounded bodies, same-origin checks, atomic counters, keyed IP hashes and pending-request uniqueness are appropriate. Repository names, paths and arbitrary GitHub error messages have no field in the accepted usage record.
- **Public repository and decisions.** I found no apparent production credential, private signing key or personal deployment identifier in the reviewed changes. The browser-first implementation matches D-21. The direct build dependencies are pinned and their reasons recorded in D-19 and D-20.
- **Terms and privacy.** The principal claims about browser-side analysis, token destination, saved reports and the limitations of static analysis agree with the implementation, subject to CR-3 and CR-8.

## Review limits

This was a read-only source and test review. I made no changes, commits, deployments or network calls. I did not run installation, build, typecheck, browser suites or live checks. Consequently, this review does not independently verify the deployed Cloudflare configuration, actual API response shapes, dependency release dates or passing test results.

The approval race in CR-1 is sufficient on its own to withhold approval. The six medium findings also remain open.

verdict=CHANGES