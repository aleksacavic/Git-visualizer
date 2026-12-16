# Codex review 3, round 4: the phase 6 architecture

Run by Claude with the Codex CLI, read-only, as before. Saved verbatim below; the answers are in `docs/architecture.md` §18.

---

# Codex review 3 — Phase 6 architecture, round 4

**Commit reviewed:** `eab7bab59db3ac8731371cecb807430a95d99a88`  
**Branch:** `claude/brave-heisenberg-dyhhjm`  
**Document:** `docs/architecture.md`

Four of the six outstanding findings are resolved. The viewer initialization protocol and shared Access policy synchronization still have correctness problems. I also found one additional issue with protecting the owner's access.

The chosen stack, the application-specific D1 deny list and the Git tree verification approach remain appropriate.

## 1. Findings from round 3

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | partly | The narrower CSP, direct viewer serving contract and deployment checks address the original redirect concern. The new handshake depends on an ordering between message delivery and iframe loading that the browser does not guarantee. |
| AR-7 | High | partly | The dedicated policy, authoritative D1 grant state, full-list reconciliation, read-back and recovery procedure are substantial improvements. An expiring lease cannot prevent an outstanding external write from overwriting a newer policy. |
| AR-16 | Medium | resolved | Reconstructing Git tree objects bottom-up and verifying their identities against the selected commit detects silently transformed filenames, including unique valid replacements. |
| AR-17 | Medium | resolved | Removing persistent history caching eliminates the retained private metadata problem. The fixed logical traversal budget remains intact. |
| AR-18 | Low | resolved | A0 uses anonymous public requests, authenticated checks move to B, and the initial rule amendment explicitly permits the archive feasibility experiment. |
| AR-19 | Low | resolved | Committed goldens are restricted to public fixtures and synthetic regression cases. Private parity results remain local, consistent with D-10. |

## 2. Remaining and new findings

### AR-1 — high — §§7, 9, 10 — The viewer handshake relies on an unsafe event-ordering assumption

The revised deployment contract addresses the main document-authentication concern from round 3.

I agree with:

- restricting `frame-src` to the viewer location;
- serving the canonical viewer directly, without redirects or fallback documents;
- verifying the serving contract on both production hostnames;
- keeping the viewer's response-level sandbox and hash-only CSP;
- having the viewer create the channel and transfer one end to the exact parent origin.

The remaining problem is §7's new initialization rule.

The document says that the viewer sends its hello from an inline script before `load`, so the parent accepts the hello only before observing the iframe's first `load`.

Calling `postMessage()` queues delivery. It does not synchronously invoke the parent's message handler.

The following ordering is possible:

1. The viewer's inline script creates the channel and calls `postMessage()`.
2. The viewer finishes loading.
3. The parent observes the iframe's first `load`.
4. The parent receives the queued hello.

The proposed parent rejects a legitimate viewer in step 4.

That matters especially for the proposed self-contained viewer, which has no external script or stylesheet requests to delay initialization.

**Suspected:** I have not reproduced this ordering in the intended Chromium build. The architectural problem is that correctness depends on an ordering the protocol has not established.

There is also a remaining weakness in the replacement test. The new test with a correct challenge explicitly runs **after** the first `load`. The text assumes that a replacement document necessarily arrives after that event. A navigation can interrupt the initial document before it finishes loading.

The direct-serving invariant is therefore essential. The pre-load acceptance window cannot independently establish the document's identity.

**Change the architecture to require:**

- An initialization protocol that tolerates either ordering of the legitimate hello and the initial iframe `load`.
- An explicit distinction between the intended initial navigation and subsequent navigations, including any initial `about:blank` document.
- No repository data sent until the agreed initialization conditions have been met.
- Continued reliance on the restricted framing and direct-serving contract for initial document authentication.
- Invalidation of the channel on subsequent navigation, reload or replacement.
- A bounded initialization timeout and a recoverable failure state.
- Tests that deliberately exercise both event orderings.
- A replacement that knows the challenge and sends a correctly shaped hello with its own port before the original navigation has completed, as well as after initialization.

If the deployment cannot establish the required serving invariant, retain the proposed separately controlled viewer origin fallback.

The viewer-originated channel remains a good design. The pre-load-only acceptance rule needs replacing.

### AR-7 — high — §§9, 10, 12 — An expired D1 lease does not fence an outstanding Access API write

The revised architecture correctly establishes:

