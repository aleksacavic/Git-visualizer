# Codex review 3, round 7 (verbatim)

Run with the Codex CLI on 2026-12-16. The answers are in `docs/architecture.md` §21.

---

# Codex review 3 — Phase 6 architecture, round 7

**Commit reviewed** `93a6230c02cdbb19e788e43672ad9027f82b5d1f`  
**Branch** `claude/brave-heisenberg-dyhhjm`  
**Document** `docs/architecture.md`

Three of the four outstanding findings are resolved. The revised membership design preserves D1 as the sole application authorization authority, which I agree with. The remaining issues concern seat accounting and the accuracy of the portal's sign-in status.

## 1. Findings from round 6

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | resolved | The contradictory replacement test has been deleted. The revised acceptance tests agree with the trust model in §7. |
| AR-23 | High | partly | The admission filter addresses unrestricted authentication by strangers. The seat-capacity guarantee remains incomplete, particularly for approved people who have yet to sign in and removed people who retain seats. |
| AR-24 | Medium | resolved | The response matrix establishes precedence, distinguishes protected assets from documents and APIs, and specifies the behavior of an open application after removal. |
| AR-25 | Low | resolved | The public-site plan now describes D1 authorization, the external admission filter, individual email addresses and the revised permission requirements. |

## 2. Remaining and new findings

### AR-23 — high — §§9, 10, 12 — The admission filter addresses unrestricted authentication, but the seat-capacity guarantee is incomplete

The new admission filter is a substantial improvement.

An arbitrary visitor cannot consume a Zero Trust seat merely by following UnderGit's sign-in link and verifying an email address. The revised design also specifies an appropriate deployed test for that case.

However, §9 makes two claims that the proposed accounting does not establish.

#### A successful policy rewrite does not release a consumed seat

Section 9 says of a removed person who remains on an outdated admission list:

> At worst they hold a seat until the next rewrite.

Cloudflare's [Zero Trust FAQ on active seats and removing users](https://developers.cloudflare.com/cloudflare-one/faq/getting-started-faq/) distinguishes authenticating to an application, removing an account user and preventing future logins through a policy.

Removing an email from an application's admission policy does not establish that its existing account seat has been released.

Indeed, §9 itself correctly says that freeing a seat is a manual operation in the Cloudflare dashboard.

Consider this sequence:

1. A person is approved.
2. They authenticate and consume a seat.
3. The owner removes them.
4. D1 immediately refuses subsequent application requests.
5. The admission policy is successfully rewritten without their email.

The application authorization and admission mechanisms have worked. The account can nevertheless continue to count that person against its seat allowance.

This also applies when someone authenticates through a stale policy after their D1 removal.

The architecture should distinguish the duration of an incorrect admission policy from the lifetime of a consumed seat.

#### A count of occupied seats does not account for outstanding approvals

Section 9 also says:

> An approval that would exceed the limit is refused, with a message. It is never let through to fail at sign-in.

The architecture specifies a seat count, a limit and version-checked membership transactions. It does not specify how an approval reserves capacity for someone who has yet to authenticate.

Consider a 50-seat account with 49 occupied seats.

1. The owner approves Alice.
2. Alice has not signed in. The account still reports 49 occupied seats.
3. The owner approves Bob.
4. Bob has not signed in. The account still reports 49 occupied seats.
5. Both are now on the admission list.

Two people have been promised the remaining seat.

This requires neither a concurrency bug nor an outdated Cloudflare response. Sequential approvals are enough.

Concurrent approvals for different email addresses create an additional problem. A version check on Alice's grant does not serialize a competing capacity decision concerning Bob's grant.

The account is also shared with other applications. Another application can consume available capacity between an UnderGit approval and the person's first sign-in.

**Suspected:** I have not verified the precise enforcement behavior when this particular account reaches its seat limit, or the freshness and completeness of the seat information available through its API. The accounting problem exists independently of which over-limit behavior applies.

**Change the architecture to require:**

