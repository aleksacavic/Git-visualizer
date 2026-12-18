# Codex review 6, round 9: answers

The review: `docs/reviews/codex-6/review-9.md` (commit `8e46c61`, `verdict=CHANGES`: new BR-68 to BR-72). Every
finding is taken. Each fix has a test that failed on the unfixed code (the failure is named below) and passes after
it. `docs/architecture.md` (§5 "Round 9", the failure classes of §5, and "Codex review 6 round 9" after round 8's) is
updated in the same commit. Nothing in `docs/04-v0.1-spec.md`, `design-system/README.md` or `README.md` described what
changed. No golden report changed, no dependency was added, and `src/web/build/sample-files.ts` is unchanged
(`npm run sample:bundle` reports it so).

The rate tracker has moved through six rounds. This round removes round 8's estimate instead of adding to it. The
tracker now rests only on counts GitHub reported, plus one probe at a time.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-68. A late reply can discard the only known limit | Yes | `github/rate.ts`: round 8's **fresh hour** (the limit less the requests that may be in the newer hour) is gone, with `named` and `fresh()`. `x-ratelimit-limit` is shown and never counted on. In its place is a **probe**. An answer may name a reset newer than the hour of the counts kept, where one of those counts came with that hour's own reset (`stale`). In that case the old hour is over, and its counts say nothing of what the newer hour holds beyond them. Once they are spent and no count of the newer hour is in, `admit` says `"probe"`. One request at a time goes (`Shared.probe`), and its answer brings the newer hour's count. The order of the answers and the limit header no longer matter. | `test/github-rate-replays.test.ts`, the review's replay through the real client. Four an hour. A and B start before any count. A answers 0 with the old reset, with the limit or without it. B answers the new reset alone. GitHub then has three, and C must be sent, in both delivery orders. Before: three of the four cases failed with "expected 'rate-limit' to be 'sent'": B's answer first with the limit on A, and both orders without it. A's answer first with the limit passed before too, as the review says. `test/github-rate-orders.test.ts` now leaves the limit header out of answers one at a time. It also fails a refusal that a single probe could have unblocked. Before, after each of the four openings, for example: `"3 an hour, 1 left (dated); reset (no limit), reset (no limit), dropped; S0 X P0 D0 S1 P1 S2 D1 D2": "refused with a newer hour named and no count from it, GitHub having 1: a probe would have gone through"`. |
| BR-69. The fresh-hour estimate can override a measured count on a shared quota | Yes | The same change. Admission rests only on reported counts, each charged for every request that may have followed it (round 6's proof, with round 7's hour). The probe is the only request beyond them, and it goes only after an answer names a newer hour with no count yet. A 403 on a probe is read from its own answer (BR-70). `docs/architecture.md` §5 now states the guarantee and what it assumes (see the notes). | Real client, the review's case. Four an hour, three left in the old hour, so A and B start. The hour turns, and another client spends two. A reports one left (dated). B spends the last, and its answer is held. C must wait for B, then fail by the scan's own admission, with GitHub refusing nothing. Before: "expected [ 'r', 'a', 'b', 'c' ] to deeply equal [ 'r', 'a', 'b' ]" (C was sent at once, and GitHub refused it). The new `test/github-rate-shared.test.ts` is the order model with another client spending one request at any point ("O"). Before, for example: `"3 an hour, 2 left (dated); dated, dated, dated; S0 S1 X O P0 D0 S2 P1 D1 P2 D2": "request 2 reached GitHub with nothing left"`, after each opening. |
| BR-70. The old window's zero can turn a permission error into a rate-limit error | Yes | `github/client.ts` classifies a refusal from that answer alone. It is a rate limit when its own `x-ratelimit-remaining` is 0 or its message says "API rate limit exceeded". It is secondary throttling when the status is 429, or it carries `Retry-After` or the secondary-limit message. `rate.remaining` (shared state) is no longer read. A 403 with no sign of either is `permission` ("The token doesn't give access to this repository.", or without a token "GitHub refused access to this repository: a private repository needs a token."). Until now such a 403 got one retry and then `github-error`, unless its message named access. `errors.ts`'s comment says so. | Real client, the review's case. A reports 0 in the old hour. B's reset-only answer names a newer one. C is sent as the probe and gets a 403 saying "Resource not accessible by personal access token", with no rate headers. It must be `permission`. Before: "expected 'rate-limit' to be 'permission'". A table of five answers read from their own headers and text: before, `403 Forbidden {"x-ratelimit-remaining":"12"}` gave "expected 'github-error' to be 'permission'". |
| BR-71. The partial-clone test can use a network transport | Yes | The fixture's clone (`partial()` in `test/landing-sample-git.test.ts`) runs with `isolatedGit` (`test/helpers/sample-git.ts`). It sets HOME and XDG_CONFIG_HOME to an empty temporary folder, with `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_ALLOW_PROTOCOL=file`. Its other Git calls set `GIT_ALLOW_PROTOCOL` empty. Both offline readers, the generator's `gitEnv` and the test's HEAD check (`gitIn`), now set an empty `GIT_ALLOW_PROTOCOL`, which allows no transport and outranks every `protocol.*` setting. Beyond the finding, with the same cause: the command line's Git (`src/node/git.ts`) sets it too, and its comment "no transport at all" on `protocol.allow=never` is corrected. `docs/architecture.md`'s round-8 claim is corrected in the round-9 section. | A user's settings (global and XDG) rewrite `file://` to `https://127.0.0.1:9/` and allow every transport. A plain Git with them rewrites the address, a lookup only (`ls-remote --get-url`). The fixture's Git does not. The fixture still clones from its local source. A rewrite that reached its clone is refused ("transport 'https' not allowed"), and so is each reader's. No step connects. Before: the fixture's clone failed ("Command failed: git clone -q --filter=blob:none …"), because its source had been rewritten. That run had the proxy variables unset, so the attempt could reach only a closed loopback port. The generator gave "expected undefined to be ''". This check comes first, so an unfixed reader stops before it asks Git anything. The HEAD check gave "expected 'fatal: unable to access 'https://127…' to match /transport 'https' not allowed/" (loopback only). `test/cli-git-offline.test.ts`: the CLI's Git, with `-c protocol.file.allow=always`, must refuse `ls-remote file://…`. Before: "expected [Function] to throw an error" (it listed the other repository's refs, locally). A third test, the readers on a partial clone with the user's `protocol.file.allow=always`, passes on the parent here. This machine's Git (2.43.0) honours `GIT_NO_LAZY_FETCH`, a backport. It guards a Git that doesn't. |
| BR-72. The filesystem trap normalizes `..` before resolving symlinks | Yes | Test only (`test/helpers/sample-trap.ts`). The trap gives the system's realpath the path as written. A relative path is joined to the working folder without being normalised, so each symlink is resolved before any `..` after it, as `fs` would read it. Only then are the components matched. Lexical matching is unchanged. | Through the mocked `node:fs` (`readFileSync`, `fs.promises.readFile`) and `node:fs/promises` (`readFile`), with the trap on: `<temp>/alias/../sample-repo/README.md`, where `alias` points at `site/pages`. Before, 3 misses: "a symlink to a sibling folder, then ..: read" (each API read the file). |

## Notes

- **Checks run.** `npm test` passes: 75 files and 897 tests, with the browser suites in Chromium and none skipped. The
  known site-topbar flake did not appear in this run. `npm run typecheck` and `npm run build` pass, and
  `npm run sample:bundle` reports the module unchanged.
- **The rate tracker now.**
  - **The hour.** Round 7's one hour of counts stays as it was: best proof, lowest cap, lowest count, and a count's
    hour taken from its reset or from the reset seen when its request started.
  - **The flag.** One flag is added, `dated`: a count kept came with the hour's own reset.
  - **Admission.** `admit` says "yes" when the floor covers the request. It says "probe" when the floor doesn't, the
    hour is `stale`, and no probe is out. It says "wait" while any answer is out, and "no" otherwise.
  - **The check before the files.** `ensureAllowance` doesn't refuse on a stale hour's counts: the probe settles it.
  - **Size.** `rate.ts` is 178 lines (174 before).
- **The guarantee, stated honestly (docs/architecture.md §5, round 9).**
  - **What it assumes.** As since round 6, the quota is the job's alone while it runs (no other program using the
    token, no other client on the address without one), and GitHub's limit doesn't drop within an hour.
  - **What it guarantees.** Under those assumptions, GitHub never refuses a request the tracker admits, with two
    documented exceptions:
    - **The startup exception:** requests started before any count.
    - **The probe exception:** a probe sent after an earlier probe of the same hour came back without a count (its
      answer lost, or without rate headers). It may find the hour spent by that earlier probe.
  - **Why the first probe fits.** A count of the old hour bounds the job's requests after it, and so in the newer
    hour, below the limit.
  - **Why a count must be dated to start a probe.** A count without a reset may have been made in the newer hour.
    The first sweep, which let such counts start a probe, caught a probe GitHub refused:
    `"3 an hour, 1 left (reset); undated (no limit), undated, reset; S0 S1 S2 X P0 D0 P1 D1 P2 D2"`.
  - **With the quota shared.** Nothing can see another client's spending until a count made after it comes back.
    GitHub may then refuse a request admitted on an earlier count, or the probe. The scan stops with `rate-limit`,
    read from that refusal's own answer.
