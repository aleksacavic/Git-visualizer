# Codex review 6, round 12

**Commit reviewed** `219b1eebb35a1675f5f8c03f8ab46bee2d21acd8`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**


Reviewed `219b1eebb35a1675f5f8c03f8ab46bee2d21acd8`, including the round-11 fixes in `fe6b567e2824a33b443f0ddd318783b1083030b4`.

## BR-76 through BR-78

| Finding | Status | Regression evidence |
|---|---|---|
| **BR-76** | **Partly resolved.** The documentation correctly allows several already-sent startup requests to be refused, and the model counts them. The guarantee that nothing is sent after the first refusal is read still has a race. See BR-79. | The five-request replay passes with both the patched and parent clients. It pins the documented outcome. With the tracker’s closed-admission check disabled in memory, 11 of 16 sweeps failed. |
| **BR-77** | **Resolved for the reported interleaving.** The refused probe keeps its slot through body classification. Admission closes before `end` wakes its waiters. | The held-body replay passes with the patch and fails against the parent. Restoring early release or removing `close` separately also fails. In both cases the mock sees five sends and two refusals, where the test expects four and one. |
| **BR-78** | **Partly resolved.** The reader listings use controlled configuration and check the effective URL through the same wrapper before using transport. The generator’s partial-clone preflight checks only `origin`. See BR-80. | Read-only Git lookups confirmed that the rewrite changes the effective URL, and the controlled local listing failed with `transport 'file' not allowed`. The full parent-versus-patch fixture test requires temporary clones and was outside this review’s read-only constraints. |

## Findings

**BR-79 · Medium · An admitted lane can call `fetch` after admission closes.** I reproduced this through the real client with mocked fetch and two lanes. A receives a 403 from the old hour and its body is held. B reports a positive count in the new hour. When B’s body finishes, its lane admits C. A’s body then finishes and closes admission before C resumes from `await this.start()`. C still calls `fetch`, with `shared.closed` already `true`. The existing replays cover a lane still waiting for admission and a request begun after closure. Add a replay for the gap between admission and dispatch, and make the final admission check and `fetch` invocation synchronous with each other. [client.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/client.ts:232) · [architecture.md](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/architecture.md:626)

**BR-80 · Medium · The partial-clone preflight checks only one promisor remote.** The generator inherits system Git configuration. If that configuration defines a second promisor remote with an HTTPS URL, the preflight still passes because `origin` resolves to the local fixture. If the reader’s lazy-fetch protections regress, Git can try the second remote. I confirmed with configuration and URL lookups that the second promisor can be present while the first still resolves locally. Give the generator fixture a controlled Git configuration and assert that its sole effective promisor remote is the local source before reading missing objects. [landing-sample-git.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/landing-sample-git.test.ts:220) · [sample-bundle.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/sample-bundle.ts:42)

## What checked out

- All 84 selected rate, token, and branding-font test bodies passed in a read-only Node harness. I also replayed the documented drop below the old remaining count. Two already-sent requests were refused, and a later attempt was refused locally. The other stated residuals still apply, including shared spending and probes whose answers are lost. The split sweep covers tracker ordering, and the client replay exercises the held-body case. [rate-model.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/rate-model.ts:98)
- By inspection, the fallback tree listing still enforces the entry and truncation limits. The app keeps Stop available during a scan, uses verified totals for the feed, and marks outstanding file reads interrupted on failure. [folders.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/folders.ts:27) · [main.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/main.ts:158) · [feed.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/feed.ts:224)
- All 28 bundled sample files matched their committed Git blobs, and all 33 golden reports matched the current inline assets and CSP hashes. I checked graph and table escaping, the evidence readout, keyboard and motion handlers, theme propagation, access links, and the browser-scan privacy copy by inspection. The public CSP blocks connections, the viewer retains its sandbox and hash-based policy, and Geist’s license notice is present. Every code and test file changed by the fix is under 400 lines. [landing-graph.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/landing-graph.ts:175) · [viewer.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/viewer.ts:74) · [THIRD-PARTY-NOTICES.txt](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/THIRD-PARTY-NOTICES.txt:340)

Verification was read-only and offline. The full npm suite, Chromium, the temporary-clone suite, typecheck, and build were unrun. I could not verify the D-35 model or reasoning setting.

verdict=CHANGES