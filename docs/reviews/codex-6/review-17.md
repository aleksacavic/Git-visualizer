# Codex review 6, round 17

**Commit reviewed** `9983469a27c9ece5092a7310bd54e2048837f1b2`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**

Reviewed `9983469a27c9ece5092a7310bd54e2048837f1b2`, including the round-16 fixes in `a4781ab520bae89489a22a8b129760577c8a9660`. The blob-ID test now uses an absolute Git path. Two other paths exercised by the test suite still resolve bare `git`.

## Round-16 fixes

- **BR-88 · Partly resolved.** The blob-ID path is fixed. In memory, the new regression passed with `gitBinary()` and failed with `fake` when I restored the bare program name. It covers `fixtureGit` only. The broader claim in the round-16 answers leaves out the two call sites in BR-92. [Regression test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:68)
- **BR-89 · Resolved.** The environment test recorded one call and forwarded none. Restoring forwarding alone made the current test fail at the nonexistent working directory. Dropping `env` separately still failed the assertion without forwarding a call. The parent test passed while leaving its fixture behind in the simulated filesystem. [Spawn mock](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:11)
- **BR-90 · Partly resolved.** All eight detection examples and the negative control passed with the bundled TypeScript parser. The parent regex missed four of the eight, so the positive regression fails without the fix. The guard reports an unreadable program once it recognizes the spawn call. It still misses ordinary calls before that check, including one form the parent regex caught. See BR-93. [Guard tests](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:81)
- **BR-91 · Resolved.** The helper reads only `name` and `email` from the supplied identity. The regression passed with the current helper and failed against the parent helper because the injected `GIT_DIR` survived. The assertion has a separate test-input problem in BR-94. [Fixture environment](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/repo.ts:15) · [Regression test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:59)

## Findings

- **BR-92 · Medium · Two test paths still start bare `git` from their working directories.** The isolation test starts it from `tmpdir()`, and the sample-generator tests call a generator that starts it from the repository it is given. With `.` first on `PATH`, an executable named `git` in either working directory is selected before the installed Git. The isolation test is allowlisted, and the generator is outside the guard’s scan. Use `gitBinary()` at both call sites, preserve their existing Git environments, and cover both invocations in the relative-`PATH` regression. [Isolation test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:97) · [Sample generator](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/sample-bundle.ts:63)
- **BR-93 · Low · The spawn guard drops coverage for dynamic imports and misses shell commands.** I passed it a source string that destructures `execFileSync` from `await import("node:child_process")` and calls `execFileSync("git", ["--version"])`. The new guard returned no findings, while the parent regex flagged the call. It also missed `cp["execFileSync"](...)` on a namespace import and `execSync("command git --version")`. Cover dynamic imports and literal element access, and require explicit approval for shell calls beyond the known discovery command. Add these examples to the guard’s tests. [Binding detection](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/spawn-guard.ts:20) · [Shell detection](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/spawn-guard.ts:8)
- **BR-94 · Low · The identity regression can fail because of unrelated caller variables.** If the caller exports lowercase `name` or `email`, the test’s environment spread overwrites its explicit identity. I reproduced the author assertion failing while `GIT_DIR` was still correctly removed. Spread the caller environment first, then set the two expected identity fields. [Identity regression](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:62)

## What checked out

All 28 bundled sample files matched their Git blobs. Two independent scans produced identical landing output. Both SVGs matched the scan model’s 16 boxes and 19 lines, the finding referenced the correct box, and hostile labels stayed escaped through page assembly. All 33 golden pages matched their inline assets and CSP hashes. Geist’s bytes and licence matched, and the viewer stylesheet excluded the website token layer.

Read-only harnesses passed 18 rate-limit cases and 24 token and contrast cases. Theme checks covered invalid or blocked storage, phone preference, and the button’s accessible name. I also inspected the viewer theme handoff, access links, scan and Stop handling, graph motion and keyboard evidence, and browser-scan privacy copy. The fix lengthened no file already over 400 lines.

The review was read-only and offline. The full npm suite, Chromium, typecheck, build, and D-35 runtime settings remain unverified in this review.

verdict=CHANGES