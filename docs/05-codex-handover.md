# Handover to Codex (after phase 4, updated in phase 5)

The brief below the line reaches Codex through a pull request (D-12): `docs/reviews/codex-1/handoff.md` points here.

---

You are reviewing **UnderGit**, a local, offline analyser for TypeScript/JavaScript + Supabase repositories. It reads a
git clone (never runs anything from it), writes a JSON snapshot, and renders `report.html` / `compare.html`: a
plain-language overview, findings with evidence, a layered map (app UI → shared → server → edge functions →
Supabase), and a comparison of any two commits.

**Where things stand.** Repository `aleksacavic/git-visualizer`, branch `claude/brave-heisenberg-dyhhjm` (there is no
`main` yet; never merge without the owner's explicit "merge"). Phases 1–4 of `docs/04-v0.1-spec.md` §8 are built. Each
was audited once by an independent agent, and every finding was fixed with a test (`docs/audits/phase-1.md` …
`phase-5.md`). Phase 5 ran it on four of the owner's private repositories (D-10; nothing from them is in this
repository); what it got wrong was fixed and audited, and the owner's own validation is next. 274 tests pass;
`npm run typecheck` is clean. Node ≥ 22.18, run as TypeScript by type stripping (`node src/cli.ts`). Runtime
dependencies are only `ts-morph` (its bundled `ts`, parsing only) and `zod`.

**Read first:** `AGENTS.md` (the rules), `docs/04-v0.1-spec.md` (what v0.1 is), `docs/DECISIONS.md` (D-1…D-11, the
owner's decisions, verbatim).

**What to review (most important first):**
1. Safety (AGENTS.md P0). Nothing from the scanned repository is ever executed. That covers scripts, JS/TS configs,
   installs, git hooks, filters and fsmonitor (`src/git.ts`, `src/analyse/files.ts`). There are no network calls.
   Symlinks are never followed out of the root. Secret values never reach a snapshot, report or log.
2. HTML escaping and the CSP (`src/report/html.ts`, `page.ts`, `test/helpers/html-safety.ts`). Try to get
   repository text (file, table, package or env names, a migration) to become markup, a URL or a style.
3. `undergit open` (`src/open.ts`): it must never open a page someone else wrote (tracked, under a symlink, inside a
   submodule).
4. Correctness of the Supabase rules (`SB-KEY-BROWSER`, `SB-RLS-BROWSER`) and of RLS read from migrations (spec §6,
   D-8). Look for false "safe" answers more than false alarms.
5. The compare semantics (spec §5): what counts as changed, resolved and not comparable.
6. The design-token layering (`design-system/`, D-9): raw values only in `primitives.css`, checked by
   `test/ui-tokens.test.ts`.

**Rules for you:** no CI and no review rounds on pull requests (D-6); everything runs locally. Every fix comes with a
test that fails without it. Keep the spec, `DECISIONS.md` and `design-system/README.md` true in the same commit. If
something is the owner's to decide, ask with options and a recommendation; don't assume. Report findings as a list
(file:line, what fails, a concrete failing input). Don't refactor for style.

**Open risks:**
- Detection is static. Clients built through wrappers or dynamic imports, keys assembled at run time, and RLS set in
  the Supabase dashboard (not in migrations) are invisible. The report says so, but the "no finding" case may still
  reassure too much.
- Tried on only four real repositories (phase 5). Next.js App Router, several `supabase/` folders and very large
  monorepos have only fixtures behind them.
- Phase 5 added: the `tooling` category, Expo / React Native contexts, imports of a repository's own workspace
  packages (`exports` read as a bundler would), and a map that grows (taller boxes, wider gaps) instead of tangling.
  These are the newest code and have had one audit.
- `open` actually launching a browser, and Windows (`explorer.exe`, CRLF checkouts), are not exercised by the tests.
- The fonts are Latin subsets: other scripts fall back to system fonts.
- The map's text widths are estimates (digits at 7 units); very long counts or labels are clipped, not measured.
