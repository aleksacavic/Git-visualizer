# Codex review 6, round 18: the round-17 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 17 (`docs/reviews/codex-6/review-17.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-92 to BR-94. The fixes
are in `314d9ec`, answered in `docs/reviews/codex-6/answers-17.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 17: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-92 to BR-94, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. The sample generator and the isolation test now start Git at `gitBinary()`; the spawn guard
(`test/helpers/spawn-guard.ts`) follows dynamic imports and literal element access, reports shell and `exec` lines
not on its approved list, and now scans every test file and all of `src/` (one reviewed exception: `src/node/open.ts`);
the identity test spreads the caller's environment first. Check the residuals `answers-17.md` states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 17
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-95`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
