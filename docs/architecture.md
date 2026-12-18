# UnderGit architecture: the command line and the website (phase 6)

Status: **approved by Codex** on 2026-12-16 (review 3, round 9: `verdict=APPROVE`), after rounds 1 to 8 (§15 to
§22). This is the plan phase 6 is built to (D-18). A change of direction
while building is recorded here, in the same commit as the code.

What the website is and why: `docs/06-public-site-plan.md` (D-16, D-17, D-18). This document says how it is built.
Where the two differ, this one wins.

## 1. Goals and non-goals

Goals:

- The owner, and people they approve, scan a GitHub repository (public or private) in the browser and get the same
  snapshot the command line makes from the same commit.
- They pick two commits and compare them.
- The report is interactive:
  - tabs, with collapsible sections;
  - a large-file slider;
  - a map you can click, pan and zoom;
  - search;
  - "Copy as a prompt" on each finding.
- A public landing page, privacy notice, terms and a sample report.
- An owner portal:
  - access requests and who can log in;
  - usage;
  - Cloudflare's request and compute numbers;
  - sign-in records.
- The command line keeps working exactly as today: local, offline, no network.

Not in phase 6:

- payments and plans;
- scheduled scans and alerts (they would need a server holding a visitor's token);
- the AI layer (§11 fixes its boundary for later);
- languages other than JS/TS;
- "Sign in with GitHub" (a pasted fine-grained token only).

## 2. Rules carried over (AGENTS.md)

- **Never run code from a scanned repository.** That covers scripts, configs, installs and hooks. Not on the server,
  not in the browser, not in a worker.
- **Escape every piece of repository text** before it reaches HTML.
- **Never store a secret's value** in a snapshot, report, log or usage record.
- **The usage log never holds** a repository name, link, path, code or token (D-16).
- **Dependencies:** pinned exact versions, each release at least two weeks old (D-4).
- **Before saying something works:** run `npm test` and `npm run typecheck`, and try it the way the owner will.

## 3. The whole system

```
 Visitor's browser                                         Cloudflare (owner's account)
 ┌──────────────────────────────────────────────┐         ┌──────────────────────────────────────┐
 │ /  /privacy/ /terms/  (static, public)       │◀────────│ Pages: static files                  │
 │ /viewer/  (public code, no data of its own)  │◀────────│                                      │
 │                                              │         │ Access app "UnderGit": guards /app,  │
 │ /app/  (behind Access)                       │◀──JWT───│ /admin, /api on every hostname       │
 │   app page: link, token, commits, saved scans│         │                                      │
 │     │  postMessage(snapshot, settings)       │         │ Pages Functions (TypeScript):        │
 │     ▼                                        │         │   _middleware: path check, JWT check,│
 │   <iframe sandbox="allow-scripts"            │         │     security headers, CSP            │
 │      src=/viewer/>  report + compare views   │         │   /api/me, /api/usage                │
 │     ▲                                        │         │   /request-access (public, POST)     │
 │   scan worker (Web Worker): GitHub fetch +   │──usage──▶   /api/admin/* (owner only)          │
 │     UnderGit's analysis, TypeScript parser   │ counts  │ D1 database: grants, requests, usage │
 │   IndexedDB: saved scans (per member)        │         └───────────────┬──────────────────────┘
 └───────────┬──────────────────────────────────┘                         │ owner portal only
             │ code + token, straight (CORS)                              ▼
             ▼                                              Cloudflare API (read only):
       api.github.com (and codeload / raw, if step B shows    Access logs, GraphQL analytics
       they work from a browser)
```

The code and the token travel only between the visitor's browser and GitHub. The server sees:

- who signed in (from Access);
- the usage counts the app sends;
- access requests.

## 4. Code layout

One package, three entry points, one shared core.

```
src/core/       platform-free analysis, compare and report rendering (no node:*, no DOM)
src/node/       the command line: git, file system, assets, writing reports (today's cli.ts, git.ts, io.ts, open.ts)
src/web/app/    the app page, the scan worker, storage, GitHub source (github.ts and github/, step B)
src/web/viewer/ the interactive report and compare views (runs sandboxed, §7)
src/web/admin/  the owner portal page
site/           landing, privacy, terms (static HTML + the design-system CSS), the site's one script (site.ts)
functions/      Cloudflare Pages Functions (TypeScript); worker/ the scheduled clean-up Worker (§9)
```

Rules:

- **`src/core` imports nothing from `node:*` and touches no DOM.** A test fails the build if it does (a file scan of
  imports, like the token test).
- **The core's input is the whole gathered contract, not just file bytes (AR-3).** It is today's `Gathered` from
  `src/analyse/files.ts`, made platform-free:
  - every file read, with path, blob id, size and bytes (`Uint8Array`), or no bytes when it wasn't read;
  - the skipped entries with their kind (excluded, symlink, too large, missing object, filtered);
  - the unread files' hashes;
  - what was read outside the scope (ancestor configs, migrations: `scan.ts`), and the symlinks;
  - `dirty` and the source block's inputs.
  
  Gathering is platform code: the command line gathers from git and the file system, the website from GitHub. The
  analysis after gathering is one synchronous function in the core, the same on both.
- **Bytes and text:**
  - `Buffer` becomes `Uint8Array`.
  - Text is decoded as today, with the same handling of a byte-order mark and invalid UTF-8. The decoder is one core
    function with its own tests; the platform's default decoder (which drops a BOM) is never used directly.
- **Hashing:** `node:crypto` is replaced in the core by a small SHA-1 / SHA-256 in TypeScript. It is tested against
  `node:crypto` on random inputs, and against git's blob ids.
- **Paths:** `node:path` (posix) is replaced by small path helpers in the core.
- **Node's built-in module names** (`node:module`'s `builtinModules`) become a fixed list for the supported Node
  baseline (22.18). A test compares it with that Node's list.
- **The TypeScript parser:**
  - The core uses more than `createSourceFile`: `parseConfigFileTextToJson`, syntax predicates and traversal
    (`imports.ts`). All of it is reached through one module, `src/core/ts.ts`.
  - The command line and the browser load the same TypeScript version. A test compares `ts.version` on both, and the
    parity test covers the behaviour.
  - Step A checks that ts-morph's bundled TypeScript loads in a worker. If it doesn't, `typescript` is pinned at the
    same version and used on both sides.
- **Report assets stay in the Node adapter.** Reading the CSS and fonts from disk and computing CSP hashes
  (`page.ts`) moves to `src/node`. The core renderer takes prepared assets as input.
- **Compatibility exports:** the existing modules keep exporting what the existing tests import, so the 274 tests run
  unchanged.
- **Working-tree scans stay command-line only.** They need `git check-attr`, the index and untracked files. The
  website scans commits only, so it needs no `.gitattributes` handling. It does need the archive checks of §5.

**As built in step A2, where it differs from the above:**

- **The report renderers stay in `src/report/`, not `src/core/report/`.** The unchanged design-token tests read the
  renderer's source there (every class the stylesheet styles must be drawn by it; the map's tokens must be read in
  `src/report/map.ts`), and old callers call `renderReport(snapshot)` with no assets. So the platform-free renderers
  are `src/report/draw-report.ts`, `draw-compare.ts`, `draw-map.ts` (since the phase 6 audit, P6-13: `draw-map-model.ts`
  and `draw-map-svg.ts`, re-exported by `draw-map.ts`), `shell.ts` (the page), `html.ts`, `labels.ts`
  and `parts.ts`, part of the core; `report.ts`, `compare-page.ts`, `map.ts` and `page.ts` there are the command
  line's, with the assets read from disk (`src/node/render.ts`, `src/node/assets.ts`). The map's geometry is read from
  the tokens by `mapGeometry` in `src/report/map.ts` and passed to the renderer. `report.css` and `page.js` stay there.
- **`src/version.ts` stays where it is,** shared by every entry: a test reads its note. The core reaches it.
- The no-`node:*` test (`test/core-boundary.test.ts`) checks every module the core reaches, not only `src/core/`.
- **The gathered contract** is `src/core/analyse/gather.ts` (with the scope, path and read-budget rules every gatherer
  applies), and the analysis is `analyse(gathered, source)` in `src/core/analyse/analyse.ts`; the core's entry for
  bundles is `src/core/index.ts`. The outside-the-scope files are a synchronous `read(path)`, as before: the website's
  gatherer must have their bytes before the analysis starts (`outsideFrom` builds one from bytes already read). Which
  outside files to fetch is step B's.
- **The parser:** ts-morph's bundled TypeScript (6.0.2) loads in a module worker in Chromium, so no separate
  `typescript` is pinned for the browser. `src/core/ts.ts` imports it from `ts-morph`, so the bundle carries ts-morph's
  wrapper too (about 12 MB unminified); slimmed in step D (§6 "As built": 4.6 MB minified).
- **Hashing speed:** the TypeScript SHA-1 hashes about 130 MB/s against node:crypto's 1 GB/s. Commit scans take blob
  ids from git; a working-tree scan of the full 512 MB read budget would take a few seconds longer.
- `test/audit-phase-5-sparse.test.ts` mocks `src/git.ts`, which the command line no longer imports (it uses
  `src/node/git.ts`), so it now passes without seeing a read. `test/core-split-sparse.test.ts` is the same check
  through `src/node/git.ts`.

**As built for D-32 (2026-12-17): the analysis keeps no syntax trees.** A tree takes 25 to 50 bytes of memory per byte
of code (§24.4.1), so the core no longer holds every file's tree at once. Nothing in the snapshot changes (the goldens
and the parity tests are unchanged).

- **Facts, not trees** (`src/core/analyse/file-facts.ts`). `parseCodeFiles` (`parse.ts`) parses each code file, takes
  what the later steps read (its imports for `graph.ts`, its context marker for `context.ts`, and, for source files,
  whether it creates a Supabase client and whether it calls a method the Supabase pass reads) and drops the tree.
- **The Supabase pass parses again, one file at a time** (`supabase.ts`, `supabase-calls.ts`), through a `load`
  function `analyse.ts` gives it, and only: the files that create a client (held to the end of the pass, since both of
  its passes use their nodes); the files with a `.from`, `.rpc` or `.invoke` call (dropped after pass 2); a file a
  client's key constant is imported from, the first time it is followed (dropped after pass 2, or at once if pass 2
  doesn't read it). Every other file is parsed once. `test/lean-analysis.test.ts` counts the parses.
- **One list of the calls pass 2 reads:** `SUPABASE_CALLS` in `supabase-clients.ts`. Pass 2 switches over it (a
  method added to the list and not read there fails the type check) and the prefilter uses it. A test runs every
  fixture with the prefilter off and compares the snapshots.
- **A second parse that fails** (a `RangeError`, or parse errors the first parse didn't have) gives `load` null. The
  file is then reported `unparsed`, with the `unparsed` limitation, as when its first parse fails, and the pass reads
  nothing from it (`reparseFailed`). Any other error from the parser is not caught.
- **Names are copied** (`ownCopy`, `src/core/text.ts`). In V8 a substring of 13 characters or more is a view that keeps
  its whole parent string alive, so a name read from a tree would keep the file's text after the tree is gone. Import
  specifiers, table, schema, bucket, RPC, edge function, enclosing-function, factory and environment-variable names are
  copied before they are kept. `test/lean-strings.test.ts` checks a real heap, in its own process, for any file's text.
- **Freed before validation:** the facts and the graph's edge maps are cleared once used, before the snapshot is built
  and validated (a copy).
- **The memory bound:** `npm run check:memory` (`test/memory/check.ts`, not part of `npm test`) analyses the owner-like
  synthetic case (2,800 files, 12 MB of TS/TSX, 40 MB in all), with and without Supabase calls in every file, each in
  a Node process limited to a 96 MB heap, and fails if either doesn't complete.

**Two baselines, so a shared mistake can't hide (AR-3).**

1. **Before any refactoring,** the current command line records golden outputs:
   - the snapshots, the offline reports and the comparisons;
   - with a fixed scan time and controlled repository identities;
   - for the 8 fixtures and the synthetic regression cases already in `test/`, in commit, working-tree, scoped, sparse, filtered, binary, invalid UTF-8,
     BOM, size-limit and skipped-file variants.
   
   They are committed in `test/golden/`. Goldens come only from public fixtures and synthetic cases. Nothing from the
   owner's private repositories is ever committed (D-10, AR-19).
2. **The refactored command line** must reproduce them byte for byte.
3. **The browser** must then reproduce the command line's commit snapshots byte for byte, through a fake GitHub that
   serves the fixture's git objects. The only fields allowed to differ are `source.repoName` (the command line uses
   the folder name, the website the repository name) and `source.scannedAt`. `repoId`, `commitSha`, `mode`, `scope`,
   `configHash` and all the rest must match. The one exception is a test built for it: past the identity budget (§5),
   the browser's `repoId` is `null` where the command line's is not, and everything else still matches (AR-4).
4. **One deliberate change after the goldens pass (AR-4).** A `null` `repoId` is today explained as "a shallow clone".
   With the website it can also mean "a history too long to check". So the comparison's reason becomes neutral: "the
   first commit of one side couldn't be established (a shallow clone, or a history too long to check)". It is a
   separate commit, which updates the affected goldens and nothing else, and says so.

**Build:** Vite (pinned, per D-4) builds `src/web/*` and `site/` into `dist/`. The command line still runs from
source with Node's type stripping. Functions are TypeScript and are bundled by Wrangler.

## 5. Getting a repository from GitHub (the browser)

A `GitHubSource` in `src/web/app/github.ts`, used inside the scan worker.

**Git's objects are the truth (AR-2).**

- **The commit:** the chosen branch or commit is resolved once to a full commit SHA, which is used for every later
  request in that scan.
- **The tree:** `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` builds the inventory and the read plan, exactly as
  `git ls-tree` does for the command line: mode, type, blob id, size.
  - If GitHub marks it `truncated`, the tree is walked one subtree SHA at a time, within the budget below.
  - If a non-recursive answer is itself truncated, or the walk passes its budget, the scan fails with a message. A
    partial tree is never shown as a complete scan.
  - Submodules (`commit` entries) and symlinks are recorded as the command line records them.
  - **The tree is checked against git itself (AR-16).**
    - From the entries GitHub returned, the worker rebuilds every git tree object byte for byte: git's order, each
      mode as git stores it (`40000` for a folder), each name as UTF-8, each object id.
    - It hashes them bottom-up and checks each folder's id and the root's against the commit's tree SHA.
    - If GitHub changed any name in any way (a replacement character, normalization, or a different valid name), the
      ids don't match and the scan stops: "this repository's file names can't be read faithfully in a browser".
    - This also covers a name that isn't valid UTF-8: the command line leaves such a path out with a limitation, while
      the browser declines the whole scan. It never analyses a renamed file.
- **The files:** two transports. Either way, each file is checked against the tree.
  - **(a) per file**, the default: `GET /repos/{o}/{r}/git/blobs/{sha}` (base64), 8 at a time in a pool, at most 12
    started a second (D-24). These are git's own bytes.
  - **(b) the archive**, only as a speed-up, and only if step B shows it works from a browser:
    `GET /repos/{o}/{r}/tarball/{sha}`, unpacked in the worker with `DecompressionStream` and a small tar reader in the
    core.
    - An archive can differ from the commit (`export-ignore`, `export-subst`, Git LFS files put in place of their
      pointers).
    - So every archive entry that the read plan needs is checked: its size, and its git blob id (SHA-1 over
      `blob <size>\0` + bytes).
    - An entry that is missing, different or duplicated is fetched through (a). If that isn't possible, the scan fails.
    - A file missing from the archive never means a file missing from the commit.
- Only files inside today's read budget are fetched (`files.ts`: rank, then path, then the caps). The rest are
  listed, as the command line lists them.

**Repository identity (AR-4).** `source.repoId` keeps its meaning: the root commit reached by following first parents
(`git rev-list --first-parent --max-parents=0`).

- **The walk:**
  - It starts at the chosen commit and follows only verified first-parent edges: each step's commit is looked up, and
    its first parent is the next step.
  - Commits are loaded in pages of 100 through `GET /repos/{o}/{r}/commits?sha=<chosen commit>&per_page=100`. A page
    only supplies commits; the chain decides which one comes next.
  - The walk ends at a commit on the chain itself that has no parents. A parentless commit elsewhere in the pages
    (another root, merged in) is not the answer.
- **The budget is fixed: 20 pages, about 2,000 commits** (AR-14).
  - It doesn't depend on anything stored in the browser.
  - **Nothing from the walk is stored (AR-17).** Only the commit ids and their parents' ids are kept, in memory, for
    the length of the scan, and for the second scan of a comparison started from the same page. They are dropped
    afterwards. Every page counts against the budget, whether it was just fetched or still in memory.
  - There are no root shortcuts, so the same commit gives the same `repoId` in every browser.
- **Past the budget, `repoId` is `null`** (AR-4).
  - The snapshot format doesn't change, and there is no new limitation kind.
  - The browser keeps the reason ("history too long to check") as its own metadata next to the saved scan, and shows it.
  - Comparison treats the pair as uncertain (amber), as it already does for a shallow clone, with §4's neutral wording.
- GitHub's numeric repository id is kept separately, as browser-side metadata for grouping saved scans. It never
  replaces `repoId`. Neither does the repository's name or the chosen commit.
- **Tests:**
  - a first scan and a repeat scan in the same page give the same snapshot;
  - a merged unrelated history, and several roots;
  - comparisons browser to browser and browser to command line: the same repository, a fork, an unrelated repository,
    an unknown root.

**File names (AR-16).** The command line reads git's raw path bytes (`decodePath` in `git.ts`). It leaves out a path
that isn't valid UTF-8 and records a limitation. GitHub's tree arrives as JSON strings, which can't carry raw bytes.

- No Unicode normalization and no lossy conversion: names are used exactly as GitHub sends them.
- A name containing U+FFFD (the replacement character), two entries with the same name, or a rebuilt tree whose id
  doesn't match (above) means the tree can't be represented faithfully. The scan stops and says so. The browser
  never guesses.
- Step B tests, against real GitHub repositories:
  - invalid UTF-8 file names;
  - valid non-ASCII names;
  - the same name in two Unicode normalization forms (NFC and NFD).
  
  The fake GitHub tests carry the same cases, separately from invalid file contents. They also cover one name quietly
  changed into another valid, unique name with its blob id still correct, which the tree check must catch.

**Limits, enforced while streaming (AR-5).** Every limit is checked before memory is allocated, against bytes actually
received, never against sizes a server declared. Base64 overhead counts.

| Limit | Start value |
|---|---|
| Tree entries | 20,000 |
| Subtree requests when walking a truncated tree | 200 |
| Tree depth | 64 |
| Network bytes per scan, metadata and retries included | 100 MB |
| One file's bytes | the command line's per-file cap |
| Archive: expanded bytes / entries / one entry | 200 MB / 50,000 / the per-file cap |
| Content kept for analysis | 64 MB (the command line's 512 MiB read budget is too large for a browser) |
| Requests per scan | 4,500 (D-24; GitHub allows 5,000 an hour with a token) |
| Time per scan | 10 minutes, or the visitor's choice of 5, 20 or 30 (D-24), with Stop |

- Over a limit, the scan stops with a message saying which limit it hit.
- The worker hands the page only the snapshot, never the file contents. Large data moves between the worker and the
  page as transferable buffers, not copies.

**Fetching and its failures (AR-8).**

- All requests go to `https://api.github.com` (GitHub allows this cross-origin), with `Authorization` when the
  visitor gave a token.
- **Without a token** (a public repository only), GitHub allows 60 requests an hour:
  - The worker uses at most: the repository, the commit, the tree and the identity walk's first pages, within a stated
    allowance of 40 requests.
  - Files only by the archive, and only if step A0/B shows the archive works without a token. (A0: it doesn't; see
    "Measured in step A0" below.)
  - If it doesn't, or the allowance would run out, the page asks for a token before starting. It never runs a scan it
    can't finish.
- The worker refuses any other destination. The worker's own CSP (`connect-src https://api.github.com`, plus the
  archive host only if step B adopts it) enforces the same.
- Redirects:
  - In a browser a redirect can't be inspected and followed by hand.
  - So the archive is used only if the browser's automatic redirect works and the browser itself drops the token on the
    way to the other host.
  - The token is never sent by hand to any host but `api.github.com`.
  - If step B can't establish that, (a) is the only transport.
- Rate limits:
  - The worker reads `x-ratelimit-remaining` before each batch. It starts only if the remaining budget covers the
    planned requests plus metadata and retries, and, for a comparison, the second scan.
  - With per-file fetching, a repository with thousands of chosen files can use up an hour's allowance (5,000 with a
    token). The page says so before starting, instead of promising every repository under the file cap.
