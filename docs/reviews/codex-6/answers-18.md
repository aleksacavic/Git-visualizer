# Codex review 6, round 18: answers

The review: `docs/reviews/codex-6/review-18.md` (commit `6edab4f`, `verdict=APPROVE`, with four low findings, BR-95 to
BR-98). The approved branch was pushed and deployed (`485f6a0`); the live checks pass 42 of 42. All four findings are
taken here, after the push. All are test-only: no production code, golden report or dependency changed.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-95. The guard misses subprocesses started with `shell: true` | Yes: test only | `test/helpers/spawn-guard.ts` reads a spawning call's options (the object after the program, or the third argument). Options with `shell` set to anything but `false`, a spread, or options that aren't an object literal are reported. | **Guard samples:** `spawnSync("printf", ["x"], { shell: true })` and the same with `{ ...o }` must each be reported. **Before the fix:** neither was (`expected [] to have a length of 1`). |
| BR-96. Inline dynamic imports escape the guard | Yes: test only | The guard treats an inline `import("node:child_process")` or `require("child_process")`, with or without `await` and parentheses, as the module itself when a spawning function is called on it straight away. A load used any other way (`.then(…)`, passed along) is reported as one it can't follow. | **Guard samples:** `(await import("node:child_process")).spawnSync("git", …)`, `require("child_process").execFileSync("git", [])` and `import("node:child_process").then((cp) => cp.execFileSync("git", []))` must each be reported. **Before the fix:** none was. |
| BR-97. The source scan grants broader exceptions than the review records | Yes: test only | Only `src/node/git.ts` and `src/web/build/sample-bundle.ts` may start Git; every other source file is scanned without that allowance. The reviewed opener diagnostic must appear exactly once: the scan's whole result must equal the reviewed list. Both scans read `.ts`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs` files, and `docs/architecture.md` says so. | With a stray source file starting Git through `gitBinary()` added, the source scan now fails. **Before the fix** that file passed, as Codex found (every source file had the allowance, and a second opener diagnostic matched the same exception). |
| BR-98. The generator regression passes when Git cannot start | Yes: test only | The test makes a real repository holding `site/sample-repo/README.md`, with an untracked executable `git` beside it and `.` first on `PATH`, and asserts that `readSampleTree` returns that sample and the marker stays absent. An error no longer passes. | With the generator's program put back to bare `git`, the test now fails (the folder's program ran and the sample wasn't read). **Before the fix** an `ENOENT` passed both assertions, as Codex found. |

Codex's note on BR-94 is taken too: the identity test now sets lowercase `name` and `email` in the caller's
environment itself, so every run exercises the collision, not only runs on a machine that has them.

## Notes

- **The round-17 counts.** Codex couldn't reproduce "3 source and 14 test offenders" from `answers-17.md`. Those
  counts came from an intermediate version of the guard, run while the fix was being written; under the guard as
  committed, the parent tree gives one more diagnostic in each scan, as Codex says (the generator's bare `git` and the
  isolation test's `ls-remote`). The earlier counts were wrong to report as the before-the-fix result.
- **What the guard still can't see.** Options passed as a variable in second place (with no argument list) are read
  as the argument list. A spawn reached through a module outside the scanned folders is out of reach by design.
- **Checks run.** `npm test` passes: 78 files, 931 tests, browser suites in Chromium. `npm run typecheck` and
  `npm run build` pass.
