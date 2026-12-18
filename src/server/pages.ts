// The few pages the server writes itself (docs/architecture.md §9): "not approved yet" for a signed-in person without
// an active grant, and the answer to the access-request form. Fixed text only: nothing from a request is ever put
// into them. Styled by the public site's stylesheet (/site/site.css), under the site's CSP, with the site's footer
// (the source code and the third-party notices, audit P6-12).
import { ICON_LINKS, SITE_FOOTER } from "./links.ts";
import { MARK } from "../report/mark.ts";

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · UnderGit</title>
${ICON_LINKS}
<script src="/site/theme.js"></script>
<link rel="stylesheet" href="/site/site.css">
</head>
<body>
<header class="top-bar"><div class="top-bar-inner"><a class="site-home" href="/">${MARK}<span class="top-title">UnderGit</span></a></div></header>
<main class="main site-main">
<section class="section"><div class="section-head"><h1 class="site-title">${title}</h1></div>
${body}
</section>
</main>
${SITE_FOOTER}
</body>
</html>
`;
}

export const NOT_APPROVED_PAGE = page(
  "Not approved yet",
  `<div class="card site-card"><p>You are signed in, but UnderGit is open only to people the owner has approved, and you aren't one of them yet.</p>
<p><a href="/#request">Request access</a> on the home page. The owner reads every request.</p></div>`,
);

/** The reason is one of the fixed `JwtFailure` words, never text from the request. */
export const notSignedInPage = (reason: string): string => page(
  "Sign-in didn't come through",
  `<div class="card site-card"><p>Cloudflare's sign-in didn't reach UnderGit, so it can't tell who you are.</p>
<p><a href="/cdn-cgi/access/logout">Sign out</a>, then <a href="/app/">Sign in again</a> with the email the owner approved. Not approved yet? <a href="/#request">Request access</a>.</p>
<p class="muted">Reason: ${reason.replace(/[^a-z-]/g, "")}</p></div>`,
);

export const REQUEST_RECORDED_PAGE = page(
  "Request recorded",
  `<div class="card site-card"><p>Thank you. Your request is recorded. If the owner approves it, you can sign in with this email at <a href="/app/">/app/</a>.</p>
<p>Nothing else happens until then, and you won't be sent anything else.</p><p><a href="/">Back to the home page</a></p></div>`,
);

export const REQUEST_INVALID_PAGE = page(
  "Check the form",
  `<div class="card site-card"><p>The request couldn't be read. Give one email address, and a note of at most 500 characters if you like.</p>
<p><a href="/#request">Back to the form</a></p></div>`,
);

export const REQUEST_LIMIT_PAGE = page(
  "Too many requests today",
  `<div class="card site-card"><p>UnderGit takes only a few access requests a day. Please try again tomorrow.</p><p><a href="/">Back to the home page</a></p></div>`,
);

export const UNAVAILABLE_PAGE = page(
  "Try again later",
  `<div class="card site-card"><p>UnderGit couldn't take this request just now. Please try again later.</p><p><a href="/">Back to the home page</a></p></div>`,
);
