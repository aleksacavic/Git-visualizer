// report.html for the command line: the core's report renderer (draw-report.ts, platform-free, takes its assets as
// input) given the assets read from disk (src/node/render.ts). `renderReport(snapshot)`, as before the core split.
export type { ReportAssets } from "./draw-report.ts";
export { renderReport } from "../node/render.ts";
