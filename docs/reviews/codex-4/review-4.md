# Codex review 4 — Round 4

**Commit reviewed:** `f4e57b71f09114a77300abf7691fe212aae0ec00`  
**Range:** `691ca2c..f4e57b7`  
**Previous findings:** 1 resolved, 1 partly resolved.  
**New findings:** None.

## Round-three findings

### CR-12 — Medium — Resolved

**Location:** `src/server/jwt.ts:82–100,116–131`, `test/server.test.ts:262–278`, `docs/architecture.md:1023–1029`

The implementation now enforces the signing-key lifetime at both relevant boundaries.

- `load()` rejects an expired response before installing it as the current key set.
- `key()` checks freshness against the current clock after awaiting a refresh, before returning a key.
- Both checks use the original refresh start time and the existing strict ten-minute freshness bound.

The regression genuinely reproduces the reported failure:

1. It populates the cache and advances to its expiry.
2. It starts a refresh while key-1 is still published.
3. The fake captures the published keys before holding its response.
4. It withdraws key-1 and advances beyond the refresh's own lifetime without starting another request.
5. It releases the response and requires the waiting request to receive `403`.
6. It checks that a subsequent refresh accepts the replacement key, that the fetch count reaches three and that key-1 remains refused.

The assertion is valid for an hour, so token expiry cannot explain the refusal. There is no intervening refresh to invoke the generation safeguard.

The test establishes the externally observable rejection and recovery behaviour. It does not independently distinguish an expired set that was never installed from one installed and subsequently rejected by the freshness checks. Source inspection confirms that the implementation rejects it before installation.

The architecture amendment accurately describes the fix.

### CR-13 — Low — Partly resolved

**Location:** `test/admin.test.ts:479–501`, `src/server/cloudflare.ts:149–166`

All five requested identity variations are present:

- Repeated ID with a distinct email across pages.
- Repeated email with a distinct ID across pages.
- Repeated canonical email with different casing and surrounding whitespace.
- Repeated ID within one page.
- Repeated email within one page.

The mutations preserve the other identity field and pagination metadata. They meaningfully separate duplicate-ID detection from duplicate-email detection.

The explanation in `answers-3.md` about removing both ID safeguards is correct. The final distinct-ID total independently catches repeated IDs even if the per-user duplicate-ID check is removed.

**What is missing:** The five new cases do not check `seats_unknown`, despite the answer explicitly claiming that each does.

The `round2` loop records only the case name, HTTP status and grant count:

```ts
seen.push([name, (await s.add(A)).status, s.grants().length]);
```

Its final assertion requires only `503` and zero grants. The preceding `cases` loop checks the response body, but the five new cases belong to `round2`.

**Failing scenario:** A regression causes a duplicate-user listing to return `503` with `{ error: "not_configured" }` instead of `{ error: "seats_unknown" }`. Both errors map to `503` in `src/server/admin.ts:48`. All five new regressions could still pass with no grants.

**Fix:** Retain the response in the `round2` loop and assert its parsed body equals `{ error: "seats_unknown" }` for every case, alongside the status and absence of grants.

The production identity safeguards are sound. The remaining issue concerns the precision of the regression assertions and the corresponding claim in `answers-3.md`.

## New findings

No new findings from CR-14 onwards.

## What I checked and found sound

- The delayed JWKS response can no longer supply an already-expired signing key.
- The freshness comparison rejects a set at exactly the maximum age.
- The existing refresh generation, in-flight sharing and throttling safeguards remain intact.
- The delayed-response regression uses a captured JWKS response and an independently valid signed assertion.
- The duplicate-identity cases isolate the intended fields and cover both within-page and across-page duplication.
- The duplicate-email implementation uses the shared canonicalisation function, including trimming and lowercasing.
- The complete multipage control still checks successful approval, distinct identities and the resulting seat count.
- The reviewed changes introduce no new repository-execution path, rendering path, network destination, token handling or apparent production credential.

## Review limits

This was a read-only source and test review of `f4e57b7`. I made no edits, commits, deployments or network calls. I did not run installation, builds, typechecking or tests. I inspected the regression logic against the implementation and previous revision without independently reproducing the reported failing-first or mutation-test runs.

CR-12 is resolved. CR-13 has a remaining low-severity assertion gap. No high- or medium-severity finding remains open.

verdict=APPROVE