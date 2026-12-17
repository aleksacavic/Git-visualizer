# Design system: token layer

Adopted from **Costing-model** (`aleksacavic/Costing-model`, `design-system/` at `242529f`, 2026-12-14), which is the
plain-CSS build of **Agorium's** design system (theme Courtyard, palette Brand Board). Owner decision 2026-12-16: see
`docs/02-review-round-1-synthesis.md`, decision D6.

## Three layers, each reading only the one below

| Layer | File | Holds | Read by |
|---|---|---|---|
| Primitives | `primitives.css` | Raw values only, and every raw value (D-9): the Brand Board palette roles the report uses (`--bb-*`, light; dark under `data-scheme="dark"`), the one accent (`--swatch-steel`), chart hues (`--viz-1…3`), sizes (`--size-*`, named by their px value), line heights (`--leading-*`), weights (`--weight-*`), letter spacing (`--em-*`), the font stacks (`--family-*`) and the four fonts | `meaning.css` only |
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
- Dark mode is written once: `theme.js` sets `data-scheme` on `<html>` before first paint, and the palette switches on
  that alone. The layout changes at two widths only: 760 (a phone) and 1100.

`theme.js` is Costing-model's, with its storage key renamed (`gv-theme`), its global renamed to `window.gvTheme`, and
the accent choice removed: the report has one accent, steel.

## Status: pruned to what the report uses (phase 4)

The palette values are Agorium's, unchanged, but only the roles the report uses are kept. Costing-model's own parts
(table widths, cost layers, the Analysis Board, the other accents, chart hues 4 and 5) are gone. Added, as new tokens
in the same layers (marked `[gv]` in `meaning.css`):

- a **presentation scale**: `--type-display` (44px) for the report's title and `--type-lead` for its summary;
- the report's own layout sizes (`--layout-*`) and `--line-width-chart`;
- **map tokens** (`--map-*` in `component.css`): boxes and one categorical hue per kind of arrow, from the validated
  `--viz-1…3` chart hues in their fixed order.

## The website's viewer (phase 6, step C)

The viewer (`src/web/viewer/viewer.css`, docs/architecture.md §7) draws its own parts (tabs, search, the large-file
slider, folding sections, the map's tools and highlight, a page per thing, "Copy as a prompt", the line naming the
source and the notices) on top of `src/report/report.css`, under the same rules: tokens only, no primitive, every token
it reads defined, layout changes at 760 and 1100 only (`test/ui-tokens.test.ts`). It adds no token: it reads meaning and
component tokens that already exist. Its build inlines the same three layers, `report.css` and `viewer.css`, with the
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

## The website's app (phase 6, step D)

The app page (`src/web/app/app.css`, docs/architecture.md §6) is served with `primitives.css`, `meaning.css`,
`component.css` and `report.css` before it, as one file (`/app/app.css`); it reuses the report's top bar, theme switch,
sections, cards, banners and folded detail, and draws its own parts on top: form fields, buttons (a filled primary
one on `--accent-text`), the commit and saved-scan lists, the progress line, the 50-scan question (a panel over the
window), the "access removed" notice, and the report screen (a bar, then the viewer's frame filling the window below
the top bar). Same rules as the viewer, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token it
reads defined, layout changes at 760 and 1100 only. It adds no token. Its fonts are the design system's files, served
beside the stylesheet (`/app/fonts/`), since the page's CSP allows fonts from the site only.

Since D-24 the app also has the folder screen and the live feed, both from the existing parts. The folder list is the
commit list's items (`.app-item`, `.app-tick`, `.app-item-title`, `.app-item-sub`) with a nested list for the folders
one level down (`.app-item .app-list`, a nested item without its own shadow); in `.app-folders` an item's tick sits at
the top, beside its own name, not centred on its open sub-folders. The estimate is the progress line, the warnings are
`.note`, and the time limit is the app's existing select (`.app-input`, unchanged). The feed (`.app-feed`) is a
scrolling list in the code type, at most as tall as `--layout-cell-note` (borrowed: no new token, since a token in
`meaning.css` would change every report golden, which inlines it); each line is a state word (`.app-feed-state`,
fetching, done or skipped, in the quiet colour; a skipped path is quiet too) and the path (`.app-feed-path`), which
wraps.

