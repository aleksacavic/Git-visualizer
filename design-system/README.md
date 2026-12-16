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

Rules carried over from Costing-model (`docs/UI-SYSTEM.md` §13 there):

- Screens never use a raw colour, size, timing, easing or font, and never read a primitive.
- A component token is defined by exactly one meaning token.
- Dark mode is written once: `theme.js` sets `data-scheme` on `<html>` before first paint, and the palette switches on that alone.
- Every token that is defined is used, and every token that is read is defined.

`theme.js` is Costing-model's, with its storage keys renamed (`gv-theme`, `gv-accent`) and its global renamed to `window.gvTheme`.

## Status: copied unchanged, not yet adapted

The three CSS files are **byte-for-byte Costing-model's**, so they still contain tokens that only the costing tool needs, for example:

- table column widths (`--layout-colw-*`) and number-field widths (`--layout-num-*`);
- the graphite cost layers (`--ly-*`, `--data-layer-*`, `--chart-layer-*`);
- the Analysis Board (`--board-*`).

They are pruned **when the viewer exists**, using Costing-model's own rule that every token must be used: port its
`test/ui-tokens.test.ts` and delete whatever the viewer doesn't read. Pruning by eye before any screen exists would be guesswork.

Planned additions, as new tokens defined in the same layers rather than edits to the Agorium values:

- a **presentation scale**: display sizes for slides and hero numbers, since Courtyard's largest title is 26px;
- a **dark-first presentation theme**, if the viewer wants one;
- **graph tokens**: node, edge and lane colours drawn from the validated `--viz-1…5` chart hues.

## Fonts

`fonts/`: Bricolage Grotesque (display), Figtree (text), JetBrains Mono (code), all under the SIL OFL 1.1 (licences
beside them). `primitives.css` loads them from `/ds/fonts/…`. A self-contained offline HTML report will need them
inlined, or switched to the smaller `.woff2` cuts that Ansam serves.

## Keeping in step with Agorium

Costing-model has `scripts/check-agorium-parity.mjs`, which compares its palette with Agorium's. Port it if this
project should keep following Agorium's palette as it changes.
