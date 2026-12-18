# Codex review 3, round 3: the phase 6 architecture

Run by Claude with the Codex CLI, read-only, as before. Saved verbatim below; the answers are in `docs/architecture.md` §17.

---

# Codex review 3 — Phase 6 architecture, round 3

**Commit reviewed:** `b818d519c8b01156dd110f025ebc48e184a07cea`  
**Branch:** `claude/brave-heisenberg-dyhhjm`  
**Document:** `docs/architecture.md`

The revision resolves most of the outstanding findings. I agree with the chosen architecture, including the application-specific D1 deny list. Three issues still need answers before the document becomes the authority for the autonomous phase 6 build.

## 1. Findings from round 2

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | partly | The viewer-initiated channel, exact parent origin, challenge and port checks are substantial improvements. The parent still permits framing any same-origin document, and the challenge is delivered through a fragment that can survive redirects. |
| AR-4 | Medium | resolved | The nullable identity, browser-side explanation, explicit parity exception and separate comparison-wording change form a consistent contract. |
| AR-6 | High | resolved | Fail-closed Functions, complete middleware routing, redundant viewer headers, private caching policy, owner-only admin page and deployed acceptance checks address the finding. |
| AR-7 | High | partly | Approval ordering, primary-consistent reads, canonical emails and the deployed session test are correct. Per-person D1 compare-and-set operations do not establish safe concurrent updates to a shared Access policy. |
| AR-8 | Medium | resolved | The bounded error inspection, secondary-throttling behaviour, permission classification and explicit anonymous request allowance address the finding. |
| AR-12 | Medium | resolved | The repository rule amendment now precedes network-dependent work. The early feasibility check and owner-only deployment sequence are appropriate. There is a smaller sequencing inconsistency in AR-18. |
| AR-14 | High | resolved | The fixed logical page budget, immutable commit-based keys, removal of root shortcuts and first-parent traversal address the original cache-dependent identity problem. |
| AR-15 | Medium | resolved | Self-contained HTML, final-content hashes, inline assets, data fonts and browser acceptance tests establish a concrete viewer-loading contract. |
| AR-16 | Medium | partly | The real and fake GitHub cases, rejection of replacement characters and duplicate detection are appropriate. The proposed checks cannot detect every lossy path transformation. |

## 2. Remaining and new findings

### AR-1 — high — §§7, 8, 9, 10 — Finish authenticating the viewer document

The revised direction is correct. In particular, the viewer now creates the `MessageChannel` and transfers one end to an exact parent origin. The parent never sends a capability-bearing port to an unknown opaque-origin document.

There is still a gap between the handshake described in §7 and the isolation guarantee required by §10.

The parent currently allows:

```text
frame-src 'self'
```

That permits any same-origin framing destination. The initial challenge is supplied in the viewer's URL fragment. A redirect whose destination does not supply its own fragment can preserve the original fragment.

A replacement document that receives that fragment, runs scripts under the iframe sandbox and sends its own channel can satisfy the listed checks:

- the expected frame window;
- opaque origin;
- matching challenge;
- one transferred port;
- first hello.

**Suspected:** I have not established a reachable hostile same-origin replacement in the proposed production deployment. The problem is that the current protocol relies on the absence of such a replacement without making that assumption an explicit deployment invariant.

The architecture also says that *any later* `load` invalidates the channel. The viewer can post its hello before the initial document's `load` event. The implementation needs an unambiguous definition of the initial load.

**Change the architecture to require:**

- Restrict the app's `frame-src` to the intended viewer location as narrowly as the browser permits, using the configured production origin and viewer path.
- Serve the canonical viewer URL directly, without redirects, rewrites to the landing page, SPA fallbacks or user-controlled content.
- Make the allowed viewer response an explicit deployment invariant, including on both production hostnames.
- Define the initialization state machine so the original document's first `load` cannot be mistaken for a replacement, and a subsequent navigation always invalidates the channel.
- Test a replacement that receives the original challenge and attempts a correctly shaped hello with its own port. Testing only a missing or incorrect challenge is insufficient.
- If those invariants cannot be demonstrated, use a separately controlled viewer origin with an equally restrictive serving contract.

The response-level sandbox, self-contained viewer, hash-only script and style policy, exact parent target and channel-based data transfer should all remain.

### AR-7 — high — §§9, 10, 12 — Serialize updates to the shared Access policy

The D1 deny list remains the right solution for immediate, application-specific removal.

The revision correctly establishes:

- denial before removing the Access grant;
- confirmed Access approval before clearing the denial;
- primary-consistent authorization reads;
- failure closed on D1 errors;
- canonical email handling;
- an existing-session removal test;
- an accurate explanation of what an already-loaded browser can still do.

