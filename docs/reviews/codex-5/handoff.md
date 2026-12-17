# Codex review 5: server scan mode (design)

The owner asked for a second way to scan: on the server, faster, beside today's browser scan. It is designed, not
built, in `docs/architecture.md` §24 "Server scan mode (proposed, for Codex review)", with owner items in §14. The
rest of the architecture (approved in review 3) and the built code (approved in review 4) are as they are.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

Review §24 against `AGENTS.md`, the rest of `docs/architecture.md`, `docs/DECISIONS.md` and the code it builds on
(`src/core`, `src/web/app/github.ts` and `src/web/app/github/`, `src/server`, `functions/_middleware.ts`). Look hardest
for:

- the GitHub token or the codeload address leaking (logs, errors, D1, responses, redirects to other hosts);
- SSRF through the archive redirect; tar and gzip bombs; path traversal, links, duplicate or odd names in the tar;
- a server snapshot that could differ from the browser's for the same commit and folders, and whether the planned
  equivalence test really proves it;
- the gating of `POST /api/scan` and the service binding; caps, rate limits and the owner's $2 Cloudflare limit;
- the folder picker's `leftOut` and its effect on snapshots, compare and the goldens;
- Cloudflare limits the design assumes (CPU, memory, subrequests) and whether S0 measures the right things;
- privacy and landing text that would claim anything the design doesn't do;
- anything missing from the build order or tests.

Name each finding `SR-n` with severity (high, medium, low), section, a concrete failing scenario and the fix. Then say
what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open, otherwise
`verdict=CHANGES`. Name the commit you read.
