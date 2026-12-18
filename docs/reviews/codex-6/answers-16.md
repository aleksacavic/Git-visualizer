# Codex review 6, round 16: answers

The review: `docs/reviews/codex-6/review-16.md` (commit `3972385`, `verdict=CHANGES`: new BR-88 to BR-91). All four
findings are taken. All are test-only: no production code changed. No golden report changed, no dependency was added
(the guard uses the TypeScript that ts-morph already bundles, as `src/core/ts.ts` does).

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-88. The blob-ID test can execute a program from the temporary directory | Yes: test only | `fixtureGit` starts Git at the absolute path the CLI's own resolver finds (`gitBinary` in `src/node/git.ts`: absolute `PATH` entries only), never `git` looked up through `PATH`. The other places allowed to start Git themselves do the same: the golden builder (`golden/cases.ts`), `helpers/sample-git.ts` and the sample-generator Git tests. | **`test/fixture-git-calls.test.ts`.** A temporary folder holds an executable named `git` that leaves a marker and prints `fake`; `PATH` starts with `.`; `fixtureGit(thatFolder, ["--version"])` must print `git version …` and leave no marker. **Before the fix:** `expected 'fake' to match /^git version /` (the folder's program ran). |
| BR-89. The spawn regression leaves a Git repository behind on every run | Yes: test only | The `node:child_process` mock now only records what `execFileSync` is given and returns an empty result while the environment test runs; nothing is started, and the working folder is a placeholder that doesn't exist. A wrapper that dropped its environment can't reach the injected `GIT_DIR` either. | The environment test still fails with `env` dropped from the wrapper (round 15's check); it no longer creates a repository on any run. |
| BR-90. The direct-call guard misses ordinary TypeScript syntax | Yes: test only | **`test/helpers/spawn-guard.ts` (new)** reads each test file's syntax: imports from `node:child_process` or `child_process` (named, aliased, default, namespace, or `require`), and every call to a spawning function through them. A call is reported when its program is `git`, when it is a shell (`sh`, `bash`, …) or `execSync`/`exec` command line that runs `git` as a command (`command -v git` doesn't), or when its program isn't a literal the guard can read (a variable, for instance). `process.execPath` is allowed. The guard test runs it over every test file outside the allowed helpers. | **Two new tests** on sample sources: it must report Git started with a space before the call, through an alias, a namespace, a default import, a variable, a shell, `execSync` and `require`, and must let `find`, `process.execPath` and `sh -c "command -v git"` through. **Before the fix** the guard was a regular expression; on the same eight samples it reported four (`[false, false, true, true, false, false, true, true]`): the space before the call, the alias, the variable and the shell went unseen. |
| BR-91. `extra` can restore the caller settings the wrapper filters | Yes: test only | `fixtureEnv` and `fixtureGit` take an `identity` (`name`, `email`) and map it to Git's author and committer variables themselves; no other key can be passed. The two audit suites name their authors that way. | **`test/fixture-git-calls.test.ts`.** With `GIT_DIR` in the caller's environment, `fixtureEnv` called with a name and email plus the caller's whole environment spread into the same object must still leave `GIT_DIR` out and keep hooks off. **Before the fix:** `expected '/nonexistent/elsewhere.git' to be undefined`. |

## Notes

- **Checks run.** `npm test` passes: 78 files, 928 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass.
- **What the guard can't see.** A program name built at run time is reported as unreadable rather than allowed, so
  it errs toward failing. A spawn reached through a module outside `test/` (the CLI under test, run with
  `process.execPath`) is outside its reach by design: the CLI's own Git is `src/node/git.ts`, which uses the same
  absolute resolver and blocks every transport.
