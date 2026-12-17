# Codex review 5 — round 6

**Commit reviewed:** `aa4f53410839fbd35f55832b99c2ecf924c5c69b`

**Scope:** Revised `docs/architecture.md` §24, round-5 answers, D-25 and the existing implementation supporting the design.

**Result:** Both round-5 findings are resolved. One new low-severity finding concerns the request-size test fixtures.

| Open findings | High | Medium | Low |
|---|---:|---:|---:|
| From round 5 | 0 | 0 | 0 |
| New in round 6 | 0 | 0 | 1 |
| **Total** | **0** | **0** | **1** |

## 1. Round-5 findings

| Finding | Severity | Status | Assessment |
|---|---|---|---|
| SR-24 | Medium | **Resolved** | The page now validates individual fields and aggregate request size before sending. Browser fallback preserves the exact selection. |
| SR-26 | Low | **Resolved** | The endpoint description and acceptance tests now agree with the existing streaming reader's contract. |

### SR-24 — Request size and folder selection

**Resolved.**

The revised design addresses both independent restrictions identified in round 5.

- One shared schema owns the individual UTF-8 field limits.
- The page validates the complete proposed request before sending.
- It separately measures the exact serialized body, including the token, against `MAX_SCAN_REQUEST`.
- The middleware independently enforces both restrictions.
- The failure messages distinguish an overlong exclusion, an overlong scope and an oversized request.
- Browser fallback preserves the exact scope and exclusions.

The acceptance tests now cover 1,023, 1,024 and 1,025 UTF-8 bytes for individual fields independently of the aggregate boundary, including multi-byte names.

S5 owns the shared schema and middleware enforcement. S6 owns the page's preflight and fallback. The implementation sequence is coherent.

SR-27 below concerns the construction of test inputs and does not reopen this design issue.

### SR-26 — Missing `Content-Length`

**Resolved.**

The revised §24.1 and §24.10 agree with `src/server/body.ts:1–28`.

| Request | Required behaviour |
|---|---|
| Valid body without `Content-Length` | Accepted through body validation |
| Oversized body without `Content-Length` | Refused while reading |
| Declared length understates an oversized body | Refused while reading |
| Declared length exceeds the cap | Refused before reading |
| Malformed declared length | Refused before reading |

The tests also require that rejected requests consume no admission and never reach the binding.

The existing `readCapped` implementation can remain unchanged.

## 2. New findings

### SR-27 — Request-size fixtures include an unusable path and reverse the multi-byte boundary condition

**Severity:** Low  
**Section:** §24.10, lines 2514–2526  
**Code:** `src/core/schema.ts:10–14`, `src/core/analyse/gather.ts:56–59`, `src/web/app/github.ts:147`

The revised acceptance tests require the page to send the valid under-limit and exact-limit bodies using fixtures that include a literal backslash in a folder path.

The existing `isRepoPath` rejects backslashes. The GitHub gatherer treats such paths as unusable. A literal backslash therefore makes a poor positive fixture for demonstrating that an otherwise valid selection passes the shared schema and reaches the endpoint.

The individual-field test also describes a four-byte character that would cross 1,024 **if counted in string units rather than bytes**. That condition is reversed. A four-byte Unicode scalar occupies two JavaScript UTF-16 string units. Counting string units underestimates its UTF-8 size.

**Failing scenario**

1. The aggregate-boundary fixture contains a folder name with a literal backslash.
2. The serialized request occupies exactly 16,384 bytes.
3. The shared schema applies the repository's existing path-validity rule.
4. The page rejects the request before sending.
5. The acceptance test expects the page to send it.

An implementer could incorrectly weaken path validation to satisfy the positive test.

Separately, the stated four-byte boundary condition cannot distinguish the intended faulty implementation in the direction described.

**Fix**

- Construct the three positive aggregate-boundary fixtures from usable repository paths. Quotes and permitted control characters provide JSON escaping without requiring a literal backslash.
- Keep literal backslashes in a separate path-validation test.
- Describe the four-byte case as a path that **exceeds 1,024 UTF-8 bytes while remaining within 1,024 JavaScript string units**.
- For example, use a valid nested path with 1,021 ASCII bytes, including separators, plus one four-byte Unicode scalar. The result occupies 1,025 UTF-8 bytes and 1,023 JavaScript string units.

This is a test-specification correction. The shared-schema design and its byte limits are sound.

## 3. What I checked and found sound

- **Request validation.** The page and middleware share the schema and aggregate limit, with independent server enforcement.
- **Selection preservation.** Browser fallback retains long scopes and exclusions without silently expanding the scan.
- **Streaming enforcement.** Missing or understated lengths cannot bypass the body cap.
- **Admission ordering.** Authentication, authorization, mode gating and request validation precede resource admission.
- **Token handling.** The revision preserves the fixed destination, redirect refusal, binding boundary and credential-free archive request.
- **Archive and equivalence design.** The revised request handling introduces no change to the verified-tree authority, archive validation, shared gathering rules or equivalence strategy.
- **Resource controls.** The previous CPU reservation, retention, admission and deployment safeguards remain intact.
- **Build order.** S5 and S6 now explicitly own the work required by both round-5 findings.
- **Owner decisions.** D-25 remains reflected in the design. The corrected concurrency guarantee still awaits the owner's confirmation as recorded in §24.12 and §14.

## 4. Recommendation

Approve the proposed architecture. Correct SR-27 when preparing the acceptance fixtures.

No high- or medium-severity finding remains open. Approval of the design does not establish Cloudflare runtime feasibility, cost compliance or production readiness. Those remain subject to the specified live checks and deployment gates.

This was a read-only design review of commit `aa4f53410839fbd35f55832b99c2ecf924c5c69b`. I made no edits or commits, ran no tests and made no network calls.

verdict=APPROVE