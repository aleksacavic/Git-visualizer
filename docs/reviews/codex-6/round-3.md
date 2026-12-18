# Codex review 6, round 3: the round-2 fixes and the new landing page (reasoning effort max)

Rounds 1 and 2 ran at Codex's default reasoning effort ("low"). This round runs at **max**, at the owner's request
(2026-12-17). Its scope is deliberately narrow so that the landing page can go live once it is approved. D-29 (the
clickable map), D-31 (the full-width map and top bar) and D-32 (the leaner analysis) are already live; they are
reviewed in a later round, not this one.

Rules: read only. Do not edit, create or delete any file, do not commit, do not deploy, make no network calls. Your
final message is the review.

Review, against `AGENTS.md`, `docs/architecture.md` (§5, §6 and §9 "As built" notes), `docs/DECISIONS.md` (D-33,
D-34) and `design-system/README.md`:

1. **The round-2 fixes:** `4c337c8`, merged in `8986532`, answered in `docs/reviews/codex-6/answers-2.md`. For each of
   BR-3, BR-6 and BR-12 to BR-16, say whether it is resolved, and whether its test really fails without the fix.
2. **What is about to go live:** `49ed099` (D-33, the landing page), `5979eee` (D-34: the landing page rebuilt, with
   the build-time sample scan of `site/sample-repo/`, and Geist replacing Bricolage in every product) and `8b0501f`
   (the D-34 addendum: no container, the one theme button shared by the site, app and admin portal, the new top bar).
   Look hardest for:
   - anything from the sample scan, or any repository, reaching HTML or SVG unescaped;
   - CSP and headers: inline script or style, hashes, the new hero script, fonts as data URLs;
   - the theme button: a stored value that breaks the page, a theme the app fails to pass to its sandboxed viewer, an
     accessible name that lies, the sign-in and request-access paths after the top bar changed;
   - the honesty of the landing graph: a box, line or finding the scan didn't produce; the caption and text alternative;
   - reduced motion, pausing off screen, keyboard use and focus, contrast in both themes;
   - design tokens: raw values outside `primitives.css` and `web.css`, and whether `web.css` stays contained;
   - the font swap: licences and notices, a file still referenced but deleted, golden changes beyond the font;
   - tests that pass without checking what they claim;
   - files over 400 lines that this range made longer;
   - privacy or landing text claiming anything the code doesn't do.

Continue the numbering: name each new finding `BR-17` onwards, with severity (high, medium, low), file and line, a
concrete failing scenario and the fix. Then say what you checked and found sound. End with `verdict=APPROVE` if
nothing high or medium is open, otherwise `verdict=CHANGES`. Name the commit you read.
