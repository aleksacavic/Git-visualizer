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
| E. Site and server, deployed owner-only | done, except the site's deployment and the owner's signed-in check | `site/` (landing with the request form, privacy, terms, `/sample/`, 404; `site.css`), `src/web/build/site.ts`; `src/server/` (middleware, Access JWT, `/api/me`, `/api/usage`, `POST /request-access`, D1 statements, retention), `functions/_middleware.ts`, `worker/` (hourly; the sign-in list rewrite is a stub until F), `migrations/0001_init.sql`; Wrangler 4.170.0 (D-20); `test/server.test.ts` (fake D1 on `node:sqlite`, fake Access keys: every middleware rule and matrix row), `test/site.test.ts`; the viewer hides its logo and theme switch inside the app; timing-sensitive viewer tests hardened. In Cloudflare: D1 `undergit`, Pages project `undergit` (fail closed, bindings, secrets), Access app "UnderGit" with its own policy "UnderGit members" (owner only), Worker `undergit-hourly`; seat facts in architecture §9. **Not deployed:** this environment's proxy overwrites the asset upload's own token, so `wrangler pages deploy` can't upload files from here (not a permission). Signed-out checks so far: every gated address and `*.undergit.pages.dev` go to Access's sign-in. Details: architecture §9 "As built in step E" |
| F. Owner portal | code done; deployed removal test, `CF_API_TOKEN` and the new secrets wait on the owner | `src/server/admin.ts` (`/api/admin/*`: requests, people, usage, Cloudflare numbers; writes need same origin, JSON and `X-UnderGit-Portal: 1`), `src/server/membership.ts` (the membership formula, approve / remove as one conditional D1 batch on the `membership` revision with a per-person version, AR-28, owner protection, the sign-in list rewrite with read-back and up to 3 retries, the portal's view of the list and seats with read times), `src/server/cloudflare.ts` (policy by configured id only, Access users, GraphQL analytics, audit log), the hourly Worker now rewrites the list; `src/web/admin/` and `src/web/build/admin.ts` → `dist/admin/`; `test/admin.test.ts` (every §10 portal, seats and sign-in-list case, mocked Cloudflare), `test/admin-page.test.ts` (Chromium, real middleware). Read-only checks from here: Access users, the policy and the three GraphQL datasets available; the Access audit log refused (403) to the session's credential, shown as unavailable. Nothing written to Cloudflare. New settings: `CF_ACCOUNT_ID`, `ACCESS_APP_ID`, `ACCESS_POLICY_ID`, `PAGES_SCRIPT_NAME`, `ACCOUNT_SEATS` (50). Details: architecture §9 "As built in step F" |
| G. Audit, licence, open | licence done; audit done, fixes done; waiting: owner choices | `LICENSE` (AGPL-3.0-only as written) with a source link in every footer; `THIRD-PARTY-NOTICES.txt` (TypeScript 6.0.2 Apache-2.0 with its notices, @ts-morph/common and zod MIT, the three fonts OFL) served at `/third-party-notices.txt` and linked beside the source link, OFL texts beside every `fonts/`, the bundles' licence comments kept, the build stopping on an unlisted bundled package; the independent audit `docs/audits/phase-6.md` (P6-1 to P6-13), every finding fixed with a test that failed first (its "Fixes" section); 546 tests. New for deployment: migration `0002_settings.sql` (the owner's hash), the portal reads the Access application's policy list. Owner choices and steps below |

## Waiting on the owner

- **Deploy the site from the owner's machine (step E):** `npm ci && npm run build && npx wrangler pages deploy dist
  --project-name undergit --branch main` (signed in to Wrangler with the owner's account). Then
  `node test/live/e-deployed-check.ts https://undergit.pages.dev <hash>.undergit.pages.dev` (the deployment's own
  address, which Wrangler prints) runs §9's signed-out checks; the session can run it too once the files are there.
- **The signed-in check (step E):** open `https://undergit.pages.dev/app/`, sign in with the email code, scan a
  repository; and confirm in the Zero Trust dashboard that only "UnderGit members" is on the UnderGit application.

- **Step F, before the portal is used (deployment is on hold for the owner's decision):**
  - create `CF_API_TOKEN` with only the four permissions of architecture §9 "Secrets" (Access apps and policies edit,
    Access users read, Access audit logs read, Account analytics read), and check each against the account;
  - set it, `CF_ACCOUNT_ID`, `ACCESS_APP_ID`, `ACCESS_POLICY_ID` and `PAGES_SCRIPT_NAME` as secrets of the Pages project
    and `ACCOUNT_SEATS` = 50 as a plain setting; and `OWNER_EMAIL`, `CF_API_TOKEN`, `CF_ACCOUNT_ID`, `ACCESS_APP_ID`,
    `ACCESS_POLICY_ID` as the hourly Worker's secrets; then deploy the site and the Worker;
  - §10's deployed removal test with a second email identity of the owner's: refused sign-in before approval with the
    seat count unchanged; approved, signs in, gets in; removed, its open session refused on the next request, then
    dropped from the sign-in list; the owner's other Access applications and policies unchanged.

- **A GitHub token, through the secure form (step B's last measurement):** a private repository of the owner's
  scanned with it in Chromium and compared with the command line (only a generic outcome recorded, D-10), plus the
  token's CORS preflight to the real API, a real `401` / `403` and the 5,000 allowance. Not blocking step C.
- **Step G, the owner's choices (`docs/DISCUSSION.md`):** "AGPL-3.0-only" or "or later" (recommended: keep "only"),
  and the copyright holder's name (recommended: "the UnderGit authors"). Nothing was changed while waiting.
- **Before the next deployment (phase 6 audit fixes):**
  - apply `migrations/0002_settings.sql` to D1 `undergit` as step E applied `0001_init.sql` (for example
    `npx wrangler d1 execute undergit --remote --file migrations/0002_settings.sql`; untested from here);
  - give the hourly Worker the same `OWNER_EMAIL` as the Pages project, then open the portal once: until the portal
    has recorded the owner's hash in D1, the Worker writes no sign-in list (it reports `owner-unconfirmed`, or
    `owner-mismatch` if its email differs);
  - confirm in the Zero Trust dashboard that "UnderGit members" is the only policy on the UnderGit application: the
    portal now warns about any other and refuses approvals while one is there;
  - the site now trusts only `undergit.pages.dev`; once `undergit.dev` is bought, add it to `OWNED_HOSTS`
    (`src/web/build/viewer.ts`) and rebuild.
- **Browser tests on the owner's machine:** the nine Chromium suites now fail without Playwright's Chromium (README,
  "Tests"); `UNDERGIT_SKIP_BROWSER=1` skips them with a warning per suite.
- **Optional:** a public test repository holding file names that aren't UTF-8, non-ASCII names and NFC/NFD pairs, to
  check §5's name cases against real GitHub (only the fake covers them now).
