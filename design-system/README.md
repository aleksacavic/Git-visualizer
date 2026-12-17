# Design system: token layer

Adopted from **Costing-model** (`aleksacavic/Costing-model`, `design-system/` at `242529f`, 2026-12-14), which is the
plain-CSS build of **Agorium's** design system (theme Courtyard, palette Brand Board). Owner decision 2026-12-16: see
`docs/02-review-round-1-synthesis.md`, decision D6.

## Three layers, each reading only the one below

| Layer | File | Holds | Read by |
|---|---|---|---|
| Primitives | `primitives.css` | Raw values only, and every raw value (D-9): the Brand Board palette roles the report uses (`--bb-*`, light; dark under `data-scheme="dark"`), the one accent (`--swatch-steel`), chart hues (`--viz-1…3`), sizes (`--size-*`, named by their px value; one, `--size-100dvh`, is the window's height), line heights (`--leading-*`), weights (`--weight-*`), letter spacing (`--em-*`), the font stacks (`--family-*`) and the four fonts | `meaning.css` only |
| Meaning | `meaning.css` | What a value is for, only as `var()` of a primitive: colour roles (`--page`, `--text`, `--accent-text`, `--focus-ring`, `--success`…), type (`--type-*`, `--font-*`), space, radius, line widths, controls, elevation, layout sizes (`--layout-*`), layers | `component.css` only |
| Component | `component.css` | What each part of the report uses (`--page-*`, `--panel-*`, `--tile-*`, `--segmented-*`, `--status-*`, `--flag-*`, `--finding-*`, `--chip-*`, `--table-*`, `--banner-*`, `--chart-*`, `--map-*`…), each defined by one meaning token | `src/report/report.css` |

Rules carried over from Costing-model (`docs/UI-SYSTEM.md` §13 there), checked by `test/ui-tokens.test.ts` (ported from
Costing-model's test of the same name):

- The report's stylesheet (`src/report/report.css`) never uses a raw colour (hex, a colour function or a named colour
  such as `white`), size (any unit: px, rem, em, vw, ch…), timing, easing, font or font weight, not even as a `var()`
  fallback, and never reads a primitive. Raw colours live in `primitives.css` only.
- `meaning.css` and `component.css` hold no raw value (D-9): no size, number or font name, only `var()` and zero
  (the stacking index `--layer-*` aside).
- A component token is defined by exactly one meaning token, and the report uses every one: the stylesheet, or for
  the map's geometry (`--map-column-width`, `--map-row-height`…) `mapGeometry` in `src/report/map.ts`, which reads
  them through `resolveTokens` (`src/node/assets.ts`); the map's renderer (`src/report/draw-map-svg.ts`, through `draw-map.ts`) lays out the SVG
  in those sizes.
- Every token that is defined is used, and every token that is read is defined; every class the stylesheet styles is
  drawn by the renderer.
- Every pair of colours the report draws meets WCAG contrast (4.5:1 text, 3:1 marks and the focus ring), light and dark.
  The one exception is the logo's amber dot (below, "The mark").
- Dark mode is written once: `theme.js` sets `data-scheme` on `<html>` before first paint, and the palette switches on
  that alone. The layout changes at two widths only: 760 (a phone) and 1100. The landing page's graph alone also
  switches drawing at 1360 (Codex BR-40), a conservative cutoff with some room to spare: the wide drawing's box names
  would already reach about 11.03 px at 1340 × 900 (a 17 px scrollbar and 32 px of gutters assumed), and are about
  11.2 px at 1361, so the switch sits a little above where they would fall under 11 px. It is the graph's own switch,
  in `site/site-hero.css` only, checked against `NARROW` in `site/hero-motion.ts`.

`theme.js` is Costing-model's, with its storage key renamed (`gv-theme`), its global renamed to `window.gvTheme`, and
the accent choice removed: the report has one accent, steel.

## The mark: Hollow (D-26, 2026-12-17)

The owner chose Hollow ("Use Hollow"), from the brand kit (`branding/README.md`): a u hanging under a surface line,
holding one amber found thing. It replaces the "ug" monogram in every top bar: the report and the comparison
(`src/report/parts.ts`), the viewer, the app, the owner portal, the public site and the server's own pages.

- **One copy**: `src/report/mark.ts` (`MARK`), inline SVG of the small weight (lines of 4 units on a 32-unit grid),
  bare (no tile), hidden from screen readers: the name beside it ("UnderGit") is the accessible name. The app's and
  the portal's static pages carry it word for word (`test/monogram.test.ts` checks, and that the kit's shapes agree).
  Attributes only, no colour and no `style=""`, so it passes every page's CSP (the report's and the viewer's are
  hash-only).
