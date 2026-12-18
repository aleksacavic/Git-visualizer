# Codex review 6, round 12: answers

The review: `docs/reviews/codex-6/review-12.md` (commit `219b1ee`, `verdict=CHANGES`: new BR-79 and BR-80). Both
findings are taken. BR-79 is a code fix in the client, with the review's two-lane replay through the real client,
which sends C after admission has closed on the unfixed code. BR-80 is a test-only fix: every test that has a reader
read a partial clone now does so with Git's configuration in the test's hands, the generator's Git included, and
checks every effective promisor remote, not only `origin`. `docs/architecture.md` is updated in the same commit (§5
"Round 12", and the sample Git notes of "Codex review 6 round 9"). Nothing in `docs/04-v0.1-spec.md`,
`design-system/README.md` or `README.md` described what changed. No golden report changed, no dependency was added.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-79. An admitted lane can call `fetch` after admission closes | Yes | **`client.ts`.** Admission and its count still happen together in `start`, but `get` resumes from `await this.start()` a turn later, and another lane's refusal could be classified (closing admission) in between. Now, after `start` returns and in the same synchronous turn as the `fetch` call (no await between the check and the call), `get` checks `shared.closed`. If admission closed, the request ends unsent (`end`, and it is taken off the scan's request count) and the scan refuses it itself, with the same `rate-limit` error as a request refused at admission ("GitHub's hourly allowance of requests is used up."). Nothing else can make an admitted request inadmissible: every later answer already charges it. | **The review's replay** (`test/github-rate-turn.test.ts`, new describe). Two lanes start before any count. A gets a `403` from the old hour (0 left, its reset), its body held. B reports two left in the new hour, and B's lane then starts C, admitted on that count. A's body is released `k` microtasks before C starts, for every `k` from 0 to 40, so that in some run A is classified after C's admission and before C's send (on this Node it is `k = 4`; the test requires at least one such run). In every run, the mock `fetch` records any request it receives while `shared.closed` is true, and the test requires none. C may be sent only before A is classified. **Before the fix:** `k=4: sent after admission closed: expected [ 'c' ] to deeply equal []`. **After:** C is refused by the scan, GitHub sees only A and B. |
| BR-80. The partial-clone preflight checks only one promisor remote | Yes: test only | **`test/helpers/git-config.ts` (new).** The generator's `gitEnv` passes no `GIT_*` variable on, so a test can't give it `GIT_CONFIG_NOSYSTEM` through its environment. The test file now mocks `node:child_process` (loaded in `vi.hoisted`, like the filesystem trap). While `configured(home, f)` runs, every `execFileSync` (the generator's, the HEAD check's and the test's own) gets `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` set to a temporary user file, and `HOME` and `XDG_CONFIG_HOME` in that temporary folder. Outside `configured`, nothing changes. The generator itself is unchanged. **`test/helpers/sample-git.ts`.** `promisorRemotes` lists the promisor remotes Git sees from every file in force: the one `extensions.partialClone` names, and every remote with `promisor` true or a `partialCloneFilter` (`git config --get-regexp`). `configSources` lists the configuration files in force with their scope (`--show-scope --show-origin`). Both are lookups only. **`test/landing-sample-git.test.ts`.** The three tests that have a reader read a partial clone run the preflight and the reader inside `configured`. The preflight (`promisorIsLocal`) uses that reader's own Git, run as it runs it (the generator's `gitEnv`, or the HEAD check's `gitIn`). It requires no system file in force, then exactly one promisor remote, `origin`, then that `ls-remote --get-url origin` gives the local `file://` source. | **Two new tests.** (1) Under `configured`, each reader's Git reads no system file and only the test's user file, apart from the clone's own file and `-c` settings. (2) A second promisor remote, `relay`, with an `https://127.0.0.1:9/` address, is written into the test's user file. Each reader's Git resolves it (`--get-url` only) and still resolves `origin` locally, which is the review's case. The preflight must then fail, for both readers, before either reader runs. No blob is fetched. **Before the fix**, with round 11's preflight (`origin`'s address only): `generator: expected [Function] to throw an error`. The second remote went unnoticed. **With the `node:child_process` mock removed** (the generator reading the machine's configuration, as before), four tests fail. The generator's Git reads `system file:/etc/gitconfig` (this machine has one), so its preflight fails in all three partial-clone tests and in test (1). **Network:** the new and changed tests ran under `strace -f -e trace=connect` with zero `AF_INET` connects. The `relay` remote is never listed, cloned or fetched from; it is only named in configuration and looked up. |

## Notes

- **Checks run.**
  - `npm test` passes: 76 files and 916 tests, with the browser suites in Chromium and none skipped
    (`UNDERGIT_SKIP_BROWSER` unset). It took 132 s, against 131 s in round 11. The known site-topbar flake did not
    appear.
  - `npm run typecheck` and `npm run build` pass.
- **The BR-79 replay's sweep.** The gap between admission and sending is a turn or two of microtasks, and where A's
  close lands depends on how many turns each lane's code takes. The test doesn't depend on one count: it releases A's
  body at every offset from 0 to 40 microtasks before C starts, checks every run, and requires that at least one run
  admits C and then closes admission before C's send. Here, one of the 41 runs does (`k = 4`). The other runs check
  the two neighbouring outcomes: C sent before A is classified, and C refused at admission.
- **What the BR-79 check doesn't change.** A request admitted and then refused this way ends without an answer, so
  the tracker keeps it charged, as it does any request without an answer. Admission is closed for good by then, so
  this changes nothing. It isn't counted among the scan's own requests (`client.requests`), because it was never
  sent.
- **Why BR-80 mocks `node:child_process` instead of changing the generator.** The generator drops every `GIT_*`
  variable, and Git has no other way to skip its system file. So giving the generator controlled configuration needed
  either a change to the generator (letting `GIT_CONFIG_NOSYSTEM` through, or ignoring the system file in use) or a
  seam in the test. A change to the generator would also have changed how it runs on the owner's machine, for example
  a `safe.directory` set system-wide. The test seam changes nothing in use. The mock only adds variables, and only
  while `configured` runs. The preflight runs Git through the same mocked `execFileSync` and the same environment
  builder as the reader it guards.
- **Which promisor remotes count.** `promisorRemotes` reads them as Git's `promisor-remote.c` does:
  `extensions.partialClone`, and `remote.<name>.promisor` (as a boolean) and `remote.<name>.partialCloneFilter`, from
  every scope. Git reads `extensions.*` only from the repository's own file. Listing it from every scope can only make
  the check stricter.
- **Earlier tests changed, and why.**
  - **`test/landing-sample-git.test.ts`.** The generator's partial-clone test and the HEAD check's partial-clone test
    now run inside `configured` with an empty user file. Before, they read the machine's system file and the real
    user's settings. The "user's settings allowing the file transport" test uses `configured` in place of `as` for its
    reads, so the generator also reads no system file there. `settings` moved to the top level, unchanged, so the new
    describe can use it. `promisorIsLocal` checks all promisor remotes and that no system file is in force.
  - **`test/github-rate-turn.test.ts`.** The header gives round 12's guarantee. The import adds `newShared`, so the
    replay can see `shared.closed`.
- **Residuals.**
  - **The generator in use still reads the system's Git configuration.** That is unchanged, and the tests no longer
    depend on it. It is offline whatever that file says: no lazy fetch, and an empty list of allowed transports that
    no setting outranks.
  - **Round 11's residual about a system file that rewrites `file://` no longer applies** to the partial-clone checks.
    They read no system file now.
  - Round 11's residuals about the turn of the hour stand. Requests already sent may each be refused. Nothing new is
    sent after the first refusal is read, and now nothing admitted but unsent is sent either.
- **Files over 400 lines.** None among the code and tests touched.
  - Production: `client.ts` 394.
  - Tests: `github-rate-turn.test.ts` 271, `landing-sample-git.test.ts` 390, `helpers/sample-git.ts` 91,
    `helpers/git-config.ts` 41.
- **For the owner.** Nothing needs a decision, and no DECISIONS entry was added. Worth knowing:
  - **`client.ts` is now 394 lines,** 6 under the limit. The next change to it should first split something out, for
    example the body reader (`read`) or the retry classification.
  - **`landing-sample-git.test.ts` is 390 lines.** A further round on the sample's Git should split it first, for
    example the partial-clone describes into a file of their own.
