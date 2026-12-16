# UnderGit architecture: the command line and the website (phase 6)

Status: draft for Codex's approval (D-18). Once approved, phase 6 is built as written here. A change of direction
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
src/core/      platform-free analysis, compare and report rendering (no node:*, no DOM)
src/node/      the command line: git, file system, writing reports (today's cli.ts, git.ts, io.ts, open.ts)
src/web/app/   the app page, the scan worker, storage, GitHub source
src/web/viewer/ the interactive report and compare views (runs in the sandboxed frame)
src/web/admin/ the owner portal page
site/          landing, privacy, terms (static HTML + the design-system CSS)
functions/     Cloudflare Pages Functions (TypeScript)
```

Rules:

- **`src/core` imports nothing from `node:*` and touches no DOM.** A test fails the build if it does (a file scan of
  imports, like the token test).
- **The core's file input is an in-memory list.** Paths, blob ids and bytes as `Uint8Array`, not `Buffer`.
  Gathering is platform code: the command line gathers from git and the file system, the website from GitHub. The
  analysis after gathering is one synchronous function in the core, the same on both.
- **Hashing:** `node:crypto` is replaced in the core by a small SHA-1 / SHA-256 in TypeScript. It is tested against
  `node:crypto` on random inputs.
- **Paths:** `node:path` (posix) is replaced by small path helpers in the core.
- **Node's built-in module names** (`node:module`'s `builtinModules`) become a fixed list.
- **The TypeScript parser** (`ts.createSourceFile` only) is reached through one module, `src/core/ts.ts`. The command
  line takes it from ts-morph's bundled TypeScript, as today. The browser bundle maps it to the same file. Step A
  checks that this file loads in a worker. If it doesn't, the `typescript` package is pinned at the same version
  instead.
- **Working-tree scans stay command-line only.** They need `git check-attr`, the index and untracked files. The
  website scans commits only, so it needs no `.gitattributes` handling.

**Parity, the main test of the split.** For each of the 8 fixtures, and the extra cases from the audits, a commit scan
gathered through the website's GitHub source (fed by a fake GitHub that serves the fixture's git objects) must give
the same `snapshot.json` as the command line, byte for byte. The one exception is the `source` block, which names
where the scan came from. All 274 existing tests must pass unchanged.

**Build:** Vite (pinned, per D-4) builds `src/web/*` and `site/` into `dist/`. The command line still runs from
source with Node's type stripping. Functions are TypeScript and are bundled by Wrangler.

## 5. Getting a repository from GitHub (the browser)

A `GitHubSource` in `src/web/app/github.ts` provides:

- `repo`: the default branch, whether it's private, its size;
- `branches`;
- `commits(ref, page)`;
- `tree(commit)`;
- `blobs(items)`.

All calls go to `api.github.com`, which allows cross-origin requests with an `Authorization` header (GitHub's CORS
documentation).

- **Tree:** `GET /repos/{o}/{r}/git/trees/{commit}?recursive=1`. If GitHub marks it `truncated`, the tree is walked
  one folder at a time, with the same budget.
- **Files:** two ways. Step B measures both on public and private repositories and records which is used:
  - **(a) the archive:** `GET /repos/{o}/{r}/tarball/{commit}` (one request), unpacked in the worker with the
    browser's `DecompressionStream` and a small tar reader in the core. Usable only if the redirect target answers
    cross-origin requests;
  - **(b) per file:** `GET /repos/{o}/{r}/git/blobs/{sha}` (base64), 6 at a time. Only the files inside today's read
    budget are fetched (`files.ts`: rank, then path, then the size and count caps), so a large repository costs a
    bounded number of requests.
- **Blob ids come from GitHub's tree.** They are git's own ids, so snapshots stay comparable with the command line's.
- **Rate limits:** with a token, 5,000 requests an hour. Without one, 60, which is enough for the tree and the
  archive, but not for (b). Without a token, if (a) doesn't work, the page asks for a token even for a public
  repository. The page shows the remaining limit (`x-ratelimit-remaining`) and stops cleanly at zero.
- **Limits per scan:** at most 5,000 files in the tree and 50 MB downloaded, to start with. Over that, the scan stops
  with a message rather than running the browser out of memory.
- **Errors:**
  - 401 / 404 on a private repository means "this token can't read this repository";
  - 403 with a rate-limit header means "rate limit reached, resets at …";
  - network failures retry twice, then stop.

## 6. The app (`/app/`)

- **Plain TypeScript, no UI framework,** like the report today. Styles come only from `design-system/`.
- **Screens:**
  - Connect: the link, and the token box with "Remember on this device", off by default;
  - Pick: a branch or a commit, with a list of recent commits;
  - Scanning: progress, with a Stop button;
  - Report;
  - Compare: pick a second commit, or a saved scan;
  - Saved scans: a list, download, load a `snapshot.json`, delete.
- **The scan runs in a Web Worker.** The page stays responsive, and the TypeScript parser loads only when a scan
  starts. The worker gets the token in its start message and keeps it in memory only.
- **The token:**
  - unticked: a variable in the page and the worker, gone when the tab closes;
  - ticked: `localStorage`, under the signed-in email;
  - **Forget token** removes it everywhere.
  
  The email key only keeps apart people who share a browser. It is not a security boundary. Protection against
  scripts comes from §8.
- **Saved scans:** IndexedDB, one database per signed-in email, at most 50 scans. They hold:
  - the snapshot;
  - the repository's full name;
  - the commit and the date.
  
  Repository names are kept here, in the visitor's browser, and nowhere else. The page warns that clearing the
  browser's data deletes them and offers a download.
- **Usage:** after each scan or compare, the app sends `/api/usage` a few numbers:
  - what happened (`scan`, `compare`, `failed` with an error kind);
  - the file count, bytes and duration.
  
  Nothing that names the repository is sent. These counts come from the browser, so they can be faked: they are for
  the owner's picture of use, never for billing or limits.

## 7. The report: the viewer (`/viewer/`)

- **A separate page, loaded in `<iframe sandbox="allow-scripts">` without `allow-same-origin`.** It runs in an opaque
  origin, so it can't read the app's storage, cookies or token, even if a repository's text got past the escaping.
- **It is served with a CSP that allows no network** (`connect-src 'none'`, images only `data:`). The sandbox allows
  no navigation, pop-ups or forms. So it can't send anything anywhere either.
- `/viewer/` is public: it is only code, the same for everyone, and it holds no data. Being outside Access also
  avoids the sign-in cookie, which an opaque-origin frame would not send.
- **The app talks to it only by `postMessage`:**
  - in: `{ kind: "report", snapshot, settings }` or `{ kind: "compare", a, b, settings }`;
  - out: `{ kind: "copy", text }`, which the app writes to the clipboard;
  - `{ kind: "ready" }`.
  
  Each side checks the other's window object and the message's shape (zod in the core).
- **The landing page's sample** is the same viewer, fed a snapshot of a small public example repository made at build
  time by the command line.
- **What it shows:** what the plan's interface section lists.
  - Tabs: Overview, Map, Supabase, Code, Files. Each tab has its own address (`#map` and so on).
  - Collapsible sections with counts; long tables start closed.
  - The large-file slider recomputes `LARGE-FILE` from the snapshot's line counts with the core's own rule function,
    with no new scan. In a comparison, both sides use the same value.
  - The map: the core's layout, plus click to open a box, pan and zoom, and hover to light up its lines. Dragging comes
    later, with "tidy up".
  - Search across files, tables, functions and findings.
  - Each finding: why it matters, what to do, its evidence (file:line), and "Copy as a prompt".
  - Overview first: what the app is, the findings that matter most, what changed since the last saved scan of the same
    repository.
  - The report states what it can't see, including that RLS is read from migrations, not the live database.
- **The rendering code is the core's.** Today's HTML builders (escaped by construction) are moved to `src/core/report`
  and used by both the command line's single-page `report.html` and the viewer. The command line's file stays one
  page, offline, as today.

## 8. Security

| Threat | Defence |
|---|---|
| A repository's text runs as script | Everything escaped by construction (today's `html` builder). The viewer is in a sandboxed opaque-origin frame with no network. Tested with the hostile fixture: no script runs, no request leaves |
| A script on the app page steals the token | No third-party scripts. CSP `script-src 'self'`, no inline script, `object-src 'none'`, `base-uri 'none'`. Repository text is never put into the app page, only into the viewer. Token in memory by default |
| Someone not approved reaches `/app`, `/admin`, `/api` | Cloudflare Access on those paths on every hostname: `undergit.pages.dev`, previews `*.undergit.pages.dev`, later `undergit.dev`. The middleware also verifies the Access JWT (RS256, issuer, audience, expiry, `nbf`/`iat` when present) and fails closed. Odd path spellings (`%`, `;`, `\`, `//`) are refused |
| A removed person keeps using an old session | Removing someone also revokes their Access sessions through the API. The Access session lasts 24 hours |
| Another site makes the owner's browser call owner APIs | Owner APIs answer 404 to everyone but `OWNER_EMAIL`. Writes need the same `Origin`, JSON and `X-Owner-Panel: 1` |
| Access-request spam | Size cap, honeypot field, one pending request per email, 5 per IP address and 30 in all per day. IP addresses kept only as a keyed hash |
| A poisoned dependency | Exact pins, each release at least two weeks old, lockfile, `npm ci`. Few dependencies: zod, ts-morph or typescript, Vite, Wrangler |
| A huge or hostile repository exhausts the browser | The caps of §5, the existing read budget, the parser running in a worker that the page can stop |
| Clickjacking | `frame-ancestors 'none'` everywhere, except the viewer, which may be framed only by the site itself |

Every response gets these headers:

- `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a minimal `Permissions-Policy`, HSTS;
- `noindex` on `/app`, `/admin`, `/api`, `/viewer`.

## 9. The server (Pages Functions)

- **`_middleware.ts`:** the path check, the Access check on the gated paths, and the headers of §8. CSP per area:
  - the app: `default-src 'self'; connect-src 'self' https://api.github.com` (plus the archive host, if step B adopts
    it); `frame-src 'self'; img-src 'self' data:`;
  - the viewer: `default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'none'`.
- **`GET /api/me`:** `{ email, owner }`.
- **`POST /api/usage`:** JSON from the site only. Known fields only (kind, files, bytes, ms, errorKind), 1 KB cap,
  500 events per member a day. Stored with the email and the time.
- **`POST /request-access`** (public): email and an optional note, with the limits of §8. Stored, and shown in the
  portal. An email to the owner too, through Cloudflare's `send_email` to the owner's verified address, once the owner
  has verified it.
- **`/api/admin/*`** (owner only):
  - `requests` (list, approve, decline). Approving adds the email to the Access policy;
  - `people` (list, add, remove; remove also revokes sessions);
  - `usage` (counts by day and by person);
  - `cloudflare`:
    - Pages Functions requests and CPU time, from the GraphQL Analytics API;
    - D1 reads and writes;
    - Access sign-ins for this app, including refused ones, for the last 30 days.
- **D1 tables:**
  - `requests` (id, email, note, status, created, ip_hash): kept 90 days;
  - `usage` (id, email, at, kind, files, bytes, ms, error_kind): kept 12 months;
  - `counters` (day, key, n): kept 2 days.
  
  Old rows are pruned when new ones are written.
- **Secrets:**
  - `CF_API_TOKEN`, with only: Access apps and policies edit, Access audit logs read, Account analytics read;
  - `OWNER_EMAIL`, `ACCESS_TEAM`, `ACCESS_AUD`;
  - `IP_SALT`.
  
  None are in the repository.

## 10. Tests

- **Core:** the existing suite, unchanged. Hash and path helpers against Node. The tar reader against `tar` output,
  including long names and hostile entries (`../`, links: skipped).
- **Parity (§4):** every fixture, through the fake GitHub, with both file ways of §5.
- **GitHub source:** recorded responses for:
  - a truncated tree, 401, 404, a rate limit, a blob over the cap;
  - a redirect to another host, which is refused.
- **Functions:** each handler called in Node with a `Request` and a fake `env` (D1 in memory, Access and GitHub
  APIs mocked):
  - JWT checks: a wrong audience, an expired token, an unknown key, a bad signature;
  - owner-only answers 404 to everyone else;
  - the write checks;
  - request-access limits;
  - usage field filtering.
- **Browser (Playwright, Chromium):** the built site, with Access faked by a test signing key and GitHub served from
  fixtures:
  - connect, scan, report, slider, map clicks, compare, saved scans, download and load;
  - the hostile fixture in the viewer (no script runs, no request leaves);
  - the token gone after closing the tab when unticked;
  - light, dark and a phone width.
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

Each step ends with `npm test` and `npm run typecheck` passing, and a commit. Phase 6 then gets one independent audit
(D-6), saved in `docs/audits/phase-6.md`, with every finding fixed by a test that fails first.

| Step | What | Done when |
|---|---|---|
| **A. The core split** | `src/core`, `src/node`, the hash and path helpers, the parser module, the no-`node:*` test | 274 tests pass unchanged; the core bundles for a worker; a fixture scanned in Chromium in a worker matches the command line |
| **B. GitHub source** | §5 with both file ways, measured on the owner's real public and private repositories with a token (the owner is asked for one only here) | Parity on all fixtures; the measured answer (archive or per file, rate use, time) recorded in §5 |
| **C. The viewer** | §7: tabs, sections, slider, map interaction, search, findings with prompts, compare | Playwright: the report and compare of every fixture; the hostile fixture inert |
| **D. The app** | §6: connect, pick, worker scan, saved scans, compare, usage events | Playwright: the full flow against the fake GitHub |
| **E. The site and server** | Landing, privacy, terms, sample; middleware, `/api/me`, `/api/usage`, `/request-access`; D1; deploy to `undergit.pages.dev` behind Access | Signed out: only public pages. Odd paths refused. A real scan on the deployed site |
| **F. The owner portal** | §9's admin APIs and `/admin/` | Approve, remove (sessions revoked), usage and Cloudflare numbers shown |
| **G. Audit, licence, open** | The phase 6 audit and fixes; `LICENSE` (AGPL-3.0) and the notices; README; `undergit.dev` connected once bought | Audit fixed; the owner invites the first people |

## 13. Response to Codex review 2

| Point | Taken? | How |
|---|---|---|
| 1. Rules first; AI boundary | Yes | §11. No AI in phase 6 |
| 2. Validate before assuming demand | Yes | The first users are the owner and a few invited people. The usage log measures repeat use without repository names. Payments wait |
| 3. AGPL, with its limits understood | Yes | AGPL-3.0 (D-18). The viewer and app are served as source anyway, and `LICENSE` plus a source link go on the site. Dependency licences (zod MIT, ts-morph MIT, TypeScript Apache-2.0) are compatible |
| 4. Token off by default, isolation, wording | Yes | §6 and §7 (sandboxed viewer, memory-only token by default); the plan's privacy wording narrowed |
| 4. Test archive redirects, truncation, rate limits | Yes | Step B |
| 5. Cut the portal and compute numbers at first | Partly | The order is changed (scan and compare first). The portal and the numbers stay in phase 6, because the owner asked for them (D-16). Invitations can be done by hand in Cloudflare until step F |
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
