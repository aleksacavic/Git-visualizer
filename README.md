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

## Licence

UnderGit is free software under the GNU Affero General Public License, version 3 only (`LICENSE`).
