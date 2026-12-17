# Codex review 6, round 3

**Commit reviewed** `69a96ebcd392a6734c372b7e85388000ea3649de`  
**Implementation through** `8b0501f`, including `4c337c8` merged in `8986532`, `49ed099` and `5979eee`.

**I recommend holding the release.** I found one high-severity issue, several incorrect or misleading results, and remaining problems with the scan lifecycle, theme and graph accessibility.

I kept the review read-only and offline. I replayed 14 selected non-browser test cases against the round-two fix and its parent using an in-memory harness with simulated Git objects. All 14 passed after the fix. I inspected the Chromium tests and their implementation without running them. I did not run the build, npm checks or browser suites.

## 1. Round-two findings

| Finding | Status | Does the regression test fail without the fix? |
|---|---|---|
| BR-3 | Resolved for lost responses | **Yes.** Both lost-connection and missing-count cases produced five excess requests answered with 403 before the fix. Both pass afterwards. A separate rate-header issue remains in BR-18. |
| BR-6 | Resolved | **Yes.** Both the oversized fallback and truncated fallback were accepted before the fix. The valid fallback control passes in both versions. |
| BR-12 | Resolved for the reported ordering | **Yes.** The eighth-answer-first case previously failed with five requests remaining and seven outstanding. The additional immediate-refusal test passes on both versions. |
| BR-13 | **Partly resolved** | **Yes, by inspection.** The old `chooseFolders()` hides Stop in the tested fork scenario. Other navigation paths and delayed result handling remain unsafe. See BR-19 and BR-20. |
| BR-14 | Resolved | **Yes.** The unknown-total test previously reported the untouched folder as done. The worker-plan test received zero callbacks before the fix and one afterwards. |
| BR-15 | Resolved | **Yes.** The model previously lacked the failed heading and interrupted states. The Chromium assertions in `test/app-folders.test.ts:267–270` also distinguish the old behaviour. |
| BR-16 | Resolved | **Yes, with one exception.** The 2,000-folder test previously received every row. The browser mutation test also targets the old redraw behaviour. The 5,000-file bounded-history test passes on both versions. |

## 2. New findings

### BR-17 — High — The sample scanner follows symlinks outside its root

`src/web/build/landing-sample.ts:26–35`

`statSync()` follows directory symlinks, and `readFileSync()` follows file symlinks. The build therefore accepts files outside `site/sample-repo/`.

A symlink under `supabase/migrations/` pointing to an external SQL file can publish private database identifiers in the landing page. I simulated that filesystem response in memory and confirmed that `public.outside_sentinel` reached the generated HTML. The checked-in sample currently contains no symlinks.

**Fix:** Reject symlinks throughout the walk, including the sample root, and reject nonregular files. Reuse or extract the guarded reading logic in `src/node/files.ts:258–301`. Add file and directory symlink regression tests with an external sentinel.

### BR-18 — Medium — An older rate observation can restore spent allowance

`src/web/app/github/rate.ts:68–81`

The minimum remaining count is preserved only when both reset timestamps match. An answer missing its reset header can overwrite a newer, lower count. An older reset timestamp can also move the recorded window backwards.

I reproduced this with the actual client. Two concurrent requests consumed the last two requests. The second answered first with zero remaining. The first then answered with one remaining and no reset header. The client admitted a third request, which received 403.

**Fix:** Increase the allowance only on positive evidence of a newer window. Ignore stale windows and retain a conservative minimum when the reset is missing. Test both orderings.

### BR-19 — Medium — Opening a saved scan can still hide a running worker's Stop

`src/web/app/main.ts:234–240,260–269,305–323,330–340`  
`src/web/app/index.html:94–112`

Start a slow scan, then open a saved scan, compare two saved scans or load a snapshot. These actions can hide `#home`, including the running scan's Stop button. The worker continues fetching and can subsequently replace the selected report.

There is also a race after the worker finishes. `showReport()` awaits IndexedDB reads after the scan relinquishes its screen. A newer scan can begin before the old report hides the home screen.

**Fix:** Apply the foreground-job policy to every report-opening path. Retain an operation identity through asynchronous report preparation and check it immediately before changing the screen. Test held blob requests and delayed IndexedDB reads.

### BR-20 — Medium — A completed scan can disappear silently

`src/web/app/main.ts:234–249,260–268`  
`src/web/app/ui/scan-screen.ts:46–67`

`live.hide()` clears the active feed. If `saved.list()` or the previous-snapshot lookup subsequently rejects, the catch block returns because `live.current()` is already false.

The visitor gets neither a report nor an error, the new snapshot is never saved, and successful usage has already been recorded.

**Fix:** Separate worker failure handling from report preparation. Allow a completed snapshot to open without previous-scan data when storage fails, and surface the storage error. Add a rejected IndexedDB read test.

### BR-21 — Medium — The Compare illustration undercounts changed files

`src/web/build/landing-art.ts:80–83`

Fixture 07 displays **10 files changed**. The comparison actually contains three additions, three removals, three modifications, one rename and one conversion. The correct total is **11**.

