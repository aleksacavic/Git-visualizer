# Codex review 6, round 10: answers

The review: `docs/reviews/codex-6/review-10.md` (commit `3674981`, `verdict=CHANGES`: new BR-73 to BR-75). Every
finding is taken. BR-74 is a code fix, with replays that failed on the unfixed code. BR-73 is taken as the review asks:
the assumptions are stated and the model covers the two cases. The tracker gets no new rule. Its new tests pin
documented behaviour, and they pass on the parent's code. What fails first is the model's old rule, which counts these
refusals as failures (below). BR-75 is a test-only fix. It was checked by breaking each guard in turn under `strace`.
`docs/architecture.md` is updated in the same commit (§5 "Round 10", the failure classes of §5, and round 9's BR-71
note in "Codex review 6 round 9"). Nothing in `docs/04-v0.1-spec.md`, `design-system/README.md` or `README.md`
described what changed. No golden report changed, no dependency was added, and `src/web/build/sample-files.ts` is
unchanged.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-73. The first probe can exceed an exclusive quota | Yes: documentation and model coverage. The tracker is unchanged, with no new guessing. | `rate.ts`'s comments and `docs/architecture.md` §5 ("Round 10") now state two assumptions. **Carried counts:** the old hour's counts carry only if the newer hour starts with at least what the old had left, which holds when the limit is the same in both hours. Round 9 assumed that only *within* an hour. Below that, more than one request may be refused at once. **The probe is best effort:** it fits when the quota is the job's alone, the limit is unchanged and every request came after a count of the old hour. It may be refused when the newer hour's limit is lower. It may also be refused when requests started before any count have already spent the newer hour, their answers naming only its reset. Either way that is the one refusal: the probe, or a request still out that it overtook. It is read from its own 403, the scan stops with `rate-limit`, and nothing more is sent. | **The model** (`test/helpers/rate-model.ts`) now takes any number of requests, a new hour's limit (`nextLimit`) and a best-effort mode. In that mode one refusal is allowed once a probe has gone in the new hour. After it, nothing more may be sent and no other request may be refused. When the 403 carried its count and reset, the tracker must also admit nothing more. The new `test/github-rate-turn.test.ts` has two sweeps. The first is every interleaving of three requests, every form, all four openings, with the new limit changed (`[4,2,2] [4,3,3] [3,2,2] [6,3,4] [3,2,5]`: old limit, left, new limit): 9.2 million orders in about 23 s, four `it`s. The second is every interleaving of four requests started with no count in hand (openings "none" and "reset", three an hour, one or two left, the review's forms "dated" and "reset"): 13.8 million orders in about 32 s, four `it`s, none over 11 s. **Before:** under the model's old rule (no best effort), both sweeps fail. The limit sweep had 50,718 refused orders, for example `"4 an hour, then 2, 2 left (dated); dated, reset, dated; S0 S1 X P0 P1 D1 S2 D0 P2 D2": "request 2 reached GitHub with nothing left"`. The startup sweep had 84,960, for example `"3 an hour, 1 left (none); dated, reset, reset, reset; S0 P0 S1 S2 S3 D0 X P1 D1 P2 D2 P3 D3": "request 4 reached GitHub with nothing left"`. The parent's model couldn't express either case: it had a fixed limit and three requests. With best effort, none fails, and the refusals are asserted to be exercised. **The review's two cases through the real client:** C (limit dropping to two) and E (four startup requests) are each refused once with `rate-limit`. A further request is refused by the scan itself, and GitHub is not asked again. These pass on the parent's client, as the review found: they pin the documented behaviour. |
| BR-74. A 403 can display another response's reset time | Yes | `client.ts`: a rate-limit refusal from GitHub carries **its own** `x-ratelimit-reset` (`ownReset`). If an answer has already named a later hour, the refusal's hour is over and no wait is shown. If the 403 carries no reset, no wait is shown either. The scan's own refusals (`ensureAllowance` and admission "no") still show the reset last seen: they are not GitHub's answers. | `test/github-rate-replays.test.ts`, the review's replay. A's 403 (0 left, its own reset R) has its body held. B's success in the new hour reports three left with the new reset. Then A's body is released. The error must have no `resetAt`, and `describeFailure` must not say "comes back". Before: "expected '2030-03-17T18:46:40.000Z' to be null" (the new hour's end). A table of three refusals after an answer that named R: its own NEXT, its own R, and none (the message alone). Before: "{}: expected '2030-03-17T17:46:40.000Z' to be null" (R borrowed from the earlier answer). |
| BR-75. The transport regression can open a socket when its guard breaks | Yes: test only | `test/landing-sample-git.test.ts`: no test clones or lists a rewritten address any more. **Lookups only.** A user's rewrite to `https://127.0.0.1:9/` is only looked up, with `ls-remote --get-url`, which connects to nothing. This covers the plain Git, the fixture's isolated Git, and both readers. **Transport lists.** They are checked as values before Git is asked anything: `isolatedGit(…, "file")` is exactly `file`, and `gitEnv` and the HEAD check's new exported `headEnv` (`test/helpers/sample-git.ts`) are empty. **Enforcement.** It is shown only against local `file://` sources. The fixture's isolated Git with no transport refuses a local clone. Both readers, with a user's `protocol.file.allow=always`, refuse `ls-remote file://…`. `test/cli-git-offline.test.ts` already followed this pattern and is unchanged. **The fixture.** `partial()` checks its own address and transport list before it clones. If its isolation broke, it fails before Git connects. | Under `strace -f -e trace=connect`, after breaking guards on purpose. **Fixture and HEAD check broken:** `isolatedGit` reading the caller's HOME and allowing `file:https`, and `headEnv` allowing `file:https`. Five tests fail, with zero AF_INET connects. **Readers broken, value checks removed:** `gitEnv` and `headEnv` allowing `file:https`, with the value checks taken out, so Git really runs. The readers' test fails ("expected Git to fail": the local listing succeeded), with zero AF_INET connects. The fixed tests, unbroken, also made zero AF_INET connects. The parent's tests were not rerun with a broken guard, because that would open a socket (the review describes the attempt). |

## Notes

- **Checks run.**
  - `npm test` passes: 76 files and 909 tests, with the browser suites in Chromium and none skipped
    (`UNDERGIT_SKIP_BROWSER` unset). The known site-topbar flake did not appear.
  - `npm run typecheck` and `npm run build` pass.
- **The tracker.** Unchanged in behaviour: no new rule, no new guessing. `rate.ts` is 186 lines (178 before), all of
  them comments.
- **What the best-effort model checks, and what it doesn't.**
  - **It sweeps only new limits of at least what the old hour had left.** That is the stated assumption.
  - **Below that, more than one refusal is possible.** A quick run of `[4, 3, 1]` confirmed it, for example
    `"4 an hour, then 1, 3 left (dated); dated, dated, dated; S0 P0 D0 S1 S2 X P1 D1 P2 D2"`. A and B were admitted
    on the old count and B was refused, then C too. This is documented in §5 and `rate.ts`, and not swept.
  - **Undated 403s.** The tracker check after a refusal applies only to a 403 that carries its count and reset, as
    GitHub's do. An undated count is placed in the hour seen when its request started, which may be the old one.
  - **A 403 whose answer is lost** is a network failure to the client, as in the main sweep. A later probe then falls
    under round 9's probe exception.
  - **How the scan stops.** It stops on the error itself: the pool's halt aborts every lane's client (`github.ts`).
- **Earlier tests changed, and why.**
  - **`test/helpers/rate-model.ts`** now takes any number of requests, `nextLimit` and `bestEffort`. The opening's
    limit flag is `withLimit[n]` (it was `[3]`), and "a dated opening less the requests" uses `n`. The round-9 sweeps
    are unchanged and still pass.
  - **`test/landing-sample-git.test.ts`, round 9's BR-71 tests.**
    - The clone with a command-line rewrite to `https` is gone.
    - The readers' `ls-remote` against a rewritten address is gone.
    - The `unproxied` helper is gone, since nothing can connect.
    - Both tests are renamed to what they now show.
- **Residuals.**
  - **A limit that drops between hours below what the old hour had left.** Several requests admitted on the old
    counts may be refused at once. Each is read from its own 403, and the scan stops at the first. Stated, not
    prevented.
  - **The first probe after the turn** is best effort when the limit changes or startup traffic spent the new hour.
    It costs at most one refused request.
  - **HTTPS enforcement is shown as a value, not run.** Git's refusal of `https` under `GIT_ALLOW_PROTOCOL=file` is
    checked as the setting's value, and shown with `file` under an empty list. Running it would need an `https`
    address, which a broken guard would connect to.
  - Round 9's residuals stand.
- **Files over 400 lines.** None among the code and tests touched.
  - Production: `client.ts` 374, `rate.ts` 186.
  - Tests: `helpers/rate-model.ts` 283, `github-rate-turn.test.ts` 141, `github-rate-replays.test.ts` 267,
    `landing-sample-git.test.ts` 320, `helpers/sample-git.ts` 53.
- **For the owner.** Nothing needs a decision, and no DECISIONS entry was added. Worth knowing:
  - **The website's "allowance comes back at …"** now gives the refusing answer's own time. It is left out when that
    hour is already over.
  - **At the turn of the hour,** a scan can still be refused once by GitHub in two cases: GitHub changes the limit, or
    the scan's first requests (sent before any count) use up the new hour. It then stops, saying the hourly allowance
    is used up.
