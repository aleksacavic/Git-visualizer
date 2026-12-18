# Codex review 7: server scan mode (design), again, on GPT-6.2-Sol at reasoning effort high (D-35)

Review 5 approved the server scan mode's design (`docs/architecture.md` §24) in six rounds. Every one of those rounds
ran at Codex's default reasoning effort ("low"). The owner asked for one more, deeper review before anything of it
is built (2026-12-17); it runs on GPT-6.2-Sol at reasoning effort **high** (D-35). Treat this as a fresh, independent review: don't rely on review 5's verdicts
(`docs/reviews/codex-5/`), though you may read them.

Since review 5, the design has changed in these places:
- §24.4.1: S0's live measurements.
- D-27: the accepted rare overlap of an old and a new scan.
- D-30: the $2 Workers spending limit is kept.
- D-32, the leaner analysis: built, with new memory measurements in §24.4.1 "D-32" and architecture §4 "As built for
  D-32".
- §24.12: the owner's steps still open.

The browser mode it builds on is built and live (D-24, D-28, and Codex review 6 of the built code).

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

Review §24 against `AGENTS.md`, `docs/04-v0.1-spec.md`, the rest of `docs/architecture.md`, `docs/DECISIONS.md` and
the code it builds on (`src/core`, `src/web/app/github.ts` and `src/web/app/github/`, `src/server`,
`functions/_middleware.ts`, `worker/`). Look hardest for:

- the GitHub token or the codeload address leaking (logs, errors, D1, responses, redirects to other hosts);
- SSRF through the archive redirect; tar and gzip bombs; path traversal, links, duplicate or odd names in the tar;
- a server snapshot that could differ from the browser's for the same commit and folders, and whether the planned
  equivalence test really proves it;
- the gating of `POST /api/scan` and the service binding; caps, rate limits, the CPU budget and the owner's $2
  Cloudflare limit (which, when reached, stops every Worker on the account, the website included);
- memory: whether the measured headroom (§24.4.1 "D-32": 79 to 93 MB of 128 MB for the owner-like case, before the
  archive reader's buffers) really holds, what the starting caps should be, and what happens at the edge;
- Cloudflare limits the design assumes (CPU, memory, subrequests, `cpu_ms`, frozen `Date.now()` during synchronous
  work) and whether the remaining S0 checks measure the right things;
- concurrency, cancellation and the lock (D-27), and billing across the period boundary;
- privacy and landing text that would claim anything the design doesn't do;
- anything missing from the build order (§24.11) or the tests (§24.10).

Name each finding `SD-n` with severity (high, medium, low), section, a concrete failing scenario and the fix. Then say
what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open, otherwise
`verdict=CHANGES`. Name the commit you read.
