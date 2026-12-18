# Codex review 6, round 16: the round-15 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 15 (`docs/reviews/codex-6/review-15.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-86 and BR-87. The fixes
are in `03c4040`, answered in `docs/reviews/codex-6/answers-15.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 15: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For BR-86 and BR-87, say whether each is resolved, partly resolved or not resolved, and whether its test really fails
without the fix. Both are test-only: every test Git on a fixture now goes through `fixtureGit` in
`test/helpers/repo.ts` with the shared fixture environment, a mocked `child_process` checks the environment it passes,
and a test rejects any other test file that starts Git directly. Check the residuals `answers-15.md` states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 15
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-88`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