- a dedicated UnderGit Access policy;
- D1 as the authority for desired membership;
- the owner included in every computed policy;
- preservation of unrelated policy settings;
- a single synchronization procedure;
- read-back before reporting completion;
- versioned grant state;
- recovery of pending operations;
- primary-consistent, fail-closed authorization reads.

The remaining issue is the boundary between the expiring D1 lease and the external Cloudflare API.

Consider this sequence:

1. Synchronization A acquires the lease and computes a policy containing Alice and Bob.
2. A submits its policy update. The request remains outstanding.
3. Alice is removed in D1. Her denial takes effect immediately.
4. A's 60-second lease expires.
5. Synchronization B acquires the lease, writes a policy containing Bob, verifies it and marks Alice's removal complete.
6. A's outstanding update takes effect, restoring Alice to the Access policy.

Alice remains denied by UnderGit's middleware, which is the correct immediate security outcome. However, the portal has reported a completed removal while the external grant has been restored.

The reverse sequence can remove an approved person's external grant after their approval was reported complete.

Checking the lease before issuing the request, renewing it periodically or checking it again after receiving the response does not prevent an already submitted operation from taking effect.

A D1 version check protects D1 state. Cloudflare would also need to enforce the ordering for it to protect the external policy.

**Suspected:** I have not established that Cloudflare's relevant policy-update API supports conditional writes or guarantees the ordering needed to exclude this sequence. The architecture currently assumes neither explicitly.

The new mocked test mentions a delayed Cloudflare answer arriving after lease expiry. A delayed response and a delayed external mutation are different cases. The latter is the important one here.

**Change the architecture to require:**

- Establish the actual concurrency and conditional-update guarantees of the selected Access API before relying on them.
- Use externally enforced conditional writes if supported and demonstrated.
- Otherwise explicitly treat timed-out or interrupted external mutations as having an uncertain outcome.
- Prevent an expired lease holder from finalizing D1 transitions or releasing a successor's lease.
- Reconcile the complete desired membership against the actual policy periodically, including when no grant rows remain pending.
- Define what the portal reports while an earlier mutation can still affect the policy.
- Make approval finalization and denial clearing one atomic, version-checked D1 transition.
- Ensure a first-time approval creates or preserves the denial before the external grant is added.
- Test an old external write taking effect **after** a newer synchronization has written, verified and finalized its result.

A demonstrated external serialization mechanism is also acceptable. If strict external ordering is unavailable, the architecture should explicitly describe eventual policy reconciliation and the guarantees supplied immediately by D1.

I continue to support the D1 deny list. Account-wide session revocation remains unnecessary.

### AR-20 — medium — §§9, 10 — Protect the owner's access from the membership workflow

The new policy computation always includes the owner. That protects the owner's membership in the Access policy.

The D1 authorization path has no corresponding explicit protection.

The portal exposes a people-removal operation. The removal procedure first changes the grant state to `removing` and inserts a denial. The middleware checks the deny list before allowing access to the owner-only administration routes.

Following those rules, an owner-removal request could:

1. Add `OWNER_EMAIL` to the deny list.
2. Leave the owner included in the Access policy, as required by the synchronization procedure.
3. Cause the middleware to refuse the owner's subsequent requests, including requests to repair the membership state.

The owner could require direct infrastructure access to recover the portal.

This also creates a contradiction between the policy's unconditional owner inclusion and D1's desired membership state.

**Change the architecture to require:**

- Treat the canonical `OWNER_EMAIL` as a protected identity outside ordinary membership removal.
- Reject API operations that would deny, remove or otherwise disable that identity, before any D1 mutation.
- Enforce the restriction on the server, including alternate casing and surrounding whitespace.
- Define how the owner's D1 state is initialized and preserved during reconciliation.
- Test direct owner-removal requests, canonical email variants and membership reconciliation with the owner present.

Changing the configured owner should remain an explicit infrastructure operation.

## 3. Previously resolved findings

I checked the revision against the issues resolved in earlier rounds.

