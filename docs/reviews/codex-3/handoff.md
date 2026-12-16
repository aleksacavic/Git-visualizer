# Codex review 3: approve the architecture of phase 6

You are the reviewer. **Do not edit, create or delete any file, do not commit, and do not open a pull request.** Your
final response is the review itself, complete; it is posted on the pull request as a comment. Never write it to a file.

- Repository: `aleksacavic/git-visualizer`, branch `claude/brave-heisenberg-dyhhjm` (not `main`, which is only the
  first commit).
- Under review: `docs/architecture.md`, at the commit that adds this handoff file. If the branch has moved on, review
  the latest `docs/architecture.md` and say which commit you read.

## The brief

`docs/architecture.md` is how phase 6 (UnderGit as a website) will be built. Once you approve it, Claude builds it
without asking the owner again, except for what §14 lists (D-18). So this is the moment to object.

Read, in this order:

1. `docs/architecture.md`; its §13 answers your review 2 (`docs/reviews/codex-2/review.md`);
2. `docs/06-public-site-plan.md` (the what and why);
3. `docs/DECISIONS.md` D-10 to D-18;
4. `AGENTS.md`;
5. the code it changes, mainly `src/analyse/scan.ts`, `src/analyse/files.ts`, `src/git.ts`, `src/analyse/imports.ts`
   and `src/report/`.

Check above all:

- Can the core split (§4) keep the command line's output byte-identical, and is the parity test enough to prove it?
- Is the GitHub fetching (§5) sound: CORS, the archive redirect, truncated trees, rate limits, the caps?
- Does the sandboxed viewer (§7) really isolate repository content from the token, with a CSP that a browser will
  enforce as written? Does serving `/viewer/` outside Access open anything?
- Are the server's checks (§8, §9) complete: the Access JWT, preview hostnames, session revocation, owner-only APIs,
  the usage endpoint?
- Is the build order (§12) right, and is anything missing that would block a later step?

You may run `npm ci`, `npm test` and `npm run typecheck`, and scratch experiments in a temporary folder outside the
repository.

## What to return

1. The commit you read.
2. Findings, most severe first. Each needs:
   - an id (`AR-1`, `AR-2`, …) and a severity (high / medium / low);
   - the section of `docs/architecture.md`;
   - what is wrong or missing, and what the architecture should say instead.
   
   Mark what you suspect but couldn't confirm as "suspected".
3. What you checked and agree with.
4. A last line: `verdict=APPROVE` if nothing high or medium is open, otherwise `verdict=CHANGES`.

Claude answers each finding by changing `docs/architecture.md` and asks you again. This repeats until `APPROVE`.
