# Codex review 3, round 8 (verbatim)

Run with the Codex CLI on 2026-12-16. The answers are in `docs/architecture.md` §22.

---

# Codex review 3 — Phase 6 architecture, round 8

**Commit reviewed** `9b74ae932bfdb2b32bda0a011fd9150527366054`  
**Branch** `claude/brave-heisenberg-dyhhjm`  
**Document** `docs/architecture.md`

AR-26 is resolved. AR-23 is substantially improved, but the revised capacity calculation still has two concrete gaps. I also found one new inconsistency in the proposed serialization mechanism.

The application authorization design remains sound. The outstanding issues concern seat accounting and its implementation.

## 1. Findings from round 7

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-23 | High | partly | The revision addresses retained seats, outstanding approvals, competing approvals, unavailable seat data and external consumption. The owner and identities admitted through stale policies remain incompletely accounted for. |
| AR-26 | Medium | resolved | The portal observes the external policy directly, timestamps its observation and reports disagreement or uncertainty. Reconciliation remains independent of recorded success. |

## 2. Remaining and new findings

### AR-23 — high — §§9, 10, 12 — The capacity calculation still omits identities that can consume seats

The revised architecture answers most of the previous finding.

In particular, I agree with:

- distinguishing occupied account seats from active application grants;
- retaining seats after application removal in the accounting;
- counting approved people who have yet to authenticate;
- establishing an explicit UnderGit allocation;
- refusing approvals when seat information is unavailable;
- acknowledging that other applications can exhaust shared capacity;
- prohibiting automatic account-wide user removal;
- establishing the actual Cloudflare capabilities before implementing approvals.

Two gaps remain.

#### The owner is included in the allocation but omitted from the stated calculation

Section 9, lines 592–596, defines `UNDERGIT_SEATS` as the maximum number of approved people, including the owner.

The actual check is:

> active grants plus this one stays within `UNDERGIT_SEATS`.

However, the owner is independently authorized without a grant. The same section explicitly protects that arrangement.

With an allocation of ten:

1. The owner has no grant row.
2. Nine other people have active grants.
3. The owner approves a tenth person.
4. The proposed count reaches ten and permits the approval.
5. Eleven people are now eligible to use UnderGit.

This violates the allocation even when the Cloudflare account has ample available capacity.

The calculation should use the same canonical membership definition as the admission policy:

```text
desiredMembers = unique({ OWNER_EMAIL } ∪ activeGrantEmails)
proposedMembers = desiredMembers ∪ { candidateEmail }

allow only when size(proposedMembers) <= UNDERGIT_SEATS
```

The account-level calculation should likewise include the owner when determining which approved identities have yet to consume a seat.

Using the same membership definition also avoids double-counting a historical grant for the owner.

#### A removed person can still consume an unoccupied seat through a stale policy

The revision now accounts correctly for a removed person who **already occupies** an account seat.

It does not account for a removed person who **has yet to authenticate** but remains on the external admission list.

Consider an account with one remaining seat and sufficient UnderGit allocation.

1. Alice is approved and added to the admission policy.
2. Alice has yet to sign in.
3. The owner removes Alice. D1 commits the removal.
4. The external rewrite fails. Alice remains on the admission list.
5. The owner approves Bob.
6. The account reports one free seat. Alice has no active grant and occupies no seat, so the proposed calculation permits Bob's approval.
7. Alice authenticates through the stale admission policy and consumes the remaining seat.
8. D1 correctly refuses Alice application access.
9. Bob encounters the account limit.

No other application is involved. No inaccurate Cloudflare response is required.

The same outcome is possible when an older outstanding policy write restores Alice after a newer removal rewrite succeeds. Section 9 correctly acknowledges that such writes can occur.

This matters because the revised section describes capacity lost to other applications as the remaining limitation. UnderGit's own admission reconciliation can also consume capacity outside the active-grant calculation.

**Change the architecture to require:**

- Count the canonical union of the owner and active grants when enforcing the UnderGit allocation.
- Distinguish the allocation of approved members from potential consumption of account seats by obsolete admission entries.
- When evaluating account capacity, account conservatively for observed admission-list identities that remain able to authenticate without holding a seat, including removed identities.
- Define what happens when the external admission list cannot be observed reliably during an approval. A conservative refusal until reconciliation is reasonable.
- Explicitly acknowledge that an outstanding older policy write can subsequently restore admission and consume capacity. The architecture cannot guarantee a reservation against that race.
- Warn the owner when obsolete admission entries create additional exposure, and retain the independent hourly reconciliation.

The admission list need not become an application authorization authority. Its relevance here is limited to predicting consumption of shared seats.

Add tests for:

