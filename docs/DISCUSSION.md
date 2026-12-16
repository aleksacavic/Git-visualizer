# Open questions

- **Cloudflare site.** Settled by D-16: a public site, the app open only to people the owner approves, the analysis
  in the visitor's browser. Plan: `docs/06-public-site-plan.md`; its §9 lists what is still the owner's to decide.
- **Name.** Settled: the product is UnderGit and the command `undergit` (D-15).
- **Open source.** Decide after phase 5 (validation).
- **AI on the results (raised 2026-12-16).** The owner asked:

  > "is an AI API ready to use on the resutls and analyise? so i can plug openrouter or other API key and speak to it about the code?"

  It's not built yet. Proposal: an `undergit ask` command after phase 4. It would talk to an OpenAI-compatible endpoint
  (OpenRouter or another), with the key taken from an environment variable. By default it sends only the snapshot's
  facts, never source code, and answers must cite fact ids. It is the tool's only network call, so it is opt-in.
  Until then, Claude Code or Codex can read `snapshot.json` directly. Waiting for the owner's go-ahead.
