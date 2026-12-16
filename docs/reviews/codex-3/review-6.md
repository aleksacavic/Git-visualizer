# Codex review 3, round 6 (verbatim)

Run with the Codex CLI on 2026-12-16. The answers are in `docs/architecture.md` §20.

---

# Codex review 3 — Phase 6 architecture, round 6

**Commit reviewed** `b3840d15c5b0d36438b313c6cbfcf6d245e8dc48`  
**Branch** `claude/brave-heisenberg-dyhhjm`  
**Document** `docs/architecture.md`

Three of the four outstanding findings are resolved. The move to D1-only authorization eliminates the synchronization problems from earlier rounds. One contradictory viewer acceptance test remains, and the new sign-in policy introduces a Cloudflare account capacity risk that needs addressing before deployment.

## 1. Findings from round 5

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| AR-1 | High | partly | §7 now defines initial document trust correctly. §10 still contains an acceptance test that contradicts that definition. |
| AR-7 | High | resolved | D1 is the sole membership authority. There are no outstanding external membership writes that can restore obsolete grants. |
| AR-21 | Medium | resolved | Approval and removal are single D1 transactions. Neither depends on a later settlement invocation. |
| AR-22 | Medium | resolved | Removing synchronization leases and fences eliminates the expiration and fence-reuse problems. |

## 2. Remaining and new findings

### AR-1 — high — §§7, 10, 19 — The contradictory early-replacement acceptance test remains

The revised §7 correctly distinguishes the two guarantees involved in viewer initialization.

- The serving contract establishes trust in the first document.
- The handshake establishes a channel with one document and prevents an established channel from passing to a later document.

I agree with allowing a trusted replacement that interrupts the original navigation and completes the first valid initialization to receive the snapshot.

The new §10 tests for production-equivalent serving restrictions and replacement after initialization are appropriate.

However, §10 still contains this earlier test:

> replaced before the handshake, during it, and after the first snapshot: the replacement never gets a port or data;

That requirement directly contradicts §7.

Consider a replacement that interrupts the original navigation before either a hello or a `load` has been observed. The replacement is another copy of the trusted viewer, sends the first valid hello with the expected challenge and produces the first `load`.

Section 7 explicitly permits that document to receive data. Section 10 still requires that it never receive data.

Section 19 says the contradictory test was removed. It was retained alongside the new tests.

**Change the architecture to require:**

- Delete the quoted blanket replacement test.
- Test that a trusted viewer replacement which completes the first valid initialization can receive the snapshot.
- Retain the test that production-equivalent serving restrictions prevent an untrusted document from occupying the permitted viewer location.
- Retain the test that a replacement after initialization never receives the established channel or its data.
- Retain invalidation on additional loads and duplicate hellos.

The revised §7 protocol can stay.

I have not established a production data leak. The outstanding issue is a contradictory security acceptance criterion that prevents the implementation from satisfying the architecture as written.

### AR-23 — high — §§8, 9, 10, 12 — Unrestricted Access authentication can consume the owner's shared Zero Trust seats

The new §9 policy allows anyone who proves control of an email address to authenticate to the UnderGit Access application.

D1 then decides whether that person may use UnderGit.

This is a sound application authorization boundary, but it has an account-level consequence that the architecture does not address.

