# Codex review 5 — round 5

**Commit reviewed:** `fce945b0c72088f29b1386d425b51f76ea4629f8`

**Scope:** Revised `docs/architecture.md` §24, the round-4 answers, D-25 and the existing implementation on which the design depends.

**Result:** Two round-4 findings are resolved. SR-24 is partly resolved. One new low-severity finding concerns the endpoint's acceptance tests.

| Open findings | High | Medium | Low |
|---|---:|---:|---:|
| From round 4 | 0 | 1 | 0 |
| New in round 5 | 0 | 0 | 1 |
| **Total** | **0** | **1** | **1** |

## 1. Round-4 findings

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| SR-23 | High | **Resolved** | The revised retention rules protect current and advance CPU reservations. S5 owns the cleanup change, S8 verifies its deployment, and the integration tests exercise the real retention and admission functions. |
| SR-24 | Medium | **Partly resolved** | The shared serialized-body limit and browser fallback address the original aggregate-size problem. The new individual 1,024-byte limits introduce another valid-selection rejection that the page's specified preflight and fallback do not cover. |
| SR-25 | Low | **Resolved** | S2 now owns verified `rootFolders`, the shared folder order and its serialization, together with the real-tree tests. S4 reuses them. |

### SR-23 — Retention of CPU reservations

**Resolved.**

The revised design addresses the independently deployed hourly Worker explicitly.

- The ordinary daily deletion excludes `server-cpu`.
- Period reservations have their own deletion condition.
- Advance reservations survive cleanup.
- Expired locks have a separate cleanup rule.
- S8 verifies the deployed hourly Worker's build before enabling admission.

The retention arithmetic is sufficient. A period lasting 31 days leaves at least 44 days between its end and 75 days from its start, exceeding the required 40 days.

The proposed integration tests cover the important regression cases, particularly a fully reserved period remaining unavailable after repeated cleanup.

### SR-24 — Request size and folder selection

**Partly resolved.**

**Severity:** Medium  
**Section:** §24.1 steps 1–2, §24.6 step 5, §24.8, §24.10  
**Code:** `src/core/analyse/gather.ts:40–59`, `src/core/schema.ts:10–14`

The shared 16,384-byte limit, exact UTF-8 measurement, independent middleware enforcement and explicit browser fallback resolve the original aggregate-size problem.

However, §24.1 also introduces two independent restrictions:

- `scope` must be at most 1,024 UTF-8 bytes.
- Each `leftOut` entry must be at most 1,024 UTF-8 bytes.

The page's specified check measures the complete serialized request. The fallback table covers exceeding `MAX_SCAN_REQUEST`. Neither explicitly covers a request that fits the aggregate limit but fails an individual field's byte limit.

The existing core permits repository paths up to 4,096 JavaScript string units. A valid browser selection can therefore exceed either new server restriction.

**Failing scenario**

1. A repository contains a nested folder constructed from six ordinary directory names of 180 ASCII characters each.
2. Its repository-relative folder path, including separators, occupies 1,086 bytes.
3. The visitor unticks that folder.
4. The complete request, including the token, occupies considerably less than 16,384 bytes.
5. The page's specified aggregate-size check passes.
6. The middleware's strict schema rejects the request because the individual exclusion exceeds 1,024 bytes.

The same problem applies to a long scope. Multi-byte names make it possible with substantially fewer visible characters.

The revised endpoint tests explicitly require rejection of overlong individual fields, but the corresponding page tests cover only the aggregate boundary.

**Fix**

- Have the page validate the complete proposed request against the shared request schema before sending, as well as measuring its serialized UTF-8 size.
- Apply the §24.8 selection-size explanation and browser fallback to individual path and scope violations too.
- Preserve the exact scope and exclusions when switching to browser mode.
- Add page and endpoint tests for individual fields of 1,023, 1,024 and 1,025 UTF-8 bytes while the complete request remains below `MAX_SCAN_REQUEST`.
- Include a multi-byte example and a long scope independently of the exclusion cases.

The proposed shared schema already provides the appropriate single owner for these restrictions. No further increase in the aggregate limit is necessary.

### SR-25 — Folder-order implementation sequence

**Resolved.**

