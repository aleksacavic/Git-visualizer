# Codex review 4, round 2 (verbatim)

Run with the Codex CLI on 2026-12-17, on a frozen checkout of `ed6a72f`.

---

# Codex review 4 — Round 2

**Commit reviewed:** `ed6a72f0272c65a0c92fd3a25c909e7613652337`  
**Range:** `2f0b308..ed6a72f`  
**Round-one findings:** 7 resolved, 2 partly resolved.  
**New findings:** 1 medium, 1 low.

## Round-one findings

### CR-1 — High — Resolved

**Location:** `src/server/store.ts:107–137`, `src/server/membership.ts:87–106`

The conditional grant now requires the matching request to remain pending for the same email. The approval handler also checks the request again on retry and after a refused batch.

The new `test/admin.test.ts` regression exercises the actual race by declining through the administrative endpoint during the Cloudflare seat read. It checks the response, grant, revision, request status, policy writes and subsequent access. The direct `commitApproval` assertion also establishes that the database guard itself works.

This addresses the original unauthorized grant. There is a separate issue with the batch's claimed all-or-nothing behaviour in CR-11.

### CR-2 — Medium — Partly resolved

**Location:** `src/server/cloudflare.ts:138–157`, `test/helpers/fake-cloudflare.ts:82–83`

Both seat flags are now mandatory booleans. Missing totals, malformed totals, changing user totals and short listings are rejected. The new raw-response tests meaningfully cover those cases.

The listing still isn't established to be complete. `readSeats` counts returned rows without establishing that they are distinct users. It also ignores the reported page number and accepts changing `total_pages` values.

**Failing scenario:** An account has 200 users across two pages. The second response repeats the first 100 users, with `total_count: 200` and `total_pages: 2`. The accumulated row count is 200, so validation passes. The email set contains only the first page's seat holders. The owner can approve someone against an understated seat count.

The fake currently assigns user IDs starting at `u0` on every page, which would conceal an identity-validation problem in an otherwise valid multipage test.

**Fix:** Validate page identity and consistent pagination metadata, require stable user identities and reject duplicate users across pages. Give the fake globally distinct IDs. Add regressions for a repeated page, overlapping users, a wrong page number and changing page totals, alongside a valid multipage listing.

### CR-3 — Medium — Resolved

**Location:** `src/web/app/main.ts:32–44,82–91,104–128`

The Pick operation now owns an abort controller. Forgetting, halting and replacing the operation abort it. The completion guards prevent stale results and errors from updating the page.

The new `test/app-storage.test.ts` case holds the repository-details response, forgets the token locally and through another tab, then releases the response. It checks subsequent GitHub requests, storage, the Pick screen and the cancellation message.

This directly exercises the reported failure. The replacement and halt paths share the cancellation implementation, although this test specifically exercises forgetting.

### CR-4 — Medium — Resolved

**Location:** `src/web/app/main.ts:51–61,170–180,190–199,212–260,277–296`

The report and comparison paths check `halted` before displaying their results. The saved-list refresh and capacity question also have guards against reopening the interface.

The new `test/app.test.ts` regression deliberately delays IndexedDB completion until after the removal notice. It releases the delayed operation and checks the frame, report, home screen, question and notice. This is materially stronger than the original immediate assertion.

The answer's claim that *every* asynchronous path checks after each wait is broader than the implementation. For example, the saved-download callback still completes an outstanding download after its read. I found no remaining route through that callback to reopen the viewer, which was the original finding.

### CR-5 — Medium — Resolved

**Location:** `src/web/app/previous.ts:13–26,38–41`, `src/web/app/main.ts:253–259,292–296`

Both manual saved-comparison entry points now use `oldestFirst`, sharing the automatic comparison's date definition, scan-time fallback and secondary ordering.

The unit tests cover reversed input order, missing commit dates and equal commit dates. The browser regression exercises both actual entry points with the newer commit scanned first and checks the displayed comparison direction.

I also checked that GitHub commit dates are normalized to ISO timestamps before reaching the ordering function.

### CR-6 — Medium — Partly resolved

**Location:** `src/server/jwt.ts:69–98`

The ten-minute lifetime, expiry check and failed-refresh refusal address indefinite caching in the ordinary sequential case. The new `test/server.test.ts` regression uses an injected clock, withdrawn and replacement keys, refresh failure and recovery. Those assertions are substantive.

The cache still permits overlapping refreshes, and a late response can restore a withdrawn key with a newer timestamp than its own fetch.

**Failing scenario:** Refresh A starts and obtains the old key set, but its response is delayed. More than ten seconds later, refresh B starts and installs the replacement key set. A then finishes. It overwrites B's keys and assigns `loadedAt` from the shared `this.fetchedAt`, which now belongs to B. The withdrawn key becomes trusted again.

The sequential test cannot detect this.

**Fix:** Share one in-flight refresh per key store, or use a refresh generation that prevents an older response from replacing a newer result. Associate the successful key set with its own fetch time. Add a controlled overlapping-refresh test with responses completing in reverse order.

