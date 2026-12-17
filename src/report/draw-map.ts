// The layered map (spec §7): its model (draw-map-model.ts) and its drawing (draw-map-svg.ts), imported from here.
// Platform-free.
export * from "./draw-map-model.ts";
export { DETAIL_CHAR, DIGIT_WIDTH, LABEL_CHAR, mapButtons, renderMap, renderMapTable, type MapGeometry } from "./draw-map-svg.ts";
