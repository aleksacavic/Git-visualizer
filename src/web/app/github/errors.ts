// The ways a scan from GitHub can fail (docs/architecture.md §5 "Fetching and its failures", AR-8). Each failure has
// a kind from a fixed list, which is all the usage log ever gets, and a message of UnderGit's own: never GitHub's text,
// never a token, never a repository's name, path or content.

export const ERROR_KINDS = [
  "input", // the repository, branch or scope as given can't be used
  "rate-limit", // GitHub's hourly allowance is used up, or wouldn't cover the scan
  "secondary-limit", // GitHub's secondary throttling, still there after the waits
  "permission", // 401, a 403 with no sign of a rate limit (BR-70), or a 404 saying the token lacks access
  "not-found", // the repository or commit isn't there (or isn't visible without a token)
  "token-needed", // a scan without a token wouldn't fit the anonymous allowance
  "redirect", // GitHub answered with a redirect, which is never followed
  "network", // the request didn't reach GitHub, after two retries
  "github-error", // an answer that is none of the above, after one retry
  "unexpected", // an answer that isn't the shape GitHub documents
  "truncated", // a tree GitHub won't list in full
  "names", // the file names can't be read faithfully (the tree check of AR-16)
  "integrity", // a file or the history doesn't match git's own ids
  "limit", // one of §5's limits
  "scope", // the scope isn't a folder of the commit
  "stopped", // the visitor pressed Stop
] as const;

export type ErrorKind = (typeof ERROR_KINDS)[number];

export class GitHubError extends Error {
  readonly kind: ErrorKind;
  /** For "rate-limit": when GitHub's allowance comes back (ISO time), if it said. */
  readonly resetAt: string | null;
  /** For "limit": which of §5's limits was hit. */
  readonly limit: string | null;

  constructor(kind: ErrorKind, message: string, extra: { resetAt?: string | null; limit?: string | null } = {}) {
    super(message);
    this.name = "GitHubError";
    this.kind = kind;
    this.resetAt = extra.resetAt ?? null;
    this.limit = extra.limit ?? null;
  }
}

export const NAMES_MESSAGE = "This repository's file names can't be read faithfully in a browser, so it wasn't scanned.";

export function limitError(limit: string, message: string): GitHubError {
  return new GitHubError("limit", message, { limit });
}
