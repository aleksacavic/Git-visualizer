# Codex review 3, round 2: the phase 6 architecture

Run by Claude with the Codex CLI, read-only, as round 1. Saved verbatim below; the answers are in `docs/architecture.md` §16.

---

# Codex review 3 — Phase 6 architecture, round 2

**Commit reviewed:** `feac72091c14aa533af6e2841e74409d2c07a781`  
**Branch:** `claude/brave-heisenberg-dyhhjm`  
**Document:** `docs/architecture.md`

The revision addresses most of round 1. I agree with the decision to use an application-specific D1 deny list instead of Cloudflare's account-wide revocation. The remaining issues concern deterministic repository identity, viewer isolation, deployed access enforcement and a few implementation contracts.

## 1. Round-1 findings

| Finding | Original severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | partly | The response sandbox, navigation limitations and `MessageChannel` are substantial improvements. The initial channel handoff still needs stronger authentication, and the CSP needs an enforceable asset-loading contract. |
| AR-2 | High | resolved | Immutable commits, authoritative trees, blob verification and fallback address archive transformations correctly. The proposed parity cases are appropriate. |
| AR-3 | High | resolved | Independent pre-refactor goldens, the complete gathered contract, explicit decoding semantics, compatibility exports and Node-owned assets address the shared-regression problem. |
| AR-4 | High | partly | The first-parent identity definition and separate GitHub metadata are correct. The proposed unknown-root limitation conflicts with the schema and existing comparison wording. The cache introduces a separate determinism problem, AR-14. |
| AR-5 | High | resolved | The separate streaming, expansion, traversal, retained-content, request and time limits are sufficient architecture-level controls. Explicit failure on exceeding a browser limit is important. |
| AR-6 | High | partly | The deployment matrix, rejection of unknown hosts, absence of previews and JWT requirements are appropriate. Pages' failure mode and complete middleware coverage still need explicit deployment requirements. |
| AR-7 | High | partly | The D1 alternative is sound. Removal is ordered correctly. Reapproval, consistency requirements and a real existing-session removal test remain incomplete. |
| AR-8 | Medium | partly | The worker CSP, redirect handling and request budgeting are much improved. The rate-limit classification still misses documented GitHub responses. |
| AR-9 | Medium | resolved | The closed schema, bounded integers, authenticated identity, streaming body cap and atomic counters address the original concern. |
| AR-10 | Medium | resolved | Scheduled cleanup, plan-dependent sign-in retention, dataset verification and unavailable metrics are the right answers. |
| AR-11 | Medium | resolved | The parent-page text rules, import validation, resource checks and bounded clipboard protocol address the original concern. |
| AR-12 | Medium | partly | A0, the production-style viewer tests and owner-only deployment through G are correct. The `AGENTS.md` amendment still comes after the network-dependent implementation begins. |
| AR-13 | Low | resolved | The parser, builtin baseline, token clearing, storage limit, fragment and interface scope are sufficiently specified. |

## 2. Remaining and new findings

### AR-1 — high — §§7, 8, 10 — Authenticate the initial viewer channel

The revised protocol sends a port to `iframe.contentWindow` using `*` after the first `load`, then sends private information through the port.

The port itself grants access to future snapshots. Sending it without repository data does not make its delivery harmless. The first loaded document could already be a replacement document. Closing the port after a subsequent navigation does not authenticate the first recipient.

The viewer also checks `window.parent` but does not require the expected parent origin, despite that being part of the original finding.

**Change the architecture to require:**

- Establish the channel from the trusted viewer's bootstrap code, before supplying any repository information.
- Have the viewer create the channel and transfer one end to its parent using an exact, configured parent origin.
- Require the parent to check the expected frame window, the opaque sender origin, the protocol and the transferred port. Bind the handshake to the particular frame instance with a fresh challenge or equivalent initialization mechanism.
- Require the viewer to verify the expected parent origin and window for any initialization messages.
- Invalidate the channel on navigation, replacement or reload. Never reuse it for a new document.
- Test replacement before the initial handshake, during initialization and after the first snapshot.

The parent should also restrict framing destinations to the intended viewer route as far as the browser permits.

The sandbox remains a good design. The missing part is establishing which document receives the capability to read private snapshots.

