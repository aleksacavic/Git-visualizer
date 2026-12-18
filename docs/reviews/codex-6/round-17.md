# Codex review 6, round 17: the round-16 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 16 (`docs/reviews/codex-6/review-16.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-88 to BR-91. The fixes
are in `a4781ab`, answered in `docs/reviews/codex-6/answers-16.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 16: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-88 to BR-91, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. All four are test-only: test Git now runs at the absolute path `gitBinary` finds; a fixture
names only its author (`identity`); the spawn mock starts nothing; and `test/helpers/spawn-guard.ts` reads each test
file's syntax to find any other place that starts Git. Check the residuals `answers-16.md` states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 16
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-92`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
