# Codex review 3, round 9 (verbatim)

Run with the Codex CLI on 2026-12-16. `verdict=APPROVE`. AR-28 is answered in `docs/architecture.md` §23.

---

# Codex review 3 — Phase 6 architecture, round 9

**Commit reviewed** `fe593161839c27ef06181bc9ed759494c1e39b6e`  
**Branch** `claude/brave-heisenberg-dyhhjm`  
**Document** `docs/architecture.md`

AR-23 and AR-27 are resolved. I found no regression in the previously resolved findings.

One low-severity clarification remains concerning removal when the configured allocation has been reduced. It does not block architecture approval.

## 1. Findings from round 8

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-23 | High | resolved | The revised calculation includes the owner exactly once, accounts for obsolete admission entries, refuses approvals when observations are unavailable and explicitly acknowledges the remaining external races. |
| AR-27 | Medium | resolved | The permanent membership revision, conditional transaction, retention exemption and bounded retry establish a coherent local serialization mechanism. |

## 2. New findings

### AR-28 — low — §§9, 10 — Clarify that exceeding the allocation cannot prevent removal

Section 9, lines 611–617, applies the following transaction requirements to every approval and removal:

> re-check the allocation against current D1 rows

The allocation is configurable. The owner could reduce `UNDERGIT_SEATS` below the existing membership count.

For example:

1. UnderGit has ten members, including the owner.
2. The owner reduces the allocation to five.
3. The owner attempts to remove one member.
4. The resulting membership count would be nine.

If the transaction requires the resulting membership count to satisfy the allocation for every mutation, the removal fails. Further individual removals would also fail.

The surrounding architecture clearly intends capacity checks to govern approvals and preserve the ability to remove people. The shared transaction description should make that distinction explicit.

**Change the architecture to require:**

- Every membership mutation checks the expected revision and advances it on success.
- Approvals enforce the configured allocation.
- Removals can reduce membership even when the resulting count remains above the allocation.
- Removals remain independent of external seat and admission-list availability.

Add a test that lowers the allocation below current membership, successfully removes a non-owner member and continues refusing new approvals while the allocation is exceeded.

This is a clarification of the transaction requirements. It does not require another coordination mechanism.

## 3. AR-23 — resolved

The revised membership formula in §9 addresses both outstanding cases from round 8.

### Owner accounting

The architecture now defines membership as:

```text
members  = unique({OWNER_EMAIL} ∪ active grant emails)
proposed = members ∪ {candidate}
```

This is consistent with the independently authorized owner and the complete admission-policy rewrite.

The allocation check now produces the correct results.

| Scenario | Proposed membership | Allocation | Result |
|---|---:|---:|---|
| Owner without a grant, nine other members, one candidate | 11 | 10 | Refuse |
| Owner with an active grant, eight other members, one candidate | 10 | 10 | Allow if account capacity permits |
| Owner without a grant, eight other members, one candidate | 10 | 10 | Allow if account capacity permits |

Canonicalization and set membership prevent a historical owner grant from consuming a second allocation place.

### Obsolete admission entries

The account-level calculation now includes:

```text
may_take = (proposed ∪ listed) minus current account seat holders
```

This addresses the failed-removal-rewrite example from round 8.

With one free account seat, Alice removed from D1 but still admitted and without a seat, and Bob proposed for approval, `may_take` includes both Alice and Bob. The approval is refused.

The calculation also handles the converse cases correctly:

- A removed identity already occupying a seat is reflected in account occupancy.
- An approved identity that has never authenticated counts toward potential consumption.
- A candidate already occupying an account seat requires no additional seat.
- An identity appearing in both membership and the admission list is counted once.
- The owner participates in both calculations.

The distinction between UnderGit's allocation and potential account consumption is now sufficiently precise.

### External uncertainty

I agree with the revised treatment of external observations.

The architecture requires refusal when either seat data or admission-list membership cannot be established. It also acknowledges that:

