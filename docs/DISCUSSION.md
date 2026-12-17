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
- **The licence's wording (raised by the phase 6 audit, P6-7, 2026-12-17).** D-18 chose "AGPL-3.0". `LICENSE`,
  `package.json` and the README say "AGPL-3.0-only" (version 3 only, not "or any later version"), and nothing names the
  copyright holder. Both are the owner's to decide; nothing was changed while waiting.
  - *Only or later?* Options: (a) keep "AGPL-3.0-only": a later AGPL version applies only if the owner relicenses;
    (b) "AGPL-3.0-or-later": anyone may use a later version the FSF publishes. **Recommendation: (a), keep "-only"**:
    the owner stays in control of any change of terms, and it can be widened later but not narrowed.
  - *Copyright holder?* Options: (a) "the UnderGit authors" (no personal name in the public repository, D-10's spirit,
    with contributors in the Git history); (b) the owner's own name. **Recommendation: (a)**, unless the owner wants
    their name on it. The line would go at the top of `LICENSE`'s notice in the README and in
    `THIRD-PARTY-NOTICES.txt`'s header.
