# Open questions

- **Cloudflare site (raised 2026-12-16).** The owner asked about a Cloudflare website. Recommendation: after phase 4, a
  Worker serving static assets only. It would hold (a) a demo report of a sample repo and (b) a drop-in viewer that
  renders a `snapshot.json` in the browser without uploading it. Scanning stays local: no code ever goes to a server.
  The owner's private repos work because the CLI reads the local clone.
- **Name.** "gitviz" is the working name of the command. The product name is deferred.
- **Open source.** Decide after phase 5 (validation).
- **AI on the results (raised 2026-12-16).** The owner asked:

  > "is an AI API ready to use on the resutls and analyise? so i can plug openrouter or other API key and speak to it about the code?"

  It's not built yet. Proposal: a `gitviz ask` command after phase 4. It would talk to an OpenAI-compatible endpoint
  (OpenRouter or another), with the key taken from an environment variable. By default it sends only the snapshot's
  facts, never source code, and answers must cite fact ids. It is the tool's only network call, so it is opt-in.
  Until then, Claude Code or Codex can read `snapshot.json` directly. Waiting for the owner's go-ahead.
