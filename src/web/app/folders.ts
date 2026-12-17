// The folder screen's data (docs/architecture.md §24.6, D-24): after Pick, the page reads each chosen commit's tree
// itself (one request each, through the same request layer: only api.github.com, no redirects, the token only in
// Authorization), lists the top folders and their sub-folders with file counts and sizes, and estimates what the scan
// will fetch with the scan's own read plan (github/plan.ts, Codex SR-13). The tree read here is only for display: the
// scan reads and checks the tree again, so a stale or forged list can change only what is asked for, not what is
// analysed. Nothing from it is sent anywhere. Platform-free, and free of the analysis (no parser on the page).
import { CODE_LANGS, categoryOf, languageOf, MIGRATION_PATH } from "../../core/analyse/classify.ts";
import { GATHER_DEFAULTS, LEFT_OUT_MAX, OUTPUT_DIR, type GatherOptions } from "../../core/analyse/gather.ts";
import { isRepoPath } from "../../core/schema.ts";
import { Client, REAL_CLOCK, type FetchLike, type Rate } from "./github/client.ts";
import { GitHubError } from "./github/errors.ts";
import { LIMITS } from "./github/limits.ts";
import { ownFetches, planCommit, withRetries } from "./github/plan.ts";
import { isObject, type TreeEntry } from "./github/tree.ts";

export { LEFT_OUT_MAX };

/** One commit's listing: every entry, or, when GitHub cut the listing short, only the top folders' names. */
export type Listing = { entries: TreeEntry[] | null; topFolders: string[]; rate: Rate };

const OID = /^[0-9a-f]{40}$/;
const unexpected = () => new GitHubError("unexpected", "GitHub sent a file list in a shape UnderGit doesn't recognise.");

export type ReadOptions = { owner: string; repo: string; commit: string; token: string | null; fetch: FetchLike; signal?: AbortSignal | undefined };

