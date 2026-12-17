# UnderGit

A local, offline answer to **"What's inside my app, and what changed?"** for TS/JS + Supabase projects built with AI
coding agents.

The tool scans a repository on your machine. It never executes the code and never uses the network. It writes a
`snapshot.json` of facts and an offline HTML report. Compare two snapshots, for example from before and after an agent
session, to see what changed.

> Status: phases 1 (inventory, compare), 2 (project facts, contexts, import graph), 3 (Supabase: clients, keys,
> table/bucket access, RLS from migrations) and 4 (report.html, compare.html, `undergit open`) are built and
> independently audited, with every finding fixed (`docs/audits/`). Phase 5 (the owner's own repositories) has run:
> what it showed UnderGit getting wrong is fixed and audited (`docs/audits/phase-5.md`); the owner's validation is next.
> Phase 6, a website with the same analysis in the visitor's browser, is built to `docs/architecture.md` and is
> being audited; it is not open to the public yet. Progress: `docs/handover-phase-6.md`.
> See `docs/04-v0.1-spec.md`.

```bash
npm ci
npm run undergit -- scan /path/to/repo --out .undergit/before
# … work …
npm run undergit -- scan /path/to/repo --out .undergit/after
npm run undergit -- compare .undergit/before/snapshot.json .undergit/after/snapshot.json
npm run undergit -- open      # the newest report.html or compare.html, in your browser
```

Each scan writes `report.html` beside `snapshot.json`; each comparison writes `compare.html`. Both are single files
that open from disk and fetch nothing.

## Tests

```bash
npm ci
npm test            # every suite, offline
npm run typecheck
```

Nine suites drive the built website in Chromium (the viewer's isolation, the app, the token's storage, the CSPs,
hostile snapshots). They use Playwright and its Chromium, which are not dependencies of UnderGit: install them where
the tests run (for example `npm install -g playwright@<version> && npx playwright install chromium`, with the global
folder on `NODE_PATH`). Without Chromium those suites **fail**, saying why. To run everything else on a machine
without a browser, set `UNDERGIT_SKIP_BROWSER=1`: the browser suites are then skipped, each printing a warning line
that names it, and the run proves nothing about them.

The memory bound is checked apart from `npm test` (it takes about half a minute):

```bash
npm run check:memory
```

It analyses a synthetic repository shaped like the owner's (2,800 files, 40 MB) in a Node process limited to a 96 MB
heap, with and without Supabase calls in every file, and fails if either run doesn't complete (D-32). Run it after any
change to the analysis.

The website's landing page scans its sample app (`site/sample-repo/`) from a committed copy, never from the folder
itself. The copy is written from the sample as a commit holds it, never from the folder, so after editing the sample,
commit the edit, write the copy again and commit it too (a test fails until you do):

```bash
npm run sample:bundle               # writes src/web/build/sample-files.ts from HEAD's sample; read its diff
npm run sample:bundle -- <commit>   # the same, from another commit's sample
```

## Licence

UnderGit is free software under the GNU Affero General Public License, version 3 only (`LICENSE`). The website's
files include third-party code and fonts under their own licences: `THIRD-PARTY-NOTICES.txt` (served at
`/third-party-notices.txt`).
