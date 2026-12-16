// What the visitor pastes on the app's first screen (docs/architecture.md §6): a GitHub repository's address, such as
// https://github.com/owner/repo, optionally with /tree/<branch> or /commit/<id>, or just owner/repo. Platform-free, so
// Node's tests can check it. The owner and name follow GitHub's rules; the branch is checked again by the source.

export type RepoLink = { owner: string; repo: string; ref: string | null };

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** The repository a pasted text names, or null when it doesn't name one. */
export function parseRepoLink(text: string): RepoLink | null {
  let t = text.trim();
  if (!t || t.length > 2048) return null;
  let path: string;
  if (/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(t)) path = t;
  else {
    if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
    let u: URL;
    try {
      u = new URL(t);
    } catch {
      return null;
    }
    if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return null;
    if (u.username || u.password || (u.port && u.port !== "443")) return null;
    path = u.pathname.replace(/^\/+|\/+$/g, "");
  }
  const parts = path.split("/");
  const owner = parts[0] ?? "";
  const repo = (parts[1] ?? "").replace(/\.git$/, "");
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return null;
  let ref: string | null = null;
  if ((parts[2] === "tree" || parts[2] === "commit") && parts.length > 3) {
    try {
      ref = parts.slice(3).map(decodeURIComponent).join("/");
    } catch {
      return null;
    }
  } else if (parts.length > 2) return null;
  return { owner, repo, ref };
}
