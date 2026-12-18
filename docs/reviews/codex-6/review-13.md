# Codex review 6, round 13

**Commit reviewed** `5489c97ffdc1f18f63fec814de368108c68d210e`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**


Reviewed `5489c97ffdc1f18f63fec814de368108c68d210e`, including the round-12 fixes in `7ce03c5a031e1c613875189c04cdcdb0789ecece`.

## Round-12 fixes

- **BR-79 · Resolved.** The final admission check and `fetch` run in the same synchronous turn. The two-lane replay passed at all 41 microtask offsets on the fixed client. On the parent, C called `fetch` after admission closed at offset 4. Already-sent requests can still be refused. The tracker retains the charge for an admitted request that ends unsent, which has no effect once admission is permanently closed. [client.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/client.ts:229) · [github-rate-turn.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/github-rate-turn.test.ts:233)
- **BR-80 · Resolved for the reported reader path.** The test-only `child_process` mock supplies controlled configuration to both readers. The preflight requires a single promisor, `origin`, and checks that it resolves to the local fixture. Using actual Git lookup output, I verified that the new preflight rejects a second HTTPS promisor and that the old origin-only check accepts the same configuration. The production generator still reads system Git configuration and blocks Git transports with its empty allowlist. Fixture creation has a separate gap in BR-81. [git-config.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/git-config.ts:15) · [landing-sample-git.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/landing-sample-git.test.ts:239)

## Findings

**BR-81 · Medium · Fixture creation inherits caller Git configuration before the preflight.** Both new BR-80 tests call `partial()`, which commits the fixture source before `configured()` runs. I confirmed with a mocked subprocess that the fixture commit inherits caller-supplied `core.hooksPath`. A developer whose shared hooks perform a remote check can therefore make ordinary `npm test` reach the network before the clone or reader guards run. Give fixture setup a controlled Git environment for `init`, `add` and `commit`, and assert that caller Git configuration stays out of those invocations. [landing-sample-git.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/landing-sample-git.test.ts:203) · [repo.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:7)

**BR-82 · Low · The BR-79 replay misses request-count regressions.** Removing `this.requests--` still passes the replay. In the race it exercises, the client then reports three requests with only two calls to `fetch`. Assert that `client.requests` equals the recorded send count at each offset. I verified that this assertion passes on the fix and fails with the decrement removed. [github-rate-turn.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/github-rate-turn.test.ts:259) · [client.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/client.ts:234)

## What checked out

- All 52 selected rate-limit, branding and hero-token test bodies passed in a read-only Node harness, including all eight hour-turn model sweeps. By inspection, the fallback tree limits, running scan’s Stop control, and feed handling of verified totals and interrupted reads still hold.
- All 28 bundled sample files matched their committed blobs. All 33 golden reports matched the current inline assets and CSP hashes. I checked the graph’s escaping and evidence readout, motion controls, theme propagation, access links, viewer sandbox, browser-scan privacy copy and Geist notice. Every code and test file changed by the fix is under 400 lines.

The review was read-only and offline. The full npm suite, Chromium, temporary-clone suite, typecheck and build were unrun. I could not verify the D-35 runtime setting.

verdict=CHANGES