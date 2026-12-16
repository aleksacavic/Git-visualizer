// The browser's source: a commit of a GitHub repository, gathered through GitHub's REST API into the core's Gathered
// input, then analysed by the core (docs/architecture.md §5). Platform-free: `fetch` and the clock are given, so it
// runs in the scan worker and, against a fake GitHub, in Node's tests.
//
// Git's objects are the truth (AR-2): one commit id for the whole scan; the tree rebuilt and checked against the
// commit's tree id (tree.ts); each file's bytes checked against its git blob id; the read plan the command line's
// (gather.ts: scope, path rules, rank, caps). Files come one by one from the blob route, 6 at a time: the archive
// doesn't work from a browser (step A0), so it is not used. The result matches the command line's commit snapshot
// byte for byte, apart from `source.repoName` and `source.scannedAt`, and `repoId` past the identity budget (AR-4).
import { analyse, DEFAULTS, type ScanConfig, type SourceInputs } from "../../core/analyse/analyse.ts";
import { blobId } from "../../core/analyse/content.ts";
import { categoryOf } from "../../core/analyse/classify.ts";
import {
  byPath, example, excluded, inScope, limit, normaliseScope, OUTPUT_DIR, unusable, withinBudget,
  type GatheredFile, type Gathered, type GatherOptions, type Skipped,
} from "../../core/analyse/gather.ts";
import { MIGRATION_PATH } from "../../core/analyse/supabase-facts.ts";
import type { Snapshot } from "../../core/schema.ts";
import { decodeBase64Url } from "../../core/text.ts";
import { Client, REAL_CLOCK, type Clock, type FetchLike, type Rate } from "./github/client.ts";
import { GitHubError, limitError } from "./github/errors.ts";
import { History, resolveCommit, type HistoryCache } from "./github/history.ts";
import { blobAnswerCap, LIMITS, type Limits } from "./github/limits.ts";
import { isObject, readTree } from "./github/tree.ts";

export { ERROR_KINDS, GitHubError, type ErrorKind } from "./github/errors.ts";
export { LIMITS, type Limits } from "./github/limits.ts";
export type { Clock, FetchLike, HistoryCache, Rate };

export type GitHubScanOptions = {
  owner: string;
  repo: string;
  /** A branch, tag or commit; the repository's default branch when absent. */
  ref?: string | undefined;
  /** The visitor's token, or none (a public repository, within the anonymous allowance). */
  token?: string | null | undefined;
  scope?: string | undefined;
  config?: Partial<ScanConfig> | undefined;
  fetch: FetchLike;
  signal?: AbortSignal | undefined;
  clock?: Clock | undefined;
  limits?: Partial<Limits> | undefined;
  /** The scan's time, for `scannedAt`. */
  now?: (() => Date) | undefined;
  /**
   * Requests to keep in hand for what comes after this scan (a comparison's second scan): a number, or a function of
   * this scan's own planned file requests, for a second scan expected to be about as large.
   */
  reserveRequests?: number | ((planned: number) => number) | undefined;
  /** History pages kept in memory between two scans of one page's work (§5); never stored. */
  history?: HistoryCache | undefined;
  /** Progress: counts only, never a name or a path. */
  onProgress?: ((p: Progress) => void) | undefined;
};

export type Progress = { phase: "repository" | "tree" | "history" | "files" | "analysis"; done: number; total: number };

/** What the browser keeps next to a scan, outside the snapshot. */
export type GitHubMeta = {
  fullName: string;
  /** GitHub's numeric id, for grouping saved scans; never the snapshot's repoId. */
  githubRepoId: number;
  commitSha: string;
  /** Why `repoId` is null: the first-parent walk passed its fixed budget. */
  repoIdReason: "history-too-long" | null;
  requests: number;
  bytes: number;
  rate: Rate;
};

export type GitHubGathered = {
  gathered: Gathered;
  source: SourceInputs;
  meta: () => GitHubMeta;
  /** Whether an outside file's bytes (or its absence) are known. */
  resolved: (path: string) => boolean;
  /** Fetches outside files the analysis asked for (synchronous reads must have their bytes first). */
  fetchOutside: (paths: string[]) => Promise<void>;
  check: () => void;
};

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const MAX_ROUNDS = 16;

