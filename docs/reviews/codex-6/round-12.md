# Codex review 6, round 12: the round-11 fixes (GPT-6.2-Sol, reasoning effort high, D-35)

Round 11 (`docs/reviews/codex-6/review-11.md`, GPT-6.2-Sol at high, `verdict=CHANGES`) found BR-76 to BR-78. The fixes
are in `fe6b567`, answered in `docs/reviews/codex-6/answers-11.md`. This round runs on GPT-6.2-Sol at reasoning effort
**high** (D-35). The scope is the same as rounds 3 to 11: the round-2 fixes and the landing page, font and top bar
about to go live.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

For each of BR-76 to BR-78, say whether it is resolved, partly resolved or not resolved, and whether its test really
fails without the fix. Check the choices `answers-11.md` names: BR-77's probe slot held until the refusal is classified
and admission closed before waiting lanes wake; BR-76 answered by documentation (requests already sent before any count
may each be refused; no new request after the first refusal is read) and a model that counts startup refusals; BR-78's
controlled Git configuration with the effective URL checked before any listing; and the residuals it states.
Then look for anything the fixes broke or introduced, in the same areas rounds 3 to 11
covered (`docs/reviews/codex-6/round-3.md`).

Continue the numbering from `BR-79`, each with severity (high, medium, low), file and line, a concrete failing scenario
and the fix. Say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open,
otherwise `verdict=CHANGES`. Name the commit you read.
