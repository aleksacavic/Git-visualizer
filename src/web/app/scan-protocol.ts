// The messages between the app page and its scan worker (docs/architecture.md §5, §6). The page starts the worker for
// one job (one commit, or two to compare) and ends it when the job is done, on Stop, on "Forget token" or past the
// time limit. Snapshots come back as UTF-8 JSON in transferred buffers, not copies. Progress carries counts only.
import type { ErrorKind, GitHubMeta, Progress } from "./github.ts";

export type ScanJob = {
  kind: "scan";
  owner: string;
  repo: string;
  /** One commit to scan, or two to compare: oldest first. */
  refs: string[];
  /** The visitor's token, kept in the worker's memory for this job only. */
  token: string | null;
};

export type ScanResult = { json: ArrayBuffer; meta: GitHubMeta };

export type FromWorker =
  | { kind: "progress"; side: number; sides: number; progress: Progress }
  | { kind: "done"; results: ScanResult[] }
  | { kind: "failed"; errorKind: ErrorKind; message: string; resetAt: string | null; limit: string | null };