/** Scans one commit of a GitHub repository: the snapshot, and the metadata the browser keeps beside it. */
export async function scanGitHub(opts: GitHubScanOptions): Promise<{ snapshot: Snapshot; meta: GitHubMeta }> {
  const g = await gatherGitHub(opts);
  for (let round = 0; ; round++) {
    g.check();
    opts.onProgress?.({ phase: "analysis", done: round, total: round + 1 });
    // The analysis reads outside files synchronously: any it asks for that weren't fetched are fetched, and it runs
    // again, until it asks for nothing new. It is deterministic, so the last run is the command line's.
    const misses = new Set<string>();
    const read = g.gathered.outside.read;
    const recording: Gathered = { ...g.gathered, outside: { ...g.gathered.outside, read: (p) => {
      if (!g.resolved(p)) misses.add(p);
      return read(p);
    } } };
    const snapshot = analyse(recording, g.source);
    if (misses.size === 0) return { snapshot, meta: g.meta() };
    if (round >= MAX_ROUNDS) throw new GitHubError("unexpected", "The analysis kept asking for more files than expected.");
    await g.fetchOutside([...misses].sort());
  }
}

/** Gathers a commit from GitHub into the core's input, with the files the analysis is known to need already fetched. */
export async function gatherGitHub(opts: GitHubScanOptions): Promise<GitHubGathered> {
  const limits: Limits = { ...LIMITS, ...opts.limits };
  const config: ScanConfig = { ...DEFAULTS, ...opts.config };
  if (!OWNER.test(opts.owner) || !REPO.test(opts.repo) || opts.repo === "." || opts.repo === "..")
    throw new GitHubError("input", "That isn't a GitHub repository's owner and name.");
  if (opts.ref !== undefined && !validRef(opts.ref)) throw new GitHubError("input", "That isn't a branch, tag or commit name.");
  let scope: string;
  try {
    scope = normaliseScope(opts.scope ?? ".");
  } catch {
    throw new GitHubError("input", "The scope must be a folder inside the repository.");
  }
  const gather: GatherOptions = { scope, excludePrefixes: [OUTPUT_DIR + "/"], maxFileBytes: config.maxFileBytes, maxFiles: config.maxFiles, maxTotalBytes: config.maxTotalBytes };
  const client = new Client({ fetch: opts.fetch, token: opts.token ?? null, limits, clock: opts.clock ?? REAL_CLOCK, signal: opts.signal });
  const progress = opts.onProgress ?? (() => undefined);
  const base = `/repos/${opts.owner}/${opts.repo}`;

  progress({ phase: "repository", done: 0, total: 1 });
  const info = await client.json(base, limits.metadataBytes);
  if (!isObject(info) || typeof info["id"] !== "number" || typeof info["name"] !== "string" || typeof info["full_name"] !== "string" || typeof info["default_branch"] !== "string")
    throw new GitHubError("unexpected", "GitHub sent the repository's details in a shape UnderGit doesn't recognise.");
  const ref = opts.ref ?? info["default_branch"];
  if (!validRef(ref)) throw new GitHubError("input", "That isn't a branch, tag or commit name.");
  const commitSha = await resolveCommit(client, base, ref);
  const history = new History(client, base, commitSha, opts.history);
  const chosen = await history.start();

  progress({ phase: "tree", done: 0, total: 1 });
  const entries = await readTree(client, base, chosen.tree);
  const skipped: Skipped[] = [];
  const blobs: { path: string; oid: string; size: number }[] = [];
  const outsideBlobs = new Map<string, { oid: string; size: number }>();
  const outsideLinks = new Set<string>();
  for (const e of entries) {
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
  const gathered: Gathered = { files: [], skipped, dirty: false, outside: { paths: new Set(outsideBlobs.keys()), symlinks: outsideLinks, read: () => null } };
  if (!checkScopeOk(gathered, limited, scope)) throw new GitHubError("scope", "The scope isn't a folder of this commit.");

  // The read plan: each blob once, then the outside files the analysis is known to read (the manifests and configs
  // above the scope, the migrations); any others it asks for are fetched when it does.
  const plan = new Map<string, number>();
  for (const w of limited) if (toRead.has(w.path)) plan.set(w.oid, w.size);
  const predicted = [...outsideBlobs.keys()].filter((p) => needsOutside(p, scope)).sort();
  const outsideOids = new Map<string, number>();
  for (const p of predicted) {
    const o = outsideBlobs.get(p)!;
    if (o.size <= config.maxFileBytes && !plan.has(o.oid)) outsideOids.set(o.oid, o.size);
  }
  let planned = 0;
  for (const size of [...plan.values(), ...outsideOids.values()]) planned += size;
  if (planned > limits.contentBytes) throw limitError("content-bytes", `This commit's files to analyse come to more than the browser's ${Math.round(limits.contentBytes / 1048576)} MB limit.`);
  const r = opts.reserveRequests ?? 0;
  const reserve = Math.max(0, Math.ceil(typeof r === "function" ? r(plan.size + outsideOids.size) : r));
  const margin = (n: number) => n + Math.ceil(n / 50) + 2 + reserve;
  client.ensureAllowance(margin(plan.size + outsideOids.size));

  progress({ phase: "history", done: 0, total: 1 });
  const repoId = await history.root();
  client.ensureAllowance(margin(plan.size + outsideOids.size));

  const bytes = new Map<string, Uint8Array>();
  let kept = 0;
  const fetchBlobs = async (wanted: Map<string, number>) => {
    const todo = [...wanted].filter(([oid]) => !bytes.has(oid));
    for (let i = 0; i < todo.length; i += limits.concurrency) {
      const batch = todo.slice(i, i + limits.concurrency);
      client.ensureAllowance(batch.length);
      progress({ phase: "files", done: i, total: todo.length });
      await Promise.all(batch.map(async ([oid, size]) => {
        const j = await client.json(`${base}/git/blobs/${oid}`, blobAnswerCap(config.maxFileBytes));
        if (!isObject(j) || j["encoding"] !== "base64" || typeof j["content"] !== "string") throw new GitHubError("unexpected", "GitHub sent a file in a shape UnderGit doesn't recognise.");
        const b = decodeBase64Url(j["content"]);
        if (b.length > config.maxFileBytes) throw limitError("file-bytes", "GitHub sent a file larger than the per-file limit.");
        if (b.length !== size || blobId(b) !== oid) throw new GitHubError("integrity", "A file GitHub sent doesn't match its git id, so the scan stopped.");
        kept += b.length;
        if (kept > limits.contentBytes) throw limitError("content-bytes", "The files to analyse came to more than the browser's limit.");
        bytes.set(oid, b);
      }));
    }
    progress({ phase: "files", done: todo.length, total: todo.length });
  };
  await fetchBlobs(new Map([...plan, ...outsideOids]));

  for (const w of limited) {
    if (!toRead.has(w.path)) {
      skipped.push({ kind: "too-large", path: w.path });
      gathered.files.push({ path: w.path, size: w.size, bytes: null, blobId: w.oid });
    } else {
      const b = bytes.get(w.oid);
      if (!b) throw new GitHubError("unexpected", "A file the scan planned to read wasn't fetched.");
      gathered.files.push({ path: w.path, size: w.size, bytes: b, blobId: w.oid } satisfies GatheredFile);
    }
  }
  const contents = new Map<string, Uint8Array | null>();
  const settle = (paths: string[]) => {
    for (const p of paths) {
      const o = outsideBlobs.get(p);
      if (!o || o.size > config.maxFileBytes) contents.set(p, null);
      else if (bytes.has(o.oid)) contents.set(p, bytes.get(o.oid)!);
    }
  };
  settle(predicted);
  gathered.outside = { paths: gathered.outside.paths, symlinks: outsideLinks, read: (p) => contents.get(p) ?? null };

  const source: SourceInputs = {
    repoId,
    repoName: info["name"],
    mode: "commit",
    commitSha,
    baseCommitSha: null,
    includesUntracked: false,
    scope,
    scannedAt: (opts.now ?? (() => new Date()))().toISOString(),
    config,
  };
  return {
    gathered,
    source,
    resolved: (p) => contents.has(p),
    check: () => client.check(),
    fetchOutside: async (paths) => {
      const wanted = new Map<string, number>();
      for (const p of paths) {
        const o = outsideBlobs.get(p);
        if (o && o.size <= config.maxFileBytes && !bytes.has(o.oid)) wanted.set(o.oid, o.size);
      }
      await fetchBlobs(wanted);
      settle(paths);
    },
    meta: () => ({
      fullName: info["full_name"] as string,
      githubRepoId: info["id"] as number,
      commitSha,
      repoIdReason: repoId === null ? "history-too-long" : null,
      requests: client.requests,
      bytes: client.bytes,
      rate: { ...client.rate },
    }),
  };
}

/** The core's checkScope rule, before any file is fetched: a scoped scan must find something under its scope. */
function checkScopeOk(g: Gathered, listed: { path: string }[], scope: string): boolean {
  return scope === "." || listed.length > 0 || g.skipped.some((s) => s.path.startsWith(scope + "/"));
}

/** Outside files the analysis reads: manifests and configs in the folders above the scope, and the migrations. */
function needsOutside(path: string, scope: string): boolean {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  const above = dir === "." || scope.startsWith(dir + "/");
  const category = categoryOf(path, null);
  if (above && (category === "config" || path.endsWith("package.json"))) return true;
  return MIGRATION_PATH.test(path) && (category === "source" || category === "generated");
}

function validRef(ref: string): boolean {
  return ref.length > 0 && ref.length <= 255 && !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(ref) && !ref.includes("..") && !ref.includes("//") &&
    !ref.startsWith("-") && !ref.startsWith("/") && !ref.endsWith("/") && !ref.endsWith(".lock") && ref !== "@";
}
