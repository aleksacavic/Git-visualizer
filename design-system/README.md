# Design system: token layer

Adopted from **Costing-model** (`aleksacavic/Costing-model`, `design-system/` at `242529f`, 2026-12-14), which is the
plain-CSS build of **Agorium's** design system (theme Courtyard, palette Brand Board). Owner decision 2026-12-16: see
`docs/02-review-round-1-synthesis.md`, decision D6.

## Three layers, each reading only the one below

| Layer | File | Holds | Read by |
|---|---|---|---|
| Primitives | `primitives.css` | Raw values only: the Brand Board palette (`--bb-*`, light; dark under `data-scheme="dark"`), accent candidates (`--swatch-*`), chart hues (`--viz-*`), fonts | `meaning.css` only |
| Meaning | `meaning.css` | What a value is for: colour roles (`--page`, `--text`, `--accent`…), type, space, radius, controls, elevation, motion, layers | components and screens |
| Component | `component.css` | What each part uses (`--button-*`, `--field-*`, `--chart-*`…), each defined by one meaning token | screens |

Rules carried over from Costing-model (`docs/UI-SYSTEM.md` §13 there), checked by `test/ui-tokens.test.ts` (ported from
Costing-model's test of the same name):

- The report's stylesheet (`src/report/report.css`) never uses a raw colour, size, timing, easing or font, and never
  reads a primitive. Raw colours live in `primitives.css` only.
- A component token is defined by exactly one meaning token, and the report uses every one.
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

## Fonts

`fonts/`: Bricolage Grotesque 700 (display), Figtree 400 and 600 (text), JetBrains Mono 500 (code), as Latin-subset
WOFF2 files, all under the SIL OFL 1.1 (licences beside them). `primitives.css` names them as `url('fonts/…')`, and the
report inlines them as `data:` URLs (`src/report/page.ts`). How they were made: `fonts/README.md`.

## Keeping in step with Agorium

Costing-model has `scripts/check-agorium-parity.mjs`, which compares its palette with Agorium's. Port it if this
project should keep following Agorium's palette as it changes.