The remaining issue is concurrency outside D1.

§9 says that each person's grant has a version and every step uses compare-and-set. That protects the person's D1 state. It does not, by itself, serialize changes to a shared Cloudflare Access policy.

For example, suppose the policy contains Alice and Bob.

1. One operation reads the policy to remove Alice.
2. Another reads the same policy to approve Carol.
3. The first writes a policy containing Bob.
4. The second writes its previously calculated policy containing Alice, Bob and Carol.

Both operations can succeed against their separate D1 versions. Alice remains denied by the middleware, which is good, but the Access grant has been restored and the portal can incorrectly report that removal completed successfully.

Reversing the order can silently lose Carol's newly approved grant.

There is a related issue with an external operation that completes after its D1 version becomes stale. A database compare-and-set cannot undo a Cloudflare API request that has already taken effect.

The D1 table list also omits the grant state and version that the text now requires. Its `denied` table contains only `email` and `since`.

**Change the architecture to require:**

- Define the actual Access policy representation and update operation.
- Serialize mutations at the scope of the shared policy, or use a demonstrated conditional-update mechanism that detects conflicting writes.
- Preserve unrelated grants, the owner's grant and unrelated policy settings.
- Reconcile the resulting Access policy with the intended D1 state before reporting completion.
- Specify recovery after interruption between the external API operation and the D1 state transition.
- Include the grant state, version and any required coordination records in the D1 schema.
- Test concurrent changes to different people, competing changes to the same person, delayed external responses and retries after an interrupted operation.

An equally acceptable solution is a demonstrated independent-grant representation that avoids shared-policy replacement entirely.

No account-wide revocation is needed.

### AR-16 — medium — §§4, 5, 10 — Verify that GitHub's path representation is faithful

The revision handles two important failure signals:

- a replacement character in a returned name;
- distinct entries collapsing to the same path.

Neither proves that a returned path corresponds to the original Git filename bytes.

**Suspected:** GitHub may reject or transform an unrepresentable path into a different, valid Unicode string without producing U+FFFD or a duplicate. I have not confirmed that behaviour against a real repository.

A unique transformed name would pass the current checks. The browser could then analyse the right blob under the wrong path. Blob verification would succeed while import resolution, file classification and the reported inventory could disagree with the CLI.

There is a direct way to strengthen this using the Git object information the architecture already relies on.

**Change the architecture to require:**

- Verify the reconstructed tree against the selected commit's Git tree identity, using the original Git entry ordering, modes, names and object IDs.
- Alternatively, establish another verified method of detecting lossy filename representation before accepting a scan.
- Fail explicitly when tree identity cannot be reproduced faithfully.
- Include a fake-GitHub case where a single filename is silently changed into another valid, unique Unicode string while its blob ID remains correct.
- Keep the real GitHub experiments already specified.

The existing CLI's `src/git.ts:decodePath()` and `src/analyse/files.ts:gatherCommit()` deliberately distinguish unusable paths. Browser parity must preserve that distinction or explicitly decline to scan the repository.

### AR-17 — medium — §§5, 6, 8 — Define the privacy and lifetime of the history cache

The revised identity algorithm caches pages of GitHub commit responses in IndexedDB. Its keys contain the GitHub repository ID, selected commit SHA and page number.

Unlike saved scans in §6, the cache is not described as member-specific. It has no stated retention, deletion or size policy.

GitHub commit responses contain substantially more information than the identity walk needs, including commit messages, author details and repository URLs. Persisting entire private-repository responses introduces a new category of retained data.

It also creates an inconsistency with the statement that repository names are kept only with saved scans. Deleting a saved scan could leave private repository metadata in a separate, undisclosed cache.

**Change the architecture to require:**

- Cache only the minimal identity information required for traversal, such as commit SHAs and ordered parent SHAs.
- Scope the cache to the signed-in member, consistently with saved scans.
- Bound its storage and define eviction and deletion behaviour.
- Explain what remains after deleting saved scans and provide a way to clear locally retained repository data.
- Validate cached entries before using them, and recover from malformed or incompatible cache data without returning a false identity.
- Test two members sharing a browser, deletion of local data and malformed cache entries.

The simplest initial alternative is to omit persistent history caching. The fixed logical identity budget should remain either way.

### AR-18 — low — §§12, 14 — Reconcile A0's token and archive requirements with the build order

A0 requires a real browser test with and without a GitHub token. Step B says the owner is asked for a token only there. §14 also lists the GitHub token as a step-B requirement.

A0 can use a separate public-repository test credential if one is already available. Otherwise the document should explicitly say when the owner is needed.

The A0 amendment also allows the browser to reach only the GitHub API and UnderGit endpoints, while A0 itself investigates the archive redirect to another GitHub host.

Specify:

