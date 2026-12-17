# Fonts

Latin subsets, as WOFF2. Figtree and JetBrains Mono are from the static cuts Agorium ships
(`packages/design-system/src/assets/fonts/`, 2026-11-18, copied through Costing-model); Geist is from the npm package
`geist` 1.9.2 (Vercel; published 2026-11-06, its sha512 integrity checked; 1.10.0, of 2026-12-10, was under two
weeks old), its static `Geist-SemiBold.ttf`, replacing Bricolage Grotesque (D-33, D-34). Each family is under the SIL
Open Font License 1.1, in the `OFL-*.txt` beside it. The report inlines them as `data:` URLs, so it never fetches a
font (AGENTS.md: no network calls).

| Role | Family | File |
|---|---|---|
| display (titles, headline numbers) | Geist 600 | `Geist-SemiBold.woff2` |
| text | Figtree 400 and 600 | `Figtree-Regular.woff2`, `Figtree-SemiBold.woff2` |
| mono (paths, code) | JetBrains Mono 500 | `JetBrainsMono-Medium.woff2` |

Each made once with fontTools 4.55.3 (`pyftsubset`, with brotli 1.1.0), not a dependency of the project:

```bash
pyftsubset <Font>.ttf --flavor=woff2 --no-hinting --desubroutinize \
  --layout-features='kern,liga,calt,tnum,lnum,case' \
  --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+2212,U+2215,U+2713,U+2717,U+FEFF,U+FFFD'
```

A character outside the subset (a path in another script) falls back to the system font. Other weights (Figtree 500
and 700) were dropped because the report doesn't use them; the TrueType originals are in Agorium and Costing-model.