- **The exhaustive tests.** The model is now `test/helpers/rate-model.ts`.
  - **Speed.** It hands `observe` a stand-in for `Headers` with only `get`, because the real class's normalising was
    most of the time.
  - **The exclusive sweep** (`test/github-rate-orders.test.ts`) covers the same 11.0 million orders as round 8 (four
    openings, six allowances, six forms) in about 25 seconds.
    - **The limit header.** It is left out of answers independently. Each order runs with one of the sixteen ways to
      leave it out of the three answers and the opening, taken in turn. The test asserts that every form of the three
      answers met every way. A full product would be sixteen times the time, and the tracker no longer reads the
      limit.
    - **Probes.** Every probe must fit, except the probe exception above, which is skipped and counted (2,160
      orders, all after the dated opening).
    - **No refusal a probe could have unblocked.** The sweep checks this when everything is in: a dated count named the
      old hour, an answer named the new one, no count from the new hour came in, and GitHub has room. Each opening must
      exercise the probe more than 10,000 times.
  - **The shared sweep** (`test/github-rate-shared.test.ts`) covers 11.9 million orders in about 25 seconds: four
    openings, three allowances, the forms "dated", "undated" and "reset", and another client spending one request at
    any point.
    - **The excuse rule.** A refusal is excused only when that spending came after the arrival of a count of the
      newest hour the tracker held when the request started (the proof may rest on any of them), or when it hit a
      probe.
    - **The end checks.** The checks that compare the floor with GitHub's count at the end are skipped when the other
      client spent after such a count. The other checks hold.
    - **Coverage.** Each opening must excuse more than 100 refusals, so the spending does reach the checks.
  - **Both files** stay well under the 60-second limit per test, one `it` per opening.
