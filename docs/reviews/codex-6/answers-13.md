# Codex review 6, round 13: answers

The review: `docs/reviews/codex-6/review-13.md` (commit `5489c97`, `verdict=CHANGES`: new BR-81 and BR-82). Both
findings are taken. Both are test-only fixes: no production code changed. Nothing in `docs/04-v0.1-spec.md`,
`design-system/README.md`, `README.md` or `docs/architecture.md` described what changed. No golden report changed,
no dependency was added.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-81. Fixture creation inherits caller Git configuration before the preflight | Yes: test only | **`test/helpers/repo.ts`**, which every test's throwaway repository goes through (`makeRepo`, used by `partial()` and about twenty other test files). Its Git used to run with the caller's whole environment, any `GIT_*` variable included, and `HOME` set to the shared temporary folder, so a global file named by `GIT_CONFIG_GLOBAL`, a `GIT_CONFIG_COUNT` setting or `$XDG_CONFIG_HOME/git/config` reached it. Now no `GIT_*` variable is passed on, no system file is read (`GIT_CONFIG_NOSYSTEM=1`), the user file is `/dev/null`, `HOME` and `XDG_CONFIG_HOME` are a fresh empty folder made for the helper, and every call runs with `-c core.hooksPath=/dev/null`. Fixed authors and dates are unchanged, so commit ids are too. | **`test/repo-helper-isolation.test.ts` (new).** The caller's settings are put in place, then the helper is loaded afresh (`vi.resetModules`), as a developer's shell would supply them before the tests start. (1) A `core.hooksPath` given through `GIT_CONFIG_COUNT`/`KEY_0`/`VALUE_0`, pointing at a `pre-commit` hook that leaves a marker file: a fixture commit must not run it. (2) The same hook path in a global file named by `GIT_CONFIG_GLOBAL`. (3) The fixture's Git must read no configuration file but its own repository's (`config --list --show-scope`: only `local` and `command`). **Before the fix:** (1) and (2) `expected true to be false` (the hook ran), (3) `expected [ 'global' ] to deeply equal []`. All three pass after it. The hook only touches a local file; nothing contacts the network. |
| BR-82. The BR-79 replay misses request-count regressions | Yes: test only | **`test/github-rate-turn.test.ts`**, the BR-79 replay. At every microtask offset it now also requires that `client.requests` equals the number of `fetch` calls the mock recorded. | **With `this.requests--` removed from `client.ts`** (the regression the review names), the replay fails: `k=4: requests counted against fetch calls (BR-82): expected 3 to be 2`. With the line restored it passes at all 41 offsets. |

## Notes

- **Checks run.** `npm test` passes: 77 files, 919 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass.
- **What BR-81 leaves.** Tests that run Git outside `makeRepo` (the sample generator's tests, which already control
  configuration through `test/helpers/git-config.ts` and `isolatedGit`, and the CLI's own Git in `src/node/git.ts`)
  are unchanged. The production CLI and the sample generator still read the developer's own Git configuration, as
  before; both block every transport.
