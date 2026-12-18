# Decisions

The owner's decisions, each with its date and the owner's words verbatim. A change that contradicts an entry here
needs the entry updated first. Lines marked *(voice, paraphrased)* come from a voice conversation and are the
assistant's paraphrase, not a quotation.

## D-1 · The product (2026-12-16)

> "would it be possible to make a git visualizer app that would read some git and make a fancy presentation?"

*(voice, paraphrased)* The tool should read a repository and show the owner, visually, what is inside it: the
architecture layers, TS vs JS, tests, how the front end talks to Supabase, and whether it is ready to deploy. It
should do this because, with agentic coding, the owner no longer opens the code. Later, the same facts can be told to
technical and non-technical audiences. The owner wants to snapshot a project and compare two snapshots.

## D-2 · Review before building (2026-12-16)

The brainstorm went to external reviewers (round 1: Gemini, Codex), then:

> "Short second review"

Round 2 also had Gemini and Codex. Result: `docs/04-v0.1-spec.md`.

## D-3 · Design tokens from Costing-model (2026-12-16)

> "ok go with costing model"

Costing-model's three-layer token CSS was chosen over Steerly (Tailwind-bound), Agorium (React Native),
AD-community-laws, kolektivni-odgovor and Ansam (single-layer). See `design-system/README.md`.

## D-4 · TypeScript, no UI framework (2026-12-16)

> "i think TS, no?"

The whole tool is TypeScript. The viewer uses no framework (confirmed by both round 2 reviewers).

## D-5 · Dependencies (2026-12-16)

Pinned, each with a release at least two weeks old on 2026-12-16 (rule carried over from Costing-model):

- `ts-morph` 28.0.0: parsing TS/JS without running it. It bundles its own TypeScript.
- `zod` 4.6.7: the snapshot schema and its validation.
- Development only:
  - `typescript` 7.0.2: type-checking;
  - `vitest` 5.1.2: tests;
  - `@types/node` 26.6.11: Node's type definitions.

## D-6 · Process (2026-12-16)

> "i dont want many reviews here or CIs at all"

> "ok just go execute run your own independed audit on each phase fix if anything and only handover to codex at phase 4 completion"

No CI. No per-PR review rounds. One independent audit per phase (`docs/audits/`). Codex gets a single handover after phase 4.

## D-7 · Compare any two commits (2026-12-16)

> "will it have option to pick differnet commits and compare them? for the git hub connection flow?"

> "i would like that"

`gitviz compare <a> <b>` takes snapshot files or commits (hash, branch or tag), and `gitviz commits` lists recent
commits to choose from. Connecting to GitHub by URL stays out of v0.1: the owner clones once, then everything is
local.

## D-8 · Supabase rules from the phase 3 audit (2026-12-16)

Asked as four questions after the phase 3 audit (`docs/audits/phase-3.md`, P3-3, P3-16, P3-17, P3-20). The owner chose,
for each:

> Key names: "Yes, count them (Recommended)"

Names with "service" and "key" in them (`VITE_SUPABASE_SERVICE_KEY`, `serviceKey`) count as `service_role`.

> Key severity: "Split by prefix (Recommended)"

`SB-KEY-BROWSER` is `fail`, high, when the key really reaches the browser bundle: a literal key, or an environment
variable with a public prefix (`NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`, `EXPO_PUBLIC_`, `REACT_APP_`, `NUXT_PUBLIC_`, `GATSBY_`). A non-public name in browser code is
undefined there: `warn`, medium, titled "server key referenced in browser code".

> Policy DO: "Keep RLS state (Recommended)"

A `DO` block that only creates or drops policies (no `ROW LEVEL SECURITY` in it) keeps the table's on/off state; only
its policy count becomes unknown.

> Spec rules: "Approve all three (Recommended)"

1. A browser-read table whose RLS can't be told gets an `SB-RLS-BROWSER` finding with status `unknown`, not silence.
2. Each `supabase/` folder in a repository is its own project, with its own database.
3. Files marked `'use server'` or importing `server-only` are exempt from `SB-KEY-BROWSER`, even when imported into
   browser code.

## D-9 · Where raw sizes live, from the phase 4 audit (2026-12-16)

Asked after the phase 4 audit (`docs/audits/phase-4.md`, P4-15): AGENTS.md P2 forbids a raw colour, size or font
outside `design-system/primitives.css`, but phase 4 left sizes and font names in `meaning.css` (as Costing-model does)
and the map's box geometry as numbers in `src/report/map.ts`. The owner chose:

> "Move sizes to primitives"

The AGENTS.md rule stays as written. Every raw size and font name moves into `primitives.css`; `meaning.css` only
points at primitives. The map's geometry (box sizes, gaps, radii) comes from tokens too, not from numbers in the
renderer.

## D-10 · The repositories for phase 5 (2026-12-16)

Asked which of the owner's repositories phase 5 scans. The owner chose:

> "Steerly,Costing-model,Agorium"

and added, in a later message:

> "+precon intelligance"

So four: Steerly, Costing-model, Agorium and PreCon-Intelligence. They are private, and this repository is public: their
reports stay on the machine that made them, and nothing from them (paths, table names, findings) is committed here.
Only what gitviz itself got wrong, described generically, goes into this repository's notes and tests.

## D-11 · Mobile app code, and tooling scripts, from phase 5 (2026-12-16)

Asked after scanning the phase 5 repositories (D-10). The owner chose:

> Mobile code: "Yes, treat as client (Recommended)"

Expo / React Native app code is client code: it ships to users' phones as browser code ships to their browsers. It is
placed in the map's first column, named "App UI" (browser or phone), and the key and RLS rules apply to it.

> Scripts: "Count them separately (Recommended)"

Code files under `scripts/`, `tools/` and `docs/` (at the root of the repository or of a workspace) are a `tooling`
category: listed in the inventory, but left out of the TypeScript share, the count of JavaScript files remaining and
`LARGE-FILE`. Being outside the application, they are also left out of the import graph, the map and the Supabase
calls. A `tools/` folder inside `src/` stays application code, and so does a tooling file the application imports
(it ships with the app; phase 5 audit, P5-1).

## D-12 · How the Codex handover reaches Codex (2026-12-16)

The owner, in the session chat:

> "you can submit handover to Codex, see how this is done on Sterling. I created the environment so you can basically
> push it through Git and get your feedback."

Asked whether to create `main` for the pull request, the owner chose:

> "Create main (Recommended)"

So: `main` is created at the repository's first commit, only as the base of a draft pull request from the work branch.
Nothing is merged into it without the owner's explicit "merge". The handover is a committed file under `docs/reviews/`;
one pull request comment mentioning Codex points at it, and Codex's review comes back as a pull request comment. This
replaces the pastable snippet of D-6 as the way the handover is delivered; it is still one review, not review rounds.

## D-13 · Where a hosted gitviz analyses a repository (2026-12-16)

The owner doesn't want to run a command ("I don't want to run Git feeds") and wants a web page to paste a GitHub link
into. Asked where the code should be analysed, the owner chose:

> "In your browser (Recommended)"

So the site (on Cloudflare) signs in with GitHub, downloads the repository into the visitor's browser and runs gitviz
there. The private code never reaches gitviz's server, and nothing is stored.

## D-14 · A server is fine if it is the owner's own (2026-12-16)

Told that the server option is closer to what gitviz is now, but that a server would hold the private code for a while,
the owner said:

> "Yeah, I don't mind that. I mean, as long as it's serving me only. I mean, it's my server, my account."

So D-13 is relaxed: the hosted gitviz may analyse on a server, as long as the server is on the owner's own account and
serves only the owner (locked to them; no other users). Where exactly it runs is still to be chosen.

## D-15 · The name: UnderGit (2026-12-16)

The working name "gitviz" was too close to an existing product (GitVizz). "Underhood" was checked and is taken by a
close competitor (an npm package and GitHub project scanning codebases for people who build with AI agents).
"UnderGit" was free on npm, had only a few tiny GitHub repositories and no product of that name; the one near name is
the Git interface "ungit". The owner said:

> "Yes, I wanted to rename to under Git. You can log that"

So the product is **UnderGit**, the command `undergit`, the output folder `.undergit/`. Records written before this
(the audits, reviews, the earlier decisions and briefs) keep the old name as they were written. The repository is still
called Git-visualizer; renaming it on GitHub is the owner's to do.

## D-16 · UnderGit as a public website, open only to people the owner approves (2026-12-16)

The owner, in the session chat:

> "I want to have like a Cloudflare page that is a very similar to under to GitWiz, basically where a user like, you
> can make a fancy web page, landing page as well, and then user will do the same. They will basically put in their
> own GitHub repo what you call it link, and then it will fetch it from there. And if it's private, they will put their
> own API key."

> "check how we secure the access for my other repos, such as I'll tell you which one. Check the Preco Intelligence.
> There is basically login, and it's hidden behind the OTP for Cloudflare. And if that works, then only people who are
> and build me a small owners portal as well, like I have there. And then only people who I approve can actually see
> the site and use it. Does that make sense? And this should be hidden behind the landing page. Landing page should be
> in front."

> "And as well in the owner's portal, please involve the compute that I spent, so pull this from Cloudflare and all
> this other stuff. Show me the the data of what people are using, uh, can we, I mean, we need some privacy in terms
> and conditions as well. Can we clearly state in privacy in terms of conditions that we do not look or hold their
> data? Is that going to be a factual statement?"

Asked "Write the plan for the public site this way, without logging repo names?", with the analysis in the visitor's
browser and the visitor's token kept only in their browser, the owner said:

> "Yeah, do it."

So, replacing D-13 and D-14:

