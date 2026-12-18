# Codex review 4: the built phase 6 code

You approved `docs/architecture.md` in review 3 (round 9). Phase 6 is now built to it, audited once
(`docs/audits/phase-6.md`, findings fixed at its end) and deployed to undergit.pages.dev.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

Review the code in the range `baa2434..HEAD` against `AGENTS.md`, `docs/architecture.md` (including its "As built"
notes, which record deliberate differences) and `docs/DECISIONS.md`. Look hardest for:

- anything from a scanned repository executed, or reaching HTML or the "Copy as a prompt" text unescaped;
- network calls outside AGENTS.md's "Network" list; the GitHub token leaking anywhere but api.github.com;
- the viewer's isolation and handshake; the middleware (hosts, paths, JWT, response matrix, fail-closed, caching);
- D1 membership, seats, the sign-in list rewrite, owner protection;
- secrets or private identifiers committed to this PUBLIC repository;
- privacy and terms text claiming anything the code doesn't do;
- tests that pass without checking what they claim;
- anything the audit missed or fixed wrongly.

Name each finding `CR-n` with severity (high, medium, low), file and line, a concrete failing scenario and the fix.
Then say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open, otherwise
`verdict=CHANGES`. Name the commit you read.
