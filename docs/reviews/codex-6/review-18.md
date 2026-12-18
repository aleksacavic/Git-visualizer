# Codex review 6, round 18

**Commit reviewed** `6edab4f183ef6e9b0f228b8203dfa2fe0386443f`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**

Reviewed `6edab4f183ef6e9b0f228b8203dfa2fe0386443f`, including the round-17 fixes in `314d9ec587137de37c3bc0d9571df650d0dae341`.

## Round-17 fixes

- **BR-92 · Resolved.** The generator and isolation test both use `gitBinary()` and preserve their existing Git environments. In a mocked subprocess replay, the generator chose `/usr/bin/git` with the fix and bare `git` with the parent code. The current repository scan also flagged each call site when I reverted it independently in memory. The generator’s runtime test has a separate false-pass case in BR-98. [Generator](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/sample-bundle.ts:63) · [Isolation test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/repo-helper-isolation.test.ts:97)
- **BR-93 · Partly resolved.** All five added examples passed with the bundled TypeScript parser and failed against the parent guard. An unreadable key on a recognized namespace also produced a diagnostic. The current scan found no test offenders and one source diagnostic from the reviewed opener. I verified that the opener resolves its handler with `findProgram` and sets `shell: false`. The committed parent yielded one additional diagnostic in each tree under the current guard. The counts of three source and fourteen test offenders in the answers did not reproduce. The remaining coverage gaps are BR-95 through BR-97. [Guard tests](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:101) · [Opener](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/node/open.ts:73)
- **BR-94 · Resolved.** With lowercase `name` and `email` set in the caller environment, the current assertion passed and the parent expression produced the caller’s identity. Both dropped `GIT_DIR`. The test fails without the fix under those inputs. Set them explicitly in the test so a clean CI environment also exercises the collision. [Identity test](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:59)

## Findings

- **BR-95 · Low · The guard misses subprocesses started with `shell: true`.** A `spawnSync` call for `printf` with `{ shell: true }` produced no diagnostic in the parser replay. Node runs that call through a shell, so the same pattern can reintroduce shell execution without tripping the test. Check the spawn options before accepting a program and require approval for shell-enabled calls. [spawn-guard.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/spawn-guard.ts:67)
- **BR-96 · Low · Inline dynamic imports escape the guard.** A direct `.spawnSync` call on `(await import("node:child_process"))` produced no diagnostic when its program was bare `git`. The guard recognizes dynamic imports only in variable initializers. Recognize the inline form or flag child-process imports whose uses the guard cannot classify. [spawn-guard.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/helpers/spawn-guard.ts:31)
- **BR-97 · Low · The source scan grants broader exceptions than the review records.** An unrelated source file can start Git through `gitBinary()` and pass because every file under `src/` gets `allowGit: true`. A second `execFile` with an unreadable program in `open.ts` also passes because both diagnostics match the same exception after line numbers are removed. Limit Git approval to the existing callers of the shared resolver and require exactly one matching opener diagnostic. Document the scanned extensions too. The current test scan accepts `.ts` only, so it would skip a `.test.js` file. [Source and test scans](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:128) · [Architecture notes](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/architecture.md:1956)
- **BR-98 · Low · The generator regression passes when Git cannot start.** The fixture is an empty directory, and the test accepts any exception as long as the marker is absent. A mocked `ENOENT` passed both assertions. Use a committed sample fixture and assert that its sample is read successfully while the marker stays absent. [Generator regression](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/fixture-git-calls.test.ts:83)

## What checked out

All 28 committed sample files matched the bundle byte for byte. Independent scans produced identical landing markup. Each drawing matched the scan model’s 16 boxes and 19 lines, the text alternative covered all 19 lines, and the RLS finding pointed to `invoices`. A hostile label stayed escaped through page assembly. All 33 golden reports matched their inline assets and CSP hashes, and I verified the Geist bytes and license.

Read-only checks passed for rate-limit replays, folder listing limits, feed updates, tokens and contrast, the theme cycle and accessible labels, and the landing and viewer CSP strings. I inspected the viewer theme handoff, access links, Stop handling, keyboard tracing, off-screen pause, reduced motion, and privacy copy. No changed code or test file exceeded 400 lines.

The review was offline and read-only. The full npm suite, Chromium, typecheck, build, and D-35 runtime settings remain unverified in this review.

verdict=APPROVE
