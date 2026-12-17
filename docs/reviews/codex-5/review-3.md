# Codex review 5 — round 3

**Commit reviewed:** `230ae648fe662337a70f5e909a280f021c8930f3`  
**Scope:** Revised `docs/architecture.md` §24, the round-2 answers, D-25 and the existing implementation on which the design depends.

**Result:** Six previous findings resolved, three partly resolved. Four new findings.

| Open findings | High | Medium | Low |
|---|---:|---:|---:|
| From round 2 | 2 | 1 | 0 |
| New in round 3 | 0 | 3 | 1 |
| **Total** | **2** | **4** | **1** |

The revision addresses most of the previous review. The remaining blockers concern admission accounting, the proposed concurrency guarantee, folder progress and failure handling.

## 1. Round-2 findings

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| SR-1 | High | **Partly** | Removing reconciliation, retaining reservations and using billing-period keys are sound. The proposed admission SQL and the middleware CPU allowance still fail to establish the claimed worst-case bound. |
| SR-4 | High | **Partly** | Accepting occasional overlapping analysis is reasonable. The stronger guarantee retained for fetching and answering is still unsupported, particularly after cancellation or a broken stream. |
| SR-6 | Medium | **Resolved** | The generic comparison reason is truthful without app metadata. The deliberate golden update and both reload cases address the finding. |
| SR-10 | Medium | **Resolved** | The two suites now have achievable inputs and distinct purposes. The configured replay belongs in suite A, and suite B exercises the actual production interfaces with supported defaults. |
| SR-11 | Medium | **Resolved** | The accounting unit is explicit. Holding usage through terminal framing and clean EOF addresses premature success. Best-effort writes and the separation from admission are appropriate. |
| SR-15 | Medium | **Resolved** | `withheld`, preserved outside existence information and the prohibition on returning withheld contents address the false unresolved relationships. The added tests cover both existing and missing targets. |
| SR-16 | Medium | **Partly** | Per-commit ordering, hash binding and totals-only fallback are sound. The specified verified-tree interface does not actually provide the folder entries required to construct that order. |
| SR-17 | Medium | **Resolved** | S0 and S5b now have distinct feasibility and production-acceptance responsibilities. The real middleware, staging isolation, measurement cases and deployed artifact check address the original sequencing defect. |
| SR-18 | Low | **Resolved** | Separate server request and comparison-side counts avoid inventing completed comparisons. The failed and cancelled pair tests are appropriate. |

### SR-1 — Reservations still do not establish the claimed worst-case bound

**Severity:** High  
**Section:** §24.4, §24.9, §24.10, §24.11 S0 and S5b

Removing analytics reconciliation resolves the most important accounting error from round 2. The canonical billing-period row also resolves the ambiguity in the previous counter design.

Two problems remain.

**The first reservation bypasses the budget condition.**

The proposed SQL is:

```sql
INSERT INTO counters (day, key, n)
VALUES (?period, 'server-cpu', ?r)
ON CONFLICT (day, key) DO UPDATE
SET n = n + ?r
WHERE n + ?r <= ?budget
RETURNING n
```

The `WHERE` applies only to the conflict-update branch.

Suppose the owner lowers `SERVER_CPU_MS_PER_PERIOD` to 50,000 and the reservation is 61,000. On the first request of a new billing period, there is no conflicting row. The insert succeeds and admits a scan that exceeds the entire period's budget.

The same problem occurs with a zero budget.

**The middleware's 1,000 CPU-ms allowance is not an established upper bound.**

The design explicitly says that whether Pages Functions honour `limits.cpu_ms` is unestablished. It then reserves exactly 1,000 CPU-ms for middleware and concludes that no admitted scan can exceed its reservation.

Consider an answer near the 32 MiB limit delivered in many small chunks. The middleware runs stream callbacks, searches for line boundaries, tracks framing, forwards chunks and performs its other request work. Neither the proposed scanner CPU cap nor the middleware's bounded memory establishes that this work consumes at most 1,000 CPU-ms.

S5b can measure representative cases. A measured maximum alone does not establish an enforced ceiling.

**Fix:**

