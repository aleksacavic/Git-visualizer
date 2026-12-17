# AGENTS.md: rules for this repository

**UnderGit** is a local command-line tool. It scans a TS/JS + Supabase repository the owner has on disk and writes a
`snapshot.json` and an offline `report.html`. It also compares two snapshots, for example before and after an AI
agent session. The spec is `docs/04-v0.1-spec.md`. The repositories it scans are private, so **it must never execute
them, leak them or misreport them.**

Phase 6 adds a website (`docs/architecture.md`): the same analysis in the visitor's browser, reading a repository
from GitHub, with the app behind Cloudflare Access. The command line stays as it is: local and offline.

## Network

- **The command line:** no network at all.
- **Nothing from a scanned repository ever runs:** not in the command line, the browser, a worker or the server.
- **The website's browser code** (app, scan worker, viewer) may reach only the GitHub API (`api.github.com`) and
  UnderGit's own endpoints. The viewer reaches nothing.
- **The website's server** may reach only the Cloudflare services of `docs/architecture.md` §9, and, from the scanner
  Worker only (`undergit-scanner`, §24.4) and for `/api/scan` only, GitHub's API (`api.github.com`) and its archive
  host (`codeload.github.com`), as `docs/architecture.md` §24.2 sets out (D-25). No other part of the server reaches
  GitHub, and the scanner reaches nothing else.
- **Tests:** ordinary tests (`npm test`) stay offline, or mock the network. A check that goes to the real network
  is a live check: it lives in `test/live/`, says so in its first lines, and `npm test` never runs it.
- **GitHub's archive host** (`codeload.github.com`) may be reached only by the scanner Worker (above) and by live
  checks (steps A0, B and S0). The browser code never reaches it: the archive can't be read from a browser (step A0),
  so no CSP of the site allows it.

## Severity

- **P0**
  - Executing anything from a scanned repository: scripts, configs written as JS/TS, package installs, git hooks.
  - Any network call from the command line, or from the website outside the list under "Network".
  - Repository-derived text (paths, names, code) reaching the HTML report unescaped.
  - A secret's *value* stored in a snapshot, a report or a log.
  - Following a symlink out of the scan root.
- **P1**
  - A wrong number: a count, line total, percentage or TS/JS metric that disagrees with the spec's definition.
  - A finding raised in a case the spec says must not raise it, or one missed in a case where it must.
  - A finding that has disappeared shown as "resolved" when its file was not analysed.
  - A snapshot that doesn't validate against its schema.
  - A schema change without a `schemaVersion` or `rulesetVersion` bump.
  - Non-deterministic output: the same input must give byte-identical snapshots, apart from `scannedAt`.
- **P2**
  - A second copy of a rule or definition that already has one owner in the code.
  - A fix without a test that fails without it.
  - A raw colour, size or font outside `design-system/primitives.css`.
  - A document left untrue by the change.

## Code rules

- TypeScript, ESM, Node ≥ 22.18. Source files run directly under Node's type stripping, so use no enums, no
  namespaces and no parameter properties, and write imports with `.ts` extensions.
- **Dependencies:** few, exact versions pinned, each with a release at least two weeks old, and the reason recorded in `docs/DECISIONS.md`.
- **Analysis is deterministic.** Sort every array in the snapshot by a stable key, and never use the clock or random values except for `scannedAt`.
- Keep analysis (`src/core/analyse/`), comparison (`src/core/compare/`) and rendering (`src/report/`) apart. Rendering
  reads only snapshots (and the assets it is given). The core (`src/core/` and the renderers it reaches) imports no
  `node:*` and touches no DOM (`test/core-boundary.test.ts`).
- Fixtures under `test/fixtures/` each have an `expected.json`, including what must **not** be reported.

## Checks

```
npm ci
npm test
npm run typecheck
```

- The browser suites (the files that call `skipBrowser`, through `test/helpers/chromium.ts`) need Playwright's Chromium, which is not a
  dependency (README, "Tests"). Without it they **fail**. `UNDERGIT_SKIP_BROWSER=1` skips them on purpose, with one
  warning line per suite; a run with it set proves nothing about the viewer's isolation, the app, the token or the
  CSPs, so never report such a run as a full pass.
