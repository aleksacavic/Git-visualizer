// The browser's source: a commit of a GitHub repository, gathered through GitHub's REST API into the core's Gathered
// input, then analysed by the core (docs/architecture.md §5). Platform-free: `fetch` and the clock are given, so it
// runs in the scan worker and, against a fake GitHub, in Node's tests.
//
// Git's objects are the truth (AR-2): one commit id for the whole scan; the tree rebuilt and checked against the
// commit's tree id (tree.ts); each file's bytes checked against its git blob id; the read plan the command line's
// (gather.ts: scope, path rules, rank, caps, and the folders the visitor left out). Files come one by one from the
// blob route, a pool of 8 in flight, paced at 12 a second (§24.7): the archive doesn't work from a browser (step A0).
// A comparison opens both commits first (the tree of each), checks the hour's allowance against both plans together,
// and fetches each file the two share once (`scanGitHubJob`). The result matches the command line's commit snapshot
// byte for byte, apart from `source.repoName` and `source.scannedAt`, and `repoId` past the identity budget (AR-4).
import { analyse, DEFAULTS, scopeFound, type ScanConfig, type SourceInputs } from "../../core/analyse/analyse.ts";
import { blobId } from "../../core/analyse/content.ts";
import { normaliseLeftOut, normaliseScope, OUTPUT_DIR, type GatheredFile, type Gathered, type GatherOptions } from "../../core/analyse/gather.ts";
import type { Snapshot } from "../../core/schema.ts";
import { decodeBase64Url } from "../../core/text.ts";
import { Client, REAL_CLOCK, type Clock, type FetchLike, type Rate } from "./github/client.ts";
import { GitHubError, limitError } from "./github/errors.ts";
import { History, resolveCommit, type HistoryCache } from "./github/history.ts";
import { blobAnswerCap, LIMITS, type Limits } from "./github/limits.ts";
import { validRepoName } from "./github/names.ts";
import { planCommit } from "./github/plan.ts";
import { isObject, readTree } from "./github/tree.ts";

export { ERROR_KINDS, GitHubError, type ErrorKind } from "./github/errors.ts";
export { LIMITS, TIME_CHOICES_MS, timeLimitMs, type Limits } from "./github/limits.ts";
export type { Clock, FetchLike, HistoryCache, Rate };

export type GitHubScanOptions = {
  owner: string;
  repo: string;
  /** A branch, tag or commit; the repository's default branch when absent. */
  ref?: string | undefined;
  /** The visitor's token, or none (a public repository, within the anonymous allowance). */
  token?: string | null | undefined;
  scope?: string | undefined;
  /** The folders the visitor left out (gather.ts `leftOut`): each ending in "/", at most 10. */
  leftOut?: readonly string[] | undefined;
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
  /** Files' bytes by git blob id, kept in memory between the two scans of one comparison (§24.7); never stored. */
  blobs?: BlobStore | undefined;
  /** Progress: counts only, never a name or a path. */
  onProgress?: ((p: Progress) => void) | undefined;
  /** The live feed: each file as it is fetched, done, or skipped (left out, or over a size cap). */
  onFile?: ((f: FileEvent) => void) | undefined;
};

export type Progress = {
  phase: "repository" | "tree" | "history" | "files" | "analysis";
  done: number;
  total: number;
  /** For "files": the bytes fetched so far, of `totalBytes`, and the files the other commit of a comparison had already fetched. */
  bytes?: number;
  totalBytes?: number;
  shared?: number;
};

/** A file for the live feed (§6): the visitor's own repository's path, shown in their own tab, only as text. */
export type FileEvent = { path: string; state: "fetching" | "done" | "skipped" };

/** Fetched files' bytes by git blob id: each checked against its id before it is kept, so one id is one content. */
export type BlobStore = Map<string, Uint8Array>;

