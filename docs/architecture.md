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
  - **primary rate limit used up:** `x-ratelimit-remaining` is `0`; the reset time is shown;
  - **secondary throttling:** `403` or `429` whose message says so, or that carries `Retry-After`. It waits for
    `Retry-After` when present, otherwise at least one minute (GitHub's documented minimum). It retries at most
    twice, and only if the time budget and Stop allow;
  - **permission or authentication:** `401`, or a `403` / `404` whose message says the token lacks access, even when
    rate headers show allowance left;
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
  the first failure stops the rest. **The pace** (`client.ts`): at most 12 requests start in any one second
  (`LIMITS.perSecond`, 80% of GitHub's secondary limit of 900 a minute), every request counted, metadata included. A
  wait for the pace that won't fit before the time limit is the `time` limit failure.
- **Requests:** 4,500 a scan with a token (was 3,000); 40 without one, unchanged. `ensureAllowance(needed, later)`
  checks, before the history walk, before the files and before each file, that the scan's cap and GitHub's lowest
  remaining count cover what is needed now and what is kept in hand for later.
- **A comparison** (`scanGitHubJob`): opens every commit first (the repository, the commit, the first history page,
  the tree, the read plan), then fetches each in turn with one blob store for the job, so a file the second commit
  shares with the first (the same blob id) is fetched once. Before the first file, GitHub's remaining count must cover
  each commit's own files (with 2% and 2 for retries); otherwise it stops with "…doesn't cover the N this comparison
  needs for both commits. Leave out some folders…". Each commit's files to analyse are at most 64 MiB, so the job's
  union is at most 128 MiB, a shared file kept once.
- **The time limit:** 10 minutes unless the visitor chooses 5, 20 or 30 (`TIME_CHOICES_MS`; any other value in the
  start message becomes 10). Each commit of a comparison has its own: the request layer's clock is paused while the
  other commit is fetched.
- **Progress and the feed:** progress for the files carries the bytes done and planned and how many files are shared
  with the first commit; a file event (`fetching`, `done`, `skipped`) names a file or a left-out folder (§6).
- **Tests:** `test/gather-left-out.test.ts` (the rule; left-out folders dropped and counted, `configHash`; no outside
  fetch; the refusals; SR-2's three migration cases; SR-15's existence cases; the comparison reasons below);
  `test/github-source.test.ts` (8 in flight and never 9; at most 12 starts in any second; the first failure stops the
  pool; a comparison reads both trees before any file, fetches a shared file once, is refused on the union, uses the
  same `leftOut` on both sides with a folder only one side has, and gives each side its own time limit);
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
  `fonts/`) and adds the app's rules to `dist/_headers`.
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
  for a comparison, the union of both plans, labelled "about": files and size, requests (the files with 2% and 2 for
  retries, plus 3 a commit), time at 12 a second, and whether it fits what GitHub said is left this hour (with the
  reset time when it doesn't). Without a token, a plan over the 40 anonymous requests says to add a token or untick
  more. None when the listing was cut short.
- **The time limit:** a select with 5, 10, 20 and 30 minutes, 10 unless changed, kept in the page only. The job's own
  limit is each commit's limit plus two minutes (`jobTimeMs` in `scan-protocol.ts`). A scan that runs out of time says
  how long it had and suggests a longer limit or unticking folders (`messages.ts`).
- **The live feed** (`feed.ts`, drawn by `ui/feed.ts`, in Scanning): the phase ("Commit 2 of 2. Fetching files"), the
  files done of the total with the size and how many are shared with the first commit, the time against the limit, and
  the last 50 files, each marked fetching, done or skipped. It is drawn at most once every 250 ms however fast the
  worker reports. **File paths now go from the worker to the page** (the `file` message); they are the visitor's own
  repository's names and are set only as text (`el`, `textContent`), never as markup, like every other repository text
  (AR-11). They aren't stored, logged or reported.
- **Saved scans** keep the `leftOut` list next to each GitHub scan (`null` for a loaded file). A report says "Folders
  left out: …", from that list, else from the snapshot's `excluded` examples that end in `/`.
- **The comparison's reason** for a different `configHash` (`src/core/compare/compare.ts`): "Different scan options
  (folders left out, size limits or untracked files)." when either side's `excluded` limitation names a left-out
  folder; otherwise "Different scan options." (Codex SR-6). The goldens changed only in that sentence. The exact lists
  ("Left out: before X; after Y.") are shown only when the app has both, from its saved scans.
- **Tests:** `test/folder-picker.test.ts` (the folder list, union and cut listing; `leftOutOf` and the limit of 10;
  the warnings; the estimate's distinct blobs, union, budgets, allowance and token; the page's tree read in one
  request, two when cut; the feed's 50 lines, its pace and its lines; `jobTimeMs`; the time-limit message);
  `test/app-folders.test.ts` in Chromium (the folders listed with one tree request; the estimate following the boxes;
  the warning; the token note; the time-limit choices; a ticked folder's box beside its own name; the feed while files
  are held, a hostile file name shown as text and never as an element; at most 50 lines; the left-out folder absent
  from the inventory and named in the snapshot's `excluded` limitation). The app's other browser tests start their
  scans from this screen.
- **Untested here:** real GitHub's pacing and secondary limits at 12 a second, the time estimates on a real
  connection, a real truncated tree for the folder screen, and browsers other than Chromium.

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
  unfolded tiers, isolated boxes; platform-free), `map-draw.ts` (the map's tools, its boxes' buttons, the glide),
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
    zoom; outside full screen the plain wheel scrolls the page, since an opened map can be taller than the window;
    "Fit" (and 0) shows the whole map.
  - **Search on the Map tab** shows the file, table or edge function on the map (its tier unfolded, its folder
    opened, isolation cleared) and marks it; on any other tab it opens the thing's page as before.
  - The state of the map (open boxes, unfolded tiers, isolation) is kept while the slider redraws the report, and
    starts afresh for each snapshot shown. The command line's `report.html` is unchanged (the goldens).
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
  example scan (an illustrative, made-up repository, labelled as such), counts up the headline numbers and reveals
  parts as they scroll into view. It fetches nothing, sets only fixed text (never HTML), and with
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

**As built in step F (2026-12-17), where it differs from the above or adds to it. Code only: nothing was deployed or
written to Cloudflare in step F; deployment waits on the owner.**

- **Where it is.** `src/server/admin.ts` (the `/api/admin/*` routes, the write checks), `src/server/membership.ts` (the
  membership formula, approve, remove, the sign-in list rewrite, the portal's view of people), `src/server/cloudflare.ts`
  (every Cloudflare call, each answer checked for shape), the membership statements in `src/server/store.ts`; the page
  in `src/web/admin/` (`index.html`, `main.ts`, `admin.css`), built by `src/web/build/admin.ts` into `dist/admin/` the
  way the app is (one script, one stylesheet: the three layers, `report.css`, the app's `app.css` and `admin.css`; the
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

