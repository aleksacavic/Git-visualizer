# Codex review 6, round 8: the round-7 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 7 (`docs/reviews/codex-6/review-7.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-57 to BR-62. The fixes
are in `adc539a`, answered in `docs/reviews/codex-6/answers-7.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 7: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-57 to BR-62, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. Check the choices `answers-7.md` names: the simplified rate tracker (`src/web/app/github/rate.ts`):
which hour a count belongs to, the wait-or-refuse rule, the optimistic startup exception, the changed BR-18 test and the
extended exhaustive test; and BR-59's git environment clean-up in `src/web/build/sample-bundle.ts`, with the residuals
it states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 7
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-63`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
