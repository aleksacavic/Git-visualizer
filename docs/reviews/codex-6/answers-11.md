# Codex review 6, round 11: answers

The review: `docs/reviews/codex-6/review-11.md` (commit `d090195`, `verdict=CHANGES`: new BR-76 to BR-78). Every
finding is taken. BR-77 is a code fix in the client and the tracker, with the review's held-body replay, which sends
and has refused a second request on the unfixed code. BR-76 is taken as the review asks: what can't be prevented is
documented, the model counts refused startup requests instead of dropping the order, and the fix that BR-77 needs
(a refusal closes admission) is what the model now checks. BR-78 is a test-only fix, checked under a system Git
configuration that rewrites `file://` to `https`, in a namespace with no network and under `strace`.
`docs/architecture.md` is updated in the same commit (§5's failure classes, §5 "Round 11", and the sample Git notes
of "Codex review 6 round 9"). Nothing in `docs/04-v0.1-spec.md`, `design-system/README.md` or `README.md` described
what changed. No golden report changed, no dependency was added.

| Finding | Taken? | What changed | The test, and what it gave before the fix |
|---|---|---|---|
| BR-76. Several startup requests can be refused before the scan halts | Yes: documentation, model, and the closing of admission (shared with BR-77) | **Documented** (§5 "Round 11", and `rate.ts`'s comments). Requests already sent can't be called back. At the turn of the hour, the requests a scan sent before any count may each be refused before the scan halts, as may the probe or a request it overtook. Nothing is known to refuse on before a count, so this can't be prevented without one. What is guaranteed is that no new request is sent once the first refusal is read: the client closes admission (`rate.ts`'s new `close`, BR-77) before the refused request ends. **The model** (`test/helpers/rate-model.ts`) no longer returns `skip` at a refused startup request. It counts it, carries on (several in one order are counted), and when any refusal's answer is read it closes admission as the client does. From then on it requires the tracker to admit nothing more, whatever the 403's headers held (round 10 checked that only for a dated 403). A refused startup request whose answer is lost is still `skip`: the client sees a network failure and retries, which the model doesn't follow. | **The model, with the tracker as it was** (admission never closed: `admit` ignoring `closed`, which is the parent's behaviour). 11 of the 16 sweep tests fail across the three sweep files, for example `"3 an hour, 1 left (reset); dated, dated, reset; S0 P0 S1 P1 S2 D1 D0 X P2 D2": "admitted a request after GitHub refused request 1"`. Request 1, started before any count, is refused in the old hour and read. Request 2's answer names the new hour, and the tracker would then send a probe. The parent's model couldn't see this: it dropped the order at the first refused startup request. With the fix, none fails. The four-request startup sweep now asserts that refused startup requests (over 100,000 an `it`), orders with several of them (over 10,000), and best-effort refusals are all exercised. **The review's five-request replay through the real client** (`test/github-rate-turn.test.ts`): three an hour, one left. A to E start before any count. A spends the old hour's last. B and C spend two of the new hour's three, naming only its reset. F, the probe, spends the last. D and E are then refused, and G is refused by the scan itself. It passes on the parent's client, as the review found: it pins the documented outcome (two refusals, six sent). |
| BR-77. A refused probe releases another request while its body is pending | Yes | **`client.ts`.** An error's headers are still read at once (`observe`). Its request now stays out, keeping its place as the probe, until the body is classified. If the body says the hourly allowance is used up, the client calls `close(shared)` before the request ends, so whoever its end wakes is refused by the scan itself ("GitHub's hourly allowance of requests is used up."). Successes and redirects end as before, right after their headers are read. **`rate.ts`.** `admit` says "no" once admission is closed. It also sends no probe while any answer is being classified (an answer read whose request hasn't ended), whatever that answer's headers said. **The model** reads a refusal's headers either with its body or, in a second run, as soon as it reaches GitHub, the request out until its body is read (`split`). The second run is limited to orders in which a request was to start while a refusal's answer was out, as only those can differ. | **The review's replay** (`test/github-rate-turn.test.ts`), the documented drop from four an hour to two. C, the probe, gets a 403 naming the new reset with no count, its body held. D, started with it, must wait, and must not be sent once C is read. Before: `expected [ 5, 2 ] to deeply equal [ 4, 1 ]` (D was sent and refused). Each half of the fix was then broken in turn. With the request ended at its headers again but admission closed, the result is `[ 5, 2 ]`. With the slot kept but no `close`, it is also `[ 5, 2 ]`: D is admitted as a probe the moment C ends. **The tracker** (`test/github-rate.test.ts`, two tests). An answer whose headers are read but whose request hasn't ended holds the probe back, even with the probe's place free. Before: `expected 'probe' to be 'wait'`. Once closed, nothing is admitted, before or after the refused request ends, whatever later counts say, including a newer hour's. Before: `close is not a function`. |
| BR-78. The reader transport regression can still try a rewritten address | Yes: test only | **`test/landing-sample-git.test.ts`.** Every check that lets Git use a transport runs with Git's configuration in the test's hands, and first asks the same Git, with the same settings, what the address resolves to (`ls-remote --get-url`, a lookup that connects to nothing). Only a local `file://` address is ever listed or cloned. **The readers' enforcement check.** The HEAD check's Git reads no system file: `headEnv` now sets `GIT_CONFIG_NOSYSTEM=1` (`test/helpers/sample-git.ts`). The generator's environment (`gitEnv`) passes no `GIT_*` variable on, so the test gives it `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` set to the temporary user file that holds `protocol.file.allow=always`. (Not `/dev/null`: that user setting is what the check shows the empty list outranks.) Each reader's `--get-url` must give the `file://` address before that reader lists it. **The fixture's refused clone** (`isolatedGit(…, "")`) checks its address the same way first. **Partial clones.** Before a reader reads one, its promisor remote, resolved by that reader's own Git, must be the local source (`promisorIsLocal`). The generator reads the system's configuration in use, and the test can't change that. So on a machine whose system file rewrites `file://`, its two checks stop at this lookup, before it reads anything. | Run in `unshare -mn` (no network at all), with `/etc/gitconfig` bind-mounted to a file holding `url."https://127.0.0.1:9/".insteadOf = file://`, under `strace -f -e trace=connect`. **The parent's tests:** the readers' test fails with `expected 'fatal: transport 'https' not allowed…' to match /transport 'file' not allowed/`: the wrong transport, as the review says. Zero AF_INET connects. **The fixed tests, same setting:** the readers' test passes. The two generator partial-clone checks fail at the lookup, `generator: expected 'https://127.0.0.1:9//tmp/…' to be 'file:///tmp/…'`, before the generator runs. Zero AF_INET connects. **`gitIn` broken** (its environment replaced by `PATH` and `HOME` alone, so no empty list and the system file read). Under the rewrite, the readers' test fails at `gitIn`'s own lookup, before listing, and the partial-clone checks at theirs. On the host network without the rewrite, the readers' test fails because the local listing succeeds. Zero AF_INET connects both times. The parent's tests were not run with `gitIn` broken under the rewrite: that is the case the review says could connect. |

