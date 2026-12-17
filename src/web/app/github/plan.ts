// The read plan of a commit from its tree (docs/architecture.md §5, §24.6): which files are listed, skipped, read and
// fetched, by the command line's own rules (gather.ts: scope, path rules, left-out folders, rank, caps), and which
// files outside the scope the analysis is known to read. One owner: the scan uses it, and so does the folder screen's
// estimate (Codex SR-13), so "N files, M MB to fetch" is the scan's own plan, each blob counted once. Platform-free,
// and free of the analysis, so the page can use it without loading the parser.
import { categoryOf, MIGRATION_PATH } from "../../../core/analyse/classify.ts";
import {
  byPath, example, excluded, inScope, leftOutFolder, limit, unusable, withinBudget,
  type GatherOptions, type Skipped,
} from "../../../core/analyse/gather.ts";
import type { TreeEntry } from "./tree.ts";

export type ReadPlan = {
  skipped: Skipped[];
  /** The files in the scope, within the file-count cap, in path order. */
  limited: { path: string; oid: string; size: number }[];
  /** Paths of `limited` read within the size caps; the rest are listed as too large. */
  toRead: Set<string>;
  outsideBlobs: Map<string, { oid: string; size: number }>;
  outsideLinks: Set<string>;
  /** Every file in a left-out folder, in the scope or outside it: known to exist, never read (gather.ts `withheld`). */
  withheld: Set<string>;
  /** Of those, the regular files outside the scope: listed in `outside.paths`, read as null. */
  outsideWithheld: Set<string>;
  /** The left-out folders that held files in the scope. */
  leftOutSeen: Set<string>;
  /** The outside files the analysis is known to read, sorted. */
  predicted: string[];
  /** What the scan fetches, by git blob id (each once), with sizes: the read files, then the predicted outside files. */
  fetch: Map<string, number>;
  /** A blob id's first path, for the live feed. */
  names: Map<string, string>;
};

export function planCommit(entries: readonly TreeEntry[], gather: GatherOptions): ReadPlan {
  const skipped: Skipped[] = [];
  const blobs: { path: string; oid: string; size: number }[] = [];
  const outsideBlobs = new Map<string, { oid: string; size: number }>();
  const outsideLinks = new Set<string>();
  const withheld = new Set<string>();
  const outsideWithheld = new Set<string>();
  const leftOutSeen = new Set<string>();
  for (const e of entries) {
    // A left-out folder's files: not listed, not read, not fetched. Each keeps its own path, so the analysis knows it
    // exists unread (an unread migration makes RLS unknown, an import of it isn't unresolved: Codex SR-2, SR-15); those in
    // the scope are counted under
    // `excluded`, shown as the folder (gather.ts).
    const folder = leftOutFolder(e.path, gather);
    if (folder !== null) {
      if (inScope(e.path, gather)) {
        skipped.push({ kind: "excluded", path: e.path, shownAs: folder });
        leftOutSeen.add(folder);
        withheld.add(e.path);
      } else if (e.type === "blob" && !excluded(e.path, gather)) {
        withheld.add(e.path);
        if (e.mode !== "120000") outsideWithheld.add(e.path);
      }
      continue;
    }
    if (!inScope(e.path, gather)) {
      if (e.type === "blob" && !excluded(e.path, gather)) (e.mode === "120000" ? outsideLinks.add(e.path) : outsideBlobs.set(e.path, { oid: e.oid, size: e.size ?? 0 }));
      continue;
    }
    if (unusable({ path: e.path, ok: true })) skipped.push({ kind: "excluded", path: example(e.path) });
    else if (e.mode === "160000") skipped.push({ kind: "excluded", path: e.path }); // submodule
    else if (e.mode === "120000") skipped.push({ kind: "symlink-skipped", path: e.path });
    else if (e.type === "blob") blobs.push({ path: e.path, oid: e.oid, size: e.size ?? 0 });
  }
  blobs.sort(byPath);
  const limited = limit(blobs, gather, skipped);
  const toRead = withinBudget(limited, gather);

  // Each blob once, then the outside files the analysis is known to read (the manifests and configs above the scope,
  // the migrations); any others it asks for are fetched when it does.
  const fetch = new Map<string, number>();
  const names = new Map<string, string>();
  for (const w of limited) if (toRead.has(w.path)) {
    fetch.set(w.oid, w.size);
    if (!names.has(w.oid)) names.set(w.oid, w.path);
  }
  const predicted = [...outsideBlobs.keys()].filter((p) => needsOutside(p, gather.scope)).sort();
  for (const p of predicted) {
    const o = outsideBlobs.get(p)!;
    if (o.size <= gather.maxFileBytes && !fetch.has(o.oid)) {
      fetch.set(o.oid, o.size);
      if (!names.has(o.oid)) names.set(o.oid, p);
    }
  }
  return { skipped, limited, toRead, outsideBlobs, outsideLinks, withheld, outsideWithheld, leftOutSeen, predicted, fetch, names };
}

/** Outside files the analysis reads: manifests and configs in the folders above the scope, and the migrations. */
function needsOutside(path: string, scope: string): boolean {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  const above = dir === "." || scope.startsWith(dir + "/");
  const category = categoryOf(path, null);
  if (above && (category === "config" || path.endsWith("package.json"))) return true;
  return MIGRATION_PATH.test(path) && (category === "source" || category === "generated");
}

/**
 * Requests for `n` files with room for retries: 2% and 2 more. One owner (Codex BR-8): the scan reserves this for each
 * commit's own files, and the page's estimate counts the same.
 */
export const withRetries = (n: number) => n + Math.ceil(n / 50) + 2;

/** What each commit of a job fetches itself: its plan less the blobs an earlier commit fetches first (oldest first). */
export function ownFetches(plans: readonly ReadonlyMap<string, number>[]): number[] {
  const seen = new Set<string>();
  return plans.map((plan) => {
    const own = [...plan.keys()].filter((oid) => !seen.has(oid)).length;
    for (const oid of plan.keys()) seen.add(oid);
    return own;
  });
}

/** A path's top folder ("src/"), or "" for a file at the top level: the live feed's rows (D-28) and the folder list's. */
export function folderOf(path: string): string {
  const cut = path.indexOf("/");
  return cut === -1 ? "" : path.slice(0, cut + 1);
}

/**
 * The files a job fetches in each top folder ("" for the top level): each blob once across its commits (oldest first),
 * under the path it is fetched by, as the live feed names it (D-28). One owner: the folder screen counts from its
 * listing, and the worker from the trees it read and checked (Codex review 6 round 2, BR-14).
 */
export function fetchesByFolder(plans: readonly { fetch: ReadonlyMap<string, number>; names: ReadonlyMap<string, string> }[]): Map<string, number> {
  const seen = new Set<string>();
  const totals = new Map<string, number>();
  for (const plan of plans) for (const oid of plan.fetch.keys()) {
    if (seen.has(oid)) continue;
    seen.add(oid);
    const top = folderOf(plan.names.get(oid) ?? "");
    totals.set(top, (totals.get(top) ?? 0) + 1);
  }
  return totals;
}