The illustration even displays the conversion from `src/a.js` to `src/a.ts`. The headline omits it, contrary to `docs/04-v0.1-spec.md:332` and `src/report/draw-compare.ts:88`.

**Fix:** Share the changed-file calculation across the report, viewer and landing illustration. Assert the fixture's total.

### BR-22 — Medium — The graph labels relationships and lines as calls

`src/web/build/landing-sample.ts:85–103`  
`src/web/build/landing-graph.ts:174–175`

The sample produces three different quantities.

| Kind | Drawn lines | Relationships | Evidence locations |
|---|---:|---:|---:|
| Imports | 5 | 7 | 7 |
| Supabase | 11 | 13 | 14 |
| Edge functions | 3 | 3 | 3 |

The readout for `api/routes → invoices` says “2 Supabase calls” while listing three call sites, at `invoices.server.ts:12`, `invoices.server.ts:18` and `payments.server.ts:10`.

**Fix:** Label legend counts as lines and relationship counts as links. Where the text promises calls, count the actual call sites. Test this existing example.

### BR-23 — Medium — The sample viewer loses theme synchronisation

`site/site.ts:122`  
`site/sample.ts:11–28`  
`site/site.css:160–164`

Open `/sample/` and change Light to Dark. The parent changes theme, but the frame receives its theme only at its initial handshake. Its own theme switch is hidden in embedded mode.

On a phone, hiding the site's button also leaves a previously stored explicit choice in force, despite D-34's requirement that the phone follow the device.

**Fix:** Forward each choice to the existing sample frame, as the app does. Apply the phone's device preference without overwriting the stored desktop choice. Test both an already-open frame and a narrow viewport with a conflicting stored preference.

### BR-24 — Medium — Keyboard users cannot obtain the graph's complete evidence

`site/hero.ts:60–80`  
`src/web/build/landing-graph.ts:85–93,136–165`

Only pointer entry exposes a line's operations, files and locations. The lines and finding callout are hidden from accessibility APIs. The alternative table contains endpoints, kinds and counts, but omits those details and the finding itself.

A keyboard user cannot obtain the three invoice operations described in BR-22 from this graph.

**Fix:** Include the line evidence and finding in the accessible table, or provide keyboard-operable line controls with equivalent descriptions. Test the evidence through keyboard navigation and the accessibility tree.

### BR-25 — Medium — Light-theme graph lines fall below the contrast target

`site/site-hero.css:50–54,62–74,91–94`  
`test/ui-tokens.test.ts:360–362,385–386`

Against the new light page ground, the Supabase line measures **2.96:1** and the edge-function line **2.60:1**, below the 3:1 mark target even before the coloured wash. All three dark-theme base pairs exceed 4.5:1.

The existing aqua exception relies partly on visible arrow counts, which the landing drawing omits. Keyboard focus also uses the same colour and width as selection and can be dimmed when the pointer traces another node.

**Fix:** Provide contrasting hero-specific line tokens and a distinct focus indicator that remains visible during pointer tracing. Test both hero grounds and the focused, selected and dimmed states.

### BR-26 — Medium — Template replacement corrupts escaped repository labels

`src/web/build/site.ts:99–103`

Passing generated HTML as the replacement string to `String.replace()` interprets replacement patterns in repository-derived text.

I supplied a label containing `$$` and `$&`. The generated SVG collapsed the first pair and inserted `<!--hero-map-->` into the second, including inside the accessible name. Ordinary HTML metacharacters remained escaped. I found no arbitrary script execution through this path.

**Fix:** Use a replacement callback, `out.replace(marker, () => text)`. Test hostile labels through the complete landing assembly and compare parsed text and attributes with their expected values.

### BR-27 — Low — Motion continues when the drawing is invisible

`site/hero-motion.ts:94–120`  
`site/hero.ts:16,110`

The observer watches the entire figure. Open the alternative table and scroll until only the table is visible. The drawing is off screen, yet its infinite pulses continue. After a breakpoint change, animations on both drawings can run. Changing the operating system's reduced-motion preference while the page is open also leaves existing animations running.

**Fix:** Observe the drawing stage, pause the inactive SVG and respond to reduced-motion changes. Test these three cases.

### BR-28 — Low — The desktop graph becomes extremely small just above the phone breakpoint

`site/site-hero.css:32–35,114–126`  
`design-system/meaning.css:50–53`

At a 768-pixel viewport, the desktop SVG's 1,404-unit width fits approximately 736 pixels. Its 12-pixel labels consequently render at roughly 6.3 pixels, with still smaller tier headings. The existing tests cover 390, 1440 and 1920 pixels.

**Fix:** Switch to the narrow layout earlier or provide an intermediate layout with a readable minimum scale. Add tablet-width measurements.

### BR-29 — Low — RLS severity is reimplemented from display text

`src/web/build/landing-sample.ts:57–58,69–71`  
`src/report/labels.ts:7–22`

The landing graph guesses severity from English labels. I simulated a migration explicitly disabling invoice RLS. The scanner returned `fail`, and the Supabase illustration used the failure badge, while the graph node remained `warn`. The graph also fails to recognise the current `"Unknown"` label.