- Another application can consume account capacity after approval.
- An outstanding older policy write can restore a removed identity after the capacity decision.
- External observations can change before the local transaction commits.
- A later sign-in can consequently encounter the account limit.

The portal warnings and independent hourly reconciliation are appropriate responses.

These limitations are accurately described. The architecture no longer implies that a successful approval reserves an account seat against every external change.

### Tests

Section 10 now includes all five scenarios requested in round 8:

- Owner without a grant at the allocation boundary.
- Owner with an existing grant.
- Removed, unauthenticated identity remaining on the admission list.
- Late restoration of a removed identity by an older policy write.
- Unavailable admission-list information.

**AR-23 is closed.**

## 4. AR-27 — resolved

The permanent `membership` table resolves the conflict with daily counter retention.

Section 9 now establishes a single coordination row:

```text
membership
  id        always 1
  revision  membership revision
```

The schema explicitly makes it permanent and exempts it from retention.

The transaction requirements also establish the necessary relationship between the observed membership and the eventual mutation.

| Requirement | Assessment |
|---|---|
| One serialization point across UTC dates | Covered |
| Independence from daily counters | Covered |
| Exemption from retention | Covered |
| Expected revision checked during mutation | Covered |
| Allocation checked against current membership | Covered for approvals |
| Grant mutation and revision advancement committed together | Covered |
| Competing changes cause fresh evaluation | Covered |
| Bounded retry with a clear refusal | Covered |
| Failed operations preserve grant and revision state | Covered |
| External observations distinguished from local atomicity | Covered |

Consider two competing approvals for the final available place.

Both read revision 12. The first commits its grant and advances the revision to 13. The second cannot commit against revision 12. Its fresh evaluation incorporates the first grant and refuses the approval if capacity is exhausted.

The same reasoning applies across midnight and while scheduled retention is running.

The implementation must ensure that a failed condition prevents every dependent write in the batch. The architecture already requires that observable outcome, which is sufficient at this stage.

Section 10 covers the requested concurrency, retention and stale-revision scenarios. When implementing the capacity-refusal tests, I would explicitly assert that both the grant state and membership revision remain unchanged, as required by §9.

The permanent revision introduces no authorization lease, external settlement dependency or requirement for a later invocation to complete a successful membership transaction.

**AR-27 is closed.**

## 5. Previously resolved findings

I checked the revision against the twenty-five findings marked resolved entering this round.

| Finding | Status | Assessment |
|---|---|---|
| AR-1 | resolved | The viewer initialization and first-document trust model remain intact. |
| AR-2 | resolved | Immutable commit selection, authoritative trees and archive verification remain required. |
| AR-3 | resolved | Independent pre-refactor goldens, compatibility exports and browser parity remain required. |
| AR-4 | resolved | Nullable repository identity and neutral comparison wording remain specified. |
| AR-5 | resolved | Independent acquisition, expansion, retention, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Host restrictions, protected assets, fail-closed routing and deployed checks remain intact. |
| AR-7 | resolved | External policy writes cannot restore application authorization after D1 removal. |
| AR-8 | resolved | GitHub failure classification, bounded inspection, retries and anonymous request planning remain intact. |
| AR-9 | resolved | Closed usage values, streamed limits, server-derived identity and atomic usage counters remain specified. |
| AR-10 | resolved | Scheduled retention remains intact. The new coordination row is explicitly excluded. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and opening remains gated on step G. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The logical identity traversal budget remains independent of earlier scans. |
| AR-15 | resolved | The self-contained viewer, final-content CSP hashes, inline assets, data fonts and loading checks remain intact. |
| AR-16 | resolved | Git tree reconstruction and filename identity verification remain required. |
| AR-17 | resolved | Repository history remains transient without a persistent private metadata cache. |
| AR-18 | resolved | Anonymous A0 checks and authenticated B checks remain correctly sequenced. |
| AR-19 | resolved | Committed goldens remain restricted to public fixtures and synthetic regression cases. |
| AR-20 | resolved | The owner remains independently authorized, protected against membership mutations and counted exactly once. |
| AR-21 | resolved | Membership transactions require no subsequent settlement invocation. Hourly reconciliation remains independent. |
| AR-22 | resolved | No authorization lease or fence has been introduced. |
| AR-24 | resolved | The response matrix and refusal behavior remain consistent. |
| AR-25 | resolved | The public-site plan remains consistent with application membership and account-level capacity management. |
| AR-26 | resolved | The portal continues to observe external policy membership directly, timestamp observations and report disagreement or uncertainty. |

