# Codex review 6, round 17: answers

The review: `docs/reviews/codex-6/review-17.md` (commit `9983469`, `verdict=CHANGES`: new BR-92 to BR-94). All three
findings are taken. One production file changed: the sample generator `src/web/build/sample-bundle.ts`, a build
script that runs only when `npm run sample:bundle` is run by hand. Its output, `src/web/build/sample-files.ts`, is
unchanged; no golden report changed and no dependency was added.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-92. Two test paths still start bare `git` from their working directories | Yes | The sample generator starts Git at `gitBinary()` (absolute `PATH` entries only) with its existing offline environment; the isolation test's `ls-remote` does the same with its existing environment. | **`test/fixture-git-calls.test.ts`.** A temporary repository holds an executable `git` that leaves a marker; `PATH` starts with `.`; the generator's `readSampleTree("HEAD", thatRepo)` runs from it. It must not start that program (no marker). **Before the fix:** the marker was created: the generator ran the folder's `git`. The isolation test's call is covered by the guard below, which now scans that file too. |
| BR-93. The spawn guard drops coverage for dynamic imports and misses shell commands | Yes: test only | `test/helpers/spawn-guard.ts` also follows `await import("node:child_process")` (destructured or as a namespace) and element access with a literal key (`cp["execFileSync"]`; a key it can't read is reported). Any `exec`/`execSync` call or shell `-c` line is reported unless the command line is on a short approved list (only `command -v git` today). A literal `git` is always reported; `gitBinary()` is allowed only in the files allowed to start Git. The guard now runs over every test file (the allowed helpers included) and over all of `src/`, with one reviewed exception: the browser opener in `src/node/open.ts`, whose program comes from `findProgram`. | **Guard samples:** the dynamic-import destructure, the dynamic-import namespace, `cp["execFileSync"]`, `execSync("command git --version")` and `sh -c ls` must each be reported. **Before the fix:** none of the five was reported. **Scans:** before the fix the `src/` scan found 3 offenders (the generator's bare `git`, and the two calls in `open.ts`) and the test scan 14 (the allowed files' bare `git`, now `gitBinary()`). |
| BR-94. The identity regression can fail because of unrelated caller variables | Yes: test only | The test spreads the caller's environment first and then sets `name` and `email`, so a caller's lowercase `name` or `email` can't overwrite them. | With `name` and `email` exported by the caller, the test passes; **before the fix** the author assertion failed while `GIT_DIR` was still removed (Codex's reproduction). |

## Notes

- **Checks run.** `npm test` passes: 78 files, 931 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass. `npm run sample:bundle` regenerates `sample-files.ts` byte for byte.
- **The `open.ts` exception.** The browser opener runs `open`, `explorer.exe` or `xdg-open` at the absolute path
  `findProgram` finds (the same resolver as Git's). The guard can't read a program chosen at run time, so the file is
  named as a reviewed exception; any other unreadable program in `src/` fails the scan.
