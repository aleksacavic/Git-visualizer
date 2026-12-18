# Codex review 6, round 5: the round-4 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 4 (`docs/reviews/codex-6/review-4.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-34 to BR-45. The fixes
are in `036b2b9`, answered in `docs/reviews/codex-6/answers-4.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 and 4: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-34 to BR-45, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. Check the choices `answers-4.md` names: BR-34's anchored reader (`src/node/anchored.ts`) and its
stated limit (no `openat`, a swap-and-swap-back between check and open), and BR-40's extra 1360 px drawing switch and
the label sizes it claims. Then look for anything the fixes broke or introduced, in the same areas rounds 3 and 4
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-46`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