- UnderGit gets a public site on Cloudflare. A landing page is in front.
- The app and an owner portal sit behind Cloudflare Access (an email one-time code), open only to people the owner
  approves, as in the owner's PreCon Intelligence app.
- The analysis runs in the visitor's browser.
- The visitor's GitHub token stays in their browser.
- The usage log never holds repository names or code.
- The portal shows requests, who can log in, usage and Cloudflare's compute.
- The privacy notice says only what the code makes true.

The command line stays local and offline. Plan: `docs/06-public-site-plan.md`.

## D-17 · The site's address: undergit.dev (2026-12-16)

`undergit.com` was registered by someone else on 2026-11-20. `undergit.dev`, `.app`, `.io`, `.net`, `.ai` and
`getundergit.com` showed no registration. Offered `undergit.dev` (about $12 a year at Cloudflare's at-cost prices, as
third-party sites report them) or the free `undergit.pages.dev`, the owner said:

> "Get undergit.dev"

So the site's address is `undergit.dev`, bought by the owner in their Cloudflare account (the session's Cloudflare
access does not cover domain purchases). Until then the site is built on `undergit.pages.dev`.

## D-18 · Go with the recommendations; an architecture, approved by Codex, then build (2026-12-16)

After Codex review 2 (`docs/reviews/codex-2/review.md`) and the plan's open choices, the owner said:

> "Yeah, yeah, do whatever you suggested, but read what Codex said as well. And see what you think of it. Do you want
> to do another round with it? And then after you converge, I want you to prepare architecture.md, and then ask Codex
> to or some kind of architecture that will as well have a plan and then I want you to be sending it to Codex for
> approval, as you've done already, and when it gets you, it go ahead, you keep building, leave me out of it as much
> as possible, ask me only when needed, and I want you to build everything as per that architecture that you will
> converge to before."

So:

- The recommendations stand:
  - the web app's report uses **tabs** with collapsible sections;
  - **"Remember on this device" is off by default**;
  - the licence is **AGPL-3.0**, added before the site opens to anyone but the owner;
  - the **build order** follows Codex review 2: scan and compare first, the owner portal and the Cloudflare numbers
    after, both still in phase 6, because the owner asked for them (D-16).
- No separate strategy round with Codex. The response to its review is part of `docs/architecture.md`, which Codex
  reviews for approval through the pull request, as in D-12.
- Once Codex approves, Claude builds phase 6 as the architecture says and asks the owner only when something is
  theirs to decide or do (payments, accounts, secrets, merging).

## D-19 · Vite for the browser builds (2026-12-16)

Under D-18 (build as `docs/architecture.md` says), step A2 needed a bundler to prove the core runs in a browser, and
§4 names Vite for the website's builds. Pinned, with a release at least two weeks old on 2026-12-16 (D-5's rule):

- Development only:
  - `vite` 8.4.1 (released 2026-12-02): bundles the core (`src/core/index.ts`) for the browser, in
    `test/core-worker.test.ts` now and for `src/web/*` and `site/` later. It was already installed for `vitest`, at
    8.4.4 (released 2026-12-15, too new); pinning 8.4.1 moves `vitest` onto it too. Its bundler, `rolldown`, resolves
    to 1.3.4 (released 2026-11-26).

No separate `typescript` for the browser: ts-morph's bundled TypeScript (6.0.2) loads in a module worker in Chromium,
so the command line and the browser use the same parser (§4).

## D-20 · Wrangler for the Functions and the Worker (2026-12-17)

Under D-18 (build as `docs/architecture.md` says), step E deploys the site's Pages Functions and the hourly Worker, and
§4 names Wrangler as their bundler. Pinned, with a release at least two weeks old on 2026-12-17 (D-5's rule):

- Development only:
  - `wrangler` 4.170.0 (released 2026-12-01): bundles `functions/_middleware.ts` (with `src/server/`) at
    `wrangler pages deploy`, and `worker/index.ts` at `wrangler deploy`. 4.171.0 (2026-12-03 19:48 UTC) was not yet two
    full weeks old. Its own dependencies (`esbuild`, `workerd`, `miniflare` and the rest) come exact from its release.

`npm test` never runs it: the server's tests call the middleware in Node with a fake D1 (Node's own `node:sqlite`, no new
dependency) and fake Access keys. No `@cloudflare/workers-types`: the few D1 types UnderGit uses are in
`src/server/env.ts`.

## D-21 · The analysis stays in the visitor's browser (2026-12-17)

The owner had expected the server to fetch and analyse repositories and send only the JSON to the page. The plan
(D-16) had put the analysis in the browser without the owner's explicit yes. Told the trade-off (the server would
need Workers Paid at $5 a month and would handle visitors' private code and tokens; the browser is free and keeps them
private), the owner decided:

> "Leave it on a fucking browser now. Next time, listen to what I'm telling you, okay?"

Consequence: no change; the build stays as `docs/architecture.md` describes. A design choice is taken as settled only
when the owner has said yes to it.

