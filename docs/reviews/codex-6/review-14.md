# Codex review 6, round 14

**Commit reviewed** `e59e202acbec78e40376821f80a06094fd116751`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**

Reviewed `e59e202acbec78e40376821f80a06094fd116751`, including the round-13 fixes in `ad117d48823779c54b32e0e444c1ea368f654b97`.

## Round-13 fixes

- **BR-81 · Resolved for the reported `makeRepo` path.** Fixture creation for the landing sample removes caller `GIT_*` settings, disables system and global configuration, and turns off hooks before the first Git invocation. All three regression assertions passed with the fix and failed against the parent in a read-only harness that mocked fixture writes and hook execution and used real Git configuration lookups. The separate audit fixtures in BR-83 still inherit caller settings. [repo.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:10) · [repo-helper-isolation.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:40)
- **BR-82 · Resolved.** The replay passed at all 41 offsets. Removing `this.requests--` in memory caused the new assertion to fail at offset 4 with three counted requests and two `fetch` calls. The same mutation passed with the old assertion set. [github-rate-turn.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/github-rate-turn.test.ts:262) · [client.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/client.ts:236)

## Findings

**BR-83 · Medium · Audit fixture setup can still take `npm test` online.** The phase-1 audit spreads the caller’s Git environment into fixture commits and clones. The phase-4 nested fixture also inherits it when committing. A developer’s shared pre-commit hook can therefore contact a service during either suite. The phase-1 clone can also follow a caller-configured rewrite of its local `file://` URL. Read-only Git lookups confirmed that both wrappers see the caller’s hook path and URL rewrite. Route the audit fixture commands through shared Git isolation, disable hooks, and limit clone transports to `file`. Add an offline regression for these paths and update the residual note. [audit-phase-1.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-1.test.ts:15) · [partial-clone setup](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-1.test.ts:63) · [audit-phase-4.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-4.test.ts:67) · [answers-13.md](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/reviews/codex-6/answers-13.md:17)

**BR-84 · Low · Each fixture-helper load leaves a temporary HOME behind.** The module allocates it at import time, including in suites that only use `tempDir`. The isolation suite loads the helper four times and its cleanup leaves all four allocations behind. Put the HOME under the fixture’s cleanup root and remove that root if setup fails. [repo.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:10) · [repo-helper-isolation.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:23)

**BR-85 · Low · The BR-81 tests miss a regression in `GIT_*` filtering.** Restoring the spread of `process.env` alone let all three tests pass in the harness. Git’s explicit hooks override masks the inherited hook path, and the scope assertion allows command-scope settings. Inject a harmless caller-only config key and assert that fixture Git cannot read it. [repo.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:12) · [repo-helper-isolation.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:61)

## What checked out

- All 13 rate-turn test bodies and 33 branding, hero and UI token test bodies passed in read-only Node harnesses. The fallback tree caps, running scan’s Stop control, and feed handling of verified totals and interrupted reads held on inspection.
- All 28 bundled sample files matched committed Git blobs. All 33 golden HTML files matched the current inline assets and CSP hashes. I checked graph evidence and escaping, theme handoff to the sandboxed viewer, access links, Geist licensing and browser-scan privacy copy. No code or test file touched by the round-13 fix exceeds 400 lines.
- The landing clone wrapper kept its local URL under caller rewrite settings. The production CLI and sample generator still read developer Git configuration and set an empty transport allowlist. Git rejected a local transport even with an explicit protocol-specific allow.

The review was read-only and offline. The full npm suite, Chromium, temporary-clone integration suite, typecheck and build were unrun. I could not verify the D-35 model and reasoning setting.

verdict=CHANGES