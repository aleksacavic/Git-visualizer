# Open questions

- **Cloudflare site.** Settled by D-16: a public site, the app open only to people the owner approves, the analysis
  in the visitor's browser. Plan: `docs/06-public-site-plan.md`; its §9 lists what is still the owner's to decide.
- **Name.** Settled: the product is UnderGit and the command `undergit` (D-15).
- **Open source.** Decide after phase 5 (validation).
- **AI on the results (raised 2026-12-16).** The owner asked:

  > "is an AI API ready to use on the resutls and analyise? so i can plug openrouter or other API key and speak to it about the code?"

  It's not built yet. Proposal: an `undergit ask` command after phase 4. It would talk to an OpenAI-compatible endpoint
  (OpenRouter or another), with the key taken from an environment variable. By default it sends only the snapshot's
  facts, never source code, and answers must cite fact ids. It is the tool's only network call, so it is opt-in.
  Until then, Claude Code or Codex can read `snapshot.json` directly. Waiting for the owner's go-ahead.
- **The licence's wording (raised by the phase 6 audit, P6-7, 2026-12-17).** D-18 chose "AGPL-3.0". `LICENSE`,
  `package.json` and the README say "AGPL-3.0-only" (version 3 only, not "or any later version"), and nothing names the
  copyright holder. Both are the owner's to decide; nothing was changed while waiting.
  - *Only or later?* Options: (a) keep "AGPL-3.0-only": a later AGPL version applies only if the owner relicenses;
    (b) "AGPL-3.0-or-later": anyone may use a later version the FSF publishes. **Recommendation: (a), keep "-only"**:
    the owner stays in control of any change of terms, and it can be widened later but not narrowed.
  - *Copyright holder?* Options: (a) "the UnderGit authors" (no personal name in the public repository, D-10's spirit,
    with contributors in the Git history); (b) the owner's own name. **Recommendation: (a)**, unless the owner wants
    their name on it. The line would go at the top of `LICENSE`'s notice in the README and in
    `THIRD-PARTY-NOTICES.txt`'s header.
- **Architecture map: a system map across layers, a layer view inside one, clickable lines (raised 2026-12-17).**
  The owner asked for the links inside a layer (Supabase tables to each other; UI components to each other) beside
  today's map across layers, and for the numbers on the map's lines to be clickable. The owner, in the session chat:

  > "Yes, yes. And then what can they be immediately visualized when you click, or if you open some pop-up, what do you suggest?"

  Not built. Proposal:
  - *System map:* today's tier map (screen, shared code, server, edge functions, database), its lines between tiers.
  - *Layer view:* click into one tier and see how its parts connect: for the database, tables and their foreign keys,
    triggers, functions and RLS, read from the migrations; for the UI, components by import, collapsed by folder first
    (runtime talk through state, context or events is not knowable statically and is not claimed).
  - *Clickable lines:* the snapshot already records each link's kind, certainty and evidence (file and line). Clicking
    a line keeps the map on screen, highlights the two ends and dims the rest (as isolate does, D-22), and opens a
    side panel: a small "from → to" sketch of the files on each side with their links, then the list grouped by
    calling file with kind, target (table, function, RPC, file), certainty and `file:line`; flags such as the browser
    reaching the database directly, or a table without clear RLS. Clicking a row highlights that file in the map.
    A modal pop-up was rejected: it hides the map. Unfolding the line into all its links on the map itself was
    rejected as the default: it clutters past a dozen links (possible later as "show on map").
  Settled by D-29.
- **Server scan mode doesn't fit in a Worker's memory (raised by S0, 2026-12-17).** Measured in a Worker on the owner's
  account (`docs/architecture.md` §24.4.1): the analysis needs about 25 MB of memory per MB of TS/JS it parses, on top of
  about 25 MB, against 128 MB per isolate. 3.9 MB of TS/JS reached 125 MB; the owner-like case (2,800 files, 12 MB of
  TS/TSX, 40 MB in all) and 10,000 small files were both ended for memory. The design's caps (48 MiB of content, 16 MiB
  of parsed code) can't hold; the measured starting caps are 2 MiB of parsed code and 8 MiB of content, which leave the
  owner's repository out of server mode. Nothing has been redesigned. Options, for the coordinator and then the owner:
  (a) keep the server mode with the small caps, for small repositories, the browser for the rest; (b) run the scanner
  where there is more memory (Cloudflare Containers or another host), more cost and machinery; (c) make the analysis
  keep less in memory (for example, not every syntax tree at once), a change to the core that the browser would share;
  (d) stop the server mode. **Recommendation:** decide before S1; first measure what (c) could save, since it would
  help both modes, and keep (a) as the fallback.
  Settled by D-32: (c), built. Each file's syntax tree is dropped once its facts are taken; nothing in the result
  changes. The owner-like case now completes within a 96 MB Node heap (645 MB before) and, in a Worker, peaked at 79
  to 93 MB where it was ended at 362 MB (`docs/architecture.md` §24.4.1 "D-32"). New starting caps are set at S1 or
  S5b by §24.4's rule, on the bundled scanner.
- **The brand kit's wordmark face (raised by D-34, 2026-12-17).** D-34 made Geist 600 the display face everywhere the
  design system reaches. The brand kit (`branding/`) still outlines "UnderGit" in Bricolage Grotesque Bold: its tool
  (`branding/tools/outline.py`, `type.json`) reads the old `BricolageGrotesque-Bold.woff2`, which left
  `design-system/fonts/` with D-34, and the mark's line weight is matched to that face's stem (145 font units). The kit's
  files are already made and unchanged; the site's top bar sets the name as live text (now Geist), so Bricolage shows
  only in the kit's outlined lockups and the social card image (`og:image`). Options, for the owner: (a) keep the wordmark as it is, a logo being allowed its own face;
  (b) redraw it in Geist SemiBold, matching the mark's line to Geist's stem, and remake the kit (favicon, lockups,
  social card). **Recommendation:** (b), so the name reads in the same precise face as the headline; it is a small,
  separate change to the kit, done once the owner agrees.
  Meanwhile (Codex review 6 round 3, BR-32, 2026-12-17): the kit's tools remake it as it is from this repository
  alone. The face, its licence and its own `@font-face` are kept under `branding/fonts/`, which nothing of the product
  loads (`branding/README.md`); the question above stays open.
