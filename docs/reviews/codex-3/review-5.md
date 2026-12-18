# Codex review 3, round 5: the phase 6 architecture

Run by Claude with the Codex CLI, read-only, as before. Saved verbatim below; the answers are in `docs/architecture.md` §19.

---

# Codex review 3 — Phase 6 architecture, round 5

**Commit reviewed** `a6fc37ba722fffc72a600af086bbd91751524191`  
**Branch** `claude/brave-heisenberg-dyhhjm`  
**Document** `docs/architecture.md`

One of the three outstanding findings is resolved. The revisions substantially improve viewer initialization and Access policy reconciliation, but both still contain contradictions between their guarantees and their acceptance tests. I also found two additional issues in the synchronization procedure.

## 1. Findings from round 4

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | partly | The handshake now tolerates either event ordering and has bounded initialization retries. The early-replacement acceptance test still demands a distinction the protocol cannot make. |
| AR-7 | High | partly | Immediate D1 denial, fenced synchronization, atomic approval and periodic reconciliation are appropriate. A five-minute observation period cannot establish that an uncertain external write has finished. |
| AR-20 | Medium | resolved | The canonical owner identity is protected before membership mutations, initialized as active, retained in the policy and exempted from stray denials. The proposed tests cover the relevant cases. |

## 2. Remaining and new findings

### AR-1 — high — §§7, 9, 10 — The early-replacement test still contradicts the handshake

The revised handshake fixes the event-ordering problem identified in round 4.

I agree with:

- setting the intended viewer address before inserting the iframe;
- accepting either ordering of the initial hello and `load`;
- requiring both before sending repository data;
- rejecting duplicate initialization and invalidating the channel on subsequent loads;
- using a fresh challenge for each frame;
- bounding initialization retries;
- retaining the direct-serving contract as the basis for trusting the viewer document.

The remaining problem is the relationship between §7 and §10.

Section 7 explicitly recognizes that a replacement can interrupt the initial navigation and become the first loaded document. It argues that the serving contract ensures this replacement is another copy of the trusted viewer.

Section 10 nevertheless requires that a replacement with the correct challenge and its own correctly shaped hello, arriving before the first navigation finishes, never receives data.

Consider the following sequence:

1. The parent creates the iframe with challenge `C`.
2. The original navigation is interrupted before producing either observable event.
3. A replacement document occupies the same frame.
4. It sends the first valid hello with challenge `C` and its own port.
5. The parent observes the first `load`.

Every condition in §7 steps 3 and 4 is satisfied. The parent sends the snapshot to the replacement's port.

The parent has exactly the observations it would have received from the intended viewer. The protocol cannot distinguish these two cases.

This is a contradiction in the specified protocol and test, independent of which event arrives first.

**Suspected:** I have not established that an untrusted document can occupy that position under the proposed production serving contract. The deployment restrictions are important and may exclude that possibility. The contradiction does not establish a demonstrated production data leak.

**Change the architecture to require:**

- State explicitly that initial document trust comes from the enforced serving contract.
- Distinguish an interrupted initial navigation that ends in another trusted viewer from a navigation to an untrusted document.
- Test that an untrusted replacement cannot be served or loaded within the permitted viewer location under production-equivalent conditions.
- Permit a trusted replacement that produces the first valid initialization to receive data, if that is the intended model.
- Continue testing that an already initialized frame cannot transfer its established channel to a replacement.
- Keep the separately controlled viewer origin fallback if the serving contract cannot be enforced.

If the requirement is genuinely that even an indistinguishable trusted replacement must never receive data, specify a stronger document-authentication mechanism before retaining that acceptance test.

The revised event-ordering rule can stay.

### AR-7 — high — §§9, 10, 12 — The settled check still overstates what is known about outstanding writes

The revised architecture now correctly recognizes that:

- a local lease cannot fence an outstanding Cloudflare mutation;
- interrupted mutations have uncertain outcomes;
- the Access API's actual conditional-write capabilities must be checked;
- D1 supplies the immediate application-specific denial;
- reconciliation must continue even when no grant rows are pending;
- approval and denial clearing must be atomic and version-checked;
- first-time approval requires a denial before the external grant is added.

These are substantial improvements.

The remaining issue is the definition of “settled”.

Section 9 requires a matching read-back and a second matching read-back at least five minutes after `last_write_at`. It then permits the portal to report completion.

Consider this sequence:

1. Synchronization A submits a policy update containing Alice. Its outcome becomes uncertain.
2. Alice is removed in D1.
3. Synchronization B writes a policy excluding Alice and verifies it.
4. Five minutes later, the policy still excludes Alice. The portal reports the removal complete.
5. A's outstanding update takes effect after the second read-back, restoring Alice to the Access policy.

Nothing in the proposed fallback establishes an upper bound on when step 5 can happen.