- **Failures are classified by the status, the headers GitHub exposes cross-origin, and a bounded read (at most 4 KB)
  of GitHub's error message:**
  - **primary rate limit used up:** the answer's own `x-ratelimit-remaining` is `0`, or its message says the rate
    limit is exceeded; that answer's own reset time is shown, never another answer's, and none when it gives none or
    when an answer has already named a later hour (its wait is then over: Codex review 6 round 10, BR-74). Each
    refusal is read from its own answer, never from a count an earlier answer gave (round 9, BR-70). The request stays
    out until its body is read, and the refusal closes admission before the request ends: no request starts after it
    (round 11, BR-76, BR-77);
  - **secondary throttling:** `403` or `429` whose message says so, or that carries `Retry-After`. It waits for
    `Retry-After` when present, otherwise at least one minute (GitHub's documented minimum). It retries at most
    twice, and only if the time budget and Stop allow;
  - **permission or authentication:** `401`; a `403` with no sign of a rate limit in it (none of the above: since
    round 9 it is never a plain failure, nor a rate limit from an earlier count, BR-70); or a `404` whose message says
    the token lacks access, even when rate headers show allowance left;
  - **not found:** `404` otherwise;
  - **anything ambiguous:** one cautious retry, then a plain failure;
  - **a network failure:** retried twice, then stopped.
  
  The error kind reported to `/api/usage` is one of these names, never GitHub's text.

**Measured in step A0 (2026-12-16).** `test/live/a0-fetch-check.ts`, a live check that `npm test` doesn't run.
Chromium 158, a page on `http://127.0.0.1` with the app's planned CSP, and a Web Worker with the worker's planned
CSP (§9). One public repository (UnderGit's own), no token.

- **The blob route works under the planned CSP.**
  - The repository, the commit, two recursive trees (2 and 308 entries, not truncated) and six blobs (0 to 69 KB):
    all `200`.
  - Each blob's base64 decoded to exactly the tree's size, and its git blob id (SHA-1 over `blob <size>\0` + bytes)
    matched the tree's. Each tree's id matched the commit's tree id.
  - No CSP violation except the archive's below.
- **The archive route doesn't work from a browser.**
  - `GET /repos/{o}/{r}/tarball/{sha}` answers `302` to `codeload.github.com`.
  - Under the planned CSP the browser blocks the redirect (`connect-src`), as intended. With `redirect: "manual"` the
    answer is opaque (status 0), so the address can't be read either.
  - With codeload added to `connect-src`, CORS blocks it: codeload answers
    `Access-Control-Allow-Origin: https://render.githubusercontent.com`, not `*` and not the site. The same for codeload
    addressed directly.
  - So transport (a) is the only one, and codeload stays out of the CSP. Step B checks only that a token changes
    nothing.
- **Without a token, GitHub counted the browser's requests as anonymous** (`x-ratelimit-limit: 60`).
  - In this cloud session, the same requests made outside the browser carried a proxy's credential (limit 15,000).
    The browser's didn't.
  - The 60 an hour are per IP address. Here the address was shared, and other clients used up the whole allowance
    within a minute, between two runs. A visitor behind a shared address can find it already spent.
  - With per-file fetching and no archive, a no-token scan fits only a very small repository. In practice the page
    asks for a token (as above).
- **Untested here:** a token and private repositories (step B), truncated trees (B), the deployed site's own origin
  (E), and browsers other than Chromium.

**As built in step B, where it differs from or adds to the above:**

- **Layout:** `scanGitHub` and `gatherGitHub` in `src/web/app/github.ts`; the request layer (`client.ts`), the tree
  check (`tree.ts`), the commit and the identity walk (`history.ts`), the limits and the error kinds under
  `src/web/app/github/`. Platform-free like the core: `fetch` and the clock are given; no `node:*`, no DOM, no package.
- **The commit:** a 40-character id is used as given; anything else is resolved once by
  `GET /repos/{o}/{r}/commits/{ref}` with `Accept: application/vnd.github.sha` (the bare id). The chosen commit's tree
  id comes from the identity walk's first page, so there is no separate commit request.
- **Request order:** the repository, the ref (if not an id), the first history page, the tree (and its parts if
  truncated), the rest of the walk, then the files. Since D-24 the files go through a pool of 8: a new request starts
  as soon as one ends, at most 12 start in any second, and the first failure stops the rest. GitHub's remaining
  allowance is checked before the walk, before the files and before each file, taking the lowest count seen in the
  current window (answers in flight together arrive out of order).
- **The read plan and `configHash` stay the command line's,** 512 MiB read budget included, so parity holds. The
  64 MiB "content kept" limit never shrinks the plan: the scan stops, first on the plan's sizes, then on the bytes
  actually received. Limits are in MiB. Two more: one metadata answer at most 16 MiB; one file's answer at most the
  base64 of the per-file cap, GitHub's line breaks and 4 KB.
- **Files outside the scope:** the analysis reads them synchronously. The source fetches the manifests and configs
  above the scope and the migrations first, then runs the analysis with a reader that notes any other outside file it
  asks for (a tsconfig `extends` target, a project reference). Those are fetched and the analysis runs again, until
  it asks for nothing new (at most 16 rounds). It is deterministic, so the last run is the command line's.
- **Fetch settings:** `redirect: "manual"` (any redirect, opaque or `3xx`, is the `redirect` failure: a moved or
  renamed repository must be given by its new name), `credentials: "omit"`, `cache: "no-store"` (a private
  repository's files never reach the browser's disk cache), `referrerPolicy: "no-referrer"`. The token is held in a
  private field of the request layer and goes only into the `Authorization` header.
- **Failure kinds** (a fixed list, `ERROR_KINDS`): `input`, `rate-limit`, `secondary-limit`, `permission`,
  `not-found`, `token-needed`, `redirect`, `network`, `github-error`, `unexpected`, `truncated`, `names`,
  `integrity`, `limit` (with which one), `scope`, `stopped`. Messages are UnderGit's own; GitHub's text is read only
  to classify. Details: `409` and `422` count as not found; "API rate limit exceeded" counts as the primary limit even
  without the header; a network failure is retried after 1 s and 2 s; an ambiguous answer once after 2 s; secondary
  throttling waits `Retry-After` or 60 s, at most twice, and gives up at once when the wait won't fit the time limit.
- **Names:** besides U+FFFD and duplicates, a lone surrogate, an empty name, `.`, `..` and NUL stop the scan
  (`names`). A first-parent chain whose next commit isn't in GitHub's pages before they end stops it (`integrity`).
- **Without a token:** every request counts against the 40, the identity walk included. Before the walk and before
  the files, a plan that wouldn't fit (the files, plus 2% and 2 for retries, plus any reserve for a comparison's
  second scan) stops the scan with `token-needed`, before any file is fetched.
- **History in memory:** the caller may pass a `Map` that keeps the walk's pages (commit, tree and parent ids only)
  for a second scan from the same page; each page still counts against the 20.
- **Time:** the time limit (10 minutes unless the visitor chooses 5, 20 or 30; D-24) covers fetching, retries' waits,
  the pacing's waits and the start of each analysis run. In a comparison each commit has its own limit: the clock
  stops while the other commit is fetched. The analysis is one
  synchronous call, so Stop during it means the page ending the worker (step D).
- **Not built:** the archive and its tar reader (A0: it doesn't work from a browser), so §10's archive cases don't
  apply.

**Measured in step B (2026-12-16).**

- **Offline, in `npm test`:**
  - `test/github-parity.test.ts`: every commit scan of the golden cases (17: fixtures 01 to 08, the hostile one
    included, and the scoped, filtered, binary, BOM, two size-limit, skipped-file and unrelated cases) through a fake
    GitHub serving the case's own git objects matches the recorded command-line snapshot byte for byte, apart from
    `repoName`. The invalid UTF-8 names case is declined (`names`), where the command line leaves the names out. Also:
    a truncated tree walked in parts; NFC and NFD names side by side; the root found at exactly 2,000 commits and
    `null` at 2,001, with everything else matching and the comparison amber (AR-4); a merged unrelated history; a
    repeat scan from memory; comparisons with the command line's snapshots, a fork and an unrelated repository.
  - `test/github-source.test.ts`: tampered trees (a renamed entry with its blob id intact, a replacement character, a
    changed name, a duplicate, an omission, a changed mode or id) and tampered files rejected; truncated listings;
    each limit; each failure kind and its retries; rate limits and reserves; the anonymous allowance; Stop; the token
    absent from every error, snapshot, metadata and progress report.
  - `test/github-worker.test.ts`: the source and the core, bundled by Vite, in a Chromium module worker under the
    planned page and worker CSPs, with the browser's own `fetch` (answered by the fake through Playwright, with
    GitHub's CORS headers): a fixture with a token, and a scoped scan without one, byte for byte; no CSP violation.
- **Live** (`test/live/b-github-check.ts`, not in `npm test`): Chromium 158, a page on `http://127.0.0.1` with the
  planned CSPs, UnderGit's own public repository, no token.
  - A fixed early commit (19 files): 22 requests (the repository, one history page, the tree, 19 files), about
    0.7 MB, 2.5 s. The snapshot matched the command line's, from this clone, byte for byte (`repoName` included).
  - The default branch, by name: resolved with the bare-id media type cross-origin; 5 requests; matched.
  - A later commit (about 300 files): `token-needed` after 3 requests, no file fetched.
  - Every request went to `api.github.com`, none carried `Authorization`, no CSP violation, and GitHub counted them as
    anonymous (`x-ratelimit-limit: 60`). Its remaining count fell by less than one a request, so the checks before
    each batch are on the cautious side.
- **Still to measure:**
  - with the owner's token (given through the secure form): a private repository (only a generic outcome recorded,
    D-10), the token's CORS preflight to the real API, a real `401` / `403`, the 5,000 allowance;
  - against real GitHub, file names that aren't UTF-8, non-ASCII names, and NFC and NFD forms side by side: these
    need a test repository holding such names (only the fake covers them now);
  - a truncated tree on real GitHub (UnderGit's own repository is too small);
  - browsers other than Chromium.

**As built for D-24 (2026-12-17): leaving folders out, the pool and the time limit.** Follows §24.6 and §24.7.

- **`GatherOptions.leftOut`** (`src/core/analyse/gather.ts`), separate from the scope and `excludePrefixes`: at most
  10 folders (`LEFT_OUT_MAX`), sorted, each a repository path ending in `/` (`normaliseLeftOut`); anything else is
  refused as `input` before any request. An empty list changes nothing: the snapshot is still the command line's byte
  for byte, and `configHash` is unchanged. A non-empty list goes into `configHash`. The command line passes `[]`.
- **What a left-out file becomes.** Inside the scope: a skipped `excluded` item with its **real path** kept internally
  and the folder only for display (`shownAs`), so the snapshot's `excluded` limitation counts the files and lists the
  left-out folders first among its examples, then the other examples sorted. Outside the scope: it stays in
  `outside.paths`, and `read` gives `null`. Either way its bytes are never fetched or read.
- **Known to exist, contents withheld (Codex SR-2, SR-15).** `Gathered.withheld` lists every left-out path. The
  analysis (`analyse.ts`) adds it to the import existence check, the edge-function existence check and the unread
  migrations, so an import of a left-out file isn't "unresolved", and a left-out migration makes the tables it would
  change `unknown`, never `undeclared` (also when it enables or disables RLS, or belongs to a separate Supabase
  project). `contentOf` gives `null` for a withheld path. This replaced an earlier `outside.unread`.
- **One read plan** (`src/web/app/github/plan.ts`, `planCommit`): the tree's entries, the scope, `leftOut` and the
  budgets give what is skipped, what is read, the outside files, what is withheld and the distinct blobs to fetch. The
  scan and the page's estimate both use it (Codex SR-13).
- **The pool** (`github.ts`): 8 requests in flight (`LIMITS.concurrency`); a new one starts as soon as one ends, and
  the first failure stops the rest: no queued file starts, and the requests still out are aborted. **The pace**
  (`client.ts`): at most 12 requests start in any one second (`LIMITS.perSecond`, 80% of GitHub's secondary limit of
  900 a minute), every request counted, metadata included, and for a comparison both commits' requests together (the
  job's `Shared` window, Codex BR-2). A wait for the pace that won't fit before the time limit is the `time` limit
  failure.
- **Requests:** 4,500 a scan with a token (was 3,000); 40 without one, unchanged. `ensureAllowance(needed, later)`
  checks, before the history walk and before the files, that the scan's cap and GitHub's lowest remaining count cover
  what is needed now and what is kept in hand for later. **Every attempt, a retry included,** is then admitted just
  before it starts, with no wait between the admission and the count (Codex BR-3): the scan's own cap (without a
  token, the anonymous cap with what is kept for later), and GitHub's remaining count less the requests still out
  without an answer and less what is kept in hand for the comparison's other commit. Lanes retrying together can't all
  pass the last free request.
- **What GitHub may really have left** (`github/rate.ts`, Codex review 6 round 2, BR-3 and BR-12): its latest count
  (the lowest seen in the window), less the requests that ended **without a count**: a request whose connection broke
  before any answer, or whose answer had no `x-ratelimit-remaining`, may have been counted, so it stays counted until
  an answer to a request **started after it ended** brings a newer count, which includes it. `ensureAllowance` and
  the admission both use that floor. When the floor less the requests still out doesn't cover the next request and
  what is kept in hand, but the floor alone would, the request **waits for one of the answers still out** and looks
  again (answers in flight together arrive in any order: the eighth can bring the lowest count while seven are still
  out); it fails only once the answers in show the allowance can't cover it. The wait keeps the admission and the
  count together, with no wait between them, and ends with Stop or the time limit (both end the requests out).
  **Round 3 (BR-18):** a count raises what is left only on evidence of a newer window (a later `x-ratelimit-reset`
  than the one seen). An answer from an older window is ignored whole; one with no reset, while a window is known, can
  only lower the count; so answers arriving in any order never give back allowance already spent
  (`test/github-rate.test.ts`, both orders and the real client).
  **Round 4 (BR-37):** the window the count is from (`countWindow` in `github/rate.ts`) is kept apart from the newest
  reset seen. An answer with a newer reset and no count moves the newest reset but leaves the count tied to its own
  window, so the new window's first count replaces it. Tested in both arrival orders.
  **Round 5 (BR-47):** a count with no reset is no longer taken as of the newest window seen. It is placed in the
  newest window only if its request started after that window's reset was first seen (`windowFrom`), since such a
  request can't be in an hour already over; then it can replace an older window's count, and within the window it is
  one more count of which the lowest is kept. A count that can't be placed only lowers an old count still waiting for
  its new hour; once the newest hour has a count of its own, it is left out (it may be the hour before's) and its
  request stays counted, as one that ended without a count, until a later request's count includes it. Tested through
  the real client: three left; a new reset alone; 4,999 without a reset; 4,998 with the new reset; four requests still
  fit.
  **Round 6 (BR-52): a proof, replacing the rules of rounds 2 to 5 above.** A count `c` from request `r` proves that,
  while its hour lasts, GitHub has at least `c` less the requests that may have reached it after `r`: every request
  started but `r` and those whose answers had come back before `r` started (an answer proves its request was counted
  before). A request whose answer never came stays charged against every count for good (GitHub may count it at any
  time); one answered without a count is charged against the counts of requests started before its answer came back,
  and no others. The floor is the best such proof among the newest hour's counts (a count with that hour's reset, or
  without a reset from a request started after that hour was seen; counts made before any reset join the first hour).
  Until the newest hour has a count of its own, the best proof of the older hours and of counts that can't be placed
  stands for it (an hour starts afresh, with at least what the last had left). Within the newest hour each count also
  caps the floor at `c` less the requests started after its answer came back, and the lowest cap holds. A request
  starts only when the floor, every request out charged, covers it and what is kept in hand; it waits when the answers
  out might still prove enough, and fails at once when a cap (which no answer can raise) already shows too little. The
  order and the form of answers can no longer make a count stale. `rate.remaining` is the lowest count GitHub gave for
  the newest hour, for the page; the admission uses the floor. Assumes, as every rule before did, that the token is
  this job's alone while it runs and that GitHub's limit for it doesn't drop. `test/github-rate-orders.test.ts` checks
  every interleaving of three requests' starts, arrivals at a fake GitHub that keeps the true count, the hour turning
  and their answers, in every form (a count with or without its reset, a reset alone, no header, an answer lost after
  GitHub counted it, a request that never reached GitHub), for five allowances: the client never sends a request GitHub
  refuses, nor a burst GitHub can't take, and after a clean answer it sees GitHub's count, less at most the requests
  whose answers were lost; and the review's replay through the real client in both delivery orders.
  **Round 7 (BR-57, BR-58, BR-60): simpler, and what it waits for; it replaces round 6's choice of counts and its wait
  above.** The tracker keeps the counts of one hour, the newest it has a count from: its best proof, its lowest cap
  and its lowest count (`rate.remaining`). A count's hour is its reset or, without one, the newest reset seen when its
  request started; a count made before any reset was seen has no hour and stands only until a count with one arrives
  (it may be the hour before's: BR-58, an undated 1 just before the hour turned no longer caps the new hour's first
  count of 4,999). A count from a newer hour replaces the hour's counts, one from the same hour joins them, one from
  an older hour is left out. A reset alone changes only the reset shown: the last hour's counts, and so the cap of
  counts that disagree, stand until the newer hour has a count of its own (BR-60: 3 then 100 in one hour, then a newer
  reset alone, leaves 1, not 99). The proof still holds across the turn, since an hour starts afresh with at least
  what the last had left. When the floor doesn't cover a request, it **waits** for an answer still out unless the cap,
  every request out given back, already rules it out; and it waits regardless if a newer reset than the hour's has
  been seen, since an answer still out may then open that hour (BR-57: a count in hand can be below what an answer
  still out will prove, by more than the requests out). It fails at once only when no request is out or the cap rules
  it out. **Before any count**, nothing is known to refuse on, so admission is optimistic: the first requests start
  whatever GitHub has left, and if the first answer spends the last request without a count, the next request is sent
  and GitHub refuses it (a 403, reported as the hourly allowance used up). The exhaustive test now also begins with a
  count made before any reset (as well as a dated one), sends one request on its own once everything is in (its answer
  must let the tracker see GitHub's count, less the lost answers: BR-58's case), and fails a refusal that answers
  still out later turn into an admission with no newer reset seen (BR-57). The review's replays of BR-57, BR-58 and
  BR-60 run through the real client (`test/github-rate.test.ts`).
  **Round 8 (BR-63, BR-64): a fresh hour, and no refusal while an answer is out; it adds to round 7 above.** Once
  answers have named two hours, the newer began while the job ran (an answer counted in the older came first), so
  GitHub started it with its limit and, the token being the job's alone, has counted in it only the job's requests:
  it has at least `x-ratelimit-limit` less every request started but those whose answers named an older hour. That
  allowance joins the newer hour's proof, or opens the hour (as a count of it would) when none of its counts is in
  yet, so a reset alone no longer leaves the old hour's cap to strand a scan at the turn (BR-63: four an hour, two left
  in the old; A answers 3 without a reset and B the new reset without a count; with both in, GitHub has two, and the
  next request is now sent, in both delivery orders). Without a known limit, or before two hours are named, the
  evidence is short and the old hour's counts stand (BR-60 is unchanged: its answers carry no limit). `rate.remaining`
  stays the lowest count the hour has; an hour opened this way shows the old hour's until its first count. And a
  request that the floor doesn't cover now **waits** whenever an answer is still out, and fails at once only when none
  is: the tracker has no clock, so any request out may have reached GitHub after the turn, and its answer open a fresh
  hour (BR-64: A and B start before any count; A spends the old hour's last request and answers 0; B, held, reached
  GitHub after the turn; C now waits for B's answer and is sent). So a scan whose allowance is used up fails once the
  answers out are in, not at once. The exhaustive test now also opens with a reset alone and with no answer at all
  (the three requests may start before any count; a request started before any count that GitHub refuses is the
  startup exception, not a failure) and with one request left; it fails any refusal later turned into an admission
  (no longer excused by a newer reset); once everything is in, it fails a floor below what a fresh hour proves; and it
  fails a refused probe when the answers prove room (the fresh hour, or a dated opening count less the three
  requests). The review's replays of BR-63 (both orders) and BR-64 run through the real client.
  **Round 9 (BR-68 to BR-70): only counts GitHub reported, and a probe; it replaces round 8's fresh hour.** Round 8
  worked out a fresh hour's allowance from `x-ratelimit-limit`; a late answer could leave the limit unknown and strand
  the scan (BR-68), and on a quota someone else also spends, the estimate overrode a count GitHub had just reported
  and sent a request GitHub refused (BR-69). The tracker no longer infers any count: `x-ratelimit-limit` is shown,
  never counted on, and admission rests only on the counts GitHub reported, each charged for every request that may
  have followed it (round 6's proof, with round 7's hour). When an answer names a reset newer than the hour of the
  counts kept, and a count kept came with that hour's own reset (a count without one may be the newer hour's), the
  old hour is over and its counts say nothing of what the newer hour holds beyond them: once they are spent, one
  request at a time may go as a **probe**, whose answer brings the newer hour's count (BR-63's case: it is sent, in
  both orders, as the probe). While anything is out, other requests wait (BR-64). The check before the files doesn't
  refuse on such an old hour's counts either; the probe settles it. **What this guarantees, and what it assumes:**
  with the quota the job's alone (no other program using the token, no other client on the address without one, as
  the proof has assumed since round 6) and a limit that doesn't drop within an hour, GitHub never refuses a request the
  tracker admits, but for two documented exceptions: requests started before any count (the startup exception above)
  and a probe sent after an earlier probe of the same hour came back without a count (its answer lost, or without
  rate headers), which may find the hour spent by it. When someone else spends the quota, nothing can see it until a
  count made after it comes back: GitHub may then refuse a request admitted on an earlier count, or the probe; the
  scan stops with `rate-limit`, read from that refusal's own answer. A `403` without any sign of a rate limit (its
  own count above zero or absent, no `Retry-After`, no rate-limit message) is a `permission` failure, whatever earlier
  answers counted (BR-70: the old hour's 0 had turned a "Resource not accessible" 403 into "allowance used up").
  `test/github-rate-orders.test.ts` (the model now in `test/helpers/rate-model.ts`) leaves the limit header out of
  answers on their own (each order with one of the sixteen ways to leave it out of the three answers and the opening,
  every form meeting every way), checks that every probe the tracker sends fits, and fails a refusal a single probe
  could have unblocked (a dated count named the old hour, an answer the new one, none of the new hour's counts is in,
  and GitHub has room); round 8's floor-below-the-fresh-hour check is gone with the estimate.
  `test/github-rate-shared.test.ts` runs the model with another client spending one request at any point, and
  excuses a refusal only when that spending came after the arrival of a count of the newest hour the tracker held (or
  hit a probe); both sweeps run in about 25 seconds each. The review's replays of BR-68 (both delivery orders, with
  and without the limit on the old hour's answer), BR-69 and BR-70 run through the real client
  (`test/github-rate-replays.test.ts`, with round 8's).
  **Round 10 (BR-73, BR-74): the assumptions at the turn of the hour, stated; no new rule.** Round 9's guarantee
  overstated two things. *Carrying the old hour's counts* assumes the newer hour starts with at least what the old had
  left: true when GitHub's limit is the same in both hours, which round 9 assumed only within an hour. If the newer
  hour's limit is below what the old had left, the carried counts can admit requests it can't take, and more than one
  may be refused at once. *The first probe* is best effort: it fits when the quota is the job's alone, the limit is
  the same in both hours and every request of the job came after a count of the old hour. It may be refused when the
  newer hour's limit is lower (the review's case: two left in an hour of four, the next hour's limit two, which A and
  B spend, naming only its reset; C, the probe, is refused), and when requests started before any count (the startup
  exception) have already spent the newer hour (the review's case: three an hour, one left; A, B, C and D start before
  any count; A spends the old hour's last and reports 0, B, C and D spend the new hour's three, naming only its reset;
  E, started after a count arrived, goes as the probe and is refused). Either way the refusal is one request (the
  probe, or a request still out that the probe overtook), read from its own `403`: the scan stops with `rate-limit`
  and sends nothing more. The tracker adds no guess for these cases. `test/github-rate-turn.test.ts` runs the order
  model in a best-effort mode (one refusal allowed once a probe has gone in the new hour; then nothing more may be
  sent, no other request refused, and when the `403` carried its count and reset the tracker must admit nothing more):
  over every interleaving of three requests with the new hour's limit changed (at least what the old had left; five
  allowances, every form, about 23 seconds) and of four requests started before any count (three an hour, one or two
  left, the review's forms, about 32 seconds), and the review's two cases through the real client. **A refusal's wait
  is its own** (BR-74): a `403`'s body can be read after a newer answer came in, and its error took the reset that
  answer had set, telling the visitor to wait for the end of the newer hour. It now carries the `403`'s own
  `x-ratelimit-reset`, and none when that hour is already over (a later reset seen) or the `403` gives none.
  **Round 11 (BR-76, BR-77): a refusal closes admission; requests already sent may each be refused.** Round 10's "the
  refusal is one request" overstated it. *Requests already sent* can't be called back: at the turn of the hour, the
  requests a scan sent before any count (the startup exception) may each be refused before the scan halts, as may
  the probe or a request it overtook (the review's case: three an hour, one left; A to E start before any count; A
  spends the old hour's last, B and C two of the new hour's three, naming only its reset; the first probe spends the
  last, and D and E, still on their way, are both refused). That can't be prevented without a count, and nothing is
  known to refuse on before one. What is guaranteed is that **no new request is sent once the first refusal is
  read**. *A refusal's body* (BR-77): the client read a `403`'s headers, ended the request (giving up the probe's
  place and waking the requests waiting for an answer), then read its body; a woken request could go as a second
  probe before the first `403` was classified (the review's case: the drop from four an hour to two; C, the probe, is
  refused with the new reset and no count, its body held; D, waiting, was sent and refused too). Now an error's
  headers are read at once (`observe`), but its request stays out until its body is classified, and while any answer
  is being classified no probe goes (`rate.ts`: an answer read whose request hasn't ended). When the body says the
  hourly allowance is used up, the client closes admission (`close`) and only then ends the request: whoever it wakes
  is refused by the scan itself, "GitHub's hourly allowance of requests is used up.", and GitHub is not asked again.
  The order model (`test/helpers/rate-model.ts`) no longer drops an order at a refused startup request: it counts
  each one (several in an order are exercised), carries on, and once any refusal is read requires the tracker to
  admit nothing more. Every order in which a request was to start while a refusal's answer was out runs a second
  time with the refusal's headers read as soon as it reaches GitHub, the request out until its body is read. The
  review's two replays run through the real client (`test/github-rate-turn.test.ts`): the held body (D is not sent;
  before the fix it was, and refused) and the five overlapping startup requests (two refusals, then none sent).
  **Round 12 (BR-79): admitted is not yet sent.** Admission and its count happen together, but the request is sent
  only once `start` has returned to the lane, a turn later; admission could close in between (another lane's refusal
  classified) and the request still went. The client now checks, after `start` returns and in the same turn as it
  calls `fetch` (no await between them), that admission is still open; if it closed, the request ends unsent (it
  isn't counted among the scan's requests) and is refused by the scan itself, "GitHub's hourly allowance of requests
  is used up.". Nothing else can make an admitted request inadmissible: later answers already charge it. The review's
  replay runs through the real client: A's `403` from the old hour, its body held; B's count in the new hour admits C
  on B's lane; A's body is released 0 to 40 microtasks before C starts, so in some runs it is classified after C's
  admission and before C's send. No request may call `fetch` once admission is closed (before the fix, C did).
- **Room for retries:** a commit's own files plus 2% and 2 (`withRetries` in `github/plan.ts`, one owner, Codex BR-8):
  the scan reserves it for each commit's own files (`ownFetches`: its plan less what an earlier commit fetches), and
  the page's estimate counts the same, so a comparison the page says fits isn't refused by the worker.
- **A comparison** (`scanGitHubJob`): opens every commit first (the repository, the commit, the first history page,
  the tree, the read plan), then walks every commit's history for its identity, each walk checked first against both
  commits' files, then fetches each in turn with one blob store for the job, so a file the second commit shares with
  the first (the same blob id) is fetched once. Its commits share GitHub's count as last seen (Codex BR-1): before the
  first file, the latest remaining count, after both openings and both walks, must cover each commit's own files
  (with 2% and 2 for retries); otherwise it stops with "…doesn't cover the N this comparison needs for both commits.
  Leave out some folders…". Each commit keeps its own request cap and time limit. Each commit's files to analyse are
  at most 64 MiB, so the job's union is at most 128 MiB, a shared file kept once.
- **The time limit:** 10 minutes unless the visitor chooses 5, 20 or 30 (`TIME_CHOICES_MS`; any other value in the
  start message becomes 10). Each commit of a comparison has its own: the request layer's clock is paused while the
  other commit is fetched. **A request still out when the time runs out is aborted** (Codex BR-4): each attempt has
  its own signal, aborted by Stop or by an alarm at the commit's deadline (`Clock.alarm`, armed from the deadline as
  it stands, which pausing and resuming move; no request is out while a commit's clock is paused), and the body's
  reading ends with it, however the stream stalls. It fails as the `time` limit, Stop as `stopped`. The page's job
  limit (each commit's limit plus two minutes) stays, for the analysis and a worker that stops answering.
- **Progress and the feed:** progress for the files carries the bytes done and planned and how many files are shared
  with the first commit; a file event (`fetching`, `done`, `skipped`) names a file or a left-out folder (§6); once
  every commit is opened, the `plan` message gives the files to fetch in each top folder, from the trees the worker
  read and checked (`onPlan`, `fetchesByFolder`; Codex review 6 round 2, BR-14).
- **Tests:** `test/gather-left-out.test.ts` (the rule; left-out folders dropped and counted, `configHash`; no outside
  fetch; the refusals; SR-2's three migration cases; SR-15's existence cases; the comparison reasons below);
  `test/github-source.test.ts` (8 in flight and never 9; at most 12 starts in any second; the first failure stops the
  pool, 40 files with 7 held open and the 8th failing: no queued file starts and the 7 are aborted; a comparison reads
  both trees before any file, fetches a shared file once, is refused on the union, uses the same `leftOut` on both
  sides with a folder only one side has, and gives each side its own time limit); `test/github-job.test.ts` (Codex
  review 6: the comparison's allowance checked after both openings, one request short refused before any file; at
  most 12 starts a second across both commits; both identity walks before the first file; the estimate equal to the
  worker's need at the boundary; 8 lanes retrying together held to the cap with a token, without one, and to GitHub's
  remaining count; a request that never answers, a body that stalls, and a comparison's stalled file ended at the
  time limit; Stop still Stop; round 2: 8 requests GitHub counted whose connections broke, or whose answers had no
  rate header, never asked again against the same allowance (only the 3 GitHub had room for, never a 403); the first
  seven answers held and the eighth, with the lowest count, delivered first: the scan waits and finishes exactly at
  the allowance; a count that already shows too little still fails by the scan's own admission, sending nothing more,
  once the answers out are in (at once until round 8, BR-64); the worker's totals by folder, equal to
  the folder screen's, also on a cut listing);
  `test/github-parity.test.ts` runs unpaced (the fake answers at once), as the pace has its own test.

## 6. The app (`/app/`)

- **Plain TypeScript, no UI framework,** like the report today. Styles come only from `design-system/`.
- **Screens:**
  - Connect: the link, and the token box with "Remember on this device", off by default;
  - Pick: a branch or a commit, with a list of recent commits;
  - Scanning: progress, with a Stop button;
  - Report;
  - Compare: pick a second commit, or a saved scan;
  - Saved scans: a list, download, load a `snapshot.json`, delete.
- **Everything from GitHub or a repository is untrusted text in the app too (AR-11).** Repository and branch names,
  commit messages and authors, error texts and saved-scan names are set only as text (`textContent`), never as HTML.
  They never go into the page's address, the usage log, server logs or error reports. The app's address holds only the
  tab (`#map` and so on).
- **The scan runs in a Web Worker,** served with its own CSP (§9). The page stays responsive, and the TypeScript
  parser loads only when a scan starts. The worker gets the token in its start message and keeps it in memory only.
- **The token:**
  - unticked: a variable in the page and the worker, gone when the tab closes;
  - ticked: `localStorage`, under the signed-in email.
  
  **Forget token** clears:
  - the page's copy and the remembered copy;
  - the running worker, which is stopped;
  - other open tabs of the app, through a `storage` event.
  
  The email key only keeps apart people who share a browser. It is not a security boundary. Protection against
  scripts comes from §8.
- **Saved scans:** IndexedDB, one database per signed-in email. They hold:
  - the snapshot, the repository's full name and GitHub's repository id;
  - the commit and the date.
  
  Repository names are kept here, in the visitor's browser, and nowhere else.
  - At 50 scans, saving another asks which to delete; nothing is evicted silently.
  - The page warns that clearing the browser's data deletes saved scans, and offers a download.
- **Loading a `snapshot.json` (AR-11):**
  - Refused over 20 MB, before it is read.
  - Parsed, then checked against the full snapshot schema of a supported schema version, before it is saved, shown or
    compared.
  - It is also checked against size limits for arrays, strings and graph edges, so a file that is valid but huge
    can't freeze the page.
- **Usage:** after each scan or compare, the app sends `/api/usage` a few numbers:
  - what happened: `scan`, `compare` or `failed`, with an error kind from a fixed list;
  - the file count, bytes and duration.
  
  Nothing that names the repository is sent. These counts come from the browser, so they can be faked: they are for
  the owner's picture of use, never for billing or limits.

**As built in step D, where it differs from the above or adds to it:**

- **Where it is.** `src/web/app/`: `main.ts` (the page: connect, pick, scan, report, saved scans), `index.html`,
  `app.css`, `worker.ts` (the scan worker) and `scan-protocol.ts`; platform-free `link.ts` (the pasted link),
  `commits.ts` (the Pick list), `snapshot-file.ts` (load and download), `usage.ts` (the usage body); the page's DOM parts
  in `ui/` (`api.ts`, `token.ts`, `saved.ts`, `saved-view.ts`, `report.ts`, `scan-runner.ts`, `dom.ts`). `npm run build`
  (`src/web/build/build.ts`, `app.ts`) writes `dist/app/` (`index.html`, `app.js`, `worker.js`, `app.css`, `theme.js`,
  `fonts/`) and adds the app's rules to `dist/_headers`. `app.css` is served joined to the three layers, `report.css`
  and the website's layer (`design-system/web.css`, `src/web/controls.css`; `src/web/build/styles.ts`). The look
  (2026-12-17, after the owner's Ansam work): fields drawn as a line, secondary actions as quiet text, one primary
  button a step, and a page up to 1440 px wide with the scan form in two columns (the fields; the token's note and
  help), one column at 1100 and below.
- **The policies.** `/app/`: `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'
  https://api.github.com; img-src 'self' data:; font-src 'self'; worker-src 'self'; frame-src
  https://undergit.pages.dev/viewer/; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
  Only owned origins are named (audit P6-8): `undergit.dev` isn't bought yet, and whoever registered it could frame
  the viewer and show it their content. `OWNED_HOSTS` in `src/web/build/viewer.ts` is the one setting that adds it once
  bought; then both origins' viewer are named, because a static `_headers` file can't vary by host, and the app
  always frames the viewer on its own origin. `/app/worker.js`: `default-src 'none'; connect-src
  https://api.github.com`. Every `/app/*` response: `nosniff`, the referrer policy, HSTS, `noindex`,
  `Cache-Control: private, no-store`, and a Permissions-Policy that allows `clipboard-write` for the page itself only
  (for "Copy as a prompt") and refuses `clipboard-read`. No rule sets a header twice for one address. The page has no
  inline script or style; the fonts are files under `/app/fonts/`, not `data:` addresses.
- **The worker's size.** The worker imports TypeScript from the file ts-morph itself bundles
  (`src/web/build/ts-browser.js`, aliased for `ts-morph` in the worker's build only), without ts-morph's wrapper: 4.6 MB
  minified instead of 8.1 MB. The same module as the command line's (`test/app-units.test.ts`), and the built worker's
  snapshot matches the command line's byte for byte (`test/app.test.ts`). The page's script (about 160 KB: zod and the
  snapshot schema) never carries the parser; the build fails if it does.
- **One worker per job.** A scan or a comparison is one job in a fresh worker, ended when the job is done, on Stop, on
  "Forget token" (in this tab or another), or past the page's own limit (each commit's time limit, plus two minutes;
  D-24). Since D-24 a comparison is one call (`scanGitHubJob`): it reads both commits' trees first, then fetches, and
  is refused before any file if GitHub's allowance wouldn't cover both (below). Snapshots come back as UTF-8 JSON in transferred buffers.
- **The Pick list** is read by the page itself, not the worker, through the same request layer (`github/client.ts`:
  only api.github.com, no redirects, the token only in `Authorization`): two requests, the repository and the 30 most
  recent commits of the branch or commit typed in (the default branch first). There is no list of branches: a text box
  takes a branch or a commit. A commit's message (first line, at most 200 characters) and author are shown as text.
  Each reading has its own `AbortController` (Codex CR-3): "Forget token" (in this tab or another), the app stopping,
  or a newer reading aborts it, so no request with a forgotten token follows, and a late answer is ignored.
- **The token box is not in a form,** so no form submission invites a browser's password manager; whether a browser
  still offers to save it is untested. "Forget token" in another tab arrives as a `storage` event on a separate key
  (`undergit-forget:<email>`), and a cleared localStorage counts as forgetting. The remembered token is under
  `undergit-token:<email>`. If `/api/me` can't be read, the app doesn't start ("couldn't check your sign-in"), since the
  token and the saved scans are filed under the email.
- **Saved scans.** Every finished scan is saved, and so is a loaded file (named by the snapshot's `repoName`, with no
  GitHub id). A scan of the same repository, commit, scope and settings replaces the older one instead of adding a copy.
  At 50, the question covers the window (also over a report) and lists every saved scan with "Delete this one", or
  "Don't save the new scan". IndexedDB holds two stores (`meta`, `snapshots`), so the list doesn't read every snapshot.
  The limit and the scan a new one replaces are decided inside the transaction that writes (Codex CR-9): `add` reads
  the saved scans there, replaces the same scan or the one the visitor chose to delete (if it is still there), and
  answers `full` without writing when a deletion must be chosen first; the page then asks, and asks again if another
  tab filled the place meanwhile. So two tabs saving at once can't pass 50 or save the same scan twice.
  "Since the last scan" (`src/web/app/previous.ts`, audit P6-9) is, of the other saved scans of the same repository
  (GitHub's id, else `repoId`) at another commit, the newest one from *before* the shown one: by the commit's committer
  date (kept with each GitHub scan since the audit), else by when it was scanned (a loaded file, or a scan saved
  earlier); two commits of the same second go by scan time. None when every other scan is from later, so an older
  scan opened from the list is never compared backwards from a newer commit. A comparison can be started from two ticked commits, two ticked saved scans, or "Compare with" a saved scan of
  the same repository while a report is shown. Two ticked commits go in the history's order; the two other ways go
  oldest first by the same date as "since the last scan" (`oldestFirst` in `previous.ts`, Codex CR-5), not by when
  each was scanned, so a scan of an earlier commit made later is never the comparison's "after".
- **Access removed while the page is open.** `not_approved` from `/api/*` stops the app for good: the worker, the Pick
  reading and the viewer, and every operation still under way checks this after each wait and before it shows
  anything (a report, a comparison, the saved scans, the 50-scan question; Codex CR-4), so none can reappear beneath
  the notice.
- **The theme** is handed over both ways: the app sends `{ kind: "theme" }` once a frame has its data and whenever the
  app's switch changes; the viewer's own switch sends it back, and the app applies and remembers it (the sandboxed
  viewer can't). The viewer's protocol gained these two messages.
- **Usage:** `files` is the snapshot's inventory count (both sides for a comparison), `bytes` the bytes received from
  GitHub (0 for a comparison of saved scans), `ms` the job's time; a failure carries the error kind (`stopped` for
  Stop, `unexpected` for anything outside the list). The body has exactly `kind`, `errorKind`, `files`, `bytes`, `ms`.
- **Tests** (`npm test`, Chromium at the production origin through Playwright's routing, `dist/_headers` applied,
  `/api/*` mocked, the fake GitHub at the real `api.github.com`): `test/app.test.ts` (the headers; link to report, the
  snapshot the command line's; tab in the address both ways; theme both ways; the clipboard written by the app and not
  readable by it; a comparison; Stop ending the worker; 401, 404 and the used-up allowance as plain messages;
  `not_approved` from `/api/me` and from `/api/usage`; a phone width, light and dark; only the site and api.github.com
  reached, no CSP violation, no token elsewhere); `test/app-storage.test.ts` (the token in memory only, never stored,
  gone with the tab; remembered under the email; "Forget token" across two tabs stopping a running scan; unticking;
  "since the last scan" and "compare with"; download and load, tampered and oversized files refused; the 50-scan
  question both ways; since Codex review 4: "Forget token" between the Pick list's two requests, here and from another
  tab, with no request after it; both manual comparisons oldest commit first; the limit and the replacement held by
  two database connections saving at once); `test/app.test.ts` also holds back IndexedDB until after the removal
  notice and checks no report comes back; `test/app-units.test.ts` (the link, the usage body, the file checks, the Pick list, the
  comparison's reserve, the theme messages, the headers). The design-token test covers `app.css`.
- **Untested here:** a real GitHub token and private repository through the app (step B's measurement, still waiting on
  the owner), browsers other than Chromium, a real browser's password manager and clipboard prompts, and the deployed
  site's Access cookie on `/api/*` (step E).

**As built for D-24 (2026-12-17): choosing folders, the time limit and the live feed.**

- **Choose folders** (`#folders`, after Scan or Compare; drawn by `ui/folder-view.ts`): the page reads each chosen
  commit's tree itself (`src/web/app/folders.ts`, `readListing`), one recursive request per commit through the same
  request layer; if GitHub cuts the listing short, one more request for the top level, and the folders are shown
  without counts. This is one request more per commit than the scan alone, as §24.6 has it. The list is the union of
  both commits for a comparison: the top folders, each with its files, size and a note (`code`, `migrations`,
  `config`, `not analysed: only counted`), and "Show its N folders" for the folders one level down. Every folder
  starts ticked. Unticked folders become `leftOut` (`leftOutOf`: a folder under an unticked one is covered by it), the
  same for both commits. More than 10 asks the visitor to untick a folder that holds several instead, and the start
  button is off. Unticking a folder that holds migrations, a `package.json` or a tsconfig shows a line saying what the
  report loses. Choosing the same commits again (after a failed or stopped scan) keeps the folders as they were.
- **The estimate** (`estimate`), from the scan's own read plan with the command line's budgets, distinct blob ids and,
  for a comparison, the union of both plans, labelled "about": files and size, requests (each commit's own files with
  2% and 2 for retries, as the scan reserves them, Codex BR-8, plus 3 a commit), time at 12 a second, and whether it fits what GitHub said is left this hour (with the
  reset time when it doesn't). Without a token, a plan over the 40 anonymous requests says to add a token or untick
  more. None when the listing was cut short.
- **The time limit:** 5, 10, 20 and 30 minutes, 10 unless changed, kept in the page only (a switch since D-28, below). The job's own
  limit is each commit's limit plus two minutes (`jobTimeMs` in `scan-protocol.ts`). A scan that runs out of time says
  how long it had and suggests a longer limit or unticking folders (`messages.ts`).
- **The live feed** (`feed.ts`, drawn by `ui/feed.ts`, in Scanning; grouped by folder since D-28, below): the phase
  ("Commit 2 of 2. Fetching files"), the files done of the total with the size and how many are shared with the first
  commit, the time against the limit, and the last 50 files, each marked fetching, done or skipped. It is drawn at most
  once every 250 ms however fast the worker reports. The list follows its newest line unless the visitor has scrolled
  up to read. **File paths now go
  from the worker to the page** (the `file` message); they are the visitor's own repository's names and are set only
  as text (`el`, `textContent`), never as markup, like every other repository text (AR-11). They aren't stored, logged
  or reported.
- **Saved scans** keep the `leftOut` list next to each GitHub scan (`null` for a loaded file). A report says "Folders
  left out: …", from that list, else from the snapshot's `excluded` examples that end in `/`.
- **The comparison's reason** for a different `configHash` (`src/core/compare/compare.ts`): "Different scan options
  (folders left out, size limits or untracked files)." when either side's `excluded` limitation names a left-out
  folder; otherwise "Different scan options." (Codex SR-6). The goldens changed only in that sentence. The exact lists
  ("Left out: before X; after Y.") are shown only when the app has both, from its saved scans.
- **Tests:** `test/folder-picker.test.ts` (the folder list, union and cut listing; `leftOutOf` and the limit of 10;
  the warnings; the estimate's distinct blobs, union, budgets, allowance and token; the page's tree read in one
  request, two when cut; `jobTimeMs`; the time-limit message; the feed's own tests moved to
  `test/scan-feed.test.ts` with D-28);
  `test/app-folders.test.ts` in Chromium (the folders listed with one tree request; the estimate following the boxes;
  the warning; the token note; the time-limit choices; a ticked folder's box beside its own name; the feed while files
  are held, a hostile file name shown as text and never as an element; at most 50 lines; the left-out folder absent
  from the inventory and named in the snapshot's `excluded` limitation). The app's other browser tests start their
  scans from this screen.
- **Untested here:** real GitHub's pacing and secondary limits at 12 a second, the time estimates on a real
  connection, a real truncated tree for the folder screen, and browsers other than Chromium.

**As built for D-28 (2026-12-17): the scan screen by folder, the progress bar, the countdown and the time-limit
switch.** Replaces D-24's list of the last 50 files and its select.

- **The feed by folder** (`feed.ts`, the model; `ui/feed.ts`, the drawing; `ui/scan-screen.ts`, the Scanning section).
  One row per top folder, in the folder screen's order (`choosing.list.folders`: the union of the commits' top folders,
  sorted; the page has no other verified order), then one for the files at the top level ("Files at the top level");
  a folder the feed meets that the list didn't name is added after them, sorted. Each row is a disclosure button
  (`aria-expanded`, `aria-controls`) with the folder's name, "done of total" and its state: waiting, fetching, done,
  failed (only after a failed scan, for what was unfinished) or left out. The total is what the scan's own read plan
  fetches in that folder (`fetchesByFolder` in `github/plan.ts`: each blob once across the commits, under the path the
  worker names it by): first the folder screen's (`folderTotals`, from its listing), then **the worker's own**, sent
  once every commit is opened (the `plan` message, from the trees it read and checked; Codex review 6 round 2, BR-14),
  which replace them. Until a total is known (a cut listing, before the worker's), the row says "N so far" and is never
  done: waiting until a file of it starts, then fetching; failed if the scan fails.
  Rows start closed; opening one shows that folder's files with their state, newest first, at most `FOLDER_LINES` (50),
  then "and N more"; folders inside it are paths. Which rows are open is kept in the model, so it survives every
  drawing; rows are changed in place and never rebuilt, so a focused button keeps the focus. Drawing stays at most once
  every 250 ms. **Only what changed is drawn** (Codex review 6 round 2, BR-16): the model keeps which rows changed since
  the last drawing and sends only those, and the rows' order only when a row was added; each row keeps what it shows
  and writes only what differs; an open folder keeps only its latest 50 lines, not its whole history. The countdown's
  once-a-second drawing changes no row. Paths are set only as text.
- **The progress bar** (`#scan-bar`, a `<progress>` named "Scan progress"): while files are fetched, `value` and `max`
  are the current commit's files done and total, and `aria-valuetext` is "812 of 2,804 files · 12.4 MB of 38.0 MB";
  in the other phases it has no value (indeterminate) and its value text is the phase. Drawn as the report's
  TypeScript-share bar (`--scan-bar-*` in `web.css`).
- **The countdown** (`#countdown`, `role="timer"`): "Time left: 9:12 of 10:00", m:ss rounded up, counting down once a
  second. It counts each commit's own active time, as the worker's clock does (`github/client.ts` pauses a commit's
  clock while the other works): the time between reports goes to the commit whose report came last, so a comparison's
  opening, pauses and second commit are counted right ("Time left for commit 2 of 2: …"; Codex review 6, BR-9). Under
  a minute (`NEAR_END_MS`) it adds "· under a minute" and takes the warning tone (`--countdown-near-*`), so the colour
  is never alone. It stops when a scan fails.
- **A failed scan** (not one stopped) leaves the feed on screen under the Pick screen's message, frozen, without Stop;
  choosing folders again or a new lookup clears it. A stopped scan's feed goes, as before. The frozen feed says so
  (Codex review 6 round 2, BR-15): the heading is "Failed while fetching files." (or the phase it was in; "Commit 2 of
  2. …" in a comparison), the bar stops moving, and a file still out is "interrupted", never "fetching"; done and
  skipped files keep their state. (The worker doesn't name the file that caused a failure, so no file is "failed".)
- **One scan at a time** (Codex review 6 round 2, BR-13): while a scan runs, Find commits may still look up another
  repository, but Scan and Compare don't open its folders: they say "A scan is under way. Stop it, or let it finish,
  before choosing folders for another." and the running scan keeps its feed and its Stop. Start does nothing while a
  scan runs, even pressed from a script. Each scan has its own handle on the Scanning section (`Live` in
  `ui/scan-screen.ts`): its ending (hiding, freezing, the once-a-second drawing) and its result reach the page only
  while its feed is the one shown.
- **One opening at a time, never over a scan** (`ui/opener.ts`, Codex review 6 round 3, BR-19): every way of opening a
  report or comparison (a scan's result, a saved scan's Open, comparing two saved scans, loading a file, "compare
  with") holds a ticket, and a scan starting takes one too. While a scan runs, the visitor's openings are refused with
  "A scan is under way. Stop it, or let it finish, before opening a report or a comparison." under the saved scans.
  After every wait (IndexedDB, the file) an opening changes the screen only if its ticket is still the newest, no scan
  runs and nothing has halted; so a report whose reads finish after a newer scan began shows nothing over it (the scan
  is still saved). A scan's comparison now also hides the home screen, as the other openings do.
- **A finished scan always opens** (BR-20): the worker's failure is handled apart from what follows it. If the saved
  scans can't be read (`readAround` in `ui/opener.ts`), the report opens without the previous scan and says "This
  browser couldn't read the saved scans, so this report opens without the previous scan to compare with."; a failed
  re-read of the list says the same instead of throwing. Saving moved to `saveScan` (`ui/saved-view.ts`) to keep
  `main.ts` under 400 lines. Tests: `test/app-opening.test.ts` in Chromium (Open, Compare and Load refused while a held
  scan runs, its Stop kept, then its own report; a held IndexedDB read released after a newer scan began; a failing
  IndexedDB read, the report still opening with the message).
- **Round 4 (BR-35, BR-36, BR-44).** The "couldn't read the saved scans" line is on the report's own screen
  (`#report-message`, under its bar), set only when that opening draws, so a stale opening never shows it; a comparison
  clears it. Back invalidates every opening still being read (`Opener.cancel`), so a "compare with" whose snapshot
  read comes back later doesn't reopen over Home. "A scan is under way…" under the saved scans is cleared when that
  scan ends, stopped, failed or finished (`Opener.scanEnds`). Tests: `test/app-opening.test.ts` (the message seen on the
  report screen and in its accessibility tree; a held snapshot read released after Back; Stop and completion).
- **The time limit** (`ui/time-picker.ts`): four radio buttons (one name, in `role="radiogroup"` labelled "Time
  limit"), each inside a label drawn as an option of the theme switch (`.app-segmented`, `.app-segment`, the
  `--segmented-*` tokens; the radio itself invisible over its label). The browser gives it Tab, the arrow keys and the
  screen reader's position; there is no pop-up. The line explaining the limit stays below.
- **The repository is bound to the folders** (Codex review 6, BR-5): the folder screen's state (`Choosing`) carries
  the repository's GitHub id, owner and name. Find commits clears it and hides the folder screen with its Start
  button before it looks; choosing the same commits again reuses the list only for the same repository; and the scan
  starts only if the repository on screen is the one the folders were chosen for.
- **The folder list in one pass** (Codex review 6, BR-6): `folderList` adds each file to its top folder and its
  sub-folder in one pass, then sorts (it walked every file again for every folder). The page's tree read refuses a
  listing with more entries than the scan's own limit (20,000, `tooManyEntries` in `github/tree.ts`), as the scan
  would, before building anything. When the recursive listing is cut short, the top-level answer is held to the same
  rules (Codex review 6 round 2, BR-6): more entries than the limit is refused the same way, and a top level GitHub
  cuts short too is refused as the scan refuses it ("GitHub won't list one of this repository's folders in full…"),
  rather than offering only some of the folders.
- **Tests:** `test/scan-feed.test.ts` (rows in order with done of total and state; closed by default; opening a row and
  keeping it open across drawings; 50 lines and "N more"; a cut listing; failed; text only; the bar's values; the
  countdown with a fake clock, near the end, a comparison's two clocks (BR-9), stopped on failure; the pace);
  `test/folder-list-scale.test.ts` (10,000 top folders in one pass, by a count of map iterations and a time bound; the
  tree limit; BR-6; round 2: a cut listing's top level over the limit, a cut top level, and a whole one still listed);
  `test/scan-feed.test.ts` round 2 (BR-14: the worker's real order of events with unknown totals, no folder done
  before it is, failed on failure; the worker's totals taking over; BR-15: the failed heading and "interrupted" lines;
  BR-16: 2,000 folders, a drawing with only the changed row, none and no order for the countdown's, and an open folder's
  latest 50 lines of 5,000); `test/app-scan-lifecycle.test.ts` in Chromium (BR-16: no change in the feed's DOM during
  two countdown drawings, and changes only in `src/`'s row when one of its files finishes, the row open and its button
  focused; BR-13: the shop's scan held, the fork looked up and its Scan pressed: the shop's feed and Stop stay, the
  visitor is told why, a scripted Start starts nothing; after Stop, the fork's own scan runs to its report);
  `test/app-folders.test.ts` in Chromium (the switch's choices, the arrow keys and its look against
  the theme switch; the rows, their order, counts and states; opening `src/` from the keyboard, a hostile name as text,
  the focus kept across drawings, 50 lines and "and N more", closing with Space; the bar's value, max and value text;
  the countdown, and under a minute with Playwright's clock, in the warning badge's colour; and BR-5: a fork sharing
  the commit, where Find commits hides the old folders and their Start button, a scripted click starts nothing, and
  the fork's own tree is read afresh; then a failed scan's feed, left on screen with a folder failed and no Stop,
  "Failed while fetching files." and no line still fetching (BR-15), and cleared by choosing folders again).
- **Untested here:** screen readers themselves (the roles and states are checked, not how a reader speaks them), and
  browsers other than Chromium (the bar's `::-moz-progress-bar` rule is for Firefox).

## 7. The report: the viewer (`/viewer/`)

**Isolation, and what it does and doesn't do (AR-1).**

- **The response itself is sandboxed.** The viewer's HTML is served with the header
  `Content-Security-Policy: sandbox allow-scripts`, so it runs in an opaque origin even when opened directly, not only
  inside the app's `<iframe sandbox="allow-scripts">`. Either way it can't read the app's storage, cookies or token.
  The header comes from Pages' static `_headers` file as well as from the middleware, so it is there even on a path
  the middleware doesn't see (AR-6).
- **One self-contained HTML file (AR-15),** built like today's offline report (`page.ts`):
  - the bundled script and the stylesheet are inline;
  - the fonts are `data:` addresses;
  - the CSP hashes are computed from the final inline contents, after every build step, by the last step of the build.
    A test recomputes them from the file as served.
  
  Its CSP:
  - `default-src 'none'`;
  - `script-src` and `style-src` only by those hashes;
  - `img-src data:`, `font-src data:`, `connect-src 'none'`;
  - `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`;
  - `frame-ancestors` limited to the site's own origins.
- **The handshake: the viewer starts it, the parent checks it (AR-1).**
  1. The app makes a fresh random challenge for each frame it creates, and puts it in the frame's address fragment
     (`/viewer/#c=<challenge>`). The frame's `src` is always that one viewer address.
  2. The viewer's bootstrap code, before anything else, creates a `MessageChannel`. It sends one end to `window.parent`
     with `{ kind: "hello", challenge }`, using the exact app origin as the target (a fixed list built into the
     viewer). If the parent isn't one of those origins, the browser delivers nothing.
  3. The app accepts the hello only if all of these hold:
     - it comes from that frame's window;
     - its origin is `"null"` (opaque);
     - the challenge matches;
     - it carries exactly one port;
     - it is the first hello for that frame.
     
     Only then does it send repository data, and only over that port.
  4. **When a hello counts (AR-1, round 4).** A message and the frame's `load` event can arrive in either order, so
     the protocol doesn't depend on their order.
     - The frame is created with its `src` already set before it is added to the page, so it has no separate blank
       first document. A test checks that it fires exactly one `load`.
     - The app counts the frame's `load` events and accepts **one** hello. The hello must pass every check of step 3,
       and may arrive before or after the first `load`.
     - Repository data is sent only when both have happened: the hello was accepted and exactly one `load` was seen.
     - A second `load` at any time (navigation, replacement, reload) makes the app close the port, remove the frame and
       build a new one with a new challenge. So does a second hello.
     - **Initialisation has a time limit:** 5 seconds. If it doesn't finish, the frame is rebuilt, at most twice. Then
       the report area shows a "couldn't open the report" message with a retry button.
     - **Trust in the first document comes from step 5's serving rule, not from timing (AR-1, round 5).** Every
       document the frame can ever hold is UnderGit's own viewer. If a replacement interrupts the first navigation and
       sends the first valid hello, it is another copy of the trusted viewer. Giving it the data is intended. The
       protocol makes no attempt to tell two copies of the viewer apart.
     - What the protocol does guarantee: data goes to one document only, and an established port never passes to a
       later document.
  5. **Only the viewer can be in the frame (AR-1),** a rule of the deployment that step E checks on each hostname:
     - the app's `frame-src` names only `/viewer/` on the site's own origins;
     - `/viewer/` is served directly: no redirect, no rewrite to another page, no fallback page, nothing a user
       supplies;
     - nothing else is served under `/viewer/`.
     
     If a browser or Pages can't keep this, the viewer moves to an origin of its own with the same rules.
  6. Both sides accept only the message shapes they know (zod in the core). The viewer takes data only from its port.
- **What the sandbox doesn't stop.** A sandboxed frame can still navigate itself, and `connect-src` doesn't cover
  navigation. So escaping stays the main defence, and the viewer never builds a link, form or address out of
  repository text. The privacy notice and this document say the frame is defence in depth, not a guarantee.
- **Copy as a prompt:**
  - Only after a click inside the viewer. The viewer sends `{ kind: "copy", text }` over the channel, at most 20 KB.
  - The app writes it to the clipboard only if a user action happened in the last few seconds.
  - The prompt is marked as containing text from the repository, for the agent that receives it.
- `/viewer/` is public. It is only code, the same for everyone, and it holds no data. Being outside Access also avoids
  the sign-in cookie, which an opaque-origin frame would not send.
- **Built under the real conditions from the start.** Step C builds and tests the viewer with its sandbox header, CSP
  and production-style asset paths, not as a plain page first.
- **The landing page's sample** is the same viewer, fed a snapshot of a small public example repository made at build
  time by the command line.

**What it shows:** what the plan's interface section lists.

- Tabs: Overview, Map, Supabase, Code, Files.
  - The tab is kept in the viewer's own address fragment, and the app mirrors it in its address.
  - The fragment only ever holds the tab's name, never a path or a repository name.
- Collapsible sections with counts; long tables start closed.
- **The large-file slider** recomputes `LARGE-FILE` from the snapshot's line counts with the core's own rule function,
  with no new scan. In a comparison, both sides use the same value once the slider has moved (as built: §7 "As built",
  audit P6-1 and P6-10).
- **The map:** the core's layout, plus click to open a box, pan and zoom, and hover to light up its lines. Dragging
  comes later, with "tidy up". (As built, a click opens the box out in place on the map, and its page is a small
  button on the box: "As built" below, owner's request of 2026-12-17.)
- **Search** across files, tables, functions and findings.
- **Each finding:** why it matters, what to do, its evidence (file:line), and "Copy as a prompt".
- **Overview first:** what the app is, the findings that matter most, and what changed since the last saved scan of
  the same repository.
- **A page per file, table, and edge function or API route,** built from the facts the snapshot already has.
- **Limits stated plainly,** including that RLS is read from migrations, not the live database.
- **Not in phase 6** (they need new rules, so they come after it): the outside-services section, and the history
  chart across many scans.

**The rendering code is the core's.** Today's HTML builders (escaped by construction, including the handling of
direction-control characters) move to `src/core/report`. They are used by both the command line's single-page
`report.html` and the viewer. The command line's file stays one page, offline, as today.

**As built in step C, where it differs from the above or adds to it:**

- **Where it is.** The viewer is `src/web/viewer/`: `main.ts` (the handshake), `view.ts` (tabs, folding, slider,
  search, pages, copy), `map.ts` (the interactive map), `map-view.ts` (what the visitor did to the map: open boxes,
  unfolded tiers, isolated boxes, the legend's kinds; platform-free), `map-draw.ts` (the map's tools, its boxes'
  buttons, the glide), and for D-29 `map-lines.ts` and `map-layer.ts` (a line's links and the layer views, platform-free),
  `map-touch.ts` (the legend's toggles, lines and tier names as buttons), `map-panel.ts` (the side panel),
  `map-layer-draw.ts` (the layer views drawn) and `map-choose.ts` (all of it wired into `map.ts`),
  `pages.ts` (a page per thing, the search index), `prompt.ts`,
  `protocol.ts` (the messages and the snapshot checks, zod) and `viewer.css`. The app's side is
  `src/web/app/viewer-guard.ts` (the handshake as a state machine without DOM) and `viewer-frame.ts` (the frame, its
  rebuilds and the viewer's messages), which step D builds the app around. `npm run build` (`src/web/build/`) writes
  `dist/viewer/index.html` and `dist/_headers`.
- **The renderers stay in `src/report/` (§4 "As built")** and gained what the viewer needs, with the command line's
  output byte for byte the same (the goldens): `reportParts` and `compareParts` (the pages' parts, which `renderReport`
  and `renderCompare` put in order), `renderMap(m, g, indexed)` (boxes and arrows marked with numbers only), each map
  box's `files`, `buildMap(s, view)` (the viewer's `MapView`: boxes opened out into their files or RPC functions, at
  most a number of them with the rest in one "more" box inside, and tiers shown whole; an open box is drawn framed
  with what it holds, which follows it in rows of their own), `MapModel.isolated` (an empty tier then reads "none
  connected"), `findingCard`'s `after`, and `RULE_FIX` ("what to do") in `labels.ts`.
- **The hello's address.** Chromium and Safari tell a frame its parent's origin (`location.ancestorOrigins`); the
  viewer says hello only there, and only if it is one of the built-in origins (`https://undergit.pages.dev` alone until
  `undergit.dev` is bought and added to `OWNED_HOSTS`, audit P6-8). Where the browser doesn't tell (Firefox), it sends
  one hello per built-in origin, each with
  its own channel; the browser delivers only the one addressed to the parent, and the viewer uses the first channel
  the app answers on.
- **The challenge** is 32 random bytes in base64url (43 characters). The viewer takes it out of its address
  (`history.replaceState`) as soon as the hello is sent; from then on the fragment holds a tab's name only.
- **What invalidates a frame:** a second `load`, and any message from the frame's window other than its one first valid
  hello: a second hello, a wrong challenge, an origin other than `"null"`, a wrong number of ports, a forged "copy".
  A copy of the viewer navigated into the frame after initialisation says hello before its `load`, so its hello is
  what invalidates the frame. Messages from other windows are ignored.
- **The rebuild limit** counts frames that fail to open in a row: at most two rebuilds, then "Couldn't open the
  report." with a "Try again" button. A frame that opens (the data was sent) restarts the count, so a replacement
  after initialisation always gets a new frame.
- **The messages.** App → viewer: `report` (`snapshot`, `previous` or null, `tab` or null), `compare` (`a`, `b`, `tab`),
  `tab`, `copied` (`ok`). Viewer → app: `copy` (`text`, at most 20,000 UTF-8 bytes), `tab`, `shown`, `refused`
  (`invalid` or `too-large`). Before the schema, a snapshot is checked against limits, without recursion: at most
  5,000,000 values, arrays of 500,000, strings of 8,192 characters, objects of 64 keys, 12 levels.
- **Copy as a prompt:** the viewer sends only while it has the browser's transient user activation (a real click; a
  script's click after it has expired is refused), and the app writes only while its own page has it (in Chromium a
  click in the frame activates the page that holds it). Writing the clipboard is the app's, in step D; the test page
  records the text. The prompt fences the repository's text between two marked lines, as data, not instructions.
  Repository text can't close the fence (audit P6-2): every value from the snapshot (title, evidence, unknowns, an
  unknown rule id) goes in as one JSON-quoted line, with control and format characters and U+2028/U+2029 also written
  as `\uXXXX`, and both fence lines carry a marker of 16 random bytes, new for each prompt, which the instructions name.
- **Zod runs without its compiled fast path** (`src/web/jitless.ts`, imported before any schema is made): it uses
  `new Function`, which the CSPs refuse and report.
- **The policy.** The response carries `sandbox allow-scripts; default-src 'none'; script-src` (theme.js and the
  bundle, by hash) `; style-src` (the stylesheet, by hash) `; img-src data:; font-src data:; connect-src 'none';
  base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors https://undergit.pages.dev` (the owned
  origins only, audit P6-8). The page repeats it in a `<meta>`, without the sandbox and `frame-ancestors`, which a `<meta>`
  can't carry. `dist/_headers` sets it for `/viewer/*`, with `nosniff`, the referrer policy, a Permissions-Policy, HSTS,
  `noindex` and `no-cache`. Whether Pages applies `/viewer/*` to `/viewer/` itself is checked on the deployed site
  (step E); the middleware sets the same header in any case.
- **Production-equivalent serving in tests** is Playwright's routing at the real origin (`test/helpers/static-site.ts`),
  which serves `dist/` as Pages does (a folder's `index.html` at its slash address, `/x` and `/x/index.html` redirected
  to `/x/`, nothing else) and applies `dist/_headers`; not a local TCP server, so the viewer's built-in origins and
  `frame-ancestors` are production's. The tests are in `npm test`: `test/viewer.test.ts`, `test/viewer-isolation.test.ts`
  (Chromium), `test/viewer-guard.test.ts` and `test/viewer-protocol.test.ts` (Node).
- **The interface, as built:** the tabs (a comparison has Overview, Changes and Files); every section folds under its
  heading, which shows its count; tables over 10 rows start closed; the slider (10 to 2,000 lines) starts at the shown
  snapshot's own threshold (a comparison's: the later side's), read from its LARGE-FILE titles, else 400, and until it
  is moved each snapshot shows the findings it was made with, unchanged (audit P6-1: before, a report took the
  previous scan's threshold and recomputed); once moved, it recomputes LARGE-FILE at its value on the report, the
  previous scan and both sides of a comparison alike; the map (next bullet); search in the report; each finding's why, what to do, evidence and "Copy as a prompt";
  Overview first, with the plain-words summary and, when the app passes the previous scan, "Since the last scan";
  pages for a file, a table, an edge function and a box of the map; the limits as the report states them. The viewer
  has its own Light / Dark / Auto switch; in the sandbox it can't remember a choice.
- **The map, as built (owner, 2026-12-17: "when I click, it literally expands ... I want you to stay in the map").**
  The visitor stays in the map; nothing on it navigates but each box's files button.
  - **A click (or Enter or Space) on a box opens it out in place** into what it holds: a folder into its files, an
    edge function into its files, the RPC box into its functions, each a box of its own inside the open box (one
    column, two past 8), showing the file's name over its folder, the full path in its tooltip. At most 16 show at
    first, the busiest; the rest gather in a "N more files" box inside, whose click shows them all. A second click on
    the open box's header closes it. A folded "more" box unfolds its tier; "All folders" unfolds every tier, "Close
    all" closes every box. A table, a bucket or a file holds nothing: a click keeps its arrows lit.
  - **An open box's lines are bundled** (owner via the coordinator, 2026-12-17: the opened map was too busy): one
    line per target and kind leaves the open box's edge, its count the sum of its files' (the core's `bundle`; the
    counts between top-level boxes are unchanged), so no line enters an open box and all run in the gutters between
    columns. Each file's own lines are kept (`MapModel.detail`) and drawn, hidden, from the file's card: out of its
    side, along the gaps between the cards and out of the open box, joining its bundle's route in the gutter.
    Pointing at, focusing or keeping lit a file shows those lines, over the boxes; the bundles they join show that
    file's own count, the boxes at their other ends are marked, and everything else steps back; moving away brings
    the bundles back. A line's count shows only when it is 2 or more (the
    command line's `report.html` still counts every line). The Supabase column is wider in the viewer, so a table's
    "Enabled, no policies" and its two buttons fit.
  - **Boxes glide** to their new places (about a quarter of a second; a box that appears comes out of the box that
    held it) and changed arrows fade in, by changing SVG attributes (`transform`, `opacity`) from script, which the
    hash-only CSP allows; nothing moves under `prefers-reduced-motion`. The box clicked stays where it was on screen,
    at the same zoom.
  - **Each box has two small buttons**, its smallest controls, at the right of its second line: ◎ isolates it, ≡
    opens its page (a folder's files, tables and calls, as the box's click did before; a file's own page for a file).
    Tab reaches them after their box.
  - **Isolating** (the ◎ button, Shift+click or the I key) shows only the isolated boxes and the boxes they connect
    to, with only their arrows; isolating more boxes adds them; a line above the map names them, with "Show all"
    (also Escape). The map is fitted to what it shows.
  - **Full screen**: the map's card takes the whole window. The viewer asks for the Fullscreen API; inside the app's
    frame, which has no `allow="fullscreen"` (unchanged), the browser refuses and the card fills the frame's window
    instead, which is the app's whole report area. Escape leaves; the wheel zooms there.
  - **Pan, zoom, Fit**: drag pans; the buttons, the + and - keys, and Ctrl or ⌘ with the wheel (a trackpad's pinch)
    zoom; outside full screen the plain wheel scrolls the page, so the page can still be scrolled past the canvas;
    "Fit" (and 0) shows the whole map.
  - **Search on the Map tab** shows the file, table or edge function on the map (its tier unfolded, its folder
    opened, isolation cleared) and marks it; on any other tab it opens the thing's page as before.
  - The state of the map (open boxes, unfolded tiers, isolation, the legend's kinds) is kept while the slider redraws
    the report, and starts afresh for each snapshot shown. The command line's `report.html` is unchanged (the goldens).
- **The architecture map, as built (D-29, 2026-12-17: "Everything should be actually clickable").** On top of the
  above, in the viewer only; the command line's `report.html` stays a static map (no script beyond the theme switch),
  byte for byte as before (the goldens, re-recorded and unchanged).
  - **Each line knows its links.** The core's `Edge.rels` holds the ids of the relationships an arrow counts (its count
    is their number), through folding, opening and bundling; the command line's map draws only the count.
  - **A line, or its count, is a button** (`role="button"`, named by what it carries, Enter or Space). A click keeps
    the map on screen: the map narrows beside a **side panel** (and is fitted again if it was fitted), the line and the boxes at its two ends
    are lit and the rest steps back, as isolating does. The panel holds the line's two ends as its title (⇄ when it
    runs both ways), what it carries ("2 table calls"), a small "from → to" sketch (the calling files on the left, the
    targets on the right, at most 12 a side with the rest counted, one stroke per linked pair in its kind's colour),
    the flags, and the links grouped by calling file: each with its kind, target (a file, table, RPC, bucket or edge
    function, or what couldn't be read), a table or bucket call's operations (from the access facts on the same lines),
    its certainty and `file:line` from its evidence. **Flags are the snapshot's own findings only:** those whose
    relationships are on the line (a CYCLE on imports, SB-KEY-BROWSER on the import that brings a key into the
    browser) and SB-RLS-BROWSER on a table the line reaches; a line where browser code calls Supabase also says so, as
    a plain note, not a finding. A click on a file, a sketch name or a row marks that file on the map (its folder opens,
    its box is lit), keeping the legend's kinds and isolation when the file can be shown with them. Focus moves into
    the panel; Escape (before full screen's and isolation's own Escape) or Close closes it, and focus goes back to the
    line. A modal was not built: it would hide the map (DISCUSSION, "Architecture map").
  - **The legend's kinds are toggles**: imports, table calls, RPC calls, storage calls and edge function calls (the
    snapshot's relationship kinds; the three Supabase kinds share their line's colour). Pressed, the map is counted
    from those links only and keeps only the boxes they join (and what an open box holds); several combine; "Show all
    kinds" lets every kind back. A kind no line on the map carries can't be pressed.
  - **Every box, line, count, tier name and legend entry does something** and is a real button or a focusable SVG
    element with a role and a name; hover only lights what a click or focus also shows.
  - **Layer views**: a tier's name opens that tier from inside, in place of the system map, with "← System map" to go
    back (focus returns to the tier's name). A code tier (App UI, shared code, server, edge functions) shows its
    folders (the system map's boxes, none folded) joined by the imports between them, in columns by import depth (a
    folder sits right of every folder that imports it; an import that closes a cycle is drawn back), rows ordered so
    connected folders sit level; folders no import inside the tier joins are listed under it. A folder opens into its
    files ("Open folders" closes it); a file or a line opens its imports in the side panel. Only imports are read:
    state, context and events at run time are not knowable statically and are not claimed (the view says so). The
    database tier shows its tables (with their RLS, how the code uses each: context, operation and call sites, and
    their findings), its RPC functions (where each is declared) and its buckets; a click shows its calls in the panel,
    and a row there marks the file on the system map.
  - **Not built, and why:** foreign keys between tables, triggers and what a database function touches. The snapshot
    doesn't hold them: the migrations reader (`src/core/analyse/sql.ts`) follows tables and RLS only. Adding them is a
    new fact or relationship kind, so a `schemaVersion` bump (AGENTS.md P1) that changes every recorded snapshot and
    golden and the comparison of older snapshots, in a reader already near the size limit: not a contained change. The
    database's layer view lists them as "Not read yet" and draws no line between its parts.
- **The map on the whole screen, as built (D-31, 2026-12-17: "the bigger the space, the better").** In the viewer:
  - **Width:** the Map tab leaves the report's reading width (`--page-max-width`, 1180 px, less the gutters) for the
    window's, less the gutter on each side, at every window size: its heading, tools, legend, canvas, side panel and
    layer views. Every other tab, the top bar and the footer keep the reading width, centred; the map's lead keeps its
    reading line (`--reading-width`).
  - **Height:** the map's card (`.map-fill`, set by `map-choose.ts`) runs from under the top bar to the window's foot,
    `max(--map-fill-min, 100dvh − --top-bar-height − --gutter)`, and the canvas takes what the tools, the hint and the
    legend leave (a flex column). Opening a box no longer makes the map taller: the map makes room inside the canvas,
    as in full screen (the box clicked stays put at the same zoom; it zooms out only if what opened doesn't fit). A
    `ResizeObserver` on the canvas fits the map again after any change of its size (the window, the side panel, full
    screen, the tab shown) if it was fitted; otherwise the zoom is kept and only the view's shape follows.
  - **The side panel** stays beside the map at `--cell-note-width` (360 px), as tall as the canvas, scrolling inside;
    the map takes the rest and is fitted to it. **Layer views** fill the same stage, scrolling inside.
  - **A phone (760 px and below):** the card grows with its content, the panel under the map; the canvas (or a layer
    view) is `max(--map-fill-min, 100dvh − 3 × --top-bar-height)` tall, since the viewer's bar wraps to about three
    rows there.
  - **The command line's `report.html`** shares the width (`report.css`: everything in `.main` at the reading width
    but `#map`): its static map takes the window's width and is never taller than the screen under the top bar
    (`max-height`; the drawing keeps its shape, centred). The goldens were re-recorded on purpose; a script checked that
    only each page's `<style>` block and its CSP style hash changed, and that the hash matches the new block.
- **The top bar runs the full width (D-31, the owner's yes).** `.top-bar-inner` has no maximum width: the mark sits
  at the gutter, in line with the map card; the footer and reading sections keep the page's width.
- **Inside the app (step E):** once the app hands its theme over (its first `theme` message), the viewer marks its page
  `data-embedded` and hides its own logo and theme switch, which the app's bar already shows; its tabs and search stay.
  The sample page (`/sample/`, step E) hands its theme over the same way.
- **The sample (step E)** is `/sample/` (`site/sample.ts`, the app's `ViewerFrame` on a page of its own, CSP
  `frame-src` the viewer only): the snapshot is not made at build time but is fixture 02's, which the command line
  recorded in `test/golden/` (step A1), put into the page's script by the build. The landing page links to it rather than
  framing it. (Since D-23 the landing page also runs the site's own script, `/site/site.js`, for its menu, dialog and
  motion; it frames nothing and fetches nothing.)
- **A difference from the command line's `compare` (audit P6-10), recorded as a deviation from the spec's LARGE-FILE
  row:** `undergit compare` keeps each snapshot file's own threshold. The viewer does the same until the slider moves;
  from then on both sides are recomputed at the slider's one value, so two snapshots made at different thresholds can
  show different new and resolved LARGE-FILE findings in the browser than in `undergit compare`. That is the point of
  the slider (one rule applied to both), and it is shown only after the visitor moves it.
- **The source and the notices (audit P6-12):** under the footer, the viewer says as text where its source code and
  the third-party notices are (`viewer-source`). A sandboxed frame can't open a link (no popups, no top navigation)
  and the viewer builds no address, so it is not a link; the app's and the site's own footers carry the links.
- **Not yet, and why:** search and pages in the comparison view (not built in phase 6: the comparison has no search
  box or pages; they come after it); a page per API route
  (the snapshot has no route facts) and which secrets an edge function reads (not in the snapshot): both need new
  rules; dragging boxes and "tidy up" (as planned); the app's clipboard writing, its address mirroring the tab and its
  theme passed to the viewer (built in step D, §6 "As built"); the landing page's sample (step E).

## 8. Security

| Threat | Defence |
|---|---|
| A repository's text runs as script | Everything escaped by construction (today's `html` builder). The viewer runs in an opaque origin by its own response header (§7), with a hash-only CSP and no network. Its limits are stated: it can still navigate itself, so no repository text ever becomes a link or address. Tested with the hostile fixture and hostile imported snapshots |
| Repository text in the app page | Set only as text, never as HTML. Never in addresses or logs (§6) |
| A script on the app page steals the token | No third-party scripts. CSP `script-src 'self'`, no inline script, `object-src 'none'`, `base-uri 'none'`. Token in memory by default. The viewer can't reach it (§7) |
| Someone not approved reaches `/app`, `/admin`, `/api` | Cloudflare Access signs everyone in; the middleware (§9) admits only known hosts, a fully verified Access JWT, and an `active` grant in D1 or the owner. Pages fails closed and routes every path through it |
| A preview or another deployment gets production powers | No preview deployments; unknown hosts refused (§9, deployment matrix) |
| A removed person keeps an old session | Their grant is checked in D1 on every request, so removal takes effect on their next one (§9) |
| Another site makes the owner's browser call owner APIs | Owner APIs answer 404 to everyone but `OWNER_EMAIL`. Writes need the same `Origin`, JSON and `X-UnderGit-Portal: 1` |
| Private details leak into the usage log | Closed lists and bounded numbers only, the email taken from Access, never from the body (§9) |
| Access-request spam | Size cap, honeypot field, one pending request per email (a unique index), 5 per IP address and 30 in all per day (atomic counters). IP addresses kept only as a keyed hash |
| A poisoned dependency | Exact pins, each release at least two weeks old, lockfile, `npm ci`. Few dependencies: zod, ts-morph or typescript, Vite, Wrangler |
| A huge or hostile repository or snapshot exhausts the browser | §5's limits, enforced while streaming; §6's limits on loaded snapshots; the parser in a worker the page can stop |
| Clickjacking | `frame-ancestors 'none'` everywhere, except the viewer, which may be framed only by the site's own origins |

Every response gets these headers:

- `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a minimal `Permissions-Policy`, HSTS;
- `noindex` on `/app`, `/admin`, `/api`, `/viewer`.

## 9. The server (Pages Functions)

**Deployment matrix (AR-6).**

| Where | Serves | Access | D1 | Secrets |
|---|---|---|---|---|
| `undergit.pages.dev` | production | the "UnderGit" application: `/app`, `/admin`, `/api` | production | all of the list below |
| `undergit.dev`, once bought | production, the same deployment | the same application, its hostname added | production | the same |
| A deployment's own address (`<hash>.undergit.pages.dev`) | refused: 404 from the middleware | covered by Access (`*.undergit.pages.dev`) as well | — | — |
| Preview branches | none: Cloudflare builds production only, from the branch `claude/brave-heisenberg-dyhhjm` (preview deployments off; see "Deployed" below) | — | — | — |

- The middleware keeps a list of allowed hosts (`ALLOWED_HOSTS`) and answers 404 to any other, before anything else.
- **Pages must fail closed (AR-6):**
  - Pages Functions are set to fail closed. If the Functions can't run, nothing is served from the gated paths.
  - The generated routing file (`_routes.json`) sends every path through the middleware: no exclusions.
  - The viewer's sandbox header is also set in `_headers` (§7).
  - Every response from `/app`, `/admin` and `/api` carries `Cache-Control: private, no-store`, so nothing
    member-specific is served from a shared cache.
- **Step E is accepted only on the deployed site,** with these checks run against each hostname, and repeated when
  `undergit.dev` is connected (and added to `OWNED_HOSTS`, the build's only list of trusted origins, audit P6-8):
  - no assertion;
  - an assertion from another application, or with the wrong issuer;
  - no email, an expired token, an unknown key;
  - the production build's real asset addresses requested directly: scripts, the worker, chunks, `index.html`
    spellings, with and without a trailing slash, and redirects;
  - the Functions' fail-closed setting confirmed in the project's settings.

**`_middleware.ts`:**

- The host check, then the path check (`%`, `;`, `\`, `//` refused).
- On `/app`, `/admin` and `/api`, including the app's own scripts and assets under `/app/`, it checks the Access JWT
  in full:
  - taken from the `Cf-Access-Jwt-Assertion` header, or, when Access sends none, from its `CF_Authorization` cookie
    (that exact name), as PreCon Intelligence does. As built (2026-12-17): the owner's first sign-in on the deployed
    site reached `/app/` and was refused with a bare 403, which matches a missing header. A token from the cookie gets
    the same full check. A failed check on `GET /app/` now shows a page with "Sign out" and "Sign in again", not an
    empty 403;
  - signed by a key from the team's published JWKS, refreshed once on an unknown key. The JWKS is fetched with
    `redirect: "manual"`, and only a 200 is read. The Workers runtime accepts only `follow` or `manual` and throws on
    `error` (2026-12-17: the owner's sign-in was refused although Access let them in). A failed check on `GET /app/`
    names its reason, one of the fixed failure words;
  - RS256 only;
  - the issuer is exactly `https://<team>.cloudflareaccess.com`;
  - the audience includes `ACCESS_AUD`;
  - it hasn't expired, and `nbf` / `iat` are checked when present;
  - it has an `email` claim. Service tokens and other identities without an email are refused.
- On `/admin` and `/api/admin` (the pages, assets and APIs): the owner check first; anyone else gets 404.
- Elsewhere: the D1 approval check (below), with the response matrix's refusals.
- **Emails are compared in one canonical form:** trimmed and lower-cased. That form is used in JWT checks, the owner
  check and D1's keys.
- Then the headers of §8. CSP per area:
  - **the app:** `default-src 'self'; connect-src 'self' https://api.github.com`, plus the archive host only if step B
    adopts it; `frame-src` only the viewer's exact address on the site's own origins (AR-1), for example
    `frame-src https://undergit.pages.dev/viewer/`; `img-src 'self' data:`;
  - **the scan worker's script** (`/app/worker.js`), with its own CSP: `connect-src https://api.github.com`, plus the
    archive host if adopted;
  - **the viewer:** the response-level `sandbox allow-scripts` policy of §7.

**`GET /api/me`:** `{ email, owner }`.

**`POST /api/usage` (AR-9):**

- The same `Origin` and `Content-Type: application/json` are required.
- The body is read with a 1 KB cap enforced while reading, also when `Content-Length` is missing.
- A strict schema; unknown fields or invalid combinations mean a refusal:
  - `kind` and `errorKind` come from closed lists;
  - `files`, `bytes` and `ms` are bounded whole numbers, zero or more.
- The email comes only from the verified Access token, and the time from the server.
- 500 events per member a day, counted atomically in D1.
- Refused bodies, raw values and GitHub messages are never logged.

**`POST /request-access`** (public):

- Takes an email and an optional note, with the limits of §8.
- Stored, and shown in the portal as text.
- An email goes to the owner too, through Cloudflare's `send_email`, once the owner has verified their address.

**Who can log in: D1 decides; Access only admits the approved to sign-in (AR-7, round 5; AR-23, round 6).**

Two jobs are kept apart:

- **D1 is the only authority** on who may use UnderGit. The middleware checks it on every request (below). Nothing in
  Access can grant use of UnderGit by itself.
- **The Access policy is an admission filter.** It exists so that only approved people can complete sign-in and take
  up a Zero Trust seat. It has no security role.

Why a filter at all (AR-23):

- Every identity that signs in to an Access application takes one of the account's Zero Trust seats.
- The owner's account is shared with their other applications. On the Free plan it has 50 seats, and 17 were in use
  on 2026-12-16.
- Unrestricted sign-in would let any stranger take a seat.

**D1 decides.**

- The middleware lets a request through to `/app` or `/api` only if one of these holds:
  - the token's email has a `grants` row in state `active`;
  - the email is the owner's (below).
- What anyone else gets is set by the response matrix (below).
- Approving and removing are each one version-checked D1 transaction. They take effect on that person's next
  request.
- **The read is current and fails closed:**
  - it reads D1's primary database (no cache, and D1's read replication stays off; if it is ever turned on, the read
    uses the `first-primary` session option);
  - a D1 error means the request is refused.
- **Emails only, no whole domains,** compared in their canonical form.

**The admission filter follows D1, never the other way.**

- UnderGit's Access application has one policy of its own, "UnderGit members". It is never shared with the owner's
  other applications.
- Its include list is always written whole, from D1: the owner plus every `active` grant. It is never edited
  entry by entry.
- It is rewritten after every approval or removal, and again by the hourly Worker, which always rebuilds it from
  D1's full state, whether or not anything changed.
- Each rewrite reads the policy back afterwards. If what it reads differs from D1's current state (an older write
  landed last), it rewrites again, up to three times; past that it leaves the repair to the hourly Worker.
- The policy is addressed by its recorded identifier only. No other policy or application is ever written.
- The two policies run in order:
  - Approval: D1 first, then the rewrite.
  - Removal: D1 first, which refuses the person at once; then the rewrite.
- If a rewrite fails or is overtaken, nothing is unsafe:
  - **Out-of-date in the stricter direction** (an approved person not yet listed): they can't sign in yet. That costs
    availability, not security.
  - **Out-of-date in the looser direction** (a removed person still listed): they can sign in, but D1 refuses
    every request.
- An older write can land after a newer one, so the list is only **eventually** right: once older writes have
  finished and a later rewrite succeeds.
- **The portal never infers the list from past writes (AR-26).** It reads the policy when the page loads and shows
  each person as "on the sign-in list", "not on it" or "unknown", with the time it was read. When that differs from
  D1 it says "out of step; the next rewrite will retry", with a button to rewrite now.
- There are no leases, fences or "settled" states.

**Seats are budgeted, not promised (AR-23).**

- **A seat outlives removal.** A person who has signed in keeps their seat after removal from UnderGit and from the
  sign-in list. Only removing the user from the account frees it. That affects every application, so UnderGit never
  does it. The portal lists "removed, still holding a seat" and names the manual step in Cloudflare's dashboard.
- **Step E establishes the facts first:**
  - what the seat data reports, and with which permission;
  - the account's limit;
  - what Cloudflare does at the limit.
  These are recorded in this section before approvals are built.
- **Established in step E (2026-12-17):**
  - **The seat data.** `GET /accounts/{account}/access/users` lists every identity that has signed in to any of the
    account's Access applications, with `access_seat` and `gateway_seat` (booleans), `seat_uid`, `last_successful_login`
    and the email. It answered with the session's Cloudflare token, which holds Access read permissions. On
    2026-12-17 it listed 18 users, all 18 with `access_seat: true`, none with a Gateway seat (17 were counted the day
    before, from the dashboard). A person holds one seat however many applications they use.
  - **The limit.** Not readable here: `GET /accounts/{account}/subscriptions` answered "Authentication error" (the
    token has no billing read permission). Cloudflare's plans page gives the Free plan as "teams under 50 users", so
    the limit is taken as 50, untested.
  - **At the limit.** Cloudflare's seat-management page: "Once the total amount of seats in the subscription has been
    consumed, additional users who attempt to log in are blocked." Untested (it would mean filling the account). A
    seat is taken at a person's first Access sign-in, and freed only by removing the user from the Zero Trust
    organization (they stay listed as inactive), or by the account's seat-expiration setting; a removed user who signs
    in again takes a seat again. So "a seat outlives removal" above holds.
  - The "UnderGit members" policy was created only after these were read, holding the owner alone (§9 "As built in
    step E").
- **UnderGit has an allocation, not the account.** `UNDERGIT_SEATS` (set by the owner; 10 to start) is the most
  people UnderGit may have approved, owner included. The account keeps headroom for the owner's other applications.
- **Members are counted one way everywhere (AR-23, round 8):**

  ```text
  members   = unique({OWNER_EMAIL} ∪ active grant emails)      (canonical; the owner counted once)
  proposed  = members ∪ {candidate}
  listed    = the emails on the sign-in list, as read from Access now
  may_take  = (proposed ∪ listed) minus the emails that already hold an account seat
  ```

  `listed` matters because a removed person still on a stale list, who hasn't signed in, can still take a seat.
- **An approval is allowed only if:**
  - **UnderGit's allocation:** `size(proposed) <= UNDERGIT_SEATS`. People approved but not yet signed in count as
    taken, so two approvals can't share one free place.
  - **The account:** live seat data, read at approval time, shows at least `size(may_take)` free seats. A person who
    already holds a seat, through UnderGit or another application, needs none.
- **No data, no approval.** If the seat data or the sign-in list can't be read, the approval is refused with "can't
  check seats right now; try after the next rewrite". Removals never depend on either.
- **Serialized (AR-27).** A permanent one-row table, `membership` (`id` = 1, `revision`), is never touched by
  retention. Every approval and removal is one conditional D1 batch:
  - check that `revision` is still the one read at the start;
  - for an approval only, re-check the allocation against current D1 rows (a removal is never blocked by the
    allocation, even when the owner has lowered `UNDERGIT_SEATS` below the current count, AR-28);
  - write the grant and advance `revision`.
  If the revision moved, nothing is written; the approval is evaluated again from fresh reads, once, then refused
  with "someone else changed the list; try again". Each failure leaves the grant and the revision as they were.
- **What the D1 batch can't cover:** the seat data and the sign-in list are outside reads, observed just before the
  batch. They can change between that read and the commit.
- **What isn't promised:**
  - The owner's other applications can still use up the account's seats after an approval.
  - An older sign-in-list write can land late and restore a removed person, who can then take a seat.
  - In either case an approved person can meet Cloudflare's limit at sign-in. The portal warns when free seats are
    fewer than `may_take`, and when the list holds people who are no longer members. The hourly rewrite keeps running.

**The owner is protected (AR-20).**

- The canonical `OWNER_EMAIL` is let in by the middleware without a D1 lookup, so no row can lock the owner out.
- The owner is always in the include list.
- The portal and API refuse any change to the owner, whatever the casing or spaces, before touching D1.
- Changing the owner is an infrastructure change (the secret), not a portal action.

**What removal controls, plainly stated in the portal.**

- It stops the person's access to UnderGit's server: pages, APIs, the app's code.
- It can't delete scans already saved in their browser.
- It can't stop work in an app page they already have open. That page can still scan with a GitHub token they hold,
  because GitHub is reached directly.

**Response matrix (AR-24).** The owner-only rule is checked before the approval rule. A refusal never carries
application content.

| Request | Signed in, no grant or removed | Approved, not the owner | Owner |
|---|---|---|---|
| `/app/` page navigation | 403: "not approved yet" page, with a link to the public request form | allowed | allowed |
| `/app/` scripts, assets, worker | 403, empty body | allowed | allowed |
| `/api/me`, `/api/usage` | 403, `{"error":"not_approved"}` | allowed | allowed |
| `/admin/` and its assets | 404 | 404 | allowed |
| `/api/admin/*` | 404 | 404 | allowed |

- An open app that gets `not_approved` from `/api/*` stops, and says "Your access was removed".

**`/api/admin/*`** (owner only):

- `requests`: list, approve (creates an `active` grant), decline;
- `people`: list, add, remove (D1 only);
- `usage`: counts by day and by person;
- `cloudflare`: requests and compute time, and Access sign-ins.

The Cloudflare numbers (AR-10):

- Before the portal promises any number, step F checks which GraphQL analytics datasets the account offers, with which
  permissions, history and filtering for this project.
- A number that isn't available is shown as unavailable, never as zero.
- Access sign-ins are shown for as long as Cloudflare keeps them on the owner's plan; that is 24 hours on the Free
  plan, according to Cloudflare's documentation. The portal labels the period. Keeping 30 days would mean copying
  sign-ins into D1, which is more personal data: not in phase 6.

**D1 tables:**

| Table | Holds | Kept |
|---|---|---|
| `requests` | id, email, note, status, created, ip_hash; one pending row per email (a unique index) | 90 days |
| `usage` | id, email, at, kind, files, bytes, ms, error_kind | 12 months |
| `counters` | day, key, n; updated with one atomic upsert | 2 days |
| `membership` | id (always 1), revision | permanent, one row; never touched by retention |
| `grants` | email (canonical, unique), state (`active` or `removed`), version, updated | while the person has access, or until 90 days after removal |
| `settings` | key, value, updated; one row, `owner_hash`: the SHA-256 of the owner's canonical email (`0002_settings.sql`, audit P6-11) | permanent; never touched by retention |

**Retention and the sign-in list:** a small scheduled Worker (`worker/`), bound to the same D1, runs every hour. It
rewrites the sign-in list from D1 (above), but only when its own `OWNER_EMAIL` hashes to the `owner_hash` the site
recorded (audit P6-11; "As built in step F"), and once a day deletes expired rows (the retention periods above). It runs
whether or not anyone uses the site.

**Secrets:**

- `UNDERGIT_SEATS`: UnderGit's seat allocation (not a secret).
- `CF_API_TOKEN`, with only:
  - Access apps and policies edit, used only on the "UnderGit members" policy;
  - Access users read (for seats);
  - Access audit logs read;
  - Account analytics read.
  Each permission is checked against the owner's account in step E or F, before anything relies on it.
- `OWNER_EMAIL`, `ACCESS_TEAM`, `ACCESS_AUD`, `ALLOWED_HOSTS`;
- `IP_SALT`.

None are in the repository.

**As built in step E, where it differs from the above or adds to it:**

- **The public pages (D-23, 2026-12-17).** Every public page (`src/web/build/site.ts`) has one top bar: the name,
  the site's links (what a report shows, coverage, the sample), a Light / Dark / Auto switch (shown once the script
  runs; hidden on a phone, which follows the device) and, top right as in the owner's PreCon Intelligence, **Sign in**
  opening a small menu: *Sign in* (`/app/`) and *Request access* (`/#request`, the form on the home page). The menu is
  a `<details>`, so it opens without the script. One script serves every page, `/site/site.js` (`site/site.ts`,
  bundled by Vite like the sample's, under the site's CSP `script-src 'self'`): it closes the menu on Escape or a click
  elsewhere, runs the theme switch, and on the landing page moves the request form into a dialog when *Request
  access* is chosen (back into its section when the dialog closes), switches the report tour's tabs, plays the
  example scan (an illustrative, made-up repository, labelled as such; replaced by the map, "As built for D-33" below),
  counts up the headline numbers and reveals parts as they scroll into view. It fetches nothing, sets only fixed text (never HTML), and with
  `prefers-reduced-motion: reduce` shows everything at once, finished, with no animation. The landing page's
  **coverage** section says what the scanner reads today and what is planned: its frameworks (`FRAMEWORKS`), its
  findings (`RULE_TEXT`) and the map's tiers (`TIERS`) are written into the page by the build from the code that owns
  them; the file extensions it names are checked against `languageOf`; the "Coming" list is taken from what the plans
  agreed (`docs/01-brainstorm-handover.md` §6, `docs/02-review-round-1-synthesis.md`, §11 and §13 here), each marked
  *Planned*, with no dates. `test/site.test.ts` checks the menu, the dialog, every link on every page (a built file,
  a fragment that exists, or the source code), the coverage lists, a phone's width, the theme switch and reduced
  motion.

- **Where it is.** The server's logic is platform-free TypeScript in `src/server/`: `middleware.ts` (the order of §9:
  host, path, the Access JWT, owner-only, the D1 check, the response matrix, then the headers), `jwt.ts` (RS256 with
  WebCrypto, the team's JWKS fetched again once on an unknown key, at most once per 10 seconds, so a forged `kid` can't
  flood it; since Codex CR-6 the fetched keys are trusted for ten minutes at most, then fetched again before any is
  accepted, and refused if they can't be (a key the team withdraws stops working within ten minutes); since round 2
  (CR-6, CR-10) one refresh runs at a time per isolate and every request needing it waits for it (let in or refused
  together), the held keys stay in use meanwhile, each key set carries the time its own answer was asked for, and only
  the newest refresh may install its answer, so an older answer arriving last never brings back a withdrawn key (a
  refresh hung past ten seconds may be replaced); since round 3 (CR-12) the ten minutes run from when the answer was
  asked for, so an answer arriving after them is refused and not kept, and a set's freshness is checked again just
  before a key from it is used; 60 seconds of leeway on `nbf` and `iat`, none on `exp`), `api.ts` (`/api/me`, `/api/usage`,
  `POST /request-access`), `store.ts` (every D1 statement), `body.ts` (the capped reader), `headers.ts` (the `_headers`
  parser and the base headers), `pages.ts` (the server's few fixed pages) and `hourly.ts`. `functions/_middleware.ts`
  is the one Pages Function; `worker/index.ts` the hourly Worker; `migrations/0001_init.sql` the D1 schema.
- **One routing point.** There is no file per endpoint: the middleware answers `/api/me`, `/api/usage` and
  `POST /request-access` itself, any other `/api/*` address with 404, and calls `next()` only for static files. Under
  `/viewer/` it passes only `/viewer/` (and `/viewer`, `/viewer/index.html`, which Pages redirects to it).
- **The headers.** `npm run build` writes `dist/_headers` (the viewer's, the app's and the site's rules, one rule per
  address so no header is set twice) and the same text into `src/server/headers.generated.js` (gitignored), which the
  middleware applies to every response itself, over a base set (`nosniff`, the referrer policy, a minimal
  Permissions-Policy, HSTS); gated responses also get `private, no-store` and `noindex`. A response the middleware
  makes itself gets `default-src 'none'`, or the site's policy for its HTML pages. The build also writes
  `dist/_routes.json` (`include: ["/*"]`, no exclusions) and `dist/404.html`, without which Pages would answer any
  unknown address with the landing page.
- **The path check** reads the address as the request carries it. The Workers runtime, like Node, has already turned a
  `\` into `/` and resolved `.` and `..` segments (also `%2e`), so those arrive tidied and are then gated like any
  other path; `%`, `;` and `//` still arrive and are refused with 400. On the deployed site, Access does not treat
  `/app%2F`, `/app;x` or `/app/%2e%2e/` as `/app` (they passed Access to the origin), which is why the middleware
  refuses them.
- **Refusals.** No or a bad Access assertion on a gated path: 403 (`{"error":"not_signed_in"}` under `/api`, else an
  empty body). A D1 error: 503 (`{"error":"unavailable"}` under `/api`). The "not approved yet" page links to
  `/#request` and is served under the site's CSP, styled by `/site/site.css`.
- **Usage.** The strict schema reuses the app's closed lists (`USAGE_KINDS`, `ERROR_KINDS`, `USAGE_MAX`, one owner);
  answers 200 `{"ok":true}`; the 500-a-day counter is keyed `usage:<email>`.
- **Request access.** A plain HTML form posting `email`, `note` and the honeypot `website` (it works without a script;
  with `/site/site.js`, the landing page shows the same form in a dialog, still a plain POST); the same answer
  whether or not the email already had a pending request; the note at most 500 characters; the body capped at 8 KB; the
  address's count (5) is taken before the day's (30), so one address past its limit doesn't use up everyone's places;
  the address is stored only as HMAC-SHA-256 under `IP_SALT`, and without `IP_SALT` the form fails closed (503). **Not
  built:** the email to the owner through `send_email`, which needs a zone with Email Routing and the owner's verified
  address: with `undergit.dev` (step G). Until then requests are seen in the portal (step F).
- **The hourly Worker** (`undergit-hourly`, cron `0 * * * *`, bound to the same D1) runs retention at 03:00 UTC
  (`RETENTION` in `store.ts`; counters keep today and yesterday). **The sign-in list rewrite is step F's:** it needs
  `CF_API_TOKEN`, created and checked in step F. Until then the Worker reports it as skipped, and the "UnderGit members"
  policy holds the owner alone, written once at its creation. *(Superseded by step F: the Worker now runs the rewrite,
  and since the phase 6 audit only once D1 confirms its owner; see "As built in step F".)*
- **What was created in Cloudflare** (identifiers only in the gitignored `.undergit/`): the D1 database `undergit` (read
  replication disabled; `0001_init.sql` applied through D1's query API and recorded in `d1_migrations`); the Pages
  project `undergit` (direct upload, no Git integration, production branch `main`, Functions fail closed for production
  and preview, compatibility date 2026-12-01, D1 bound as `DB`, the secrets `OWNER_EMAIL`, `ACCESS_TEAM`, `ACCESS_AUD`,
  `ALLOWED_HOSTS` = `undergit.pages.dev`, `IP_SALT` (random) and the plain setting `UNDERGIT_SEATS` = 10; preview has no
  bindings or secrets, so a preview deployment would refuse every host); the Access application "UnderGit" (one-time PIN
  only, 24-hour sessions, not in the App Launcher) on `undergit.pages.dev/app`, `/app/*`, `/admin`, `/admin/*`, `/api`,
  `/api/*` and `*.undergit.pages.dev`, with its own application-scoped policy "UnderGit members" including the owner's
  email alone; the Worker `undergit-hourly`. No other application or policy was changed. The Access application could
  be created only after the Pages project existed ("domain does not belong to zone" before).
- **Not deployed from here: the site's files.** `wrangler pages deploy` failed at its asset upload: the upload uses a
  short-lived token of its own in the `Authorization` header, and this environment's proxy puts the account's
  credential in that header for every request to api.cloudflare.com, so the upload is refused ("Authorization failed").
  Not a missing permission: the project and its settings were written with the same credential. The deployment is
  waiting on the owner's machine: `npm ci && npm run build && npx wrangler pages deploy dist --project-name undergit
  --branch main`.
- **Checked on the deployed hostname so far (2026-12-17, signed out, before any deployment):** every gated address
  (`/app`, `/app/`, `/app/index.html`, the app's scripts, worker, stylesheet, theme and fonts, `/APP/`, `/App/app.js`,
  `//app/`, `/admin`, `/admin/`, `/api`, `/api/me`, `/API/me`, `/api/usage`, `/api/admin/requests`) answers with a
  redirect to Access's sign-in, and so does any `*.undergit.pages.dev` host (a deployment's own address); the
  Functions' fail-closed setting reads back as set. The rest of §9's deployed checks are `test/live/e-deployed-check.ts`
  (public pages and their headers, nothing else under `/viewer/`, the 404 page, the odd spellings refused with 400,
  trailing slashes and `index.html` redirects, the request form's refusals), to run once the files are deployed.
- **Not checkable signed out, so covered by `test/server.test.ts` only:** no assertion, another application's
  assertion, a wrong issuer, no email, an expired token and an unknown key all reach the middleware only through
  Access, which stops them first; a real signed-in session and scan wait on the owner (an email code).

**As built for D-33 (2026-12-17): the landing page's map, and the sections below it.**

- **The sample.** `src/web/build/landing-sample.ts` builds, when the site is built, one snapshot from three test
  fixtures read as one monorepo (`02-vite-supabase` at `apps/shop`, `03-next-boundaries` at `apps/web`,
  `05-edge-functions` at `apps/checkout`), with the same `analyse()` a scan uses, a fixed repository name
  (`undergit-sample`), commit and time, so the page is the same on every build. Today it holds 5 tiers, 18 boxes, 13
  lines (3 imports, 8 Supabase calls, 2 edge function calls), 17 links and 4 findings. The report's `buildMap` and
  `renderMap` draw it (indexed), so the landing page shows exactly what a report would; the build adds only a dotted
  ground behind it. The map also comes as a table (folded), and its caption says it is a sample, not anyone's code,
  and links to the full sample report.
- **Where it sits.** The hero is a centred title, lead and buttons, then the map's card (`figure#hero-map`) at the
  window's width less the map's gutter: a bar (the "Sample" label, the fixtures, the legend), the map, the counts and a
  hint, the caption. The top bar on every public page is full width too (logo at the left edge, controls at the right).
  On a phone the map keeps its natural size and scrolls sideways inside its card.
- **The script.** `/site/hero.js` (`site/hero.ts`, `hero-panel.ts`, `hero-motion.ts`, bundled by Vite with the
  sample's panel data built in as a define), loaded by the landing page only, after `/site/site.js`. It fetches
  nothing and writes no HTML: everything from the snapshot is set as text. It makes every box and line focusable
  (a button with a label); hovering or focusing a box lights its lines and dims the rest; a line or a box opens a
  panel beside the map (under it on a phone): a line's kind, ends, flags and links grouped by calling file (the
  viewer's own `reportOf` and `linesOf`), or a box's lines (each opening its own) and files. Escape closes it and
  returns focus. The legend's kinds are toggle buttons that hide and show their lines. Motion, only when allowed: the
  tiers and boxes rise in column by column, the lines draw themselves (their heads added once drawn), then a small
  pulse travels each line in its direction, both ways on a two-way line (SVG `animateMotion`), paused while the map is
  off screen or the tab hidden. With `prefers-reduced-motion: reduce` the map is drawn finished and has no pulses.
- **Below the map.** The report tour's five tabs each carry a small picture drawn by the build
  (`src/web/build/landing-art.ts`) from the same sample (its findings; its tiers with their boxes and the kinds of
  line; its tables with their row-level security, buckets, RPC and edge functions; its code share and facts) or, for
  Compare, from `compareSnapshots` on fixture 07's two commits. Coverage starts with a strip of language badges
  (Covered or Planned) and shows the row-level security chips and the kinds of line in its cards; "Coming" is numbered
  cards; the sample report has its own band with a picture of fixture 02's map; the footer has columns of links.
- **Unchanged.** The site's CSP (`script-src 'self'`, `style-src 'self'`, `connect-src 'none'`); no inline script or
  style; the report's goldens (the new tokens are in the website's layer only).
- **Tests.** `test/site-hero.test.ts`: the sample is a real, repeatable scan with all five tiers and three kinds; the
  map is in the hero, labelled; no inline script or style; the script is on the landing page only, fetches nothing
  and sets no HTML. In Chromium, at 1440 and 390: the map fills the width, centred, and scrolls sideways on a phone;
  it draws in and has pulses, and has neither with reduced motion; hover and focus light a box's lines; a line opens
  the panel beside the map, Escape returns focus, a box's panel opens its lines; the legend toggles; no console error
  and no request beyond the page's own. `test/site.test.ts`'s motion tests check the map instead of the old window.

**As built for D-34 (2026-12-17): the landing page rebuilt around a graph of its own, and Geist. Where it differs
from "As built for D-33" above, this replaces it.**

- **The sample.** `site/sample-repo/` is a small made-up invoicing app written for this page, "acme-billing": a Vite
  web app (`apps/web`), a shared package (`packages/billing`), a Hono API server (`apps/api`, its files `.server.ts`),
  three Supabase edge functions and the migrations of three tables (one without RLS), a bucket and an RPC function.
  Its files are UnderGit's own, read and never run; it is outside `test/fixtures` (not a golden case) and outside the
  type check (`src/web/tsconfig.json` excludes it). `src/web/build/landing-sample.ts` reads it (from a committed copy
  since round 5, BR-46, below) with the same
  `analyse()` a scan uses, a fixed name, commit and time, so the page is the same on every build, and takes the map
  model (`buildMap`, the RPC box opened out by function). It keeps the boxes that have a line, leaving out the folders
  whose lines all stay inside their own tier (`apps/web/src`, `apps/web/src/lib`, `apps/api/src`,
  `supabase/functions/_shared`, named in the caption); it adds no box, line or finding. Today: 16 boxes in five tiers,
  19 lines (5 imports, 11 Supabase calls, 3 edge function calls), and the scan's warning that browser code reads
  `public.invoices` without RLS in the migrations, which the graph ends on. What the readout says of each box and line
  (its files, its links by file, as the viewer's `reportOf` and `linesOf` group them) is built here too.
- **The drawing.** `src/web/build/landing-layout.ts` lays the graph out twice, in the sizes of the `--hero-graph-*` and
  `--hero-phone-*` tokens (read with `tokenPx`, as the report's map reads its own). Wide: the tiers as five columns; a
  line that skips a tier passes through it as a point of its own; each column is ordered by barycentre sweeps and
  neighbour swaps, keeping the order with the fewest crossings (4 today); each box is placed as near its neighbours as
  the gaps allow, leaning a little towards the middle so a short column doesn't drift; ports are spread along a box's
  side in the order of their other ends; each line is a cubic curve with level ends, drawn from its own start. The
  finding hangs under its box. Phone: the tiers as rows, every box under the last in the wide drawing's order, each
  line an arc in the gutter at the right; a box's lines of one kind going one way share one trunk, each trunk in the
  innermost lane free over its span. `src/web/build/landing-graph.ts` writes both as SVG (ids `hg` and `hp`): the
  ground (a wash in the data colours, a dot grid, a vignette, all inside the SVG), the tier bands and names, a blurred
  halo under each line, the lines with their heads, the boxes (icon, name, detail, RLS dot) as focusable buttons, the
  finding, and the scan's beam. Every text goes through `html`; the page is complete and still without its script.
- **Where it sits.** The hero is the headline, one line, the three actions, then the card (`figure#hero-map`): the bar
  (the "Sample" label, `acme-billing`, the legend's toggles), the stage with both drawings (the wide one at most the
  window's height less `--hero-graph-above`, so it is whole on the first screen at 1440 × 900 and 1920 × 1080; the
  phone one under 760 px), the readout, the caption and the folded table of every line.
- **The script.** `/site/hero.js` (`site/hero.ts`, `site/hero-motion.ts`; D-33's `hero-panel.ts` is gone), about
  14.6 KB as bundled (3.4 KB gzipped, of which about 3.1 KB is the sample's readout text), against D-33's 21 KB. It
  fetches nothing and sets text only. Hovering or focusing a box traces it: its lines and halos lit, the boxes at
  their other ends marked, everything else stepped back, the readout saying what the box holds and uses; a line does
  the same for itself. A click, a tap, Enter or Space presses a box (it stays traced, `aria-pressed`); again, Escape
  or a tap on the ground lets it go. The legend hides or shows a kind in both drawings. On a phone the readout sticks
  to the bottom of the screen only while something is traced. Motion, only when allowed, with the Web Animations API:
  the beam sweeps across the shown drawing (down it on a phone); each tier lights as it passes, its boxes come up, the
  lines leaving it draw to their heads; the finding comes in under its box; then a short pulse travels each line in
  its direction, tier after tier through one cycle. Every animation fills only before it starts, so the page's own
  drawing is the finished state; all are paused while the card is off screen or the tab hidden. With
  `prefers-reduced-motion: reduce` nothing moves.
- **Below the graph.** Rules between sections in the graph's own line (a port, a curve, a head, a halo), one kind's
  colour each; section titles a step smaller and less space between sections. `site/site.ts` no longer hides parts
  until they are scrolled to (D-33's reveals left blank gaps in a page captured whole or printed), and the old
  example scan's dead code is gone. The tour's pictures are drawn from the new sample; the sample report (fixture 02)
  is unchanged.
- **Geist.** `--font-display` is Geist 600 (`design-system/fonts/Geist-SemiBold.woff2`, from the npm package `geist`
  1.9.2), in the report, viewer, app, portal and site alike; Bricolage Grotesque is removed. The report's goldens
  change in the font, its weights and tracking, and the style's CSP hash only.
- **Unchanged.** The site's CSP; no inline script or style; no new dependency.
- **Tests.** `test/site-hero.test.ts`: the sample is a real, repeatable scan whose every box and line is one of the
  map model's, no name repeated, its finding the scan's; the graph is in the hero, labelled, with its table; no inline
  script or style, the script fetches nothing, sets no HTML and stays under 16 KB. In Chromium: the whole graph inside
  the first screen at 1440 × 900 and 1920 × 1080; no text overlapping another, no box overlapping another or the
  finding, no line running through a box not its own, each name inside its box; at 390 px the phone drawing at its own
  size, its texts clear, no sideways scroll; tracing on hover, focus and press, released by Escape; the legend in both
  drawings; with reduced motion no animation, every line whole, the finding shown; with motion, the sweep lights all
  five tiers, ends on the finding, the pulses run and pause off screen; every section shown without scrolling (the
  blank-gap bug, which failed first); no console message, no request beyond the page's own.

**D-34 addendum (2026-12-17): the graph on the page itself, and a simpler top bar.** Where it differs from the above:

- **Where it sits.** `figure#hero-map` has no card and no frame: the legend's row (`.site-legend`, borderless
  switches), the stage with both drawings and the wide readout laid over the stage's foot (seen only while something
  is traced, `.is-reading`), the phone's readout, then one line (`figcaption#hero-graph-caption`: "`acme-billing`, a
  made-up app, as UnderGit reads it") beside the folded table ("as a table"). The wide figure is at most
  `--hero-graph-max` and nearly the window's width. The drawing's fade (`.g-fade`) is the page's colour
  (`--hero-graph-ground` is `--page`), stretched to touch every edge, so the wash and the dots fade into the page; the
  bands are drawn only while the beam passes. The tier names are `--type-label-small` in `--text-quiet`. The layout
  leans each tier towards a stack from the top of the tallest tier, not its middle, so a short column sits under its
  title; still 4 crossings.
- **The headline** is `--type-display` in one colour, the line over it `--text-quiet` with its dot inline. Under 760
  px the line over it and the lede lose their second clause, and the actions and legend are compact.
- **The theme button.** `src/web/build/theme-button.ts` writes one `<button class="theme-cycle">` with three icons;
  `src/web/controls.css` shows the one for the current choice (from `data-theme` on `<html>`). `src/web/app/ui/
  theme-cycle.ts` steps it Auto → Light → Dark through `window.gvTheme.set` (stored as `gv-theme`, as before) and sets
  its `aria-label` and `title` ("Theme: Light. Change to Dark"). The site's top bar (`src/web/build/site.ts`), the
  app's and the portal's (their `index.html` carry a `<!--theme-button-->` marker, filled at build) all use it; the
  app also tells its embedded viewer. The report and the viewer keep the segmented switch of §5; the server's error
  pages (`src/server/pages.ts`) have no theme control and are unchanged.
- **The site's top bar**: the home link, "What it shows" and "Coverage", the theme button (hidden under 760 px),
  "Sign in" as a plain link to `/app/`, and "Request access", the one solid button, which opens the request dialog.
  The "Sample" link and the "Sign in" menu are gone (the footer still links the sample report).
- **Tests.** `test/site-topbar.test.ts`: the same bar on every site page, one solid button, the theme button in the
  app and the portal; in Chromium the button's cycle, its name, title and icon, the kept choice after a reload, the
  keyboard, the request dialog from the bar, a phone's bar. `test/site-hero.test.ts`: no card or framed panel (no
  background, shadow or border inside the figure but its controls), one short caption line, the headline in one
  colour without an underline, the caption's words all from the scan.

**Codex review 6 round 3 (2026-12-17), where it differs from the above** (`docs/reviews/codex-6/answers-3.md`):

- **The sample's walk** (BR-17) refuses a symlink anywhere, the root included, and anything neither a file nor a
  folder, and reads each file through `readNoFollow` (`src/node/files.ts`), checked to be inside the sample's real
  path. `scanSample()` scans afresh; `sampleSnapshot()` is the cached one the build uses.
- **The words** (BR-22, BR-29, BR-30): the legend counts lines; a line's readout counts its places, each import or
  call once ("3 Supabase calls · insert in invoices.server.ts:12; update in invoices.server.ts:18,
  payments.server.ts:10"); a table's RLS tone comes from `rlsLabel()` through the map model (`MapNode.tone`), not
  from its words. The tour and privacy lines say only what the product does.
- **The table** (BR-24) adds an Evidence column (each link's doing and file:line) and a footer with the finding, its
  rule and who reads the table; a box's accessible name includes the finding drawn under it.
- **Markers** (BR-26) are replaced with a callback everywhere (`fillLanding`, `theme-button.ts`), so `$&` or `$$` in a
  scanned name stays text.
- **Lines and focus** (BR-25): the lines use `--hero-edge-*`, 3:1 or more on the page and each wash, light and dark;
  keyboard focus is its own ring (`.g-focus`) that stays at full strength while the pointer traces another box.
- **Motion** (BR-27, BR-31): the observer watches the stage, not the figure, so the open table alone pauses it; only
  the shown drawing moves (the other is paused, and the phone's gets its pulses when first shown); a change to reduced
  motion while the page is open stops everything and leaves the finished drawing. Its sizes are tokens read at start.
- **Tablets** (BR-28): from 1100 px down the phone drawing is used, at most `--hero-phone-max` wide and centred, its
  readout sticky; checked at 768 × 1024 and 1024 × 768 (labels drawn at 11 px or more, none clashing, no sideways
  scroll). Round 4 (BR-40) moves this switch to 1360 px (`NARROW` in `hero-motion.ts`, the graph's own switch in
  `site-hero.css`, not a page layout width): the wide drawing is 1404 units across with 12-unit labels, so it is used
  only where it is drawn 1287 px wide or more, with room for a scrollbar, and its height is at least `--hero-graph-min`
  (`--layout-hero-legible`, 500 px), so a short window no longer shrinks it. Measured: 768 × 1024, 1024 × 768,
  1101 × 1024, 1280 × 720 and 1360 × 900 draw the phone drawing at 13.1 px; 1361 × 768 to 1600 × 900, short windows
  included, the wide one at 11.3 px; 1920 × 1080 at 13.7 px.
- **The theme** (BR-23): the sample page hands each choice to its open viewer; on a phone the device's setting is
  shown without overwriting the stored choice (`site/theme-narrow.js`, appended to the site's `theme.js`).
- **Tests:** `test/landing-sample.test.ts`, `test/hero-tokens.test.ts`, `test/site-hero-access.test.ts` (Chromium),
  and `test/site-hero.test.ts` made stricter (independent scans, exact line multiset, the finding's references,
  hostile names through the whole page, every legend switch in both drawings on both layouts; BR-33).

**Codex review 6 round 4 (2026-12-17), where it differs from the above** (`docs/reviews/codex-6/answers-4.md`):

- **The sample's reads are anchored** (BR-34, `src/node/anchored.ts`; replaced in round 5, BR-46, below: the build no
  longer reads the folder, and `anchored.ts` is gone). Node has no `openat`, so every folder and file
  is pinned by identity (device and inode): the walk opens each folder without following a symlink and checks through
  the descriptor that it is the folder it listed, still reached from the root without a symlink; a read checks every
  folder on the way (none a symlink, each the folder the walk found), opens the file without following a symlink or
  waiting on a FIFO, and checks through the descriptor, before a byte is read, that it is the file the walk found. A
  folder swapped for a symlink, or a file for another, after the walk stops the build unread. `scanSample(dir, hooks)`
  has two test seams (after the walk; just before each open). Tests: `test/landing-sample-race.test.ts`, which records
  every read by the file it came from.
- **Evidence by target** (BR-38, `map-lines.ts`): a table or bucket link's operations and calls are the access facts its
  file makes to that very table or bucket, and an RPC link's the call sites its function's fact keeps (`Row.callsAt`);
  so a source line that touches two tables gives each its own operations, and two calls on one line count as two. The
  viewer's map panel and the landing readout share it. Where the snapshot keeps only distinct places (imports, edge
  function calls), the readout counts "places".
- **Motion** (BR-39, BR-41): `site.ts` reads the reduced-motion query each time it would start an animation, and on the
  change cancels the counters' pending frames and shows their numbers; a box the keyboard reaches during the sweep has
  its reveal finished at once, so its focus ring isn't dimmed.
- **Words** (BR-42): the tour's Code panel says what the Code view holds (files and lines by kind, where application
  code runs, the TypeScript conversion) and that the Files view lists every file, its kind, language and size.

**Codex review 6 round 5 (2026-12-17), where it differs from the above** (`docs/reviews/codex-6/answers-5.md`):

- **The sample is a committed module** (BR-46). Node has no `openat`, so a reader that names files by path can't be
  anchored against a folder swapped and swapped back between its checks; round 4's anchored walk let outside bytes be
  read that way. The build no longer reads `site/sample-repo/` at all: `src/web/build/sample-files.ts`, generated from
  it by `npm run sample:bundle` (`src/web/build/sample-bundle.ts`) and committed, holds every file's path and text,
  frozen, and `scanSample()` scans that in memory (`scanSample(files)` scans a variant, for the tests). The generator
  runs by hand (since round 6, BR-53 below, from a commit's tree instead of the folder); its reader refused a symlink
  anywhere, the folder itself too, anything neither a file nor a folder (never opening a FIFO), a file changed between
  its listing and its read, and text that isn't UTF-8, and its output is a diff read before it is committed.
  `test/landing-sample-source.test.ts`: with every filesystem call on the folder trapped (recorded and refused), the
  build makes the same snapshot and page; the module holds exactly the folder's files, byte for byte, and is what the
  generator writes now; the generator's refusals. `src/node/anchored.ts` and its race tests are removed. The snapshot
  and the page are byte for byte what they were.
- **Evidence by arrow** (BR-48, BR-49): a line's readout and table rows come from that arrow's own links (`e.rels`),
  never the opposite arrow's; an import or edge function line lists each place once, by its full path and line,
  naming every target imported there ("1 place · imports format.ts, tax.ts in both.server.ts:1").
- **Motion** (BR-50): a box that already has focus when a sweep starts (reduced motion turned off while the page is
  open) is left out of the reveal, so it is never dimmed.

**Codex review 6 round 6 (2026-12-17), where it differs from the above** (`docs/reviews/codex-6/answers-6.md`):

- **The module is written from a commit's tree** (BR-53). Round 5's generator walked the folder by path, so a folder
  swapped for a symlink as it was listed let it bundle an outside file's text; and its descriptor check accepted an
  edit made in place, which the text above calls refused. `npm run sample:bundle` now reads the sample from a Git tree,
  HEAD's unless a commit is named (`npm run sample:bundle -- <commit>`): `git ls-tree -r -z` lists it, every entry
  is checked before any file's contents are read (only regular files, modes 100644 and 100755; a symlink, the sample
  itself one too, or a submodule refuses the whole sample), then `git cat-file blob` reads each file by its id, and
  text that isn't UTF-8 is refused. Git runs with arguments (no shell), on UnderGit's own repository only. The
  generator never opens the folder, so an edit reaches the module only once it is committed: edit, commit, run
  `npm run sample:bundle`, commit the module. The folder walk, its FIFO handling and its descriptor check are gone.
  `test/landing-sample-source.test.ts`: the module is exactly HEAD's sample, byte for byte (compared with HEAD's tree,
  not the folder: the tree is what the generator reads and every checkout of the commit holds; the folder is a working
  copy), and an uncommitted edit of the folder fails a test; the generator, with every filesystem call on a sample
  folder trapped, writes the module as it is; temporary repositories: a folder swapped for a symlink out of the sample
  (before the run, and as a walker lists it) leaves the output the committed sample's; a named commit is read whatever
  the folder holds; a symlink beside a regular file, a folder symlink, the sample itself a symlink, a submodule, text
  that isn't UTF-8 and a commit with no sample are refused.
- **Every file name kept** (BR-54): the module's keys are computed (`["__proto__"]: …`), so a file named `__proto__`
  is an entry like any other (an object literal's `"__proto__":` would set the prototype instead).
- **Targets told apart** (BR-55): an import line's evidence keeps each target by its full path, and names it by as
  much of its path as tells it apart from the line's other targets ("imports a/index.ts, b/index.ts in
  both.server.ts:1"); the readout names a line's places, and a box's files, the same way. The sample's page is
  unchanged (its names are all distinct).
- **The real build under the trap** (BR-56): the test runs `buildPublicSite` itself, into a temporary folder, with
  every filesystem call on the sample's folder (by `node:fs` and `node:fs/promises`, in UnderGit's own modules)
  refused, and checks that it writes the landing page's graph. Vite and the other dependencies read files through
  their own copies of `node:fs`, which the trap doesn't see; none of them is given a path in the sample.

**Codex review 6 round 7 (2026-12-17), where it differs from the above** (`docs/reviews/codex-6/answers-7.md`):

- **Git in this checkout only** (BR-59): the generator runs Git as `git -C <UnderGit's folder>`, the folder found from
  the generator's own location, with the caller's environment less every `GIT_*` variable (`GIT_DIR`,
  `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_COMMON_DIR`,
  `GIT_NAMESPACE`, `GIT_CONFIG_*` and the rest) and with `GIT_CEILING_DIRECTORIES` set to that folder's parent, so a
  shell set up for another checkout can't choose its sample, and a folder that isn't a repository of its own is
  refused rather than read as the repository around it. The test's own HEAD check runs Git the same way, written
  apart (an environment of its own, not the generator's helper), and reads names NUL-delimited (`ls-tree -z`, BR-61),
  so a file named `café.ts` is compared by its real name. Tested with two temporary repositories whose samples
  differ, `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` pointing at the other.
- **The trap while the build loads** (BR-62): the test arms the trap, then loads the build's modules afresh
  (`vi.resetModules()` and a dynamic import of `site.ts`), so a read made as a module loads is caught; the trap also
  wraps `node:fs`'s `promises` object. Checked against a read at the top level of `site.ts` and one through
  `fs.promises` inside `buildPublicSite`: both fail the test.

**Codex review 6 round 8 (2026-12-18), where it differs from the above** (`docs/reviews/codex-6/answers-8.md`):

- **Git offline, and the commit's own objects** (BR-65, BR-66): the generator's Git runs with the CLI's offline
  safeguards (`src/node/git.ts`): `GIT_NO_LAZY_FETCH=1`, `-c protocol.allow=never`, `GIT_PROTOCOL_FROM_USER=0`,
  `GIT_TERMINAL_PROMPT=0`, `GIT_NO_REPLACE_OBJECTS=1` beside `--no-replace-objects`, and `GIT_OPTIONAL_LOCKS=0`. A tree
  or a file a partial clone doesn't hold is refused with a message that says so ("…isn't in this checkout (a partial
  clone?), and UnderGit never fetches it"), never fetched from its promisor remote. The test's own HEAD check runs Git
  the same way, written apart, so it neither fetches nor reads a replacement ref's blob. Tested with a partial clone
  (`--filter=blob:none`, over `file://` from a folder beside it, no network) whose blobs must still be missing after
  both readers fail, and with a replacement ref on a sample file: both readers read the commit's own blob.
- **The trap by path components** (BR-67): the test's filesystem trap turns what a call is given into a path (a file
  URL decoded, so `%2D` is a hyphen; a Buffer; a string resolved against the working folder), applies `.` and `..`,
  splits on either separator and compares components in any case, so `site/sample-repo` is caught however it is
  spelled; a path that reaches the folder through a symlink is caught by its real path too. Tested through the mocked
  `node:fs`, `fs.promises` and `node:fs/promises` with eight spellings, and paths merely near the folder let through.

**Codex review 6 round 9 (2026-12-18), where it differs from the above** (`docs/reviews/codex-6/answers-9.md`):

- **No transport, whatever a user's settings allow** (BR-71): round 8's `-c protocol.allow=never` is only a default,
  which a user's `protocol.<name>.allow=always` outranks (even with `GIT_PROTOCOL_FROM_USER=0`); round 8 overstated it
  above as "no transport". Both readers (the generator, `gitEnv` in `sample-bundle.ts`, and the test's HEAD check)
  and the command line's Git (`src/node/git.ts`) now also set an empty `GIT_ALLOW_PROTOCOL`, which allows no transport
  and wins over every `protocol.*` setting. The partial-clone fixture's clone runs with none of the caller's Git
  settings (`HOME` and `XDG_CONFIG_HOME` an empty temporary folder, `GIT_CONFIG_NOSYSTEM=1`,
  `GIT_CONFIG_GLOBAL=/dev/null`) and `GIT_ALLOW_PROTOCOL=file`, so a user's `url.*.insteadOf` can't turn its
  `file://` source into a network address, and a rewrite would be refused, not followed. Tested with a user's settings
  that rewrite `file://` to `https://127.0.0.1:9/` and allow every transport: the fixture still clones from its local
  source, and every reader is refused the transport before any connection (`test/landing-sample-git.test.ts`,
  `test/cli-git-offline.test.ts`). Round 10 (BR-75) corrects how: those tests cloned and listed the rewritten `https`
  address, so a broken guard would have made them connect. Now a rewrite is only looked up (`ls-remote --get-url`,
  which connects to nothing), the transport lists are checked as values before Git is asked anything, and Git's
  enforcement of them is shown only against local `file://` sources (an empty list refuses even the file transport a
  user's settings allow). The fixture checks that its own address isn't rewritten, and that it may use the file
  transport alone, before it clones. Round 11 (BR-78): the readers' enforcement checks still read the system's Git
  configuration, so a system `url.*.insteadOf` turning `file://` into `https` gave them a refusal for the wrong
  transport, and with the HEAD check's Git also broken (its empty list dropped) its listing could have connected.
  Every check that lets Git use a transport now runs with Git's configuration in the test's hands: the HEAD check's
  Git reads no system file (`GIT_CONFIG_NOSYSTEM=1` in `headEnv`), the generator's environment is given
  `GIT_CONFIG_NOSYSTEM=1` and a temporary user file by the test (it passes no `GIT_*` variable on itself), and each
  listing is preceded by asking the same Git, with the same settings, what the address resolves to
  (`ls-remote --get-url`): only a local `file://` address is ever listed. Before a reader reads a partial clone, its
  promisor remote is resolved the same way and must be the local source. The generator reads the system's
  configuration in use, so on a machine whose system file rewrites `file://` those two checks stop at that lookup,
  before the generator reads anything. Round 12 (BR-80): that check looked only at `origin`, and the generator's Git
  read the machine's system file, which could name a second promisor remote with an `https` address that a broken
  guard would let Git try. Every test that has a reader read a partial clone now runs it with Git's configuration the
  test's, the generator's Git too: it passes no `GIT_*` variable on, so the test mocks `node:child_process` and, while
  `configured` runs, gives every Git it starts `GIT_CONFIG_NOSYSTEM=1`, a temporary user file (`GIT_CONFIG_GLOBAL`)
  and a temporary `HOME` and `XDG_CONFIG_HOME` (`test/helpers/git-config.ts`; the generator itself is unchanged and
  still reads the system file in use). Before either reader reads, its own Git, run as it runs it, must read no
  system file, and the promisor remotes it sees from every file in force (`extensions.partialClone`, and every
  remote with `promisor` true or a `partialCloneFilter`) must be exactly one, `origin`, resolving to the local
  `file://` source. A second promisor remote with an `https` address in the user's file fails the check before
  either reader runs (it is only ever looked up). Round 11's stop on a machine whose system file rewrites `file://`
  no longer applies to these checks.
- **The trap resolves before it normalises** (BR-72): the trap gives the system's own realpath the path as written,
  so a symlink followed by `..` (`alias/../sample-repo/README.md`, the alias pointing at `site/pages`) is resolved as
  `fs` would read it, and only then are the components matched. `test/landing-sample-source.test.ts` was split in two
  (the generator's Git now in `test/landing-sample-git.test.ts`; the trap and Git helpers in `test/helpers/`).
- **No Git through PATH** (round 17, BR-92..94): the generator and every test that starts Git run it at the absolute
  path `gitBinary()` finds (absolute PATH entries only), so a `git` in the working folder never runs.
  `test/helpers/spawn-guard.ts` reads each file's syntax (via ts-morph's TypeScript) and reports every child-process
  call whose program is a literal `git`, a shell, `exec`/`execSync`, or a program it cannot read. It scans all of
  `src/` (one reviewed exception: the browser opener in `src/node/open.ts`) and every test file.
  Round 18 (BR-95..98): it also reports options that ask for a shell or that it can't read, and follows the module
  used straight from an inline `import()`/`require()` (loaded anywhere else, it is reported). Both scans read every
  `.ts`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs` file. In `src/` only `src/node/git.ts` and the sample generator may
  start Git, and the opener's one diagnostic is expected exactly once.

**As built in step F (2026-12-17), where it differs from the above or adds to it. Code only: nothing was deployed or
written to Cloudflare in step F; deployment waits on the owner.**

- **Where it is.** `src/server/admin.ts` (the `/api/admin/*` routes, the write checks), `src/server/membership.ts` (the
  membership formula, approve, remove, the sign-in list rewrite, the portal's view of people), `src/server/cloudflare.ts`
  (every Cloudflare call, each answer checked for shape), the membership statements in `src/server/store.ts`; the page
  in `src/web/admin/` (`index.html`, `main.ts`, `admin.css`), built by `src/web/build/admin.ts` into `dist/admin/` the
  way the app is (one script, one stylesheet: the three layers, `report.css`, the website's layer, the app's `app.css` and `admin.css`; the
  fonts and `theme.js` beside them), with its own `_headers` rule (CSP `default-src 'self'; connect-src 'self'`, no
  frame, no form; `private, no-store`; `noindex`).
- **The routes.** `GET requests`, `POST requests/approve {id, version}`, `POST requests/decline {id}`, `GET people`,
  `POST people/add {email, version}`, `POST people/remove {email, version}`, `POST sign-in-list/rewrite {}`, `GET usage`
  (the last 30 days by UTC day and by person), `GET cloudflare`. Unknown addresses 404, wrong methods 405, a D1 error
  503. **Writes** need the request's own `Origin`, `Content-Type: application/json`, the header `X-UnderGit-Portal: 1`
  (403 / 415 otherwise), a body under 1 KB and exactly the listed fields.
- **Two version checks.** `version` is the person's grant version as the portal showed it (0 for no row): a change to
  the same person made since is refused with `changed` (the page reloads). The `membership` revision serializes changes
  to different people: each batch first writes the grant, guarded by the revision read at the start, that version and,
  for an approval, the allocation counted again from the rows as they are; then advances the revision only if that
  write happened. A moved revision is evaluated once more from fresh reads, then refused with `busy` ("someone else
  changed the list; try again"). Refusals: `owner` 403, `invalid` 400, `changed` / `busy` / `allocation_full` /
  `no_account_seats` / `other_policies` 409, `seats_unknown` / `not_configured` 503.
- **Seats.** `free = ACCOUNT_SEATS − (Access users with access_seat or gateway_seat)`: a user holds a seat through
  Access or through Gateway / WARP, counted once (audit P6-3; Cloudflare's seat documentation; untested against
  Cloudflare, where step E saw no Gateway seat). The account's limit can't be read with the
  planned permissions, so it is a setting, `ACCOUNT_SEATS` (50 on the Free plan; not a secret). Missing, the seat data or
  the sign-in list unreadable, or a list holding a rule that isn't one email (it could admit anyone): `seats_unknown`.
  The seat count uses only a listing shown to be complete (Codex CR-2, both rounds): every user with an `id` and both
  `access_seat` and `gateway_seat` as booleans (a missing flag isn't read as false), no id or email twice on any
  page or across pages; every page's `result_info` numbered as asked, with a `count` equal to its length, and the same
  `per_page`, `total_count` and `total_pages` as the first page, `total_pages` following from the total and the page
  size, every page but the last full; and the distinct users read adding up to the total. Otherwise `seats_unknown`
  (fail closed: untested against Cloudflare's real paging, so a shape it doesn't send would refuse every approval). The approval of a request and its `approved` status are one batch, and the grant in it is written
  only if the request is still pending then (Codex CR-1): a request declined in another tab while the approval read
  Cloudflare grants nothing, and the approval answers `changed`. Each statement after a batch's first also requires
  SQLite's `changes() = 1` for the statement before it (CR-11), so a batch that lost to another change leaves the
  request as it was (tested on SQLite through `node:sqlite`; not yet on D1 itself).
- **No redirects from Cloudflare (Codex CR-7).** Every Cloudflare API call, read or write, is made with
  `redirect: "error"`: a redirect is never followed, so the token and a policy body holding approved emails reach no
  other host; it reads as Cloudflare unreachable (`seats_unknown` for an approval, `failed` for a rewrite).
- **The rewrite.** PUT of the whole policy (name "UnderGit members", `allow`, include = the owner plus every `active`
  grant, nothing excluded or required), then a read-back compared with D1 read again; up to three more writes, then
  `out-of-step`, left to the hourly run. It answers `in-step`, `out-of-step`, `failed` or `not-configured` (no
  token, account, application, policy or owner: nothing is written). The policy is addressed only by
  `ACCESS_POLICY_ID` under `ACCESS_APP_ID` in `CF_ACCOUNT_ID` (hex and hyphens only, so no other path can be named).
  The hourly Worker runs it every hour, then retention at 03:00 UTC whatever the rewrite did.
- **The hourly Worker checks whose list it writes (audit P6-11).** When the owner's portal loads its people, the site
  (signed in through Access) records the SHA-256 of the canonical `OWNER_EMAIL` in D1's `settings` (written only when
  it differs; never the email itself). The Worker rewrites only when its own `OWNER_EMAIL` hashes to that value:
  before the owner's first portal visit it answers `owner-unconfirmed`, with another email `owner-mismatch`, and
  writes nothing either way (retention still runs). So a Worker whose secret differs from the site's can't write a
  list without the real owner every hour. Approvals and removals in the portal rewrite the list as before.
- **Other policies on the application (audit P6-11).** The portal and every approval also read the UnderGit Access
  application's list of policies (`GET …/access/apps/{app}/policies`, read only, with the token's existing "Access
  apps and policies" permission). Any policy other than the configured "UnderGit members" could let people sign in,
  and take seats, outside the list: the portal warns and names it (`other_policies`), and approvals are refused with
  `other_policies` (409) until it is removed in the dashboard; if the list can't be read, `policies_unreadable` and
  approvals are refused as `seats_unknown`. Removals are never blocked.
- **One owner per rule (audit P6-5).** The email rule (`canonicalEmail`, `validEmail`) is `src/server/email.ts`, used
  by the request form, the portal's server and page, and the app; GitHub's owner and repository names are
  `src/web/app/github/names.ts`; every `_headers` rule is built from the middleware's `BASE_HEADERS` (`headerRule` in
  `src/server/headers.ts`); the viewer's slider orders findings with the core's `byId` (`withLargeFileThreshold` in
  `rules.ts`), and the GitHub source checks a scope with the core's `scopeFound`.
- **The notices (audit P6-7).** `THIRD-PARTY-NOTICES.txt` (TypeScript 6.0.2 with its Apache-2.0 licence and its own
  third-party notices; @ts-morph/common and zod, MIT; the three fonts, SIL OFL 1.1) is served at
  `/third-party-notices.txt` and linked beside the source link in every footer (`src/server/links.ts`). The fonts'
  licences sit beside the fonts in each `fonts/` folder, and the bundles keep their licence comments (Vite's
  `comments.legal`). The build stops if Vite reports a bundled package the notices don't name at its version.
- **The portal's view (AR-26).** `GET people` reads D1, the policy and the Access users when the page loads and gives
  each person "on the sign-in list" / "not on it" / "unknown" and "holds a seat" / "no seat yet" / "unknown", with the
  time each was read; warnings for a list out of step, non-members listed, members not listed, rules that aren't
  emails, fewer free seats than `may_take`, membership above the allocation (AR-28), removed people still holding a
  seat (with the dashboard step), and either read failing. "Rewrite the sign-in list now" is a button.
- **New settings,** none in the repository (Pages secrets, and the Worker's secrets for its rewrite): `CF_ACCOUNT_ID`,
  `ACCESS_APP_ID`, `ACCESS_POLICY_ID`, `PAGES_SCRIPT_NAME` (the project's production script name as the analytics name
  it, `pages-worker--<id>-production`), and the plain setting `ACCOUNT_SEATS`.
- **The Cloudflare data, checked from here with one read-only call each (2026-12-17, the session's own credential,
  which holds Access read permissions and account analytics; the permissions of `CF_API_TOKEN`, not created yet, are
  not checked):**
  - Access users (`GET /accounts/{account}/access/users`): **available** (18 users, all holding a seat).
  - The "UnderGit members" policy (`GET …/access/apps/{app}/policies/{policy}`): **available** (one email include, the
    owner; nothing excluded or required). Writing it was not tried (no writes in step F).
  - GraphQL `pagesFunctionsInvocationsAdaptiveGroups` (requests, errors, subrequests, wall time, CPU quantiles; by
    `scriptName` and date): **available**; history 90 days, at most 32 days per query. UnderGit's script had no rows
    (the site isn't deployed).
  - GraphQL `workersInvocationsAdaptive` (the hourly Worker): **available**, same limits; no rows yet.
  - GraphQL `accessLoginRequestsAdaptiveGroups` (sign-ins by application, let in or refused; it names users by id,
    not email): **available**; 90 days kept, at most one week per query, so the portal shows the last 7 days. No
    UnderGit sign-ins yet.
  - The Access audit log with emails (`GET …/access/logs/access_requests`): **unavailable** to this credential
    ("Authentication error", 403). The portal reads the last 24 hours and shows "unavailable" until a token with
    Access audit logs read answers. The account's general audit log (`GET …/audit_logs`) was refused too; not used.
  Every number the portal shows has its period beside it; a refused or missing one is "unavailable (reason)", never
  zero.
- **Tests.** `test/admin.test.ts` (every §10 case for the portal, seats and the sign-in list, through the middleware
  with a fake D1, fake Access tokens and a mocked Cloudflare API, `test/helpers/fake-cloudflare.ts`, which refuses
  and records any other address) and `test/admin-page.test.ts` (the built page in Chromium, its APIs answered by the
  real middleware: stored markup shown as text, approve and remove from the page, the owner refused, no CSP violation,
  nothing outside the site). `FakeD1` gained `beforeBatch` (to land another change between a handler's reads and its
  batch) and returns the rows of a reading statement in a batch, as D1 does.
- **Not done, waiting on the owner:** creating `CF_API_TOKEN` with the four permissions of "Secrets" and checking each
  against the account (then the audit log may become available); setting the new secrets on the Pages project and the
  Worker; deploying the site and the Worker; §10's deployed removal test with a second identity of the owner's. The
  policy PUT, the GraphQL queries' behaviour with that token and Cloudflare's answer at the seat limit are untested.

## 10. Tests

- **Golden baseline (§4, AR-3):** the current command line's outputs, recorded before the split, reproduced byte for
  byte after it.
- **Core:**
  - the existing suite, unchanged;
  - the hash and path helpers against Node, and the hash against git's blob ids;
  - the text decoder: BOM, invalid UTF-8;
  - the built-in module list against Node 22.18's;
  - the tar reader against `tar` output: long names, duplicates, hostile entries (`../`, links), highly compressed and
    malformed archives.
- **Parity (§4):** every fixture through the fake GitHub, by both transports.
  - The archive cases: `export-ignore`, `export-subst`, LFS pointers, executable files, symlinks, submodules,
    duplicate paths.
  - Repository identity: the same repository, a fork, an unrelated repository, a root past the budget.
- **GitHub source:**
  - recorded responses: a truncated tree, a truncated subtree, 401, 404;
  - `403` for a permission failure while rate headers show allowance left;
  - secondary throttling with `Retry-After` and without it; `429`;
  - primary exhaustion;
  - a public repository with no token: the request allowance, and the ask for a token when it won't do;
  - a refused redirect;
  - oversized declarations;
  - each limit of §5, including Stop during download, during unpacking and during analysis.
- **Functions:** each handler called in Node with a `Request` and a fake `env` (D1 in memory, Access and Cloudflare
  APIs mocked):
  - the JWT checks: a wrong audience, a wrong issuer, no email, an expiry, an unknown key, a key rotation, a bad
    signature, `alg` other than RS256;
  - unknown hosts;
  - the approval check: no grant, a `removed` grant, an `active` grant, the owner with no row, a D1 error (refused);
  - owner-only answering 404 to everyone else, and the write checks;
  - request-access limits under concurrent submissions;
  - usage: malicious values in otherwise valid fields, a body with no `Content-Length`;
  - approval and removal: concurrent changes to the same person (the version check lets one win, the other is told to
    reload);
  - the response matrix: every row, for no grant, a removed grant, an approved non-owner and the owner; the next
    `/api` call from an open app after removal gets `not_approved`;
  - the sign-in list (with a mocked Access API): always the owner plus D1's `active` grants; a failed rewrite leaves
    the approved person off the list and a removed one still refused by D1; an older full write landing after a newer
    one (also after the newer one finished): the read-back retries, the portal shows "out of step" from its own read
    of the policy, and the hourly rewrite repairs it; the hourly rewrite runs with nothing changed;
  - seats (mocked): one free seat and two approvals in a row before either signs in (the second refused); an
    allocation of ten, the owner without a grant and nine others active (a tenth refused); an owner who also has a
    grant row (counted once); a removed person who never signed in, still listed after a failed rewrite (counted in
    `may_take`); an older list write restoring a removed person after an approval (the portal warns); the sign-in
    list unreadable (approval refused); an approval with an old revision (re-evaluated, then refused, nothing
    written); two approvals either side of midnight UTC and retention running during one (the revision row is
    unaffected); the allocation lowered below current membership (a removal succeeds, approvals stay refused); two
    approvals at once for different people for the last place (one refused); a removed person still holding a seat
    after a successful rewrite (listed as such); a person already holding a seat through another application (needs
    none); seat data unavailable (approval refused, removal works); another application using up the account (the
    portal warns);
  - the owner: removal requests with other casings and spaces refused; a `removed` row for the owner ignored; the
    owner always in the list;
  - retention clean-up.
- **Browser (Playwright, Chromium):** the built site, with Access faked by a test signing key and GitHub served from
  fixtures.
  - The flow: connect, scan, report, slider, map clicks, compare, saved scans (including the 50-scan question),
    download and load.
  - The viewer:
    - opened directly (still sandboxed);
    - a trusted copy of the viewer that interrupts the first navigation and completes the first valid hello may
      receive the snapshot, as §7 intends;
    - the hello before the first `load`, and after it (the order forced both ways in the test): both work;
    - an untrusted document can't be loaded into the frame at all: under production-equivalent headers, any address
      other than the viewer's is blocked by `frame-src`, and nothing else is served under `/viewer/`;
    - a replacement after initialisation (navigation or reload): it never receives the established port or any data,
      and the app rebuilds the frame;
    - initialisation that never finishes: two rebuilds, then the retry message;
    - a hello with a wrong challenge, from another window, or a second hello;
    - forged "copy" messages;
    - trying to read the parent's storage;
    - it runs, its styles and fonts load, with no CSP violations and no network requests (AR-15).
  - The hostile fixture and hostile imported snapshots: no script runs, no request leaves.
  - "Forget token" across two tabs; the token gone after closing the tab when unticked.
  - Light, dark and a phone width.
- **On the deployed site (step E):** the matrix checks of §9 against each hostname.
- **On the deployed site, before anyone else is let in (step F, AR-7, AR-23):** a second test identity of the
  owner's:
  - before approval, can't complete sign-in, and the account's seat count is unchanged;
  - is approved, signs in, and gets in;
  - is removed, and its open session is refused on its next request (D1), then is dropped from the sign-in list;
  - the owner's other Access applications and their policies are unchanged.
- **By hand before opening to anyone:** one real private repository of the owner's, scanned on the deployed site, and
  its snapshot compared with the command line's. The result is noted without naming the repository (D-10).

## 11. Later: the AI layer (boundary only)

Codex review 2, point 1.

- **Rules first:** AI explains findings, cites their evidence, and labels guesses. It never changes a rule's result.
- **The visitor's own key,** used from the browser.
- **A consent screen** shows exactly what will be sent, before anything is sent.
- **Facts only to start,** with secrets and paths redacted. Never whole repositories.
- **A prompt-injection rule:** repository text sent to a model is data, and the model's answer is shown as text,
  escaped like everything else.

## 12. Build order

Each step ends with `npm test` and `npm run typecheck` passing, and a commit. **The site stays owner-only until step
G is done**: the licence, the audit and the privacy notice come before anyone else is let in (D-18, AR-12).

| Step | What | Done when |
|---|---|---|
| **A0. The rule, then a fetch check** | First `AGENTS.md` is amended (AR-12): the command line stays fully offline; nothing from a scanned repository ever runs; the website's browser code may reach only the GitHub API and UnderGit's own endpoints; its server only the Cloudflare services of §9; ordinary tests stay offline or mocked, and live checks are named as such. The amendment also names, for the feasibility checks of A0 and B only, GitHub's archive host. The site's CSP allows that host only if those checks succeed. Then, in real Chromium, on public repositories and without a token: the blob API, from a page with the planned CSP, and whether the archive redirect is usable | The rule committed; the blob route works; the archive's status without a token is noted |
| **A. Golden baseline, then the core split** | Record §4's goldens first. Then `src/core`, `src/node`, the decoder, hash and path helpers, the parser module, compatibility exports, the no-`node:*` test | The goldens and the 274 tests pass unchanged; the core runs a fixture in a Chromium worker |
| **B. GitHub source** | §5 in full, measured on the owner's real public and private repositories with a token, including the token cases of A0 (the owner is asked for one only here); a private repository's results stay in the session's scratch space, with only a generic outcome recorded (D-10) | Parity on all fixtures and archive cases; the measured answer recorded in §5 |
| **C. The viewer** | §7, built under its real sandbox header, CSP and asset paths from the start | Playwright: the report and compare of every fixture; the isolation tests of §10 |
| **D. The app** | §6 | Playwright: the full flow against the fake GitHub |
| **E. The site and server** | Landing, privacy, terms, sample; middleware, `/api/me`, `/api/usage`, `/request-access`; D1; the hourly Worker; Cloudflare's seat data, limit and behaviour at the limit established and recorded in §9, then the "UnderGit members" policy created with the owner only; deploy to `undergit.pages.dev` behind Access, Functions failing closed, the owner the only person approved | §9's deployed matrix checks pass; a real scan on the deployed site |
| **F. The owner portal** | §9's admin APIs, the grant states and `/admin/`; the Cloudflare permissions and datasets checked first | §10's deployed removal test with a second identity; usage shown; Cloudflare numbers shown or marked unavailable |
| **G. Audit, licence, open** | The phase 6 audit and fixes; `LICENSE` (AGPL-3.0) and the notices; README; `undergit.dev` connected once bought | Audit fixed; then the owner invites the first people |

**Step G as built (2026-12-17):** the licence (`LICENSE`, AGPL-3.0-only as written, with a source link in every
footer) and the third-party notices (`THIRD-PARTY-NOTICES.txt`, served at `/third-party-notices.txt`, §9 "As built in
step F", P6-7) are done; the phase 6 audit is done (`docs/audits/phase-6.md`) and its thirteen findings are fixed, each
with a test that failed first (the "Fixes" at the end of that file). Waiting on the owner: whether "only" (rather
than "or later") is intended and who the copyright holder is (`docs/DISCUSSION.md`), buying `undergit.dev` (then
`OWNED_HOSTS`), the deployment and the first invitations.

## 13. Response to Codex review 2

| Point | Taken? | How |
|---|---|---|
| 1. Rules first; AI boundary | Yes | §11. No AI in phase 6 |
| 2. Validate before assuming demand | Yes | The first users are the owner and a few invited people. The usage log measures repeat use without repository names. Payments wait |
| 3. AGPL, with its limits understood | Yes | AGPL-3.0 (D-18). The viewer and app are served as source anyway, and `LICENSE` plus a source link go on the site. Dependency licences (zod MIT, ts-morph MIT, TypeScript Apache-2.0) are compatible |
| 4. Token off by default, isolation, wording | Yes | §6 and §7 (sandboxed viewer, memory-only token by default); the plan's privacy wording narrowed |
| 4. Test archive redirects, truncation, rate limits | Yes | Step B |
| 5. Cut the portal and compute numbers at first | Partly | The order is changed (scan and compare first). The portal and the numbers stay in phase 6, because the owner asked for them (D-16). The site stays owner-only until step G (§12) |
| 5. Client-reported quotas are bypassable | Yes | Usage counts are for insight only; no limits or billing rest on them (§6) |
| 6. Python later, on request | Yes | Not in phase 6 |
| Risk: migration-only RLS | Yes | The report says so (§7) |
| Risk: hostile content, prompt injection | Yes | §7, §8, §11 |
| Risk: browser memory | Yes | §5 caps, worker |
| Risk: lost browser history | Yes | Download and load of snapshots; a warning (§6) |
| Risk: friction of pasting a token | Accepted for now | A step-by-step guide to a fine-grained, read-only token. "Sign in with GitHub" is a later option |

## 14. Where the owner is needed

- A GitHub fine-grained token to one of their private repositories, for step B's measurement (through the secure
  form, never the chat).
- A Cloudflare API token with §9's permissions, if the session's Cloudflare access lacks them (also through the
  secure form).
- Verifying their email address in Cloudflare, for request notifications.
- A second email address of theirs, approved as a test identity for the removal test in step F.
- Buying `undergit.dev` (D-17), then adding it to `OWNED_HOSTS` (`src/web/build/viewer.ts`, audit P6-8).
- The licence's two open questions: "AGPL-3.0-only" or "or later", and the copyright holder's name
  (`docs/DISCUSSION.md`).
- Inviting the first people, and any "merge" (D-6).
- **Server scan mode (§24, proposed):** the three questions of round 1 are answered (D-25, 2026-12-17: the server
  preselected first, every approved person, 10 a day each and 200 a day in all, one at a time). Still the owner's:
  - for S0, a disposable private repository and a disposable fine-grained token limited to it (through the secure
    form), for the private-archive and logging checks (§24.5);
  - for S0, creating a throwaway Worker bound to the Pages project, and for S8 the scanner Worker and its service
    binding, or giving the session the permission to; S8's deployment;
  - any later change to the caps (`SERVER_SCANS_PER_PERSON`, `SERVER_SCANS_PER_DAY`) or the billing period's budget
    (`SERVER_CPU_MS_PER_PERIOD`, §24.4);
  - agreeing to what "one at a time" can guarantee: one live admission per person; after Stop or a broken
    connection, a wait of up to about 6 minutes before the next server scan; and, rarely, an older scan's leftover
    work overlapping a newer one, already budgeted (Codex review 5, rounds 2 and 3, SR-4; recommended: accept; §24.2,
    §24.12).

## 15. Response to Codex review 3, round 1

The review: `docs/reviews/codex-3/review-1.md`.

| Finding | Taken? | Where |
|---|---|---|
| AR-1. Viewer isolation overstated | Yes | §7: a response-level sandbox, a hash-only CSP, a `MessageChannel` set up before any data and dropped on reload, the sandbox's limits stated; §10 tests |
| AR-2. An archive isn't the commit | Yes | §5: trees and blobs are the truth, the commit resolved once, every archive entry checked against its blob id, a fallback to blobs or failure; §10 archive cases |
| AR-3. Parity can't catch a shared regression | Yes | §4: goldens recorded before the split; the full gathered contract as the core's input; the decoder; assets in the Node adapter; compatibility exports; the exact fields allowed to differ |
| AR-4. Repository identity | Yes | §5: `repoId` keeps its meaning, a first-parent walk with a budget, `null` past it (compared as uncertain), GitHub's id kept separately; §10 cases |
| AR-5. Caps don't bound memory | Yes | §5: separate limits, enforced while streaming; no partial tree; §10 cases |
| AR-6. Production versus previews | Yes | §9: the deployment matrix, no previews, unknown hosts refused, the full JWT check, deployed acceptance in step E |
| AR-7. Removal and revocation | Yes, differently | §9: no account-wide revocation (it would sign the person out of the owner's other apps). A D1 deny list takes effect at once in this app only. Emails only, no domains. Ordered, retryable steps |
| AR-8. Fetch and rate-limit contract | Yes | §5: the worker's own CSP and destination list, no manual redirects with the token, rate checks before batches, distinct failures, bounded back-off; the blob route's real limit stated |
| AR-9. Usage values | Yes | §9: closed lists, bounded numbers, streaming body cap, atomic counters, nothing raw logged |
| AR-10. Retention and Cloudflare numbers | Yes | §9: a scheduled clean-up Worker; sign-ins shown for the plan's actual period; datasets checked before promising numbers; unavailable shown as such |
| AR-11. Untrusted input in the app and imports | Yes | §6: text only, nothing in addresses or logs, imported snapshots size-capped and fully validated; §7 bounded copy |
| AR-12. Order | Yes | §12: A0 added; C under real conditions; owner-only until G; the `AGENTS.md` amendment in step E |
| AR-13. Smaller contracts | Yes | §4 parser version and the built-in module list; §6 "Forget token" and the 50-scan question; §7 the fragment; §7 what of the interface is not in phase 6 |

## 16. Response to Codex review 3, round 2

The review: `docs/reviews/codex-3/review-2.md`. It marked AR-2, 3, 5, 9, 10, 11 and 13 resolved and agreed with the D1
deny list instead of account-wide revocation.

| Finding | Where it is answered |
|---|---|
| AR-1. Authenticate the channel | §7: the viewer starts the handshake to the exact app origin; a per-frame challenge; the parent checks window, opaque origin, challenge, one port, first hello; a new frame and challenge after any reload; §10 replacement tests |
| AR-4. Unknown identity and the schema | §5: `repoId` stays nullable, no new limitation kind, the reason kept as browser metadata; §4: the neutral comparison wording as a separate golden-updating commit; the parity exception as its own test |
| AR-6. Pages fail closed | §9: Functions fail closed, every path routed through the middleware, the viewer header also in `_headers`, `private, no-store`, the owner check on the `/admin` page itself; deployed asset-path checks in step E, repeated for `undergit.dev` |
| AR-7. The removal lifecycle | §9: approval grants on Access before clearing the denial; versioned grant states with compare-and-set; a primary D1 read that fails closed; one canonical email form; what removal controls stated; §10 the deployed test with a second identity |
| AR-8. GitHub failures | §5: classification by status, exposed headers and a bounded read of GitHub's message; secondary throttling without `Retry-After` waits at least a minute; permission failures with allowance left; the no-token contract; §10 cases |
| AR-12. The rule first | §12: `AGENTS.md` amended at the start of A0, before any network use |
| AR-14. Identity determinism | §5: a fixed budget, only first-parent edges, no root shortcuts, cached pages still counted; §10 cold, warm, merged and several-root tests |
| AR-15. How the viewer loads | §7: one self-contained HTML file, inline script and styles, `data:` fonts, hashes from the final contents; §10 no CSP violations or requests |
| AR-16. File names | §5: names used exactly as sent, no normalization; a replacement character or a collision stops the scan; step B tests real cases |

## 17. Response to Codex review 3, round 3

The review: `docs/reviews/codex-3/review-3.md`. It marked AR-4, 6, 8, 12, 14 and 15 resolved, and found no regression
in the seven resolved earlier.

| Finding | Where it is answered |
|---|---|
| AR-1. Only the viewer in the frame | §7: a hello counts only before the frame's first `load`; `frame-src` names only `/viewer/`; `/viewer/` served directly, as a deployment rule checked in step E; a separate origin if that can't hold; §10 the replacement-with-the-challenge test |
| AR-7. The shared policy | §9: D1 holds who should be in; one sync, under a D1 lease, is the only writer of UnderGit's own policy; it writes the full list, reads it back, and only then completes grants; interrupted syncs are recovered by the next; the `grants` and `locks` tables; §10 concurrency tests |
| AR-16. Faithful file names | §5: every git tree object is rebuilt from GitHub's entries and checked against the commit's tree id; any changed name stops the scan; §10 the quietly-renamed case |
| AR-17. The history cache | §5: nothing stored; commit and parent ids kept in memory for the scan (and its comparison) only |
| AR-18. A0's token and the archive host | §12: A0 runs without a token on public repositories; token cases move to B; the amendment names the archive host for the checks only; the CSP allows it only after they succeed |
| AR-19. Which goldens | §4: only public fixtures and synthetic cases; nothing from private repositories committed |

## 18. Response to Codex review 3, round 4

The review: `docs/reviews/codex-3/review-4.md`. It marked AR-16 to AR-19 resolved, with no regression in the thirteen
resolved earlier.

| Finding | Where it is answered |
|---|---|
| AR-1. Event order | §7: one hello accepted before or after the first `load`; data only once both have happened; a second `load` or hello rebuilds the frame; a 5-second limit with two rebuilds, then a retry message; the serving rule, not timing, decides which document can be there; §10 both orders and the early replacement |
| AR-7. An old write landing late | §9: fenced leases; uncertain writes treated as possibly landing; "settled" needs a second read-back 5 minutes after the last write; an hourly reconciler; the D1 denial as the immediate guarantee; step F checks for a real conditional write first; §10 the late-write test |
| AR-20. The owner | §9: the owner's row is fixed, protected server-side in any casing, and never denied by the middleware; §10 tests |

## 19. Response to Codex review 3, round 5

The review: `docs/reviews/codex-3/review-5.md`. It marked AR-20 resolved, with no regression in the seventeen resolved
earlier.

| Finding | Where it is answered |
|---|---|
| AR-1. Trust in the first document | §7: trust comes from the serving rule; a trusted copy of the viewer that wins the first navigation may receive the data, as intended; §10 tests that an untrusted document can't be loaded under production-equivalent headers, and that an established port never passes to a later document. The contradictory test is removed |
| AR-7. Late external writes | §9: removed at the root. The Access policy no longer holds the member list: Access only signs people in, and D1 alone decides who is approved. UnderGit never writes to Access, so there are no external writes to order |
| AR-21. Settling across leases | Gone with AR-7's change: approval and removal are single D1 transactions, with nothing pending |
| AR-22. Fences and expiry | Gone with AR-7's change: no leases or fences remain |

## 20. Response to Codex review 3, round 6

The review: `docs/reviews/codex-3/review-6.md`. It marked AR-7, AR-21 and AR-22 resolved, judged D1-only
authorization sound, and found no regression in the eighteen resolved earlier.

| Finding | Where it is answered |
|---|---|
| AR-1. The leftover replacement test | §10: the blanket test is deleted; a trusted replacement that completes the first hello may receive the snapshot; the untrusted-document, after-initialisation, extra-load and duplicate-hello tests stay |
| AR-23. Seats taken by strangers | §9: the Access policy is back, as an admission filter only, always rewritten whole from D1; D1 stays the only authority, so a stale entry never grants use. Seats read before step E switches the policy on, shown in the portal, approvals past the limit refused; UnderGit never removes account users. §10: a deployed check that an unapproved identity can't sign in and takes no seat |
| AR-24. Refusals | §9: a response matrix, owner rule first, no content with a refusal, `not_approved` for API callers; §10 tests every row |
| AR-25. Stale plan | `docs/06-public-site-plan.md` updated to the final arrangement and permissions |

## 21. Response to Codex review 3, round 7

The review: `docs/reviews/codex-3/review-7.md`. It marked AR-1, AR-24 and AR-25 resolved, judged the admission filter
safe, and found no regression in the twenty-one resolved earlier.

| Finding | Where it is answered |
|---|---|
| AR-23. Seat accounting | §9 "Seats are budgeted, not promised": seats outlive removal and are freed only by hand; step E records Cloudflare's actual seat data and limit behaviour; an UnderGit allocation counts approvals not yet signed in; one serialized counter; no seat data, no approval; no promise against other applications' use. §10 tests each case Codex listed |
| AR-26. The sign-in list's status | §9: no `listed_at`; the portal reads the policy and shows what it read and when, or "unknown" / "out of step"; each rewrite reads back and retries; convergence stated as eventual. §10: the late older write test |

## 22. Response to Codex review 3, round 8

The review: `docs/reviews/codex-3/review-8.md`. It marked AR-26 resolved and found no regression in the twenty-four
resolved earlier.

| Finding | Where it is answered |
|---|---|
| AR-23. Owner and stale-list seats | §9: one membership formula, owner counted once; `may_take` includes everyone on the observed sign-in list without a seat; an unreadable list refuses the approval; a late older write restoring someone is stated as not preventable, with a portal warning. §10 adds Codex's five tests |
| AR-27. The serialization row | §9: a permanent `membership` row with `revision`, outside retention; one conditional batch per approval or removal; re-evaluate once, then a retryable refusal; the outside reads named as not atomic. §10 adds Codex's four tests |
| Wording | "the next rewrite will retry" |

## 23. Codex review 3, round 9: approved

The review: `docs/reviews/codex-3/review-9.md`, `verdict=APPROVE`. Its one low finding, AR-28 (a removal must never be
blocked by the allocation), is answered in §9 and §10.

**Deployed (2026-12-17).** Direct upload couldn't work from the build environment: its proxy replaces the upload's own
token, and Cloudflare refuses it. At the owner's request ("give me the link to connect Cloudflare to GitHub and set it
up"), the Pages project is linked to this GitHub repository through Cloudflare's GitHub app, which the owner's account
already had. The direct-upload project (never deployed) was replaced by a Git-linked one of the same name, so the
address and the Access application stay the same.
- Cloudflare builds `npm ci && npm run build` into `dist/`, from `claude/brave-heisenberg-dyhhjm`, on every push. It
  builds production only, with no previews and no pull-request comments. `main` is not used until the owner says
  "merge".
- D1 binding, secrets and fail-closed were set again on the new project; `IP_SALT` is new.
- `migrations/0002_settings.sql` was applied to D1.
- `test/live/e-deployed-check.ts` passes 45 of 45 signed out. Access gates two odd spellings (`/%61pp/`,
  `/app/app.js;`) itself, before the middleware sees them; the check accepts either answer.


## 24. Server scan mode (proposed, for Codex review)

Status: **approved by Codex (review 5, round 6: verdict=APPROVE on `aa4f534`), not built.** Codex review 5, rounds 1
to 6 (`docs/reviews/codex-5/review-1.md` to `review-6.md`: SR-1 to SR-27) are answered here and in `answers-1.md` to
`answers-6.md` beside them. SR-4's weaker one-scan-at-a-time guarantee is confirmed by the owner (D-27). S0 is done in part (2026-12-17,
§24.4.1): its memory measurements broke the starting caps; D-32 (a leaner analysis, §24.4.1 "D-32") brings the
owner-like case within a Worker's memory, and new starting caps are open. Nothing above changes until each step of §24.11 lands; §24.13 lists what each
built step must then update. The owner's answers to round 1's open questions are D-25.

**Why.** The owner (2026-12-17): "So now can you work on this splitting the code in this server side versus the other
side?", then, on this plan, "Yeah. Yes, yes, do that." It follows a spoken discussion. In short: before a scan, the
visitor chooses between two modes.

- **Server:** much faster. A Cloudflare Worker gets the commit as one archive from GitHub and runs the same analysis
  there.
- **Browser:** works as today. Slower, but the code and the token go only between the visitor's browser and GitHub.

The owner's own repository (about 2,800 files) hit the browser's 3-minute limit, and a comparison of two of its commits
would pass GitHub's 5,000 requests an hour. The archive can't be read from a browser (§5, step A0: codeload's CORS), but
a server can read it.

**Decided (D-25, 2026-12-17):** the server is preselected the first time, then each person's last choice is
remembered; every approved person may use it; 10 server scans a day per person, 200 a day for the site, one at a time
per person. D-25 supersedes D-21's browser-only choice for this mode, and D-14's "serving me only". The browser mode
stays the D-16 design.

The owner also proposed (2026-12-17) that, for both modes, the folder structure is fetched first, so the visitor can
untick folders (documents, architecture, assets) before the scan, and that the scan shows a live feed of what is being
fetched and processed. That is §24.6 and §24.8.

**Off until proven (SR-14, SR-12).** A server setting, `SERVER_SCAN`, enforced by the middleware, decides who may use
`/api/scan`: `off` (the default, and what a missing or unknown value means), `owner`, or `approved`. It goes to
`approved` (D-25) only after S8, and only once every privacy condition of §24.5 "Unverified until S0 and S8" is
verified. Hiding the option in the app is not the control; the middleware is.

### 24.1 The flow of a server scan

```
 Browser (app page)                 Pages Function (middleware)           Scanner Worker (no route)        GitHub
 ─────────────────────              ───────────────────────────           ─────────────────────────        ──────
 POST /api/scan  ─────────────────▶ host, path, Access JWT, D1 grant
 redirect: "error"                  SERVER_SCAN, same origin, headers
 {owner, repo, commit, scope,       body ≤ 16 KB, strict schema
  leftOut, token, side}             D1: lock, daily caps, period budget
                                    ─── service binding ─────────────────▶ repository, history, tree ──────▶ api.github.com
                                        (redirect: "error")                tarball/{sha} (302) ────────────▶ api.github.com
                                                                           the 302's Location, no token ───▶ codeload.github.com
                                                                           gunzip + tar, streamed
                                                                           checked against the tree
                                                                           Gathered → analyse() (src/core)
 NDJSON: progress …, usage,     ◀── passed through unchanged; only ◀────── progress lines, usage, then done
 then done (snapshot) or failed     short lines are read: the usage         or failed
 page validates all, then shows     record goes to D1 (waitUntil)
```

1. **The page sends** `POST /api/scan`, a fixed same-origin address (a constant in the app, never built from input),
   with `redirect: "error"`, `credentials: "same-origin"`, `cache: "no-store"`, `Origin` its own,
   `Content-Type: application/json`, `X-UnderGit-App: 1` (SR-8). A redirect of any kind makes the fetch fail before a
   second request is made, so the body, with the token, can't be replayed to another address, on the site or at
   `api.github.com`. The body has exactly these fields:
   - `owner`, `repo`: checked by `validRepoName` (`github/names.ts`);
   - `commit`: a full 40-character id. The page has already resolved it for the folder list (§24.6), so the server
     never resolves a branch name;
   - `scope`: as today (`normaliseScope`), at most 1,024 UTF-8 bytes;
   - `leftOut`: the unticked folders (§24.6), at most 10, each a folder path ending in `/` of at most 1,024 UTF-8
     bytes, sorted, no duplicates;
   - `token`: the visitor's GitHub token, `^[A-Za-z0-9_]{20,255}$` (fine-grained and classic tokens both fit; the
     pattern also keeps anything but a token out of the `Authorization` header). Required: see §24.4;
   - `side`: `0` for a single scan, `1` or `2` for the first or second side of a comparison (only for the usage log,
     §24.9, SR-18).
   No `config`: the endpoint always scans with the default options, as the app does today (`ScanJob` has none). Other
   options are a property of the shared gatherer and are tested there (§24.10, SR-10).
   One commit per request. A comparison is two requests, one after the other, oldest commit first, the same `leftOut`
   and scope on both.

   **The request's limits (SR-24).** One shared request schema and one shared constant, `MAX_SCAN_REQUEST` = 16 KB
   (16,384 bytes of UTF-8), both in `src/web/app/scan-stream.ts`, used by the page and the middleware. The schema owns
   every field limit, the 1,024 UTF-8 bytes of `scope` and of each `leftOut` entry included (the core accepts longer
   paths, so a valid browser selection can break them). **Before sending, the page checks the whole proposed request
   the way the middleware will:** it validates it with the shared schema, then builds the exact body it will send
   (`JSON.stringify`, the token included) and measures its UTF-8 bytes. If either check fails (one field over its
   limit, or the whole body over `MAX_SCAN_REQUEST`), it doesn't send: it says which (§24.8) and offers a smaller
   selection (untick a parent folder, or a shorter scope) or the browser mode with **exactly the same scope and
   exclusions**. It never drops an exclusion, shortens a path or widens the scan to make the request pass. An ordinary
   request is well under 1 KB; the limits are reached only by long nested paths, multi-byte names or characters JSON
   must escape. The middleware applies the same schema and limit on its own, whatever the page did. The browser mode
   has neither: its options never leave the page.
2. **The middleware** (`src/server/middleware.ts`) answers `/api/scan` at step 6, after the host, path, JWT and D1
   grant checks, exactly like `/api/usage`. Then, in order, each refusal before anything is spent:
   1. `SERVER_SCAN`: `off`, or `owner` for anyone but the owner: 404 `{"error":"not_found"}`, as for an unknown address;
   2. `POST` only; `Origin` equal to the request's own; `Content-Type: application/json`; `X-UnderGit-App: 1`;
   3. the body read with `readCapped` at `MAX_SCAN_REQUEST`, unchanged (SR-26): a declared `Content-Length` over the
      cap is refused before reading; without one, or with one that understates the body, the stream is cut off as
      soon as it passes the cap. Over it: 413 `{"error":"size"}`, as `/api/usage` answers. Then the shared strict
      schema (unknown fields refused; any failure, a field's byte limit included: 400 `{"error":"invalid"}`);
   4. **one all-or-nothing admission** in D1: the lock, both daily caps and the billing period's CPU budget, all taken
      or none (§24.4, SR-19).
   It then calls the scanner through a **service binding** (`env.SCANNER.fetch`, `redirect: "error"`) with a body it
   builds itself from the validated fields, never the raw request, plus `notAfter`: the lock's end minus 30 seconds
   (§24.2, SR-4). It holds the token only in that request's memory.
   The middleware now receives the Pages context's `waitUntil` explicitly (`handle(request, env, next, ctx)`;
   `functions/_middleware.ts` passes `context.waitUntil`), so tests can give a fake one (SR-11).
3. **The scanner Worker** (`scanner/index.ts`, built from platform-free code in `src/web/app/github/` and `src/core/`):
   1. **One scan per isolate** (SR-3). A module-level flag: if this isolate is already scanning, the request ends at
      once with `failed` / `server-busy`, before any fetch or allocation. Two visitors' scans never share an isolate's
      128 MB.
   2. **The repository** (`GET /repos/{o}/{r}`): `id`, `name`, `full_name`, as today.
   3. **The identity walk** (`History`, unchanged): up to 20 pages, so `repoId` is the browser's and the command
      line's. The first page gives the commit's tree id and date. A server request is stateless, so the two sides of
      a comparison each walk (at most 40 requests for the pair).
   4. **The tree** (`readTree`): the recursive tree, walked in parts if truncated, every folder rebuilt and checked
      against the commit's tree id (AR-16). One change (SR-16): besides the flattened file entries it returns today
      (unchanged, for the inventory), it returns `rootFolders`, the names of the root tree's own folder entries (mode
      `40000`), which it already holds and checks when it rebuilds the root, for the folder order of §24.1.2. **The server fetches the tree.** The archive carries no git ids
      and no git modes that matter (a submodule is an empty folder, an LFS file may be its content, an `export-ignore`
      file is missing), so the tree stays the inventory and the read plan, and each archive entry is checked against
      it (AR-2).
   5. **The read plan**: `gatherGitHub`'s own code (scope, `leftOut`, `limit`, `withinBudget`, the outside files the
      analysis is known to read). Shared, not copied: the archive is a second transport of the same gatherer (§24.11
      S4).
   6. **The archive**: `GET /repos/{o}/{r}/tarball/{commit}` with the token, then the redirect (§24.2), streamed
      through `DecompressionStream("gzip")` and the tar reader (§24.3). Each entry whose path is in the read plan is
      checked against its git blob id and kept; every other entry's data is discarded as it streams.
   7. **What the archive didn't give** (missing, duplicated or different, §24.3): fetched one by one through the blob
      route (`/git/blobs/{sha}`, the browser's code), at most 200 of them; past that the scan fails (`integrity`).
   8. **The analysis**: `scanGitHub`'s loop, unchanged: `analyse(gathered, source)`, and for any outside file it asks
      for that isn't held, a blob request, then again (at most 16 rounds). The server keeps the outside files that are
      JSON or configs (`categoryOf` = `config`, or a `.json` name) from the archive, up to 8 MiB in path order; past
      that, the rest are fetched by blob when asked for. Either way the bytes are the same, checked by blob id, so the
      result is the same (§24.10 tests both sides of the 8 MiB boundary).
   9. **The answer**: NDJSON, §24.1.1.
4. **The page** reads the lines as they arrive and shows the live feed (§24.8). At the end it validates the whole
   result **before saving or showing anything** (SR-11): the snapshot through the full schema and size checks a loaded
   `snapshot.json` gets (§6), the metadata through its own strict schema, and the commit and repository against what
   it asked for. Then it hands the snapshot to the viewer and the saved scans exactly as for a browser scan.

#### 24.1.1 The answer's lines (SR-11)

`Content-Type: application/x-ndjson`. Each line is one JSON object ending in `\n`, UTF-8, with `kind` always its
first key (the scanner writes it first, so a reader can tell a line's kind from its first bytes), read by splitting on the
byte `\n` and decoding each whole line with `fatal: true` (a character split across chunks is never decoded in
halves). Strict schemas (zod, `src/web/app/scan-stream.ts`, shared by the scanner, the middleware's reader and the
page). The order is fixed:

| Line | Schema | Bound | When |
|---|---|---|---|
| `folders` | `{kind:"folders", count, hash}`: how many folders the verified tree's folder order has (§24.1.2), and the first 16 hex characters of SHA-256 over that order's serialisation. A count and a hash, never a name | 128 bytes | Exactly once on success; at most once on failure (none if the scan failed before its tree was verified); always before any `progress` with a non-null `folder` |
| `progress` | `{kind, phase, done, total, folder}`: `phase` from a closed list (`history`, `tree`, `archive`, `check`, `blobs`, `analysis`); whole numbers; `folder` an index in the folder order of the `folders` line, or null for the whole scan or the root's own files. Never a name or a path | 256 bytes | Zero or more, before `usage` |
| `usage` | `{kind:"usage", files, bytes, ms, githubRequests, errorKind}`: whole numbers bounded like the usage table; `errorKind` null, or from `ERROR_KINDS` or `"server-busy"` (below) | 512 bytes | Exactly once, just before the terminal line, on success and on failure, early failures included |
| `done` | `{kind:"done", snapshot, meta}`: `meta` the `GitHubMeta` the browser keeps (`bytes` = every byte received from GitHub, API answers and the compressed archive: the same meaning as in browser mode) | `MAX_DONE_LINE` = 32 MiB, the whole line in UTF-8 bytes, `\n` included (SR-21) | Terminal, once, last |
| `failed` | `{kind:"failed", errorKind, limit, resetAt, message}`: `errorKind` from `ERROR_KINDS` or `"server-busy"`; `message` one of UnderGit's fixed sentences | 1 KB | Terminal, once, last |

**The grammar (SR-20)**, which the page and the middleware check line by line:

- success: `folders`, then any `progress`, then `usage` (no error kind), then `done`;
- failure: optionally `folders` (only if the tree was verified before the failure), then any `progress`, then
  `usage` (with the error kind), then `failed`. An early failure (a busy isolate, a refused token, a missing
  repository, a broken identity walk, a tree that fails its check) is just `usage` and `failed`, with its own error
  kind, and the page shows that kind's message and fallback (§24.8), never `server-unavailable`;
- `progress` with a non-null `folder` is valid only after `folders`, and its index must be below its `count`;
- a `done` without an earlier `folders` is invalid.

**The error kinds (SR-20).** `ERROR_KINDS` (`github/errors.ts`) is unchanged, and so is what `/api/usage` accepts from
the browser. The server's own kinds are a separate closed list, `SERVER_ERROR_KINDS` (`src/web/app/scan-stream.ts`):
`server-busy` (the isolate or the person's lock is busy), `server-cap`, `server-budget` (refused at admission) and
`server-unavailable` (anything that isn't a valid answer). Only `server-busy` can appear in a scanner line; the other
three come from the middleware's refusals or are the page's and the middleware's name for a broken answer. The usage
table's `error_kind` (no `CHECK`, as today) takes a kind from either list for server rows.

**One limit for the snapshot (SR-21).** The scanner serialises the whole `done` line, and measures it in UTF-8 bytes,
**before** it writes its `usage` line. If it is over `MAX_DONE_LINE`, it writes `usage` and `failed` with the error
kind `limit` and `limit` `snapshot-size` instead, so an oversized result is never announced as a success. The page and
the middleware use the same constant, from the same module. There is no separate snapshot cap. S5b measures the memory
of serialising a line at the limit (the string and its bytes, briefly together).

- A line over its bound, an unknown `kind`, a line that doesn't parse, a second terminal line, anything after the
  terminal line, or a stream that ends without one: the page discards everything received and shows
  `server-unavailable` (§24.8). It never shows a partial result.
- Once the stream has started the HTTP status is 200 and can't change; every failure after that is a `failed` line.
  Refusals before the binding is called (§24.1 step 2) are plain JSON with their status.
- **The middleware reads without buffering the snapshot (SR-3, SR-11).** A `TransformStream` passes every chunk on
  unchanged. Per line it keeps at most its first 1 KB, enough to read `kind`, and it parses in full only the `usage`
  line (512 bytes), which it **holds** rather than writes. It tracks the framing as it goes: whether a `usage` line
  came, whether a terminal line started (`{"kind":"done"` or `{"kind":"failed"`), whether that line ended with its
  `\n`, and whether anything came after it.
- **What the usage row measures: a complete answer delivered by the scanner.** At a **clean end of the stream** (the
  `usage` line, then exactly one terminal line ended by its `\n`, then the end), the row is written from the held
  `usage` line, and its outcome must agree with the terminal line (`done` with no error kind, `failed` with one);
  if they disagree, the row is `failed` / `server-unavailable`. In **every other case** (a break or cancellation
  before, during or after the snapshot, a missing terminal line, a missing `usage` line, extra lines), the row is
  `failed` / `server-unavailable`, with the held line's counts when there is one, else the elapsed time and zeros. So a
  `usage` line that said "success" never becomes a successful row unless the whole answer passed through.
- The page's own validation can still refuse a delivered answer (§24.1 step 4); the portal counts what the server
  delivered, and says so.
- **Usage rows are best effort.** The row is written with `waitUntil`; if Cloudflare ends the Function first, or the
  write fails, there is no row. A failed write never touches the answer. Nothing that limits use depends on these rows:
  the lock, the daily caps and the CPU budget are taken in D1 **before** the scan (§24.4).

#### 24.1.2 Folder progress (SR-16)

The live feed (§24.8) shows progress per folder, so both sides must mean the same folder by the same number.

- **The folder order** of one commit is derived from its **verified** tree only (`folderOrder(rootFolders, leftOut)`,
  one platform-free function in `src/web/app/github/`, used by the scan worker and the scanner): the root tree's own
  folder names as `readTree` returns them in `rootFolders` (§24.1 step 3.4), minus those whose `name/` is in
  `leftOut`, sorted by their UTF-8 bytes. Index 0 is the first. A root with no folders gives an empty order.
- **Its serialisation,** for the hash: each name's UTF-8 bytes followed by one NUL byte (a git name can't hold NUL; the
  tree check refuses one), in order; the hash is SHA-256 over those bytes, as lowercase hex, cut to 16 characters. The
  empty order hashes the empty string. A file in a nested folder counts under its top-level folder; the root's own files under `null`; a nested
  folder in `leftOut` simply has no files to count; a top-level folder in `leftOut` isn't in the order at all (the page
  shows it as "left out").
- **Each side has its own order.** In a comparison the two commits can have different folders; each scan reports
  against its own commit's order, never the page's union.
- **The page binds its names to it.** The page read each commit's tree for the picker (§24.6), so it computes the same
  order for each side from its own copy (its recursive listing's root entries of type `tree`, or the top-level listing
  when the recursive one was truncated), and its count and hash. When the scan's `folders` line arrives, the page
  compares: equal, and it maps each index to a name and from there to the union it displays; different (its listing
  was truncated, stale, or GitHub answered differently), and the feed shows the scan's totals only, with no folder
  marks. A truncated picker listing that only had the top level still gives the top-level folders, so the order usually
  matches.
- The browser's worker reports the same `folders` and indexes through its own messages, so both modes' feeds work the
  same way.

### 24.2 Redirects: exactly how, and to which hosts

The Workers runtime, unlike a browser, shows a `3xx` and its `Location` when `redirect: "manual"` is used. So the
archive's redirect is followed by hand, once, and only to one host. Every other request in the flow refuses redirects
outright: the page's POST and the binding call (`redirect: "error"`, §24.1), and every `api.github.com` request other
than the tarball (`redirect: "manual"` and a `3xx` is the `redirect` failure, as in the browser).

1. `GET https://api.github.com/repos/{o}/{r}/tarball/{commit}`, `redirect: "manual"`, `Authorization: Bearer <token>`,
   `Accept: application/vnd.github+json`, `cache: "no-store"`.
   - `302` is expected. A `200` with a body, or any other `3xx` than `302`/`307`, is refused (`unexpected`).
   - Errors are classified by the existing `Client` rules (rate limit, permission, not found).
2. The `Location` is parsed with `new URL`. It must have:
   - scheme exactly `https:`;
   - host exactly `codeload.github.com` (compared lower-cased; no other host, no subdomain, no IP address);
   - no port, no user name or password;
   - a path starting `/{o}/{r}/` (case-insensitive) and containing the commit id.
   Anything else: `redirect`, and nothing is fetched.
3. `GET` that address with `redirect: "manual"`, `cache: "no-store"`, and **no `Authorization` header**. For a
   private repository the address itself carries a short-lived token of GitHub's in its query, so the address is
   treated as a secret, like the visitor's token: never logged, never in a message, dropped when the response starts.
   What it really looks like for a private repository is established in S0 (SR-12), not assumed.
4. A further redirect from codeload is refused (`redirect`). So a scan reaches exactly two hosts: `api.github.com`
   and `codeload.github.com`.

The scanner's own `fetch` wrapper refuses any other origin before asking, as `Client.get` does today. The scanner has
no other way out: no bindings, no secrets (§24.5).

**Deadlines and the lease (SR-4).**

- **The fetch deadline.** Each scan has one `AbortController` whose signal is passed to every `fetch`, and so also
  ends every body read in progress. A timer aborts it 3 minutes from the start; so does the first failure.
- **The lease.** The scanner gets `notAfter` (§24.1 step 2). A second timer, at `notAfter`, aborts the same
  controller **and** aborts the answer's stream (its writer is aborted, so a write still pending fails at once rather
  than completing later). Besides the timers, the scanner compares the clock with `notAfter` before every
  asynchronous step (each request, each chunk read, each round of the analysis loop), before every line it writes,
  and first thing after the synchronous analysis returns; past it, it starts nothing more and ends. So, once a scan's
  lease has passed and it has observed it, it starts no new request and writes no new line, and a request or write
  already in progress is aborted by the timer.
- **What the scanner can't control:** bytes it had already handed to the platform before the lease (they may still
  reach the visitor); a timer that fires late because the isolate was suspended (the next check then stops it); and
  the synchronous analysis, which no timer interrupts (it is bounded by `cpu_ms`, and its result is dropped by the
  check after it).
- **Progress is never waited on.** A `progress` line is written only if the stream has room (`desiredSize > 0`), and
  dropped otherwise; a slow reader can't hold the scan back. The `folders`, `usage` and terminal lines are awaited,
  under the lease timer.
- **The scanner ends its request right after its terminal line.** Nothing runs after it. That is what lets the
  middleware treat a clean end of the stream as proof that the scan has stopped (§24.4).

**What is guaranteed, and what isn't (SR-4; confirmed by the owner, D-27).**

- **Guaranteed: one live admission per person.** A person holds at most one unexpired lock, and a new server scan is
  admitted only when they hold none.
- **The lock is released early only when the scan has certainly stopped:** at a clean end of the stream (a terminal
  line, then the end), which the scanner sends only as its last act. After **anything ambiguous** (Stop, a cancelled or
  broken connection, a binding error, a middleware failure), the lock is **kept until it expires**, because the
  scanner may still be running: cancellation through the binding is not established (§24.5). The person can't start
  another server scan until then (at most the lock's life, about 6 minutes); the page says how long, and offers the
  browser mode meanwhile.
- **Not guaranteed: that a person's work never overlaps.** Work whose lock was kept still runs until it observes its
  lease (by then it does no more network work, as above) or until its synchronous analysis returns. Only in a rare
  case does this outlast the lock: an isolate suspended past the lease, after which a newer scan can be admitted while
  the older one finishes an analysis (no network) or a fetch whose timer fired late, and drops its result. Every such
  scan was budgeted at admission (§24.4), shares nothing with the newer one (one scan per isolate, no storage), and
  produces at most one result. S0 measures how far elapsed time runs past CPU time, and whether cancellation reaches
  the scanner; if it does reliably, the early release can later include a confirmed cancellation.

**S0 (2026-12-17, details in §24.4.1).**

- **The clock is frozen during synchronous work (measured; docs).** In a Worker, `Date.now()` "returns the time of the
  last I/O. It does not advance during code execution" ([security model](https://developers.cloudflare.com/workers/reference/security-model/#step-1-disallow-timers-and-multi-threading)).
  In the probe it read 0 ms across synchronous analyses of up to 3.6 s of CPU, and a `setTimeout(…, 0)` afterwards
  advanced it in only two runs of eight, and then by less than the real time. So the check "first thing after the
  synchronous analysis returns" reads the time of the last I/O before the analysis, not the time after it, and the
  same holds for a check between rounds of a synchronous loop. Only a check after real I/O sees the lease pass. This
  is reported, not redesigned; S4 decides how the scanner reads the time after the analysis.
- **`cpu_ms` is not a hard bound (measured; docs).** Invocations were ended at twice their `cpu_ms`, so the
  synchronous analysis is bounded by about 2 × `cpu_ms`, not `cpu_ms`.
- **Cancellation through the binding (docs, not measured):** "If Worker A calls Worker B through an HTTP or RPC service
  binding, cancellation can continue down that chain … The calling Worker can also be a Pages Function"
  ([service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/#request-cancellation)).
  "Can", not "does": still **open**, so the lock keeps its full life after an unclear end.
- **Elapsed time against CPU time:** without I/O, wall time was 1.00 to 1.27 times CPU time; with a slow reader, **open**.
- **The codeload address of a private repository:** **open** until owner step 2 (§24.12).

### 24.3 The archive: gzip, tar, and checking each entry

**Streaming, never whole.** `response.body` → `DecompressionStream("gzip")` → the tar reader, as a pull loop. The reader
keeps one 512-byte header, at most one pending set of pax or GNU metadata, and the current entry's data only when the
entry is wanted and its size is right. Limits are counted on bytes actually received, compressed and expanded, before
anything is kept (AR-5).

**The tar reader** (`src/core/archive/tar.ts`, platform-free, given a `ReadableStream<Uint8Array>`; §4 already
placed it in the core):

| Case | Rule |
|---|---|
| Header checksum | Checked on every header; a bad one stops the scan (`unexpected`) |
| Numbers (SR-9) | Header sizes are octal in their fixed 12-byte field, at most 11 digits, so at most 8 GiB, parsed without overflow. A base-256 size is refused (`limit`). A pax `size` is at most 15 decimal digits. Each pax record's own length field is at most 6 digits and must match the record. Anything else stops the scan |
| Types | `0` / NUL (file): checked below. `5` (folder): ignored. `x` (pax, next entry), `g` (pax, global), `L` (GNU long name): read, each at most 64 KB. `2` (symlink), `1` (hard link), `K` (GNU long link name), `3`, `4`, `6`, `7` and anything else: their data discarded, never read as a file, never followed |
| Pending metadata (SR-9) | At most one `x` and one `L` before an entry, together at most 64 KB; a second `x` or `L` before an entry, or metadata followed by the end, stops the scan. A `g` header is allowed only before the first repository entry |
| pax | `path` and `size` of an `x` header apply to the next entry only. A `g` header's `comment` (git writes the commit id there) must equal the commit, if present; any other `g` key is ignored. Malformed records stop the scan |
| GNU long names | Accepted (git doesn't write them, other tools do), same checks as a pax `path` |
| Names | Decoded as UTF-8 with `fatal: true`. A name that isn't valid UTF-8 can't match the tree and is discarded |
| The top folder (SR-9) | Git's archive puts everything under one folder (`{owner}-{repo}-{short id}/`). The prefix is taken from **the first repository entry**: the first header that isn't `g`, `x` or `L`, with its pending long name applied. Every later repository entry must start with exactly that prefix, or the scan stops (`unexpected`). The prefix is removed once, never more |
| The path after the prefix | Never normalised. Discarded (counted, never kept) if it is empty, starts with `/`, contains `\`, NUL, an empty segment, `.` or `..`. It is then looked up as an exact string in the read plan; there is no other use for it |
| The end (SR-9) | Two zero blocks end the entries. The reader then **drains** the rest of the decompressed stream to gzip's own end, under the same expanded-byte limit: every remaining byte must be zero (git pads to a 10 KiB record), and the gzip stream must end cleanly (its CRC and length checked by `DecompressionStream`, which errors otherwise). Data after the gzip stream, a second gzip member, a corrupt trailer, or a stream ending before the two zero blocks stops the scan |
| Limits | Compressed bytes 256 MiB, expanded bytes 512 MiB (both counted to the very end, drain included), entries 50,000, one pax or long-name record 64 KB. Over any: the stream is cancelled and the scan fails with `limit` and which one |

Nothing is written anywhere: no file system exists in a Worker, so "path traversal" can only mean one entry being
taken for another file. The exact-match lookup, the prefix rule and the blob id check together rule that out.

**Each entry is checked against the tree, before its data is kept (SR-9).** For a path in the read plan:

- **the size first:** the entry's declared size (the header's, or the pax `size`) must equal the tree's size. If it
  doesn't (an LFS file expanded to hundreds of megabytes in place of a 130-byte pointer, an `export-subst` file), its
  data is discarded as it streams, never allocated, and the path goes to the blob route;
- then the data is read into a buffer of exactly that size, and `blobId(bytes)` (SHA-1 over `blob <size>\0` + bytes,
  the core's own, §4) must equal the tree's blob id; if not, the buffer is dropped and the path goes to the blob route;
- a path in the plan that arrives twice: the second copy is discarded and the path goes to the blob route (its first
  copy is dropped too, so neither copy decides);
- a path the tree records as a symlink (`120000`) or a submodule (`160000`) is never read from the archive, whatever
  the entry's type: the tree has already listed it as `symlink-skipped` or `excluded`;
- **missing** (an `export-ignore` file) at the end: the blob route. A file missing from the archive never means a file
  missing from the commit.
- Two paths with the same blob id: each entry is checked on its own; the bytes are kept once by blob id, as the browser
  keeps them.

Entries not in the plan (files over the caps, files outside the scope, under `leftOut`, or not in the tree at all) are
discarded as they stream; their bytes count against the expanded limit only. The same per-file and total caps as the
browser apply, so the read plan, and with it `configHash` and the snapshot, stay identical. Entry order doesn't matter:
the plan is a map, and the result is built in the tree's order.

**Hashing cost.** The core's TypeScript SHA-1 runs at about 130 MB/s (§4), so checking 40 MB of kept files costs about
0.3 s of CPU. One code path for the check is worth more than WebCrypto's speed.

### 24.4 Where it runs, the limits, and what a month may cost

**A separate Worker, `undergit-scanner`, reached only through a service binding from the Pages Function.**

| | Pages Function (today's middleware) | Separate Worker (chosen) |
|---|---|---|
| Bundle | Every request to the site, static files included, would load the parser (4.6 MB minified) | Only scans load it; the site's middleware stays small |
| CPU limit | Whether Pages Functions honour `limits.cpu_ms` is not established | `limits.cpu_ms` in its own config |
| Gate | Already there | Not needed in the Worker: it has no route (`workers_dev = false`, no routes, no preview URLs), so only the binding reaches it. The middleware gates as for every `/api` call |
| Bindings and secrets | D1, every secret of §9 | None at all: it can't write anything anywhere |
| Analytics | Mixed with every page | Its own script name, so the portal shows scan CPU apart (§24.9) |

Same origin is kept: the browser calls `/api/scan` on the site, which the app's CSP (`connect-src 'self'`) already
allows. No CORS, no new CSP entry, and Access covers `/api/*` already.

**The deployed bundle is the tested bundle (SR-10).** `npm run build` bundles the scanner with Vite (pinned, D-19) into
`dist/scanner/index.js`, as it bundles the scan worker. Wrangler deploys that file as it is (`no_bundle = true`), so the
bundle suite (§24.10, suite B) runs the very file that is deployed. What still differs is the runtime (workerd, not Node),
which S0 and S8 cover with live checks.

**Workers Paid limits that matter** (Cloudflare's "Limits" page for Workers; S0 confirms each before anything relies on
it, as step F did for the Cloudflare API):

| Limit | Value | What the scanner does |
|---|---|---|
| CPU time per request | 30 s by default; `[limits] cpu_ms` up to 300,000 (5 minutes). **S0:** not a hard ceiling; runs were ended at twice `cpu_ms` (§24.4.1) | Started from S0's preliminary measurement and made final at S5b (SR-17): twice the CPU of the largest scan measured within the caps, rounded up to 10 s, at most 120,000 (2 minutes). This number is also each scan's **reservation** in the month's budget (below), so it is kept as low as the measurements allow |
| Whether `cpu_ms` applies through a service binding | Not established; still open after S0 (§24.4.1) | S0 measures it. If it doesn't, the fallback is a Worker route on `undergit.dev/api/scan` once the domain is bought, with the same middleware code in front |
| Memory (SR-3) | 128 MB per isolate (S0: docs and measured, §24.4.1; S0's starting caps there replace the ones in this row) | One scan per isolate (§24.1). The caps below start from S0's preliminary measurements and are made final at S5b on the **bundled** scanner (SR-17), with a third of the memory left free, not from input bytes alone: kept content (start 48 MiB), and parsed code (start 16 MiB of TS/JS; since D-32 the analysis keeps no syntax trees, §4). Over the limit Cloudflare ends the request; the page sees a broken stream and offers the browser (§24.8) |
| Subrequests | 10,000 per request on Workers Paid by default (S0, docs, §24.4.1) | Usually about 25: repository 1, history up to 20, tree 1, tarball 2. At worst about 450: a truncated tree's 200 parts and 200 blob fallbacks on top. A scan stops itself at 500 requests (`limit`: `requests`) |
| Start-up | A script must start within 1 second | The parser is imported when a scan starts, not at the top level. S0 measured 152 to 243 ms with it at the top level, 0 without (§24.4.1) |
| Script size | 64 MiB uncompressed, no compressed limit (S0, docs) | The bundle is about 4.6 MB minified, about 1.2 MB compressed |
| Response size | No limit that matters | The whole `done` line is capped at `MAX_DONE_LINE`, 32 MiB of UTF-8 (§24.1.1); over it, `limit` (`snapshot-size`) |

**Measured twice (SR-3, SR-17).**

- **S0, feasibility, before S1** (done in part on 2026-12-17: §24.4.1)**:** the platform's limits and behaviour (`cpu_ms` through a binding, cold start, isolate
  sharing for two requests at once, how far elapsed time can exceed CPU time, cancellation), and **preliminary**
  memory and CPU of the parser and analysis on synthetic `Gathered` inputs: dense TS/JS, 10,000 small files, the
  owner-like 2,800 files and 40 MB. These set the starting caps and `cpu_ms`; they can't account for the archive
  reader's buffers, the outside preload, serialisation and the middleware, which don't exist yet.
- **S5b, production acceptance, after S5 and before anyone but the owner can use it:** every resource case again,
  against the **actual** bundled scanner and the real middleware route, deployed as a controlled staging pair on the
  owner's account (§24.11 S5b): dense TS/JS up to the parsed-code cap, 10,000 small files, an output near 32 MiB, a
  scoped scan asking for outside files over several rounds, the outside preload at its limit, two scans at the same
  moment, the owner-like case, and a slow reader. Each case's peak memory, CPU-ms and wall time are recorded here; the
  caps and `cpu_ms` (and with it each scan's reservation) are then **final**, set with a third of the memory free.
- **S8** checks that the deployed scanner is the measured one: the SHA-256 of `dist/scanner/index.js` recorded at S5b
  equals the deployed script's, and the settings are the measured ones.

**Size caps fail closed with a clear message.** Each limit has a name and UnderGit's own sentence, as in the browser:
for example "This commit's files to analyse come to more than the server's 48 MB limit. Leave out some folders, or
scan in your browser." The scan never returns a partial snapshot.

**GitHub's limits in server mode: a token is required.**

- Without a token GitHub allows 60 requests an hour **per IP address**, and Cloudflare's outgoing addresses are shared
  with many other customers. An anonymous server scan would fail at random, often before it starts.
- So server mode needs a token, even for a public repository (a fine-grained token with public read access is free and
  takes a minute; the app's token guide already covers it). Without one, the app offers the browser mode, which can
  scan a very small public repository anonymously (§5).
- Rejected alternative: allow anonymous server scans and fall back on GitHub's 403 / 429. It would work some hours and
  not others, for reasons the visitor can't see.
- With a token, every request counts against **the token owner's** 5,000 an hour (all of one GitHub user's tokens share
  that allowance). A server scan uses about 25 of them: the tarball is **one** API request per commit (the codeload
  download is not counted), against one request per file in browser mode (about 2,800 for the owner's repository).
- GitHub charges nothing for API calls; its limits only throttle. The `rate-limit` and `secondary-limit` kinds of §5
  apply unchanged.

**The caps (D-25), in D1, no content.** Four resources are taken at admission: the person's lock, the person's daily
count, the site's daily count and the billing period's CPU budget.

- **The lock (SR-4).** A table `scan_locks` (`email` primary key, `lock_id`, `until`). Its life is the fetch deadline
  (3 minutes) plus `cpu_ms` plus one minute: at most 6 minutes with a `cpu_ms` of 2 minutes. The scanner's lease
  (`notAfter`) ends 30 seconds before it. Released with `DELETE … WHERE email = ? AND lock_id = ?` only at a clean end
  of the stream (§24.2), so an old request can't free a newer lock, and an ambiguous end keeps the lock until it
  expires. If the release never runs, the lock expires; retention deletes expired rows once a day. A comparison's
  second request starts only after the first's answer has ended cleanly, so its lock is free.
- **Daily caps:** `counters` rows `server-scan:<email>`, at most **10** a day (a comparison is two requests, so two),
  and `server-scan-all`, at most **200** a day for the site. Settings `SERVER_SCANS_PER_PERSON` (10) and
  `SERVER_SCANS_PER_DAY` (200), not secrets.
- **The billing period's CPU budget:** below.

**Admission is all or nothing (SR-19).** In D1 a statement that changes no rows is not an error, so a batch whose
budget statement finds no room would still commit the lock and the counters written before it. So admission is one
batch built like the membership batches of §9 (Codex CR-11), where one statement decides and every later one is
conditional on that decision:

1. **The decision is the lock.** `INSERT INTO scan_locks (email, lock_id, until) SELECT ?email, ?id, ?until WHERE`
   every prerequisite holds, read from the current rows inside the statement: the person's daily count plus one is at
   most their cap; the site's daily count plus one is at most its cap; the period's reserved CPU plus this reservation
   is at most the budget (an absent counter row counting as zero, so the **first** reservation of a period is checked
   too, SR-1); and, for a scan admitted in the last 10 minutes of a period, the same for the next period (below).
   `ON CONFLICT (email) DO UPDATE SET lock_id = excluded.lock_id, until = excluded.until WHERE scan_locks.until <
   ?now` and the same prerequisites. A live lock, or any prerequisite failing, writes nothing.
2. **Each later statement** (the person's count, the site's count, the period's reservation, and the next period's
   when it applies) is an upsert whose insert and update branches both require `(SELECT lock_id FROM scan_locks WHERE
   email = ?email) = ?id`, the fresh random id this request just tried to write, and `changes() = 1` of the statement
   before it. If the decision wrote nothing, none of them can write.
3. The batch runs as one transaction in D1, so no other admission runs between the decision and the writes. The
   middleware reads the decision's `changes` (and `RETURNING lock_id`): no row means refused, and nothing at all was
   written. It then tells which refusal applies by reading the rows (a live lock: `server_busy`; a daily cap:
   `server_cap`; the budget: `server_budget`), after the fact, for the message only.

The fake D1 (`node:sqlite`) runs the batch as SQLite does: a statement that changes nothing doesn't roll anything back,
so the tests would catch a batch that relied on that.

**The billing period's CPU budget (SR-1).** The daily caps alone don't bound cost: 200 a day for 30 days is 6,000
scans, and Codex's table shows what that can cost:

| CPU per scan | 6,000 scans | Overage beyond the included 30 million |
|---|---:|---:|
| 10 s | 60 million CPU-ms | $0.60 |
| 30 s | 180 million | $3.00 |
| 120 s (a `cpu_ms` of 2 minutes, every scan using all of it) | 720 million | $13.80 |

So admission also needs room in a CPU budget for the **billing period**, with **reservations only**:

- `SERVER_CPU_MS_PER_PERIOD`, default **15 million CPU-ms**: half the account's included 30 million, leaving the other
  half for the site's own Functions, the hourly Worker and the owner's other applications on the same account.
- **What a scan reserves (SR-1, round 3).** Two parts, kept apart because only one is enforced:
  - **the scanner's CPU, enforced:** `cpu_ms`. Cloudflare ends any scanner request that passes it, so the scanner
    can't use more than this.
  - **the middleware's CPU, estimated:** `MIDDLEWARE_CPU_MS`, set at S5b to twice the most the middleware used in any
    measured case, heavily fragmented answers (a 32 MiB `done` line in 1-byte chunks) and cancellations included,
    and at least 1,000. Whether Pages Functions honour a CPU ceiling isn't established (S0 checks); until it is, this
    part is an estimate, not a bound, and is called that.
  A scan reserves the sum, whether it then succeeds, fails, is refused by a busy isolate or is cancelled (Cloudflare
  bills them all).
- **Reservations are never released** within the period. No analytics figure lowers them: a percentile is not an
  upper bound, and analytics can lag or miss a request still running. The scanner's CPU from GraphQL is shown in the
  portal for information only (§24.9).
- **The period** follows the account's billing cycle, not the calendar month: `BILLING_DAY` (1 to 28, read from the
  account's Billing page in S0) gives the cycle's first day, and the counter's row is `counters` with `day` = that
  period's first date (`YYYY-MM-DD`, UTC) and `key` = `server-cpu`.
- **The clean-up must not erase it (SR-23).** Today's clean-up (`retention()` in `src/server/store.ts`, run by the
  hourly Worker `undergit-hourly` at 03:00 UTC) deletes every `counters` row older than yesterday. Unchanged, it would
  delete the period's row within two days, and the next admission would read the absent row as zero and start the
  budget again, as often as it ran. So in S5 `retention()` changes, in the same batch:
  - the daily rule leaves period rows alone: `DELETE FROM counters WHERE day < ? AND key <> 'server-cpu'`, so the
    daily caps' rows still expire as today;
  - period rows get their own rule: `DELETE FROM counters WHERE key = 'server-cpu' AND day < ?`, with now minus 75
    days. A period is at most 31 days, so a row is kept at least 40 days after its period ends, and the Worker needs
    no `BILLING_DAY`. The next period's advance reservation has a later `day` and is untouched;
  - expired locks: `DELETE FROM scan_locks WHERE until < ?`, with now. A live lock is never deleted.

  S8 checks, while `SERVER_SCAN` is still `off`, that the deployed hourly Worker is built from S5 or later. No running
  clean-up may apply the old daily rule to `server-cpu`.
- **Across a period's end.** A scan admitted near the end can run into the next period, and whether Cloudflare bills its
  CPU to the period it started or ended in is for S0 to establish. Until then, a scan admitted within the last 10
  minutes of a period (longer than any lock's life) reserves its full amount in **both** periods, and must fit both.
- **Zero and small budgets:** a budget of 0, or one smaller than a single reservation, admits nothing, from the first
  request of a period on (the decision reads an absent row as zero, step 1 above).
- With `cpu_ms` at 60,000 and the middleware's estimate at 1,000, the budget admits 245 scans a period (a comparison is
  two). If the owner's real use runs into it, the portal says so, and the owner can raise the budget knowing the worst
  case (each 1 million CPU-ms beyond the included 30 million costs $0.02).
- **What the bound is.** The scanner's part of every admitted scan is bounded by Cloudflare; the middleware's part is an
  estimate. Even if the estimate were wrong tenfold, 245 scans would use 2.5 million CPU-ms of middleware time, well
  inside the 15 million the budget leaves unused of the included 30 million.

- **Is the $2 limit real?** S0 establishes, from the account's billing settings and Cloudflare's documentation,
  whether a spending limit exists for Workers on this account, what it covers (Workers, Pages Functions, D1) and what
  happens at it. It is an S0 acceptance item: until it is known, the design relies only on the budget above, which
  stays inside the included allowance whatever the limit does. **S0 (§24.4.1):** a Workers spending limit exists, counts
  requests and CPU after the included usage (not D1 or other products), and at it rejects new invocations of every
  Worker on the account; whether Pages Functions are stopped too, and whether this account has a limit and of how much,
  are open (owner step 1, §24.12).

### 24.4.1 S0: what was established (2026-12-17)

S0's live checks ran on the owner's Cloudflare account with the session's API token, through a throwaway Worker,
`undergit-s0-probe`: no route, `workers.dev` and preview addresses off, no bindings, no secrets, no outside calls, Workers
Logs off. A publicly reachable caller in front of it was not deployed (this session's permission checks refused it), so
the probe ran **on a schedule** (`* * * * *`, one scenario a minute, 12:31 to 12:44 UTC), and was read through the
account's GraphQL analytics (`workersInvocationsAdaptive`: CPU, wall time, peak memory, start-up CPU, outcome) and a
real-time tail session (its own log lines: numbers only). Its schedule was then removed and the Worker deleted; the
account's Worker list was read back unchanged. Nothing else on the account was changed, and nothing was bound to the
Pages project. The token can upload and delete Worker scripts and read analytics; it can't read billing, Logpush jobs or
Workers Observability (each refused with an authentication error).

Each answer is marked **measured** (on the account, or locally where it says so), **docs** (Cloudflare's own page,
read on 2026-12-17) or **open**.

**The platform**

| Question | Answer | How |
|---|---|---|
| Maximum `cpu_ms` | 300,000 (5 minutes); default 30,000. An upload with 300,001 is refused: "Cannot set CPU time limit higher than 300 seconds (300000 ms)." | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#cpu-time), [configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#limits)); measured |
| Is `cpu_ms` a hard ceiling? | **No.** The docs: "Each isolate has some built-in flexibility to allow for cases where your Worker infrequently runs over the configured limit. If your Worker starts hitting the limit consistently, its execution will be terminated according to the limit configured." With `cpu_ms` = 2,000, three synchronous burns were each ended at exactly **4,000 ms** of CPU (`exceededCpu`, "Worker exceeded CPU time limit."), and one run of ten 0.2 s burns with a timer between them finished normally at **2,327 ms**. So an invocation used up to twice its `cpu_ms` | docs (same pages); measured |
| Does `cpu_ms` apply through a service binding? | Not shown. The docs say only how it is billed: a call through a binding is "One request (for the initial invocation of Worker A)" and "The total amount of CPU time used across both Worker A and Worker B". Whether the callee's own `cpu_ms`, or the caller's, ends it is not stated | **open** (needs the binding to Pages, the owner's step, or a reachable caller) |
| Can a Pages project set `limits`? | "You can configure limits for your Pages project in the same way you can for Workers." | docs ([Pages configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/#limits)); not measured |
| Memory | "Memory per isolate: 128 MB" … "This limit is per-isolate, not per-invocation. A single isolate can handle many concurrent requests." Two runs over it were ended `exceededMemory` after reaching 262 MB and 362 MB | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#memory)); measured |
| Two requests at once in one isolate | The docs say an isolate can take many at once, so §24.1's one-scan-per-isolate flag is needed. Whether two scans at the same moment land in one isolate: not measured (scheduled runs come one a minute; the eight runs that logged used six isolates, some reused across minutes) | docs; **open** |
| Subrequests | Workers Paid: "10,000 (up to 10M)" per invocation, set with `limits.subrequests`; "Each subrequest in a redirect chain counts against this limit"; a call through a binding counts toward the caller's; "A single request has a maximum of 32 Worker invocations". At most six connections may wait for response headers at once, shared with a Worker called through a binding. The scanner's own stop at 500 stays | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#subrequests), [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/#limits)) |
| Start-up | Limit: "A Worker must parse and execute its global scope … within 1 second." The 4.7 MB bundle with the parser imported **at the top level**: `startup_time_ms` 231, 243 and 152 on three uploads. With the parser imported only when a scan starts: 0, and 0 to 6 ms of start-up CPU per run | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#worker-startup-time)); measured |
| Script size | "Worker size (uncompressed): 64 MiB" … "There is no compressed size limit." (not 10 MB compressed, as the table above had it) | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#worker-size)) |
| The parser in workerd | The browser parser bundle (`ts-browser.js`) **fails to load in a Worker**: upload refused, "Uncaught TypeError: r.platform is not a function". workerd has a `process` with `nextTick`, and Vite's `require` shim is defined, so TypeScript's `isNodeLikeSystem()` takes it for Node. With that one test replaced by `false` in the built file, it loads and analyses. S4's scanner build must deal with it | measured |
| The clock | "`Date.now()` returns the time of the last I/O. It does not advance during code execution." In every run the clock read 0 ms across the synchronous analysis (up to 3.6 s of CPU); after a `setTimeout(…, 0)` it read 0 in six runs and 1,977 and 2,886 ms in two (real wall time 4.2 and 5.6 s) | docs ([security model](https://developers.cloudflare.com/workers/reference/security-model/#step-1-disallow-timers-and-multi-threading), [timers](https://developers.cloudflare.com/workers/runtime-apis/performance/)); measured. See §24.2 |
| Elapsed time against CPU time | Waiting "does **not** count toward CPU time"; an HTTP request has no duration limit "as long as the client remains connected". Without I/O, wall time was 1.00 to 1.27 times CPU time (14 runs). With a slow reader: not measured | docs ([limits](https://developers.cloudflare.com/workers/platform/limits/#duration)); measured without I/O; **open** with a slow reader |
| Cancellation | "If Worker A calls Worker B through an HTTP or RPC service binding, cancellation can continue down that chain" … "The calling Worker can also be a Pages Function." "Can", not "does" | docs ([service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/#request-cancellation)); **open** (not measured) |

**Preliminary memory and CPU of the analysis** (synthetic `Gathered` inputs: generated TS/TSX with imports, functions and
classes, a few migrations, documents, JSON and binary files; no repository content). Measured **in a Worker** (the
probe, the analysis bundled as the scan worker is, peak memory from analytics) and **locally** (Node 22, no memory
limit):

| Case | TS/TSX | Files, bytes in all | Worker: peak memory, CPU | Node: analysis CPU |
|---|---:|---|---|---:|
| dense, 10 files of 40 KB | 0.4 MB | 12, 0.4 MB | 35.6 MB, 0.48 s | — |
| dense, 25 files | 1.0 MB | 27, 1.0 MB | 51.2 MB, 1.46 s | — |
| dense, 50 files | 1.9 MB | 52, 2.0 MB | 75.4 MB, 1.16 s | — |
| dense, 100 files | 3.9 MB | 102, 4.1 MB | 125.0 MB, 3.61 s | — |
| 1,000 small files | 1.0 MB | 1,002, 1.0 MB | 54.0 MB, 1.07 s | — |
| 10,000 small files | 10.2 MB | 10,002, 10.2 MB | **over the limit** (`exceededMemory` at 262 MB, 5.3 s) | 7.7 s |
| dense, 400 files | 15.4 MB | 402, 15.4 MB | not run | 11.0 s |
| owner-like | 12.3 MB | 2,800, 40.1 MB | **over the limit** (`exceededMemory` at 362 MB, 5.5 s) | 9.4 s |

Locally, the parsed trees alone take 44 to 50 bytes of heap per byte of TS (Node keeps full pointers; workerd's numbers
above work out at about 25), on top of about 43 MB for TypeScript itself, and every case of 1.9 MB of TS or more failed
under a 128 MB Node heap. In the Worker, memory grows with the TS/JS parsed, about 25 MB per MB, from about 25 MB.

**This breaks the design's numbers (reported, not redesigned).** §24.4's starting caps (48 MiB of kept content, 16 MiB of
parsed TS/JS) can't fit in 128 MB: 3.9 MB of TS/JS already reaches 125 MB, and the owner-like case (the reason for the
server mode, §24) fails at about three times the limit. By the rule above (a third of the memory free, so about 85 MB),
the measured starting caps are **parsed TS/JS 2 MiB** and **kept content 8 MiB** (the content's own bytes sit in the same
isolate, beside the archive reader's buffers, which aren't measured yet). With those caps the server mode can't scan the
owner's repository unless most of its code is left out. What to do was open (`docs/DISCUSSION.md`); D-32 answers it below.

**Starting `cpu_ms`: 10,000**, by the rule of the table above: the largest scan measured within the caps above used 1.46 s
of CPU, twice that rounded up to 10 s. It is preliminary (no archive reading, hashing or serialisation of a real scan yet),
and S5b sets it. Since an invocation was seen to run to **twice** its `cpu_ms` (above), the scanner's part of a
reservation is a bound only at 2 × `cpu_ms`; the reservation of §24.4 counts `cpu_ms` once. That is reported here, not
changed.

**D-32 (2026-12-17): the analysis without its syntax trees, measured again.** Option (c) of the open question was built
(D-32, §4 "As built for D-32"): each file's tree is dropped once its facts are taken, and the Supabase pass parses again
only the files it reads. Every snapshot below is byte for byte the one the analysis gave before D-32.

*Locally* (Node 22; "least heap" is the smallest `--max-old-space-size`, in steps of 4 MB, at which the case completes;
"peak" is the largest heap the garbage collector reported). "+ Supabase calls": every file reads a table, calls an RPC
and an edge function through a client made in every 25th file from a key constant in another file, so the Supabase pass
parses every file again.

| Case | TS/TSX | Before: least heap, peak | D-32: least heap, peak | D-32 within 128 / 96 MB |
|---|---:|---|---|---|
| dense, 10 files | 0.4 MB | 62 MB, 80 MB | 47 MB, 63 MB | yes / yes |
| dense, 25 files | 1.0 MB | 93 MB, 135 MB | 47 MB, 64 MB | yes / yes |
| dense, 50 files | 1.9 MB | 141 MB, 158 MB | 47 MB, 66 MB | yes / yes |
| dense, 100 files | 3.9 MB | 234 MB, 251 MB | 51 MB, 69 MB | yes / yes |
| 1,000 small files | 1.0 MB | 93 MB, 113 MB | 47 MB, 72 MB | yes / yes |
| 10,000 small files | 10.2 MB | 547 MB, 619 MB | 105 MB, 185 MB | yes / no |
| 10,000 small files + Supabase calls | 6.5 MB | 391 MB, 469 MB | 156 MB, 279 MB | no / no |
| owner-like | 12.3 MB | 645 MB, 666 MB | 74 MB, 100 MB | yes / yes |
| owner-like + Supabase calls | 11.8 MB | 621 MB, 654 MB | 78 MB, 110 MB | yes / yes |

Analysis CPU is about the same without Supabase calls (owner-like: 7.2 to 7.3 s before, 6.3 to 6.6 s after, on a busy
machine) and up to about 40% more when every file is parsed twice (owner-like + Supabase calls: 6.9 to 7.2 s before,
9.0 to 10.3 s after). `npm run check:memory` keeps the owner-like case, in both variants, within 96 MB.

*In a Worker*, as S0 measured (the same throwaway `undergit-s0-probe`: no route, `workers.dev` and preview addresses
off, no bindings, no secrets, Workers Logs off; one scenario a minute on a `* * * * *` schedule, 13:55 to 14:14 UTC;
read from `workersInvocationsAdaptive`; then its schedule removed, the Worker deleted, a read of it answered 404 and the
account's Worker list read back unchanged). The bundle is the D-32 core, built and patched as in S0. Two runs a case:

| Case | S0, before: peak memory, CPU | D-32: peak memory, CPU (two runs) |
|---|---|---|
| dense, 10 files | 35.6 MB, 0.48 s | 30.4 MB, 0.61 s · 30.6 MB, 0.68 s |
| dense, 25 files | 51.2 MB, 1.46 s | 30.4 MB, 0.48 s · 28.9 MB, 0.85 s |
| dense, 50 files | 75.4 MB, 1.16 s | 31.2 MB, 2.21 s (two runs that minute) · 36.6 MB, 0.97 s |
| dense, 100 files | 125.0 MB, 3.61 s | 35.7 MB, 3.40 s · 35.0 MB, 1.54 s |
| 1,000 small files | 54.0 MB, 1.07 s | 33.0 MB, 0.77 s · 34.0 MB, 1.50 s |
| 10,000 small files | **over the limit** (262 MB, 5.3 s) | 87.0 MB, 6.37 s · 91.8 MB, 7.80 s |
| owner-like | **over the limit** (362 MB, 5.5 s) | 78.6 MB, 6.58 s · 87.6 MB, 9.67 s · 89.3 MB, 4.35 s (a third run) |
| owner-like + Supabase calls | not run | 83.6 MB, 8.71 s · 83.8 MB, 7.08 s · 93.1 MB, 7.32 s |

Every case now completes within 128 MB. Peak memory is the isolate's, not the run's: a run with nothing to do, straight
after the owner-like case, read 83.8 MB, so a run in a reused isolate can include the last run's garbage, and the
figures are upper bounds. CPU varied by up to two times between runs of the same case.

**What it changes.** The owner-like case fits the Worker with 35 to 49 MB to spare, against three times the limit before.
It sits at or above S0's working line of about 85 MB (a third of the memory free), before the archive reader's buffers,
the outside preload and serialisation, which don't exist yet. So S0's measured starting caps (2 MiB of parsed TS/JS,
8 MiB of content) no longer follow from the measurements, and new starting caps are **open**: S1 or S5b sets them, by
the rule of §24.4, on the bundled scanner. 10,000 small files with Supabase calls on every file still needed more than
128 MB of Node heap locally (its snapshot alone is 42 MB of JSON, with 100,000 relationships and 10,451 facts), and
wasn't run in the Worker.

**Billing**

| Question | Answer | How |
|---|---|---|
| Does a spending limit exist on Workers Paid? | Yes: "Set a Workers spending limit to block new invocations at a spending threshold. The limit counts request and CPU charges after included usage, excludes the subscription fee, and can interrupt every Worker on your account." | docs ([pricing](https://developers.cloudflare.com/workers/platform/pricing/#control-usage-costs), [spending limits](https://developers.cloudflare.com/workers/platform/spend-management/)) |
| What it covers | "Requests and CPU time"; excluded: "The Workers Paid subscription fee and charges for other products". "A Workers limit does not include Durable Objects, Workers AI, Workers KV, R2, or other products used by your application" (so not D1). Pages Functions "are billed as Workers", but the spending-limit pages don't name them | docs ([spend management](https://developers.cloudflare.com/billing/manage/spend-management/#what-counts-toward-a-limit), [Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/)) |
| What happens at it | "Cloudflare rejects new invocations of your Workers, including: Incoming HTTP requests. Cron Triggers. … Calls from other Workers or Durable Objects." "HTTP visitors receive error `1103`." "Static assets served without running your Worker continue to be available." "A Workers limit applies to the whole account". It is not exact: "Usage reporting and blocking take time, so usage can continue after the threshold is reached." The block ends when the limit is raised, turned off or removed, or "at the start of the next subscription billing period" | docs ([spending limits](https://developers.cloudflare.com/workers/platform/spend-management/#what-stops-at-the-limit)) |
| Does it stop every Worker and the Pages site? | Every Worker of the account: yes (docs). The Pages site: **open**. Its middleware runs on every request (§9), so if Pages Functions are blocked the whole site stops, as §24.5 assumes | docs; **open** for Pages Functions |
| Is there a limit on this account, and how much? | Not readable with the session's token (billing refused) | **open** (owner step 1) |
| The billing period and `BILLING_DAY` | "Usage data is aligned to your billing cycle, not the calendar month. Your billing period start date is determined by the first purchase date on your account." "If your subscription renews on the 15th, the limit resets on the 15th." The account's own day: not readable with the token | docs ([billable usage](https://developers.cloudflare.com/billing/manage/billable-usage/#select-a-billing-period), [spend management](https://developers.cloudflare.com/billing/manage/spend-management/#resume-service-or-change-a-limit)); **open** (owner step 1) |
| Which period a request across the boundary is billed to | The docs don't say. The two-period reservation of §24.4 stays | **open** |
| Prices | Workers Paid: $5 a month minimum; Standard: 10 million requests a month included, then $0.30 a million; 30 million CPU-ms included, then $0.02 a million; "No charge or limit for duration". Pages Functions count against the same quotas. A call through a service binding is one request in all, and the CPU of both Workers | docs ([pricing](https://developers.cloudflare.com/workers/platform/pricing/#workers), [service bindings](https://developers.cloudflare.com/workers/platform/pricing/#service-bindings)) |
| The account's usage model | `standard` (account default and the hourly Worker's) | measured |

### 24.5 Privacy and security

**The token.**

- Sent once, in the POST body (not a header, so request-header logging can't hold it), over HTTPS to the site, to a
  fixed address with redirects refused (§24.1, SR-8).
- In memory in the middleware for that request only, passed to the scanner in the body of the binding call, used only
  in the `Authorization` header of that scan's `api.github.com` requests, and dropped when the request ends.
- Never logged by UnderGit's code, never stored (no D1, KV, R2, Cache, Durable Object), never in a progress line, a
  failure message, the usage row or the snapshot. The codeload address (§24.2) gets the same treatment.
- The app's token box keeps its rules (§6): memory by default, "Remember on this device" off by default. In browser mode
  it is sent only to GitHub. The text beside the box says both (§24.13).

**The code.**

- Processed in memory, in one request. Nothing is written to D1, KV, R2, the Cache API or a Durable Object; the scanner
  has no bindings to write with. GitHub's answers are fetched with `cache: "no-store"`.
- No logs from UnderGit's code: the scanner and the scan route never call `console.*` (a source scan in the tests fails
  the build if they do, like the core-boundary test).
- **Errors never echo repository content.** Every failure is a `GitHubError` with UnderGit's fixed sentence. Any other
  exception, whatever its text (a runtime error can carry an address, and the codeload address carries a token),
  becomes `unexpected` with a fixed sentence. Tar names, paths and GitHub's text are read only to decide, never
  repeated.
- The snapshot goes back to the visitor's browser only. It is not kept on the server.
- Plainly: in server mode the code passes through Cloudflare's network and UnderGit's code running there, in memory.
  The privacy text says so (§24.13).

**Unverified until S0 and S8 (SR-12): conditions for turning server mode on.** What the platform itself records can't
be settled by reading UnderGit's code. These are checked, and recorded in this section, before `SERVER_SCAN` leaves
`off`; any that can't be shown is a reason to keep it off, not a footnote:

- **The private archive's real path.** With a disposable private repository and a disposable fine-grained token
  limited to it, both created by the owner for this check (the token through the secure form, never the chat): the
  tarball's `302`, where the signed query is, that the codeload request carries no `Authorization`, what codeload
  answers for a bad or expired address, and that neither answer is cached (a second request with the token revoked must
  fail). The live check prints only outcomes, never an address, a header or a body.
- **What both layers record:** the Pages Function and the scanner Worker. For each: Workers Logs and its invocation
  logs, traces (whether subrequest addresses, such as the codeload address, are captured), exception reporting
  (whether an uncaught error's message is kept), real-time tail, Logpush jobs and any other account-level collection.
  Every one that could hold a body, a header or a subrequest address must be off or shown not to; the scanner's
  config sets `[observability] enabled = false`, and S8 reads every setting back on the account.
- **Cancellation:** whether the browser aborting the fetch cancels the Pages request and, through the binding, the
  scanner's request. The design doesn't depend on it (the deadlines and the lock's expiry do the work, SR-4), but the
  privacy text must not claim more than is true.

**S0 (2026-12-17): what is known of these conditions.** None is met yet; `SERVER_SCAN` stays `off`.

- **The private archive's real path: open.** It needs the owner's disposable private repository and token (owner step 2,
  §24.12).
- **What the scanner Worker records (docs; settings measured).**
  - Workers Logs is on by default for new Workers: "All newly created Workers will come with the observability setting
    enabled by default." So the scanner's config must say `[observability] enabled = false`. The probe, uploaded through
    the API with `observability.enabled = false`, read back `false`.
  - What an invocation log holds, when on: "the request URL, including any query string, after redaction", the method,
    "the request headers" (values redacted when the name contains `auth`, `token`, `key`, `secret` and the like), and
    the response status; "Invocation logs do not include request bodies, response headers, or response bodies." Kept
    up to 7 days. The token travels in the body, so an invocation log wouldn't hold it; console output and uncaught
    exceptions would be logged too ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#invocation-logs)).
  - Traces are off unless asked for (`traces.enabled` "defaults to `false`"); when on, they record "All outbound HTTP
    requests, capturing timing, status codes, and request metadata", which could include the codeload address, so they
    must stay off ([traces](https://developers.cloudflare.com/workers/observability/traces/)).
  - **Real-time tail works on any Worker for anyone whose token may read it, whatever the logging setting.** S0 opened a
    tail session on the probe (Workers Logs off) with the session's token and received each run's outcome, its console
    lines and its exception messages. That is why the scanner never calls `console.*` and its errors are fixed
    sentences.
  - Workers Logpush is a per-Worker setting: `logpush` read `false` on the hourly Worker. The account's Logpush jobs
    couldn't be read (the token has no Logs permission): **open** (owner step 3).
  - GraphQL analytics keep, per invocation group, counts, CPU, wall time, peak memory, response size, status and colo;
    no address, header or body (the dataset's fields, read in S0).
- **What the Pages Function records (docs; partly open).** "Pages Functions provide real-time log tailing. For persistent
  log storage, queryable logs, and tracing, use Workers Observability on Cloudflare Workers"
  ([Pages debugging](https://developers.cloudflare.com/pages/functions/debugging-and-logging/)): no stored logs by
  default, but a tail shows each request's URL, headers, console lines and exceptions while it is open. The Pages
  project's settings read back no logging setting. Logpush for Pages: **open** (owner step 3).
- **Cancellation: open** (docs say it "can" pass down the binding; §24.2).

**The gate.** `/api/scan` refuses anything outside the rules every `/api` call already meets, plus its own (§24.1 step
2): `SERVER_SCAN`; `POST`; same `Origin`; JSON; `X-UnderGit-App: 1` (a header a cross-site form can't send, as the
portal's `X-UnderGit-Portal`); `MAX_SCAN_REQUEST` and the strict schema; the lock, the caps and the budget; a D1 error refuses (503),
as everywhere.

**If Cloudflare stops the account (SR-7).** If a spending limit does stop invocations (S0: it does for every Worker of
the account; for Pages Functions the docs don't say, §24.4.1), it stops every Worker and Pages Function of the account, not only the scanner; Pages Functions fail closed (§9), so the gated site stops
answering. An open app page then can't count on anything from the site either: each job starts a fresh
`/app/worker.js`, and each report a fresh `/viewer/` frame, both behind the middleware. So the design **makes no
promise** that the browser mode works in that state:

- The app offers "Scan in my browser instead" after a server failure, and if starting the scan worker or the viewer
  then fails, it says "UnderGit's site can't be reached right now. Try again later." It never pretends otherwise.
- The period's budget (§24.4) keeps server scans' worst case inside the included allowance, so they can't be what
  brings the account to a limit; the portal shows the budget's use, and the owner can lower it.

**The threats.**

| Threat | Defence |
|---|---|
| SSRF through the redirect | One hop, by hand; `https:` and exactly `codeload.github.com`, no port or user info, path naming the repository and commit; codeload's own redirects refused. Owner and repository names pass `validRepoName`; the commit is 40 hex characters. The `fetch` wrapper refuses every other origin. The scanner has no bindings or secrets to reach anything else with |
| The token replayed by a redirect (SR-8) | The page's POST to a fixed same-origin address with `redirect: "error"`; the binding call with `redirect: "error"`; a fetch that meets a redirect fails before any second request |
| Token leak | Body, not header; memory only; only in `Authorization` to `api.github.com`; never to codeload (its address carries GitHub's own short-lived token); fixed error sentences; no `console.*`; platform logging verified off (above). Tests plant a marker token and a marker codeload token and look for them in every line of every answer, every D1 row and every captured console call |
| A gzip or tar bomb | Expanded bytes 512 MiB and entries 50,000, counted to gzip's end, drain included; pax and long-name records 64 KB, one pending set; sizes checked against the tree before any entry's data is buffered. Decompression is native, so 512 MiB costs a few seconds of CPU at most |
| Path traversal and name confusion | Nothing is written to disk. Names are never normalised; odd ones are discarded; the top prefix comes from the first repository entry and is removed exactly once; the lookup is an exact string match in the tree's plan; every kept entry's size and blob id are checked against the tree |
| Symlinks and links | Never followed or resolved: symlink and hard-link entries are discarded, and the tree, not the archive, says what is a symlink or a submodule |
| The CPU limit | `cpu_ms` from S0's measurements; the fetch deadline on every wait; caps on content, parsed code and requests; one scan per person and per isolate. Past Cloudflare's limit, the request ends and the page offers the browser |
| Memory | One scan per isolate; caps measured on the bundled scanner with headroom (S0); the middleware never buffers the snapshot |
| Two scans for one person (SR-4) | One live admission per person: a lock with its own id, released only by its holder and only after a clean end; kept until it expires after anything ambiguous. The lease's timer aborts requests and writes in progress; no new request or line after it is observed. Leftover work overlapping a newer scan is possible in rare cases, stated and budgeted (§24.2) |
| Someone else calling the scanner | No route, no `workers.dev` address, no preview URLs: only the binding. S8 checks the `workers.dev` address answers nothing |
| Cost | The billing period's CPU budget, worst-case reservations only, never released, inside the included allowance; 10 a day each, 200 a day in all; `SERVER_SCAN` to turn it off at once |
| A hostile repository's text | As today: the analysis never runs anything; the snapshot goes to the same sandboxed viewer, after the page's full schema check |

### 24.6 Choosing folders before a scan (both modes)

The owner's proposal: fetch the folder structure first and let the visitor untick folders (documents, architecture,
assets) before the scan.

**Is it worth it?** Yes in browser mode, a little in server mode.

- In the browser, each distinct file content is one request (files with the same blob id are fetched once, SR-13), so
  a `docs/` folder of 600 different files costs about 600 requests and about a minute at the paced rate (§24.7).
- Every file in the scope is fetched today, documents and images included, because the inventory records each one's
  lines and binary status, which need its bytes. Only its blob id comes from the tree.
- On the server the archive comes whole either way (the app says so, §24.8); unticking saves hashing, memory and
  analysis time, not download.
- The cost is a partial report. So the report must say what was left out, the database analysis must say what it
  couldn't read (SR-2), and two scans that left out different folders are compared as such (SR-6).

**The flow.**

1. After Pick (a commit, or two for a comparison), the page reads the tree itself through the existing request layer
   (`github/client.ts`: only `api.github.com`, no redirects, the token only in `Authorization`):
   `GET /repos/{o}/{r}/git/trees/{commit}?recursive=1`, **one request** (GitHub accepts a commit id there). For a
   comparison, one per commit, and the list is the union of both. The same in both modes. Nothing from it is sent
   anywhere.
2. If GitHub marks it truncated, the page reads the top level only (one more request) and shows the top folders without
   counts ("sizes unknown"). The real scan walks the full tree, as today.
3. **The list:** the top-level folders and, opened on demand, their sub-folders, each with its file count and total
   size, the root's own files as one line. Every folder is ticked. Next to each, a short note from the core's own rules
   (`categoryOf`, `languageOf`, `MIGRATION_PATH`): "code", "migrations", "config", or "not analysed: only counted"
   (documents, images). Unticking a folder that holds migrations, a `package.json` or a tsconfig shows one line saying
   which part of the report will be incomplete ("the database section will mark the tables these migrations change as
   unknown").
4. **The estimate (SR-13)**, updated as folders are ticked, computed with the gatherer's own functions on the listed
   entries (`limit`, `withinBudget`, distinct blob ids, and for a comparison the union of both plans): files to fetch,
   GitHub requests, and in browser mode the expected time at the paced rate and whether it fits what GitHub said is
   left of the hour. It is labelled "about": the identity walk's pages, outside files the analysis may still ask for,
   and a truncated listing are not known until the scan. In server mode it shows the GitHub requests (about 25) and
   that the whole archive is downloaded whatever is unticked.
5. The unticked folders become `leftOut` (at most 10, sorted; past 10 the page asks to untick a parent folder instead).
   In server mode the request must also pass the shared schema, each folder's and the scope's 1,024 bytes included,
   and fit `MAX_SCAN_REQUEST` (§24.1 step 1, SR-24): the page checks the actual request as folders are unticked, and
   again before Scan, and says so when it doesn't pass.
   The tree read here is only for display: the scan reads and checks the tree again (one request), so a list from a
   stale or forged answer can't change what is analysed, only what is asked for.

**In the core.** `GatherOptions.excludePrefixes` is **not** the right tool, and is left alone:

- `inScope` returns false for an excluded path, so the gatherers drop it **silently**: not in the inventory, not in
  the limitations, not an outside file. That is right for its one use, UnderGit's own output folders
  (`src/node/scan.ts` refuses an output folder that holds tracked files for exactly this reason), and wrong for a
  visitor's choice.
- `configHash` doesn't include it ("output folders are not among them", `analyse.ts`).

So a new field, `GatherOptions.leftOut: string[]` (folder paths ending in `/`, sorted, at most 10), with one owner of
its rule in `gather.ts`. Another helper is building the browser's folder picker to exactly these rules:

- **Real paths stay real (SR-2).** A file under a `leftOut` folder is not in the inventory and is never read or
  fetched. It is recorded as a skipped entry `{ kind: "excluded", path: <its real path>, shownAs: <the folder> }`.
  `Skipped` gains the optional `shownAs`, used **only** by the limitation's example. Everything that decides anything
  uses `path`: `analyse.ts`'s `unread` set (lines 146 to 155) sees the real migration path, which passes
  `MIGRATION_PATH`, so every table that migration may change is `unknown`, never "RLS not enabled", exactly as for any
  other unread migration (spec: "A migration that can't be read … makes every table that exists by then `unknown`").
- **Known to exist, contents withheld (SR-2, SR-15).** Leaving a folder out withholds its files' **contents**, never
  the fact that they exist: the verified tree established that. So:
  - `Gathered.withheld: ReadonlySet<string>` lists every path under a `leftOut` folder, inside the scope or outside it
    (paths only; nothing is fetched).
  - A left-out file **outside the scope** also stays in `outside.paths`, and `outside.read` gives `null` for it: exactly
    the existing state of an outside file over the size cap (it exists; it can't be read).
  - `analyse.ts` uses `withheld` wherever it asks whether a path **exists**, and never reads one: `allPaths` (so an
    import of `../shared/client.ts` resolves as an existing file, `imports.ts`'s `probe`, not as missing); the edge
    functions Supabase analysis checks for existence (`outsidePaths`, so invoking a left-out
    `supabase/functions/invoice` is "a function outside the scan", as for an outside one, not an unresolved call);
    and `unread`, so a left-out migration makes its tables `unknown`. `contentOf` returns `null` for every withheld
    path.
  - **The other consumers, audited:** `above` (manifests and tsconfigs above the scope) sees a left-out outside config
    as present and unreadable, as an oversized one is today; a left-out config **inside** the scope is not in the
    inventory and isn't read, which the folder screen warns about (§24.6 step 3). Nothing else reads `outside.paths`.
- **The limitation.** The snapshot's existing `excluded` limitation counts the left-out files and names the folders
  (from `shownAs`): "412 files left out, e.g. docs/, assets/". `collectLimitations` lists the `shownAs` folders first
  among the `excluded` examples (then the rest, sorted), so all of at most 10 are named. No new limitation kind, so no
  schema change and no `schemaVersion` bump. No existing golden has a `shownAs`, so the goldens don't change; a test
  checks.
- **`configHash`** includes `leftOut` **only when it isn't empty**, so every existing golden and saved scan keeps its
  hash, and a partial scan never replaces a full one in the saved scans.

**What a comparison can know (SR-6).** The snapshot itself doesn't carry the `leftOut` list (that would be a schema
change), and the comparison sees only two snapshots: a downloaded and reloaded file, or one made by the command line,
has no app metadata. So:

- **The core's reason is plainly generic (SR-6, round 2).** When the scopes match and the `configHash`es differ, the
  reason becomes **"Different scan options."**, with no list of which options: a hash can't say which changed, and a
  left-out folder can leave no trace at all in a snapshot (a folder absent from that commit, or left-out files only
  outside a scoped scan). This changes the existing sentence, "Different scan options (size limits or untracked
  files).", so the goldens that hold it (fixture 01's `compare-head-to-working-tree`: `compare.json`, `compare.html`
  and the command line's `stdout.txt`) are updated **deliberately**, in a commit of their own that changes that
  sentence and nothing else, and says so (as §4 did for AR-4). Truth comes before keeping a golden.
- **The precise list comes from the app, when it has it.** The app keeps `leftOut` beside each saved scan (as it keeps
  `repoIdReason`). When both sides have it, the comparison view adds "Left out: before docs/; after none". When either
  side lacks it (a loaded file), it adds nothing beyond the core's reason and the limitations, which name the folders
  that existed in that commit. Nothing is inferred.
- **The report's Overview** says "Folders left out: docs/, assets/" from the app's list when it has one, else from the
  `excluded` limitation's folder examples, which is true for that commit.
- **In a comparison scan**, both sides use the same `leftOut` and scope, chosen once from the union of the two trees.
  A folder that isn't in one of the commits leaves nothing out there; the hashes still match, because the list is the
  same.
- The command line doesn't change: it has no way to set `leftOut` (a `--leave-out` flag could come later, with the same
  field).

### 24.7 Browser mode improvements

The owner's browser scan hit the 3-minute limit. The cause is the arithmetic, not a bug:

- **GitHub's secondary limits** (GitHub's REST documentation, "Rate limits for the REST API"): at most 100 requests at
  once, and at most **900 points a minute** for REST, a `GET` costing 1 point. So 2,800 files can't be fetched in less
  than about 3 minutes 10 seconds whatever the browser does, and a scan that goes faster gets throttled.
- **The batch loop** (`fetchBlobs`) waits for the slowest of each 6 before starting the next 6, so it runs at the pace
  of the slowest answers.

**Changes:**

1. **A fixed pool instead of batches.** `fetchBlobs` keeps N requests in flight: when one ends, the next starts.
   `ensureAllowance` is checked before each request, not each batch (cheap: it reads counters), and the first failure
   stops the pool (the others are aborted through the scan's signal).
2. **Pacing.** A token bucket in the request layer allows at most **12 requests a second** (720 a minute, 80% of
   GitHub's 900), so a large scan is paced rather than throttled.
3. **New limits** (`github/limits.ts`):

   | Limit | Today | Proposed | Why |
   |---|---|---|---|
   | `concurrency` | 6 | 8 | Enough to keep 12 a second at 0.3 to 0.6 s an answer; far below GitHub's 100 |
   | `timeMs` (per scan) | 3 minutes | 10 minutes | 2,800 files at 12 a second is about 4 minutes; room for retries' waits |
   | `requests` (per scan) | 3,000 | 4,500 | A 2,800-file scan plus its metadata already passes 2,800; the hourly allowance is checked anyway |
   | Page's job limit (`jobTimeMs`) | sides × 3 min + 1 min | sides × 10 min + 2 min | Follows `timeMs` |

4. **A comparison fetches each file once.** Two commits share most of their files. The worker keeps the fetched bytes
   by blob id across the two sides (like the history pages, in memory for the job only), so the second side fetches
   only the files that changed. Before any file, it reads both trees (one request each) and checks the hour's
   allowance against the union of both plans, not twice the first. The content limit counts the union (128 MiB for a
   comparison).
5. **Leaving out folders** (§24.6) cuts requests directly.

**GitHub's 5,000 an hour, for the owner's repository.** About 2,800 files, so one scan is about 2,800 + 25 requests.

| | Requests | Fits 5,000 an hour? | Time at 12 a second |
|---|---|---|---|
| One scan, today's code | ~2,825 | Yes, once | ~4 min (today: stops at 3) |
| A comparison, today's code (each side fetched separately) | ~5,650 | **No**: refused before any file | — |
| A comparison, files shared by blob id, 100 files changed | ~2,950 | Yes, once an hour | ~4 min |
| The same in server mode | ~50 | Yes, about 100 an hour | seconds of download |

The allowance belongs to the token's GitHub user and is shared by all their tokens and tools, so what is left may be
less than 5,000; the page reads it before starting, as today. A second large browser scan within the hour won't fit;
the page says so and offers the server mode.

### 24.8 The app

**The token box (SR-5)** says, before any choice is made, what happens to the token in each mode: "In your browser,
the token is sent only to GitHub. On UnderGit's server, it goes with that one scan to UnderGit's server, which uses it
to read your repository from GitHub and doesn't keep it." The connect screen's lead no longer says the scan runs in
this browser (§24.13).

**The choice**, on the folder screen (§24.6), right above "Scan", as two options with one line each:

- **On UnderGit's server, faster.** "Your token and the whole commit (every folder, even ones you untick) go to
  UnderGit's server on Cloudflare for this scan only. They are used in memory and not stored. Needs a token."
- **In your browser, private.** "Your code and token go only between your browser and GitHub. Slower: about one
  request per file, and large repositories can use up GitHub's hourly allowance."

Below them, the estimate for the chosen mode (§24.6 step 4). A "Why two ways?" link opens two short paragraphs with the
same facts as the privacy page. The server option is shown only when `/api/me` says it is allowed (`serverScan: true`,
from `SERVER_SCAN`); without a token it is shown disabled with "Needs a token".

**The default (D-25):** the server is preselected the first time; after that, the person's last choice, remembered on
that device (`localStorage`, under the email, as the theme is). The choice is always visible before "Scan", so nothing
goes to the server without the visitor seeing which way it goes.

**The live feed** (the owner, 2026-12-17: what is being fetched and processed, as it happens). Both modes show the same
feed, built from counts only:

- the current step ("Reading the history", "Reading the file list", "Downloading the archive" with the bytes received,
  "Checking files", "Fetching files" with done of total, "Analysing"), and the elapsed time;
- the folder list from §24.6, each folder marked waiting, in progress or done, with its files done of total. The page
  already has the names; the lines carry only an index in the commit's own folder order, bound to the page's names
  by a count and a hash (§24.1.2), never a name or a path, so nothing new passes through the server or its logs. If
  the page's order doesn't match the scan's, it shows totals only.

**Stop** aborts the request. The scan's own deadlines and the lease end the server's side whether or not Cloudflare
passes the cancellation on (§24.5). Because the server can't confirm it stopped, the person's lock is kept until it
expires (§24.2): the page says "Your stopped server scan is winding down. You can start another in about N minutes,
or scan in your browser now.", with N from the lock's end, which the middleware returns with `server_busy`. The page's
own limit is 6 minutes.

**Falling back to the browser.**

| What happened | What the page says | Offered |
|---|---|---|
| `server_busy` (429, with the lock's end) | "A server scan of yours is still running or winding down. You can start another in about N minutes." | Try again then, or "Scan in my browser instead" |
| `failed` / `server-busy` (the isolate was busy) | "The server is busy. Try again in a moment." | Try again, or "Scan in my browser instead" |
| The request wouldn't pass the shared schema's field limits or would be over `MAX_SCAN_REQUEST` (found by the page before sending; 400 `invalid` or 413 `size` if one ever reaches the server) (SR-24) | A left-out folder's path over 1,024 bytes: "The path of a folder you left out is too long to send to the server. Untick a parent folder instead, or scan in your browser." The scope over 1,024 bytes: "This scope's path is too long to send to the server. Choose a parent folder, or scan in your browser." The whole request too large: "These folder choices are too long to send to the server. Untick a parent folder instead, or scan in your browser." | Change the selection, or "Scan in my browser instead", with exactly the same scope and folders left out |
| `server_cap` (429) | "Today's server scans are used up; they come back at midnight UTC." | "Scan in my browser instead" |
| `server_budget` (429) | "The server's scans for this billing period are used up." | "Scan in my browser instead" |
| An answer that isn't UnderGit's (a Cloudflare error, the Worker ended for CPU or memory), a stream that breaks the rules of §24.1.1, or `failed` with a server limit (`limit`: `server-content`, `parsed-code`, `server-time`, `snapshot-size`) | "The server couldn't finish this scan." with the reason when known | "Scan in my browser instead", with the browser estimate |
| GitHub's answers (`permission`, `not-found`, `rate-limit`, `token-needed`…) | As today | No fallback: the browser would meet the same answer |
| `not_approved` | As today: the app stops | — |
| The scan worker or viewer can't be loaded (§24.5, SR-7) | "UnderGit's site can't be reached right now. Try again later." | Nothing more |

The fallback is a button, never automatic: the visitor chose the server, and the browser scan may take minutes and use
their hourly allowance. The server's kinds are `SERVER_ERROR_KINDS` (§24.1.1), kept apart from `ERROR_KINDS`, which
the browser's `/api/usage` still accepts unchanged.

### 24.9 Usage and cost

**The usage table** (`migrations/0003_scan_mode.sql`):

- a new column `mode` (`'browser'` or `'server'`, default `'browser'`, with a `CHECK`), so every existing row reads as
  a browser scan;
- a new column `side` (null for browser rows; `0` for a single server scan, `1` or `2` for a comparison's side);
- a new table `scan_locks` (`email`, `lock_id`, `until`), expired rows deleted by retention once a day;
- the billing period's CPU counter in `counters` (`day` = the period's first date, `key` = `server-cpu`), kept 75 days
  from its period's start, so at least 40 days after the period ends, by the clean-up's own rule (§24.4, SR-23).

**Who writes the row.**

- Browser scans: the app, through `/api/usage`, as today (`mode` is always `'browser'` there; the body's schema
  doesn't change).
- Server scans: the middleware, per request, as §24.1.1 sets out: from the held `usage` line at a clean end of the
  stream, else as `failed` / `server-unavailable`. `kind` is `scan` or `failed`, **never `compare`**; `side` says
  whether it was a single scan or a comparison's side; `files` (the snapshot's inventory count), `bytes` (every byte
  received from GitHub: the same meaning as a browser scan's), `ms` (wall time), `mode` = `'server'`. Best effort
  (§24.1.1). The app does not also report a server scan, so nothing is counted twice. Unlike the browser's, these rows
  can't be faked by the visitor.
- **The unit (SR-18).** A browser comparison is one `compare` row, as today. A server comparison is two server rows,
  one per side, which aren't joined: the requests carry nothing that could tie them together, and adding something
  would be a new identifier for no need. So the portal counts **server scan requests**, and among them **comparison
  sides**, apart from the browser's completed comparisons; it never adds the two together or calls a pair of sides a
  comparison. The daily cap counts each side, as intended.
- Still never a repository name, commit, path, code or token.

**The portal** shows usage by day and by person, split by mode, and a "Server scans" panel:

- `SERVER_SCAN`'s state; the billing period's CPU budget, what is reserved, and the scans it still allows;
- server scan requests by day and person, with comparison sides and failures, labelled as requests, not comparisons;
- for information only, never to admit or refuse a scan: the scanner Worker's own numbers from GraphQL
  `workersInvocationsAdaptive`, by its script name: requests, errors, CPU (the sum if the dataset offers one, else the
  quantiles; S7 checks, as step F did), and invocations ended for CPU or memory (the dataset's status);
- the month so far against Workers Paid's included allowance, and an **estimate** of overage in dollars, labelled
  "estimated from Cloudflare's published prices";
- as everywhere, a number that isn't available says so, never zero.

**Cost, for the owner (corrected, SR-1).** Workers Paid ($5 a month) includes **10 million requests and 30 million
CPU-ms a month**; beyond that, $0.30 per million requests and $0.02 per million CPU-ms (Cloudflare's "Workers pricing"
page, Standard usage model; S0 confirmed these on that page on 2026-12-17, §24.4.1; the account's Billing page is owner
step 1). The CPU figures are estimates until S5b measures real scans; S0's preliminary ones are in §24.4.1.

| Per server scan | Expected | Against the included allowance |
|---|---|---|
| Worker requests | 1: "Requests made from your Worker to another worker via a Service Binding do not incur additional request fees" (S0, docs) | 10 million a month: not a constraint |
| CPU-ms, a small repository (100 files) | about 500 | — |
| CPU-ms, the owner's repository (2,800 files, ~40 MB) | about 10,000 to 30,000 (decompression, hashing, parsing). S0, preliminary: its analysis alone took 9,400 in Node, and in a Worker ran out of memory after 5,500 (§24.4.1) | — |
| Reserved per scan in the period's budget, never released | `cpu_ms` (enforced) + `MIDDLEWARE_CPU_MS` (estimated), for example 60,000 + 1,000. S0: the starting `cpu_ms` is 10,000, and a run was seen to use twice its `cpu_ms` (§24.4.1) | The budget is 15 million: half the included 30 million; 245 scans at that reservation |
| GitHub API requests | about 25, from the token owner's 5,000 an hour | GitHub charges nothing; it only throttles |
| D1 | 4 to 5 small writes | Far inside D1's included use |

**What this means:** server scans are admitted only while their reservations fit 15 million CPU-ms a billing period,
half of what the $5 already includes. The scanner's share of each reservation is a ceiling Cloudflare enforces; the
middleware's small share is a measured estimate (§24.4), and the other 15 million of the included allowance is far more
than any error in it. So server scans shouldn't cost anything beyond the $5, whatever the daily caps allow; that is a
bound for the scanner and an estimate for the middleware, not a promise for the whole account. Whether the account as
a whole stays under its spending limit depends also on the owner's other applications; the portal shows the account's month
and the budget, and `SERVER_CPU_MS_PER_PERIOD` can be lowered at any time.

### 24.10 Tests

All in `npm test`, offline. No test calls GitHub, codeload or Cloudflare; the fakes refuse and record any other address,
as `test/helpers/fake-cloudflare.ts` does.

- **The tar reader** (`test/tar.test.ts`), against archives made by `git archive` from the fixtures (local git, no
  network) and by a small tar writer in `test/helpers/tar.ts` for the hostile ones:
  - ordinary files, folders, the pax global comment, pax `path` and `size`, GNU long names, names of exactly 100 and
    155 bytes, empty files, a file of exactly 512 bytes;
  - **fragmented streams (SR-9):** the same archive delivered in 1-byte chunks, in chunks that split headers, pax
    records and multi-byte UTF-8 names, and in one chunk: the same result;
  - hostile: `../x`, `/etc/x`, `a/../b`, `a//b`, `.`, a backslash, NUL; a pax `path` that names another planned file;
    a symlink and a hard link named like a planned file; a duplicate entry; an entry outside the top prefix; a second
    top prefix; a `g` header after the first entry; two `x` headers in a row; metadata at the end; a bad checksum; a
    base-256 size; an octal field of 12 digits; a pax record whose length lies; a pax record of 1 MB; a global comment
    with another commit id;
  - **endings (SR-9):** a truncated archive and truncated gzip; non-zero data after the two zero blocks; a large
    compressed tail after them (counted to its end, refused at the limit); a corrupt CRC or length in the gzip
    trailer; data after the gzip stream; a second gzip member;
  - bombs: a gzip stream expanding past 512 MiB (made by compressing zeros as a stream, never held whole), 50,001
    empty entries; each stops at its limit with the right limit name, without holding the expanded data;
  - **an oversized wanted entry (SR-9):** a planned 130-byte pointer whose entry declares 300 MB: never allocated
    (the test watches allocation through the reader's buffer hook), discarded as it streams, sent to the blob route.
- **The archive transport** (`test/github-archive.test.ts`), the shared gatherer with the archive transport and the
  fake GitHub answering the tarball route with a `302` to a fake codeload:
  - redirects: to another host, to `http:`, with a port, with user info, to a path for another repository, a second
    redirect from codeload, a `200` where a `302` was expected: each refused with `redirect` or `unexpected`, and the
    fake records that nothing else was asked;
  - the token: `Authorization` sent to `api.github.com` only, never to codeload; a marker token and a marker codeload
    query token appear in no line, failure, `GitHubMeta`, snapshot or captured `console` call;
  - mismatches: a file missing (`export-ignore`), changed (`export-subst`), an LFS file's content in place of its
    pointer, a duplicate: each fetched through the blob route and the snapshot still the golden one; more than 200:
    `integrity`;
  - entries in another order than the tree's; two paths with the same blob id; a submodule's empty folder and a
    symlink in the archive: recorded from the tree, never read;
  - deadlines (SR-4): an archive that stalls mid-stream and a GitHub answer that never ends: the scan ends at its fetch
    deadline, with the fake clock, and the stream is cancelled;
  - each server limit (content, parsed code, outside files, requests, time, snapshot size): its own message.
- **Equivalence, in two suites (SR-10).**
  - **Suite A, the transports** (`test/scan-modes-parity.test.ts`): the shared gatherer called directly, by the blob
    transport and by the archive transport, with an injected `fetch` (one fake GitHub serving the case's git objects
    as blobs and a tarball made by `git archive` of the same commit), an injected clock and `now`, and each case's own
    options. **Every one of `test/github-parity.test.ts`'s 18 commit replays:** the 17 snapshots equal byte for byte
    between the transports, and each equal to the command line's golden apart from `repoName` (one case passes a
    non-default `largeFileLines`, which only this suite can express); the invalid UTF-8 names case refused with the
    same kind (`names`) both ways. **Added cases:** a scoped scan whose tsconfig `extends` a chain of JSON files
    outside the scope, one of them not predicted (fetched in a later round), with the outside preload just under and
    just over its 8 MiB limit; a truncated tree walked in parts; NFC and NFD names side by side; duplicate blob ids; a
    shuffled archive; missing entries; the identity budget case (`repoId` null both ways); two `leftOut` cases.
  - **Suite B, the production bundles through their real entry points** (`test/scan-bundles.test.ts`), default
    options only, since neither entry point takes options or a clock, and the request schema is not widened for tests:
    - the scanner: `dist/scanner/index.js` (the file Wrangler deploys, §24.4) imported in Node, its `default.fetch`
      called with a real `Request` built as the middleware builds it, with `globalThis.fetch` replaced for the test by
      the same fake GitHub;
    - the browser: `dist/app/worker.js` in Chromium, its `fetch` answered by the same fake through Playwright's
      routing, as `test/github-worker.test.ts` does;
    - for the 16 replays that use default options, plus the refusal: both bundles' snapshots equal each other and the
      command line's golden, apart from `repoName` and `scannedAt` (the only field normalised: the real clocks run);
      the refusal gives `names` from both. The `largeFileLines` case is in suite A only, and says so.
- **Leaving out folders** (`test/gather-left-out.test.ts`, core):
  - files under `leftOut` absent from the inventory; skipped with their real `path` and the folder as `shownAs`;
    counted under `excluded` with the folders first; `configHash` unchanged when `leftOut` is empty (every golden byte
    for byte); at most 10, each ending in `/`;
  - **migrations (SR-2):** browser code reading `public.invoices`, with the migration that enables its RLS left out:
    the table's RLS is `unknown`, never "not enabled"; the same with a migration that disables RLS; two Supabase
    projects (two `supabase/migrations` folders) with one left out: only its tables become `unknown`; a scoped scan
    with the migrations outside the scope and left out: `unknown` through `withheld`, nothing fetched;
  - **existence (SR-15):** a scoped scan of `app/` importing `../shared/client.ts` and invoking the existing
    `supabase/functions/invoice`, with `shared/` and `supabase/functions/` left out: no unresolved import and no
    unresolved invocation is reported; the same scan with a genuinely missing import target and a call to a function
    that doesn't exist: both still reported as unresolved; an in-scope import of a file under a left-out folder:
    resolved as existing, not missing; a left-out config above the scope: treated as an oversized one is; `contentOf`
    never returning bytes for a withheld path;
  - **comparisons (SR-6):** any two snapshots of one scope with different `configHash`es: "Different scan options."
    and nothing more specific; in particular a `leftOut` folder absent from one commit (no trace in that snapshot) and
    left-out files only outside a scoped scan, each after download and reload; `leftOut` and the size limits changed
    together; a web snapshot with `leftOut` against a command-line snapshot; equal hashes: no reason; the deliberate
    golden update touching only that sentence; the app's precise list shown only when both sides carry metadata.
- **Browser mode** (`test/github-source.test.ts`, with the fake clock): the pool keeps 8 in flight and never 9; the pace
  never passes 12 a second; the first failure stops the pool; a comparison fetches a shared blob once and checks the
  union against the allowance before any file; the new time limit; the estimate counts distinct blob ids (SR-13).
- **The endpoint** (`test/scan-endpoint.test.ts`, through the real middleware with the fake D1, a fake `waitUntil` that
  records its promises, and a fake scanner binding):
  - `SERVER_SCAN` (SR-14): `off`, missing and unknown values refuse a direct POST from the owner and from an approved
    person with 404, and the binding isn't called; `owner` lets the owner in and refuses others; `approved` lets both
    in; `/api/me`'s `serverScan` follows;
  - every row of the response matrix for `/api/scan`; another `Origin`, no `X-UnderGit-App`, another content type, a
    body over `MAX_SCAN_REQUEST`, unknown fields, a bad token pattern, a short commit id, 11 `leftOut` entries:
    refused before the binding is called;
  - **the body's length (SR-26)**, `readCapped`'s contract unchanged: a valid body **without** `Content-Length` is
    accepted and reaches admission; an oversized body without `Content-Length` is refused (413) as soon as the
    streamed bytes pass the cap, with the rest unread; a declared length that understates the real size is still cut
    off at the cap while reading; a declared length above the cap (or not a number) is refused before any byte is
    read. In every refusal the binding isn't called and nothing is admitted;
  - **the lock (SR-4):** a second scan refused (with the lock's end); released after a clean end, a successful one and
    a `failed` one alike; **kept** after a broken stream, a cancellation, a binding error and a middleware failure,
    until it expires; an old request finishing after its lock expired and a newer scan took it: the newer lock stays,
    and a third scan is refused; **the middleware sees a cancellation while the fake scanner deliberately carries on:**
    the lock is kept, a new request is refused until it expires, and the fake scanner's later requests stop at its
    lease;
  - **the lease (SR-4)**, in the scanner with a fake clock that advances independently of the work done: an analysis
    that ends after `notAfter` (the clock jumped while it ran, as a suspension would): its result is dropped, no line
    is written after `notAfter`, and the stream ends without `done`; meanwhile a replacement request takes the expired
    lock and completes; a slow reader: progress lines dropped, never awaited, the terminal line under the lease; **an
    awaited terminal write that crosses `notAfter`:** aborted by the lease timer, not completed afterwards; an
    in-flight GitHub request at `notAfter`: aborted;
  - **the request's size (SR-24):** bodies one byte under, exactly at and one byte over `MAX_SCAN_REQUEST`, built
    with ten nested `leftOut` folders of usable repository paths, multi-byte names and characters JSON escapes (a
    quote and a permitted control character, never a literal backslash, which `isRepoPath` refuses; SR-27), and the
    longest token: under and at pass the size check, over gets 413 before the binding is called; a literal backslash
    in a path is tested on its own, as a path the schema refuses;
  - **each field's limit (SR-24)**, with the whole request well under `MAX_SCAN_REQUEST` each time: a `leftOut` entry
    of 1,023, 1,024 and 1,025 UTF-8 bytes, once in ASCII (a nested path of ordinary folder names) and once with
    multi-byte names (a name of 3-byte characters landing exactly on each length, and a path that exceeds 1,024 UTF-8
    bytes while staying within 1,024 JavaScript string units: 1,021 ASCII bytes with separators plus one 4-byte
    character, 1,025 bytes and 1,023 string units, which must be refused (SR-27)); a `scope` of 1,023, 1,024 and 1,025 bytes on its own,
    with no `leftOut`: 1,023 and 1,024 pass, 1,025 gets 400 before the binding is called;
  - **the page's check (SR-24)**, in the app's tests, with the same bodies as the two bullets above: the page validates
    each against the shared schema and measures it; it sends those that pass and refuses to send the others, each with
    its own message of §24.8 (a left-out folder, the scope, the whole request); it never removes an exclusion or
    shortens a path; "Scan in my browser instead" starts a browser scan with exactly the same scope and `leftOut`,
    which runs (the browser has no such limit);
  - the caps: 10 a day each (a comparison counting 2) and 200 in all, including two requests at once for the last
    place;
  - **retention and the budget (SR-23)** (`test/retention.test.ts`: the fake D1, the real `retention()` and the real
    admission): a period more than two days old keeps its row through the clean-up; a fully reserved period stays
    full through repeated clean-ups (admission still refused after each); the next period's advance reservation
    survives; the daily caps' rows still expire as before; a period row is deleted only after its 75 days; an expired
    lock is deleted and a live one survives;
  - **admission all or nothing (SR-19):** for each refusal on its own (a live lock, the person's cap, the site's cap,
    the period's budget, the next period's budget near the boundary), all four resources (the lock row, both daily
    counters and the period's counter) read before and after: unchanged; repeated requests against a held lock using
    none of the site's count or the budget; simultaneous requests for the last place of each kind (one admitted, the
    others writing nothing); the fake D1 checked to keep a batch's other writes when one statement changes no rows, as
    D1 does, so the test can't pass by a rollback D1 wouldn't make;
  - **the period's budget (SR-1):** the reservation (`cpu_ms` + `MIDDLEWARE_CPU_MS`) taken for success, failure, a busy
    isolate and cancellation alike, never released; **an empty period** with a budget of 0, of one less than a
    reservation (both refused, nothing written), of exactly one reservation (admitted once, then refused) and of more;
    two admissions at once for the last room (one refused); the billing day's boundary (the last second of a period and
    the first of the next, with `BILLING_DAY` 1 and 17, across a month's end and a year's end) using the right row; a
    scan admitted in a period's last 10 minutes reserving in both, and refused if either is full; no analytics figure
    ever changing the counter;
  - a D1 error refusing;
  - **the stream and its usage row (SR-11):** a clean answer: one row, `mode = 'server'`, the right `side`, never the
    token or a name; a snapshot line of 30 MiB passed through without the middleware holding more than 1 KB of it; a
    successful `usage` line followed by a break inside the `done` line, by no terminal line, by a cancellation, and by
    an extra line after the terminal: each a `failed` / `server-unavailable` row, never a success; a `usage` line that
    disagrees with its terminal line; no `usage` line; a failed usage write leaving the answer intact; a Function
    ended before `waitUntil` ran (no row, and the caps and budget already taken); an answer from the binding that isn't
    NDJSON;
  - **the grammar and early failures (SR-20):** through the real scanner entry point, the middleware and the page's
    reader: a busy isolate, a refused token, a missing repository, a broken identity walk and a tree that fails its
    check, each as `usage` and `failed` with no `folders`, shown with its own kind and fallback, not
    `server-unavailable`; a failure after the tree with `folders`; a successful answer without `folders` rejected; a
    folder index at or past `count` rejected;
  - **the `done` line's limit (SR-21):** snapshots whose whole line is one byte under, exactly at and one byte over
    `MAX_DONE_LINE`, with a multi-byte repository name and the longest metadata: under and at are delivered as `done`;
    over gives `usage` and `failed` (`limit`, `snapshot-size`), never a successful `usage` line; the page and the middleware
    agreeing on all three;
  - **the portal's unit (SR-18):** a successful server comparison (two requests, two side rows, counted as two scan
    requests and two comparison sides, not as a comparison), a failed second side, and a pair cancelled midway; a
    browser comparison still one `compare` row;
  - **redirects (SR-8):** the fake binding answering `307` to `/api/usage` and to `https://api.github.com/`: the
    middleware refuses it, and no second request receives the body.
- **The stream's reader** (`test/scan-stream.test.ts`, the page's side, SR-11): lines split across chunks, inside a
  multi-byte character; a malformed line; an unknown kind; `kind` not first; an over-long progress line; two terminal
  lines; a line after the terminal; a stream truncated inside the snapshot; Stop mid-stream: each discards everything
  and shows `server-unavailable` (or `stopped`), and nothing is saved or shown.
- **Folder progress (SR-16)** (`test/folder-order.test.ts` and the app's tests): **through the real `readTree`** with
  the fake GitHub, not hand-made entries: `rootFolders` and the order for an ordinary tree, a root with no folders
  (empty order, the empty hash), a truncated recursive listing walked in parts (the same order), and names that need
  their UTF-8 bytes to sort; the serialisation's bytes fixed by a test vector; `folderOrder` the same from the
  scanner's verified tree and the page's listing; a comparison whose commits have different top-level folders (each
  side's indexes mapped to the right names in the union); folders in another order between the commits; a picker
  listing that was truncated to the top level (still matching); a page listing that differs from the verified tree
  (the hash differs: totals only, no folder marked); root files; a nested folder in `leftOut`; a top-level folder in
  `leftOut` (shown as left out, never indexed).
- **The scanner's source** has no `console.` and reaches only the two hosts (a file scan, like the core-boundary test).
- **The app** (Chromium, as today):
  - the folder list from the fake tree, counts and sizes, unticking, the warning for a migrations folder, the estimate;
  - the mode choice, shown only when `serverScan` is true, and its remembered default (server the first time);
  - a server scan's live feed from a mocked NDJSON answer, and its snapshot in the viewer after validation;
  - each fallback row of §24.8; Stop during a server scan;
  - **redirects (SR-8):** `/api/scan` answering `307` and `308` to another site address and to `api.github.com`: the
    page's fetch fails, and Playwright's routing records no second request carrying the body;
  - **the site unreachable after the page opened (SR-7):** with every site request failing, a server failure's
    fallback that needs a fresh worker, and a new report frame: the page says the site can't be reached, and shows no
    result;
  - the token sent to `/api/scan` only in server mode and to nothing else of the site in browser mode.
- **Privacy claims (SR-5)** (`test/site.test.ts` and `test/app.test.ts`): every built public page and the app's page,
  visible text **and** accessible names (`aria-label`, `alt`, `title`), checked against a list of claims that are no
  longer true without a mode ("does not pass through UnderGit's servers", "never sent to UnderGit", "never your code or
  token", "in your tab", "runs in this browser" and the rest): each may appear only inside a part marked for the
  browser mode. The two modes' statements must both be present on the privacy page, the landing page and at the token
  box.
- **Live checks** (in `test/live/`, never in `npm test`): S0's measurements and private-archive check, and S8's
  deployed checks.

### 24.11 Build order

Each step ends with `npm test` and `npm run typecheck` passing, and a commit. `SERVER_SCAN` stays `off` on the
deployed site until S5b's production measurements pass, and `approved` only after S8; the endpoint and the UI exist
before then, but the middleware refuses every direct request (SR-14, SR-17).

| Step | What | Done when |
|---|---|---|
| **S0. The rules, then feasibility** | D-25 recorded (done). `AGENTS.md` "Network" amended (done, 2026-12-17): the website's server may reach `api.github.com` and `codeload.github.com`, from the scanner Worker only, for `/api/scan` only. Then live checks on the owner's account (SR-17: platform facts and preliminary numbers only): a throwaway Worker bound to the Pages project (`cpu_ms` honoured through the binding; cold start with the parser; two requests at once; elapsed time against CPU time, with a slow reader; cancellation); **preliminary** memory and CPU of the parser and analysis on synthetic inputs (§24.4 "Measured twice"); **the private archive** with a disposable private repository and disposable token from the owner (§24.5); **what both layers record** (§24.5); **billing**: whether a spending limit exists, what it covers and what happens at it, the billing cycle's first day (`BILLING_DAY`), **which period an invocation running across the boundary is billed to** (SR-1; the two-period reservation in §24.4 holds whichever it is, and is dropped only if S0 shows it isn't needed), prices and limits on Cloudflare's pages | Each answer recorded in §24.2, §24.4, §24.5 and §24.9, with starting caps and `cpu_ms`; any that fails changes this design before S1. Logging and cancellation that can't be shown are recorded as open, and keep `SERVER_SCAN` off. **Status (2026-12-17): done in part** (§24.4.1, §24.2, §24.5, §24.9). Waiting on the owner's steps (§24.12) and on a decision about the memory finding (§24.4.1, `docs/DISCUSSION.md`) before S1 |
| **S1. Leaving out folders, in the core and the browser** | `leftOut`, `shownAs` and `withheld` in `gather.ts` and `analyse.ts` (every existence consumer audited, SR-15), `configHash`, `collectLimitations`; the page's tree read, the folder list, the estimate; `leftOut` kept beside saved scans and shown. Then, in a commit of its own, the comparison's reason "Different scan options." and the deliberate update of the goldens that hold the old sentence, nothing else (SR-6) | §24.10's core and app tests; every other golden unchanged |
| **S2. Browser mode** | The pool, the pacing, the new limits, blobs shared across a comparison, both trees first; `readTree`'s verified `rootFolders`, `folderOrder` and its hash's serialisation (SR-25: the one definition, which S4 reuses); the live feed | §24.10's browser-mode tests and the folder-order tests through the real `readTree`; the owner's repository scanned in the browser by the owner (untested here) |
| **S3. The tar reader** | `src/core/archive/tar.ts` and its tests | Every tar case of §24.10 |
| **S4. The archive transport and the scanner's entry point** | The redirect, the stream, the deadlines, the checks against the tree, the blob fallback, the server limits, as a second transport of the shared gatherer (no second copy of the plan); S2's `rootFolders` and `folderOrder`, reused; **the scanner's production entry point** (`scanner/index.ts`, `default.fetch`) with its whole wire contract: the request body as the middleware will build it, the lease and its timers, one scan per isolate, the NDJSON grammar, `MAX_DONE_LINE`, `SERVER_ERROR_KINDS`; the scanner bundle built by `npm run build` | Suite A on all 18 replays and the added cases; suite B on the built bundles (§24.10); the scanner-side grammar, lease and limit tests |
| **S5. The binding and `/api/scan`** | `scanner/wrangler.toml` (`cpu_ms`, `no_bundle`, no routes, logs off); the middleware route with `SERVER_SCAN`, `waitUntil` passed in, the binding call, the framing reader and held usage line, the lock's release rule; the shared request schema with its field limits and `MAX_SCAN_REQUEST`, read with `readCapped` unchanged (SR-24, SR-26); `0003_scan_mode.sql`; the all-or-nothing admission (lock, caps, period's budget); the hourly Worker's `retention()` (period rows out of the daily rule, their own rule, expired locks; SR-23); the server's usage rows with `side` | The endpoint's tests; the retention tests; the console and hosts scan |
| **S5b. Production acceptance (SR-17)** | The built scanner and the real middleware route deployed as a **controlled staging pair** on the owner's account: a staging scanner with no route, bound to a staging front Worker running the same middleware code, reachable only with a one-time secret header held by the live check, with a scratch D1 and none of production's secrets; every resource case of §24.4 "Measured twice" run against it, the middleware's own CPU included, with heavily fragmented answers and cancellations (SR-1); then torn down | Each case's peak memory, CPU-ms and wall time recorded in §24.4; the caps, `cpu_ms` and `MIDDLEWARE_CPU_MS` final, with a third of the memory free; the bundle's SHA-256 recorded. Until this passes, `SERVER_SCAN` is never above `off` |
| **S6. The app and the words** | The token box's two-mode text, the mode choice, the live feed, the request's check before sending (SR-24), the stream's validation, the fallbacks, Stop; every privacy statement of §24.13 in the app, the landing page and the privacy page; `design-system/README.md` for the new parts | The app's tests, the privacy-claims test, light, dark and a phone width |
| **S7. The portal** | Usage by mode, server scan requests and comparison sides apart from completed comparisons (SR-18), the budget, the scanner's Cloudflare numbers for information, the cost estimate | The portal's tests; each number shown or marked unavailable |
| **S8. Deploy, check, then turn on** | In order. **While `off`:** the owner creates the binding and deploys the scanner (or gives the session the permission to); the deployed script's SHA-256 equal to S5b's, and the settings the measured ones; the hourly Worker redeployed from S5 or later and its deployed script's SHA-256 equal to that build's (SR-23); every setting of §24.5 read back on both layers; the `workers.dev` address answers nothing; a direct POST refused. **Then `owner`:** a live server scan of UnderGit's own repository equal to the browser's, and the owner's own scans of their repositories. **Then `approved`** (D-25). Any failed check at any point sets `SERVER_SCAN` back to `off` until it is fixed and the checks from that point are run again | The deployed checks pass and every condition of §24.5 is met; then the phase's independent audit (D-6) |

### 24.12 The owner's answers (D-25, 2026-12-17)

Round 1's three questions are answered. Waiting on the owner: S0's steps below, and S8's deployment (§14).

1. **Which mode is preselected:** "Server first (Recommended)". The server the first time, then each person's last
   choice remembered on their device (§24.8).
2. **Who may use the server mode:** "Everyone approved (Recommended)". `SERVER_SCAN` = `approved` once S8 is done
   (§24.11); until then `off`, then `owner` for the owner's own checks.
3. **The caps:** "10/ person 200/site". 10 server scans a day per person (a comparison counting 2), 200 a day for the
   site, one at a time per person (§24.4). The billing period's CPU budget (§24.4, SR-1) is added on top as the cost
   bound; it is a setting the owner can raise or lower.

**Confirmed by the owner (SR-4, D-27, 2026-12-17).** What "one server scan at a time per person"
can actually guarantee (§24.2):

- **Guaranteed:** each person has at most one server scan admitted at a time.
- **The cost of that:** after Stop or a broken connection, the server can't confirm the old scan has stopped, so the
  person waits until its lock runs out, up to about 6 minutes, before starting another server scan. The browser mode
  is available meanwhile.
- **Not guaranteed:** that an old scan's leftover work never overlaps a newer one. In rare cases (the platform
  pausing a scan past its time, or Stop not reaching the scanner) the old one can finish a GitHub request already in
  progress, or its analysis, while a newer scan runs. It then sends nothing more. Both were paid for in the budget
  when they started, and they share nothing.
- **Recommended:** accept this. A strict guarantee would need the scan run where it can be stopped from outside (a
  Durable Object or a container), which is more machinery and cost for a rare case with no effect on results or
  privacy. Codex review 5, round 3 also recommends accepting it, described this way.

**S0: still to do with the owner (2026-12-17).** Each is a click or a form, never a command line, and no secret ever
goes in the chat.

1. **Billing (gives `BILLING_DAY` and the spending limit).** In the Cloudflare dashboard: **Manage Account → Billing →
   Subscriptions**, note the day of the month the Workers Paid subscription renews. Then **Billing → Spend
   Management**: note whether the **Workers** row has a limit, its amount, and whether it is **On**. Say the day and
   the three facts in the chat (none of them is a secret).
2. **The private archive (§24.5).** In GitHub: **New repository**, private, any name (for example `s0-private-check`),
   tick **Add a README file**, **Create repository**. Then **Settings → Developer settings → Fine-grained tokens →
   Generate new token**: expiry 7 days, **Only select repositories** → that repository, **Contents: Read-only**,
   **Generate**. Don't copy it into the chat: Claude asks for it through the session's secure credential form, and you
   paste it there. When Claude says so, **Delete** the token on the same page (the check needs one request after it is
   revoked), then delete the repository (**Settings → Delete this repository**) and remove the saved credential from the
   environment's settings.
3. **Logging (§24.5).** In the Cloudflare dashboard: **Analytics & Logs → Logpush**: say whether any job is listed and,
   if so, its dataset. The session's token can't read it.
4. **The measurements that need a caller (§24.4.1: `cpu_ms` through a binding, two scans at once, a slow reader,
   cancellation).** This session's permission checks refused to deploy a publicly reachable Worker. Two ways, for the
   owner to choose:
   - (a) **Recommended:** say "approve the S0 front Worker" in the chat. Claude then deploys, for one session, a
     throwaway caller with a `workers.dev` address that answers only requests carrying a random one-time header, bound
     to the probe (no route on the site, no secrets of the site, nothing else reachable), runs the checks and deletes
     both. The live site is untouched; S5b's staging pair has the same shape.
   - (b) Bind a throwaway Worker to the Pages project (**Workers & Pages → undergit → Settings → Bindings → Add →
     Service binding**). This changes the live site and needs a site deployment with code that calls it, so it is
     not recommended before S5.

### 24.13 What changes elsewhere once it is built

Each in the commit of the step that makes it true (CLAUDE.md: keep the documents true). **Every** statement below is
changed in S6, before `SERVER_SCAN` leaves `off`, and the privacy-claims test (§24.10) keeps them true (SR-5).

**The app** (`src/web/app/index.html`; named by their text, since the app's page is being restyled):

- The connect screen's lead, "The scan runs in this browser: the files come straight from GitHub and are
  analysed here.", becomes: "Paste a repository's link. You choose next whether it is scanned in your browser or on
  UnderGit's server."
- The token note, "… It is sent only to GitHub (api.github.com), never to UnderGit.", becomes: "Unless you
  tick "Remember on this device", the token is kept only in this tab's memory and is gone when you close it. **In your
  browser**, it is sent only to GitHub (api.github.com). **On UnderGit's server**, it goes with that one scan to
  UnderGit's server, which uses it only to read the repository from GitHub and doesn't store it."
- The saved scans' lead, "Kept in this browser only": unchanged and still true in both modes (the server keeps nothing).

**The privacy page** (`site/pages/privacy.html`), "Your code" becomes:

- "You choose, before each scan, where your code is analysed."
- "**In your browser:** your code comes straight from GitHub (api.github.com) to your browser and is analysed there. It
  does not pass through UnderGit's servers."
- "**On UnderGit's server:** the whole commit comes from GitHub to UnderGit's server on Cloudflare as one archive,
  including folders you chose to leave out of the report. It is analysed in memory during that request, and the report
  is sent back to your browser. UnderGit doesn't write it to storage or to its logs. It passes through Cloudflare's
  network, and Cloudflare keeps its usual records of the request (its address and status, not its contents) under its
  own privacy policy." (The last sentence is confirmed or corrected by S0's logging check, §24.5.)
- "Nothing from your repository is ever run: UnderGit only reads files." (unchanged)
- "Your reports and saved scans stay in your browser, in both modes…" (otherwise unchanged)

"Your GitHub token" becomes:

- "**In your browser:** the token stays in your browser and is sent only to GitHub. It is never sent to UnderGit."
- "**On UnderGit's server:** the token is sent to UnderGit's server with that one scan, used only for that scan's
  requests to GitHub, and not stored or written to UnderGit's logs."
- the two existing bullets on remembering it and on scripts, unchanged.

"What UnderGit keeps" (server storage, as distinct from the browser's):

- the usage log's bullet gains "and whether it ran in your browser or on the server";
- "Daily counters" gains "and a running total of the computing time reserved for server scans in each billing period
  (a number, nothing about you or your code), kept for 75 days from the period's start, so at least 40 days after it
  ends";
- a new bullet: "**While a server scan runs,** a note that you have one running: your email, a random id and an end
  time, a few minutes ahead. It is deleted when the scan ends normally. After Stop or a broken connection it is kept
  until that end time, so you can't start another server scan before then. Notes past their end time are deleted at
  the next daily clean-up."

**The landing page** (`site/pages/landing.html`):

- Line 13, the headline number "0 lines of your code through UnderGit's servers", becomes **"0 lines of your code
  kept by UnderGit"**, true in both modes (nothing is stored in either).
- Line 150, "From a link to a report, in your browser.", becomes "From a link to a report, in minutes."
- Line 155, step 3 "It reads, in your tab: The files come straight from GitHub to your browser and are analysed
  there.", becomes "**It reads, where you choose:** in your browser, straight from GitHub; or on UnderGit's server,
  faster. Nothing from the repository runs."
- Lines 246 and 247, the privacy section's bullets, and its title "Between your browser and GitHub.", become the title
  "Two ways to scan. Nothing kept." and: "**You choose where it runs.** In your browser, your code comes straight from
  GitHub and never passes through UnderGit's servers. On UnderGit's server, it is faster: the commit is analysed in
  memory for that one scan and not stored." and "**Your GitHub token is never stored by UnderGit.** In browser mode it
  is sent only to GitHub. In server mode it goes with that one scan to UnderGit's server, which uses it only to read
  your repository from GitHub."
- Lines 253 to 259, the flow figure: its `aria-label` "Your code and token go only between your browser and GitHub;
  UnderGit's server sees who signed in and usage counts" and the server node's "never your code or token" become two
  flows, one per mode, each with its own accessible label: "In your browser: code and token go only between your
  browser and GitHub" and "On UnderGit's server: the code and token pass through UnderGit's server for one scan, in
  memory, and are not stored". The motion and design stay as D-23 set them.
- The coverage section and `test/site.test.ts` follow.

**This document:** §1 (the goals), §3 (the diagram, and "The code and the token travel only between the visitor's
browser and GitHub"), §5 (the archive: built on the server), §6 (the folder screen, the choice), §8 (the threats of
§24.5), §9 (the route, the binding, `SERVER_SCAN`, the tables, "may reach only the Cloudflare services"), §10, §14;
also `docs/06-public-site-plan.md` (its lines 11, 58 and 82 to 84 state the browser-only promises),
`design-system/README.md` and `AGENTS.md` (S0).