- whether A0 uses an existing test credential or requires the secure credential request to happen earlier;
- whether the narrowly scoped live archive feasibility experiment is authorized by the initial rule amendment;
- that production access to an archive host is enabled only after the experiment succeeds.

The important AR-12 correction remains intact. The repository rule must change before any live experiment.

### AR-19 — low — §§4, 10, 12 — Clarify which audit cases may become committed goldens

§4 says that golden outputs for the fixtures and audit cases are committed under `test/golden/`.

D-10 explicitly prohibits committing reports, paths, table names and findings from the owner's private audit repositories.

I assume “audit cases” means synthetic regression cases already represented by the public test suite. That meaning should be explicit because the architecture authorizes an autonomous implementation.

Require committed goldens to come exclusively from public fixtures and synthetic regression repositories. Real private-repository parity results must remain local, with only a generic outcome recorded.

## 3. Previously resolved findings

I checked the revision against the findings marked resolved in round 2.

| Finding | Status | Assessment |
|---|---|---|
| AR-2 | resolved | Immutable commit selection, authoritative trees and blob verification remain correct. AR-16 concerns path fidelity specifically. |
| AR-3 | resolved | Independent pre-refactor goldens, the gathered contract, decoding behaviour, asset separation and compatibility exports remain appropriate. |
| AR-5 | resolved | The separate streaming, expansion, retained-content, request, traversal and time limits remain intact. |
| AR-9 | resolved | The bounded, closed usage schema, server-derived identity, streamed body limit and atomic counters remain appropriate. |
| AR-10 | resolved | Scheduled retention and the account-dependent Cloudflare reporting contract remain intact. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation, resource limits and bounded clipboard messages remain appropriate. |
| AR-13 | resolved | The parser baseline, builtin list, token clearing, saved-scan limit and interface scope remain specified. |

I found no regression requiring these seven findings to be reopened.

## 4. What I checked and agree with

### Shared core and CLI parity

The proposed split remains compatible with the current implementation in `src/analyse/scan.ts`, `src/analyse/files.ts`, `src/analyse/imports.ts`, `src/git.ts`, `src/schema.ts`, the comparison code and the report renderer.

I agree with the independent golden baseline and the requirement to reproduce existing CLI outputs before making the deliberate comparison-wording change.

The neutral explanation for an unknown repository identity is appropriate. The existing `repoId` field is nullable, and the comparison already handles unknown identity as uncertain. No snapshot schema change is necessary for that explanation.

The browser's smaller retained-content limit must continue to abort an oversized scan explicitly. Successful scans must preserve the CLI's analysis selection and `configHash`.

### Repository identity and GitHub fetching

The fixed 20-page logical budget resolves the original deterministic identity concern. Counting cached pages equally and removing root shortcuts are the correct choices.

I also agree with:

- following first-parent edges exclusively;
- keeping GitHub's numeric repository ID separate from snapshot identity;
- treating an exhausted identity budget as unknown;
- explicit handling of truncated trees;
- verifying archive contents against committed blobs;
- retaining the blob-only route when browser archive fetching cannot be demonstrated safely;
- inspecting bounded GitHub error responses without copying their contents into telemetry.

### Viewer and deployment security

The concrete viewer build is a significant improvement. Inline script and stylesheet hashes computed from final output, data fonts and response-level sandboxing give step C a testable contract.

The deployment requirements now address the previous Pages failure-mode concern. In particular, I agree with complete middleware routing, fail-closed configuration, direct asset testing, repeated custom-domain checks, owner authorization for the admin page and private response caching.

### Access removal

I continue to support the D1 deny-list decision. It confines immediate revocation to UnderGit and avoids disrupting other Access applications.

The remaining issue is coordinating policy mutations and accurately reporting their completion. The authorization model itself is sound.

### Product scope and build order

The architecture follows D-18. Scan and compare come first, the portal follows, and the owner retains control over invitations and merging.

Keeping the site owner-only through the audit and licence work is appropriate. The shared large-file rule, equal comparison thresholds, migration-only RLS disclosure and deferred AI layer remain consistent with the recorded decisions.

## 5. Review scope

This was a read-only architecture review of the round-3 revision, earlier review findings, the public-site plan, relevant decisions, repository instructions and current implementation.

I made no file changes, commits or deployments. I did not run the application test suite, make live network requests or use private credentials. Browser redirect behaviour, GitHub filename handling and deployed Cloudflare policy operations remain live acceptance checks. I have marked the unconfirmed behaviours above as suspected.

The architecture is close to approval. The remaining work is concentrated in viewer document authentication, shared Access policy consistency, Git filename fidelity and the privacy contract for persistent history caching. I would retain the chosen stack and product direction.

verdict=CHANGES