/** A commit's tree, recursive (one request); if GitHub truncates it, the top level only (one more). */
export async function readListing(o: ReadOptions): Promise<Listing> {
  if (!OID.test(o.commit)) throw new GitHubError("input", "That isn't a commit id.");
  const client = new Client({ fetch: o.fetch, token: o.token, limits: LIMITS, clock: REAL_CLOCK, signal: o.signal });
  const base = `/repos/${o.owner}/${o.repo}/git/trees/${o.commit}`;
  const j = await client.json(`${base}?recursive=1`, LIMITS.metadataBytes);
  if (!isObject(j) || !Array.isArray(j["tree"])) throw unexpected();
  if (j["truncated"] === true) {
    const top = await client.json(base, LIMITS.metadataBytes);
    if (!isObject(top) || !Array.isArray(top["tree"])) throw unexpected();
    const topFolders = top["tree"].filter((e) => isObject(e) && e["type"] === "tree" && typeof e["path"] === "string" && isRepoPath(e["path"]) && !e["path"].includes("/"))
      .map((e) => `${(e as { path: string }).path}/`).sort();
    return { entries: null, topFolders, rate: { ...client.rate } };
  }
  const entries: TreeEntry[] = [];
  for (const e of j["tree"]) {
    if (!isObject(e) || typeof e["path"] !== "string" || !isRepoPath(e["path"]) || typeof e["mode"] !== "string" || typeof e["sha"] !== "string" || !OID.test(e["sha"])) continue;
    if (e["type"] !== "blob" && e["type"] !== "commit") continue; // folders come from the paths
    const size = typeof e["size"] === "number" && Number.isSafeInteger(e["size"]) && e["size"] >= 0 ? e["size"] : null;
    entries.push({ path: e["path"], mode: e["mode"], type: e["type"], oid: e["sha"], size: e["type"] === "blob" ? size : null });
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const topFolders = [...new Set(entries.filter((e) => e.path.includes("/")).map((e) => e.path.slice(0, e.path.indexOf("/") + 1)))].sort();
  return { entries, topFolders, rate: { ...client.rate } };
}

/** What a folder holds, as a few words from the core's own rules. */
export type Note = "migrations" | "code" | "config" | "not analysed: only counted";

export type Folder = {
  /** The folder's path, ending in "/". */
  path: string;
  /** Regular files under it, at any depth (null when the listing was cut short). */
  files: number | null;
  bytes: number | null;
  note: Note | null;
  /** What leaving it out costs the report. */
  holds: { migrations: boolean; packageJson: boolean; tsconfig: boolean };
  children: Folder[];
};

export type FolderList = { folders: Folder[]; rootFiles: number | null; rootBytes: number | null; sizesKnown: boolean };

const regular = (e: TreeEntry) => e.type === "blob" && e.mode !== "120000";

/** The top folders and, under each, its sub-folders; for a comparison the union of both commits (a path counted once). */
export function folderList(listings: readonly Listing[]): FolderList {
  if (listings.some((l) => l.entries === null)) {
    const tops = [...new Set(listings.flatMap((l) => l.topFolders))].sort();
    return { folders: tops.map((path) => ({ path, files: null, bytes: null, note: null, holds: { migrations: false, packageJson: false, tsconfig: false }, children: [] })), rootFiles: null, rootBytes: null, sizesKnown: false };
  }
  const files = new Map<string, number>();
  for (const l of listings) for (const e of l.entries!) if (regular(e) && !e.path.startsWith(OUTPUT_DIR + "/")) files.set(e.path, e.size ?? 0);
  const under = (prefix: string) => [...files].filter(([p]) => p.startsWith(prefix));
  const make = (path: string, depth: number): Folder => {
    const inside = under(path);
    const paths = inside.map(([p]) => p);
    const name = (p: string) => p.slice(p.lastIndexOf("/") + 1);
    const holds = {
      migrations: paths.some((p) => MIGRATION_PATH.test(p)),
      packageJson: paths.some((p) => name(p) === "package.json"),
      tsconfig: paths.some((p) => /^(tsconfig|jsconfig)(\..+)?\.json$/.test(name(p))),
    };
    const note: Note = holds.migrations ? "migrations"
      : paths.some((p) => CODE_LANGS.has(languageOf(p))) ? "code"
      : paths.some((p) => categoryOf(p, null) === "config") ? "config"
      : "not analysed: only counted";
    const subs = depth === 0 ? [...new Set(paths.map((p) => p.slice(path.length)).filter((r) => r.includes("/")).map((r) => path + r.slice(0, r.indexOf("/") + 1)))].sort() : [];
    return { path, files: inside.length, bytes: inside.reduce((n, [, s]) => n + s, 0), note, holds, children: subs.map((s) => make(s, depth + 1)) };
  };
  const tops = [...new Set([...files.keys()].filter((p) => p.includes("/")).map((p) => p.slice(0, p.indexOf("/") + 1)))].sort();
  const root = [...files].filter(([p]) => !p.includes("/"));
  return { folders: tops.map((t) => make(t, 0)), rootFiles: root.length, rootBytes: root.reduce((n, [, s]) => n + s, 0), sizesKnown: true };
}

/** The unticked folders as the scan's `leftOut`: a folder under another unticked one is covered by it; sorted. */
export function leftOutOf(unticked: Iterable<string>): string[] {
  const all = [...new Set(unticked)].sort();
  return all.filter((f) => !all.some((p) => p !== f && f.startsWith(p)));
}

/** One line for each left-out folder whose absence leaves part of the report incomplete. */
export function leftOutWarnings(list: FolderList, leftOut: readonly string[]): string[] {
  const byPath = new Map<string, Folder>();
  for (const f of list.folders) {
    byPath.set(f.path, f);
    for (const c of f.children) byPath.set(c.path, c);
  }
  const out: string[] = [];
  for (const path of leftOut) {
    const f = byPath.get(path);
    if (!f) continue;
    if (f.holds.migrations) out.push(`${path}: the database section will mark the tables these migrations change as unknown.`);
    if (f.holds.packageJson) out.push(`${path}: its package.json files won't be read, so their dependencies and workspaces won't show.`);
    if (f.holds.tsconfig) out.push(`${path}: its tsconfig files won't be read, so imports that depend on them may not resolve.`);
  }
  return out;
}

export type Estimate = {
  /** Distinct files (git blob ids) the scan's read plan fetches, for a comparison the union of both commits. */
  files: number;
  bytes: number;
  /** About this many GitHub requests: each commit's own files with room for retries, as the scan reserves them, plus each commit's metadata. */
  requests: number;
  /** About this long at the paced rate. */
  seconds: number;
  /** Whether that fits what GitHub said is left of the hour; null when it didn't say. */
  fits: boolean | null;
  remaining: number | null;
  resetAt: number | null;
  /** Without a token, whether the scan needs more than the anonymous cap (LIMITS.anonymousRequests). */
  needsToken: boolean;
};

/** The repository, the first history page and the tree, for each commit; the identity walk may take more. */
const PER_COMMIT = 3;

/** What the scan will fetch with these folders left out, by the scan's own read plan; null when the listing was cut. */
export function estimate(listings: readonly Listing[], leftOut: readonly string[], token = true): Estimate | null {
  if (listings.some((l) => l.entries === null)) return null;
  const gather: GatherOptions = { scope: ".", excludePrefixes: [OUTPUT_DIR + "/"], leftOut: [...leftOut], ...GATHER_DEFAULTS };
  const plans = listings.map((l) => planCommit(l.entries!, gather).fetch);
  const union = new Map<string, number>();
  for (const plan of plans) for (const [oid, size] of plan) union.set(oid, size);
  const files = union.size;
  const bytes = [...union.values()].reduce((n, s) => n + s, 0);
  const requests = ownFetches(plans).reduce((n, own) => n + withRetries(own), 0) + PER_COMMIT * listings.length; // Codex BR-8
  // The lowest count GitHub gave in the current window (the last listing's, normally).
  const rates = listings.map((l) => l.rate).filter((r) => r.remaining !== null);
  const remaining = rates.length ? Math.min(...rates.map((r) => r.remaining!)) : null;
  const resetAt = rates.length ? rates[rates.length - 1]!.resetAt : null;
  return { files, bytes, requests, seconds: Math.ceil(requests / LIMITS.perSecond), fits: remaining === null ? null : requests <= remaining, remaining, resetAt,
    needsToken: !token && requests > LIMITS.anonymousRequests };
}

/** A size as people read it: "820 KB", "38.2 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** A duration as people read it: "45 seconds", "3 minutes 20 seconds". */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m} minute${m === 1 ? "" : "s"}${r ? ` ${r} second${r === 1 ? "" : "s"}` : ""}`;
}

/** Whether the left-out list can be scanned: at most LEFT_OUT_MAX. */
export const tooManyLeftOut = (leftOut: readonly string[]) => leftOut.length > LEFT_OUT_MAX;
