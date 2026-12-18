# Codex review 6, round 11

**Commit reviewed** `d090195292e2dbc20fadc99d551534df8d2dca47`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Note** The first run stopped at the account's usage limit and the second was stopped by the provider's cybersecurity filter, neither with a review; this is the third run, unchanged.  
**Saved verbatim below.**

Reviewed `d090195292e2dbc20fadc99d551534df8d2dca47`, including the round-10 fixes in `4d3446b53b22aa42281ef000e6fa804f045c0e6b`. Approval is blocked by two rollover cases and a gap in the offline transport regression.

## BR-73 through BR-75

| Finding | Status | Regression evidence |
|---|---|---|
| **BR-73** | **Partly resolved.** The documentation correctly makes the first probe best effort and states the assumption for carrying old counts. The tracker’s behavior is unchanged. The new one-refusal guarantee still overstates what happens. | Both client replays pass with the parent’s client. Disabling best-effort mode makes both sweep groups fail. That verifies the change to the model’s expectations. BR-76 and BR-77 show where the model falls short. |
| **BR-74** | **Resolved.** A GitHub refusal uses its own reset. The wait is omitted when a later reset has been seen or the refusal supplies none. Local admission refusals still use the last observed reset. | Both new test bodies fail with the parent’s client. The held-body case borrows the next hour’s reset, and the headerless case borrows the earlier reset. Both pass with the fix. |
| **BR-75** | **Partly resolved.** The explicit HTTPS rewrite cases now use URL lookup only. The fixture checks its clone URL and allowlist before cloning. The reader enforcement checks still inherit system Git configuration. | I verified the allowlist values and confirmed that actual Git refuses a local `file://` listing with the empty list and accepts it with `file` enabled. The new value assertions catch widened helper allowlists. The parent’s transport test was left unrun because exercising its broken guard could connect. See BR-78. |

## Findings

**BR-76 · Medium · The first probe can overtake two startup requests that GitHub then refuses.** I reproduced this through the real client with mocked fetch, an exclusive quota of three, and a fixed limit. Five requests start before any count arrives. A spends the old hour’s last request. B and C spend two in the new hour and report only its reset. The first probe overtakes D and E and spends the last request. D and E both receive complete-header 403s. The model returns `skip` on the first refused startup request, so it never counts the second. Document that several already-sent startup requests can be refused before the scan halts. Add the overlapping replay and count startup refusals in the model instead of dropping the order. [architecture.md](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/architecture.md:607) · [rate-model.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/rate-model.ts:171)

**BR-77 · Medium · A refused probe releases another request while its 403 body is pending.** I replayed the documented drop from four requests an hour to two. The first probe received a 403 with the new reset and no remaining count. With its body held, the client released the probe slot and sent the waiting request, which also got a 403. The model delivers headers and body in one event and misses that interval. Keep the probe slot occupied through error classification, and close admission on a terminal refusal before waking waiting lanes. Cover this with a held-body replay. [client.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/client.ts:248) · [rate-model.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/rate-model.ts:191)

**BR-78 · Medium · The reader transport regression can still try a rewritten address.** Both reader environments permit system Git configuration. If `/etc/gitconfig` rewrites the fixture’s `file://` URL to HTTPS, the enforcement check gets a refusal for the wrong transport. If `gitIn` also regresses by dropping the empty allowlist when it invokes Git, the separate `headEnv` assertion still passes and the listing can attempt a connection. I verified the rewrite with URL lookup only. Use controlled Git configuration for the transport-invoking checks and assert the effective URL with the same wrapper before listing it. [landing-sample-git.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/landing-sample-git.test.ts:293) · [sample-git.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/sample-git.ts:17)

## What checked out

- All 47 rate test bodies passed in a read-only Node harness. I also reproduced the documented residual where the new limit drops below the old remaining count. Two already-admitted requests were refused, and the next request was refused locally. The earlier residuals for shared quotas, undated counts, and probes whose answers are lost still apply. [rate.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/rate.ts:99)
- All 28 bundled sample files matched the committed bytes. The landing graph and evidence table escape scan-derived text, and the live readout uses `textContent`. By inspection, the public CSP blocks connections, the viewer retains its sandbox and hash-based policy, and the theme, sign-in, request-access, keyboard, reduced-motion, and off-screen behavior showed no regression. The browser-scan privacy copy matches the reviewed path. [landing-graph.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/landing-graph.ts:175) · [viewer.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/viewer.ts:53)
- All 24 token checks and four branding-font checks passed in memory. All 33 golden reports matched the current inline assets and CSP hashes, including Geist. The font notice is present. Every code or test file changed by `4d3446b` is under 400 lines. [ui-tokens.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/ui-tokens.test.ts) · [THIRD-PARTY-NOTICES.txt](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/THIRD-PARTY-NOTICES.txt:340)

Verification was read-only and offline. The full npm suite, Chromium, the temporary-clone fixture suite, typecheck, and the build were unrun. I could not verify the D-35 model or reasoning setting.

verdict=CHANGES