| Finding | Status | Assessment |
|---|---|---|
| AR-2 | resolved | Immutable commit selection, authoritative Git trees and archive blob verification remain intact. |
| AR-3 | resolved | The independent pre-refactor baseline, shared analysis contract, compatibility exports and separate browser parity checks remain appropriate. |
| AR-4 | resolved | Nullable repository identity, the explicit parity exception and neutral comparison wording remain consistent. |
| AR-5 | resolved | Separate streaming, expansion, retained-content, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Fail-closed deployment, complete middleware routing, hostname checks, redundant viewer headers and deployed acceptance checks remain intact. |
| AR-8 | resolved | Bounded error inspection, throttling classification, retry limits and anonymous request planning remain specified. |
| AR-9 | resolved | Closed usage values, server-derived identity, streamed body limits and atomic counters remain appropriate. |
| AR-10 | resolved | Scheduled retention and account-dependent Cloudflare reporting remain appropriately qualified. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation, resource limits and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and the owner-only opening sequence remains intact. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The fixed logical identity budget remains independent of earlier scans. Removing persistent caching simplifies this guarantee. |
| AR-15 | resolved | The self-contained viewer, final-content hashes, inline assets, data fonts and browser loading checks remain appropriate. |

I found no regression requiring these thirteen findings to be reopened.

## 4. What I checked and agree with

### Git tree verification and filename fidelity

The answer to AR-16 is sound.

The tree identity check establishes a stronger property than checking for replacement characters or duplicate names. A changed filename changes the serialized tree object even when the blob and its contents are unchanged.

Rebuilding each tree with Git's ordering, serialized modes, UTF-8 names and object IDs, then verifying the root against the selected commit's tree, addresses the previously undetectable transformation.

I agree with declining a browser scan when faithful representation cannot be established. The existing CLI's `src/git.ts:decodePath()` and `src/analyse/files.ts:gatherCommit()` can retain their current handling of unusable paths.

The fake-GitHub case involving a silently changed but otherwise valid unique filename is particularly valuable.

### Repository identity and privacy

Removing persistent history caching is the simplest satisfactory answer to AR-17.

Keeping only commit IDs and ordered parent IDs in memory for the relevant scan or comparison preserves the traversal algorithm without creating another store of private repository metadata.

The following decisions remain correct:

- follow first-parent edges exclusively;
- count every logical page against the fixed budget;
- return unknown identity when the budget is exhausted;
- keep GitHub's numeric repository ID separate from snapshot identity;
- retain the existing nullable snapshot field.

### Shared core and CLI parity

The proposed split remains compatible with the existing gathering, analysis, import resolution and rendering boundaries.

I agree with recording independent goldens before refactoring and reproducing them before making the deliberate comparison-wording change.

The revised restriction on golden sources is consistent with D-10. Public fixtures and synthetic regression cases can be committed. Private repository outputs and identifying details stay outside the repository.

### GitHub feasibility and build order

The revised A0/B split resolves the credential sequencing issue.

A0 can test anonymous public access after the repository rule amendment. Step B can then establish authenticated behaviour with the owner's credential, including private-repository feasibility.

I agree with retaining the blob route as the fallback when archive access, token removal during redirects or browser compatibility cannot be demonstrated safely.

The production archive destination should remain disabled until the required experiments succeed.

### Viewer isolation

The direct viewer-serving contract is an important improvement.

I agree with retaining the response-level sandbox, opaque origin, hash-only script and style policy, exact parent target, viewer-created channel and repository-text escaping.

The public viewer still contains no member data or credentials. Its isolation remains defence in depth, with safe rendering as the primary control.

AR-1 concerns the initialization protocol and its acceptance tests. It does not require abandoning the sandboxed viewer.

### Access removal and administration

The dedicated UnderGit policy and D1-authoritative membership model are improvements over independent read-modify-write operations for individual people.

The primary-consistent deny-list read remains the correct mechanism for immediate application-specific removal. A removed person's existing Access session cannot bypass the middleware merely because the external policy has not converged.

I also agree with the explicit disclosure that removal cannot erase locally saved scans or stop an already-loaded browser page from making its own GitHub requests.

The outstanding work is external write ordering, accurate completion reporting and protecting the owner's administrative access.

## 5. Review scope

This was a read-only review of the round-4 architecture revision, its changes from `b818d519c8b01156dd110f025ebc48e184a07cea`, the previous findings, the relevant product decisions and repository implementation contracts.

I made no file changes, commits or deployments. I did not run the application test suite, make live network requests or use private credentials. Browser event ordering and Cloudflare's external mutation guarantees remain live implementation checks. I have marked unconfirmed behaviour as suspected.

The architecture is close to approval. I would retain the proposed product direction, shared core, browser-side analysis, viewer isolation model and application-specific deny list. The remaining changes are concentrated in the viewer handshake and the administration lifecycle.

verdict=CHANGES