// The report pages as the command line writes them: the core's renderers (src/report/draw-*.ts), given the assets
// read from disk (assets.ts) and the map's geometry from the design tokens (src/report/map.ts).
import type { Comparison } from "../core/compare/compare.ts";
import type { Snapshot } from "../core/schema.ts";
import type { PageAssets } from "../report/shell.ts";
import { renderReport as renderReportWith, type ReportAssets } from "../report/draw-report.ts";
import { renderCompare as renderCompareWith } from "../report/draw-compare.ts";
import { mapGeometry } from "../report/map.ts";
import { buildAssets } from "./assets.ts";

let page: PageAssets | null = null;
let report: ReportAssets | null = null;
const pageAssets = () => (page ??= buildAssets());

/** The assets the report needs, read once. */
export function reportAssets(): ReportAssets {
  return (report ??= { page: pageAssets(), map: mapGeometry() });
}

export function renderReport(s: Snapshot): string {
  return renderReportWith(s, reportAssets());
}

export function renderCompare(c: Comparison): string {
  return renderCompareWith(c, pageAssets());
}
