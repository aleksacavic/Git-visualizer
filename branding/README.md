# UnderGit brand kit

**Status: Hollow is in use (D-26, 2026-12-17).** The owner, verbatim: "Use Hollow". It replaced the "ug" monogram in
every top bar (the report, the viewer, the app, the owner portal, the site and the server's pages), and its favicon,
touch icon and social card are served by the site. What changed is listed at the end ("Swapped in"). The other three
concepts stay in `concepts/` as the record of the choice.

The owner's brief (2026-12-17, verbatim): "dispatch another complete agent to design better logo. So let it use
whatever we done for spade work. Find branding there, create a branding here folder, and then develop a bit GitHub as a
logo, like it will be under Git, right? So something that sits under Git, let me see what Git itself means. Nothing. So
we can't probably take their logo. That will be infringement of right or something, right? So that's something under
something. So maybe work on that."

![The four concepts at 16, 32, 64 and 256 px, on paper and on night](concepts/comparison.png)

## The idea: something under a surface

UnderGit reads a Git repository and shows what is under it: the parts, how they connect, the database and the risks.
So the mark draws a **surface** (a line) and **something beneath it**, and one amber thing is the **found** thing.

Four rules, in the way Spadework's book sets out its own:

1. **The surface comes first.** Every concept has a line that the rest sits under. Above it is empty.
2. **One amber thing is what was found.** Ink and paper carry everything else. Amber (`--bb-brand-you`, the old
   monogram's colour) is used once in the mark and never as decoration.
3. **Nothing of Git's or GitHub's.** No diamond, no branch lines with dots, no Octocat, no Git orange. Nothing that
   could be taken for theirs.
4. **Crisp before clever.** It has to read as a favicon at 16 real pixels, in a light and a dark tab, and in one colour.

## Four concepts

Each folder in `concepts/` holds `mark.svg` (regular weight), `mark-small.svg` (small weight), `mark-mono.svg` (one
colour: `currentColor`, so it takes the colour of the text around it), `lockup.svg` (mark + "UnderGit") and
`lockup-mono.svg`. `concepts/comparison.png` shows them all side by side.

| Concept | The idea | How it holds up |
|---|---|---|
| **Hollow** (recommended) | A u hanging under a surface line, holding one found thing. | One connected shape, so it stays solid at 16 px; reads as "u" for UnderGit and as a place under the surface; the amber dot sits inside ink, so it needs no outline on paper. |
| Soundings | A surface line with three probes dropped to different depths, like soundings on a chart; the deepest finds something. | Says "under" most literally, but at 16 px the three probes run into a comb, and at large sizes it reads as a chandelier. |
| Lens | A lens held just under the surface line, seeing the one thing that was hidden there. | Clear, but it is the search icon every app has: it says "search", not UnderGit. |
| Underline | Two parts wired to a third, underlined: a piece of the map UnderGit draws, set on the line that names it. | The closest to the product, but at 16 px it is a blob, at larger sizes it reads as a face, and parts wired with dots drift toward a branch diagram (rule 3). |

## The recommended mark: Hollow

**Why:** it is the only concept that is one shape, so it survives 16 px; it says "under" without a word (a line and a
space hanging beneath it, with something in it); it carries over the old monogram's "u" and its amber on night, so the
change looks like a step, not a new product; and it owes nothing to Git or GitHub.

**Construction** (32-unit grid, `tools/marks.mjs`, which is the only source of the shapes):

1. **Surface**: a line at y 8 from x 3 to 29, round ends.
2. **Hollow**: a u whose arms (x 8 and 24) hang from the surface down to y 16 and close in a half circle of radius 8
   round (16, 16). At the small weight the ink runs from y 6 to 26, centred on the grid.
3. **Found**: an amber dot at (16, 16), the centre of the bowl, 2 units clear of the u's inside.

**Two weights, by size** (as Spadework has Full, Light and Ring):

| Weight | Line | Use at | File |
|---|---|---|---|
| Small | 4 units | 16 to 63 px: the favicon, the top bar, the lockup | `kit/mark-small*.svg`, `kit/favicon.svg`, the lockups |
| Regular | 3 units | 64 px and up: the home page, the app icon, the social card | `kit/mark*.svg`, `kit/app-icon.svg` |

Lines are centred on even units, so their edges fall on whole pixels: 2 px at 16 px (small), 6 px at 64 px (regular).
In the lockup one grid unit is 36 font units, so the small weight's line is 144: the stem of Bricolage Grotesque
Bold's capitals (145). Mark and name have the same weight.

**The lockup**: the mark, then "UnderGit" in Bricolage Grotesque Bold (the design system's display face until D-34,
which made it Geist; whether the wordmark follows is open, `docs/DISCUSSION.md`), outlined into paths so the file needs
no font. The face is kept for the kit alone in `fonts/` (Codex BR-32): `BricolageGrotesque-Bold.woff2`, its licence
(`OFL-BricolageGrotesque.txt`, SIL Open Font License 1.1) and its own `@font-face` with `--family-bricolage-grotesque`
(`bricolage.css`). `tools/outline.py` reads the font from there and `tools/sheet.mjs` loads `bricolage.css`, so the kit
is remade from this repository alone. Nothing of the product loads that folder: `test/branding-fonts.test.ts` checks
that `src/`, `site/` and `design-system/` never name it or the face. The mark's ink is centred on the capitals; the
gap is half a cap height. The name is always one word with two capitals, all in ink. It is never split into colours.

## Colours

Only the design system's tokens (`design-system/primitives.css`). `tools/make-brand.mjs` reads them from that file,
so no colour is typed by hand anywhere in the kit.

| Role | Token | Light | Dark |
|---|---|---|---|
| Ink: the surface, the u, the name | `--bb-text` (meaning `--text`) | `#171717` | `#EEE8DE` |
| Found: the dot | `--bb-brand-you` (meaning `--brand-you`) | `#F0B54A` | `#F0B54A` |
| Paper | `--bb-page` | `#F7F6F2` | `#0F1A21` |
| Night: the app icon's ground | `--bb-brand-ground` | `#0F1A21` | `#0F1A21` |
| Social card: the title's second half, the line, the URL | `--swatch-steel-*`, `--bb-text-quiet` | `#2A4F86`, `#4D4D49` | `#9EBDEB`, `#9AA3AA` |

Amber on paper is faint (1.7:1), so in Hollow the dot sits inside ink, where it is read against the u, not the page. On
night it is 9.6:1. In one colour the dot is solid ink, set apart by the hollow around it.

## Clear space and minimum sizes

- **Clear space**: the bowl's radius (8 units, a quarter of the grid) on every side of the ink. On the app icon the
  tile's own margin is the clear space (the mark is 22 of 32 units).
- **Mark alone**: 16 px at the least (the small weight).
- **Lockup**: 20 px tall at the least (about 148 px wide). Below that use the mark alone.

## Do and don't

Do:
- use the small weight below 64 px and the regular weight from 64 px;
- use `mark-mono.svg` or `lockup-mono.svg` wherever there is only one colour (print, a stamp, an embossed surface):
  it takes the colour of the text around it;
- put the mark on paper, on night, or on a photo-free plain ground from the tokens.

Don't:
- add a second amber thing, or move the dot out of the bowl;
- recolour the u, outline it, add a shadow or a gradient;
- stretch, skew or rotate it (no 45° tile: that is the Git logo's shape);
- put it on orange or red grounds, or near Git's orange;
- set "UnderGit" in another face, split it into two colours, or write it "Undergit" or "Under Git";
- add branches, dots on lines, or a cat.

## The kit (for Hollow)

| File | What it is |
|---|---|
| `kit/mark.svg`, `kit/mark-dark.svg`, `kit/mark-mono.svg` | Regular weight: ink on paper, paper ink for night, one colour |
| `kit/mark-small.svg`, `kit/mark-small-dark.svg`, `kit/mark-small-mono.svg` | Small weight, the same three |
| `kit/lockup.svg`, `kit/lockup-dark.svg`, `kit/lockup-mono.svg` | Mark + name, the same three |
| `kit/favicon.svg` | Small weight, no ground; a `prefers-color-scheme` rule switches the ink for a dark tab (Chrome and Firefox read it) |
| `kit/favicon-32.png` | 32 px, on a night tile (a PNG cannot switch, so it carries its own ground) |
| `kit/apple-touch-icon.png` | 180 px, night ground full bleed |
| `kit/app-icon.svg`, `kit/app-icon-512.png` | The app icon: night ground full bleed (the platform rounds it), paper ink, amber dot |
| `kit/social-card.svg`, `kit/social-card.png` | 1200 × 630 on paper: the lockup, the landing page's own title and line, the URL, and the mark large with its surface running off the edge |
| `kit/social-card-dark.svg`, `kit/social-card-dark.png` | The same on night |

Every text in the SVGs is outlined into paths, so the files look the same anywhere: the name and the social card's
title from the kit's own face in `fonts/` (Bricolage Grotesque Bold), the rest from the design system's fonts in
`design-system/fonts/`.

## How the files are made

Nothing is drawn by hand. Change the source, then run the tools from the repository root:

| Tool | Does |
|---|---|
| `tools/marks.mjs` | The shapes of every concept, on the 32-unit grid, at either weight. Pure: no colour, no file. |
| `tools/make-brand.mjs` | Writes every SVG; with `--png` also the PNGs (pre-installed Playwright Chromium). `--kit <concept>` makes the kit for another concept once the owner has picked. |
| `tools/sheet.mjs` | Renders `concepts/comparison.png` at 2x, including each mark's 16 real pixels enlarged four times. |
| `tools/outline.py`, `tools/type.json` | Outlines the kit's few lines of text: the name and the social card's title from `fonts/` (Bricolage Grotesque Bold), the rest from `design-system/fonts` (fontTools, brotli, uharfbuzz; not project dependencies). Rerun only when a line changes; rerun as it is, it writes `type.json` unchanged. |
| `fonts/` | The kit's own face, its licence and `bricolage.css` (its `@font-face` and `--family-bricolage-grotesque`), for these tools only. |

```bash
node branding/tools/make-brand.mjs --png
node branding/tools/sheet.mjs
```

The tools are not part of the product, and the typecheck does not cover them. The product reads the kit in two ways
only: `npm run build` copies `kit/favicon-32.png`, `kit/apple-touch-icon.png` and `kit/social-card.png` into the site,
and `test/monogram.test.ts` checks that `kit/favicon.svg` equals the favicon the product makes from the tokens and that
`kit/mark-small-mono.svg` has the shapes of `src/report/mark.ts`. Change the mark in both places, or that test fails.

## What was taken from Spadework's kit, and how

Spadework's brand book is `docs/brand/spadework-logo.html` in the PreCon Intelligence repository, with its geometry in
`assets/brand/logo-geometry.js` and its files made by `tools/make-brand.mjs`.

- **Its structure**: a few principles first, then construction, weights by size, clear space and minimums, a browser
  tab test, don'ts, colour, type and the files table. This README follows that order.
- **One source for the shapes**: Spadework's `logo-geometry.js` holds every shape as numbers, with no colour, and every
  file is made from it. Here `tools/marks.mjs` does the same, and `tools/make-brand.mjs` plays the part of its
  generator.
- **Weights by size**: Spadework has Full, Light and Ring; here two weights (small and regular) do the job.
- **One accent spot**: Spadework's "one gold dot is the site" becomes "one amber dot is what was found".
- **Ink from the text colour, not a brand colour**: as Spadework drew its mark in the app's text ink, so the mark and
  the name beside it are one colour.
- **The favicon**: the same technique (an SVG with a `prefers-color-scheme` rule for the dark tab) and the same check
  (the 16 real pixels enlarged, light and dark).
- **The touch icon on night ground**, and the name in Bricolage Grotesque Bold.

What is UnderGit's own: the shape (no pin, no web), the amber of the old monogram instead of Spadework's gold, the
surface-and-hollow idea, the outlined name, and the social card.

## Swapped in (D-26)

The owner picked Hollow ("Use Hollow", 2026-12-17). The top bars use the bare mark, as this kit recommended (open
question 2); the owner has not ruled on that separately. What changed:

**Markup**: one copy of the mark, `src/report/mark.ts` (`MARK`): inline `<svg class="mark" aria-hidden="true">` of the
small weight, attributes only, no colour and no `style=""`, so it passes every page's CSP. The name beside it stays the
accessible name ("UnderGit"). It is drawn by `src/report/parts.ts` (the report and the comparison),
`src/web/viewer/view.ts`, `src/web/build/site.ts` (`TOP_BAR`) and `src/server/pages.ts`; `src/web/app/index.html` and
`src/web/admin/index.html` carry it word for word. The viewer hides it inside the app and the sample
(`[data-embedded] .viewer-bar .mark`).

**Styles and tokens** (`design-system/README.md`, "The mark"): `.mark`, `.mark-line`, `.mark-found` in
`src/report/report.css`; `--mark-size` (`--control-mark`, 32 px), `--mark-line` (`--text`), `--mark-found`
(`--brand-you`). The monogram's tokens are gone; the landing page's step numbers keep amber on night through the
website's layer (`--step-number-*`, `--control-square`, `--type-step` in `design-system/web.css`).

**Icons and the social card**: `/favicon.svg` (made by `favicon()` in `src/node/assets.ts` from the tokens, equal to
`kit/favicon.svg`), `/favicon-32.png`, `/apple-touch-icon.png` and `/social-card.png`, at the site's root.
`ICON_LINKS` (`src/server/links.ts`) is in the head of every page of the site, the app, the portal and the server;
`og:image` (with its size and `twitter:card`) on the landing page only, by its full address on the site's origin. The
favicon's response has its own CSP allowing only its one `<style>`, by hash (`FAVICON_CSP`); no page's CSP changed.
The command line's report carries the favicon as a `data:` URL (its CSP allows `img-src data:`); the viewer has none.

**Contrast**: `["text", "page" / "group", 3, "the mark's lines"]` in `test/ui-tokens.test.ts`; the amber dot is listed
as part of a logo (`LOGO_PARTS`, WCAG 1.4.11 exempts logos), checked only to stand out from the ink or the ground
round it; the old pair `brand-you` on `brand-ground` now tests the step numbers, as text (4.5:1).

**Tests and goldens**: `test/monogram.test.ts` (Hollow everywhere, the monogram nowhere, the kit in step),
`test/site.test.ts` ("the icons and the social card"), the selector `.viewer-bar .mark` in `test/site.test.ts` and
`test/app.test.ts`, the report safety check (`test/helpers/html-safety.ts`) setting the mark and the favicon aside
exactly once each. The 33 recorded `report.html` and `compare.html` files were re-recorded: four lines each change
(the CSP's style hash, the favicon line, the stylesheet, the top bar).

## Open questions for the owner

1. ~~Which concept?~~ Hollow (D-26).
2. **In the top bar, the bare mark or the mark on a night tile?** Built as recommended, the bare mark (D-26); the
   owner can still ask for the tile. The name beside it keeps the top bar's own type, not the display face: in the
   report's top bar that place shows the report's title, not "UnderGit".
3. **The name "UnderGit" itself** contains "Git", which is a trademark of the Software Freedom Conservancy. This kit
   avoids anything like Git's logo, but the name is a separate question: read Git's trademark policy before
   registering the name or the mark anywhere.