- Treat consumed seats as account-level state that can survive removal from UnderGit and successful admission-list reconciliation.
- Establish the available seat information, its permissions and the account's actual limit behavior in step E.
- Define a conservative capacity calculation that accounts for occupied seats and outstanding approvals that might consume additional seats.
- Serialize competing approval decisions against the same UnderGit capacity allocation.
- Define what happens when capacity information is unavailable or too old to support the decision.
- Account for the owner's other applications, for example through an explicit UnderGit allocation with headroom and a documented response to external consumption.
- Avoid promising that an approved person can never encounter a capacity failure at sign-in unless the architecture establishes an enforceable reservation mechanism.
- Continue to prohibit automatic account-wide user removal.

The tests should include:

- one remaining seat and two sequential approvals before either person signs in;
- concurrent approvals for different people competing for the last available allocation;
- a removed person whose account seat remains occupied after a successful rewrite;
- a person already consuming an account seat through another application;
- capacity information becoming unavailable;
- another application consuming shared capacity.

The original risk of **arbitrary strangers** exhausting the account through unrestricted UnderGit authentication is addressed. The remaining problem is the stronger capacity guarantee the revised architecture makes for approved and formerly approved identities.

I would retain the admission filter and correct its accounting.

### AR-26 — medium — §§9, 10 — A successful whole-policy rewrite cannot establish the portal's current sign-in status

The new architecture correctly makes membership independent of successful admission-policy synchronization.

However, §9 promises that the portal shows an approved person as having a pending sign-in entry until a rewrite succeeds. The `grants` table now contains `listed_at`, described as the last rewrite that included or dropped the person.

The architecture does not establish how that timestamp remains a reliable indication of the current external policy when rewrites race.

Consider the following sequence:

1. Rewrite A reads D1 while Alice is absent.
2. The owner approves Alice.
3. Rewrite B reads D1, including Alice.
4. Rewrite B successfully writes the policy and records Alice as listed.
5. Rewrite A finishes later and replaces the policy with its older complete list.

Alice now has an active grant and a successful listing timestamp. She cannot complete a fresh sign-in.

The reverse sequence can leave someone admitted to authentication after the portal has recorded their removal from the sign-in list.

Writing the policy whole prevents mistakes associated with incremental list edits. It does not establish that the last external write contains the newest D1 state.

The hourly Worker repairs this discrepancy after a successful rewrite based on current state, provided an older outstanding write does not subsequently overwrite it. It does not make a previous success record a current observation.

This is particularly relevant to the statement:

> Two writes racing don't matter: the last one is a full copy of D1, and the hourly one repairs any loss.

The last write can be a full copy of an **earlier** D1 state.

D1 still refuses removed members. I have not identified an application authorization bypass here.

The issue is the accuracy of an owner-facing operational status, including the owner's ability to distinguish an approved person waiting for admission from someone who should already be able to sign in.

**Change the architecture to require:**

- Give `listed_at` a precise historical meaning. A successful write is evidence of that operation's success, with its associated grant version or desired membership revision.
- Do not present a successful write as proof that the current external policy contains the desired membership.
- If the portal reports actual admission-list membership, obtain it from an observation of the external policy and label its observation time.
- Show an unknown, pending or out-of-sync status when the current membership cannot be established.
- Keep the hourly full reconciliation independent of recorded success timestamps.
- Describe convergence as eventual after outstanding older writes finish and a current rewrite succeeds.

Add a mocked test in which an older full-policy write completes after a newer successful write, including after the newer operation has recorded its success in D1. Check both the portal's representation and eventual repair.

This does not require bringing back the previous authorization leases, fences or settlement protocol. A truthful historical status and periodic reconciliation are sufficient for this design.

## 3. Assessment of the revised membership design

**The admission filter is safe as an application authorization design, provided the middleware continues to enforce the D1 requirements in §9.**

The important distinction is what the external policy is permitted to decide.

### Authentication and admission

Cloudflare Access establishes the person's verified identity and restricts who may complete authentication through the UnderGit application.

The dedicated policy, individual email addresses and full replacement from the desired membership are appropriate choices.

Keeping that policy separate from the owner's other applications is important.

### Application authorization

The middleware independently verifies the Access assertion and checks current D1 membership on every protected request.