- Apply the reservation condition to initial insertion as well as subsequent increments. Test an empty period with budgets of zero, one less than the reservation, exactly the reservation and more than the reservation.
- Establish an enforceable middleware CPU ceiling and reserve against it, or explicitly separate the scanner's enforceable CPU budget from an estimated middleware allowance.
- If middleware remains estimated, qualify the worst-case and zero-overage claims in §24.4 and §24.9 accordingly.
- Include heavily fragmented answers and cancellation in the middleware resource measurements.
- Establish in S0 how CPU for invocations crossing a billing boundary is attributed. If attribution can differ from admission time, retain sufficient headroom or reservations across that boundary.

The reservation-only approach remains my recommendation. These are corrections to its enforcement and claims.

### SR-4 — The proposed weaker guarantee still overpromises

**Severity:** High  
**Section:** §14, §24.1, §24.2, §24.4, §24.5, §24.10, §24.12

**My judgement on the owner decision:** accepting occasional overlapping synchronous analysis is sound in principle. I would recommend accepting that specific trade-off, provided the actual guarantee is described accurately.

The revised design has several appropriate safeguards:

- Ownership-specific lock deletion.
- A deadline passed to the scanner.
- Checks around asynchronous operations and after analysis.
- Dropped progress under backpressure.
- Independent reservations for both admissions.
- No shared repository state between analyses.

The remaining problem is the promise that at most one scan per person is fetching or answering at any moment.

#### Cancellation can release the lock while the scanner is still fetching

Consider this sequence:

1. Scan A acquires its lock and starts downloading an archive.
2. The browser cancels, or the middleware's response stream breaks.
3. The middleware releases A's lock, as the endpoint tests require after a broken stream.
4. Cancellation does not reach the scanner through the binding. §24.5 expressly identifies that propagation as unverified.
5. Scan B acquires a new lock immediately.
6. A continues its existing download or starts another GitHub request before its own `notAfter` deadline.

A's lease remains valid by its local clock. It has no way to learn that its lock has been released.

Both scans are now fetching.

This requires no suspension and no unusual CPU behaviour. A normal cancellation is sufficient if propagation fails.

#### A lease check does not terminate an operation already underway

Checking `notAfter` before an awaited write prevents starting a write after an observed expiry. It does not itself cancel a write already pending when the lease expires.

Likewise, bytes already accepted into downstream buffers may continue reaching the visitor after the scanner stops producing new data.

The design needs to distinguish starting work, completing work and delivering previously buffered bytes.

**Fix:**

- Release a lock early only after evidence that the scanner has stopped, including on failure.
- On an ambiguous cancellation, binding interruption or middleware failure, retain the lock until expiry unless scanner termination is independently confirmed.
- Define how pending mandatory writes are aborted at the lease deadline. A check before awaiting them is insufficient.
- State the guarantee in terms the implementation can enforce. For example, one live admission per person, with abandoned or expired work potentially continuing briefly, independently budgeted, and no new scanner operations once expiry is observed.
- If strict fetching exclusion remains a requirement, establish a reliable cancellation or externally enforced execution boundary before claiming it.
- Add tests where the middleware observes cancellation but the fake scanner deliberately continues, and where an awaited terminal write crosses lease expiry.

The owner should be asked to accept the corrected guarantee. The current question describes only overlapping analysis and therefore understates the possible overlap.

### SR-16 — The canonical folder order needs an input the gatherer discards

**Severity:** Medium  
**Section:** §24.1 step 3, §24.1.2, §24.6, §24.10, §24.11 S2

The revised mapping is conceptually correct. Each commit gets its own order, and the page uses the hash to bind that order to its display names.

The proposed implementation conflicts with the current `readTree` interface.

`src/web/app/github/tree.ts` defines:

```ts
export type TreeEntry = {
  path: string;
  mode: string;
  type: "blob" | "commit";
  oid: string;
  size: number | null;
};
```

The walk at lines 82–94 recurses into tree nodes and returns only non-tree entries. The verified directory information is discarded.

Section 24.1 describes `readTree` as unchanged, while §24.1.2 requires the verified root's tree entries of mode `40000`.

