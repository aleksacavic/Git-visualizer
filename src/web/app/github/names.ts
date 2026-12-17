// GitHub's rules for an owner's and a repository's name (audit P6-5: one owner of the rule), used by the pasted-link
// reader and the GitHub source alike. Platform-free.

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** Whether `owner/repo` can be a GitHub repository's name. */
export function validRepoName(owner: string, repo: string): boolean {
  return OWNER.test(owner) && REPO.test(repo) && repo !== "." && repo !== "..";
}