Cloudflare documents that users who authenticate to an application consume active Zero Trust seats. It also documents that removing a user from the account invalidates their active Access sessions and affects their Gateway devices. See [Cloudflare Zero Trust FAQ — How are active seats measured?](https://developers.cloudflare.com/cloudflare-one/faq/getting-started-faq/).

The public-site plan assumes the Free plan's 50-user allowance.

Consider the following sequence:

1. UnderGit opens its public landing page.
2. Unapproved visitors follow the sign-in link.
3. Each authenticates successfully with a different email address.
4. Cloudflare counts those authenticated identities against the owner's account.
5. UnderGit's middleware correctly refuses every one of them because none has an active D1 grant.

The application's authorization checks have worked throughout. The account can nevertheless accumulate seats consumed by people the owner never approved.

The same problem applies to removed members who authenticate again.

Neither the request-access form's rate limits nor Cloudflare's protection against repeated one-time-code requests establishes a bound on the number of distinct identities that can successfully authenticate.

This matters particularly because UnderGit shares the owner's Cloudflare account with other applications. The architecture explicitly intends to avoid affecting those applications.

**Suspected:** I have not confirmed the precise behavior of this particular account when its seat allowance is exhausted, including whether additional identities are refused or the account enters another over-limit state. The documented seat-consumption mechanism is sufficient to establish the capacity risk.

**Change the architecture to require:**

- Establish the owner's available Zero Trust seats and the applicable behavior at the plan limit before enabling unrestricted authentication.
- Prevent arbitrary unapproved identities from consuming an unbounded share of the owner's account allowance.
- Specify how the solution preserves the owner's other Access applications and avoids account-wide user removal as routine UnderGit cleanup.
- Include a deployed check with an unapproved identity that verifies the account-level consequences of signing in, in addition to checking the application's refusal.
- State how seat capacity is monitored and what happens when capacity is unavailable.

Possible solutions include an admission restriction before successful Access authentication, a separate account with an explicitly accepted capacity model, or another authentication arrangement that preserves the owner's requirements.

If an Access allowlist is reintroduced as an admission filter, I would retain D1 as the authoritative application authorization check. The architecture should distinguish that filter's availability and capacity responsibilities from D1's security responsibilities. A stale Access entry must never grant UnderGit access by itself.

I would not bring back the earlier claim that an external Access policy and D1 can be kept exactly synchronized without an established external ordering guarantee.

### AR-24 — medium — §§8, 9, 10 — The unapproved response conflicts with owner-only and API response requirements

Section 9 says that anyone who signs in without an active grant sees the “You haven't been approved yet” page with the request-access form.

It also requires:

- `/admin` and its assets to return 404 to anyone other than the owner;
- `/api/admin/*` to be owner-only;
- the middleware to perform the D1 approval check before the additional owner check.

Section 8 likewise requires owner APIs to return 404 to everyone except the owner. Section 10 tests both the general unapproved page and the owner-only 404 behavior.

An authenticated, unapproved visitor requesting `/admin/` satisfies both rules.

A straightforward implementation following the middleware order returns the approval page before reaching the owner check. The same ambiguity applies to `/api/admin/*`.

There is also no specified distinction between an unapproved top-level page navigation and an API, script or worker request. An already-open application whose membership has just been removed needs a predictable refusal when it next calls an API.

**Change the architecture to specify a response matrix.** For example:

| Request | Authenticated, unapproved or removed | Approved non-owner | Owner |
|---|---|---|---|
| `/app/` document navigation | 403 approval page | Allowed | Allowed |
| `/app/` protected assets and worker | 403, no application content | Allowed | Allowed |
| `/api/me`, `/api/usage` | 403, bounded JSON error | Allowed | Allowed |
| `/admin/` and assets | 404 | 404 | Allowed |
| `/api/admin/*` | 404 | 404 | Allowed |

The precise non-admin refusal format is an implementation choice. The important requirements are that owner-only behavior takes precedence, protected assets never accompany a refusal, and API callers can recognize an authorization failure.

Add tests for the same paths with no grant, a removed grant, an active non-owner grant and the owner. Include the next API request from an already-open app after removal.

This is primarily a correctness and acceptance-test issue. The current wording does not establish that protected data would be disclosed.

### AR-25 — low — §§1, 9, 14 and the public-site plan — The older membership and permission descriptions are now stale

The architecture explicitly takes precedence over `docs/06-public-site-plan.md`, so the implementation direction is clear.

However, the public-site plan still describes:

- an email allowlist maintained in Cloudflare Access;
- approval adding an email to that allowlist;
- an API token with Access policy edit permission.

The new architecture deliberately removes all three.

The distinction is important because someone following the older provisioning instructions could create a credential with unnecessary write privileges or configure an incompatible sign-in policy.

**Change the documentation to:**

- Mark those parts of the public-site plan as superseded or update them to describe the final membership arrangement.
- Keep the required Cloudflare permissions consistent with §9.
- Distinguish successful authentication from approval to use UnderGit in the portal and privacy wording.

The historical review-response sections can remain as records of earlier designs, provided the operative instructions are unambiguous.

## 3. Assessment of D1-only authorization

**D1-only application authorization behind Access authentication is sound for this site**, subject to the deployment controls already specified and the account-capacity issue in AR-23.

I support the following design.

### Authentication and authorization

Cloudflare Access establishes a verified email identity. UnderGit validates the assertion itself, including its signature, issuer, audience and expiration.

The middleware then makes the membership decision on every protected request, using the canonical identity and current D1 state.

This satisfies the owner's requirement that only approved people can use the application. That requirement does not inherently require Cloudflare Access itself to hold the authoritative member list.

The distinction between establishing an identity and granting application access should remain explicit.

### Approval and removal

Single, version-checked D1 transactions are a substantial improvement.

Approval becomes effective when the transaction commits. Removal becomes effective for subsequent authorization checks when the removal transaction commits.

There is no external grant mutation to reorder, no observation interval, no reconciliation lease and no pending state whose completion depends on the portal remaining open.

The existing requirement to read the primary database and refuse requests on a D1 failure is appropriate.

An existing Access session does not override a removed grant.

### Owner protection

The owner's canonical email remains an infrastructure-controlled identity.

I agree with:

- allowing the verified owner without depending on a D1 grant;
- refusing membership mutations targeting the owner;
- applying canonicalization consistently;
- preventing a stray `removed` row from locking out the owner;
- retaining separate owner checks on administration pages, assets and APIs.

AR-20 remains resolved.

### Retention

Deleting a removed grant after 90 days is compatible with the new authorization model. A missing row and a removed row both deny access.

The daily retention Worker is sufficient for the stated cleanup responsibility. The hourly policy reconciler is no longer necessary.

### Limits of removal

The disclosure about an already-loaded browser application remains accurate and important.

UnderGit can refuse subsequent requests to its server. It cannot erase locally saved snapshots or revoke a GitHub token held independently by the visitor's browser.

The portal should continue to describe removal in those terms.

### Least privilege

Removing Access policy write permission from `CF_API_TOKEN` is a meaningful improvement.

The owner portal can continue to use narrowly scoped read permissions for available analytics and sign-in records. The application no longer needs a credential capable of changing its own authentication policy.

## 4. Previously resolved findings

I checked the revision against the eighteen findings resolved before this round.

| Finding | Status | Assessment |
|---|---|---|
| AR-2 | resolved | Immutable commit selection, authoritative Git trees and archive blob verification remain intact. |
| AR-3 | resolved | Independent pre-refactor goldens, compatibility exports and browser parity requirements remain intact. |
| AR-4 | resolved | Nullable repository identity and neutral comparison wording remain intact. |
| AR-5 | resolved | Separate streaming, expansion, retained-content, traversal, request and time budgets remain specified. |
| AR-6 | resolved | Host restrictions, fail-closed Functions routing, protected assets and deployed checks remain required. |
| AR-8 | resolved | GitHub error classification, bounded inspection, retries and anonymous request planning remain intact. |
| AR-9 | resolved | Closed usage values, streamed body limits, server-derived identity and atomic counters remain appropriate. |
| AR-10 | resolved | Scheduled retention and capability checks for Cloudflare analytics remain present. |
| AR-11 | resolved | Parent-page text handling, imported-snapshot validation and restricted clipboard messages remain specified. |
| AR-12 | resolved | The repository rule amendment precedes live experiments, and the owner-only opening sequence remains specified. |
| AR-13 | resolved | Parser compatibility, builtin definitions, token clearing, saved-scan limits and interface scope remain covered. |
| AR-14 | resolved | The fixed logical identity traversal budget remains independent of earlier scans. |
| AR-15 | resolved | The self-contained viewer, final-content CSP hashes, inline assets, data fonts and loading checks remain intact. |
| AR-16 | resolved | Git tree reconstruction and filename identity verification remain required. |
| AR-17 | resolved | Repository history remains transient, without a persistent private metadata cache. |
| AR-18 | resolved | Anonymous A0 checks and authenticated B checks remain correctly sequenced. |
| AR-19 | resolved | Committed goldens remain restricted to public fixtures and synthetic regression cases. |
| AR-20 | resolved | Canonical owner protection survives the removal of policy synchronization and no longer depends on a grant row. |

I found no regression requiring these eighteen findings to be reopened.

## 5. What I checked and agree with

The substantive changes since `a6fc37ba722fffc72a600af086bbd91751524191` are concentrated in viewer trust, application authorization, membership storage, retention, Cloudflare permissions and their acceptance tests.

I agree with retaining:

- the shared analysis core and independent command-line parity baseline;
- browser-side GitHub acquisition and analysis;
- immutable commit selection and bounded repository processing;
- the opaque, self-contained viewer and its viewer-created messaging channel;
- production-equivalent viewer testing before the complete application is built;
- primary-consistent, fail-closed application authorization;
- version-checked membership transactions;
- owner-only administration;
- the daily retention Worker;
- the audit, licence and privacy requirements before opening the application to other people.

The proposed build order remains appropriate, with one qualification. The Access seat and admission decision in AR-23 belongs before enabling the proposed authentication policy in step E. It should not wait until the owner portal is built in step F.

## 6. Review scope

This was a read-only architecture review at commit `b3840d15c5b0d36438b313c6cbfcf6d245e8dc48`, including the revision from round 5, earlier findings, relevant product decisions and implementation boundaries.

I consulted Cloudflare's published seat-accounting documentation. I did not inspect the owner's Cloudflare account, exercise a live Access application, use private credentials or verify actual deployment behavior.

I made no file changes, commits or deployments. I did not run the application test suite. The outstanding findings concern the written architecture, account-level assumptions and acceptance criteria.

The synchronization redesign resolves the principal membership correctness issues from earlier rounds. I would retain D1 as the sole application authorization authority. Approval remains blocked by the contradictory viewer test, the unrestricted sign-in capacity risk and the inconsistent refusal behavior.

verdict=CHANGES