## D-22 · The map opens in place, isolates in place, and has a full mode (2026-12-17)

The owner, on the first interactive map:

> "redo the map in a way that when I click, it literally expands nicer, and I can isolate nodes and this other stuff. I want a full mode, a full map, not this shit you built. Okay, I wanted to when you click to isolate, I want you to to stay in the map when I click. I want to have a separate button to show the files which you have, but that should be just one of the smallest button on the card, not the native behavior of the card. When it's clicked."

Consequence (`docs/architecture.md` §7, `design-system/README.md`):
- Clicking a box opens it in place on the map. Its files show inside, in two columns above 8.
- An open box draws one line per target. Hovering, focusing or pinning a file shows that file's own lines, starting from its card.
- Each card has a small ◎ that isolates it, staying on the map, and a small ≡ that opens its files page.
- A full mode fills the frame. Count badges show only for 2 or more.
- The CLI report is unchanged: its goldens are byte-identical.

## D-23 · The landing page, set up like PreCon Intelligence's, with what is covered and what is coming (2026-12-17)

The owner, on the deployed site:

> "there is in the top corner on the sign you have request access and this kind of stuff. Check how the Precoin intelligence does it. This is how I want to set it up."

> "on the landing page, I would like a bit more. I would like it to look nicer. Again, look at Precon Intelligence, how the landing page is nice and interactive, and as well add a coverage of which structure architecture elements, architecture stacks are covered. Like TypeScript, JavaScript, whatever. And then list what is coming. I think we said I don't know. We said Python or whatever we agreed. You can put that those are coming."

Consequence (`docs/architecture.md` §9 "As built in step E", `design-system/README.md` "The public site"):
- Every public page's top bar has "Sign in" top right, opening a menu: Sign in (`/app/`) and Request access (the form
  on the home page, shown in a dialog there). The form, its fields and its plain POST are unchanged.
- The landing page is redone after PreCon's, in UnderGit's own design system: an animated, illustrative example scan,
  a tour of the report's tabs, how it works, the coverage section, the privacy flow and the request section. It moves
  only when the reader allows motion.
- "Covered today" says only what the scanner does; "Coming" lists what the plans agreed (Python, Go and other
  languages first), each marked Planned, with no dates.


## D-24 · Choose folders before a scan, a faster fetch, a time limit to choose and a live feed (2026-12-17)

The owner, on slow scans of their own repository:

> "And what I propose to implement for both approaches is to fetch like folder structure at the beginning and maybe allow user to deselect some folders like whatever documents and stuff if that's what's making it slow. So if I don't need documents or architecture, whatever, I can click it out and maybe it will be better."

> "Look into it."

On the time limit:

> "can we expose this limit to user to change it"

On what the page shows while it scans:

> "For the folder, fetch and the live feed, so that will basically saying what is being processed and completed, just like so user can see what is being got from Git, right?"

Consequence (`docs/architecture.md` §5 and §6 "As built for D-24", following §24.6 and §24.7):
- **Choose folders.** After Pick, the page reads each chosen commit's tree (one request each; the top level only when
  GitHub cuts the listing) and lists the folders, all ticked, with files, size and a note. Unticked folders are left
  out of the scan (at most 10; the same for both commits of a comparison) and the report says so: the snapshot's
  `excluded` limitation names them. A warning shows when an unticked folder holds migrations, a `package.json` or a
  tsconfig. An estimate from the scan's own read plan shows about how many files, requests and how long, and whether
  it fits what GitHub has left this hour.
- **Faster fetching.** The files go through a pool of 8 requests, at most 12 started a second (was: batches of 6,
  each waiting for its slowest). A comparison reads both trees first and fetches a file both commits share once.
- **Limits raised.** Requests per scan 4,500 (was 3,000), checked against GitHub's 5,000 an hour; a comparison is
  refused before any file, with a clear message, if GitHub's allowance doesn't cover both commits. The time limit
  per scan is 10 minutes (was 3), and the page's job limit follows it (each commit's limit plus two minutes).
- **The time limit is the visitor's to choose:** 5, 10, 20 or 30 minutes, 10 unless changed, for each commit of a
  comparison, kept in the page only. A scan that runs out of time suggests a longer limit or unticking folders.
- **The live feed:** the phase, the files done of the total with the size, the time against the limit, and the last
  50 files fetched, each marked fetching, done or skipped, drawn at most four times a second. File paths now reach
  the page from the worker; they are shown only as text.
- **A comparison's reason when the scan options differ** is now "Different scan options (folders left out, size
  limits or untracked files)." when either side left folders out, otherwise "Different scan options." (Codex SR-6).
  The goldens changed only in that sentence, in their own commit.
- The page's tree read is one request per commit more than the scan alone needs, as §24.6 has it.

## D-25 · Server scan mode: a second way to scan, beside the browser (2026-12-17)

The owner, in the session chat:

> "So now can you work on this splitting the code in this server side versus the other side?"