See [MDN's postMessage security guidance](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage#security_concerns).

### AR-6 — high — §§8, 9, 10, 12 — Make Pages fail closed in deployment

The revised middleware verifies the right claims and rejects unknown hosts. Those checks only protect requests that actually reach the middleware.

Cloudflare Pages supports a **fail-open** configuration under which static assets can continue to be served when Functions cannot run. This matters for both the gated application and the viewer's response-level sandbox, which the design assigns to middleware.

The current architecture says the application fails closed without specifying this deployment setting.

**Require:**

- Explicitly configure Pages Functions to fail closed.
- Verify that the generated routing configuration invokes middleware for every protected document, script, worker, dynamic chunk and equivalent static asset path.
- Ensure that the viewer's critical response headers cannot disappear through an alternative static-serving route.
- Test direct asset URLs, index-file spellings, trailing-slash variants, redirects and the final production build's generated asset locations.
- Ensure authenticated API responses and member-specific responses cannot be served from a shared cache.
- Treat these checks as deployed acceptance criteria for E, and repeat them when the custom domain is connected.

The owner-only requirement must also apply to the `/admin/` page itself. §9 explicitly restricts the admin APIs, while its middleware description gives `/admin/` the general member JWT and deny-list checks. Add the owner check to that route and test it with an ordinary member.

Cloudflare documents the relevant behaviour under [Pages Functions routing and fail open/closed](https://developers.cloudflare.com/pages/functions/routing/#fail-open--closed).

### AR-7 — high — §§8, 9, 10, 12 — Keep the D1 deny list, complete the authorization lifecycle

**The alternative to account-wide revocation is sound.** An application-side denial checked on every protected request can invalidate access to UnderGit without disturbing the owner's other Cloudflare applications. Restricting grants to individual emails also removes the domain-grant ambiguity.

The remaining problems are specific to the lifecycle.

#### Reapproval is ordered incorrectly

§9 currently says to remove the email from the deny list and then add it to the Access policy.

Suppose removal succeeded locally but the Access policy update failed, or the visitor still holds an unexpired JWT. Clearing the denial immediately restores server access even if the subsequent approval operation fails.

Require this order:

1. Add or confirm the individual email grant in the intended UnderGit Access policy.
2. Confirm that the policy operation succeeded.
3. Clear the D1 denial.
4. Report approval complete.

Keep the denial on any earlier failure. Make retries idempotent and prevent concurrent approval and removal from completing out of order for the same email.

#### Immediate denial requires a current database read

Specify that authorization uses a primary-consistent D1 read, without an application cache or an unconstrained replica read. A D1 error must deny access.

If D1 read replication is introduced, Cloudflare documents the [`first-primary` session option](https://developers.cloudflare.com/d1/best-practices/read-replication/) for starting from the latest database state.

Use the same canonical email representation for Access grants, JWT checks, owner checks and D1 keys.

#### The deployed test is still missing

§10 tests a failed removal and retry against mocks. The deployed matrix checks do not include removal of an already-authenticated member.

Require a deployed test with a separate approved test identity before opening:

- Sign in and establish a valid session.
- Remove that identity.
- Confirm the existing session is refused on its next protected request.
- Confirm denial persists while the policy update is pending or has failed.
- Verify retry and reapproval, including a failed reapproval.
- Confirm unrelated Access applications are unaffected.

State explicitly that denial controls future server access. An already-loaded browser application can still perform local work, including starting another scan using an available GitHub token. The current wording only acknowledges scans already running.

No account-wide revoke operation is necessary for this design.

### AR-14 — high — §§4, 5, 10 — The identity cache makes snapshots depend on previous scans

§5 sets a budget of 20 history pages and permits a later scan to reuse a previously established root when its walk reaches a known commit.

That violates the repository's deterministic-output requirement.

For example:

1. A commit has a first-parent history longer than the browser's budget.
2. A fresh browser scans it and records `repoId: null`.
3. Another browser has previously scanned an ancestor whose root was within budget.
4. Scanning the same commit in that browser reaches the cached ancestor and records a non-null `repoId`.

The two snapshots now differ beyond `scannedAt`. Their comparison compatibility can differ too.

The cache also needs to distinguish unrelated histories within one GitHub repository. A numeric repository ID alone cannot establish a single root for every branch.

**Change the architecture to require:**

- A deterministic identity budget independent of cache contents.
- Cache entries keyed by repository identity and immutable commit SHA, with enough information to enforce the same logical traversal budget on a cache hit.
- A cache that saves network work without changing whether the identity is considered established.
- Traversal exclusively along verified first-parent edges starting at the selected commit. A parentless commit elsewhere in a paginated merge history is insufficient.
- Cold-cache, warm-cache, merged-unrelated-history and multiple-root parity tests.

The simplest initial implementation is to omit root shortcuts and cache immutable history responses while charging the same logical page budget.

### AR-4 — medium — §§4, 5, 10 — Unknown browser identity conflicts with the snapshot contract

§5 says that exceeding the history budget records `repoId: null` with a limitation explaining that history was too long.

The current code cannot express that as written:

- `src/schema.ts` has a closed `Limitation.kind` enumeration with no history or identity limitation.
- `src/compare/compare.ts:compatibilityOf()` explains every null identity as a shallow clone.
- §4 permits browser parity differences only in `source.repoName` and `source.scannedAt`.

A full CLI clone and a browser scan past the history budget can legitimately disagree on `repoId`. The architecture currently requires both agreement and disagreement.

**Specify one consistent contract.**

My preference is:

- Keep the existing nullable `repoId`.
- Put the budget-specific explanation in browser metadata or the browser interface.
- Describe unknown identity accurately when displaying comparisons, including imported browser snapshots.
- Define the precise parity exception for a browser whose identity budget was exhausted.
- Require complete identity parity whenever both sources can establish the root.

If a new snapshot limitation kind is preferred, explicitly plan the required schema or ruleset version change, compatibility handling and corresponding adjustments to the golden baseline.

Preserve the existing CLI's behaviour deliberately. Changing its comparison explanation also affects byte-identical report goldens.

### AR-8 — medium — §§5, 10, 12 — GitHub failure classification remains incomplete

The distinction in §5 between secondary throttling with `Retry-After` and permission failures without rate headers is still insufficient.

GitHub documents secondary throttling responses without `Retry-After`. A permission-related `403` can also contain ordinary rate-limit headers with remaining capacity.

**Specify classification using status, available headers and a bounded inspection of GitHub's error response:**

- Primary exhaustion when the remaining allowance is zero, respecting the reset time.
- Secondary throttling when GitHub indicates it, including when `Retry-After` is absent or inaccessible to browser JavaScript.
- Permission or authentication failures when the response indicates those conditions, even with rate-limit headers present.
- Conservative handling of ambiguous failures, with bounded retries and no raw GitHub error text in telemetry.

Follow GitHub's documented minimum wait when secondary throttling provides no retry time. Include the remaining execution budget and cancellation in the decision to retry.

Add recorded cases for both missing-header secondary throttling and a permission failure with a positive remaining allowance.

Also reconcile §5's statement that all requests use `Authorization` with A0 and the plan's anonymous public-repository flow. Public scans without a token need an explicit request and budget contract.

Reference: [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit).

### AR-15 — medium — §§7, 8, 9, 10 — Specify how the hash-only viewer actually loads

The revised viewer describes a self-contained script file and stylesheet file, both authorized by CSP hashes.

That is still ambiguous as a browser implementation contract. An external file with a hashed filename does not satisfy a CSP hash source. External JavaScript authorization through CSP hashes requires matching integrity metadata. External stylesheets and fonts also need careful handling in an opaque-origin document.

The existing offline renderer in `src/report/page.ts` already demonstrates a simpler solution.

**Require a concrete build output:**

- Inline the production viewer's bundled script and stylesheet into its HTML.
- Generate CSP hashes from the exact final inline contents.
- Inline the viewer's fonts as data URLs, with `font-src data:`, or explicitly specify and test a working cross-origin font-serving policy.
- Apply the sandbox and hash policy through the actual HTML response headers.
- Ensure build-time transformations cannot change the contents after hashes are calculated.

An external-asset design is acceptable if its CSP, integrity and CORS requirements are fully specified and demonstrated.

Step C should assert that the viewer executes, its expected styles and fonts load, and there are no unexpected CSP violations or network requests.

See the [CSP specification's external JavaScript hash requirements](https://www.w3.org/TR/CSP3/#external-hash).

### AR-16 — medium — §§4, 5, 10 — Preserve Git filename semantics or fail explicitly

The architecture covers invalid UTF-8 in file contents, but it does not address invalid UTF-8 in Git **paths**.

`src/git.ts:decodePath()` deliberately handles Git's raw filename bytes. `src/analyse/files.ts:gatherCommit()` excludes unusable paths and records their representation as a limitation.

GitHub's tree API supplies JSON strings. That is a different input representation from `git ls-tree -z`.

**Suspected:** GitHub may reject, replace or otherwise transform filenames that cannot be represented faithfully through its JSON API. I did not confirm the behaviour against a real repository.

If two distinct Git paths collapse to the same browser string, the inventory, import resolution, skipped-file accounting and archive verification can all become incorrect.

**Require:**

- A step-B experiment covering invalid filename bytes, valid non-ASCII names and distinct Unicode normalization forms.
- Rejection of duplicate or ambiguous reconstructed paths before building the read plan.
- No implicit Unicode normalization or lossy filename conversion.
- Explicit failure for repositories whose inventory cannot be represented faithfully, unless a verified alternative transport recovers the original semantics.

The fake-GitHub parity tests should include these cases separately from invalid file contents.

### AR-12 — medium — §§2, 12 — Amend the network rule before implementing network use

The revised build sequence schedules the `AGENTS.md` amendment in E.

A0 already requires a real browser making GitHub requests. B implements those requests, and D integrates them. The repository's current rules classify any network call as P0.

Move the narrowly scoped amendment to A0, before the first network-dependent implementation or experiment.

It should explicitly preserve:

- The CLI's absolute offline rule.
- No execution of scanned repository code.
- Browser access only to the approved GitHub destinations and the specified UnderGit endpoints.
- Server access only to the approved Cloudflare services required for authentication and administration.
- Offline or mocked ordinary automated tests, with explicitly identified live acceptance checks.

This is a sequencing correction. The rest of the revised build order is appropriate.

## 3. What I checked and agree with

### Shared core and CLI parity

The extraction boundary is now credible. I checked it against `src/analyse/scan.ts`, `src/analyse/files.ts`, `src/analyse/imports.ts`, `src/git.ts`, `src/schema.ts`, the comparison code and the existing report implementation.

In particular, I agree with:

- Recording independent goldens before changing the implementation.
- Keeping working-tree gathering and filesystem safety in Node.
- Preserving skipped entries, unread hashes, outside-scope configuration and migration access.
- Testing BOM and invalid UTF-8 decoding explicitly.
- Pinning equivalent TypeScript parser implementations.
- Passing prepared rendering assets into the shared renderer.
- Maintaining compatibility exports for the existing tests.

The browser's 64 MB retained-content limit should remain an execution limit that aborts the scan. It must not silently substitute a different analysis budget, change the selected file set or change `configHash` for successful scans. That interpretation is consistent with the revised §5.

### GitHub transport

The authoritative tree and verified-archive design is correct. Missing, transformed and duplicate archive entries are handled appropriately by fetching the committed blobs or stopping.

I also agree with the decision to proceed with the blob route alone if the private archive redirect cannot be demonstrated safely in a real browser.

### Security and privacy

The following decisions should stand:

- Browser-only analysis.
- No silent introduction of a server relay.
- Memory-only GitHub tokens by default.
- A public, independently sandboxed viewer containing no private data.
- Text-only treatment of untrusted information in the parent application.
- Full schema validation and resource limits for imported snapshots.
- Explicit owner authorization and same-origin write checks.
- No production preview deployments.
- Individual email grants and an application-specific deny list.
- Strict usage-event validation and scheduled retention cleanup.
- Cloudflare metrics limited to what the account can actually provide.

The D1 solution is preferable for the stated removal requirement once the remaining lifecycle and consistency requirements are specified.

### Product scope and build order

The revised order follows D-18. The early feasibility check, viewer testing under its real security conditions, owner-only deployment through the audit and licence step, and later implementation of the portal are sensible.

The report remains snapshot-driven. The shared large-file rule, equal comparison thresholds, migration-only RLS disclosure and deferred AI layer are all consistent with the recorded decisions.

## 4. Review scope

I reviewed the revised architecture, both round-1 handoff and review documents, the public-site plan, decisions D-10 through D-18, repository instructions and the relevant existing implementation. I also checked the browser, GitHub and Cloudflare documentation relevant to the outstanding findings.

This was a read-only architecture review. I made no file changes, commits or deployments. I did not run the application test suite or use private repository credentials. Actual private-repository fetching, production CSP behaviour, Cloudflare account permissions and deployed authorization remain implementation acceptance checks.

The architecture is close to approval. I would retain the chosen stack and product direction. The outstanding high and medium findings need explicit answers before the architecture becomes the authority for the autonomous phase 6 build.

verdict=CHANGES