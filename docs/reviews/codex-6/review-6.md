# Codex review 6, round 6

**Commit reviewed** `424838dea004aafeba865270f90fc8c2d59cd575`  
**Model** GPT-6.2-Sol, reasoning effort high (D-35), stated on the command line; the run log confirmed both.  
**Saved verbatim below.**


Reviewed commit `424838dea004aafeba865270f90fc8c2d59cd575`, including the fixes in `a49c2a7`. Hold the release. GitHub response order can still restore spent allowance, and the manual sample generator can read outside the sample directory.

### BR-46 through BR-51

| Finding | Status | Does the regression test fail without the fix? |
|---|---|---|
| BR-46 | **Resolved for the landing build.** The manual generator still has the boundary issue in BR-53. | **Yes, by inspection.** Restoring the old filesystem-backed scan would hit the trap. I independently confirmed that the frozen module contains all 28 current sample files byte for byte and exactly matches the generator’s output. |
| BR-47 | **Partly resolved.** The reported sequential rollover works. Overlapping answers can still restore spent allowance. | **Yes.** With the real client and mocked responses, the parent kept `3` in both sequential replays. The fix kept `4998` and `4990`, respectively. By inspection, the old-window test also fails on the parent. The ordinary minimum test is a passing guard on both versions. |
| BR-48 | **Resolved.** | **Yes.** In a before-and-after probe, the parent attached both imports to both arrows. The fix gave each arrow its own import, which is what the readout and table assertions require. |
| BR-49 | **Partly resolved.** The place count is correct. Two targets with the same basename still lose evidence. | **Yes.** My replay returned two places on the parent and one on the fix for same-line imports with distinct names. The separate same-basename *source* test guards the existing count of two. |
| BR-50 | **Resolved.** | **Yes, by inspection.** The old sweep applies `0.15` opacity to the already-focused box. The Chromium test requires full opacity and confirms another box is dimmed. |
| BR-51 | **Resolved.** | **Yes.** I ran the endpoint assertions on synthetic SVGs. Swapping two curves while preserving their attributes and matching hit paths failed the destination check. |

### New findings

**BR-52 · Medium · An undated answer can release spent allowance at rollover.** In a mocked run through the real client, two requests crossed into the new window. GitHub processed them in order, reporting one remaining with a reset and then zero without a reset. When the zero arrived first, the later-arriving dated count restored one request. The client sent an extra request and got a 403. Reversing only the delivery order prevented the extra request. The undated attempt needs to stay charged across the transition until a dated count from a request started after it settled can cover it. Preserve the ambiguity if admission depends on it, and test both delivery orders. The current behavior can err toward admitting a request, contrary to the stated limit in the round-five answers. [rate.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github/rate.ts:95) · [answers-5.md](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/reviews/codex-6/answers-5.md:36)

**BR-53 · High · The manual generator can bundle bytes from outside the sample.** If a sample directory is replaced concurrently during regeneration, pathname listing and descriptor verification can agree on the identity of an outside file. The generator can copy its text into the committed module. The diff and byte comparison happen after the read. The inode check also accepts edits made in place, despite the broader refusal described in the architecture. Generate from an explicitly selected immutable Git tree, rejecting symlink entries before reading blobs, or use descriptor-relative traversal that enforces the sample boundary. Cover that boundary in a regression test. [sample-bundle.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/sample-bundle.ts:26) · [architecture.md](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/docs/architecture.md:1686)

**BR-54 · Low · The generated module drops a file named `__proto__`.** I passed that root filename to `bundleSource` and loaded the result in memory. The input had the file as an own property, and the frozen output omitted it because of object-literal semantics. Emit computed keys or construct the record from entries. Add a round-trip test for that filename. [sample-bundle.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/sample-bundle.ts:68)

**BR-55 · Low · The landing evidence merges distinct targets with the same basename.** A single line importing `a/index.ts` and `b/index.ts` from the same destination box produces two links at one place. Both the readout and the table evidence name only one `index.ts`. I reproduced the collapse with a synthetic snapshot. Deduplicate using full target paths and shorten them for display only where the names stay distinct. [landing-sample.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/landing-sample.ts:99)

**BR-56 · Low · The sample filesystem test misses reads in the public build entry point.** The test invokes the scan, graph and art helpers. A sample-folder read added directly to `buildPublicSite` would pass this test. Exercise the public build under the trap, or narrow the test and architecture claims to the helpers actually covered. [landing-sample-source.test.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/test/landing-sample-source.test.ts:45) · [site.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/site.ts:170)

### Checks that looked sound

- Landing graph and table text goes through the escaping helper, and the interactive readout uses `textContent`. The public CSP blocks connections, and the viewer keeps its hash-only scripts, data fonts and sandbox. The sign-in and request-access destinations are intact. [landing-graph.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/landing-graph.ts:175) · [hero.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/site/hero.ts:49) · [viewer.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/viewer.ts:53)
- All 33 recorded HTML reports matched the current inline assets and CSP, including the embedded Geist bytes. The website token layer stays out of the report and viewer. Settled graph lines and focus rings exceeded 3:1 on the tested token backgrounds in both themes. No reviewed source or test file grew past 400 lines. [assets.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/node/assets.ts:65) · [styles.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/build/styles.ts:1)
- The folder fallback still enforces its entry and truncation limits. The worker still supplies verified folder totals, and opening tickets protect the active scan and prevent a pending comparison from undoing Back. [folders.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/folders.ts:39) · [github.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/github.ts:156) · [main.ts](/tmp/claude-0/s/666849212187/scratchpad/review7-tree/src/web/app/main.ts:343)

Verification used source inspection and read-only offline probes. The npm suite, Chromium, typecheck and build were unrun. I could not verify the session’s model or reasoning setting against D-35.

verdict=CHANGES