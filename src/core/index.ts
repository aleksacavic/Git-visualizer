// The core: the analysis, the comparison and the report renderers, platform-free (docs/architecture.md §4). No
// node:* import and no DOM, which test/core-boundary.test.ts checks for every module this one reaches. The command
// line (src/node/) and the website both use it; the browser loads it as one bundle (test/core-worker.test.ts).
export { analyse, checkScope, DEFAULTS, type ScanConfig, type SourceInputs } from "./analyse/analyse.ts";
export {
  byPath, example, excluded, inScope, limit, normaliseScope, NO_OUTSIDE, OUTPUT_DIR, outsideFrom, unusable, withinBudget,
  type GatherOptions, type Gathered, type GatheredFile, type Outside, type Skipped,
} from "./analyse/gather.ts";
export { blobId, countLines, isBinary } from "./analyse/content.ts";
export { computeMetrics, type Metrics } from "./analyse/metrics.ts";
export { compareSnapshots, compatibilityOf, type Comparison, type Compatibility } from "./compare/compare.ts";
export { Snapshot } from "./schema.ts";
export { renderReport, type ReportAssets } from "../report/draw-report.ts";
export { renderCompare } from "../report/draw-compare.ts";
export { buildMap, renderMap, type MapGeometry, type MapModel } from "../report/draw-map.ts";
export type { PageAssets } from "../report/shell.ts";
export { decodeText } from "./text.ts";
export { sha1Hex, sha256Hex } from "./hash.ts";
export { ts } from "./ts.ts";
export { ANALYSER_VERSION, RULESET_VERSION, SCHEMA_VERSION } from "../version.ts";
