# UnderGit architecture: the command line and the website (phase 6)

Status: draft for Codex's approval (D-18), revised after round 1 of review 3 (§15). Once approved, phase 6 is built as written here. A change of direction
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
 │     UnderGit's analysis, TypeScript parser   │ counts  │ D1 database: requests, usage         │
 │   IndexedDB: saved scans (per member)        │         └───────────────┬──────────────────────┘
 └───────────┬──────────────────────────────────┘                         │ owner portal only
             │ code + token, straight (CORS)                              ▼
             ▼                                              Cloudflare API: Access policy,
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
src/web/app/    the app page, the scan worker, storage, GitHub source
src/web/viewer/ the interactive report and compare views (runs sandboxed, §7)
src/web/admin/  the owner portal page
site/           landing, privacy, terms (static HTML + the design-system CSS)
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

**Two baselines, so a shared mistake can't hide (AR-3).**

1. **Before any refactoring,** the current command line records golden outputs:
   - the snapshots, the offline reports and the comparisons;
   - with a fixed scan time and controlled repository identities;
   - for the 8 fixtures and the audit cases, in commit, working-tree, scoped, sparse, filtered, binary, invalid UTF-8,
     BOM, size-limit and skipped-file variants.
   
   They are committed in `test/golden/`.
2. **The refactored command line** must reproduce them byte for byte.
3. **The browser** must then reproduce the command line's commit snapshots byte for byte, through a fake GitHub that
   serves the fixture's git objects. The only fields allowed to differ are `source.repoName` (the command line uses
   the folder name, the website the repository name) and `source.scannedAt`. `repoId`, `commitSha`, `mode`, `scope`,
   `configHash` and all the rest must match.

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
- **The files:** two transports. Either way, each file is checked against the tree.
  - **(a) per file**, the default: `GET /repos/{o}/{r}/git/blobs/{sha}` (base64), 6 at a time. These are git's own
    bytes.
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

- The worker follows first parents through `GET /repos/{o}/{r}/commits?sha=…&per_page=100`. A parent map is built from
  each page until a commit with no parents is reached.
- The budget is 20 pages, so about 2,000 commits.
- Past the budget, `repoId` is `null`, with a limitation saying the history was too long to check. Comparison then
  treats the pair as uncertain (amber), as it already does for a shallow clone (`compare.ts`).
- A root found once is kept in IndexedDB under GitHub's numeric repository id. A later scan whose first-parent walk
  reaches a commit already known reuses it.
- GitHub's numeric repository id is kept separately, as browser-side metadata for grouping saved scans. It never
  replaces `repoId`. Neither does the repository's name or the chosen commit.
- Browser-to-browser and browser-to-command-line comparisons are tested: the same repository, a fork, an unrelated
  repository and an unknown root.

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
| Requests per scan | 3,000 |
| Analysis time | 3 minutes, with Stop |

- Over a limit, the scan stops with a message saying which limit it hit.
- The worker hands the page only the snapshot, never the file contents. Large data moves between the worker and the
  page as transferable buffers, not copies.

**Fetching and its failures (AR-8).**

- All requests go to `https://api.github.com` with `Authorization` (GitHub allows this cross-origin).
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
- Failures are reported as distinct outcomes:
  - primary rate limit used up (with its reset time);
  - secondary throttling (`403`/`429` with `Retry-After`), retried with bounded back-off while time remains;
  - "this token can't read this repository" (`401`, `403` without rate headers);
  - not found (`404`);
  - a network failure, retried twice, then stopped.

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

## 7. The report: the viewer (`/viewer/`)

**Isolation, and what it does and doesn't do (AR-1).**

- **The response itself is sandboxed.** The viewer's HTML is served with the header
  `Content-Security-Policy: sandbox allow-scripts`, so it runs in an opaque origin even when opened directly, not only
  inside the app's `<iframe sandbox="allow-scripts">`. Either way it can't read the app's storage, cookies or token.
- **Its CSP:**
  - `default-src 'none'`;
  - `script-src` and `style-src` allow only the viewer's own files, named by hash;
  - `img-src data:`, `font-src` only its own font files, `connect-src 'none'`;
  - `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`;
  - `frame-ancestors` limited to the site's own origins.
  
  The viewer's script and styles are one self-contained file each: no imports at run time.
