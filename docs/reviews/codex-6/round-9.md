# Codex review 6, round 9: the round-8 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 8 (`docs/reviews/codex-6/review-8.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-63 to BR-67. The fixes
are in `51acfe4`, answered in `docs/reviews/codex-6/answers-8.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 8: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-63 to BR-67, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. Check the choices `answers-8.md` names: the fresh-hour allowance from `x-ratelimit-limit` and its
trade-off when the token is used elsewhere at the turn of the hour, waiting instead of refusing while any reply is out,
the extended exhaustive order test, the earlier tests it changed and the residuals it states; and the offline Git
settings in `src/web/build/sample-bundle.ts`.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 8
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-68`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
