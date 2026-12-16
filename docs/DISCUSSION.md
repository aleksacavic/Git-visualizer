# Open questions

- **Cloudflare site (raised 2026-12-16).** The owner asked about a Cloudflare website. Recommendation: after phase 4, a
  Worker serving static assets only. It would hold (a) a demo report of a sample repo and (b) a drop-in viewer that
  renders a `snapshot.json` in the browser without uploading it. Scanning stays local: no code ever goes to a server.
  The owner's private repos work because the CLI reads the local clone.
- **Name.** "gitviz" is the working name of the command. The product name is deferred.
- **Open source.** Decide after phase 5 (validation).