- **Tokens**: `--mark-size` (`--control-mark`, 32 px: one grid unit a pixel), `--mark-line` (`--text`, so the ink
  follows the theme) and `--mark-found` (`--brand-you`). `report.css` draws `.mark`, `.mark-line` and `.mark-found`.
  The monogram's tokens are gone (`--monogram-background`, `--monogram-label`, `--type-monogram`, `--track-monogram`,
  `--control-monogram`, and `--leading-1`, which only the monogram read). What the site still drew with them moved to
  the website's layer: `--control-square` (34 px: a step's number, the dialog's close, a coverage mark, the Sign in
  button's height) and the step numbers' `--step-number-*` (amber on night, in `--type-step`).
- **Contrast**: the lines are `--text` on the page and the top bar, 3:1 or more (tested). The amber dot is 1.7:1 on
  light paper, so it is recorded as part of a logo, which WCAG 2.2 exempts (SC 1.4.3, 1.4.11), and it always sits
  inside the u's ink (about 10:1 light) or on night (9.6:1 dark): `test/ui-tokens.test.ts` (`LOGO_PARTS`) checks that,
  and no text pair is weakened.
- **Icons**: the site, the app, the portal and the server's pages link `/favicon.svg` (its ink switching for a dark
  tab), `/favicon-32.png` and `/apple-touch-icon.png`, served from the site's root (`ICON_LINKS`, `src/server/links.ts`);
  the landing page alone carries the 1200 × 630 social card as `og:image`. The command line's report carries the same
  favicon as a `data:` URL, which its CSP's `img-src data:` allows. The viewer has none: it only ever shows inside the
  site's pages. The favicon is made from the tokens (`favicon()`, `src/node/assets.ts`) and equals
  `branding/kit/favicon.svg`; the PNGs and the social card are copied from `branding/kit/`.

## Status: pruned to what the report uses (phase 4)

The palette values are Agorium's, unchanged, but only the roles the report uses are kept. Costing-model's own parts
(table widths, cost layers, the Analysis Board, the other accents, chart hues 4 and 5) are gone. Added, as new tokens
in the same layers (marked `[gv]` in `meaning.css`):

- a **presentation scale**: `--type-display` (44px) for the report's title and `--type-lead` for its summary. Since
  D-34 every display style (`--type-display`, `--type-title`, `--type-heading`, `--type-figure`) is Geist 600
  (`--font-display`, `--family-geist`), set a little tight as Geist wants at size: `--track-display` -0.04em,
  `--track-title` and `--track-figure` -0.03em, `--track-heading` -0.02em (`--em-minus-0-02…04`);
- the report's own layout sizes (`--layout-*`) and `--line-width-chart`;
- **map tokens** (`--map-*` in `component.css`): boxes and one categorical hue per kind of arrow, from the validated
  `--viz-1…3` chart hues in their fixed order.

## The website's viewer (phase 6, step C)

The viewer (`src/web/viewer/viewer.css`, docs/architecture.md §7) draws its own parts (tabs, search, the large-file
slider, folding sections, the map's tools and highlight, a page per thing, "Copy as a prompt", the line naming the
source and the notices) on top of `src/report/report.css`, under the same rules: tokens only, no primitive, every token
it reads defined, layout changes at 760 and 1100 only (`test/ui-tokens.test.ts`). It adds no token of its own: it reads
meaning and component tokens the report uses too (D-31's two map tokens, below, included). Its build inlines the same three layers, `report.css` and `viewer.css`, with the
fonts as `data:` URLs.

The map's parts in the viewer (2026-12-17), all from existing tokens:

- **the map's tools**: `.map-tool` buttons (chip look) in two `.map-tool-group`s, a pressed one (`aria-pressed`) on
  `--segmented-background`, a disabled one in `--text-quiet`; `.map-iso`, the isolation line with its "Show all";
  `.map-hint`, one caption line of help;
- **an open box** (`.map-node-open`, its border `--map-node-border-hover` at `--line-width-chart`) holds the boxes
  inside it (`.map-node-inside`, on `--map-node-background`), one column, or two past 8; each shows the file's name
  (`.map-node-label`) over its folder (`.map-node-detail`, `--chart-label`); the map's own sizes (`--map-pad`,
  `--map-node-radius`) space them;