Consider a repository with `app/` and `src/`. Applying the specified folder-entry filter to `readTree()`'s result yields no folders. The page's picker has both. The hash differs and folder progress falls back to totals on an ordinary scan.

Deriving folders from file prefixes would cover many repositories, but does not implement the stated definition for a verified empty tree.

**Fix:** Preserve the verified root folder names alongside the existing flattened entries, or explicitly change the canonical definition to a projection that both sides can derive.

Keep the existing flattened result for inventory purposes. Specify the shared hash serialization as well, so the order has an unambiguous byte representation.

Add a test through the actual `readTree()` path, including an empty tree and a truncated recursive listing. A unit test using hand-constructed directory entries would miss this integration problem.

## 2. New findings

### SR-19 — A conditional upsert returning no row does not roll back a D1 batch

**Severity:** Medium  
**Section:** §24.1 step 2, §24.4 “The caps”, §24.10, §24.11 S5

The admission design repeatedly relies on the statement that a refused conditional upsert leaves nothing else in the batch written.

A SQL statement that successfully affects zero rows is not a SQL error. A transactional batch can therefore commit the other successful statements.

Consider a batch that performs, in order:

1. Acquire the person's lock.
2. Increment their daily counter.
3. Increment the site's daily counter.
4. Attempt the period CPU reservation.

The period is exhausted. The fourth statement returns no row.

The application can inspect the results and refuse the request, but the first three statements may already have committed.

The visitor receives `server_budget` despite consuming daily allowances and possibly retaining a lock. Reordering the batch merely changes which resources can be consumed by a refused admission.

An even more damaging ordering would allow repeated requests against an already-held lock to consume the site's remaining daily or CPU allowance.

**Fix:** Specify an actual all-or-nothing admission mechanism.

One feasible design is a single conditional admission decision that checks every prerequisite, followed by writes individually conditional on that successful acquisition's fresh identifier, within the same transactional batch. Another is a transaction that deliberately raises a database error on a failed prerequisite and reliably distinguishes that error from infrastructure failure.

Test each refusal independently, inspecting all four persisted resources before and after the request. Include simultaneous attempts for the last available place and repeated requests against a held lock.

The fake D1 must reproduce successful zero-row statements faithfully. A fake that automatically rolls back on an empty `RETURNING` result would conceal this defect.

### SR-20 — Early scanner failures cannot satisfy the required stream grammar

**Severity:** Medium  
**Section:** §24.1 step 3, §24.1.1, §24.8, §24.10

The stream schema requires one `folders` line after the verified tree is available.

The scanner can fail before that point:

- An isolate is already busy.
- GitHub rejects the token.
- The repository is inaccessible.
- The identity walk fails.
- The tree fails name or integrity verification.

For example, a busy isolate is required to return `failed` / `server-busy` immediately, before any fetch. It cannot produce a count and hash derived from a verified tree that it has never read.

If the page enforces the stated grammar, it rejects the legitimate early failure as `server-unavailable`. This loses the intended error classification and can select the wrong fallback. A fabricated empty folder order would also be misleading.

There is an additional closed-list issue. The existing `ERROR_KINDS` in `src/web/app/github/errors.ts` contains neither `server-busy` nor `server-unavailable`, although the proposed usage schema refers to that list.

**Fix:**

- Specify that `folders` occurs exactly once on success, at most once on failure, and before any folder-indexed progress.
- Permit an early `usage` followed by `failed` without a `folders` line.
- Define the server-specific error kinds and their validation explicitly. Preserve the intended browser usage endpoint's accepted vocabulary.
- Test actual busy, permission, history and tree-verification failures through the scanner, middleware and page reader.
- Retain rejection of a successful answer without the required folder mapping.

### SR-21 — The snapshot limit and the terminal-line limit disagree

**Severity:** Medium  
**Section:** §24.1.1, §24.4, §24.8, §24.10, §24.11 S5b

The resource table caps the snapshot at 32 MiB of JSON. The stream schema separately caps the entire `done` line at 32 MiB.

The line contains additional data:

```json
{"kind":"done","snapshot":{},"meta":{}}
```

Even with minimal metadata, a snapshot just below the snapshot limit can exceed the line limit once wrapped.