No earlier finding needs reopening.

The wording change from “the next rewrite repairs it” to “the next rewrite will retry” also correctly reflects the eventual nature of reconciliation.

## 6. What I checked and agree with

### Scope of the revision

The substantive changes since `9b74ae932bfdb2b32bda0a011fd9150527366054` are confined to the architecture's membership accounting, serialization requirements, tests and review-response record.

The revision leaves the core split, GitHub acquisition, viewer isolation, server routing, usage collection and build sequence unchanged.

### Application authorization

I continue to agree with the separation of responsibilities.

| Mechanism | Responsibility |
|---|---|
| Cloudflare Access | Verify identity and restrict admission to sign-in |
| D1 grants | Determine application eligibility on protected requests |
| Owner configuration | Establish the independently protected owner |
| Membership revision | Serialize local membership mutations |
| Scheduled Worker | Reconcile the admission policy and enforce retention |
| Owner portal | Display observed operational state and perform authorized membership changes |

The new revision row coordinates mutations without becoming an additional authorization authority.

A removed person restored to the external admission list can still consume capacity, but the stale entry cannot restore their application access.

### Account capacity

I agree with retaining step E as the prerequisite for establishing actual account capabilities.

**Suspected:** Complete, sufficiently current per-identity seat information may depend on the owner's available Cloudflare permissions and account capabilities. I have not verified those against the live account.

The architecture handles that uncertainty appropriately by requiring capability verification before approvals are built and refusing approvals when the necessary information is unavailable.

Account-wide user removal should remain manual because its consequences extend beyond UnderGit.

### Core, acquisition and viewer

The earlier accepted design remains appropriate:

- A shared platform-independent analysis core.
- Independent command-line parity baselines recorded before refactoring.
- Browser-side GitHub acquisition and analysis.
- Immutable commit selection and bounded processing.
- Git object and filename identity verification.
- An opaque, self-contained viewer.
- A viewer-created messaging channel.
- Production-equivalent isolation testing.
- Restricted handling of imported snapshots and private repository information.

The current boundaries in `src/analyse/scan.ts`, `src/analyse/files.ts`, `src/git.ts`, `src/analyse/imports.ts` and `src/report/` remain compatible with the proposed split.

### Build order

The proposed order remains appropriate.

The implementation should proceed through the existing gates:

1. Amend the repository rules before live feasibility checks.
2. Establish independent parity baselines before extracting the core.
3. Verify GitHub acquisition and browser compatibility.
4. Establish viewer isolation under production-equivalent constraints.
5. Build the application.
6. Verify Cloudflare capabilities and deploy owner-only.
7. Implement the owner portal and membership controls.
8. Complete the audit, licensing and privacy requirements before opening access.

The remaining low-severity clarification can be incorporated when implementing membership transactions in step F.

## 7. Review scope and conclusion

This was a read-only architecture review at commit `fe593161839c27ef06181bc9ed759494c1e39b6e`, including the round 8 answers, the preceding review, the architecture changes, the relevant product decisions and existing implementation boundaries.

I did not inspect the owner's live Cloudflare configuration, exercise a deployed Access application or use private credentials. I made no network requests, file changes, commits or deployments. I did not run the application test suite.

Both previously outstanding findings are closed. The architecture now adequately distinguishes local membership authorization, serialized approval decisions, external admission state and account-level capacity uncertainty.

AR-28 is low severity and does not require another architecture review before implementation.

**I approve the phase 6 architecture under D-18.**

verdict=APPROVE