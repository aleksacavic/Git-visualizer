# Codex review 6, round 15: answers

The review: `docs/reviews/codex-6/review-15.md` (commit `b706a4c`, `verdict=CHANGES`: new BR-86 and BR-87). Both
findings are taken, and both are test-only: no production code changed. No golden report changed, no dependency was
added. Rather than fix the one call the review names, every test that ran Git on a fixture directly now goes through
one wrapper, and a test checks that no other test starts Git itself.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-86. The parity fixture's `fast-import` can run a caller's hook | Yes: test only | **`test/helpers/repo.ts`** exports `fixtureGit(cwd, args, { input, extra })`, which always runs Git with `fixtureEnv` (round 14: no caller `GIT_*`, no system or user file, hooks off, file transport only); `extra` can add an author but can't bring the caller's environment back. `makeRepo` uses it. The six direct Git calls left in the tests use it too: `github-parity` (`fast-import`, the one the review names), `audit-phase-1` (`sh`), `audit-phase-4` (`g`), `content` and `core-helpers` (`hash-object`), `github-source` (`log`). The residual note in `answers-14.md` that said these "run no hook" was wrong for `fast-import` (its ref update runs `reference-transaction`); this row replaces it. | **`test/fixture-git-calls.test.ts` (new), test (2):** no test file starts a `git` process itself except the helpers with controlled environments (`helpers/repo.ts`, `helpers/sample-git.ts`, the golden builder `golden/cases.ts`, which builds its environment from scratch), the sample-generator Git tests and the isolation tests, which give Git a caller's settings on purpose. **Before the fix:** `expected [ 'audit-phase-1.test.ts', …(5) ] to deeply equal []` (the six files above). |
| BR-87. The audit regression misses a dropped spawn environment | Yes: test only | The source-text check on the two audit suites is gone: the wrapper is the only way in, and its environment is checked where it is passed. The round-14 rewrite test now injects the caller's `url.*.insteadOf` through `GIT_CONFIG_PARAMETERS`, which the fixture's own `GIT_CONFIG_*` slots can't overwrite, and requires that `GIT_CONFIG_PARAMETERS` is gone from the fixture environment. | **`test/fixture-git-calls.test.ts`, test (1):** `node:child_process` is mocked to record what `execFileSync` is given. With `GIT_DIR` and a `GIT_CONFIG_PARAMETERS` setting in the caller's environment before the helper loads, `fixtureGit` must pass Git an environment without either, with hooks off, `GIT_ALLOW_PROTOCOL=file` and no system file. **Before the fix:** `fixtureGit is not a function`. **With `env` dropped from the wrapper's `execFileSync` call** (the mutation the review names, applied to the wrapper), the test fails again; restored, it passes. |

## Notes

- **Checks run.** `npm test` passes: 78 files, 924 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass.
- **Still outside `fixtureGit`, on purpose.** The golden builder (`test/golden/cases.ts`) builds Git's environment
  from scratch (PATH, its own global file, no system file). The sample-generator tests keep the controlled Git of
  rounds 9 to 12 (`helpers/sample-git.ts`, `helpers/git-config.ts`, `isolatedGit`, `gitIn`). The isolation tests run
  Git with a caller's settings on purpose, with a local hook that only touches a file. Tests that run the CLI still
  pass it the caller's environment, because the CLI's own Git (`src/node/git.ts`) is what they test, and it blocks
  every transport.