On the plan (two modes, the visitor choosing before each scan; the server faster, the browser keeping code and token
between the browser and GitHub):

> "Yeah. Yes, yes, do that."

Asked the three open questions of `docs/architecture.md` §24 (Codex review 5, round 1), the owner answered:

> Server scan mode: which mode should be preselected when someone starts a scan? "Server first (Recommended)"

> Who may use server scan mode (it runs on your Cloudflare account)? "Everyone approved (Recommended)"

> Server scan caps: how many scans a day? "10/ person 200/site"

Consequence (`docs/architecture.md` §24, designed, not built; Codex reviews it before building):
- UnderGit gets a server scan mode: a Cloudflare Worker reads the commit as one archive from GitHub and runs the same
  analysis, in memory, and returns the snapshot. The browser mode stays as it is.
- This supersedes D-21's browser-only choice for this mode, and D-14's "as long as it's serving me only": the server
  mode is for every approved person.
- The server is preselected the first time; after that each person's last choice is remembered on their device.
- Caps: 10 server scans a day per person, 200 a day for the site, and one at a time per person. A CPU budget per
  billing period, inside Workers Paid's included allowance, bounds the cost on top of them (§24.4).
- The mode stays switched off on the deployed site (`SERVER_SCAN` = `off`) until the build's last step and its
  privacy checks are done.

## D-26 · The mark: Hollow (2026-12-17)

The brand kit (`branding/README.md`) proposed four marks, Hollow recommended. The owner, in the session chat:

> "Use Hollow"

Consequence (`branding/README.md` "Swapped in", `design-system/README.md` "The mark"):
- Hollow replaces the "ug" monogram (D-15) in every top bar: the command line's report and comparison, the viewer, the
  app, the owner portal, the public site and the server's own pages. The bare mark at its small weight, as the kit
  recommends; the name beside it stays the accessible name.
- The site, the app, the portal and the server's pages carry a favicon (an SVG whose ink switches for a dark tab, and a
  32 px PNG), and a touch icon, from the site's own origin. The landing page carries the social card as `og:image`.
  The command line's report carries the favicon inline, as a `data:` URL its CSP already allows. No page's CSP changes.
- The mark's amber dot is recorded as part of a logo, exempt from contrast (WCAG 2.2 SC 1.4.11); every text pair keeps
  its 4.5:1. The monogram's tokens are removed.
- The goldens are re-recorded: each report and comparison changes only in its top bar, its favicon line and its
  stylesheet (and so the CSP's style hash).

## D-27 · Server scans: one admitted at a time, rare leftover overlap accepted (2026-12-17)

Codex review 5 (SR-4) found that "one server scan at a time per person" can promise one admitted scan per person, but
not that an old scan's leftover work never overlaps a newer one (after Stop or a broken connection, the platform may
let the old one finish a GitHub request or its analysis; it then sends nothing more, and both were paid for in the
budget). Asked whether to accept that, the owner, in the session chat:

> "Accept rare overlap"

Consequence (`docs/architecture.md` §24.2, §24.12): the design keeps the one-live-admission guarantee and the lock
held until it runs out after an unclear end (up to about 6 minutes, browser mode available meanwhile). No strict
guarantee is built.

## D-28 · The scan screen: the feed by folder, a progress bar, a countdown and a time-limit switch (2026-12-17)

The owner, after a live scan:

> "I'm now looking at I try to scan the repo again. It just goes, it does updates, says checking the history and then fetching files. Uh, but it's not the way okay, I mean, listen, it shows me files and everything and then it lists them up. What I would like maybe just to show me the parent folder, like, let's say scripts, and then it will be showing counter within that. Like collapsed. And when I expand, it will show that folder expanded, not like this. Now it's showing like everything at once. Log that in, and as well, add some progress bar. That will be nice. And as well, add a minute counter. Like counting backwards. That will be nice. And when I was selecting what is the minute limit, that pop-up menu is bad. Is like some basic HTML which doesn't even have a color. So fix that one. Like the time limit picker."

Consequence (`docs/architecture.md` §6 "As built for D-28", `design-system/README.md`); this replaces D-24's list of
the last 50 files:
- **The live feed by folder.** One row per top folder, in the folder screen's order, then one for the files at the
  top level. Each row is closed until opened and shows the folder's name, its files done of the total (the total from
  the scan's own read plan) and a state: waiting, fetching, done, failed or left out. Opening a row (a button, with
  the keyboard too) shows that folder's files with their state, the newest first, at most 50 and "and N more"; folders
  inside it show as paths. What is open stays open while the feed redraws, at most four times a second.
- **A progress bar** for the scan, drawn as the report's TypeScript-share bar: the files done of the total, with the
  size, while files are fetched; no value (indeterminate) while the history is checked or the files are analysed.
- **A countdown:** "Time left: 9:12 of 10:00", counting down. In a comparison it counts the commit being scanned, on
  that commit's own clock (Codex review 6, BR-9). Under a minute left it says "under a minute" and takes the warning
  tone.