- **The messaging channel:**
  1. The app creates a `MessageChannel` and sends one of its ends to the frame, once, after the frame's first `load`.
     That is the only message sent to `*` (an opaque origin can't be named), and it carries no repository data.
  2. Snapshots and settings then travel only over that channel.
  3. If the frame loads again (navigated or reloaded), the app closes the channel, rebuilds the frame and sends
     nothing more to the old one.
  4. The viewer accepts the port only from `window.parent`, and only once.
  5. The app accepts messages only on its port, and only the shapes it knows (zod in the core).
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
  with no new scan. In a comparison, both sides use the same value.
- **The map:** the core's layout, plus click to open a box, pan and zoom, and hover to light up its lines. Dragging
  comes later, with "tidy up".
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

## 8. Security

| Threat | Defence |
|---|---|
| A repository's text runs as script | Everything escaped by construction (today's `html` builder). The viewer runs in an opaque origin by its own response header (§7), with a hash-only CSP and no network. Its limits are stated: it can still navigate itself, so no repository text ever becomes a link or address. Tested with the hostile fixture and hostile imported snapshots |
| Repository text in the app page | Set only as text, never as HTML. Never in addresses or logs (§6) |
| A script on the app page steals the token | No third-party scripts. CSP `script-src 'self'`, no inline script, `object-src 'none'`, `base-uri 'none'`. Token in memory by default. The viewer can't reach it (§7) |
| Someone not approved reaches `/app`, `/admin`, `/api` | Cloudflare Access, plus the middleware's own checks (§9): known hosts only, the Access JWT verified in full, a deny list in D1. Fails closed |
| A preview or another deployment gets production powers | No preview deployments; unknown hosts refused (§9, deployment matrix) |
| A removed person keeps an old session | The D1 deny list takes effect on their next request to this app, before Access forgets them (§9) |
| Another site makes the owner's browser call owner APIs | Owner APIs answer 404 to everyone but `OWNER_EMAIL`. Writes need the same `Origin`, JSON and `X-Owner-Panel: 1` |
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
| Preview branches | none: no Git integration; deployment is a direct upload of the reviewed branch to production only | — | — | — |

- The middleware keeps a list of allowed hosts (`ALLOWED_HOSTS`) and answers 404 to any other, before anything else.
- **Step E is accepted only on the deployed site,** with these checks run against each hostname:
  - no assertion;
  - an assertion from another application, or with the wrong issuer;
  - no email, an expired token, an unknown key.

**`_middleware.ts`:**