- **a box's two small buttons** (`.map-btn`, ◎ isolate and ≡ files): a square of `--map-line-height` less half of
  `--map-pad`, on `--chip-background` with a `--map-node-border` hairline, the icon drawn in `--link` at
  `--line-width-chart`; pressed (isolated) it fills with `--link` and the icon turns `--page-background`; focus shows
  `--focus-ring`;
- **highlights**: a lit or kept-lit box (`.map-lit`, `.map-pinned`), the boxes at the other end of its lines
  (`.map-end`, `--map-node-border-hover`) and the box search found (`.map-found`, the focus ring's colour); while a
  box is lit (`.map-focus`), the other arrows and their counts step back to `--map-node-border` and the other boxes'
  names to `--chart-label`; a count that a lit box inside an open box brings under 2 is hidden (`.map-count-off`);
  that box's own lines (`.map-own`, hidden until `.map-own-on`) are drawn in their kind's colour at
  `--map-line-width-hover`, and the bundles they join (`.map-via`) step back to `--map-node-border`;
- **full screen**: `.map-full`, the card fixed over the window at `--z-top-bar` on `--page-background`, the map in a
  `--panel-background` panel filling what is left.

The architecture map (D-29, 2026-12-17), again from existing tokens only:

- **the legend's kinds**: `.map-kind` toggles with the chip's border (`--chip-border`), `--control-compact` tall,
  their swatch in the line's colour; pressed (`aria-pressed`) on `--segmented-background` in `--text`; one no line
  carries is disabled, its border dashed and its swatch `--map-node-border`; "Show all kinds" is a `.map-tool`;
- **lines and tier names as buttons**: a focused line draws a `--focus-ring` band under itself and widens to
  `--map-line-width-hover`, as the chosen one does; a tier's name is `--link`, underlined on hover and focus (focus also
  takes the focus ring's colour), over a transparent hit area covering both its lines;
- **the side panel** (`.map-panel`): `--cell-note-width` wide beside the map (`.map-stage`, `--space-4` apart; below
  760 it goes under the map), at most `--layout-map-min` tall, on `--panel-background` with `--panel-shadow` and
  `--panel-radius`; its title `--type-heading`; its notes `--text-quiet`; flags are the report's `.badge`s; the sketch
  (`.map-sketch`) names files in `--type-chart-tick`, `--link` when they are buttons, joined by `--line-width-chart`
  strokes in the kinds' colours; a row (`.map-row`) is a quiet button with the hover state layer, its kind in
  `--type-label-small` capitals, and the one marked (`aria-current`) on `--segmented-background`;
- **layer views** (`.map-layer`): the map's tools give way to "← System map" (a `.map-tool`) and a `--type-heading`
  title; a code tier's folders are the map's own boxes and lines (`.map-node`, `.map-edge-imports`, counts from 2); the
  database's tables, functions and buckets are `.map-db-item` buttons in a grid of `--column-min` columns, on
  `--panel-background` with the chip's border, their RLS as the report's badge, their findings in `--flag-warn-label`.

The map on the whole screen (D-31, 2026-12-17). Two tokens were added to the three layers, read by `report.css` and
the viewer alike, so the command line's report inlines them too (its goldens changed in their stylesheet and CSP
style hash only):

- **`--map-screen-height`** (`--layout-screen`, the primitive `--size-100dvh`): the window's height as the browser
  shows it now;
- **`--map-fill-min`** (`--layout-map-fill-min`, `--size-480`): the map at least, however short the window.

With them, and the existing `--top-bar-height`, `--gutter` and `--cell-note-width`:

- **the page**: everything in `.main` keeps the reading width (`--page-max-width` less two gutters), centred, except
  the map: `#map` in the report, the Map tab in the viewer, which take the window's width less the gutter;
- **the report's static map** is never taller than the screen under the top bar (`max-height`, at least
  `--map-fill-min`), the drawing centred in its box;
