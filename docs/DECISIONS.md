# Decisions

The owner's decisions, each with its date and the owner's words verbatim. A change that contradicts an entry here
needs the entry updated first. Lines marked *(voice, paraphrased)* come from a voice conversation and are the
assistant's paraphrase, not a quotation.

## D-1 · The product (2026-12-16)

> "would it be possible to make a git visualizer app that would read some git and make a fancy presentation?"

*(voice, paraphrased)* The tool should read a repository and show the owner, visually, what is inside it: the
architecture layers, TS vs JS, tests, how the front end talks to Supabase, and whether it is ready to deploy. It
should do this because, with agentic coding, the owner no longer opens the code. Later, the same facts can be told to
technical and non-technical audiences. The owner wants to snapshot a project and compare two snapshots.

## D-2 · Review before building (2026-12-16)

The brainstorm went to external reviewers (round 1: Gemini, Codex), then:

> "Short second review"

Round 2 also had Gemini and Codex. Result: `docs/04-v0.1-spec.md`.

## D-3 · Design tokens from Costing-model (2026-12-16)

> "ok go with costing model"

Costing-model's three-layer token CSS was chosen over Steerly (Tailwind-bound), Agorium (React Native),
AD-community-laws, kolektivni-odgovor and Ansam (single-layer). See `design-system/README.md`.

## D-4 · TypeScript, no UI framework (2026-12-16)

> "i think TS, no?"

The whole tool is TypeScript. The viewer uses no framework (confirmed by both round 2 reviewers).

## D-5 · Dependencies (2026-12-16)

Pinned, each with a release at least two weeks old on 2026-12-16 (rule carried over from Costing-model):

- `ts-morph` 28.0.0: parsing TS/JS without running it. It bundles its own TypeScript.
- `zod` 4.6.7: the snapshot schema and its validation.
- Development only:
  - `typescript` 7.0.2: type-checking;
  - `vitest` 5.1.2: tests;
  - `@types/node` 26.6.11: Node's type definitions.

## D-6 · Process (2026-12-16)

> "i dont want many reviews here or CIs at all"

> "ok just go execute run your own independed audit on each phase fix if anything and only handover to codex at phase 4 completion"

No CI. No per-PR review rounds. One independent audit per phase (`docs/audits/`). Codex gets a single handover after phase 4.

## D-7 · Compare any two commits (2026-12-16)

> "will it have option to pick differnet commits and compare them? for the git hub connection flow?"

> "i would like that"

`gitviz compare <a> <b>` takes snapshot files or commits (hash, branch or tag), and `gitviz commits` lists recent
commits to choose from. Connecting to GitHub by URL stays out of v0.1: the owner clones once, then everything is
local.