The reverse sequence can remove an approved person's external grant after the portal has reported that approval complete.

The D1 denial still protects a removed person's access to UnderGit. That part of the design is correct. The problem is the stronger claim about the external policy.

The hourly reconciler improves recovery, but “undone within the hour” also assumes successful scheduling, API availability and successful reconciliation. An hourly attempt does not establish a one-hour recovery guarantee.

The new §10 test requires an old mutation to land after the newer synchronization has written and checked. It should explicitly include an old mutation landing **after the newer grant has passed the five-minute check and been finalized**.

**Suspected:** I have not confirmed that Cloudflare provides an externally enforced ordering mechanism or a documented maximum mutation lifetime for this operation. Step F is the right place to establish those capabilities.

**Change the architecture to require:**

- Use demonstrated conditional writes or externally enforced ordering when available.
- Otherwise define the five-minute check as an observation period, with no claim that it excludes later drift.
- Distinguish completed D1 authorization changes from the last observed state of the external policy.
- Make the portal's completion wording accurately reflect that distinction.
- Record and expose reconciliation failures and detected drift.
- Describe hourly reconciliation as a retry schedule with eventual recovery subject to service availability.
- Test late external mutation after finalization, in both the addition and removal directions.

For example, a removed person can immediately be described as **“Blocked in UnderGit”**, with a separate **“Access policy last verified”** status and timestamp.

This would preserve the practical benefits of the selected design without requiring an external guarantee the architecture has not established.

I continue to support the D1 deny list. Account-wide session revocation remains unnecessary.

### AR-21 — medium — §§9, 10 — The settlement procedure has no reliable path to finalization

The revision introduces a five-minute settlement interval alongside a sixty-second synchronization lease.

Section 9 specifies that a synchronization:

1. Acquires the lease.
2. Reads the policy.
3. Computes the desired policy.
4. Writes it and records `last_write_at`.
5. Reads it back.

Settlement requires another matching read at least five minutes after the last write.

The document does not specify how the later observation runs without restarting the settlement interval.

Two straightforward implementations of the written procedure fail:

- A synchronization waits five minutes while holding its original lease. The lease expires before it can finalize the grant.
- A later synchronization acquires a new lease and follows the prescribed write procedure. It updates `last_write_at`, restarting the five-minute interval.

The hourly reconciler introduces a related ambiguity. It is instructed to rewrite the policy when it differs from D1. When the policy already matches, it must also advance pending grants whose observation period has elapsed. That responsibility is not explicitly assigned.

A policy can therefore be correct while the corresponding approval remains denied indefinitely.

**Change the architecture to specify a resumable synchronization procedure:**

1. Acquire a fresh lease.
2. Read the desired membership, its relevant versions, the recorded write information and the actual policy.
3. Write only when the policy differs from the desired membership.
4. Preserve `last_write_at` on a read-only verification.
5. If another observation is needed, persist the pending state and release the lease.
6. On a subsequent invocation, verify the unchanged desired membership and actual policy under a fresh lease.
7. Finalize eligible transitions atomically, subject to the current lease and grant versions.

Both portal-triggered synchronization and the scheduled Worker should use this procedure. A scheduled invocation must be capable of completing a pending operation without anyone reopening the portal.

Add mocked tests covering:

- successful approval across multiple leases;
- an already matching policy with an outstanding approval;
- repeated read-only checks that do not postpone settlement;
- recovery after the portal is closed immediately following an approval;
- recovery after a synchronization terminates between the external write and its D1 bookkeeping.

This is a separate liveness issue from AR-7's external ordering problem.

### AR-22 — medium — §§9, 10 — A current fence number does not establish that a lease is unexpired

Section 9 says every D1 change made by a synchronization is conditional on its fence still being current. It then concludes that a synchronization whose lease expired cannot finish anything.

The stated condition is insufficient.

Consider:

1. Synchronization A acquires fence 42 with a sixty-second lease.
2. Its external request takes seventy seconds.
3. No successor has acquired a lease.
4. A resumes and attempts a D1 transition.

Fence 42 is still the current fence. A check of the fence number alone succeeds even though the lease has expired.

The revision's test for an expired fence should distinguish this case from one in which a successor has already acquired fence 43.

The `locks` retention description also says the row lasts for the length of a lease, with `last_write_at` retained. The monotonically increasing fence must survive lease expiry and cleanup as well. Otherwise a recreated lock can reuse a previous fence number.

**Change the architecture to require:**

- A persistent, monotonically increasing fence counter for each synchronization lock.
- An atomic acquire operation that advances the counter.
- Every synchronization-owned D1 mutation to check the expected holder, fence and unexpired lease in the same atomic operation.
- Grant finalization to check the relevant grant version in that operation too.
- Lease release and cleanup to preserve the fence counter and policy-write metadata.

Add separate tests for:

- expiry without a successor;
- expiry followed by a successor;
- stale release after reacquisition;
- cleanup followed by reacquisition without fence reuse.

These checks protect D1 transitions. They do not solve the outstanding external-write problem described in AR-7.

## 3. Previously resolved findings

I checked the revision against the findings resolved in earlier rounds. The substantive changes in this commit are concentrated in viewer initialization, membership synchronization, owner protection and their tests.

| Finding | Status | Assessment |
|---|---|---|
| AR-2 | resolved | Immutable commit selection, authoritative Git trees and archive blob verification remain intact. |
| AR-3 | resolved | Independent pre-refactor goldens, compatibility exports and browser parity checks remain intact. |
| AR-4 | resolved | Nullable repository identity and neutral comparison wording remain consistent. |
| AR-5 | resolved | The separate streaming, expansion, retained-content, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Fail-closed deployment, hostname restrictions, middleware routing and deployed acceptance checks remain intact. |
| AR-8 | resolved | GitHub error classification, bounded response inspection, retry limits and anonymous request planning remain intact. |
| AR-9 | resolved | Closed usage values, server-derived identity, streamed body limits and atomic counters remain appropriate. |
| AR-10 | resolved | Scheduled retention remains present. Moving cleanup to the hourly reconciliation Worker preserves the retention mechanism. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation, resource limits and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and the owner-only opening sequence remains intact. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The fixed logical identity traversal budget remains independent of earlier scans. |
| AR-15 | resolved | The self-contained viewer, final-content CSP hashes, inline assets, data fonts and browser loading checks remain appropriate. |
| AR-16 | resolved | Git tree reconstruction and identity verification remain required before accepting GitHub's filename representation. |
| AR-17 | resolved | Repository history remains transient, with no persistent private metadata cache. |
| AR-18 | resolved | Anonymous A0 checks and authenticated B checks remain correctly sequenced. |
| AR-19 | resolved | Committed goldens remain restricted to public fixtures and synthetic regression cases. |

I found no regression requiring these seventeen findings to be reopened.

## 4. What I checked and agree with

### Viewer initialization and isolation

The revised handshake correctly removes its dependency on browser event ordering. Requiring both a valid hello and the initial load before transmitting a snapshot is an improvement.

I agree with retaining:

- the opaque sandboxed origin;
- the response-level sandbox;
- the self-contained viewer;
- hash-only script and style authorization;
- the viewer-created `MessageChannel`;
- the exact parent target origin;
- safe rendering of repository-derived text;
- direct viewer serving with no redirect or fallback document;
- bounded initialization failure and manual recovery.

The remaining AR-1 work concerns the definition and testing of initial document trust. The overall viewer architecture can remain.

### Application-specific removal

The D1 deny list remains the appropriate mechanism for immediate removal.

The primary-consistent, fail-closed middleware read continues to protect gated UnderGit requests even if an existing Cloudflare Access session remains valid or the external policy temporarily drifts.

I also agree with the existing disclosure that removal cannot delete locally saved scans or stop an already-loaded browser page from using a GitHub credential held by that browser.

Periodic comparison of the complete desired membership against the actual policy is a worthwhile improvement, particularly when no grant rows remain pending.

### Owner protection

AR-20 is resolved.

The revision addresses both paths that previously could have locked out the owner:

- ordinary membership mutations cannot disable the canonical owner identity;
- a stray D1 denial cannot override the owner's access.

The server-side checks, canonicalization rules and explicit reconciliation tests are appropriate. Changing the owner remains an infrastructure operation.

### Shared core, GitHub acquisition and build order

The revised sections do not change the proposed boundaries between repository gathering, shared analysis, comparison and rendering.

The independent golden baseline, immutable GitHub selection, Git tree reconstruction, bounded acquisition and transient history traversal remain appropriate.

I agree with retaining the anonymous feasibility experiment before the core split, authenticated checks in B, production-equivalent viewer testing in C, deployed Access checks in E and the owner portal in F.

The audit, licence and privacy requirements remain prerequisites for opening the site to other people, consistent with D-18.

## 5. Review scope

This was a read-only review of the architecture at `a6fc37ba722fffc72a600af086bbd91751524191`, its changes from `eab7bab59db3ac8731371cecb807430a95d99a88`, the earlier findings, relevant product decisions and repository implementation boundaries.

I made no file changes, commits or deployments. I did not run the application test suite, make live network requests or use private credentials. The findings concern the written architecture and its acceptance criteria. Production browser behavior and Cloudflare's external mutation guarantees remain implementation checks.

The architecture is close to approval. I would retain the chosen stack, browser-side analysis, sandboxed viewer and application-specific D1 deny list. The remaining changes are confined to the viewer's trust contract and the correctness, recovery and reporting semantics of membership synchronization.

verdict=CHANGES