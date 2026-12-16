// The page's side of the scan worker (docs/architecture.md §5, §6): a module worker per job, so the TypeScript parser
// loads only when a scan starts. Stop ends the worker at once, whatever it is doing (fetching, waiting or in the
// synchronous analysis), and so do "Forget token" and the time limit; nothing of the job survives it.
import { GitHubError } from "../github/errors.ts";
import { LIMITS } from "../github/limits.ts";
import type { GitHubMeta, Progress } from "../github.ts"; // types only: the page never loads the source or the core
import type { Snapshot } from "../../../core/schema.ts";
import type { FromWorker, ScanJob } from "../scan-protocol.ts";

export const WORKER_URL = "/app/worker.js";
/** The page's own limit on a job: the source's time limit for each scan, and a minute for the analyses. */
export const jobTimeMs = (sides: number) => sides * LIMITS.timeMs + 60_000;

export type Scanned = { snapshot: Snapshot; meta: GitHubMeta };
export type OnProgress = (side: number, sides: number, p: Progress) => void;

const decoder = new TextDecoder();

export class ScanRunner {
  #worker: Worker | null = null;
  #fail: ((e: GitHubError) => void) | null = null;

  get running(): boolean {
    return this.#worker !== null;
  }

  run(job: Omit<ScanJob, "kind">, onProgress: OnProgress): Promise<Scanned[]> {
    this.stop();
    return new Promise((resolve, reject) => {
      const w = new Worker(WORKER_URL, { type: "module", name: "undergit-scan" });
      this.#worker = w;
      const timer = setTimeout(() => this.#end(new GitHubError("limit", "The scan took longer than its time limit.", { limit: "time" })), jobTimeMs(job.refs.length));
      const settle = () => {
        clearTimeout(timer);
        if (this.#worker === w) this.#worker = null;
        this.#fail = null;
        w.terminate();
      };
      this.#fail = (e) => {
        settle();
        reject(e);
      };
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.kind === "progress") return onProgress(m.side, m.sides, m.progress);
        settle();
        if (m.kind === "failed") reject(new GitHubError(m.errorKind, m.message, { resetAt: m.resetAt, limit: m.limit }));
        else {
          try {
            resolve(m.results.map((r) => ({ snapshot: JSON.parse(decoder.decode(r.json)) as Snapshot, meta: r.meta })));
          } catch {
            reject(new GitHubError("unexpected", "The scan's result couldn't be read."));
          }
        }
      };
      w.onerror = (e) => {
        e.preventDefault();
        this.#end(new GitHubError("unexpected", "The scan stopped unexpectedly."));
      };
      w.postMessage({ kind: "scan", ...job } satisfies ScanJob);
    });
  }

  /** Stop: ends the running worker, if any; its job fails as "stopped". */
  stop(): void {
    this.#end(new GitHubError("stopped", "The scan was stopped."));
  }

  #end(e: GitHubError): void {
    const fail = this.#fail;
    if (fail) fail(e);
    else {
      this.#worker?.terminate();
      this.#worker = null;
    }
  }
}
