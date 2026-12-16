// The planned CSPs of docs/architecture.md §8 and §9, for the browser checks of the GitHub source (the test in a
// Chromium worker, and the live check of step B): the app page's, without frame-src (which needs the viewer), and the
// scan worker's own. codeload.github.com is in neither (step A0: the archive doesn't work from a browser).
export const PAGE_CSP =
  "default-src 'self'; script-src 'self'; connect-src 'self' https://api.github.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
export const WORKER_CSP = "default-src 'none'; connect-src https://api.github.com";
/** The headers GitHub's API exposes to cross-origin readers. */
export const GITHUB_EXPOSES =
  "ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset, X-OAuth-Scopes, X-Accepted-OAuth-Scopes, X-Poll-Interval, X-GitHub-Media-Type, X-GitHub-SSO, X-GitHub-Request-Id, Deprecation, Sunset";
