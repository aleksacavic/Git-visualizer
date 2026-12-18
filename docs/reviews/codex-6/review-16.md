# Codex review 6, round 16

**Commit reviewed** `3972385fed0528292350d84de56b3e30b8571a77`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**

Reviewed `3972385fed0528292350d84de56b3e30b8571a77`, including the round-15 fixes in `03c4040a7d03988fa5ff5b9841bf3adbdc6411ad`.

### Round-15 fixes

- **BR-86 · Resolved.** The parity fixture passes its `fast-import` stream through `fixtureGit`, which strips the caller’s Git configuration and disables hooks. The answers also correct the earlier claim about `reference-transaction` hooks. I replayed the direct-call assertion against the parent and it flagged all six original call sites. It passed on the reviewed commit. [Parity fixture](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/github-parity.test.ts:144) · [Regression test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:47)
- **BR-87 · Resolved.** The new assertion inspects the environment passed to `execFileSync`. In memory, it passed on the reviewed helper, failed against the parent because `fixtureGit` was absent, and failed independently when I removed either the `env` option or the `GIT_*` filter. A read-only Git lookup also confirmed that the injected `GIT_CONFIG_PARAMETERS` changes the local URL when the setting reaches Git. [Spawn assertion](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:27) · [URL rewrite test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:89)

### Findings

- **BR-88 · Medium · The blob-ID test can execute a program from the temporary directory.** The test now starts bare `git` with `tmpdir()` as its working directory. If a relative `PATH` entry such as `.` precedes the installed Git and the temporary directory contains an executable named `git`, `npm test` runs that executable with the developer’s permissions. I confirmed Node’s lookup behavior using only the installed Git. Resolve Git to an absolute path using the existing CLI resolver before spawning it, and add a regression for relative `PATH` entries. [Blob-ID test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/content.test.ts:22) · [Fixture wrapper](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:36) · [CLI resolver](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/node/git.ts:58)
- **BR-89 · Low · The spawn regression leaves a Git repository behind on every run.** Its mock forwards `git init` to the real subprocess, and cleanup only restores environment variables and clears the recorded calls. If `env` is dropped, the real `init` also sees the injected `GIT_DIR` before the assertion runs. Return a stub result from the mock and use a placeholder working directory. [Subprocess mock](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:10) · [Temporary directory](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:34)
- **BR-90 · Low · The direct-call guard misses ordinary TypeScript syntax.** I added calls in memory with a space before `(`, an aliased import, and a variable holding the executable name. Each passed the guard. Enforce the allowed subprocess call sites with a syntax-aware check and cover those forms in its tests. [Direct-call guard](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:57)
- **BR-91 · Low · `extra` can restore the caller settings the wrapper filters.** The current callers supply fixed author fields. The option accepts arbitrary keys, though, and spreads them after the safeguards. An in-memory call with `extra: { ...process.env }` restored the injected `GIT_DIR`. Accept explicit identity fields and map them to Git variables inside the helper. [Environment construction](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:12)

### What checked out

The golden builder uses a separate home and local clone sources. The sample-generator tests check the clone URL and promisor remote before allowing local transport. The isolation tests use a local marker hook and a lookup that opens no transport. The CLI retains its empty transport allowlist.

All 28 bundled sample files matched HEAD byte for byte, and all 33 golden pages matched the current inline assets and CSP hashes. Read-only harnesses passed 13 rate-limit cases, 33 branding, contrast, and token cases, and the theme storage and button checks. I also inspected the folder-list caps, scan Stop control, feed updates, graph evidence and escaping, reduced-motion and keyboard handling, viewer theme handoff, access links, and browser-scan privacy copy. The fix grew no file already over 400 lines.

The review was read-only and offline. The full npm suite, Chromium, typecheck, and build remain unverified in this review. I could not verify the D-35 model and reasoning setting.

verdict=CHANGES