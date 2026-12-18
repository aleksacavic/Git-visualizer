// The map's geometry, read from the design tokens (D-9): the core's map renderer (draw-map.ts, platform-free) takes
// it as input, and the command line prepares it here from the tokens on disk. Also the rest of draw-map.ts, with
// this geometry as renderMap's default, as before the core split (docs/architecture.md §4).
import type { Html } from "./html.ts";
import { renderMap as renderWith, type MapGeometry, type MapModel } from "./draw-map.ts";
import { resolveTokens, tokenPx } from "../node/assets.ts";

export * from "./draw-map.ts";

/** The map's sizes, in the SVG's own units, from the `--map-*` component tokens. */
export function mapGeometry(tokens: Map<string, string> = resolveTokens()): MapGeometry {
  const px = (name: string) => tokenPx(tokens, `--map-${name}`);
  return {
    column: px("column-width"), gapX: px("column-gap"), node: px("row-height"), gapY: px("row-gap"), head: px("head-height"),
    line: px("line-height"), pad: px("pad"), inset: px("node-inset"), radius: px("node-radius"), countPad: px("count-pad"),
    arrow: px("arrow-size"),
  };
}

let geometry: MapGeometry | null = null;

export function renderMap(m: MapModel, g: MapGeometry = (geometry ??= mapGeometry())): Html {
  return renderWith(m, g);
}