S2 now introduces every facility needed by the browser's folder progress display, including the verified tree result and canonical serialization.

Its acceptance conditions exercise the real `readTree` implementation, including empty and truncated trees. S4 explicitly reuses that work.

This removes the previous dependency inversion and avoids a temporary second implementation of folder ordering.

## 2. New findings

### SR-26 — The endpoint test requires rejection of a missing `Content-Length` without specifying that rule

**Severity:** Low  
**Section:** §24.1 step 2, §24.10 endpoint tests, §24.11 S5  
**Code:** `src/server/body.ts:1–28`

The endpoint tests require a body without `Content-Length` to be refused before calling the binding.

The endpoint design specifies `readCapped` and strict schema validation. The existing `readCapped` deliberately accepts a missing `Content-Length` and enforces the limit while reading the stream.

```ts
const declared = request.headers.get("content-length");
if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > cap)) return null;
```

There is no separate requirement in §24.1 that `/api/scan` must receive a declared length.

**Failing scenario**

1. An authenticated request has the correct origin, application header, content type and a valid 500-byte JSON body.
2. The request has no `Content-Length`.
3. `readCapped` reads the stream, establishes that it is within the limit and returns its contents.
4. The schema accepts the request.
5. Admission succeeds and the binding is called.

That implementation follows the endpoint description but fails the stated acceptance test.

This is a specification inconsistency. The existing streaming enforcement still protects the body-size boundary.

**Fix**

Prefer retaining the existing `readCapped` contract and correcting §24.10 to distinguish these cases:

- A valid body without `Content-Length` is accepted.
- An oversized body without `Content-Length` is refused as soon as the streamed bytes exceed the cap.
- A body whose declared length understates its actual size is still bounded while reading.
- A declared length above the cap is refused before reading.

If a declared length is intentionally mandatory for this particular endpoint, specify that additional check in §24.1, including its refusal status, and establish that the deployed request path supplies it reliably.

## 3. What I checked and found sound

- **CPU budget and retention.** The conditional admission design, first-reservation check, advance reservation and revised cleanup rules work together coherently. The hourly Worker is now included in the deployment gate.
- **Concurrency.** The one-live-admission guarantee, ownership-specific release, retained locks after ambiguous termination and explicit residual-overlap qualification remain appropriate. Owner confirmation remains pending as intended.
- **Token handling.** Fixed POST destinations, redirect rejection, the binding boundary, credential-free codeload requests and fixed error messages preserve the intended credential boundary.
- **Redirect handling.** The exact origin restriction, repository-path check, single permitted archive redirect and refusal of subsequent redirects remain appropriate.
- **Archive handling.** The verified Git tree remains authoritative. Bounded metadata, exact path matching, blob verification, fallback, streamed discard and checking through gzip completion address the principal archive risks.
- **Folder exclusions.** Preserving existence information while withholding contents remains the correct approach for imports, Supabase functions and migration completeness.
- **Comparison and equivalence.** The generic configuration-difference reason, deliberate golden updates and separate configurable-transport and production-bundle suites remain appropriate.
- **Folder progress.** The verified root-folder order now has one owner and an achievable implementation sequence.
- **Resource acceptance.** S0 establishes feasibility, S5b measures the production implementation and S8 verifies deployment before activation. The distinction between enforced scanner CPU and estimated middleware CPU remains explicit.
- **Privacy and rollout.** The revised retention wording, default-off gate, disposable private-repository checks and owner-first activation are appropriate.
- **Repository network rules.** The proposed S0 amendment remains a prerequisite for the new live checks. Ordinary tests remain offline.

## 4. Recommendation

Retain the revised architecture and the corrected concurrency guarantee.

Complete SR-24 by applying the shared request schema to the page's preflight, including the individual UTF-8 field limits. Reconcile the missing-`Content-Length` acceptance test with the existing streaming reader.

Neither change requires architectural redesign. SR-24 is the remaining medium-severity issue preventing approval.

This was a read-only design review of commit `fce945b0c72088f29b1386d425b51f76ea4629f8`. I made no edits or commits, ran no tests and made no network calls. Cloudflare runtime behaviour, billing attribution, pricing, logging and private GitHub archive behaviour remain subject to the specified live checks.

verdict=CHANGES