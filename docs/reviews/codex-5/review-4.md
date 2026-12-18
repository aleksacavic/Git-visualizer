# Codex review 5 — round 4

**Commit reviewed:** `b6ba7cb46299f301dbcd8dc6b8e94fe855647ede`

**Scope:** Revised `docs/architecture.md` §24, the round-3 answers, D-25 and the existing implementation on which the design depends.

**Result:** All seven outstanding round-3 findings are resolved at the design level. Three new findings remain, including one concerning enforcement of the CPU budget.

| Open findings | High | Medium | Low |
|---|---:|---:|---:|
| From round 3 | 0 | 0 | 0 |
| New in round 4 | 1 | 1 | 1 |
| **Total** | **1** | **1** | **1** |

## 1. Round-3 findings

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| SR-1 | High | **Resolved** | The admission decision checks the first reservation, the middleware allowance is explicitly estimated, and the provisional two-period reservation addresses billing attribution pending S0. A separate retention problem is reported as SR-23. |
| SR-4 | High | **Resolved** | The guarantee is now one live admission per person. Ambiguous termination retains the lock, outstanding operations have a lease timer, and possible residual overlap is disclosed. Owner confirmation remains pending as intended. |
| SR-16 | Medium | **Resolved** | `readTree` preserves verified `rootFolders`, the serialization is unambiguous, and the tests exercise the real tree reader, including truncated listings and empty orders. |
| SR-19 | Medium | **Resolved** | The conditional lock acquisition decides admission. Subsequent writes depend on the fresh acquisition identifier and preceding statement's change count. The fake D1 and refusal tests address the original transactional defect. |
| SR-20 | Medium | **Resolved** | Early failures can produce `usage` and `failed` without `folders`. The separate server error vocabulary preserves the browser endpoint's existing contract. |
| SR-21 | Medium | **Resolved** | The complete UTF-8 terminal record, including its newline, has one shared limit. Measuring it before emitting successful usage prevents contradictory outcomes. |
| SR-22 | Low | **Resolved** | S4 now owns the production scanner entry point. S8 explicitly progresses through `off`, `owner` and `approved`, with rollback on failure. A separate S2 dependency is reported as SR-25. |

### SR-1 — CPU reservations

The revised admission decision correctly treats an absent counter as zero and checks the proposed reservation before writing the lock. The zero-budget and first-request cases now have the intended behaviour.

Separating enforced scanner CPU from estimated middleware CPU is also appropriate. The heavily fragmented response and cancellation measurements are useful additions to S5b.

I would retain the two-period reservation until S0 establishes billing attribution. The numerical example of 245 admissions at 61,000 CPU-ms against a 15-million CPU-ms budget is correct.

The remaining problem is preserving those reservations when the existing scheduled cleanup runs. That is a separate integration finding below.

### SR-4 — Concurrency guarantee

I recommend that the owner **accept the revised guarantee**.

The design now distinguishes admission, execution and delivery of previously buffered bytes. It acknowledges the limits of cancellation propagation and synchronous analysis, and describes the waiting period after an ambiguous termination.

The ownership-specific deletion, retained lock after cancellation, lease timer and independent reservations give a reasonable combination of safety and operational simplicity.

The owner should still confirm the revised wording in §14 and §24.12. I do not consider that pending product decision an unresolved technical finding.

## 2. New findings

### SR-23 — The existing retention Worker can erase the active CPU budget

**Severity:** High  
**Section:** §24.4, §24.9, §24.10, §24.11 S5 and S8  
**Code:** `src/server/store.ts:47–56`, `src/server/hourly.ts:33`

The design assigns the CPU reservation counter a `day` equal to the billing period's first date, and promises to retain it until 40 days after the period ends.

The existing retention function applies a different rule to every row in `counters`.

```ts
db.prepare("DELETE FROM counters WHERE day < ?")
  .bind(dayOf(new Date(
    now.getTime() - (RETENTION.counters - 1) * DAY_MS
  )))
```

`RETENTION.counters` is currently `2`. The hourly Worker calls this function independently of the scanner and Pages middleware.

The revised architecture specifies the desired retention period, but the build and deployment sequence does not explicitly assign the change to the existing cleanup Worker or require verification that the updated Worker is deployed before admission is enabled.

**Failing scenario**

1. The billing period starts on December 1.
2. Server scans reserve CPU in the row `('2026-12-01', 'server-cpu')`.
3. On December 3, the existing retention function deletes counters older than December 2.
4. The active CPU reservation row disappears.
5. The following admission reads an absent row as zero and starts the budget again.

Subsequent cleanup runs can repeatedly delete the recreated row throughout the period.

The admission transaction can be perfectly correct and the period budget can still be exceeded many times over. Updating the middleware and scanner alone would leave the independently deployed cleanup Worker capable of causing this failure.

**Fix**

- Explicitly exclude `server-cpu` from the existing daily-counter deletion.
- Give period counters their own cleanup condition based on the period's end and the stated 40-day retention.
- Include the existing hourly Worker's retention implementation and expired-lock cleanup in S5.
- Require S8 to verify deployment of the revised cleanup Worker before enabling server scans.
- Add integration tests using the actual `retention()` function and admission implementation, covering:
  - an active period more than two days old;
  - a fully reserved period surviving repeated cleanup;
  - advance reservations for the next period;
  - ordinary daily counters still expiring normally;
  - period counters expiring only after their specified retention;
  - an unexpired lock surviving cleanup.