The resulting behavior is coherent:

| D1 membership | Access admission list | Result |
|---|---|---|
| Active | Included | The person can authenticate and use UnderGit. |
| Active | Missing | Fresh authentication may fail. Existing valid sessions can still use UnderGit. |
| Removed or absent | Included | Authentication may succeed, but UnderGit refuses application access. |
| Removed or absent | Missing | Fresh authentication is blocked and existing sessions cannot override D1. |

The verified owner remains the explicit infrastructure-controlled exception.

A stale policy in either direction cannot independently grant UnderGit access to a removed or unapproved person.

That resolves the principal security concern behind the synchronization objections in earlier rounds.

### Approval and removal

I agree with retaining the following order:

1. Commit the version-checked D1 membership change.
2. Attempt to rewrite the admission policy.
3. Retry through the scheduled Worker independently of portal activity.

Approval establishes application eligibility when the transaction commits. It may take longer before the person can authenticate.

Removal denies subsequent application authorization checks when the transaction commits. It does not depend on the external policy update succeeding.

The architecture correctly preserves primary-consistent D1 reads and refusal on database failures.

### External write races

An older external write can restore a removed email to the sign-in list. It cannot restore the corresponding D1 grant.

That is an acceptable application authorization property.

The remaining consequences are:

- temporary inability of an approved person to sign in;
- authentication by a formerly approved person;
- possible consumption of a shared account seat;
- misleading synchronization status if the implementation treats a successful write as current external state.

AR-23 and AR-26 address those consequences.

I would keep the simpler membership model.

### Owner protection

AR-20 remains resolved.

The owner is always included in the desired policy, independently admitted by the middleware after identity verification, and protected against membership mutations using canonical email comparisons.

A stray `removed` grant cannot lock the owner out of UnderGit.

The implementation should preserve the requirement that all policy writes include the owner, including the scheduled Worker's writes.

### Retention

Deleting removed grants after 90 days remains compatible with this design.

Both a removed grant and a missing grant deny application access. An hourly rewrite based on the owner and active grants also removes obsolete policy entries without needing indefinitely retained removal records.

The Worker must continue rebuilding from the complete desired membership even when there are no outstanding changes recorded in D1.

### Cloudflare permissions

The return of Access policy edit permission has a justified purpose.

Section 9 appropriately requires a dedicated policy and identifies the permission used to maintain it. The deployment checks should verify the actual scope available to the credential.

A permission that is operationally used only for UnderGit may still technically permit modifications to other applications in the account. The implementation should address the intended policy by its verified identifier and avoid modifying unrelated policies.

I agree with retaining that restriction and the deployed check that the owner's other application policies remain unchanged.

## 4. Viewer and refusal behavior

### AR-1 — resolved

The obsolete blanket replacement test is gone.

Sections 7 and 10 now agree on the two separate guarantees:

- The serving restrictions establish which documents are trusted to initialize the viewer.
- The viewer-created channel establishes which initialized document receives repository data.

A trusted replacement that completes the first valid initialization can receive the snapshot.

A later replacement does not inherit an established channel. Extra loads and duplicate hellos invalidate the frame.

The production-equivalent serving tests, both hello/load event orders, retry behavior and hostile-input tests remain specified.

I found no remaining contradiction in the acceptance criteria raised by AR-1.

### AR-24 — resolved

The revised response matrix is sufficiently precise.

In particular:

- the owner-only rule takes precedence on administration paths;
- authenticated non-owners receive 404 on administration pages, assets and APIs;
- unapproved application navigations receive the approval explanation;
- protected assets and workers are withheld;
- application APIs return a recognizable JSON refusal;
- an open application can react to the next authorization refusal after removal.

The matrix tests cover the relevant membership states.

The disclosure that removal cannot erase saved snapshots or immediately stop an already-loaded application remains accurate and necessary.

### AR-25 — resolved

The updated public-site plan now agrees with the operative architecture regarding:

- the distinction between admission and application authorization;
- D1 membership;
- individual email addresses;
- approval followed by admission-list maintenance;
- the Cloudflare permission list in §9.

