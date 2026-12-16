// The limits of a scan from GitHub (docs/architecture.md §5 "Limits, enforced while streaming", AR-5). Each is checked
// against what actually arrived, before it is kept, never against a size a server declared. Over a limit, the scan
// stops and says which limit it hit.

const MiB = 1024 * 1024;

export type Limits = {
  /** Entries in the commit's whole tree. */
  treeEntries: number;
  /** Tree requests after the first, when GitHub truncates a recursive listing. */
  subtreeRequests: number;
  /** Folders deep. */
  treeDepth: number;
  /** Bytes received from GitHub in one scan: metadata, error bodies and retries included. */
  networkBytes: number;
  /** One metadata answer (the repository, a page of commits, a tree). */
  metadataBytes: number;
  /** File bytes kept for analysis (the command line's 512 MiB read budget is too large for a browser). */
  contentBytes: number;
  /** Requests in one scan, with a token. */
  requests: number;
  /** Requests in one scan without a token: GitHub allows 60 an hour per address. */
  anonymousRequests: number;
  /** Fetching, waits included, in milliseconds. */
  timeMs: number;
  /** Requests in flight at once. */
  concurrency: number;
};

export const LIMITS: Limits = {
  treeEntries: 20_000,
  subtreeRequests: 200,
  treeDepth: 64,
  networkBytes: 100 * MiB,
  metadataBytes: 16 * MiB,
  contentBytes: 64 * MiB,
  requests: 3_000,
  anonymousRequests: 40,
  timeMs: 3 * 60_000,
  concurrency: 6,
};

/** The identity walk's fixed budget (AR-14): 20 pages of 100 commits, whatever the browser has stored. */
export const IDENTITY_PAGES = 20;
export const PER_PAGE = 100;

/** The most a blob's JSON answer can take for a file of `maxFileBytes`: base64, GitHub's line breaks, the fields. */
export function blobAnswerCap(maxFileBytes: number): number {
  const base64 = Math.ceil(maxFileBytes / 3) * 4;
  return base64 + Math.ceil(base64 / 60) + 4096;
}
