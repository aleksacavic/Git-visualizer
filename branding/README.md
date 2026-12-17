# UnderGit brand kit

**Status: proposal (2026-12-17). The owner chooses before anything changes.** Nothing in the app, the site, the viewer
or the report uses these files yet; the plan for the swap is at the end ("Swapping it in").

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

**The lockup**: the mark, then "UnderGit" in Bricolage Grotesque Bold (the design system's display face), outlined into
paths so the file needs no font. The mark's ink is centred on the capitals; the gap is half a cap height. The name is
always one word with two capitals, all in ink. It is never split into colours.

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

Every text in the SVGs is outlined from the design system's fonts, so the files look the same anywhere.

## How the files are made

Nothing is drawn by hand. Change the source, then run the tools from the repository root:

| Tool | Does |
|---|---|
| `tools/marks.mjs` | The shapes of every concept, on the 32-unit grid, at either weight. Pure: no colour, no file. |
| `tools/make-brand.mjs` | Writes every SVG; with `--png` also the PNGs (pre-installed Playwright Chromium). `--kit <concept>` makes the kit for another concept once the owner has picked. |
| `tools/sheet.mjs` | Renders `concepts/comparison.png` at 2x, including each mark's 16 real pixels enlarged four times. |
| `tools/outline.py`, `tools/type.json` | Outlines the kit's few lines of text from `design-system/fonts` (fontTools, brotli, uharfbuzz; not project dependencies). Rerun only when a line changes. |

```bash
node branding/tools/make-brand.mjs --png
node branding/tools/sheet.mjs
```

None of this is part of the product: nothing in `src/`, `site/` or the tests reads `branding/`, and the typecheck and
the tests do not cover it.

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

## Swapping it in (once the owner has picked)

Not done yet. When the owner says which concept, the swap changes exactly these:

**Markup**: the `<span class="monogram" aria-hidden="true">ug</span>` becomes an inline `<svg class="mark"
aria-hidden="true">` of the small weight, with classes and no colour attributes (the report's code may hold no raw
colour), and the name beside it is set in the display face:

- `src/report/parts.ts:17` (the command line's report and compare pages)
- `src/web/viewer/view.ts:204` (the viewer's bar)
- `src/web/app/index.html:13` (the app)
- `src/web/admin/index.html:14` (the owner portal)
- `src/web/build/site.ts:41` (`TOP_BAR`, every public page)
- `src/server/pages.ts:19` (the server's own pages)

**Styles and tokens**:

- `src/report/report.css:17`: `.monogram` becomes `.mark` (lines `stroke: var(--mark-line)`, dot `fill: var(--mark-found)`,
  no tile, no radius);
- `src/web/viewer/viewer.css:14`: the `[data-embedded] .viewer-bar .monogram` selector;
- `design-system/component.css:18-19`: `--monogram-background` and `--monogram-label` become `--mark-line: var(--text)`
  and `--mark-found: var(--brand-you)`; `site/site.css:151` (`.site-step-n`, the numbered steps) reads the old pair
  and needs its own;
- `design-system/meaning.css:55, 89`: `--type-monogram`, `--track-monogram`, `--control-monogram` (the last is also
  read by `site/site.css` at lines 43, 83, 151, 159 and 208, so it stays or is renamed there too);
- `design-system/README.md:106, 112`: the lines that call amber "the monogram's".

**Icons and the social card**: copy `kit/favicon.svg`, `kit/favicon-32.png`, `kit/apple-touch-icon.png` and
`kit/social-card.png` into the site's build (`src/web/build/site.ts`, as it copies the fonts), add `<link rel="icon">`
and `apple-touch-icon` to the heads of `site.ts`'s `shell()`, `src/web/app/index.html`, `src/web/admin/index.html` and
`src/server/pages.ts`, and `og:image` / `twitter:card` to `shell()`. The site's CSP already allows `img-src 'self'
data:`. The command line's report could carry the favicon as a `data:` URL; its CSP (`src/node/assets.ts:47`) allows
`img-src data:`, but the report is one file, so that is a choice to make.

**Tests**:

- `test/monogram.test.ts`: asserts `aria-hidden="true">ug</span>` in three files; becomes a test of the new mark in all
  six (and still that `gv` is gone);
- `test/ui-tokens.test.ts:245`: the pair `["brand-you", "brand-ground", 3, "the mark"]` becomes `["text", "page", 3,
  "the mark's lines"]` (and on `group`); the amber dot on paper is 1.7:1, so it must be declared as part of a logo
  (WCAG 1.4.11 exempts logos), not tested as a mark that carries meaning;
- `test/site.test.ts:365` and `test/app.test.ts:101`: wait for `.viewer-bar .monogram` to be hidden; the selector
  becomes `.viewer-bar .mark`;
- the golden reports: the top bar line of all 33 recorded `report.html` and `compare.html` files under
  `test/golden/recorded/` changes; re-record with `npm run golden:update` and check the diff touches only that line
  and the stylesheet.

**Documents**: `docs/DECISIONS.md` (the owner's pick, verbatim and dated), `design-system/README.md` (the mark's
tokens), and `docs/architecture.md:757` if the viewer's "logo" changes name.

## Open questions for the owner

1. **Which concept?** Recommended: Hollow.
2. **In the top bar, the bare mark or the mark on a night tile** (as the old monogram was)? Recommended: the bare mark,
   with the name in the display face beside it (previewed in the real top bar, light and dark, alongside this proposal); the tile stays for the app icon and the
   favicon PNG.
3. **The name "UnderGit" itself** contains "Git", which is a trademark of the Software Freedom Conservancy. This kit
   avoids anything like Git's logo, but the name is a separate question: read Git's trademark policy before
   registering the name or the mark anywhere.
