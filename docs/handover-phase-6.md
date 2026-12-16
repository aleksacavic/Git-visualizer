# Phase 6 handover: where the build stands

Kept current after every step, so a fresh session can pick up. Read `CLAUDE.md`, `AGENTS.md`,
`docs/architecture.md` (approved by Codex, review 3 round 9) and `docs/DECISIONS.md` first.

## How the work runs

- One coordinating session; each build step of architecture §12 goes to a fresh helper agent with a written brief.
- The coordinator checks `npm test` and `npm run typecheck`, commits and pushes each step on
  `claude/brave-heisenberg-dyhhjm`. Never `main` without the owner's "merge".
- The scanned private repositories never appear in commits (D-10).
- Codex is reached with the Codex CLI signed in to the owner's ChatGPT account, in this workspace only.

## Steps (architecture §12)

| Step | State | Notes |
|---|---|---|
| A0. Rule, then fetch check | done | `AGENTS.md` "Network" rule; `test/live/a0-fetch-check.ts` (live, outside `npm test`): blob route works under the planned CSP with ids verified; archive blocked (CSP, then codeload CORS), so per-file only; results in architecture §5 |
| A. Goldens, then the core split | next | |
| B. GitHub source | — | needs the owner's token for private repos (secure form) |
| C. The viewer | — | |
| D. The app | — | |
| E. Site and server, deployed owner-only | — | Cloudflare write permissions untested |
| F. Owner portal | — | needs a second test email of the owner's |
| G. Audit, licence, open | — | owner buys `undergit.dev`; owner invites people |

## Waiting on the owner

- Nothing yet.
