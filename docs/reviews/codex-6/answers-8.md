# Codex review 6, round 8: answers

The review: `docs/reviews/codex-6/review-8.md` (commit `5c33f56`, `verdict=CHANGES`: new BR-63 to BR-67). Every
finding is taken. Each fix has a test that failed on the unfixed code (the failure is named below) and passes after
it. `docs/architecture.md` (§5 "Round 8" and the round-2 test line, §9 "Codex review 6 round 8") is updated in the same
commit. Nothing in `docs/04-v0.1-spec.md`, `design-system/README.md` or `README.md` described what changed: the
command line's Git is unchanged, and the sample's workflow is the same. No golden report changed, no dependency was
added, and `src/web/build/sample-files.ts` is unchanged (`npm run sample:bundle` reports it so).

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-63. The old cap can strand a scan after a confirmed reset | Yes | `github/rate.ts`, a **fresh hour**: once answers have named two hours, the newer began while the job ran (an answer counted in the older came first), so GitHub started it with its limit and, the token being the job's alone (the proof's assumption since round 6), has counted in it only the job's requests. It holds at least `x-ratelimit-limit` less every request started but those whose answers named an older hour (`fresh`, from a count of answers by reset, `named`). That allowance joins the newer hour's proof, or opens the hour, as a count of it would, when none of its counts is in yet. Without a known limit, or before two hours are named, the evidence is short and the old hour's counts and cap stand (BR-60's answers carry no limit: its test is unchanged). | `test/github-rate.test.ts`, the review's replay through the real client in both orders: four an hour; the old hour has two left; A and B reach GitHub after the turn, A answering 3 without a reset, B the new reset without a count; with both in, GitHub has two, and the next request must be sent, GitHub refusing nothing. Before, in both orders: "expected 'rate-limit' to be 'sent'". `test/github-rate-orders.test.ts` now fails a floor below what a fresh hour proves once everything is in. Before: `"3 an hour, 2 left (dated); dated, dated, dated; S0 P0 S1 X P1 D1 S2 D0 P2 D2": "floor 0 below the 1 a fresh hour holds (GitHub has 1)"`, among others, after each of the four openings. |
| BR-64. A pending reply can reveal a new reset even when the old cap is zero | Yes | `admit` now **waits** whenever the floor doesn't cover a request and any answer is still out, and says "no" only when none is: the tracker has no clock, so any request out may have reached GitHub after the turn and its answer may open a fresh hour. The cap no longer decides between waiting and refusing (it still caps the floor). So a scan whose allowance is used up fails once the answers out are in, not at once. | Real client: A and B start before any count; A spends the old hour's last request and answers 0 (with the old reset); B reaches GitHub after the turn, its answer held; C must not be fetched until B's answer is in, then be sent. Before: "expected 'rate-limit' to be 'sent'". The exhaustive test now opens also with a reset alone and with no answer at all (the three may start before any count), with one left as well, and fails any refusal later turned into an admission, a newer reset seen or not (round 7 excused one after a newer reset). Before: `"3 an hour, 1 left (none); dated, dated, dated; S0 P0 S1 D0 X P1 D1 S2 P2 D2": "refused at once, then admitted once answers still out came in"`, and the same with the reset-alone opening. The **refused probe**, unchecked until now, is checked: once everything is in, a refusal must be one the answers can't disprove (neither the fresh hour nor a dated opening count less the three requests shows one left). With the fresh-hour floor check switched off, it alone fails the round-7 tracker: `"3 an hour, 2 left (dated); dated, dated, dated; S0 P0 S1 X P1 D1 S2 D0 P2 D2": "the probe refused with 1 proven (GitHub has 1)"`. |
| BR-65. Sample generation can fetch a missing blob from a partial clone | Yes | `src/web/build/sample-bundle.ts`: Git runs with the CLI's offline safeguards (`src/node/git.ts`): `GIT_NO_LAZY_FETCH=1`, `-c protocol.allow=never`, `GIT_PROTOCOL_FROM_USER=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_NO_REPLACE_OBJECTS=1` (beside `--no-replace-objects`) and `GIT_OPTIONAL_LOCKS=0`, after every caller's `GIT_*` is dropped. A tree or file the checkout doesn't hold is refused with Git's own reason: "The sample's file README.md isn't in this checkout (a partial clone?), and UnderGit never fetches it: fatal: …". The test's independent HEAD check (`gitIn`) has the same safeguards, written apart. | `test/landing-sample-source.test.ts`: a partial clone (`--filter=blob:none --no-checkout`) made over `file://` from a repository beside it (no network; its promisor remote would hand the blobs over), its two blobs missing. The generator must throw that message and the HEAD check must throw, and afterwards both blobs must still be missing (asked with lazy fetching off). Before, for each: "expected [Function] to throw an error" (each fetched the blobs from the promisor remote and read the sample). |
| BR-66. The independent HEAD check honors local replacement refs | Yes | The HEAD check runs Git with `--no-replace-objects` and `GIT_NO_REPLACE_OBJECTS=1` (the generator already had the first; it now has both). | A repository whose sample's `README.md` blob has a replacement ref to another blob (plain `git show` reads the replacement, checked in the test): the generator and the HEAD check must both read `# original`. Before: "expected '# replaced\n' to be '# original\n'" (the HEAD check). |
| BR-67. The filesystem trap matches path spelling instead of the target | Yes | Test only. The trap turns what a call is given into a path: a file URL with `fileURLToPath` (so `%2D` is a hyphen; one it can't convert, which `fs` refuses too, by its decoded path), a Buffer or other bytes as text, a string as it stands; resolves it against the working folder; splits on either separator; applies `.` and `..`; and compares components in any case, so it is caught wherever `site/sample-repo` appears. A path that reaches the folder through a symlink is caught by its real path too (the unmocked `realpathSync.native`, when the path exists). | Through the mocked `node:fs` (`readFileSync`, `fs.promises.readFile`) and `node:fs/promises` (`readFile`), with the trap on, eight spellings of the sample's `README.md` must each be refused by the trap: a file URL with `%2D`, a file URL, a Buffer, `site/./sample-repo/../sample-repo/`, `site/x/../sample-repo/`, a path relative to the working folder, backslashes, `Site/Sample-Repo`, and a symlink elsewhere to `site/`. Paths merely near the folder must pass. Before, 18 misses: the `%2D` URL, the `.`/`..` path and the symlink each **read the file** (3 APIs each), and the other three reached the real filesystem (ENOENT) instead of the trap. Also checked by hand: a temporary top-level read in `site.ts` of `new URL("../../../site/sample%2Drepo/README.md", import.meta.url)` fails the `buildPublicSite` test ("the build touched the sample's folder: readFileSync"); `site.ts` is unchanged. |

## Notes

- **Checks run.** `npm test` passes: 71 files, 882 tests, the browser suites in Chromium, none skipped. The known
  site-topbar flake did not appear in this run. `npm run typecheck` and `npm run build` pass. `npm run sample:bundle`
  reports the module unchanged.
- **The rate tracker, now.** Round 7's one hour of counts (best proof, lowest cap, lowest count), plus a count of
  answers by the reset they named. When two hours have been named and the limit is known, the newest hour's proof is at
  least the limit plus the requests whose answers named an older hour (the floor being a proof less the requests
  started). `rate.remaining` stays the lowest count of the hour; an hour opened by a reset alone shows the old hour's
  count until its own first count. A request waits while any answer is out, and fails at once only when none is.
  `rate.ts` is 174 lines (142 before).
- **The safety argument for the fresh hour.** GitHub's count in the newest hour is the limit less the requests counted
  in it. Under the proof's assumption (the token is this job's alone while it runs, and its limit doesn't drop), those
  are only this job's requests, and none whose answer named an older hour. So the count is at least the allowance; the
  exhaustive test checks it over every order (never a request GitHub refuses, never a burst it can't take). Without a
  limit header nothing changes from round 7.
- **Earlier tests changed.**
  - `test/github-rate.test.ts` (BR-47), "an old window's count without a reset… stays counted as one": `leftOf` is now
    4,998, not 4,997. b's answer names a newer hour than the first's, so the new hour holds 5,000 less the two requests
    that may be in it (a and b; a still charged, once). Round 7's 4,997 was b's count less a, charged as maybe after b.
  - The startup-exception test: after a count of 0, with the ten requests still out, `admit` is now "wait" (BR-64); once
    they end, "no".
  - BR-57's replay: the fourth request is now sent before C's answer, not after it. It is safe: GitHub has one left. B's
    reset with the limit shows a fresh hour holding four less A, B and C. The wait itself is pinned by BR-64's replay.
  - `test/github-job.test.ts` (BR-33, round 2), "still fails at once when the answers that are in already show the
    allowance can't cover the next request": the scan now waits for the seven answers held (it hasn't settled after
    300 ms and has sent nothing more), and once they are in (the same hour, none left) it fails by its own admission
    with "(0 requests) doesn't cover", having sent no further request. GitHub refuses nothing, as before.
  - The round-6 replay in `test/github-rate-orders.test.ts` (a token used elsewhere across the turn, no limit header)
    is unchanged and passes. It is why an hour that opens doesn't carry the old hour's proof: I tried that, and it sent
    the third request there.
- **The exhaustive test.** Four openings (a dated count, a count alone, a reset alone, none), six allowances (one left
  added) and every form and order: 11.0 million orders (2,759,070 per opening), in about 44 seconds on its own (one
  `it` per opening, 10 to 13 seconds each). A request started before any count that reaches GitHub with nothing left is the documented startup
  exception and skips the order. A floor below zero is compared as zero (both refuse).
- **Residuals.**
  - An undated *opening* count (no reset on the job's first answer) stands only until the first dated count replaces it
    (round 7, BR-58), and its proof goes with it. So after such an opening the tracker can refuse a probe the opening
    count would have allowed. For example: six an hour, five left (undated), then a dated count of two from a request
    that two others may have followed, while GitHub holds two. The exhaustive test's refused-probe check
    therefore uses the opening count only when it is dated (written in the test). GitHub sends the three rate headers
    together, so this needs an answer without a reset at the very start. Carrying the proof would fix it, but it fails
    the round-6 replay above.
  - Waiting while an answer is out means a scan whose allowance is used up fails only once the answers out are in. An
    answer that never comes is ended by Stop or by the time limit, which then reports the time limit instead.
  - The trap still sees only UnderGit's own modules' `node:fs` and `node:fs/promises`, as in round 7. It doesn't see a
    file descriptor opened elsewhere, or Vite and the other dependencies, which load their own copy. Its realpath check
    runs only on paths that exist.
  - `sample-bundle.ts` still lets Git read the user's global and system configuration files (round 7's note). The
    transport block, `GIT_NO_LAZY_FETCH` and the environment variables come after them and win.
- **Files over 400 lines.** None in production: `rate.ts` 174, `client.ts` 356, `sample-bundle.ts` 147. Test files:
  `test/landing-sample-source.test.ts` is 481 lines, `test/github-rate.test.ts` 355.
- **For the owner.** Nothing needs a decision, and no DECISIONS entry was added. Worth knowing:
  - The website now trusts `x-ratelimit-limit` at the turn of the hour: right after a reset it counts on the full
    hourly limit, less its own requests. That holds while no one else uses the token during the scan, which the
    tracker has always assumed. If another program spends the same token at that moment, GitHub may refuse a request
    (a 403, reported as the hourly allowance used up) rather than the scan stopping first.
  - A scan out of allowance now stops a few seconds later, once the requests it already sent have answered.
