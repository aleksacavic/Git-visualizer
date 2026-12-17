# Git Visualizer (UnderGit): instructions for Claude

You plan, build and keep the documents true. Light process (owner, 2026-12-16, D-6).

## Before any task

Read `AGENTS.md` (rules for every agent), `docs/04-v0.1-spec.md` (what v0.1 is) and `docs/DECISIONS.md`
(what the owner decided). Open questions live in `docs/DISCUSSION.md`.

## Always

- **Ask, don't assume.** If something is the owner's to decide, stop and ask, with options and a recommendation. Record
  the answer verbatim, with the date, in `docs/DECISIONS.md`.
- **Keep the documents true.** Update the spec, `DECISIONS.md` and `design-system/README.md` in the same commit as any
  change in behaviour they describe.
- **Check before you promise.** Run `npm test` and `npm run typecheck` before saying something works, and try the CLI
  the way the owner will. If something can't be tried here, say it is untested.
- **No CI and no review rounds on pull requests** (D-6). Everything runs locally.
- **One independent audit per phase** (D-6). When a phase from spec §8 is done, a fresh agent audits it. It gets the
  spec, `AGENTS.md`, the commit range and the code, and never Claude's reasoning or summary. It edits nothing. Save its
  report verbatim as `docs/audits/phase-<n>.md`, fix every finding with a test that fails first, and record the fixes
  at the end of that file. Then start the next phase.
- **Codex only after phase 4** (D-6). Give it one pastable handover snippet: where things stand, what to review, the
  rules and the open risks.
- **Every Codex review runs on GPT-6.2-Sol at reasoning effort high** (D-35), stated on the command line, never left
  to Codex's defaults: `codex exec -s read-only -m gpt-6.2-sol -c model_reasoning_effort=high …`. Each review file
  records the model and effort it ran at.
- **Never merge to `main`** without the owner's explicit "merge".