- **the viewer's map card** (`.map-fill`) is a column `max(--map-fill-min, --map-screen-height − --top-bar-height −
  --gutter)` tall, the stage (canvas, layer view, side panel) taking what the tools and legend leave; the side panel
  stays `--cell-note-width` wide beside the canvas and as tall; at 760 and below the card grows with its content and
  the canvas is `max(--map-fill-min, --map-screen-height − 3 × --top-bar-height)` tall, the panel under it.

## The website's app (phase 6, step D)

The app page (`src/web/app/app.css`, docs/architecture.md §6) is served with `primitives.css`, `meaning.css`,
`component.css`, `report.css` and the website's layer (`web.css`, `src/web/controls.css`; below) before it, as one file
(`/app/app.css`); it reuses the report's top bar (with the theme button, below), sections, cards, banners and folded detail, and the
website's line fields and quiet text actions, and draws its own parts on top: a page up to `--page-wide-max` (the
`app-page` body), the scan form in two columns (the fields; the token's note and help; one column at 1100 and below),
one filled primary button a step on `--accent-text` (as tall as a line field), the commit and saved-scan lists (calm
rows between hairlines, a ticked one on `--quiet`), the progress line, the 50-scan question (a panel over the
window), the "access removed" notice, and the report screen (a bar, then the viewer's frame filling the window below
the top bar). Same rules as the viewer, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token it
reads defined, layout changes at 760 and 1100 only. It adds no token to the three layers. Its fonts are the design
system's files, served beside the stylesheet (`/app/fonts/`), since the page's CSP allows fonts from the site only.

Since D-24 the app also has the folder screen and the live feed, both from the existing parts. The folder list is the
commit list's rows (`.app-item`, `.app-tick`, `.app-item-title`, `.app-item-sub`, between hairlines) with a nested
list for the folders one level down (`.app-item .app-list`). In `.app-folders` every folder starts ticked, so a ticked
row keeps the plain ground and an unticked one takes the quiet ground; a tick sits at the top, beside its own name,
not centred on its open sub-folders. The estimate is the progress line, the warnings are `.note`, the time limit was a
calm select (`.line-field`, `.line-select`; a switch since D-28) and Back is a quiet action. The feed (`.app-feed`) is a scrolling list in
the code type, at most `--feed-max-height` tall (`--layout-feed` in `web.css`, so the report's stylesheet and its
goldens don't change); each line is a state word (`.app-feed-state`, fetching, done or skipped, in the quiet colour; a
skipped path is quiet too) and the path (`.app-feed-path`), which wraps. (Since D-28 the feed is grouped by folder and
the time limit is a switch: below.)

Since D-28 the Scanning screen has:

- **the feed by folder** (`.app-feed`): rows between hairlines (`.app-feed-group`), each a full-width button
  (`.app-feed-toggle`, at least `--target-min` tall, the soft focus ring, the hover layer) holding a small caret in
  `--text-quiet` that turns down when open (`.app-feed-caret`), the folder's name in `--type-small-strong`
  (`.app-feed-name`; quiet when left out), "done of total" in tabular figures and `--text-quiet` (`.app-feed-count`; "N so far" while the total is unknown),
  and the state: the report's badges for fetching (`.badge-info`), done (`.badge-ok`) and failed (`.badge-fail`), quiet
  text for waiting and left out. An open row lists its files (`.app-feed-files`) in the code type, two aligned columns
  (the state word, the path; the word is fetching, done, skipped, or interrupted once a scan failed, all quiet), scrolling past `--feed-max-height` so the rows below stay in view, then "and N more"
  (`.app-feed-more`, quiet);
- **the progress bar** (`.app-bar`, a `<progress>`): the report's TypeScript-share bar, through the website's
  `--scan-bar-height` (`--layout-share-bar`), `--scan-bar-track` (`--data-track`), `--scan-bar-fill`
  (`--data-series-1`) and `--scan-bar-radius` (`--radius-pill`); no value while a phase isn't counted, and empty and
  still, not moving, once a scan failed in such a phase (Codex review 6 round 2, BR-15);
- **the countdown** (`.app-countdown`): `--type-small-strong`, tabular figures, `--text-quiet`; with under a minute left
  it says so in words and takes the warning badge's look through `--countdown-near-background` (`--warn-quiet`) and
  `--countdown-near-label` (`--warn`), never the colour alone;
- **the time-limit switch** (`.app-segmented`, `.app-segment`), on the folder screen: the theme switch's look (the
  `--segmented-*` and `--segment-inset` tokens: the quiet ground, the chosen option on `--segmented-thumb` with its
  shadow), each option a label over an invisible radio button, the soft focus ring on the label when the radio has
  keyboard focus. It replaces the calm select there; `.line-select` stays for the report bar's "Compare with".

## The public site (phase 6, step E)

The landing page, privacy, terms, the sample and the server's few pages (`site/site.css`, docs/architecture.md §9) are
served with `primitives.css`, `meaning.css`, `component.css`, `report.css` and the website's layer before it, as one
file (`/site/site.css`), with the fonts beside it (`/site/fonts/`) and `theme.js` (`/site/theme.js`). They reuse the report's
top bar, sections, cards and notes, and draw their own parts on top: the site's links in the bar, a large title, the
request form (the website's line fields, its honeypot field hidden), buttons, and the sample's frame filling the window below the bar. Same rules
as the app, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token it reads defined, layout
changes at 760 and 1100 only (the landing graph also switches drawing at 1360, below).

The landing page (redone 2026-12-17, D-23, after the owner's PreCon Intelligence) adds, from existing tokens:

- **the top bar's menu**: "Sign in" (a primary `.site-button`, with a small caret) opening `.site-menu-panel`, a
  `--panel-background` panel with a hairline and a `--shadow-strong` shadow, holding two `.site-menu-item`s (a
  `--type-small-strong` name over a `--type-caption` line in `--text-quiet`); the report's theme switch (`.segmented`)
  beside it, hidden on a phone, where the device's setting is followed (the same `gv-theme` key as the app);
- **the first screen**: an eyebrow with a pulsing `--success` dot, the title, its second half in
  `--accent-text` underlined in `--brand-you` (the mark's amber), the lead in `--type-lead`, large buttons,
  three counters in `--type-figure`, two soft blurred shapes (`--info-quiet`, `--warn-quiet`) behind it, and the
  example scan: a `--panel-background` window, slightly tilted, whose rows carry a language badge
  (TypeScript `--info`, JavaScript `--warn`, SQL `--success`, on their quiet backgrounds) and which turns into a
  report of tiles, the TypeScript share bar (`--share-*`) and the report's own badges (since D-33 the
  map replaces the window and the blurred shapes, and the counters sit in the privacy section; below);
- **sections**: titles in `--type-display` (`--type-title` on a phone), the report tour (tabs styled like the theme
  switch, then a panel in a `--radius-card` card), steps numbered in amber on night (`--step-number-*`, the old monogram's colours), coverage cards with a
  small coloured mark (the quiet info, success and warning pairs), the report's `.chip`s for frameworks, "Coming"
  items in a dashed `--outline` border with an info badge reading "Planned", the privacy flow (nodes on `--page`, a
  solid `--accent-text` line with a moving dot, a dashed `--outline` one) and the request section on `--quiet`;
- **the request dialog**: a `<dialog>` on `--page-background`, its backdrop `--shadow-strong`.

It adds no token, so the command line's report (which inlines these layers) stays byte for byte the same. The title
is `--type-display` at `--space-12` plus `--space-2` (56 px; `--type-display` itself on a phone). Nothing in the
stylesheet moves: the layers have no timing token, so the site's motion (the menu and dialog opening, the example
scan, the tour's panels, the reveals, the pulsing dot, the moving line) is played by `site/site.ts` with the Web
Animations API, with its few durations and one easing kept there. A reader who asks for reduced motion gets none of
it, and sees the example finished.

The landing page again (D-33, 2026-12-17): the example scan is replaced by the map, and the sections below follow it.
Its styles are in three files, joined into `/site/site.css`: `site/site.css` (every public page), `site/site-landing.css`
(the sections below the map) and `site/site-hero.css` (the map's card). It adds:

- **the top bar, full width** on every public page (`.site-top .top-bar-inner { max-width: none }`): the logo at the
  left edge, the controls at the right, with the map's gutter;
- **the map's card** (`.site-map`): the window's width less the gutter, a `--radius-card` card on `--panel-background`,
  floating (`--hero-map-shadow`, from the new `--elev-float`, over `--elev-flat`) above two blurred
  glows in the first two data colours (`--hero-map-glow-1`, `--hero-map-glow-2`) at `--hero-map-glow`; the map on a
  dotted ground (`--hero-map-dot` dots on `--hero-map-ground`, the dot step three times the map's padding); a bar with
  a "Sample" label (amber on night, `--brand-you` on `--brand-ground`) and the legend as toggle buttons (pills
  with a swatch in the kind's colour and the count, pressed or not); the counts in `--type-figure` under it;
- **lighting**: while a box or a line is lit, everything else steps back to `--hero-map-dim`; the lit lines keep their
  colour and thicken a little; the hand-off is `--motion-quick`, none with reduced motion;
- **the pulses**: small dots in the kind's colour (`--hero-pulse-imports`, `--hero-pulse-data`, `--hero-pulse-invokes`,
  the first three data colours), sized from the map's arrow;
- **the panel** (`.site-map-panel`) beside the map at the viewer's note width (`--cell-note-width`), under it on a phone:
  an eyebrow with the kind's swatch, a `--type-heading` title, the report's flags and badges, the links by calling file
  in `--type-code`;
- **below the map**: the tour's pictures (`.site-art`) on `--page`, with a source line in `--type-caption`; the tier
  strip with its boxes as small `--type-code` chips edged in the map's line colour for their tier; the coverage strip
  of language badges (a raised card when Covered, a dashed `--outline` when Planned); the row-level security chips as the report's badges;
  numbered "Coming" cards (the number in `--type-code`, the border turning solid on hover); the sample band on
  `--quiet` with a small framed picture of the sample's map; the footer in columns.

New tokens, in `web.css` only, so the report stays byte for byte the same: the primitives `--web-opacity-22`,
`--web-opacity-30` and `--web-size-minus-24`; the meaning tokens `--opacity-dim`, `--opacity-glow` and `--elev-float`;
the component tokens `--hero-map-dim`, `--hero-map-shadow`, `--hero-map-glow`, `--hero-map-glow-1`, `--hero-map-glow-2`,
`--hero-map-dot`, `--hero-map-ground` and `--hero-pulse-*`. The map's motion (the rise, the lines drawing in, the
pulses) is played by `site/hero-motion.ts`, with its durations kept there; with reduced motion the map is shown
finished, without pulses.

The landing page a third time (D-34, 2026-12-17): the hero is the graph of a real scan of a sample app, drawn for
this page (`src/web/build/landing-graph.ts`, `landing-layout.ts`), and the display face is Geist (below, "Fonts").
`site/site-hero.css` is rewritten; it styles:

- **the card** (`.site-graph`, at most `--hero-graph-max` wide): the bar (the "Sample" label, the app's name in
  `--type-code`, the legend's toggle pills), the stage on `--hero-graph-ground`, the readout, the caption and the
  folded table. The wide drawing is at most `--layout-screen` less `--hero-graph-above` tall, so the whole graph and its
  readout fit the first screen at 1440 × 900;
- **the ground**, drawn inside each SVG so no gradient or `url()` is needed in CSS: a faint wash in the three data
  colours (`.g-wash-1…3`, at `--hero-graph-wash`), a dot grid (`.g-dot` in `--hero-graph-dot`, every `--hero-graph-grid`)
  and a vignette fading to the ground (`.g-fade`). Light and dark each have their own ground, dots, bands, box fill,
  halo and wash strength (the `--web-graph-*` primitives' `-light` and `-dark` pairs): a paper ground with hairline
  dots and a halo at 0.16 by day; a deep ground, a fuller wash and a halo at 0.45 at night;
- **the drawing**: the tiers as bands (`--hero-graph-band`; `--hero-graph-band-lit` while the scan passes) under their
  number in `--type-code` and name in `--hero-graph-tier-type`; lines in `--hero-edge-*` (`--map-edge-*` until BR-25) at `--line-width-chart`, each
  over a blurred halo (`--hero-graph-halo-width`, `--hero-graph-halo`) and ending in a head in its colour; boxes on
  `--hero-graph-box` with an icon in `--text-quiet`, the name in `--type-code`, the detail in `--type-caption`, a
  table's row-level security as a dot in `--success`, `--warn` or `--outline`; the finding under its box in the
  warning's colours (`--warn-quiet`, `--warn`);
- **tracing**: everything not traced steps back to `--hero-map-dim`, the traced lines thicken to `--line-width-strong`,
  the traced box takes `--accent-text`, keyboard focus `--focus-ring`; the fade is `--motion-quick`, none with reduced
  motion;
- **the scan's beam** (an `--accent-text` edge and a gradient trail) and **the pulses** (a core in `--hero-graph-pulse`:
  a warm white at night, the line's own colour by day, over a glow in the line's colour);
- **the rules between sections** (`.site-rule`, in `site/site.css`): the graph's own line, a port, a curve and a head,
  in one kind's colour with its halo.

Its sizes are component tokens too (`--hero-graph-*`, `--hero-phone-*`), read by name when the site is built
(`tokenPx`, as the report's map reads its own) to lay the drawing out; `test/ui-tokens.test.ts` counts those reads as
uses. Added in `web.css`: the primitives `--web-size-*` the sizes need, the `--web-graph-*` colours with their light
and dark pairs, `--web-opacity-12`, `-16`, `-35` and `-45`; the meaning tokens `--layout-hero-*`, `--layout-phone-*`,
`--graph-*`, `--opacity-halo`, `--opacity-wash`, `--line-width-halo` and `--type-graph-tier`; the component tokens
`--hero-graph-*` and `--hero-phone-*`. Removed with D-33's map: `--hero-map-glow`, `--hero-map-glow-1`,
`--hero-map-glow-2`, `--hero-map-dot`, `--hero-map-ground`, `--hero-pulse-*`, `--opacity-glow` and `--web-opacity-30`
(`--hero-map-dim`, `--hero-map-shadow` and `--elev-float` stay). The motion is `site/hero-motion.ts`'s, its durations
kept there; with reduced motion the graph is shown finished and still. `.site-hidden` is gone: no part of the page
waits to be scrolled to (D-33's reveals left blank gaps in a page read without scrolling).

The D-34 addendum (2026-12-17) takes the graph out of its card and simplifies the top bar:

- **no card**: `.site-graph` has no ground, shadow, padding or radius, and its stage no frame; the drawing's fade
  (`.g-fade`) is the page's colour (`--hero-graph-ground` is now `--page`), stretched to every edge, so the wash and
  dots fade into the page. The bands are unfilled but while the beam passes (`--hero-graph-band-lit`). Removed:
  `--hero-graph-band`, `--hero-graph-tier-type`, `--graph-ground`, `--graph-band`, `--type-graph-tier` and the
  `--web-graph-ground*` and `--web-graph-band` primitives;
- **the legend** a slim row of borderless switches above the drawing (a hidden kind in `--text-quiet`, struck
  through); the tier names in `--type-label-small` capitals in `--text-quiet`; the readout laid over the stage's foot,
  seen only while something is traced; under it one line in `--type-caption`, `--text-quiet` (the app's name in
  `--type-code`) and the folded table's summary in the same;
- **the headline** in `--type-display`, one colour, no underline (`.site-hl` is gone); the line over it in
  `--text-quiet`, its dot inline;
- **the top bar**: "What it shows", "Coverage", the theme button, "Sign in" as a plain `--type-small-strong` link
  (`.site-signin`), and "Request access", the one solid `.site-button-primary`. The Sign in menu (`.site-menu*`) and
  the segmented theme switch in the bar (`.site-theme`) are gone.

**The theme button** (`.theme-cycle`, `src/web/controls.css`; markup `src/web/build/theme-button.ts`, behaviour
`src/web/app/ui/theme-cycle.ts`), in the site's, the app's and the portal's top bars: a `--theme-button-size` square
pill, its icon (`--theme-button-icon`) in `--theme-button-label`, the hover state layer and the focus ring of the other
controls. It holds three icons (a half-filled circle for Auto, a sun, a moon) and shows the one for the current choice
from `data-theme` on `<html>`. Each press steps Auto → Light → Dark, kept as `gv-theme`; its name and tooltip say the
choice and the next ("Theme: Light. Change to Dark"). New component tokens: `--theme-button-size`
(`--control-square`), `--theme-button-icon` (`--icon-small`), `--theme-button-label` (`--text-quiet`). The report and
the viewer keep their segmented switch.

Inside the app or the sample, which hand their theme to the viewer, the viewer hides its own logo and theme switch
(`[data-embedded]` in `viewer.css`): the page's bar already shows them. The sample page hands every later choice to its
open viewer too; on a phone (760 and below), where the button is hidden, the device's setting is shown and the stored
choice kept for a wider window (`site/theme-narrow.js`, Codex BR-23).

Codex review 6 round 3 (2026-12-17) on the graph: its lines take their own tokens, 3:1 or more on the page and on each
wash, light and dark (`--hero-edge-*` from `--graph-edge-*` and the `--web-graph-edge-*` primitives; BR-25); keyboard
focus is its own ring outside the box (`.g-focus`, `--hero-graph-focus`, `-focus-width`, `-focus-gap`), kept at full
strength while the pointer traces another box. The animation's sizes are tokens read by the script (`--hero-motion-*`
for rises, the pulse's length and speed and the finding's strokes; `--site-motion-rise`, `--site-motion-dialog`;
BR-31). From 1100 down, a tablet included, the graph is the phone drawing, at most `--hero-phone-max` wide and centred
(BR-28). The legend counts lines; the table adds each link's evidence and the finding (BR-22, BR-24).

Round 4 (2026-12-17): from 1360 down, a narrow desktop window included, the graph is the phone drawing (BR-40), and
the wide drawing is at least `--hero-graph-min` tall, now `--layout-hero-legible` (the primitive `--web-size-500`; it
was `--layout-map-fill-min`), so its labels are drawn at 11 px or more on a short window too. The app's report screen
has a message line under its bar (`.app-report-message`, `--type-caption`), for what the app has to say about the
report shown (BR-35).

## The owner portal (phase 6, step F)

The portal (`/admin/`, `src/web/admin/admin.css`, docs/architecture.md §9) is served with `primitives.css`,
`meaning.css`, `component.css`, `report.css`, the website's layer and the app's `app.css` before it, as one file (`/admin/admin.css`), with the
fonts beside it (`/admin/fonts/`) and `theme.js`. It reuses the report's top bar (with the theme button), navigation, sections,
tiles, tables, badges, banners and folded detail, the website's line field and quiet text actions (Decline, Remove,
"Rewrite the sign-in list now"), and the app's primary button and message line; its own stylesheet only
spaces them (the message line, the tiles, the tables, the add form, the list of what removal does) and hides its
navigation on a phone. Same rules as the app, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token
it reads defined, layout changes only at 760. It adds no token.

## The website's tokens (2026-12-17)

After the owner's work on Ansam the night before ("search would be just a lower line and some other items will be not
buttons but will be just like text that is less prominent ... tokenize them properly"), the website has its own layer:

- **`web.css`**, the website's tokens, in three blocks in the layers' order: its primitives (`--web-*`: the soft focus
  colour, light and dark; `--web-size-1440`; one quick timing and its easing), its meaning tokens (`--focus-soft`,
  `--control-line`, `--icon-small`, `--layout-page-wide`, `--line-focus`, `--motion-quick`, since D-26
  `--control-square` and `--type-step`, and since D-24 `--layout-feed`) and its component tokens (`--field-*`,
  `--quiet-action-*`, `--control-focus-soft`, `--page-wide-max`, `--step-number-*`, `--feed-max-height`, and since D-28
  `--scan-bar-*` and `--countdown-near-*`, since D-33 `--hero-map-dim` and `--hero-map-shadow`, and since D-34
  `--hero-graph-*` and `--hero-phone-*`), each exactly one meaning token. D-33 also added the primitives
  `--web-opacity-22` and `--web-size-minus-24` and the meaning tokens `--opacity-dim` and `--elev-float`; D-34's are
  listed under "The public site".
- **`src/web/controls.css`**, the parts every page shares, from those tokens only:
  - **the line field** (`.line-field`, `.line-label`, `.line-box`, `.line-input`, `.line-icon`): the label above, a
    bottom line in `--field-line` (`--outline`, 3:1 on the page, a card and the quiet ground) and no box; hovered, the
    line turns `--text`; focused, it takes `--focus-ring` and a second pixel (`--line-focus`), the label and the icon
    the accent. An icon may sit at the line's start (the link, the token, the email), hidden from screen readers;
  - **the calm select** (`.line-select` around a `select.line-input`): the same line, the browser's arrow replaced by a
    small caret; `.line-compact` for a select in a bar;
  - **the quiet text action** (`.quiet-action`): a secondary action as text in `--text-quiet`, no border, no
    background, `--text` and the hover tint on hover; on a `<summary>` it carries a caret;
  - **the soft focus ring**: `:focus-visible` outlines in `--focus-soft`, the steel accent softened but still 3:1 or
    more on the page, a card and the quiet ground, light and dark (`test/ui-tokens.test.ts`); keyboard focus only.

Only the app, the public site and the portal load it (`src/web/build/styles.ts`), after `report.css` and before their
own stylesheet. The command line's report and the viewer never do, so the report stays byte for byte the same. A token of the
three layers counts as used when the report or this layer reads it (D-26: `--brand-ground`, `--size-34` and
`--size-13`, which the landing page's step numbers still need after the monogram left the report). The colour change on hover and focus is the one
motion it has (`--motion-quick`), and none for a reader who asks for reduced motion. `test/ui-tokens.test.ts` checks the
blocks (raw values only among the `--web-*` primitives, each block reading only the one below or itself, nothing
defined twice), that every token is used, that `controls.css` follows the app's rules, and the contrast of the new
pairs.

## Fonts

`fonts/`: Geist 600 (display, since D-34; Bricolage Grotesque 700 before it), Figtree 400 and 600 (text), JetBrains
Mono 500 (code), as Latin-subset WOFF2 files, all under the SIL OFL 1.1 (licences beside them). `primitives.css` names
them as `url('fonts/…')`, and the report inlines them as `data:` URLs (`src/node/assets.ts`). The website copies each `fonts/` folder with the
`OFL-*.txt` licences beside the fonts, and its third-party notices (`THIRD-PARTY-NOTICES.txt`) carry them in full
(`src/web/build/legal.ts`). How they were made: `fonts/README.md`.

## Keeping in step with Agorium

Costing-model has `scripts/check-agorium-parity.mjs`, which compares its palette with Agorium's. Port it if this
project should keep following Agorium's palette as it changes.
