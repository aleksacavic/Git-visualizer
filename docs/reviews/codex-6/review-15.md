# Codex review 6, round 15

**Commit reviewed** `b706a4cbfbbf403351d037675233e46e0be604a9`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**


Reviewed `b706a4cbfbbf403351d037675233e46e0be604a9`, including the fixes in `d493602ec316996001a248184f2c3baa5e943da6`.

### Round-14 fixes

- **BR-83 · Resolved in both audit suites.** I captured the environment each wrapper passes to Git and verified with read-only Git lookups that hooks are disabled and the local clone URL survives the caller’s rewrite. Both new tests fail against the parent. They still miss regressions in the current implementation, as described in BR-87. [Phase 1](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-1.test.ts:15) · [Phase 4](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-4.test.ts:67)
- **BR-84 · Resolved.** Loading the helper allocates no temporary HOME. The test fails against the parent because `fixtureEnv` is absent. It also fails on its directory assertion when the old HOME allocation is restored in memory while keeping the new API. [Fixture helper](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:18) · [Regression test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:84)
- **BR-85 · Resolved.** With the filter removed in memory, real Git reads `undergit.callerOnly=yes` and the new test fails. It passes against the parent, which already filters `GIT_*`. [Regression test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:76)

### Findings

**BR-86 · Medium · The parity fixture’s `fast-import` can run a caller’s hook.** The direct invocation inherits the caller’s environment and configuration. `fast-import` updates `refs/heads/main` through a ref transaction, so a developer’s shared `reference-transaction` hook can run during `npm test` and contact a service. An inherited `GIT_DIR` can also redirect the import outside the fixture. Pass `fixtureEnv()` to the stdin-based invocation, add an offline regression that inspects the environment passed to Git, and correct the residual note’s claim that this command cannot run hooks. [Parity fixture](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/github-parity.test.ts:145) · [Residual note](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/reviews/codex-6/answers-14.md:17)

**BR-87 · Low · The audit regression misses a dropped spawn environment.** I removed `env: GIT_ENV` from the phase-1 wrapper in memory. The source assertion still passed, although the real subprocess would inherit the caller’s environment again. The helper test also passed with filtering removed in a clean shell because the helper overwrites the injected `GIT_CONFIG_*` slots. Exercise the wrappers with a mocked subprocess that checks the environment they actually pass, and inject the rewrite through `GIT_CONFIG_PARAMETERS` so it survives the mutation. [Regression tests](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:89) · [Phase-1 wrapper](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/audit-phase-1.test.ts:16)

### What checked out

All 28 bundled sample files matched HEAD, and all 33 golden HTML files matched the current inline assets and CSP hashes. Read-only harnesses passed 13 rate-turn cases and 33 branding, contrast, and token cases. I checked graph evidence and escaping, reduced-motion and off-screen controls, theme handoff to the viewer, access links, and the browser-scan privacy copy. The sample-generator tests’ controlled Git setup and the production readers’ empty transport allowlists also checked out.

The review was read-only and offline. The full npm suite, Chromium, typecheck, and build remain unverified. I could not verify the D-35 model and reasoning setting.

verdict=CHANGES