- **Earlier tests changed, and why.**
  - `test/github-rate.test.ts` (BR-47): `leftOf` is 4,997 again, not 4,998. That is b's count less a, which may have
    followed it, as in rounds 6 and 7. Round 8's 4,998 was the limit, 5,000, less a and b: the estimate this round
    removes.
  - BR-57's replay: the fourth request now waits for C's answer, then is sent, as in round 7. Round 8 sent it before
    C's answer on the estimate (B's reset with the limit: four less A, B and C). On reported counts alone, B's count
    of 1 is charged for C, which may have followed it. C's count of 2 then covers D. It is still never refused, which
    was BR-57's point, and GitHub refuses nothing.
  - BR-60's replay: `ensureAllowance(2)` no longer throws "(1 requests)" after the newer reset alone. That hour's
    counts are stale, and refusing there would strand the scan before its files, which is BR-63's stranding at the
    check. BR-60's defence still holds: the floor stays 1, not 99 (`leftOf` is 1). `admit` lets one request through
    on the floor, then one probe, then says "wait" while it is out. All three are asserted.
  - Round 8's replays (BR-63 in both orders, BR-64) moved unchanged to `test/github-rate-replays.test.ts`, to keep
    files short. BR-63's title and note say that C now goes as the probe.
  - `test/github-rate-orders.test.ts` changed in three ways:
    - Round 8's "floor below what a fresh hour proves" is gone, with the estimate it checked. BR-69 shows the
      estimate is unsafe.
    - The refused-probe check on a dated opening stays. An admission is now "yes" or "probe".
    - Round 8's check "refused with the fresh hour or the opening proving room" becomes the probe check above.
  - `test/landing-sample-source.test.ts` (481 lines) is split. The trap, the build, the spellings, the module and
    BR-54 stay in it (159 lines). The generator's Git, its refusals and the partial-clone and replacement tests go to
    `test/landing-sample-git.test.ts` (307 lines). The shared helpers are `test/helpers/sample-trap.ts` and
    `test/helpers/sample-git.ts`. No test was removed. `partial()` moved out of its `describe` so that BR-71's tests
    can use it.
- **Residuals.**
  - **The probe exception** above. The refused probe's 403 carries a count of 0, and the scan stops with `rate-limit`.
  - **A shared quota.** GitHub may refuse a request admitted on a count made before another client spent, or the
    probe. This is the limit of the proof's assumption, now stated in §5 instead of left implied.
  - **Counts without a reset.** When every count kept at the turn of the hour came without a reset, there is no probe,
    and the scan can still be refused with the newer hour named. GitHub sends its three rate headers together, so
    this needs answers without `x-ratelimit-reset`. The undated-opening residual of round 8 stands as written there.
  - **The check before the files.** On a stale hour it no longer refuses. A scan whose probe brings a low count
    stops partway, by its own admission (never with a 403 for that reason).
  - **The trap.** It still sees only UnderGit's own modules' `node:fs` and `node:fs/promises`.
- **Files over 400 lines.** None among the code and tests touched. Production: `rate.ts` 178, `client.ts` 363,
  `sample-bundle.ts` 152, `git.ts` 296. Tests: `github-rate.test.ts` 283, `github-rate-replays.test.ts` 215,
  `github-rate-orders.test.ts` 88, `github-rate-shared.test.ts` 47, `helpers/rate-model.ts` 230,
  `landing-sample-source.test.ts` 159, `landing-sample-git.test.ts` 307.
- **For the owner.** Nothing needs a decision, and no DECISIONS entry was added. Worth knowing:
  - **The website no longer uses `x-ratelimit-limit`.** At the turn of the hour, once the old hour's counts are
    spent, it sends one request to learn the new hour's count. If another program spends the same token at that
    moment, GitHub may refuse that request. The scan then stops, saying the hourly allowance is used up.
  - **A 403 without a rate-limit sign is now a permission failure.** Until now it got one retry, then "GitHub
    answered with an error (403)", unless its message named access. Without a token, the message is "GitHub refused
    access to this repository: a private repository needs a token."
  - **The command line's Git** now sets an empty `GIT_ALLOW_PROTOCOL` as well. It is stricter, and changes nothing a
    scan reads.
