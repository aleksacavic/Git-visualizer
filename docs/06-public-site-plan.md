# UnderGit on the web: plan (phase 6)

Status: plan, approved for writing on 2026-12-16 (D-16). Nothing in it is built yet.

## 1. What it is

A public website on Cloudflare. Anyone can see the landing page. Only people the owner approves can use the app.
An approved person pastes a GitHub link and gets the same report the command line makes. If the repository is private,
they also give a GitHub token. They can pick two commits and compare them.

The analysis runs in the visitor's browser. Their code and their token are not kept on UnderGit's servers (§5 says
exactly what is and isn't true).

The command line stays as it is: local, offline, no network.

## 2. Pages

| Address | What | Who |
|---|---|---|
| `/` | Landing page: what UnderGit shows, a sample report, **Request access**, **Sign in** | everyone |
| `/sample/` | A report of a small public example repository, view only | everyone |
| `/privacy/`, `/terms/` | Privacy notice and terms | everyone |
| `POST /request-access` | Stores a request (email, an optional note) and tells the owner. Grants nothing | everyone (write only) |
| `/app/` | Paste a link, token, pick commits, report, compare | approved people |
| `/admin/` | Owner portal | the owner only |
| `/api/*` | The app's and the portal's small APIs | approved people; owner-only ones answer 404 to others |

## 3. Who gets in

The same pattern as the owner's PreCon Intelligence app, which they asked to copy.

- **Cloudflare Access** guards `/app`, `/admin`, `/api` and every preview address. People sign in with a one-time
  code sent to their email. Its sign-in list holds only approved emails, so strangers can't take one of the account's
  50 free seats. The list is rewritten from the site's own database, which alone decides who is approved
  (architecture §9).
- **The real lock is in the site's own code.** A middleware checks the Access login token on those same paths (its
  signature, issuer, audience and expiry), then that the email is approved in the site's database. It fails closed. It also refuses odd path spellings (`%`, `;`, `\`, `//`),
  which some setups read differently from Access.
- **Requests.** "Request access" stores the request and notifies the owner. Limits: a size cap, a honeypot field,
  one pending request per email, and a few per IP address per day. The IP address is kept only as a salted hash.
- **The owner** is one email, set as a secret. Owner-only APIs answer 404 to everyone else. Owner write APIs also
  require the same origin, JSON, and a custom header that another site's page can't send.
- **Browser defences on every response:** no framing, `nosniff`, a strict referrer policy, HSTS, and `noindex` on
  the gated paths. The CSP allows scripts from the site only: no third-party scripts (§4 says why this matters).

## 4. The app

1. **Paste a link** (`https://github.com/<owner>/<repo>`). For a private repository, the visitor also gives a token.
2. **Pick what to scan:** a branch, or a commit from the list of recent commits.
3. **Scan.** The browser downloads that commit's files from GitHub and runs UnderGit on them. It shows the report.
4. **Compare.** The visitor picks a second commit. Both are scanned and the compare page is shown. Scans are kept in
   the visitor's browser, so a later visit can compare against an earlier one without scanning it again.

**The token**

- We recommend a fine-grained GitHub token: read-only ("Contents: read"), limited to the chosen repositories, with
  an expiry date. The page explains how to make one.
