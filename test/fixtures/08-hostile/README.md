# Fixture 08: hostile repository

Built by `test/fixture-08-hostile.test.ts` rather than stored here (its expected results are in `expected.json`), because its parts are unsafe or impractical to
commit into this repository: symlinks pointing outside, a 1.5 MB file, a filename containing markup, and git config
that would run a program if git obeyed it. Each part is asserted to be skipped, capped, kept verbatim or never
executed (AGENTS.md P0).