- The host check, then the path check (`%`, `;`, `\`, `//` refused).
- On `/app`, `/admin` and `/api`, including the app's own scripts and assets under `/app/`, it checks the Access JWT
  in full:
  - taken from the `Cf-Access-Jwt-Assertion` header;
  - signed by a key from the team's published JWKS, refreshed once on an unknown key;
  - RS256 only;
  - the issuer is exactly `https://<team>.cloudflareaccess.com`;
  - the audience includes `ACCESS_AUD`;
  - it hasn't expired, and `nbf` / `iat` are checked when present;
  - it has an `email` claim. Service tokens and other identities without an email are refused.
- Then the D1 deny list.
- Then the headers of §8. CSP per area:
  - **the app:** `default-src 'self'; connect-src 'self' https://api.github.com`, plus the archive host only if step B
    adopts it; `frame-src 'self'; img-src 'self' data:`;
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

**Who can log in, and removing someone (AR-7):**

- **Emails only, no whole domains.** The portal refuses domain entries, so no one can still be let in by a domain rule
  after their email is removed.
- **Removing someone** happens in this order. Each step's result is shown, and a failed step can be retried:
  1. Their email goes into D1's deny list. From their next request on, the middleware refuses them in this app.
  2. Their email comes off the Access policy, so they can't sign in again.
- **No account-wide revocation.** Cloudflare's "revoke user" ends their sessions in every Access application on the
  account, including the owner's other apps, so it is not used. The deny list does the job for UnderGit alone.
- **Approving someone:** off the deny list, then onto the policy.
- The portal says plainly what removal can't do: delete scans already saved in that person's browser, or stop a scan
  already running there.

**`/api/admin/*`** (owner only):

- `requests`: list, approve, decline;
- `people`: list, add, remove;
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
| `denied` | email, since | until approved again |

**Retention:** a small scheduled Worker (`worker/`), bound to the same D1, runs daily and deletes expired rows. It
runs whether or not anyone uses the site.

**Secrets:**

- `CF_API_TOKEN`, with only: Access apps and policies edit, Access audit logs read, Account analytics read. Each
  permission is checked against the owner's account in step F before anything relies on it.
- `OWNER_EMAIL`, `ACCESS_TEAM`, `ACCESS_AUD`, `ALLOWED_HOSTS`;
- `IP_SALT`.

None are in the repository.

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
  - recorded responses: a truncated tree, a truncated subtree, 401, 403 (a permission failure versus a rate limit),
    429 with `Retry-After`, 404;
  - a refused redirect;
  - oversized declarations;
  - each limit of §5, including Stop during download, during unpacking and during analysis.
- **Functions:** each handler called in Node with a `Request` and a fake `env` (D1 in memory, Access and Cloudflare
  APIs mocked):
  - the JWT checks: a wrong audience, a wrong issuer, no email, an expiry, an unknown key, a key rotation, a bad
    signature, `alg` other than RS256;
  - unknown hosts;
  - the deny list;
  - owner-only answering 404 to everyone else, and the write checks;
  - request-access limits under concurrent submissions;
  - usage: malicious values in otherwise valid fields, a body with no `Content-Length`;
  - removal: a failure after the deny-list step, then a retry;
  - retention clean-up.
- **Browser (Playwright, Chromium):** the built site, with Access faked by a test signing key and GitHub served from
  fixtures.
  - The flow: connect, scan, report, slider, map clicks, compare, saved scans (including the 50-scan question),
    download and load.
  - The viewer:
    - opened directly (still sandboxed);
    - navigated or replaced (the old channel gets nothing more);
    - forged "ready" and "copy" messages;
    - trying to read the parent's storage.
  - The hostile fixture and hostile imported snapshots: no script runs, no request leaves.
  - "Forget token" across two tabs; the token gone after closing the tab when unticked.
  - Light, dark and a phone width.
- **On the deployed site (step E):** the matrix checks of §9 against each hostname.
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
| **A0. A fetch check** | In real Chromium: a public repository through the blob API, from a page with the planned CSP; whether the archive redirect is usable | The blob route works; the archive's status is noted |
| **A. Golden baseline, then the core split** | Record §4's goldens first. Then `src/core`, `src/node`, the decoder, hash and path helpers, the parser module, compatibility exports, the no-`node:*` test | The goldens and the 274 tests pass unchanged; the core runs a fixture in a Chromium worker |
| **B. GitHub source** | §5 in full, measured on the owner's real public and private repositories with a token (the owner is asked for one only here) | Parity on all fixtures and archive cases; the measured answer recorded in §5 |
| **C. The viewer** | §7, built under its real sandbox header, CSP and asset paths from the start | Playwright: the report and compare of every fixture; the isolation tests of §10 |
| **D. The app** | §6 | Playwright: the full flow against the fake GitHub |
| **E. The site and server** | Landing, privacy, terms, sample; middleware, `/api/me`, `/api/usage`, `/request-access`; D1; the retention Worker; deploy to `undergit.pages.dev` behind Access, the owner the only person allowed; `AGENTS.md` amended: the command line stays fully offline, and the website's network use is limited to what §5 and §9 list | §9's deployed matrix checks pass; a real scan on the deployed site |
| **F. The owner portal** | §9's admin APIs and `/admin/`; the Cloudflare permissions and datasets checked first | Approve and remove (with a failed step retried); usage shown; Cloudflare numbers shown or marked unavailable |
| **G. Audit, licence, open** | The phase 6 audit and fixes; `LICENSE` (AGPL-3.0) and the notices; README; `undergit.dev` connected once bought | Audit fixed; then the owner invites the first people |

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
- Buying `undergit.dev` (D-17).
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
