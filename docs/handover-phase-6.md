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
| A1. Goldens | done | `test/golden/`: 18 cases (fixtures 01–08 in commit mode; synthetic working-tree, scoped, sparse, filtered, binary, invalid UTF-8, BOM, size-limit, skipped-file, shallow and unrelated compares) recorded from `node src/cli.ts` with the clock fixed and fixed git identities; `test/golden.test.ts` re-records and compares byte for byte; `npm run golden:update` re-records; about 4.1 MB, mostly the reports' inlined fonts |
| A2. Core split | done | `src/core/` (analysis `analyse(gathered, source)`, gathered contract `gather.ts`, compare, `text.ts` decoder, `hash.ts` SHA-1/256, `path.ts`, `builtins.ts`, `ts.ts`, entry `index.ts`), `src/node/` (cli, git, io, open, files, scan, assets, render); renderers stay platform-free in `src/report/draw-*.ts` and `shell.ts` (architecture §4 "As built"); old paths re-export; `src/cli.ts` still the entry; Vite 8.4.1 pinned (D-19); `test/core-worker.test.ts` runs the bundled core in a Chromium module worker on fixtures 01–07 (one scoped) and matches the command line's snapshots, reports and comparison byte for byte, same `ts.version`, nothing fetched; goldens and the 274 tests unchanged and green |
| B. GitHub source | next | needs the owner's token for private repos (secure form) |
| C. The viewer | — | |
| D. The app | — | |
| E. Site and server, deployed owner-only | — | Cloudflare write permissions untested |
| F. Owner portal | — | needs a second test email of the owner's |
| G. Audit, licence, open | — | owner buys `undergit.dev`; owner invites people |

## Waiting on the owner

- Nothing yet.
