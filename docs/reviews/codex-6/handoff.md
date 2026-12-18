# Codex review 6: the code built since review 4

You approved the phase 6 code in review 4 (`4341d69`) and the server scan design (§24) in review 5, round 6. Since
review 4 this code has been built and deployed to undergit.pages.dev, without a Codex review:

- sign-in: the Access cookie, the sign-in page, the JWKS fetch with `redirect: "manual"` (`162b774`, `a23b9a6`);
- the landing page after PreCon, with a Sign in menu and `site/site.ts` (`2dbfb32`, D-23);
- the token help as prefilled GitHub links (`f523c64`);
- the app restyle: line fields, quiet actions, `design-system/web.css`, `src/web/controls.css` (`46e1279`);
- the Hollow mark, favicons and the social card (`714d4b2`, D-26);
- the folder picker, the paced fetch pool, the chosen time limit and the live feed (`6e5d77c`, `73c83c5`, merged in
  `99b74e4`, D-24). This is §24's S1 and S2 for the browser, built ahead of the server mode.

Server mode itself (S0 onwards) is not built yet.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

Review the code in the range `4341d69..HEAD` (the docs-only design commits in it are already reviewed) against
`AGENTS.md`, `docs/architecture.md` (§24 for the folder picker, and the "As built" notes), `docs/DECISIONS.md` and
`design-system/README.md`. Look hardest for:

- the sign-in path: JWT checks, the cookie fallback, the JWKS fetch, the sign-in page and its reason text, anything
  that fails open;
- anything from a scanned repository reaching HTML unescaped: folder names, the live feed's paths, estimates,
  warnings, the left-out list in reports and comparisons;
- `leftOut`, `withheld` and `shownAs`: a snapshot that says something false about left-out folders (RLS, imports,
  edge functions, migrations), `configHash`, the compare reason, saved scans, and where the browser's result could
  now differ from the command line's for the same commit;
- the fetch pool and pacing: requests beyond the stated limits, a failure that doesn't stop the rest, the time limit
  and Stop, the comparison's shared fetch and its allowance check;
- the GitHub token leaking anywhere but api.github.com; network calls outside AGENTS.md's "Network" list;
- CSP and headers after the mark, favicons, `og:image` and `site.js`; the favicon's own policy;
- design tokens: raw values outside `primitives.css` (`web.css` is a pending exception the owner hasn't ruled on;
  say whether it is contained);
- tests that pass without checking what they claim, including the changed `html-safety` helper and `ui-tokens` rule;
- privacy or landing text claiming anything the code doesn't do.

Name each finding `BR-n` with severity (high, medium, low), file and line, a concrete failing scenario and the fix.
Then say what you checked and found sound. End with `verdict=APPROVE` if nothing high or medium is open, otherwise
`verdict=CHANGES`. Name the commit you read.