- **The time limit** is a switch like the theme's in the top bar (5 / 10 / 20 / 30 min, 10 unless changed), made of
  radio buttons, so it works from the keyboard and with a screen reader; no pop-up. The line explaining it stays.
- A scan that fails (not one stopped) leaves its feed on screen, with the unfinished folders marked failed.
- In the same change, from Codex review 6: a new repository lookup clears the folders chosen for the last one, and a
  scan starts only if its folders were chosen for the repository on screen (BR-5); the folder list is built in one
  pass, and a listing larger than the scan's tree limit is refused before it is built (BR-6).

## D-29 · Architecture map: layer views, clickable lines in a side panel, everything clickable (2026-12-17)

The proposal in `docs/DISCUSSION.md` ("Architecture map"): a system map across layers, a layer view inside one, and a
line's links in a side panel that keeps the map on screen. The owner, in the session chat:

> "Okay, agreed, agreed. And as well, you have these lines, different colors like import, Supabase codes and stuff. They should be clickable to isolate, I think, right?"

> "Everything should be actually clickable."

Consequence: the side panel as proposed; each kind of line in the legend (imports, Supabase calls and the rest) is
clickable and isolates that kind on the map; every box, line, count and legend entry does something when clicked.

## D-30 · Keep the $2 Workers spending limit (2026-12-17)

S0 (`docs/architecture.md` §24.4.1) found from Cloudflare's docs that at the spending limit Cloudflare rejects new
invocations of every Worker on the account until the next billing period. Asked whether to keep the $2 limit or switch
to usage alerts, the owner, in the session chat:

> "No, keep it because I don't have much project, and this is still a big bandwidth that I'm getting for $5."

Consequence: the limit stays. Server mode's CPU budget (§24.4) stays well below it, so that UnderGit's own use doesn't
reach it.

## D-31 · The map uses the whole screen (2026-12-17)

The owner, in the session chat:

> "One thing I've noticed is that you shrunk the entire app like in a central panel. Which I guess maybe it's what modern app do, I don't know. But we have this canvas that draws or whatever you use, that draws the model, like connectors and whatever. Uh, the bigger the space, the better. And now it's just like kind of part of the screen in the middle. And it's not giving enough breathing space. So I want to maximize this based on the screen that's there."

Consequence (`docs/architecture.md` §7 "The map on the whole screen", `design-system/README.md`):
- The viewer's Map tab takes the window's width, less a small gutter, at every size: its tools, legend, canvas, side
  panel and layer views. The rest of the page (other tabs, the top bar, the footer) keeps its reading width.
- The map's canvas fills the screen's height under the top bar and the map's own controls (at least 480 px), and is
  fitted again after a resize if it was fitted. Opening a box makes room inside the canvas instead of making the page
  taller.
- The side panel stays beside the map (D-29) at its fixed width; the map takes the rest. On a phone it stays under
  the map.
- The command line's `report.html` shares the width: its static map takes the window's width and is never taller than
  the screen. Its goldens changed in their stylesheet and CSP style hash only (D-22's "unchanged" no longer holds for
  the report's CSS).

Asked afterwards whether the top bar should run the full width too, so that it lines up with the map, the owner, in
the session chat:

> "I guess, yeah, I mean, yes, why not? What do you think?"

Consequence: the report's and the viewer's top bar is the window's width less the gutter, the mark at the map's left
edge; the footer and the reading sections keep their width.

## D-32 · A leaner analysis: each syntax tree is dropped once its facts are taken (2026-12-17)

S0 found that the analysis doesn't fit in a Worker's memory (`docs/DISCUSSION.md`, "Server scan mode doesn't fit in a
Worker's memory"; `docs/architecture.md` §24.4.1). A prototype of option (c) kept, of each parsed file, only the facts
the later steps need, with the same snapshots byte for byte. Asked "Make the leaner analysis a proper change and keep
server mode on track?", the owner, in the session chat:

> "Yeah, I would like to implement that then, but tell me, how do you strip? What do you strip down?"

The answer given: nothing is stripped from the result. Only working memory is freed: each file's syntax tree is dropped
once its facts are taken, and copies of names are kept so the file's text can be freed. The snapshot stays byte for
byte the same.

Consequence (`docs/architecture.md` §4 "As built for D-32", §24.4.1 "D-32"):
- Each code file is parsed, its facts taken (imports, its context marker, whether the Supabase pass can find anything
  in it), and its tree dropped. The Supabase pass parses again, one file at a time, only the files that create a
  client, call `.from`, `.rpc` or `.functions.invoke`, or hold a key constant a client reads.
- Every name read from a tree and kept (import specifiers, table, bucket, RPC, function and environment-variable names)
  is copied, so it doesn't keep the file's text alive.
- A second parse that fails, or finds errors the first didn't, reports the file as unparsed, as a failed first parse
  does: never a crash, never a silent gap.
- One list (`SUPABASE_CALLS`) says which calls the Supabase pass reads; the check that picks the files to parse again
  uses the same list.
- `npm run check:memory` (not part of `npm test`) analyses the owner-like synthetic case within a 96 MB heap.
- It answers option (c) of the open question. The server mode stays on track; its caps are measured again at S5b.

## D-33 · The landing page: the map in the middle, and the rest to match (2026-12-17)

The owner, in the session chat, after sending a link to a site whose style they liked:

> "Okay. What I would like you to think about in terms of the link I sent you. First of all, I do not like our dominant font, one used for folders. This bricolage, it's a bit quirky. This app should demonstrate a bit more of a precision, I guess. So find some font that is more precise. Maybe something from that link I share, if their style is good, or find something that's industry standard. Secondly, I want you to change, our landing page a bit to that, to give more visuals. You just basically took Precon page and basically copy it. Which has a small window showing some like activity. No, I want you to put this map in the center of the page, make it, very visually appealing, make it like wow, okay?"

And, on the same page:

> "We want like a big, nice, visually appealing, amazing graphic in the middle. And then the rest should follow as well."

The font is handled on its own (its own decision). Consequence for the landing page only (`docs/architecture.md` §9
"As built for D-33", `design-system/README.md` "The public site"):
- The small example-scan window is gone. Under a short headline, the first screen holds UnderGit's own architecture
  map, centred and nearly the window's width (the same small gutter as the viewer's map, D-31), drawn by the report's
  own map code (`buildMap`, `renderMap`) from a **real scan**: three of UnderGit's test fixtures (02 Vite with
  Supabase, 03 Next.js, 05 edge functions) read as one small monorepo by the same analysis a scan uses, when the page
  is built. It is labelled as a sample, names its fixtures and links to the full sample report.
