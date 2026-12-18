// The commit a scan reads, and the repository's identity (docs/architecture.md §5 "Repository identity", AR-4, AR-14,
// AR-17). `source.repoId` keeps its command-line meaning: the root reached by following first parents
// (`git rev-list --first-parent --max-parents=0`). The walk starts at the chosen commit and follows each commit's own
// first parent; GitHub's pages (`/commits?sha=<chosen>`, 100 a page) only supply commits, and a parentless commit
// elsewhere in them (another root, merged in) is not the answer. The budget is fixed at 20 pages: past it the identity
// is unknown (null), the same in every browser. Nothing is stored: the pages may be kept in memory for a second scan
// from the same page (a comparison), and every page counts against the budget, fetched or kept.
import type { Client } from "./client.ts";
import { GitHubError } from "./errors.ts";
import { IDENTITY_PAGES, PER_PAGE } from "./limits.ts";
import { isObject } from "./tree.ts";

const OID = /^[0-9a-f]{40}$/;

/** A commit from the history list: its tree, parents and committer date (ISO, UTC; null when GitHub gives none). */
export type CommitRow = { sha: string; tree: string; parents: string[]; date: string | null };

/** Pages of history kept in memory for the length of a page's work, by repository, starting commit and page. */
export type HistoryCache = Map<string, CommitRow[]>;

const unexpected = () => new GitHubError("unexpected", "GitHub sent a list of commits in a shape UnderGit doesn't recognise.");

/** Resolves a branch, tag or commit to a full commit id, once; later requests use only that id. */
export async function resolveCommit(client: Client, base: string, ref: string): Promise<string> {
  if (OID.test(ref)) return ref;
  const path = ref.split("/").map(encodeURIComponent).join("/");
  const sha = (await client.text(`${base}/commits/${path}`, "application/vnd.github.sha", 1024)).trim();
  if (!OID.test(sha)) throw new GitHubError("unexpected", "GitHub didn't give a commit id for that branch or commit.");
  return sha;
}

export class History {
  readonly #client: Client;
  readonly #base: string;
  readonly #start: string;
  readonly #cache: HistoryCache | undefined;
  readonly #rows = new Map<string, CommitRow>();
  #pages = 0;
  #ended = false;

  constructor(client: Client, base: string, start: string, cache?: HistoryCache) {
    this.#client = client;
    this.#base = base;
    this.#start = start;
    this.#cache = cache;
  }

  /** Pages used so far, fetched or taken from memory. */
  get pages(): number {
    return this.#pages;
  }

  /** The chosen commit's own row (its tree and parents), from the first page. */
  async start(): Promise<CommitRow> {
    while (!this.#rows.has(this.#start)) {
      if (!(await this.next())) throw new GitHubError("integrity", "GitHub's history doesn't contain the chosen commit.");
    }
    return this.#rows.get(this.#start)!;
  }

  /** The root reached by first parents, or null when it isn't within the fixed budget of pages. */
  async root(): Promise<string | null> {
    let current = this.#start;
    const visited = new Set<string>();
    for (;;) {
      const row = this.#rows.get(current);
      if (!row) {
        if (this.#pages >= IDENTITY_PAGES) return null;
        if (!(await this.next())) throw new GitHubError("integrity", "GitHub's history is missing a commit its own child names as a parent.");
        continue;
      }
      if (visited.has(current)) throw new GitHubError("integrity", "GitHub's history runs in a circle.");
      visited.add(current);
      if (row.parents.length === 0) return current;
      current = row.parents[0]!;
    }
  }

  /** Loads the next page; false when the history has no more. */
  private async next(): Promise<boolean> {
    if (this.#ended || this.#pages >= IDENTITY_PAGES) return false;
    const page = ++this.#pages;
    const key = `${this.#base}@${this.#start}#${page}`;
    let rows = this.#cache?.get(key);
    if (!rows) {
      const j = await this.#client.json(`${this.#base}/commits?sha=${this.#start}&per_page=${PER_PAGE}&page=${page}`, this.#client.limits.metadataBytes);
      rows = parsePage(j);
      this.#cache?.set(key, rows);
    }
    if (rows.length < PER_PAGE) this.#ended = true;
    for (const r of rows) if (!this.#rows.has(r.sha)) this.#rows.set(r.sha, r);
    return rows.length > 0;
  }
}

function parsePage(j: unknown): CommitRow[] {
  if (!Array.isArray(j) || j.length > PER_PAGE) throw unexpected();
  return j.map((c): CommitRow => {
    if (!isObject(c) || typeof c["sha"] !== "string" || !OID.test(c["sha"]) || !Array.isArray(c["parents"]) || !isObject(c["commit"])) throw unexpected();
    const tree = c["commit"]["tree"];
    if (!isObject(tree) || typeof tree["sha"] !== "string" || !OID.test(tree["sha"])) throw unexpected();
    const parents = c["parents"].map((p) => {
      if (!isObject(p) || typeof p["sha"] !== "string" || !OID.test(p["sha"])) throw unexpected();
      return p["sha"];
    });
    return { sha: c["sha"], tree: tree["sha"], parents, date: committerDate(c["commit"]["committer"]) };
  });
}

/** The committer's date as an ISO time in UTC, or null when it is missing or not a date GitHub writes. */
function committerDate(committer: unknown): string | null {
  const d = isObject(committer) ? committer["date"] : undefined;
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.test(d)) return null;
  const t = Date.parse(d);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
