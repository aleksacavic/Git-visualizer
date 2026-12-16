// The "Pick" screen's data (docs/architecture.md §6): the repository's details and its recent commits on a branch,
// read through the same request layer as a scan (only api.github.com, no redirects, the token only in Authorization).
// Two requests. Commit messages and authors are untrusted text: kept short here, and the page sets them only as text.
// Platform-free: `fetch` is given.
import { Client, REAL_CLOCK, type FetchLike } from "./github/client.ts";
import { GitHubError } from "./github/errors.ts";
import { LIMITS } from "./github/limits.ts";
import { isObject } from "./github/tree.ts";

export type RepoInfo = { fullName: string; githubRepoId: number; defaultBranch: string; private: boolean };
export type CommitItem = { sha: string; subject: string; author: string; date: string | null };

export const RECENT = 30;
const OID = /^[0-9a-f]{40}$/;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export type ListOptions = { owner: string; repo: string; ref: string | null; token: string | null; fetch: FetchLike; signal?: AbortSignal };

/** The repository and the recent commits on `ref` (its default branch when null), newest first. */
export async function listCommits(o: ListOptions): Promise<{ info: RepoInfo; ref: string; commits: CommitItem[] }> {
  const client = new Client({ fetch: o.fetch, token: o.token, limits: LIMITS, clock: REAL_CLOCK, signal: o.signal });
  const base = `/repos/${o.owner}/${o.repo}`;
  const j = await client.json(base, LIMITS.metadataBytes);
  if (!isObject(j) || typeof j["id"] !== "number" || typeof j["full_name"] !== "string" || typeof j["default_branch"] !== "string")
    throw new GitHubError("unexpected", "GitHub sent the repository's details in a shape UnderGit doesn't recognise.");
  const info: RepoInfo = { fullName: clip(j["full_name"], 200), githubRepoId: j["id"], defaultBranch: j["default_branch"], private: j["private"] === true };
  const ref = o.ref ?? info.defaultBranch;
  const page = await client.json(`${base}/commits?sha=${encodeURIComponent(ref)}&per_page=${RECENT}`, LIMITS.metadataBytes);
  if (!Array.isArray(page)) throw new GitHubError("unexpected", "GitHub sent a list of commits in a shape UnderGit doesn't recognise.");
  const commits: CommitItem[] = [];
  for (const c of page.slice(0, RECENT)) {
    if (!isObject(c) || typeof c["sha"] !== "string" || !OID.test(c["sha"])) continue;
    const commit = isObject(c["commit"]) ? c["commit"] : {};
    const author = isObject(commit["author"]) ? commit["author"] : {};
    const message = typeof commit["message"] === "string" ? commit["message"] : "";
    const date = typeof author["date"] === "string" && !Number.isNaN(Date.parse(author["date"])) ? new Date(author["date"]).toISOString() : null;
    commits.push({
      sha: c["sha"],
      subject: clip(message.split("\n", 1)[0]!.trim(), 200),
      author: clip(typeof author["name"] === "string" ? author["name"] : "", 100),
      date,
    });
  }
  return { info, ref, commits };
}
