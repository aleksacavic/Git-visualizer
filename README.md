# gitviz

A local, offline answer to **"What's inside my app, and what changed?"** for TS/JS + Supabase projects built with AI
coding agents.

The tool scans a repository on your machine. It never executes the code and never uses the network. It writes a
`snapshot.json` of facts and an offline HTML report. Compare two snapshots, for example from before and after an agent
session, to see what changed.

> Status: phases 1 (inventory, compare), 2 (project facts, contexts, import graph) and 3 (Supabase: clients, keys,
> table/bucket access, RLS from migrations) are built; phase 3's independent audit is next. The HTML report arrives in
> phase 4. See `docs/04-v0.1-spec.md`.

```bash
npm ci
npm run gitviz -- scan /path/to/repo --out .gitviz/before
# … work …
npm run gitviz -- scan /path/to/repo --out .gitviz/after
npm run gitviz -- compare .gitviz/before/snapshot.json .gitviz/after/snapshot.json
```