- It moves, calmly: the tiers and boxes rise in, the lines draw themselves, then small pulses travel along each line in
  its direction (both ways on a two-way line). Hovering or focusing a box lights its lines and dims the rest; a line
  or a box opens a compact panel beside the map (under it on a phone) with the line's links by calling file, or the
  box's lines and files; the legend turns each kind of line on and off. A soft glow sits behind its card. With reduced
  motion it is shown finished, with no pulses; the pulses also stop while the map is off screen.
- It fills the width on a large screen; on a phone it keeps its size and scrolls sideways inside its card.
- The top bar is full width, the logo at the left edge and the controls at the right, with the map's gutter. Sign in
  and Request access stay in it (D-23).
- The sections below follow the map: each tab of the report tour has a small picture drawn from the same sample (its
  findings, its tiers, its tables with their row-level security, its code share) or, for Compare, from fixture 07's two
  commits; coverage has a strip of language badges (Covered or Planned), the row-level security chips and the kinds of
  line; "Coming" is numbered cards; the sample report has a band with a picture of its map; the footer has columns.
  "Covered today" and "Coming" sit below the map, as before.
- One new script on the landing page only (`/site/hero.js`), with the sample built in, no network request, no inline
  script or style and no CSP change. New website tokens (`design-system/web.css`) only; the report's goldens are
  unchanged.

## D-34 · The landing page rebuilt around a graph of its own, and Geist for headings (2026-12-17)