- The token is kept **only in the visitor's browser**. It is never sent to UnderGit's servers.
- **Does it survive the next visit?** Only if "Remember on this device" is ticked. The box is off by default (D-18).
  Unticked, the token is kept in the page's memory only and is gone when the tab closes. Ticked, it stays in that
  browser on that device, after closing the tab or the browser. It is gone when:
  - the visitor clicks **Forget token**;
  - the visitor clears the site's data in their browser;
  - (When the token expires on GitHub's side it stops working, but the stored copy stays until one of the above.)
  
  On another device or another browser, they enter it again.
- The token is filed under the signed-in email. That only keeps apart two people who share a browser; it is no
  protection against a script running on the page (Codex review 2, point 4).
- What anything kept in a browser risks: a script running on the page can read it. That's why the site loads no
  third-party scripts, keeps the CSP strict, and escapes all repository text, as the report already does. The report
  is also drawn in a sandboxed frame that can't reach the token (Codex review 2, point 4).
- Saved scans live in the browser, so clearing the browser's data deletes them. Each scan can be downloaded as a
  `snapshot.json` and loaded again.

## 5. Privacy: what we can truthfully say

The owner asked whether "we do not look at or hold your data" can be stated.

**True, if step 6a confirms the browser can fetch straight from GitHub** (GitHub's API allows it, Authorization
header included; step 6a still has to show it works for private files, commit lists and large repositories):

- "Your code is analysed locally in your browser. It comes straight from GitHub and does not pass through our servers."
- "Your GitHub token stays in your browser. It is never sent to us. It is sent to GitHub, which it is for."
- "Your reports and saved scans stay in your browser."
- If the AI layer is ever added: "If you switch on AI explanations, what is sent goes to the AI provider you chose,
  with your key. The page shows you exactly what before it is sent."

Not to be said: a broad "your code never leaves your browser" (Codex review 2, point 4).

**If GitHub forces a relay** (a small Cloudflare function between the browser and GitHub), the code and the token
would pass through it. It would keep nothing and log nothing, but then only "we don't store it" is true, not "we don't
see it". The privacy notice will say which of the two applies.

**What we do hold, and the notice must say so:**

- The visitor's email: for signing in and for approving access.
- Access requests: the email and the note, kept 90 days.
- A usage log:
  - who scanned and when;
  - how many files, how long it took, and whether it worked.
  
  The log never holds a repository name, a link, a file path, code or a token. Even a repository name can be private.
- Cloudflare's own sign-in records (email, time, country, allowed or refused), and Cloudflare's normal request logs.

The report must also say what it can't see: row-level security is read from the repository's migrations, not from
the live database, so a policy changed only in the Supabase dashboard is missed.

The privacy notice and the terms will be drafted plainly. A lawyer should check them before strangers sign up.

## 6. Owner portal (`/admin/`)

- **Access requests:** approve or decline. Approving records the person as approved, then updates the sign-in list.
- **Who can log in:** list, add, remove (single emails only). UnderGit's seat allocation and the account's free seats are shown.
- **Usage:** scans per person and per day, files scanned, how long scans took, failures.
- **Cloudflare cost:** requests and compute time from Cloudflare's analytics API, beside the usage. With the analysis in
  the browser this should stay close to zero. The portal shows the numbers rather than assuming it.
- **Sign-ins:** Cloudflare Access records for this app, refused attempts included.
- Every stored value is shown as text, never as HTML.
- Needs one Cloudflare API token kept as a site secret, with the permissions listed in architecture §9.

## 7. What has to change in UnderGit

- **A file source.** Today the scanner reads files through `git` (`src/git.ts`): it lists the tree, reads blobs,
  checks `.gitattributes` and lists recent commits. A small interface will provide those four things. The command line
  keeps using git. The site uses GitHub. `.gitattributes` will be read by UnderGit itself, because there is no `git`
  in a browser.
- **A browser build.** The analysis and the report must run without Node's file system and processes. The TypeScript
  parser is large (several MB), so it is loaded only when a scan starts.
- **The report and compare pages** already work as single offline HTML files. The site shows the same pages.
- **The no-network rule** (AGENTS.md) stays true for the command line. For the site, the one network call is the
  visitor's browser fetching from GitHub. AGENTS.md will say so in the commit that builds it.

## 8. Steps

| Step | What | Done when | Time |
|---|---|---|---|
| **6a** | Test fetching from GitHub in a browser: public and private, the tree, the files, the commit list, the rate limits | A written answer: direct, or a relay is needed; §5's wording follows from it | ½ day |
| **6b** | The file-source interface and the browser build | A fixture scanned in Chromium gives the same snapshot as the command line | 1 day |
| **6c** | The site: landing page, sample report, request access, Cloudflare Access, the second lock | A signed-out visitor sees only the public pages; odd path spellings are refused | 1 day |
| **6d** | The app: link, token, commits, scan, compare, scans kept in the browser | A private test repository scanned and compared in Chromium | 1 day |
| **6e** | The owner portal | Approve and remove someone; usage and Cloudflare numbers shown | 1 day |
| **6f** | Privacy notice and terms; limits (repository size, files per scan) | The texts match what the code does | ½ day |
| **Audit** | An independent audit of phase 6, every finding fixed | As for every phase (D-6) | ½ day |

About 5–6 days in all. That is for a working version used by the owner and a few people they invite. Codex review 2
(point 5) calls it optimistic for a launch to strangers with private repositories, which is fair: that launch would
need more testing time after the audit.

**Added by the owner (2026-12-16): a better interface.** On the site, the page is drawn in the browser from the
scan's `snapshot.json`, not from a finished HTML file, so it can react to the visitor. To be sized once the list is
agreed.

The owner asked for:

- **A large-file slider.** The visitor sets how many lines make a file "large", and the report updates at once. The
  snapshot already holds every file's line count, so nothing is scanned again. A comparison applies the same value to
  both sides.
- **A map you can work with.** Click a box to open what's behind it: its files, tables and calls. Pan and zoom. Hover
  to light up one box's lines. Dragging boxes comes second, with a "tidy up" button to put them back. (Changed by the
  owner, 2026-12-17: a click opens the box out in place on the map, a small button on the box opens its page, boxes
  can be isolated, and the map has a full-screen mode; as built in `docs/architecture.md` §7.)
- **Collapsible sections**, and a choice between one long page and tabs.

Proposed answer on the layout: **tabs** (Overview, Map, Supabase, Code, Files), each with its own address, so a link
opens the right one. The sections inside them are collapsible, each header shows its count, and long tables start
closed. The offline `report.html` stays one page, because a single file is easier to print and to send.

Proposed from first principles. The visitor's question is "what is in my app, what changed, and is anything risky?",
so:

- **Overview answers it first:** what the app is, in plain words; the few things worth a look, the most serious first;
  what changed since the last scan.
- **"Since last time" by default** whenever an earlier scan of the same repository is in the browser.
- **Each finding says why it matters and what to do,** with a **"Copy as a prompt"** button: a ready instruction to
  paste into the visitor's AI coding agent to fix it.
- **One search box** across files, tables, functions and findings.
- **A page per thing:**
  - a file: what it imports, what imports it, where it runs, what it touches;
  - a table: RLS, who reads it, who writes it, from the browser or the server;
  - an edge function or API route: who calls it, what it touches, which secrets it reads by name.
- **Outside services** the app depends on (email, payments, AI, hosting), as their own section.
- **History:** a few numbers per scan over time (TypeScript share, findings, files).
- **Works on a phone;** light and dark as today.

## 9. Settled since

- The address: `undergit.dev` (D-17). Until it is bought and connected, the site is built on `undergit.pages.dev`.
- "Remember on this device" is off by default.
- The first version is built in Codex review 2's order, without cutting what the owner asked for.
- The licence is AGPL-3.0.
- The report has tabs (all D-18).

How it is built: `docs/architecture.md`, which replaces this plan's §7 and §8 where they differ.

Still open: size limits per scan, proposed at most 5,000 files and 50 MB to start with.