### CR-7 — Medium — Resolved

**Location:** `src/server/cloudflare.ts:41–52`

The shared Cloudflare request function explicitly sets `redirect: "error"` for reads and writes.

The regression records request options across GET, PUT and POST, then simulates fetch rejection and checks the approval and rewrite failure responses. This verifies the application's redirect setting and error handling. The mock does not independently establish the deployed runtime's redirect implementation, which is appropriate for an offline test.

### CR-8 — Low — Resolved

**Location:** `site/pages/privacy.html:22`

The notice now distinguishes application access checks from Cloudflare sign-in-list reconciliation. It describes retries and the possibility of receiving a sign-in code during that interval.

The new `test/site.test.ts` assertions check the built privacy page and exclude the previous promise. The wording agrees with the intended removal and hourly reconciliation behaviour.

### CR-9 — Low — Resolved

**Location:** `src/web/app/ui/saved.ts:73–104`, `src/web/app/main.ts:210–234`

Capacity, matching-scan replacement, selected deletion and insertion now occur within a single readwrite transaction covering both stores. The UI handles a capacity conflict and re-reads the choices.

The new Chromium regression opens two database connections and checks concurrent distinct saves at 49 entries, explicit replacement and concurrent saves of the same commit. This directly exercises the original storage race.

The test does not exercise a stale deletion choice through the UI, but the implementation rechecks whether the selected ID still exists before deleting it.

## New findings

### CR-10 — Medium — Concurrent valid requests can be refused during a signing-key refresh

**Location:** `src/server/jwt.ts:69–87`, `src/server/middleware.ts:65–66`

`refresh()` clears the current key map immediately and updates the refresh throttle before awaiting the JWKS response. Other requests arriving during that fetch cannot wait for it. They receive either an unknown-key result or a key-fetch failure, both translated into a sign-in refusal.

**Failing scenario:** Two approved visitors reach the same isolate just after the ten-minute cache lifetime expires. The first request begins a successful refresh. The second arrives while that refresh is pending and receives `403 not_signed_in` despite carrying a valid assertion signed by a continuously published key.

An unknown key can also trigger this temporary loss of valid cached keys while they are still fresh.

The new expiry test issues requests sequentially and therefore passes without detecting this behaviour.

**Fix:** Keep a shared in-flight refresh promise. Requests requiring refreshed keys should await that promise, then verify against its successful result or fail closed together. Preserve the unknown-key throttle. Add a test holding the JWKS response while two valid requests arrive, asserting one fetch and two successful responses after release.

This can be fixed alongside CR-6, but the failure is distinct. CR-6 concerns accepting withdrawn keys. CR-10 concerns refusing valid ones.

### CR-11 — Low — A losing approval batch can still change a request's status

**Location:** `src/server/store.ts:125–137`, `src/server/admin.ts:81–96`

The request update checks the resulting membership revision and grant version. It does not establish that this particular batch performed the grant and revision changes. Checking affected-row counts after `db.batch()` returns cannot undo a statement that already changed a row.

**Failing scenario:** A pending request exists for an email. The owner starts approving it in one tab and directly adds the same email in another. The direct addition commits first, advancing the revision and grant version to exactly the values expected by the outstanding request approval.

The outstanding approval's grant and revision statements change zero rows. Its request statement can nevertheless mark the request approved. `commitApproval` returns false, and the handler can report `changed` despite having modified the request.

The person already has a valid direct grant, so this does not reproduce CR-1's unauthorized access. It does contradict the new all-or-none claim and makes the reported outcome inconsistent with the database mutation.

**Fix:** Make each dependent statement conditional on the preceding statement having succeeded in this batch, using an appropriate transactional SQL mechanism. Add a race test where direct addition wins against request approval and check both the response and final request status.

## What I checked and found sound

- The pending-request predicate belongs in the conditional grant statement and closes the original decline race.
- The seat reader now fails closed for missing Gateway flags and several previously accepted incomplete responses.
- The Pick screen propagates cancellation to the GitHub client and ignores stale completions.
- The delayed IndexedDB regression exercises the report reopening race at the relevant asynchronous boundary.
- Both saved-comparison entry points use the same chronological definition as automatic previous-scan selection.
- Cloudflare calls explicitly refuse redirects across the shared client.
- The privacy correction reflects the separation between D1 authorization and Access policy reconciliation.
- IndexedDB serialization now protects capacity and matching-scan replacement across connections.
- I found no new repository-execution path, unescaped repository rendering, token destination, external network destination or apparent production credential in the reviewed changes.

## Review limits

This was a read-only source and test review of `ed6a72f`. I made no edits, commits, deployments or network calls. I did not run installation, builds, typechecking or tests. I inspected the regression tests and their relationship to the fixes, but did not independently reproduce the reported failing-first or passing runs.

CR-2 and CR-6 remain partly open. CR-10 is an additional medium-severity issue. Approval should wait for those three issues to be addressed.

verdict=CHANGES