The owner had asked, in D-33, for a font "more precise" than Bricolage Grotesque ("a bit quirky… This app should
demonstrate a bit more of a precision… find some font that is more precise") and for the map in the centre of the
landing page, "very visually appealing, make it like wow". Seeing the result of D-33, the owner asked:

> "Same fonts? Are you happy with this landing? Is it the best mind blowing you can make?"

Asked "Shall I rebuild the landing page this way, with Geist for headings, before anything goes live?", the owner
answered:

> "Make me your best"

Consequences (`docs/architecture.md` §9 "As built for D-34", `design-system/README.md` "The public site" and "Fonts"):
- **Geist 600 is the display face** (`--font-display`) everywhere the design system reaches: the site, the app, the
  portal, the report and the viewer. A Latin subset of Geist 1.9.2's static SemiBold, made by `design-system/fonts/
  README.md`'s own command, under the SIL OFL 1.1 (`OFL-Geist.txt`, the third-party notices). Bricolage Grotesque and
  its licence text are removed; the display styles drop from 700 to 600 and are set slightly tighter
  (`--track-display` -0.04em down to `--track-heading` -0.02em). The report's goldens change in exactly that: the font
  data, its name, the weights, the tracking and the CSP hash of the style. The brand kit's outlined wordmark still uses
  Bricolage; whether it follows is an open question (`docs/DISCUSSION.md`).
- **The first screen is the graph.** A short headline, one line under it, the same three actions, then the graph,
  whole on the first screen at 1440 × 900 and 1920 × 1080.
- **A graph built for this page, from a real scan.** D-33 showed the app's working map, whose right-angled lines
  tangled, repeated a name (`apps/web/lib`) and left half-empty columns. The page now scans a small made-up invoicing
  app written for it (`site/sample-repo/`, "acme-billing": a Vite web app, a shared billing package, an API server,
  three edge functions and its migrations), with the same analysis a scan uses, when the site is built, and draws its
  map model in five columns (App UI, Shared code, Server & API, Edge functions, Supabase): smooth curves with a soft
  glow, one colour per kind, every name once, four crossings. Curated only by leaving out the folders whose lines all
  stay inside their own tier (named in the caption); no box, line or finding is added. It is labelled "Sample" and ends
  on the scan's own finding, in the warning's colours, under its table.
- **It moves, calmly.** A scan line sweeps across, lighting each column in turn, the lines drawing themselves as it
  passes; it ends on the finding; then short pulses travel the lines, tier after tier, from the screens through the
  server to the database. Hovering or focusing a box traces its lines and steps the rest back, a pressed box stays
  traced, a line traces itself, and the legend shows or hides each kind, as D-29 wants. With reduced motion it is
  shown finished and still; the motion pauses while the graph is off screen or the tab is hidden.
- **A phone has its own drawing**: the tiers as rows, top to bottom, each line an arc in a gutter at their right (a
  box's lines of one kind going one way share one trunk), readable at 390 px. No shrunken desktop map.
- **Below it**: the same line as rules between sections, quieter section titles and less space between them. Nothing
  waits to be scrolled to any more: D-33's reveals hid every part below the first screen until it was scrolled to,
  which left blank gaps in a page captured whole, printed or read without scrolling (a bug, now tested). Every section,
  text and link is kept; removed are D-33's side panel (a line's links and a box's files now read in one line under the
  graph, the folded table keeps every line), the dead code of the old example scan, and the D-33 tokens only the old
  map used.
- Still no new dependency, no inline script or style, no CSP change, no request from the page beyond its own files.

**D-34 addendum (2026-12-17): the graph on the page itself, a quieter headline, and a simpler top bar.** Seeing the
rebuilt page, the owner typed:

> "Some, something like that, or ignore five layers. But do you agree with that to dump this container out and make it like a bit more embedded in the page or something like that?"

Shown the changes below as a proposal, the owner typed:

> "Yes, do that."

Consequences (`docs/architecture.md` §9 "As built for D-34", its addendum; `design-system/README.md` "The public site"
and "The theme button"):
- **No container.** The card and its framed stage are gone: the graph sits on the page, nearly the window's width,
  and its backdrop (the wash, the dot grid) fades into the page's own colour at every edge, inside the SVG. The tier
  bands show only while the scan's beam passes.
- **One quiet line under it**, no "Sample" label and no long note: "`acme-billing`, a made-up app, as UnderGit reads
  it", then "as a table". The folders left out are named only in the table's caption, which a screen reader reads.
- **A quieter headline**: one colour, no underline, a step smaller; the line over it smaller and muted, its dot in
  line with the text when it wraps.
- **The legend** is a slim, borderless row just above the graph, still the switches that show or hide each kind.
- **The column titles** are smaller and muted, all five kept; a short column now leans towards the top, under its
  title, instead of the middle.
- **The top bar.** The three-way Light/Dark/Auto switch becomes one small button that steps through Auto, Light and
  Dark, one icon each, its name and tooltip saying the current choice and the next; the choice is kept as before
  (`gv-theme`). The same button replaces the switch in the app's and the portal's top bars. The "Sample" link and the
  "Sign in" menu are gone: "Sign in" is a plain link to the app, "Request access" the one solid button. The hero has
  the same two, and "See a sample report →". The report and the viewer keep their switch (§5 of the spec); the
  server's error pages have no theme control.
- **A phone** reaches the graph sooner: the line over the headline and the lede are shorter, the actions and legend
  more compact. On a phone the site's top bar keeps only the logo, Sign in and Request access, and follows the device's
  theme, as before.

## D-35 · Codex reviews run on GPT-6.2-Sol at reasoning effort high (2026-12-17)

Until review 6, round 2, every Codex review ran on Codex's defaults, which meant reasoning effort "low", because no
effort was set. Round 3 ran at "max" at the owner's request, and found 17 issues. Round 4 then stopped on the Codex
account's usage limit. The owner, in the session chat:

> "Wait for codecs and start when it frees up, but change for all the review by codecs in this repo. Switch to Sol 6.2 model on high reasoning for as a default in future. For all of us."

Consequence:
- Every Codex review of this repository, from round 4 of review 6 on, runs on GPT-6.2-Sol (`-m gpt-6.2-sol`) at
  reasoning effort high (`-c model_reasoning_effort=high`), both stated on the command line.
- Each brief and saved review names the model and effort it ran at.
- The pending reviews (review 6, round 4, and review 7, the server design) wait for the account's limit to reset,
  then run this way. `CLAUDE.md` says so for every agent.
