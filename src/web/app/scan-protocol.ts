// The messages between the app page and its scan worker (docs/architecture.md §5, §6). The page starts the worker for
// one job (one commit, or two to compare) and ends it when the job is done, on Stop, on "Forget token" or past the
// time limit. Snapshots come back as UTF-8 JSON in transferred buffers, not copies. Progress carries counts only; the
// live feed (D-24) carries the paths of the files being fetched, from the visitor's own repository to their own tab,
// where they are shown only as text.
import type { ErrorKind, FileEvent, GitHubMeta, Progress } from "./github.ts";

export type ScanJob = {
  kind: "scan";
  owner: string;
  repo: string;
  /** One commit to scan, or two to compare: oldest first. */
  refs: string[];
  /** The visitor's token, kept in the worker's memory for this job only. */
  token: string | null;
  /** The folders the visitor unticked (gather.ts `leftOut`), the same for both commits of a comparison. */
  leftOut: string[];
  /** The time limit for each scan of the job, one of TIME_CHOICES_MS. */
  timeMs: number;
};

export type ScanResult = { json: ArrayBuffer; meta: GitHubMeta };

export type FromWorker =
  | { kind: "progress"; side: number; sides: number; progress: Progress }
  | { kind: "file"; side: number; file: FileEvent }
  /** The files to fetch in each top folder, from the trees the worker read and checked (Codex review 6 round 2, BR-14). */
  | { kind: "plan"; folders: [string, number][] }
  | { kind: "done"; results: ScanResult[] }
  | { kind: "failed"; errorKind: ErrorKind; message: string; resetAt: string | null; limit: string | null };

/** The page's own limit for a job (D-24): each commit's time limit, plus two minutes for the analyses. */
export const jobTimeMs = (sides: number, timeMs: number) => sides * timeMs + 120_000;
