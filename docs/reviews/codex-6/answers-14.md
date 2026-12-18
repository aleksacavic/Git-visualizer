# Codex review 6, round 14: answers

The review: `docs/reviews/codex-6/review-14.md` (commit `e59e202`, `verdict=CHANGES`: new BR-83 to BR-85). All three
findings are taken. All are test-only: no production code changed. No golden report changed, no dependency was added.
`answers-13.md`'s residual note is superseded by the BR-83 row below.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-83. Audit fixture setup can still take `npm test` online | Yes: test only | **`test/helpers/repo.ts`** now exports `fixtureEnv(extra)`, the one Git environment for test fixtures: no caller `GIT_*` variable, no system file, `/dev/null` for the user file, HOME and XDG_CONFIG_HOME, hooks off (`core.hooksPath=/dev/null` through `GIT_CONFIG_COUNT`), and `GIT_ALLOW_PROTOCOL=file`, so a fixture clone can use the local file transport and nothing else. `makeRepo` uses it. **`test/audit-phase-1.test.ts`** builds its `GIT_ENV` (fixture commits and the partial clone) from `fixtureEnv`, and **`test/audit-phase-4.test.ts`** builds the nested fixture's Git environment from it too; neither spreads the caller's environment into Git any more. | **`test/repo-helper-isolation.test.ts`.** (1) With a caller rewrite of `file:///` to `https://127.0.0.1:9/` put in place before the helper loads, `fixtureEnv()` carries only its own `GIT_CONFIG_KEY_0` (`core.hooksPath`), allows `file` alone, and `ls-remote --get-url file:///x` (a lookup; nothing connects) still gives `file:///x`. (2) Both audit suites build their fixtures' Git environment with `fixtureEnv(` and spread no caller environment beside the fixture's author settings. **Before the fix:** (1) `fixtureEnv is not a function`; (2) `audit-phase-1.test.ts: expected … to match /fixtureEnv\(/`. With the `GIT_*` filter removed, (1) fails again. |
| BR-84. Each fixture-helper load leaves a temporary HOME behind | Yes: test only | The helper allocates nothing: HOME and XDG_CONFIG_HOME are `/dev/null`, which Git treats as having no files (the user file is `/dev/null` already). Checked by hand: `init`, `add`, `commit`, `config --list` and `ls-remote --get-url` all work in that environment. | **Test (3):** neither HOME nor XDG_CONFIG_HOME of `fixtureEnv()` is a directory. **Before the fix** `fixtureEnv` didn't exist (`fixtureEnv is not a function`); the round-13 helper's HOME was a fresh folder from `mkdtempSync`, made at every load and never removed, which the same assertion rejects. |
| BR-85. The BR-81 tests miss a regression in `GIT_*` filtering | Yes: test only | **Test (4):** a caller-only key, `undergit.calleronly`, is passed through `GIT_CONFIG_PARAMETERS` (what `git -c` hands down), which nothing in the fixture's own settings overwrites or masks, and the fixture's Git must not read it. A first attempt through `GIT_CONFIG_COUNT` was masked by the fixture's own `GIT_CONFIG_COUNT` and passed even with the filter removed, so it was replaced. | **With the `GIT_*` filter removed from `fixtureEnv`** (the caller's environment spread in, the regression the review names), test (4) fails (`expected [Function] to throw an error`) and so does test (1). With the filter in place both pass. |

## Notes

- **Checks run.** `npm test` passes: 77 files, 923 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass.
- **Still outside the shared fixture environment.** The sample-generator tests keep their own controlled Git
  (`test/helpers/git-config.ts`, `isolatedGit`, `gitIn`; rounds 9 to 12). A few tests run plain `git hash-object`,
  `fast-import` or `log` with the caller's environment on a repository they made; none of those uses a transport or
  runs a hook. The production CLI and the sample generator still read the developer's own Git configuration, as
  before, and block every transport.