The older review-response sections can remain as historical records.

The remaining seat-accounting issue belongs to AR-23.

## 5. Previously resolved findings

I checked the revision against the twenty-one earlier findings marked resolved entering this round.

| Finding | Status | Assessment |
|---|---|---|
| AR-2 | resolved | Immutable commit selection, authoritative Git trees and archive blob verification remain intact. |
| AR-3 | resolved | Independent pre-refactor goldens, compatibility exports and browser parity requirements remain intact. |
| AR-4 | resolved | Nullable repository identity and neutral comparison wording remain specified. |
| AR-5 | resolved | Independent streaming, expansion, retained-content, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Allowed hosts, fail-closed Functions routing, protected assets and deployed checks remain required. |
| AR-7 | resolved | The external admission policy cannot restore application authorization after D1 removal. The remaining operational consequences are covered separately above. |
| AR-8 | resolved | GitHub error classification, bounded inspection, retries and anonymous request planning remain intact. |
| AR-9 | resolved | Closed usage values, streamed body limits, server-derived identity and atomic counters remain specified. |
| AR-10 | resolved | Scheduled retention and analytics capability checks remain present. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and opening to other people remains gated on step G. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The logical identity traversal budget remains independent of earlier scans. |
| AR-15 | resolved | The self-contained viewer, final-content CSP hashes, inline assets, data fonts and loading checks remain intact. |
| AR-16 | resolved | Git tree reconstruction and filename identity verification remain required. |
| AR-17 | resolved | Repository history remains transient, without a persistent private metadata cache. |
| AR-18 | resolved | Anonymous A0 checks and authenticated B checks remain correctly sequenced. |
| AR-19 | resolved | Committed goldens remain restricted to public fixtures and synthetic regression cases. |
| AR-20 | resolved | The canonical owner is protected in D1 authorization, membership mutations and the desired admission policy. |
| AR-21 | resolved | Membership transactions require no later settlement invocation. The hourly Worker independently maintains the admission filter. |
| AR-22 | resolved | There are no authorization leases or fences whose expiration or reuse could incorrectly finalize a grant. |

I found no regression requiring these findings to be reopened.

## 6. What I checked and agree with

The substantive changes since `b3840d15c5b0d36438b313c6cbfcf6d245e8dc48` are concentrated in the membership design, seat accounting, refusal behavior, viewer acceptance tests, Cloudflare permissions, scheduled reconciliation and the public-site plan.

I agree with retaining:

- the shared analysis core and independent command-line parity baseline;
- browser-side GitHub acquisition and analysis;
- immutable commit selection and bounded repository processing;
- the opaque, self-contained viewer and viewer-created messaging channel;
- the corrected first-document trust model;
- production-equivalent viewer testing before the complete application is built;
- verified Access identity followed by primary-consistent D1 authorization;
- atomic, version-checked membership changes;
- the external admission filter maintained from D1;
- owner-only administration and the explicit refusal matrix;
- periodic full-policy reconciliation and scheduled retention;
- the audit, licence and privacy requirements before opening the application to other people.

The proposed build order remains appropriate.

Step E should establish the actual Cloudflare seat-accounting capabilities and the capacity strategy before enabling membership management. Step F should implement and test the resulting approval rules and truthful admission-list status.

## 7. Review scope

This was a read-only architecture review at commit `93a6230c02cdbb19e788e43672ad9027f82b5d1f`, including the changes from round 6, the previous findings, the public-site plan, relevant product decisions and existing implementation boundaries.

I consulted Cloudflare's published seat-accounting documentation. I did not independently verify the stated account occupancy of 17 seats, inspect the owner's Cloudflare configuration, exercise a live Access application or use private credentials.

I made no file changes, commits or deployments. I did not run the application test suite. The outstanding findings concern the written architecture and operational guarantees.

The revised authorization boundary is sound. I would retain D1 as the sole application authorization authority and the dedicated Access policy as an admission filter. Approval remains blocked by the incomplete shared-seat capacity model and the inaccurate synchronization-status guarantee.

verdict=CHANGES