**Fix:** Carry the structured tone from `rlsLabel()` through the map model. Test each supported RLS state.

### BR-30 — Low — Landing claims exceed the product's behaviour

`site/pages/landing.html:19–27,36,79,227`

- The tour claims to reproduce the report's tabs. The real fifth tab is Files. Compare opens a different report with its own tabs (`src/web/viewer/protocol.ts:9–10`).
- “Every finding” promises a file and line. `LARGE-FILE` supplies only a file (`src/core/analyse/rules.ts:38–46`).
- “Copy as a prompt” writes to the clipboard. It does not deliver anything to an AI agent.
- Downloading each report suggests report and comparison exports. The browser downloads individual JSON snapshots and hides Download for comparisons (`src/web/app/ui/report.ts:102–113`).

**Fix:** Describe the tour as selected report views, qualify line-level evidence, explain the clipboard action and use the privacy page's more precise snapshot-download wording.

### BR-31 — Low — Animation sizes bypass the design tokens

`site/hero-motion.ts:16,43,64,66`  
`site/site.ts:39,76`

The pulse length, movement distances and warning stroke widths are raw sizes in JavaScript. The CSS token checks miss them. Changing the design system's stroke widths therefore leaves the animation using its own values.

**Fix:** Move these dimensions into the website's token layer and consume the resolved values when constructing animations. Extend the token checks to cover animation dimensions.

### BR-32 — Low — Brand regeneration still depends on removed font definitions

`branding/tools/outline.py:12–16`  
`branding/tools/sheet.mjs:14,44,47`

The outline generator references the deleted Bricolage WOFF2. The brand README acknowledges the historical font requirement, but restoring that file alone does not restore the deleted `--family-bricolage-grotesque` declaration used by the comparison sheet.

**Fix:** Make historical brand regeneration self-contained with its licensed font and explicit font declaration, or migrate the tooling to Geist following the owner's brand decision. The existing outlined assets are unaffected.

### BR-33 — Low — Several tests pass without establishing their stated guarantees

`test/site-hero.test.ts:29–42,57–70,240–253`  
`test/github-job.test.ts:290–328`  
`test/scan-feed.test.ts:266–276`

- The repeatability check reuses the cached sample snapshot. The escaping test supplies no hostile repository text. Edge membership plus equal length permits a duplicate replacing another edge, and the finding check ignores its target.
- The legend test operates only the imports switch and checks a class on the hidden phone drawing.
- The immediate-refusal rate test passes before BR-12. Its fake can return 403 from requests already outstanding. The reordered-answer test establishes eventual success without independently asserting that admission waited.
- The bounded-history test passes on the original implementation, which copied the full history before slicing it.

**Fix:** Compare independent scans, exact edge multisets and finding references. Exercise hostile text and every legend switch in both layouts. Assert when requests start and measure history iteration or retained detail entries.

## 3. Checks that looked sound

- **Sample provenance and determinism.** Two independent in-memory scans produced byte-identical snapshots, graph data and assembled landing markup. The sample contains 28 files and 288 lines. Its 16 displayed boxes and 19 lines match the map model. The four omitted folders have only within-tier links and are correctly named in the alternative caption. The invoice warning and its browser evidence are genuine.
- **Escaping and isolation.** The HTML templates escape repository values, the graph readout uses `textContent`, and the thumbnail comes from the escaped report renderer. I found no execution of sample source, new external request or direct unescaped script injection. BR-17 and BR-26 remain relevant exceptions to safe input handling.
- **CSP and fonts.** The hero is an external module confined to the landing page. The site's restrictive policy remains intact. The viewer retains its sandbox, hash-based scripts and styles, and data fonts. I found no website-layer token in the assembled viewer stylesheet.
- **Golden reports.** All 33 changed golden HTML files matched the current generated report styles and scripts. The changes were confined to the font-related stylesheet and corresponding CSP hash. The embedded Geist bytes match the checked-in font. The OFL licence and third-party notices are present.
- **Shared theme control.** Invalid stored choices fall back to the device preference. Storage exceptions in `theme.js` are handled. The button's cycle, icon, title and accessible name agree after initialisation. The app forwards changes to its sandboxed viewer and supplies the current choice on a new handshake.
- **Navigation.** Sign in reaches `/app/`. Request access opens the landing dialog, with a working `/#request` destination from other pages and a same-site form submission.
- **Privacy.** The reviewed browser scan continues to obtain repository contents directly from GitHub. The usage-reporting path carries bounded usage fields. I found no newly introduced transmission of repository content or GitHub tokens to UnderGit.
- **File length.** The already-over-400 files lengthened by the reviewed commits are `docs/architecture.md` (now 3,368 lines), `docs/DECISIONS.md` (637) and `test/ui-tokens.test.ts` (429 to 431). D-33 briefly lengthened `test/site.test.ts` from 451 to 452, subsequently reduced to 392. No production source file over 400 lines was lengthened by these commits.

verdict=CHANGES