- an allocation of ten, an owner without a grant and nine active non-owner grants, followed by a refused tenth non-owner approval;
- an existing owner grant, ensuring the owner is counted exactly once;
- a removed person who has never signed in and remains admitted after a failed rewrite;
- an older policy write restoring a removed person's admission after a capacity decision;
- an inability to establish admission-list membership while evaluating capacity.

The principal security concern from the original AR-23 remains addressed. Arbitrary strangers cannot consume seats through unrestricted UnderGit authentication. The remaining issue is the completeness of the revised capacity model.

### AR-27 — medium — §§9, 10 — The approval serialization row conflicts with the defined counter lifecycle

Section 9, lines 599–600, says:

> Every approval updates one `counters` row (`approvals`) with a version check.

The D1 schema at line 656 defines `counters` as:

| Columns | Update mechanism | Retention |
|---|---|---|
| `day`, `key`, `n` | Atomic upsert | 2 days |

That schema describes daily usage and request counters. The proposed approval serialization mechanism requires a shared coordination row with a defined version and lifecycle.

The architecture currently leaves several questions unanswered:

- Which `day` identifies the shared approval row?
- Is `n` the version, or is a separate version column required?
- Do approvals spanning a UTC day boundary operate on the same row?
- Can scheduled retention delete or recreate the coordination row?
- Which membership observation is protected by the version check?
- What happens to a competing approval when the version check fails?

A daily counter cannot establish a single serialization point across a date boundary if competing operations select different daily rows.

There is an additional distinction between the external seat observation and the local transaction. The Cloudflare seat information is obtained through an external API. A D1 transaction cannot make that external observation atomic with the membership change.

The intended design can remain simple.

**Change the architecture to require:**

- A permanent singleton membership revision, or an equivalent explicitly defined transactional serialization mechanism.
- Exemption of that coordination state from daily counter retention.
- A membership revision associated with the membership state used to calculate capacity.
- A conditional transaction that verifies the expected revision, enforces the local allocation, commits the grant and advances the revision together.
- On a competing change, repeat the capacity evaluation with current membership and sufficiently fresh external information, or refuse the operation with a retryable message.
- An explicit distinction between the atomic local membership decision and the external seat observation.

For example, a separate permanent row would make the ownership and retention requirements clear:

```text
membership_state
  id        singleton primary key
  revision  monotonically increasing integer
```

The existing daily counters could retain their current schema and cleanup policy.

An alternative using an atomic conditional D1 operation is equally acceptable if the architecture explains how it enforces the same invariant.

Add tests for:

- two competing approvals spanning a UTC day boundary;
- scheduled retention running during an approval;
- an approval using an obsolete membership revision;
- a failed capacity check leaving both the grant and coordination state consistent.

This does not require distributed locks, authorization leases or external policy settlement.

## 3. AR-26 — resolved

The revised external-policy status model addresses the previous finding.

Section 9 now establishes that:

- the portal reads the actual external policy when it loads;
- each person's listing status is accompanied by the observation time;
- unavailable information produces an unknown status;
- disagreement with D1 is visible;
- the owner can request a rewrite;
- each rewrite performs a read-back and bounded retries;
- the hourly Worker rebuilds the complete desired policy independently of previous results;
- convergence depends on outstanding older writes finishing and a subsequent current rewrite succeeding.

Removing `listed_at` is appropriate. The architecture no longer uses the success of a previous operation as evidence of current external membership.

The new test in §10 also covers the important ordering from round 7, where an older complete write lands after the newer operation has finished.

I agree with the bounded retry limit. A successful read-back cannot prevent another outstanding write from landing later, and the independent scheduled reconciliation remains necessary.

One minor wording improvement would be to change the portal's message from “the next rewrite repairs it” to “the next rewrite will retry.” A rewrite can fail or be overtaken again. The surrounding architecture already describes this correctly, so I do not consider it a separate blocking finding.

## 4. Previously resolved findings

I checked the revision against the twenty-four findings marked resolved entering this round.