## The public site (phase 6, step E)

The landing page, privacy, terms, the sample and the server's few pages (`site/site.css`, docs/architecture.md §9) are
served with `primitives.css`, `meaning.css`, `component.css` and `report.css` before it, as one file
(`/site/site.css`), with the fonts beside it (`/site/fonts/`) and `theme.js` (`/site/theme.js`). They reuse the report's
top bar, sections, cards and notes, and draw their own parts on top: the site's links in the bar, a large title, the
request form (its honeypot field hidden), buttons, and the sample's frame filling the window below the bar. Same rules
as the app, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token it reads defined, layout
changes at 760 and 1100 only.

The landing page (redone 2026-12-17, D-23, after the owner's PreCon Intelligence) adds, from existing tokens:

- **the top bar's menu**: "Sign in" (a primary `.site-button`, with a small caret) opening `.site-menu-panel`, a
  `--panel-background` panel with a hairline and a `--shadow-strong` shadow, holding two `.site-menu-item`s (a
  `--type-small-strong` name over a `--type-caption` line in `--text-quiet`); the report's theme switch (`.segmented`)
  beside it, hidden on a phone, where the device's setting is followed (the same `gv-theme` key as the app);
- **the first screen**: an eyebrow with a pulsing `--success` dot, the title, its second half in
  `--accent-text` underlined in `--brand-you` (the monogram's amber), the lead in `--type-lead`, large buttons,
  three counters in `--type-figure`, two soft blurred shapes (`--info-quiet`, `--warn-quiet`) behind it, and the
  example scan: a `--panel-background` window, slightly tilted, whose rows carry a language badge
  (TypeScript `--info`, JavaScript `--warn`, SQL `--success`, on their quiet backgrounds) and which turns into a
  report of tiles, the TypeScript share bar (`--share-*`) and the report's own badges;
- **sections**: titles in `--type-display` (`--type-title` on a phone), the report tour (tabs styled like the theme
  switch, then a panel in a `--radius-card` card), steps numbered in the monogram's colours, coverage cards with a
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

Inside the app or the sample, which hand their theme to the viewer, the viewer hides its own logo and theme switch
(`[data-embedded]` in `viewer.css`): the page's bar already shows them.

## The owner portal (phase 6, step F)

The portal (`/admin/`, `src/web/admin/admin.css`, docs/architecture.md §9) is served with `primitives.css`,
`meaning.css`, `component.css`, `report.css` and the app's `app.css` before it, as one file (`/admin/admin.css`), with the
fonts beside it (`/admin/fonts/`) and `theme.js`. It reuses the report's top bar, navigation, theme switch, sections,
tiles, tables, badges, banners and folded detail, and the app's fields, buttons and message line; its own stylesheet only
spaces them (the message line, the tiles, the tables, the add form, the list of what removal does) and hides its
navigation on a phone. Same rules as the app, checked by `test/ui-tokens.test.ts`: tokens only, no primitive, every token
it reads defined, layout changes only at 760. It adds no token.

## Fonts

`fonts/`: Bricolage Grotesque 700 (display), Figtree 400 and 600 (text), JetBrains Mono 500 (code), as Latin-subset
WOFF2 files, all under the SIL OFL 1.1 (licences beside them). `primitives.css` names them as `url('fonts/…')`, and the
report inlines them as `data:` URLs (`src/node/assets.ts`). The website copies each `fonts/` folder with the
`OFL-*.txt` licences beside the fonts, and its third-party notices (`THIRD-PARTY-NOTICES.txt`) carry them in full
(`src/web/build/legal.ts`). How they were made: `fonts/README.md`.

## Keeping in step with Agorium

Costing-model has `scripts/check-agorium-parity.mjs`, which compares its palette with Agorium's. Port it if this
project should keep following Agorium's palette as it changes.
