# acme-billing

The landing page's sample (docs/architecture.md §9, "As built for D-34"): a small, made-up invoicing app, written for
UnderGit's landing page and scanned by UnderGit's own analysis when the site is built. A Vite web app, a shared billing
package, an API server, three Supabase edge functions, and the migrations of its tables. Nothing here runs: UnderGit
only reads it. One table, `invoices`, is left without row-level security on purpose, so the scan has a finding to show.