/** What the browser keeps next to a scan, outside the snapshot. */
export type GitHubMeta = {
  fullName: string;
  /** GitHub's numeric id, for grouping saved scans; never the snapshot's repoId. */
  githubRepoId: number;
  commitSha: string;
  /** The commit's committer date (ISO, UTC), which orders saved scans; null when GitHub gave none. */
  commitDate: string | null;
  /** Why `repoId` is null: the first-parent walk passed its fixed budget. */
  repoIdReason: "history-too-long" | null;
  /** The folders this scan left out (the snapshot's source block doesn't carry them). */
  leftOut: string[];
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

/** A commit opened for scanning: its tree read and checked and its read plan made, no file fetched yet. */
export type OpenedCommit = {
  /** The files this scan would fetch, by git blob id, with their sizes: the read plan and the known outside files. */
  planned: ReadonlyMap<string, number>;
  /** Fetches the files and gathers the core's input; `later` requests are kept in hand for what comes after. */
  gather: (later: number) => Promise<GitHubGathered>;
};

const MAX_ROUNDS = 16;

/** Scans one commit of a GitHub repository: the snapshot, and the metadata the browser keeps beside it. */
export async function scanGitHub(opts: GitHubScanOptions): Promise<{ snapshot: Snapshot; meta: GitHubMeta }> {
  const opened = await openGitHub(opts);
  const r = opts.reserveRequests ?? 0;
  return analyseGathered(await opened.gather(Math.max(0, Math.ceil(typeof r === "function" ? r(opened.planned.size) : r))), opts);
}

/**
 * One job of the app's worker: a commit, or two to compare (oldest first), with the same scope and left-out folders.
 * Both commits are opened first (each one's tree), so the hour's allowance is checked against both plans together
 * before any file is fetched; then each is scanned in turn, and a file the second shares with the first (the same git
 * blob id) is not fetched again. Each side has its own time limit and request cap, counted only while it runs.
 */
export async function scanGitHubJob(opts: Omit<GitHubScanOptions, "ref" | "reserveRequests" | "blobs" | "onProgress" | "onFile"> & {
  refs: string[];
  onProgress?: ((side: number, p: Progress) => void) | undefined;
  onFile?: ((side: number, f: FileEvent) => void) | undefined;
}): Promise<{ snapshot: Snapshot; meta: GitHubMeta }[]> {
  const history: HistoryCache = opts.history ?? new Map();
  const blobs: BlobStore = new Map();
  const opened: OpenedCommit[] = [];
  const sideOpts = (side: number): GitHubScanOptions => ({
    ...opts, ref: opts.refs[side], history, blobs,
    onProgress: (p) => opts.onProgress?.(side, p),
    onFile: (f) => opts.onFile?.(side, f),
  });
  for (const side of opts.refs.keys()) opened.push(await openGitHub(sideOpts(side)));
  // What each side will fetch itself: its plan, less what an earlier side fetches first.
  const own: number[] = [];
  const seen = new Set<string>();
  for (const o of opened) {
    own.push([...o.planned.keys()].filter((oid) => !seen.has(oid)).length);
    for (const oid of o.planned.keys()) seen.add(oid);
  }
  const results: { snapshot: Snapshot; meta: GitHubMeta }[] = [];
  for (const [side, o] of opened.entries()) {
    const later = own.slice(side + 1).reduce((n, k) => n + margin(k), 0);
    results.push(await analyseGathered(await o.gather(later), sideOpts(side)));
  }
  return results;
}

/** Requests for `n` files, with room for retries: 2% and 2 more. */
const margin = (n: number) => n + Math.ceil(n / 50) + 2;

/** The analysis, fetching any outside file it asks for that wasn't fetched, until it asks for nothing new. */
async function analyseGathered(g: GitHubGathered, opts: GitHubScanOptions): Promise<{ snapshot: Snapshot; meta: GitHubMeta }> {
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
  const opened = await openGitHub(opts);
  const r = opts.reserveRequests ?? 0;
  return opened.gather(Math.max(0, Math.ceil(typeof r === "function" ? r(opened.planned.size) : r)));
}

/**
 * Opens a commit: the repository, the commit, the history's first page and the tree, checked; then the read plan.
 * No file is fetched. The time limit stops counting until `gather` is called.
 */
export async function openGitHub(opts: GitHubScanOptions): Promise<OpenedCommit> {
  const limits: Limits = { ...LIMITS, ...opts.limits };
  const config: ScanConfig = { ...DEFAULTS, ...opts.config };
  if (!validRepoName(opts.owner, opts.repo))
    throw new GitHubError("input", "That isn't a GitHub repository's owner and name.");
  if (opts.ref !== undefined && !validRef(opts.ref)) throw new GitHubError("input", "That isn't a branch, tag or commit name.");
  let scope: string;
  try {
    scope = normaliseScope(opts.scope ?? ".");
  } catch {
    throw new GitHubError("input", "The scope must be a folder inside the repository.");
  }
  let leftOut: string[];
  try {
    leftOut = normaliseLeftOut(opts.leftOut ?? []);
  } catch (e) {
    throw new GitHubError("input", e instanceof Error ? e.message : "Those folders can't be left out.");
  }
  const gather: GatherOptions = { scope, excludePrefixes: [OUTPUT_DIR + "/"], leftOut, maxFileBytes: config.maxFileBytes, maxFiles: config.maxFiles, maxTotalBytes: config.maxTotalBytes };
  // The pool's first failure stops the others through this signal, as Stop does.
  const halt = new AbortController();
  if (opts.signal?.aborted) halt.abort();
  opts.signal?.addEventListener("abort", () => halt.abort(), { once: true });
  const client = new Client({ fetch: opts.fetch, token: opts.token ?? null, limits, clock: opts.clock ?? REAL_CLOCK, signal: halt.signal });
  const progress = opts.onProgress ?? (() => undefined);
  const onFile = opts.onFile ?? (() => undefined);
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
  const { skipped, limited, toRead, outsideBlobs, outsideLinks, withheld, outsideWithheld, leftOutSeen, predicted, fetch: planned, names } = planCommit(entries, gather);
  const outsidePaths = new Set([...outsideBlobs.keys(), ...outsideWithheld]);
  const gathered: Gathered = { files: [], skipped, dirty: false, withheld, outside: { paths: outsidePaths, symlinks: outsideLinks, read: () => null } };
  // The core's own rule, before any file is fetched: a scoped scan must find something under its scope.
  if (!scopeFound({ files: limited, skipped }, scope)) throw new GitHubError("scope", "The scope isn't a folder of this commit.");

  let plannedBytes = 0;
  for (const size of planned.values()) plannedBytes += size;
  if (plannedBytes > limits.contentBytes) throw limitError("content-bytes", `This commit's files to analyse come to more than the browser's ${Math.round(limits.contentBytes / 1048576)} MB limit. Leave out some folders to fetch fewer files.`);
  client.pause();

  const gatherFiles = async (later: number): Promise<GitHubGathered> => {
    client.resume();
    const bytes: BlobStore = opts.blobs ?? new Map();
    const todoCount = () => [...planned.keys()].filter((oid) => !bytes.has(oid)).length;
    client.ensureAllowance(margin(todoCount()), later);

    progress({ phase: "history", done: 0, total: 1 });
    const repoId = await history.root();
    client.ensureAllowance(margin(todoCount()), later);

    for (const f of [...leftOutSeen].sort()) onFile({ path: f, state: "skipped" });
    let kept = 0;
    /** A pool of `concurrency` requests: as soon as one ends, the next starts; the first failure stops the rest. */
    const fetchBlobs = async (wanted: Map<string, number>) => {
      const all = [...wanted];
      const todo = all.filter(([oid]) => !bytes.has(oid));
      const shared = all.length - todo.length;
      const totalBytes = todo.reduce((n, [, size]) => n + size, 0);
      let next = 0;
      let done = 0;
      let doneBytes = 0;
      let inFlight = 0;
      progress({ phase: "files", done, total: todo.length, bytes: doneBytes, totalBytes, shared });
      const one = async (oid: string, size: number) => {
        const j = await client.json(`${base}/git/blobs/${oid}`, blobAnswerCap(config.maxFileBytes));
        if (!isObject(j) || j["encoding"] !== "base64" || typeof j["content"] !== "string") throw new GitHubError("unexpected", "GitHub sent a file in a shape UnderGit doesn't recognise.");
        const b = decodeBase64Url(j["content"]);
        if (b.length > config.maxFileBytes) throw limitError("file-bytes", "GitHub sent a file larger than the per-file limit.");
        if (b.length !== size || blobId(b) !== oid) throw new GitHubError("integrity", "A file GitHub sent doesn't match its git id, so the scan stopped.");
        kept += b.length;
        if (kept > limits.contentBytes) throw limitError("content-bytes", "The files to analyse came to more than the browser's limit.");
        bytes.set(oid, b);
      };
      const lane = async () => {
        while (next < todo.length && !halt.signal.aborted) {
          const [oid, size] = todo[next++]!;
          client.ensureAllowance(inFlight + 1);
          inFlight++;
          const name = names.get(oid);
          if (name) onFile({ path: name, state: "fetching" });
          try {
            await one(oid, size);
          } finally {
            inFlight--;
          }
          done++;
          doneBytes += size;
          if (name) onFile({ path: name, state: "done" });
          progress({ phase: "files", done, total: todo.length, bytes: doneBytes, totalBytes, shared });
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(limits.concurrency, todo.length) }, lane));
      } catch (e) {
        halt.abort();
        throw e;
      }
      client.check();
    };
    await fetchBlobs(planned);

    for (const w of limited) {
      if (!toRead.has(w.path)) {
        skipped.push({ kind: "too-large", path: w.path });
        onFile({ path: w.path, state: "skipped" });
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
    settle([...outsideWithheld]); // left out: known, and null, so never fetched
    gathered.outside = { paths: outsidePaths, symlinks: outsideLinks, read: (p) => contents.get(p) ?? null };

    const source: SourceInputs = {
      repoId,
      repoName: info["name"] as string,
      mode: "commit",
      commitSha,
      baseCommitSha: null,
      includesUntracked: false,
      scope,
      scannedAt: (opts.now ?? (() => new Date()))().toISOString(),
      config,
      leftOut,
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
          if (o && o.size <= config.maxFileBytes && !bytes.has(o.oid)) {
            wanted.set(o.oid, o.size);
            if (!names.has(o.oid)) names.set(o.oid, p);
          }
        }
        await fetchBlobs(wanted);
        settle(paths);
      },
      meta: () => {
        client.pause(); // this side is done; a comparison's other side runs on its own clock
        return {
          fullName: info["full_name"] as string,
          githubRepoId: info["id"] as number,
          commitSha,
          commitDate: chosen.date,
          repoIdReason: repoId === null ? "history-too-long" : null,
          leftOut,
          requests: client.requests,
          bytes: client.bytes,
          rate: { ...client.rate },
        };
      },
    };
  };
  return { planned, gather: gatherFiles };
}

function validRef(ref: string): boolean {
  return ref.length > 0 && ref.length <= 255 && !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(ref) && !ref.includes("..") && !ref.includes("//") &&
    !ref.startsWith("-") && !ref.startsWith("/") && !ref.endsWith("/") && !ref.endsWith(".lock") && ref !== "@";
}
