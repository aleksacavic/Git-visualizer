// The one owner of the inventory's numbers (spec §4, "Inventory and metrics"). Derived from the inventory on demand,
// never stored in the snapshot, so a report and a comparison can't disagree with it.
import type { Category, FileEntry } from "../schema.ts";
import { Category as CategoryEnum } from "../schema.ts";
import { JS_LANGS, TS_LANGS } from "./classify.ts";

export type Metrics = {
  files: number;
  lines: number;
  byCategory: Record<Category, { files: number; lines: number }>;
  conversion: {
    /** Application source files: category "source", language ts/tsx or js/jsx (.d.ts excluded by language). */
    tsFiles: number;
    jsFiles: number;
    tsLines: number;
    jsLines: number;
    /** Percentages with one decimal, or null when there is no TS/JS application source at all. */
    tsShareOfFiles: number | null;
    tsShareOfLines: number | null;
    /** Eligible files whose lines were not counted (too large or unreadable): they count as files, not lines. */
    uncountedFiles: number;
    jsRemaining: string[];
  };
};

const pct = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

export function isConversionEligible(f: FileEntry): boolean {
  return f.category === "source" && (TS_LANGS.has(f.language) || JS_LANGS.has(f.language));
}

export function computeMetrics(inventory: FileEntry[]): Metrics {
  const byCategory = Object.fromEntries(CategoryEnum.options.map((c) => [c, { files: 0, lines: 0 }])) as Metrics["byCategory"];
  let lines = 0;
  let tsFiles = 0, jsFiles = 0, tsLines = 0, jsLines = 0, uncountedFiles = 0;
  const jsRemaining: string[] = [];
  for (const f of inventory) {
    byCategory[f.category].files++;
    byCategory[f.category].lines += f.lines;
    lines += f.lines;
    if (!isConversionEligible(f)) continue;
    const counted = f.status === "ok" || f.status === "unparsed";
    if (!counted) uncountedFiles++;
    if (TS_LANGS.has(f.language)) {
      tsFiles++;
      if (counted) tsLines += f.lines;
    } else {
      jsFiles++;
      if (counted) jsLines += f.lines;
      jsRemaining.push(f.path);
    }
  }
  return {
    files: inventory.length,
    lines,
    byCategory,
    conversion: {
      tsFiles, jsFiles, tsLines, jsLines,
      tsShareOfFiles: pct(tsFiles, tsFiles + jsFiles),
      tsShareOfLines: pct(tsLines, tsLines + jsLines),
      uncountedFiles,
      jsRemaining: jsRemaining.sort(),
    },
  };
}
