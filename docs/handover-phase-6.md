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
| B. GitHub source | done, except the token measurement | `src/web/app/github.ts` and `github/` (request layer, tree check, identity walk, limits, error kinds), platform-free with `fetch` given; per-file blobs only (no archive); `test/github-parity.test.ts` (all 17 golden commit scans byte for byte apart from `repoName` through a fake GitHub serving the case's git objects; invalid UTF-8 names declined; AR-4 budget at 2,000/2,001 commits; merged roots; repeat scan; comparisons), `test/github-source.test.ts` (tampering, truncation, each limit, each failure kind, rate limits, anonymous allowance, Stop, token never leaked), `test/github-worker.test.ts` (Vite bundle in a Chromium worker under the planned CSPs); live `test/live/b-github-check.ts`: UnderGit's own repository with no token, a fixed 19-file commit in 22 requests matched the command line byte for byte, `main` by name matched, a 300-file commit asked for a token after 3 requests; results in architecture §5 "As built in step B" and "Measured in step B" |
| C. The viewer | done | `src/web/viewer/` (handshake, tabs, folding, slider, map, search, pages, copy; zod messages and snapshot limits in `protocol.ts`), `src/web/app/viewer-guard.ts` and `viewer-frame.ts` (the app's side, for step D), `npm run build` → `dist/viewer/index.html` (one file, about 260 KB) and `dist/_headers`; renderers gained `reportParts`, `compareParts`, an indexed map and "what to do" with the command line's output unchanged (goldens); `test/viewer.test.ts` and `test/viewer-isolation.test.ts` (Chromium, at the production origin through Playwright's routing with `dist/_headers` applied: every fixture's report and comparison, no CSP violation or request; the isolation tests of §10), `test/viewer-guard.test.ts`, `test/viewer-protocol.test.ts`; differences and what is deferred: architecture §7 "As built in step C" |
| D. The app | done | `src/web/app/` (`main.ts`, `index.html`, `app.css`, the scan worker `worker.ts`, `ui/` for the page's parts; platform-free `link.ts`, `commits.ts`, `snapshot-file.ts`, `usage.ts`); `npm run build` now also writes `dist/app/` and the app's `_headers` rules (page CSP, worker CSP); the worker takes TypeScript straight from ts-morph's bundled file (4.6 MB instead of 8.1 MB); theme messages added to the viewer protocol; `test/app.test.ts`, `test/app-storage.test.ts` (Chromium at the production origin, `/api/*` mocked, fake GitHub at api.github.com) and `test/app-units.test.ts`; differences and what is untested: architecture §6 "As built in step D" |
| E. Site and server, deployed owner-only | next | builds `/api/me` and `/api/usage` as the app calls them (§6 "As built in step D": the app won't start without `/api/me`; the usage body is exactly `kind`, `errorKind`, `files`, `bytes`, `ms`); the middleware sets the same app and worker CSPs as `dist/_headers`; Cloudflare write permissions untested |
| F. Owner portal | — | needs a second test email of the owner's |
| G. Audit, licence, open | — | owner buys `undergit.dev`; owner invites people |

## Waiting on the owner

- **A GitHub token, through the secure form (step B's last measurement):** a private repository of the owner's
  scanned with it in Chromium and compared with the command line (only a generic outcome recorded, D-10), plus the
  token's CORS preflight to the real API, a real `401` / `403` and the 5,000 allowance. Not blocking step C.
- **Optional:** a public test repository holding file names that aren't UTF-8, non-ASCII names and NFC/NFD pairs, to
  check §5's name cases against real GitHub (only the fake covers them now).
