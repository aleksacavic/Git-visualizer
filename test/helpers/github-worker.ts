// A scan worker for tests (test/github-worker.test.ts) and the live check of step B (test/live/b-github-check.ts):
// bundled with the core into one module and run in Chromium. It scans one commit with the browser's GitHub source
// and the platform's own fetch, and posts back the snapshot's JSON and the metadata, or the failure's kind and text.
import { scanGitHub, type GitHubError } from "../../src/web/app/github.ts";

declare const self: { onmessage: (e: { data: Start }) => void; postMessage: (m: unknown) => void };
type Start = { owner: string; repo: string; ref: string; token: string | null; scope?: string; now: string };

self.onmessage = async (e) => {
  const { owner, repo, ref, token, scope, now } = e.data;
  const started = Date.now();
  try {
    const { snapshot, meta } = await scanGitHub({ owner, repo, ref, token, scope, fetch: (u, i) => fetch(u, i), now: () => new Date(now) });
    self.postMessage({ json: JSON.stringify(snapshot, null, 2) + "\n", meta, ms: Date.now() - started });
  } catch (err) {
    const g = err as GitHubError;
    self.postMessage({ error: { kind: g.kind ?? "crash", limit: g.limit ?? null, resetAt: g.resetAt ?? null, message: String(g.message), stack: String(g.stack) }, ms: Date.now() - started });
  }
};
