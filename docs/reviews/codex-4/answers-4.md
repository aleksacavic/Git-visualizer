# Codex review 4: answers to round 4

Round 4 read `f4e57b7` and gave **verdict=APPROVE**: CR-12 resolved, no new findings, no high or medium open.

## CR-13 (low, partly): the duplicate-identity cases did not check the error body

Fixed. The `round2` loop in `test/admin.test.ts` now keeps each response and checks that its body is
`{ error: "seats_unknown" }`, alongside the `503` and the absence of grants. The single-page case checks the
body too. Before the fix, `answers-3.md` claimed this check existed for the five new cases, and it did not.

To show the assertion is live, I changed the expected body to `not_configured` for one run: the test failed (1 of 42),
then passed again once restored.

This closes Codex review 4. The fixes are merged into the working branch with the map rework.