## Notes

- **Checks run.**
  - `npm test` passes: 76 files and 913 tests, with the browser suites in Chromium and none skipped
    (`UNDERGIT_SKIP_BROWSER` unset). It took 131 s. The known site-topbar flake did not appear.
  - `npm run typecheck` and `npm run build` pass.
- **The client's order of events.** For every answer, the headers are now read (`observe`) before the request ends
  (`end`). For a success or a redirect, the two happen together, as before, so nothing changes there. An error's
  request ends only after its body is classified. While it is out, other requests wait for it rather than fail at
  once, and no probe goes. A secondary-limit or ambiguous error ends before its retry waits.
- **What closes admission.** Only a refusal for the hourly allowance (`rate-limit` read from GitHub's own answer). A
  permission, not-found or secondary-limit answer stops the scan as before, without closing.
- **Runtime.** The sweeps no longer drop orders at a refused startup request, so they run longer, mainly the
  four-request startup sweep (about 10 to 12 s an `it`, against 6 to 8 s before). To pay for that, `headersOf`'s
  cache now uses a number as its key instead of a string (about a third faster). The other sweeps are now a little
  faster than before. The `split` second run covers only orders where it can matter (under 25% of the startup sweep).
- **What the model's `split` run does and doesn't show.** It checks the tracker with a refusal's headers read early:
  early reading never lets more in. It mirrors the fixed client: the request stays out until its body is read. So it
  can't show the parent's client failing (the replay does that). In the swept orders, no request that could go as
  a probe starts while a refusal's body is out. So the check that holds the probe back while an answer is classified
  is shown by the tracker test and the replay, not by a sweep.
- **Earlier tests changed, and why.**
  - **`test/helpers/rate-model.ts`.** It now counts refused startup requests (it used to `skip` them) and closes
    admission when a refusal is read. It checks "nothing more admitted" for every form of 403, not only a dated one,
    and runs `split`. `run` keeps its signature. Round 10's best-effort refusal is kept (at most one among requests
    sent after a count), and its late refusal now closes admission before ending, as the client does.
  - **`test/github-rate-turn.test.ts`.** The two describes are renamed to what they now show ("at most one refusal of
    a request sent after a count"; "each may be refused, and nothing starts once a refusal is read"). The startup
    sweep asserts the new counts.
  - **`test/landing-sample-git.test.ts`.** The readers' enforcement check builds its environments as above. The three tests
    that read a partial clone, and the fixture's refused clone, check their address first.
  - **`test/helpers/sample-git.ts`.** `headEnv` adds `GIT_CONFIG_NOSYSTEM=1`. The HEAD check reads the committed
    sample (`test/landing-sample-source.test.ts`), and that is unaffected.
- **Residuals.**
  - **Requests already sent at the turn of the hour.** Each may be refused: the startup requests, and the probe or a
    request it overtook. Stated, not prevented: it can't be prevented without a count. No new request is sent after
    the first refusal is read.
  - **A limit that drops between hours below what the old hour had left** (round 10). Several requests admitted on
    the old counts may still be refused. Now the scan sends nothing more after the first refusal is read.
  - **The generator's partial-clone checks on a machine whose system Git configuration rewrites `file://`.** They
    fail at the address lookup, before the generator reads. They can't run there, because the generator reads the
    system file, as it does in use.
  - Round 10's residuals stand.
- **Files over 400 lines.** None among the code and tests touched.
  - Production: `client.ts` 388, `rate.ts` 211.
  - Tests: `helpers/rate-model.ts` 328, `github-rate-turn.test.ts` 224, `github-rate.test.ts` 324,
    `landing-sample-git.test.ts` 350, `helpers/sample-git.ts` 57.
- **For the owner.** Nothing needs a decision, and no DECISIONS entry was added. Worth knowing:
  - **At the turn of the hour,** a scan whose first requests went out before GitHub had reported any count can be
    refused by GitHub more than once, by requests already on their way. It then stops, saying the hourly allowance is
    used up, and sends nothing more.
  - **`client.ts` is 388 lines,** close to the 400-line limit. A future change to it may need a split first.
