# Codex review 6, round 11: the round-10 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 10 (`docs/reviews/codex-6/review-10.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-73 to BR-75. The fixes
are in `4d3446b`, answered in `docs/reviews/codex-6/answers-10.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 10: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-73 to BR-75, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. Check the choices `answers-10.md` names: BR-73 is answered by documentation and model coverage
(the first probe after the turn of the hour is best effort, and old-hour counts assume an unchanged limit), with no
new tracker rule; BR-74's wait time taken from the refusal's own reset; BR-75's offline-only transport tests; and the
residuals it states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 10
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-76`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