| Finding | Status | Assessment |
|---|---|---|
| AR-1 | resolved | The viewer's first-document trust model, initialization protocol and replacement tests remain consistent. |
| AR-2 | resolved | Immutable commit selection, authoritative Git trees and archive blob verification remain intact. |
| AR-3 | resolved | Independent pre-refactor goldens, compatibility exports and browser parity requirements remain intact. |
| AR-4 | resolved | Nullable repository identity and neutral comparison wording remain specified. |
| AR-5 | resolved | Independent streaming, expansion, retention, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Host restrictions, fail-closed Functions routing, protected assets and deployed checks remain required. |
| AR-7 | resolved | An external policy write cannot restore application authorization after D1 removal. |
| AR-8 | resolved | GitHub failure classification, bounded inspection, retries and anonymous request planning remain intact. |
| AR-9 | resolved | Closed usage values, streamed body limits, server-derived identity and atomic usage counters remain specified. |
| AR-10 | resolved | Scheduled retention and analytics capability checks remain present. AR-27 concerns the newly introduced use of retained daily counters for membership coordination. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and opening to other people remains gated on step G. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The logical identity traversal budget remains independent of earlier scans. |
| AR-15 | resolved | The self-contained viewer, final-content CSP hashes, inline assets, data fonts and loading checks remain intact. |
| AR-16 | resolved | Git tree reconstruction and filename identity verification remain required. |
| AR-17 | resolved | Repository history remains transient, without a persistent private metadata cache. |
| AR-18 | resolved | Anonymous A0 checks and authenticated B checks remain correctly sequenced. |
| AR-19 | resolved | Committed goldens remain restricted to public fixtures and synthetic regression cases. |
| AR-20 | resolved | The canonical owner remains independently authorized and protected against membership mutations. Counting that owner correctly belongs to AR-23. |
| AR-21 | resolved | Membership transactions require no later settlement invocation. The hourly Worker independently maintains the admission filter. |
| AR-22 | resolved | No authorization lease or fence has been reintroduced. |
| AR-24 | resolved | The response matrix and refusal behavior remain consistent, including the open application's response after removal. |
| AR-25 | resolved | The public-site plan now describes the UnderGit allocation and account-level free seats consistently with the revised architecture. |

I found no regression requiring an earlier resolved finding to be reopened.

## 5. What I checked and agree with

The substantive revision since `93a6230c02cdbb19e788e43672ad9027f82b5d1f` is concentrated in §§9, 10, 12 and 21, together with the corresponding owner-portal wording in the public-site plan.

### Application authorization

I continue to agree with the division of responsibility:

| Mechanism | Responsibility |
|---|---|
| Cloudflare Access | Establish verified identity and restrict admission to sign-in |
| D1 membership | Decide application eligibility on each protected request |
| Owner configuration | Establish the independently protected owner identity |
| Scheduled Worker | Repair the external admission policy and enforce retention |
| Owner portal | Present observed operational state and perform authorized membership changes |

The revised read-back mechanism does not weaken application authorization.

An older external write may restore someone's ability to authenticate. It cannot restore a removed D1 grant.

Primary-consistent membership reads, refusal on D1 failures, owner-only administration and canonical email comparisons remain appropriate.

### Account-wide seat management

I agree with keeping account-wide user removal manual.

Cloudflare's [Zero Trust documentation on active seats and removing users](https://developers.cloudflare.com/cloudflare-one/faq/getting-started-faq/) confirms that authentication consumes seats and that removing a user has consequences for active Access sessions and enrolled devices.

UnderGit should avoid automatically imposing those consequences on the owner's other applications.

I also agree with establishing the available seat information, permissions and actual account-limit behavior during step E.

**Suspected:** The account's API may not provide sufficiently current or complete per-identity seat information for every proposed calculation. I have not verified that capability against the owner's account. The step E prerequisite is the appropriate place to resolve it. Approval should remain unavailable if the required information cannot be established reliably.

### Core, acquisition and viewer

The revision leaves the earlier accepted design intact:

- a shared platform-independent analysis core;
- independent command-line parity baselines;
- browser-side GitHub acquisition and analysis;
- immutable commit selection and bounded repository processing;
- verification of Git object and filename identity;
- the opaque, self-contained viewer;
- the viewer-created messaging channel;
- production-equivalent viewer testing;
- restricted handling of imported snapshots and private repository information.

The existing implementation boundaries in `src/analyse/scan.ts`, `src/analyse/files.ts`, `src/git.ts`, `src/analyse/imports.ts` and the report renderer remain compatible with the proposed split.

### Build order

The proposed order remains appropriate.

Step E should establish the external capabilities and create the owner-only deployment. Step F should implement approval accounting, membership serialization, observed admission status and the corresponding tests.

The audit, licence and privacy requirements should continue to gate opening the application to other people.

I see no reason to change the overall architecture or reopen the earlier viewer and authorization design discussions.

## 6. Review scope

This was a read-only architecture review at commit `9b74ae932bfdb2b32bda0a011fd9150527366054`, including the round 7 answers, the previous findings, the public-site plan, relevant product decisions and existing implementation boundaries.

I consulted Cloudflare's published seat-accounting documentation. I did not independently verify the stated account occupancy, inspect the owner's Cloudflare configuration, exercise a live Access application or use private credentials.

I made no file changes, commits or deployments. I did not run the application test suite. The outstanding findings concern the written architecture and its proposed operational guarantees.

AR-26 is closed. Approval remains blocked by the incomplete capacity calculation in AR-23 and the coordination-state definition in AR-27. Both can be corrected locally in §§9 and 10 without redesigning application authorization.

verdict=CHANGES