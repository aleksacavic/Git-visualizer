// The scan worker (docs/architecture.md §5, §6): served as /app/worker.js with its own CSP
// (`default-src 'none'; connect-src https://api.github.com`), it runs the GitHub source and the core for one job and
// posts back the snapshots, or the failure's kind and UnderGit's own message. The token arrives in the start message
// and stays in this worker's memory; the page ends the worker when the job is done or stopped. For a comparison the
// two scans share the identity walk's pages in memory (§5), and the first keeps enough requests in hand for the second.
import { GitHubError, scanGitHub, type HistoryCache } from "./github.ts";
import type { FromWorker, ScanJob, ScanResult } from "./scan-protocol.ts";

declare const self: { onmessage: ((e: { data: ScanJob }) => void) | null; postMessage(m: FromWorker, transfer?: ArrayBuffer[]): void };

const encoder = new TextEncoder();

self.onmessage = (e) => {
  self.onmessage = null; // one job per worker
  void run(e.data);
};

async function run(job: ScanJob): Promise<void> {
  const history: HistoryCache = new Map();
  const results: ScanResult[] = [];
  const sides = job.refs.length;
  try {
    for (const [side, ref] of job.refs.entries()) {
      const later = sides - 1 - side;
      const { snapshot, meta } = await scanGitHub({
        owner: job.owner,
        repo: job.repo,
        ref,
        token: job.token,
        fetch: (url, init) => fetch(url, init),
        history,
        reserveRequests: (planned) => planned * later,
        onProgress: (progress) => self.postMessage({ kind: "progress", side, sides, progress }),
      });
      const bytes = encoder.encode(JSON.stringify(snapshot));
      results.push({ json: bytes.buffer as ArrayBuffer, meta });
    }
    self.postMessage({ kind: "done", results }, results.map((r) => r.json));
  } catch (err) {
    const g = err instanceof GitHubError ? err : new GitHubError("unexpected", "The scan failed unexpectedly.");
    self.postMessage({ kind: "failed", errorKind: g.kind, message: g.message, resetAt: g.resetAt, limit: g.limit });
  }
}