The critical deployment invariant is that no active cleanup process may apply the old daily-counter rule to CPU reservations.

### SR-24 — The 4 KB request limit can reject a valid folder selection

**Severity:** Medium  
**Section:** §24.1 steps 1–2, §24.6, §24.8, §24.10  
**Code:** `src/server/body.ts`, `src/core/analyse/gather.ts`, `src/web/app/github/tree.ts`

The folder picker permits up to ten excluded folder paths. The server accepts a maximum request body of 4 KB.

There is no corresponding serialized-byte limit on the selection offered by the page, or a specified response when a legitimate selection exceeds that request limit.

Git folder paths can be substantially longer than a single filename. The picker explicitly permits selecting nested folders, and the existing scope normalization does not impose a size limit that would establish this request bound.

**Failing scenario**

A repository contains ten independently selectable nested folders, each with a repository-relative path of approximately 450 ASCII bytes. Each path can be formed from several ordinary directory names.

The visitor unticks those ten folders.

The `leftOut` values alone occupy approximately 4,500 bytes, before JSON punctuation, repository information, scope, commit and token.

The selection satisfies the picker's ten-folder rule. The server rejects it before admission. Browser mode can represent the same selection.

Multi-byte names and JSON escaping can produce the same failure with fewer visible characters.

The fallback table also has no specific outcome for this locally predictable request-size failure.

**Fix**

- Define a shared maximum serialized request size in UTF-8 bytes.
- Have the page construct and measure the actual request before submission, including the token and JSON escaping.
- If it exceeds the limit, explain the restriction and offer a smaller selection or browser mode. Never silently remove exclusions or broaden the scan.
- Alternatively, increase the request cap to accommodate an explicitly bounded scope and exclusion representation.
- Test just below, exactly at and just above the limit, including nested folders, multi-byte names and escaped characters.
- Preserve the independent server-side cap regardless of page validation.

The existing `readCapped` implementation is a suitable enforcement mechanism. The missing part is agreement between what the picker permits and what the endpoint accepts.

### SR-25 — S2 needs `rootFolders` before S4 introduces it

**Severity:** Low  
**Section:** §24.1.2, §24.10, §24.11 S2 and S4

The revised `readTree` interface resolves SR-16, but the build sequence assigns its implementation too late.

S2 includes `folderOrder` and the browser's live feed. Its acceptance condition includes the browser-mode tests.

S4 separately introduces `readTree`'s `rootFolders` and `folderOrder`.

**Failing scenario**

At the end of S2, the browser worker needs to produce the canonical folder order from its verified tree. The current `readTree()` still returns only flattened non-tree entries.

The implementer must either bring the S4 change forward, leave the feed incomplete, or introduce a temporary derivation from flattened paths that cannot represent an empty directory entry.

The latter also risks creating a second owner of the folder-order definition.

**Fix**

Move the following into S2:

- `readTree`'s verified `rootFolders` result;
- the shared `folderOrder` function and hash serialization;
- the real-tree folder-order tests, including empty and truncated trees.

S4 should reuse those facilities when adding the archive transport and scanner entry point.

## 3. What I checked and found sound

- **Admission transaction.** The revised conditional acquisition and dependent writes follow the existing membership-batch pattern. Refusals no longer rely on zero affected rows causing rollback.
- **Concurrency.** The corrected guarantee, expiration policy, ownership-specific release and cancellation tests address the previous overstatement.
- **Token handling.** Fixed POST destinations, redirect rejection on the internal calls, manual archive redirect validation and a credential-free codeload request preserve the intended credential boundary.
- **Archive integrity.** The verified Git tree remains authoritative. Exact path matching, size checks, blob verification and fallback preserve Git contents despite archive transformations.
- **Archive resource handling.** Bounded metadata, streamed discard, duplicate handling, expanded-byte accounting and draining through gzip completion remain appropriate.
- **Folder exclusions.** Preserving existence information while withholding contents remains the correct approach for imports, Supabase functions and migration completeness.
- **Comparison semantics.** The generic configuration-difference reason and explicit app metadata avoid inferring exclusion details from hashes. The existing comparison implementation's distinction between resolved and no longer detected remains important.
- **Equivalence testing.** The configurable transport suite and production-bundle suite have distinct, achievable purposes. Retaining the non-default configuration replay in suite A is appropriate.
- **Stream framing.** The early-failure grammar, separate server error vocabulary, complete-record size bound and clean-end usage accounting address the round-3 defects.
- **Resource acceptance.** S0 establishes feasibility, S5b measures the actual implementation, and S8 verifies the measured deployment. This remains the right division of responsibilities.
- **Privacy and rollout.** The default-off gate, disposable private-repository checks, inventory of public claims and owner-first activation remain appropriate.
- **Repository network rules.** S0 correctly places the required `AGENTS.md` amendment before new live checks. The ordinary test suite remains offline.

## 4. Recommendation

Retain the revised design and the corrected concurrency guarantee.

Before implementation, explicitly integrate the billing-period counter with the existing retention Worker and its deployment, reconcile the request-size limit with valid folder selections, and move the verified folder-order foundation into S2.

No further architectural redesign is necessary to address these findings.

This was a read-only design review of commit `b6ba7cb46299f301dbcd8dc6b8e94fe855647ede`. I made no edits or commits, ran no tests and made no network calls. Cloudflare runtime behaviour, pricing, billing attribution, logging and private GitHub archive behaviour remain subject to the specified live checks.

verdict=CHANGES