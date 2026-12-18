// The scan worker (docs/architecture.md §5, §6): served as /app/worker.js with its own CSP
// (`default-src 'none'; connect-src https://api.github.com`), it runs the GitHub source and the core for one job and
// posts back the snapshots, or the failure's kind and UnderGit's own message. The token arrives in the start message
// and stays in this worker's memory; the page ends the worker when the job is done or stopped. A comparison opens both
// commits first, checks the hour's allowance against both plans together, shares the identity walk's pages and the
// files the two commits have in common, in memory for this job only (§24.7, `scanGitHubJob`).
import { GitHubError, scanGitHubJob, timeLimitMs } from "./github.ts";
import type { FromWorker, ScanJob, ScanResult } from "./scan-protocol.ts";

declare const self: { onmessage: ((e: { data: ScanJob }) => void) | null; postMessage(m: FromWorker, transfer?: ArrayBuffer[]): void };

const encoder = new TextEncoder();

self.onmessage = (e) => {
  self.onmessage = null; // one job per worker
  void run(e.data);
};

async function run(job: ScanJob): Promise<void> {
  const sides = job.refs.length;
  try {
    const scanned = await scanGitHubJob({
      owner: job.owner,
      repo: job.repo,
      refs: job.refs,
      token: job.token,
      leftOut: Array.isArray(job.leftOut) ? job.leftOut : [],
      limits: { timeMs: timeLimitMs(job.timeMs) },
      fetch: (url, init) => fetch(url, init),
      onProgress: (side, progress) => self.postMessage({ kind: "progress", side, sides, progress }),
      onFile: (side, file) => self.postMessage({ kind: "file", side, file }),
      onPlan: (totals) => self.postMessage({ kind: "plan", folders: [...totals] }),
    });
    const results: ScanResult[] = scanned.map(({ snapshot, meta }) => ({ json: encoder.encode(JSON.stringify(snapshot)).buffer as ArrayBuffer, meta }));
    self.postMessage({ kind: "done", results }, results.map((r) => r.json));
  } catch (err) {
    const g = err instanceof GitHubError ? err : new GitHubError("unexpected", "The scan failed unexpectedly.");
    self.postMessage({ kind: "failed", errorKind: g.kind, message: g.message, resetAt: g.resetAt, limit: g.limit });
  }
}