For example, a snapshot of 32 MiB minus 20 bytes passes the snapshot check. Its envelope alone can take it over the terminal-line bound.

The scanner can therefore produce an apparently successful answer that the page must discard. Depending on where enforcement occurs, the visitor receives `server-unavailable` instead of the promised `snapshot-size` failure. The middleware might also record a successfully delivered answer.

**Fix:** Give the limits one shared definition.

Either bound the complete serialized terminal record and classify excess as `snapshot-size` before emitting successful usage, or reserve separately bounded space for the envelope and metadata above the snapshot allowance.

Use UTF-8 byte lengths throughout. Test just below, exactly at and just above the effective limit, including multi-byte repository names and maximum-size metadata. Include those cases in S5b's memory measurements.

### SR-22 — S4 and S8 still have smaller build-order inconsistencies

**Severity:** Low  
**Section:** §24.10 suite B, §24.11 S4, S5 and S8

The major S0 dependency problem has been resolved by S5b. Two smaller sequencing issues remain.

**S4** requires suite B to invoke the production scanner's `default.fetch` with the request the middleware builds. **S5** is described as building the scanner Worker and its lease handling.

If the production entry point is first implemented in S5, S4 cannot pass its stated acceptance suite.

**S8** requires a live server scan of UnderGit's own repository before setting `SERVER_SCAN` to `owner`. With the currently stated production gate, that request is refused while the setting remains `off`.

**Fix:** Assign the production scanner entry point and its wire contract explicitly to S4, leaving binding and middleware integration in S5, or move suite B's completion criterion to S5.

For S8, verify the deployed artifact, settings and privacy prerequisites while off, enable `owner`, run the live parity and owner checks, and only then enable `approved`. State the return-to-off condition for a failed check.

## 3. What I checked and found sound

- **Architecture separation.** Keeping the scanner in a separate Worker preserves the offline CLI and avoids loading the parser for ordinary site requests.
- **Gate and rollout.** The existing host, path, Access JWT and current-grant checks remain the right foundation. The default-off middleware setting provides an enforceable rollout control.
- **Token and redirect handling.** The fixed POST destination, redirect rejection on both internal calls, manual archive redirect validation and credential-free codeload request form an appropriate design boundary.
- **Archive integrity.** The verified Git tree remains authoritative. Exact matching, size checks before allocation, blob verification and fallback preserve Git contents despite archive transformations.
- **Archive resource handling.** The bounded metadata, duplicate handling, streamed discard, end-of-archive drain and gzip completion requirements remain sound design choices.
- **Folder exclusions.** Keeping existence information separate from readable contents is the correct approach for imports, Supabase functions and migration completeness.
- **Comparison correctness.** The generic reason for differing configuration hashes avoids claiming knowledge a saved snapshot does not contain.
- **Equivalence testing.** The split between configurable transport replays and production-entry-point replays addresses the previous testability problem.
- **Usage accounting.** Clean stream completion, best-effort writes, separate comparison-side counts and independent admission counters give the portal a coherent accounting model.
- **Resource acceptance.** S5b is the appropriate place to establish final scanner limits, with S8 checking that the measured artifact is deployed.
- **Privacy and activation.** The inventory of public claims, disposable private-repository checks and explicit conditions for enabling server mode remain appropriate.
- **Network rules.** S0 correctly places the repository network-rule amendment before the new live checks. Ordinary tests remain offline.

## 4. Recommendation

Retain the reservation-only budget, the two equivalence suites, the revised exclusion model and the S5b production acceptance step.

Before implementation, correct the admission transaction and CPU-bound claims, revise the concurrency guarantee presented to the owner, and close the remaining folder and stream contract gaps.

The proposed relaxation of strict analysis exclusion is a reasonable engineering trade-off. I would recommend it to the owner once ambiguous cancellation and outstanding work are included in the explanation.

This was a read-only design review of commit `230ae648fe662337a70f5e909a280f021c8930f3`. I made no edits or commits, ran no tests and made no network calls. Cloudflare runtime behaviour, pricing, billing attribution, logging and private GitHub archive behaviour remain subject to the specified live checks.

verdict=CHANGES