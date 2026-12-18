# Codex review 3, round 1: the phase 6 architecture

Run by Claude with the Codex CLI in the session's workspace, read-only, signed in with the owner's ChatGPT account (the GitHub route gives only Codex's quick code check: `docs/reviews/codex-1/result.md`). Saved verbatim below; the answers are in `docs/architecture.md` §15.

---

# Codex review 3 — Phase 6 architecture

**Commit reviewed:** `dd0ff0eaace1f55829cc35baf9e627ecb98e5555`  
**Branch:** `claude/brave-heisenberg-dyhhjm`  
**Document:** `docs/architecture.md`

The overall architecture is sound. I would keep the browser-only analysis, shared core, sandboxed report and Cloudflare Access approach. There are several gaps to close before this document becomes the authority to build phase 6 without further review.

## Findings

### AR-1 — high — §§7, 8, 9, 10 — The viewer's isolation guarantee is stronger than the browser provides

The opaque-origin sandbox protects the parent’s storage and token. It does **not** prohibit the frame from navigating itself. `connect-src 'none'` does not prohibit document navigation either.

The current offline renderer already acknowledges this limitation in `src/report/page.ts`.

There is a second problem. The parent can check `event.source === iframe.contentWindow`, but that window reference survives navigation. An opaque-origin recipient also requires a wildcard `targetOrigin` when sending messages. Checking the window and message shape alone is insufficient to establish that the recipient is still the intended viewer document.

Finally, `/viewer/` opened directly as a top-level page does not inherit the iframe's sandbox. It would share the application's origin and storage unless independently isolated.

**Change the architecture to require:**

- A response-level CSP `sandbox allow-scripts` on the viewer HTML, including direct visits.
- A narrowly scoped, hash-authorized viewer script and stylesheet, preferably self-contained. Include `base-uri 'none'`, `form-action 'none'`, `object-src 'none'` and an explicit font policy.
- A single-use communication channel, preferably `MessageChannel`, established with the initial viewer document before any repository data is delivered. Subsequent private data travels over that channel. Invalidate it on navigation or reload.
- The viewer checks the expected parent origin as well as its window. The parent accepts only the expected frame and protocol.
- No repository-controlled navigation targets. Keep escaping as the primary defence and state the limits of the sandbox accurately.
- Browser tests covering direct visits, frame navigation and replacement, forged ready/copy messages, and attempts to access parent storage or receive another snapshot after navigation.

Serving the viewer publicly is reasonable once these conditions hold.

See [MDN's iframe sandbox documentation](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe) and [postMessage security guidance](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage).

### AR-2 — high — §§4, 5, 10 — A GitHub archive is not necessarily the contents of the Git blobs

The proposed archive path assumes that the bytes extracted from the archive match the blob IDs supplied by the tree API.

That assumption is unsafe. Git archives can omit files through `export-ignore`, substitute content through `export-subst`, and GitHub can include actual Git LFS objects instead of their committed pointer files.

The CLI reads committed Git objects. An archive containing different bytes could produce different findings while recording the original blob hash. That would also undermine subsequent comparisons.

**Change the architecture to make Git trees and blobs authoritative.**

- Resolve the selected commit once to an immutable SHA and use it throughout the scan.
- Build the inventory and read plan from the tree.
- Treat an archive as an optional transport optimization.
- Verify every selected archive entry against its expected size and Git blob ID, including the Git blob header in the hash.
- Fetch missing or mismatched entries through the blob API, or fail the scan explicitly when that is impossible.
- Never infer that an absent archive entry means an absent committed file.
- Add parity tests for `export-ignore`, `export-subst`, LFS pointers, executable files, symlinks, submodules and duplicate archive paths.

The website does not need working-tree attribute processing. It does need to account for archive transformations.

References: [Git archive attributes](https://git-scm.com/docs/git-archive) and [GitHub's LFS archive settings](https://docs.github.com/en/repositories/working-with-files/managing-large-files/managing-git-lfs-objects-in-archives-of-your-repository).

### AR-3 — high — §§4, 10, 12 — The parity test cannot establish preservation of the existing CLI

After the split, the CLI and browser will use the same analysis implementation. They can agree perfectly while both have regressed.

The proposed exception for the entire `source` block also removes several important correctness checks.

The existing implementation has behaviours that are easy to lose in the split:

- `src/analyse/files.ts` records skipped entries, unread files and their hashes, outside-scope files and symlinks.
- `src/analyse/scan.ts` reads ancestor configuration and migrations outside the requested scope.
- `src/analyse/imports.ts` uses TypeScript's `parseConfigFileTextToJson`, syntax predicates and traversal APIs, beyond `createSourceFile`.
- `src/report/page.ts` reads assets and fonts from disk and creates CSP hashes.
- Replacing `Buffer` with `Uint8Array` changes decoding semantics unless explicitly handled. A default `TextDecoder`, for example, can remove a leading UTF-8 BOM.

**Change step A to establish an independent baseline before refactoring.**

1. Capture deterministic outputs from the current CLI using fixed dates and controlled repository identities.
2. Compare the refactored CLI against those outputs, including complete snapshots, offline reports and comparisons.
3. Cover commit, working-tree, scoped, sparse, filtered, binary, invalid UTF-8, BOM, size-limit and skipped-file cases.
4. Then compare browser results against the independently verified CLI.
5. Enumerate the exact permitted source-field differences.
6. Preserve the existing import paths through compatibility exports if the existing tests must literally remain unchanged.

Define the core input as the full gathered analysis contract, including skipped metadata, nullable contents, sizes, hashes and outside-scope access. A list of paths, IDs and byte arrays alone is insufficient.

Keep Node's asset loading in the Node adapter and pass prepared assets or rendering inputs into the shared renderer.

### AR-4 — high — §§4, 5, 6, 7 — Repository identity for comparison is undefined

`src/git.ts:repoIdOf()` uses the first-parent root commit as the repository identity. `src/compare/compare.ts:compatibilityOf()` uses that identity to distinguish incompatible repositories from compatible or uncertain comparisons.

GitHub's repository ID, full name, selected commit and tree SHA are all different concepts. The proposed `GitHubSource` does not define how it obtains the existing `repoId`.

This matters for comparing two commits, downloaded CLI snapshots, saved browser scans, forks, renamed repositories and unrelated histories.

**Specify the identity contract before the split.**

- Preserve the existing meaning of `source.repoId`.
- Use the first-parent root when it can be established within a defined budget. Otherwise record `null` and describe the uncertainty accurately.
- Keep GitHub's stable repository ID separately as browser storage metadata for grouping saved scans.
- Never use repository names or the selected commit SHA as substitutes for the existing root identity.
- Preserve meaningful `configHash`, scope, mode, commit SHA and analysis-version checks.
- Define the comparison behaviour when identity is unknown and test browser-to-browser and browser-to-CLI comparisons.

If identity semantics or the snapshot schema change deliberately, apply the repository's versioning rules.

### AR-5 — high — §§5, 8, 10 — The download caps do not bound memory or work

A 50 MB compressed archive can expand far beyond 50 MB. A 5,000-file tree can also contain an expensive number of directories or exceptionally large metadata. A worker keeps the interface responsive, but it does not establish a memory limit.

The CLI's current default aggregate read budget is 512 MiB. It cannot serve as the browser's effective memory budget.

**Specify separate, enforced limits for:**

- Network response bytes, including metadata and retries.
- Expanded archive bytes and individual entry sizes.
- Total decoded content retained for analysis.
- Tree entries, directory traversal, depth and request count.
- Parsing time and cancellation.

Enforce limits while streaming, before allocating based on declared sizes or buffering complete responses. Include base64 overhead and avoid unnecessary copies when transferring data between the worker and page.

For a truncated tree, walk by subtree SHA. If a nonrecursive response is itself incomplete, or the traversal exceeds its budget, fail explicitly. Never present a partial tree as a complete scan.

Test highly compressed inputs, oversized declarations, malformed archives, deeply nested trees and cancellation during download, decompression and analysis.

### AR-6 — high — §§8, 9, 10, 12 — Production and preview deployments need an explicit trust boundary

The document requires Access on every hostname, but it treats production, previews and the later custom domain as interchangeable.

They may have different Access applications, audiences, policies and deployment secrets. Cloudflare's Pages preview protection also has distinct configuration from production protection. A preview containing unreviewed code must never receive production administrative credentials or access to production D1.

**Require a deployment matrix covering:**

- Production `pages.dev`.
- Preview branch aliases and immutable deployment URLs.
- The eventual custom domain.
- Allowed hosts, Access issuer and audience, permitted paths, D1 bindings and available secrets for each environment.

Prefer disabling previews or giving them isolated test bindings and no production administrative token. Reject unknown hosts. Verify that middleware covers static gated pages, their equivalent path spellings and API routes, including direct asset routes that contain gated application code.

Use the assertion header supplied by Access, trusted team JWKS, algorithm pinning, audience membership, expiry and identity checks. Require a valid human email claim for member routes and reject unsupported identity types.

Add deployed tests for each hostname, missing assertions, cross-environment assertions, wrong issuer, absent email, expired tokens and signing-key rotation.

The deployed Access configuration is an acceptance criterion for step E. A fake JWT test alone cannot establish it.

References: [Pages preview deployments](https://developers.cloudflare.com/pages/configuration/preview-deployments/) and [Cloudflare JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

### AR-7 — high — §§8, 9, 10, 14 — Removal and revocation are underspecified

Removing an email from an Access allowlist does not by itself invalidate an already-issued JWT. The document correctly calls for revocation, but it does not specify failure handling, domain grants or the scope of the revocation operation.

Cloudflare's [revoke-user endpoint](https://developers.cloudflare.com/api/zero-trust/access/users/methods/revoke/) revokes that user's access across **all applications** in its scope. That could affect the owner's other applications.

**Change the architecture to specify:**

- The exact Access application, policy and revocation operations.
- The permissions required for each operation, verified against the owner's account before relying on them.
- How to avoid unintended revocation across unrelated applications, or obtain the owner's explicit decision if account-wide revocation is unavoidable.
- What happens when an email is also admitted through a domain grant.
- Fail-closed handling of partial policy updates and revocation failures, with a visible pending or failed state and retry.
- A local denial mechanism if immediate removal is promised before Access propagation completes.

Test removal using an existing authenticated browser session. Include a failed revocation attempt and a member still covered by a domain rule.

Document that removal cannot erase snapshots already saved on another person's device or prevent computation already running locally.

### AR-8 — medium — §§5, 9, 10, 12 — The browser fetch and rate-limit contract needs more detail

The direct GitHub REST approach is credible. GitHub explicitly supports cross-origin requests with `Authorization`. That does not establish that the archive redirect works end to end for private repositories.

A browser's manual cross-origin redirect response is opaque. The implementation cannot assume it can inspect `Location`, validate it and follow it manually. Automatic redirects also have credential-handling rules.

The current error handling is incomplete. A `403` carrying rate-limit headers does not necessarily mean the primary limit is exhausted. GitHub also uses secondary limits and `429` responses.

**Specify that step B must establish:**

- Actual browser behaviour for authenticated and anonymous requests, redirects, preflights and final archive responses.
- A strict destination allowlist enforced by the worker's own CSP and fetch logic. Never forward the GitHub token to an archive or arbitrary redirect host manually.
- A safe fallback to the blob API if archive delivery cannot be validated.
- Remaining-budget checks before large batches, with allowance for metadata, retries and the second comparison scan.
- Primary exhaustion, secondary throttling, permission failure, missing repository and transient errors as distinct outcomes.
- Bounded backoff respecting available reset information and `Retry-After` when exposed.

A dedicated worker needs its own response CSP. The application's document policy alone is insufficient to establish its network restrictions.

A repository containing 5,000 distinct selected blobs can exhaust a fresh 5,000-request allowance before the first scan finishes. Do not imply that every repository inside the file cap can be scanned with the blob strategy.

References: [GitHub CORS](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests) and [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

### AR-9 — medium — §§6, 8, 9, 10 — Usage validation must restrict values as well as field names

The proposed 1 KB cap and known-field check do not guarantee that repository names, paths, tokens or raw exception messages never enter the usage log. An unrestricted `errorKind` is enough to violate that promise.

**Specify a strict server-side schema:**

- `kind` and `errorKind` are closed enumerations.
- Counts, bytes and duration are finite, bounded, nonnegative integers.
- Unknown properties and invalid combinations are rejected.
- Email comes exclusively from the verified Access identity. Time comes from the server.
- Require the expected origin and JSON content type.
- Enforce body limits before parsing, including requests without `Content-Length`.
- Do not log raw bodies, rejected values, authorization headers or GitHub error messages.

Use atomic D1 operations for daily quotas and pending-request uniqueness. Test concurrent submissions and malicious values in otherwise valid fields.

The owner portal must render access notes, emails and stored error categories as escaped text.

### AR-10 — medium — §§8, 9, 10 — Retention and Cloudflare reporting promises are not yet supportable

Two separate issues:

1. Pruning old rows only when new rows are written means a quiet or abandoned site can keep personal information indefinitely.
2. The architecture promises 30 days of Access sign-ins. Cloudflare's [Zero Trust log retention documentation](https://developers.cloudflare.com/cloudflare-one/insights/logs/) lists 24 hours of Access logs on the Free plan.

**Change the architecture to:**

- Provide scheduled retention cleanup, or another enforceable expiry mechanism, independent of new submissions.
- State the actual retention period available on the owner's Cloudflare plan.
- Verify the analytics datasets, permissions, aggregation, available history and filtering by this application before promising specific portal numbers.
- Represent unavailable metrics as unavailable, never zero.

If 30-day sign-in history requires separate collection and storage, include that additional personal-data processing in the privacy notice and retention design before implementing it.

### AR-11 — medium — §§6, 7, 8, 10 — Imported snapshots and the application page need explicit untrusted-input handling

The architecture says repository text reaches only the viewer. The app itself must display repository names, branch names, commit information and saved-scan entries. Those values are untrusted too.

Imported `snapshot.json` files also bypass the scanner's normal construction path. A syntactically valid snapshot can still contain extremely large arrays, misleading text or expensive graph data.

**Require:**

- Size limits before reading imported snapshots.
- Validation against supported snapshot versions and the complete schema before saving, rendering or comparing.
- Explicit resource limits for imported graphs, arrays and strings.
- Text-only rendering of repository-derived information in the parent app, including errors, selectors and saved-scan lists.
- No repository names, tokens or selected private paths in application URLs, analytics, server logs or exception reporting.
- A bounded clipboard protocol initiated by an actual user action. Treat generated prompts as containing untrusted repository evidence.

Add hostile imported-snapshot and parent-page tests alongside the existing hostile repository fixture.

### AR-12 — medium — §§10, 12, 13 — Move two feasibility checks earlier and reconcile the opening order

The broad build order follows D-18. I would retain it with three adjustments.

- Run a small real-browser GitHub fetch experiment before committing to the full core refactor. A confirmed blob fallback is sufficient to proceed. The full implementation and measurements can remain in B.
- Build step C under its real sandbox, CSP and production-style asset-loading conditions. Waiting until E to discover that the viewer's modules, styles, fonts or clipboard interaction fail would put D at risk.
- Resolve the contradiction between §13's suggestion of manual invitations before F and D-18's requirement that the licence be added before anyone other than the owner receives access. Keep the deployment owner-only until the licence, audit and required privacy material are complete.

Also make the planned amendment to `AGENTS.md` an explicit build step. It must preserve the CLI's absolute offline rule while defining the website's limited, permitted network operations.

### AR-13 — low — §§4, 6, 7, 12 — Record the remaining implementation contracts

Several smaller ambiguities are worth settling now:

- Lock the TypeScript parser version and verify that the CLI and browser actually load equivalent parser implementations. The core uses more than `createSourceFile`.
- Define the fixed Node builtin list against an explicit supported Node baseline and test it.
- Make “Forget token” clear the active worker, in-memory state and remembered copy, including other open tabs where practical.
- Specify whether the 50-scan limit evicts the oldest scan or asks the visitor.
- Define how the parent URL fragment and viewer tabs synchronize without putting repository information in the URL.
- Reconcile the plan's per-item detail views, outside-services section and history with step C's acceptance criteria.

These need no new technology or product direction.

## What I checked and agree with

- **The shared core is feasible.** The existing commit-gathering and analysis separation provides a credible extraction point. Working-tree traversal, Git execution, filesystem safety and attribute handling belong in the Node adapter.
- **Commit scans can remain checkout-free.** The web source should reproduce committed blob semantics.
- **The existing HTML builder is a good foundation.** Its branded `Html` values, escaped interpolation and treatment of directional controls should be retained.
- **The opaque-origin viewer is a good defence in depth.** Its token-isolation property is useful once the navigation, direct-access and messaging details are corrected.
- **Direct GitHub REST fetching is the right default.** The blob API provides a viable fallback to archive delivery. There is no reason to introduce a server relay silently.
- **The token defaults are appropriate.** Memory-only by default and explicit opt-in persistence match D-18.
- **Cloudflare Access plus application-side JWT verification is appropriate.** Owner authorization, same-origin writes, limited administrative credentials and deployed checks are the right direction.
- **Client-reported usage is suitable for product insight.** Keeping it out of billing and security enforcement is correct.
- **The interactive report should remain snapshot-driven.** Reusing the large-file rule and applying the same threshold on both comparison sides is correct.
- **The phase ordering, deferred AI layer, AGPL decision and migration-only RLS disclosure agree with the owner's recorded decisions.**

I reviewed the architecture, public-site plan, decisions D-10 through D-18, repository instructions and relevant scanner, Git, import-resolution, comparison and report code. I also checked the relevant browser, GitHub and Cloudflare documentation.

This was a read-only architecture review. I did not change files, run the test suite, deploy anything or use private repository credentials. Real private-repository CORS behaviour, the owner's Cloudflare permissions and deployed Access behaviour remain implementation acceptance checks.

The main design can proceed once the high and medium findings above are resolved in the architecture. I do not recommend replacing the chosen stack or reopening the product strategy.

verdict=CHANGES