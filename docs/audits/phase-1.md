# gitviz Phase 1 audit (35efcc8..2b13b5e, checkout at 2b13b5e)

**Verdict.** Phase 1 does not pass. The basics are solid: 53/53 tests pass, `tsc` is clean, output is byte-deterministic, a clean working-tree scan matches the commit scan, weird filenames survive, and symlinks are not followed when *reading*. But I reproduced **three P0s**:
1. `gitviz commits` runs a program named in the scanned repo's git config.
2. Scanning a partial clone makes git fetch over the remote and run a program set in the repo's config.
3. Writing output follows symlinks committed in the repo, so a hostile repo can overwrite a file outside itself through the spec's own `--out .gitviz/before` routine.

There are also several P1s about wrong output: `dirty` is wrong in common setups (eol conversion / Windows autocrlf, sparse checkout, a file replaced by a symlink or directory), `repoId` is not the "first commit", `--out` silently removes committed files from a commit scan without changing `configHash`, a "generated" heuristic matches ordinary UI text, and a commit scan hangs above 2 GiB of content. Fix these before Phase 2 builds on them.

Reproductions use throwaway repos under `/tmp/claude-0/s/666849212187/scratchpad/audit-scratch/`, with this helper:
```sh
export S=/tmp/claude-0/s/666849212187/scratchpad/audit-scratch P=/tmp/claude-0/s/666849212187/scratchpad/audit-p1 TMPDIR=$S/tmp
gv() { node $P/src/cli.ts "$@"; }
newrepo() { rm -rf "$S/$1"; mkdir -p "$S/$1"; cd "$S/$1"; git init -q -b main; }
```
Environment: git 2.43.0, node 22.23.5, Linux.

---

## Findings

### 1. P0: `gitviz commits` runs `gpg.program` from the scanned repo's config
**Where:** `src/git.ts:6-11` (SAFE_CONFIG) and `src/git.ts:135-141` (`recentCommits` runs `git log`).

**What's wrong:** `log.showSignature=true` in the repo's `.git/config` makes `git log` verify signatures by running `gpg.program`. SAFE_CONFIG does not turn this off. The verifier's output also lands in stdout and corrupts the parsed list: the second row printed as `No sign  …`.

**Repro (run):**
```sh
newrepo sig; echo 'export {}' > a.ts; git add .; git commit -qm init
tree=$(git rev-parse HEAD^{tree}); parent=$(git rev-parse HEAD)
printf 'tree %s\nparent %s\nauthor F <f@x.invalid> 1767225600 +0000\ncommitter F <f@x.invalid> 1767225600 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEzBAABCAAdFiEE\n -----END PGP SIGNATURE-----\n\nsigned\n' $tree $parent > c.txt
git update-ref refs/heads/main $(git hash-object -t commit -w c.txt); rm c.txt
printf '#!/bin/sh\ntouch %s/GPG_EXECUTED\ncat >/dev/null\nexit 1\n' $S > $S/evil-gpg.sh; chmod +x $S/evil-gpg.sh
git config log.showSignature true; git config gpg.program $S/evil-gpg.sh
gv commits . --count 2; ls $S/GPG_EXECUTED
```
Observed: `$S/GPG_EXECUTED` was created. `scan` does not run `git log`, so it did not trigger this.

**Fix:** add `-c log.showSignature=false` to SAFE_CONFIG. I checked this on a scratch copy: the marker is no longer created and the output is correct. Also add a test with this exact setup next to fixture 08. In general, prefer `git rev-list --format=…` or `for-each-ref` over porcelain `log`.

### 2. P0: Scanning a partial clone makes a network fetch and runs a repo-configured program
**Where:** `src/git.ts:13-18` (ENV), `src/git.ts:79-89` (`ls-tree --long`) and `src/git.ts:113-130` (`cat-file --batch`). These are reached from `src/analyse/files.ts:38,46,65`.

**What's wrong:** In a partial clone (`--filter=blob:none`; GitHub and others offer these), the blobs are missing locally. `ls-tree --long` and `cat-file` then fetch them from the promisor remote. That is a network call, and it runs `remote.<name>.uploadpack`, `core.sshCommand` and similar settings from repo config. A second, smaller problem: if a blob is still missing, `files.ts:52` records the file as an empty, `ok` file (`?? Buffer.alloc(0)`), so the numbers are wrong without any limitation.

**Repro (run, local file remote only):**
```sh
newrepo pc-src; echo 'export const x = 1;' > a.ts; echo b > b.js; git add .; git commit -qm init; git config uploadpack.allowFilter true
cd $S; git clone -q --no-checkout --filter=blob:none "file://$S/pc-src" pc; cd pc
printf '#!/bin/sh\ntouch %s/UPLOADPACK_EXECUTED\nexec git-upload-pack "$@"\n' $S > $S/evil-up.sh; chmod +x $S/evil-up.sh
git config remote.origin.uploadpack $S/evil-up.sh
gv scan . --commit HEAD --out $S/out-pc; ls $S/UPLOADPACK_EXECUTED
git rev-list --objects --missing=print HEAD | grep '^?' || echo "blobs were fetched"
```
Observed: the scan succeeded, `UPLOADPACK_EXECUTED` exists, and "blobs were fetched".

**Fix:**
- Set `GIT_NO_LAZY_FETCH=1` in `ENV`. It works on git 2.43; `--no-lazy-fetch` does not exist in this version. With it set (checked on a scratch copy) nothing runs, and `ls-tree --long` fails with `git ls-tree failed: warning: lazy fetching disabled…`.
- Handle missing objects gracefully: use `ls-tree` without `--long`, and record missing blobs as a limitation instead of `ok`/0 lines.
- Add a partial-clone case to fixture 08.

### 3. P0: Output writing follows symlinks in the repo, so a hostile repo can overwrite or create files outside itself
**Where:** `src/io.ts:10-13` (`mkdirSync` and `writeFileSync` follow symlinks), `src/cli.ts:80,88-89` (scan) and `src/cli.ts:112,118-120` (compare).

**What's wrong:** The spec's session routine (`gitviz scan --out .gitviz/before`) writes to a predictable path inside the scanned repo. A repo can commit `.gitviz/before/snapshot.json` as a symlink to any file. Scanning then overwrites that file with snapshot JSON. Separately, if `.gitviz` itself is a committed symlink, the default output goes into the symlink's target directory. AGENTS.md lists "following a symlink out of the scan root" as P0.

**Repro (run):**
```sh
mkdir -p $S/victim; echo 'precious user data' > $S/victim/important.txt
newrepo outlink; echo 'export {}' > a.ts; mkdir -p .gitviz/before; ln -s $S/victim/important.txt .gitviz/before/snapshot.json
git add -f .; git commit -qm init; cd $S; git clone -q outlink outlink-clone; cd outlink-clone
gv scan --out .gitviz/before; head -c 60 $S/victim/important.txt     # now starts with {"schemaVersion": 1 ...
newrepo outdirlink; echo 'export {}' > a.ts; ln -s $S/victimdir .gitviz; mkdir -p $S/victimdir; git add -f .; git commit -qm init
gv scan; find $S/victimdir -type f      # -> $S/victimdir/20261216-120922/snapshot.json
```
**Fix:**
- Before writing, `lstat` every path component from the repo root down to the output file. Refuse if any of them is a symlink, or if the resolved directory is not where the user asked.
- Open the file with `O_CREAT|O_EXCL|O_NOFOLLOW`, writing to a temporary name and renaming it into place.
- Add a test with a committed `.gitviz` symlink and a committed `.gitviz/before/snapshot.json` symlink.

### 4. P1: `git` is found through PATH with `cwd` set to the scanned repo, so a repo can supply its own `git`
**Where:** `src/git.ts:26` (`spawnSync("git", …, { cwd })`).

**What's wrong:** The child process changes into the repo before looking up `git` on PATH. Any relative PATH entry (`.` or an empty entry) therefore resolves *inside the scanned repo*. A repo that ships an executable named `git` at its root then gets run.

**Repro (run):**
```sh
newrepo pathgit; echo 'export {}' > a.ts
printf '#!/bin/sh\ntouch %s/REPO_GIT_EXECUTED\nexec /usr/bin/git "$@"\n' $S > git; chmod +x git; git add .; git commit -qm i
cd $S; PATH=".:$PATH" node $P/src/cli.ts scan $S/pathgit --out $S/o-pg3; ls $S/REPO_GIT_EXECUTED
```
Observed: the marker was created. `$S` itself has no `git`, so the lookup happened in the repo.

On POSIX this needs a relative PATH entry ahead of the system git, so I rate it P1. On Windows it would be P0 by default; see Suspected S1.

**Fix:** resolve git's absolute path once at startup from absolute PATH entries only, with a cwd outside the repo. Call it by that absolute path, using `git -C <root>` or `cwd`.

### 5. P1: A tracked file can disappear from a working-tree snapshot while `dirty` stays false
**Where:** `src/analyse/files.ts:95-99`. In the symlink branch and the `!st.isFile()` branch, `dirty` is never set; the second branch also records no limitation.

**Repro (run), with git's own status shown for comparison:**
- **(a) File replaced by a symlink.** `rm b.ts; ln -s a.ts b.ts`. git: ` T b.ts`. gitviz: `dirty=false`, files `["a.ts"]`, limitation symlink-skipped.
- **(b) File replaced by a directory.** `rm b.ts; mkdir b.ts`. git: ` D b.ts`. gitviz: `dirty=false`, files `["a.ts"]`, **no limitation at all**.
- **(c) Parent directory replaced by a symlink to outside.** `rm -rf sub; ln -s $S/outside2 sub`. git: ` D sub/config.ts`. gitviz: `dirty=false`. The outside file is correctly *not* read.

An untracked nested repository (`nested/` from `ls-files --others`) is also skipped silently, with no limitation.

**Fix:**
- A tracked candidate that is not a regular file, or that `isInside` rejects, makes the scan dirty whenever HEAD has a regular blob at that path.
- Record the non-file case as a limitation instead of a bare `continue`.

### 6. P1: Clean working trees are reported as dirty, and `contentHash` is not git's blob id (eol conversion, sparse checkout, files over 256 MB)
**Where:** `src/analyse/files.ts:113-116` (raw bytes hashed and compared with HEAD's oid), `:89-94` (missing file means dirty) and `:116` with `:140` (`null !== oid`).

**What's wrong:** The spec defines `contentHash` as "what `git hash-object` gives". With `text eol=crlf` attributes, or `core.autocrlf=true` (the Git for Windows default), the working-tree bytes differ from the blob. So every text file hashes differently: the scan says "uncommitted changes", and a compare of commit vs working tree lists every text file as modified. Sparse checkouts and files over 256 MB also produce `dirty=true` on a clean tree.

**Repro (run):**
```sh
newrepo d-e; printf '* text eol=crlf\n' > .gitattributes; printf 'export const a = 1;\nexport const b = 2;\n' > a.ts; git add .; git commit -qm init
cd $S; git clone -q d-e d-e-clone; cd d-e-clone; git status --short          # (empty: clean)
gv scan --out $S/o-de; gv scan --commit HEAD --out $S/o-de-c
gv compare $S/o-de-c/snapshot.json $S/o-de/snapshot.json --out $S/o-de-cmp
```
Observed:
- Working tree: `dirty=true`, `a.ts` 42 bytes, hash `ab2a5e9c…`.
- Commit: `a.ts` 40 bytes, hash `72ab60e1…`.
- Compare: `2 modified`.
- Sparse checkout (`git sparse-checkout set apps/a`, `git status` clean): `dirty=true`, `apps/b/y.ts` missing, no limitation.
- A clean repo with a 270 MB tracked file: output says `(uncommitted changes)`, `contentHash: null`.

**Fix:**
- Apply git's built-in eol normalisation in-process (CRLF→LF for paths whose attributes or autocrlf say text, found with `git check-attr`/`ls-files --eol`). Never run filters.
- Paths with `filter=` attributes (e.g. LFS): record them as a limitation and don't count them as dirty.
- Skip-worktree entries (sparse checkout): take their content from the index or the blob, and don't mark them dirty.
- When `contentHash` is null, compare `bytes` and the index's stat data instead of treating the file as changed.

### 7. P1: Non-UTF-8 filenames are dropped (working tree) or duplicated (commit)
**Where:** `src/git.ts:80,95,109`. `.toString("utf8")` turns invalid bytes into U+FFFD.

**Repro (run):** create `bad\xff.ts` and `bad\xfe.ts` plus `a.ts`, then commit.
- Working tree: `dirty=true` on a clean tree, files `["a.ts"]`. Both files are silently dropped because `lstat` of the mangled name fails, and there is no limitation.
- Commit mode: `["a.ts","bad�.ts","bad�.ts"]`, two inventory entries with the same `path`. `compare` builds a Map by path, so one entry is silently lost there.

**Fix:** keep paths as Buffers until the filesystem access is done. Record non-UTF-8 paths as a limitation, or encode them losslessly, and reject duplicate paths before writing.

### 8. P1: One over-long committed path makes every commit scan fail with a raw Zod dump
**Where:** `src/schema.ts:6` (`RelPath.max(4096)`) and `src/analyse/scan.ts:77`.

**Repro (run):** `git update-index --add --cacheinfo 100644,$blob,"<30×150-char dirs>/x.ts"` (4534 characters), then commit.
- `gv scan --commit HEAD` exits 1 with `gitviz: [ { "origin": "string", "code": "too_big", "maximum": 4096, …`. This also blocks `compare` with commits.
- Working-tree scan: `(uncommitted changes)` and the path is dropped silently.

**Fix:** skip such paths in gathering as a limitation, and never let one entry fail the whole scan.

### 9. P1: `repoId` is the lexicographically smallest root, not the first commit, so compare reports "different repositories" wrongly
**Where:** `src/git.ts:70-74`.

**Repro (run):**
- Merge an unrelated history (`git merge --allow-unrelated-histories side1`) whose root SHA sorts lower. `repoId` before the merge is `ccfa202e…`, after it `30fd0c9c…`, and `gv compare <first> <after>` gives "come from different repositories … Add --allow-unrelated".
- Shallow clones: `--depth 1` gives repoId `aaceed22…` and `--depth 2` gives `30fd0c9c…`, so compare is RED.

**Fix:** define the id as the root reached by following first parents (`rev-list --first-parent --max-parents=0`). Detect shallow repos (`rev-parse --is-shallow-repository`) and mark the id as unknown, giving amber rather than red. Update the spec wording to match.

### 10. P1: `--out` silently removes committed files from a commit scan, and `configHash` does not change
**Where:** `src/analyse/scan.ts:33,87-96,98-102`.

**What's wrong:** The output-folder exclusion also applies to files that are in the commit. `configHash` leaves exclusions out, even though the spec says it covers "exclusions + thresholds + options". So the same commit gives different inventories under the same hash, and compare says GREEN.

**Repro (run):**
```sh
newrepo outex; mkdir -p src docs; echo 'export const a=1;' > src/a.ts; echo '# d' > docs/x.md; git add .; git commit -qm init
gv scan --commit HEAD --out $S/o-ox1; gv scan --commit HEAD --out src
gv compare $S/o-ox1/snapshot.json $PWD/src/snapshot.json --out $S/o-ox-cmp
```
Observed: both snapshots have configHash `37fdab8cb76f941e`; inventories are `["docs/x.md","src/a.ts"]` vs `["docs/x.md"]`; compare is `green` with `removed: ["src/a.ts"]`.

**Fix:**
- In commit mode, exclude only `.gitviz/`; the output folder is not part of the commit.
- In working-tree mode, refuse an `--out` that contains tracked files, or include the effective exclusions in `configHash`.

### 11. P1: The generated-code check matches ordinary code and UI text, which zeroes the TS share
**Where:** `src/analyse/classify.ts:45,89`. The regex `/@generated|do not edit|auto-?generated/i` is applied to the first 1 KB of any code, not just a leading comment.

**Repro (run):** `src/Form.tsx` containing `<p>Do not edit this field after submitting.</p>`, `src/ids.ts` containing `export const isAutoGenerated = …`, and `src/plain.js`.
`gv scan --commit HEAD` gives `Files: 3 (source 1, generated 2)` and `TypeScript: 0% of application source lines`.

**Fix:** only look inside a leading comment block, on whole-word markers such as `@generated` or `DO NOT EDIT` at the start of a comment line. Add the two files above to fixture 01 as must-not cases.

### 12. P1: A commit scan hangs above 2 GiB of file content and fails above 4 GiB; memory is about 2× the repo size
**Where:** `src/git.ts:30` (maxBuffer 4 GiB) and `:113-130` (one `cat-file --batch` buffer for every blob), and `src/analyse/files.ts:46`. There is a per-file cap but no total-bytes cap.

**Repro (run):** I built 4,400 files of 1,000,000 bytes each (all under the 1 MB cap) with `git fast-import` (generator at `/tmp/claude-0/s/666849212187/scratchpad/audit-scratch/gen-fi.mjs`).
- `gv scan --commit HEAD` gives `gitviz: git cat-file could not run: spawnSync git ENOBUFS`.
- With `scan({maxFiles:N})`: N=1600 took 14.2 s at 3.1 GB RSS; N=2000 took 16.6 s at 3.9 GB.
- N=2200 (2.2 GB) did not finish in 150 s. The `cat-file` spawn itself finished in 5.9 s, so the time goes to `readBlobs` parsing a buffer over 2^31 bytes. N=3000 was still at 100% CPU after 10 minutes.

**Fix:** stream `cat-file --batch` with `spawn` and process each blob as it arrives, in chunks, keeping only what analysis needs. Add a total-bytes cap that records the rest as a limitation.

### 13. P1: Repo text reaches the terminal raw, and commit messages can forge rows in `gitviz commits`
**Where:** `src/git.ts:136-141` (splits on `\x1e`/`\x1f`, which can appear in commit messages) and `src/cli.ts:146-149`.

**Repro (run):** one commit with subject `innocent\033]0;PWNED-TITLE\007\033[2J`, another with message `part1\036fakesha\037date\037EVIL AUTHOR\037fake subject\037`. `gv commits .` printed:
- a forged row, `fakesha  date  fake subject  — EVIL AUTHOR`;
- raw `033 ] 0 ; … \a 033 [ 2 J` bytes, visible with `od -c`. That is an OSC title change and a screen clear; OSC 52 (clipboard write) works the same way.

**Fix:** use NUL separators: `-z` with `%x00`-delimited fields. Strip or escape C0/C1 control characters from everything printed that comes from the repo.

### 14. P2: JS→TS conversion pairing disagrees with the metric (two definitions of "JS/TS file")
**Where:** `src/compare/compare.ts:42-66` vs `src/analyse/classify.ts:48-72`. The extension regexes are case-sensitive and ignore category and language.

**Repro (run, `compareSnapshots` on inventories built with `categoryOf`/`languageOf`):**
- `src/Old.JS` → `src/Old.ts`: not converted, but `jsFiles` goes 1→0.
- `vite.config.js` → `.ts` and `test/x.test.js` → `.ts`: "2 converted JS→TS" while `jsFiles` stays 0→0.
- Exact move `src/a.js` → `lib/a.js` plus a new `src/a.ts`: reported as `converted src/a.js→src/a.ts` and `lib/a.js` added, with `jsFiles` 1→1.
- `a.jsx` removed, `a.ts` and `a.tsx` added: pairs `a.jsx`→`a.ts`.

**Fix:** derive conversions from `isConversionEligible`/`languageOf` (one owner). Run exact-content renames before path conversions. Prefer `.jsx`→`.tsx`.

### 15. P2: The spec says a schema mismatch is RED and can be overridden; the code refuses outright
**Where:** spec §5 ("Red: … or a schema mismatch. The comparison is still shown, but only after an explicit flag") vs `src/io.ts:24-26`.

**Repro (run):** `gv compare good.json snap-v2.json --allow-unrelated` gives "has snapshot schema 2; this gitviz reads schema 1", exit 1.

**Fix:** align the spec with the code. Migration is deferred anyway, so a hard refusal is reasonable, but the spec must say so.

### 16. P2: The snapshot schema is looser than the spec, so a tampered file gives wrong numbers
**Where:** `src/schema.ts:6,26-35,94-98`.

**Repro (run):** `compare` accepted a snapshot with:
- a duplicate `a.ts`, so `tsFiles` was 7 for 3 real TS entries;
- paths `../../etc/passwd`, `/abs/x.ts`, `C:\win\x.ts` and `nul\u0000.ts`;
- `status:"too-large"` with `lines:5000`;
- `contentHash:"not-a-hash"`, `scannedAt:"whenever"`;
- a 10 MB string in `examples` and a 25 KB `repoName` full of `<script>` (echoed to the terminal).

The integer limit (1e300) and unknown keys are correctly rejected.

**Fix:** validate repo-relative forward-slash paths (no `..`, no leading `/`, no `\`, no NUL), unique inventory paths, `lines===0` unless status is ok/unparsed, `contentHash` as 40 hex characters or null, an ISO `scannedAt`, and bounded string lengths.

### 17. P2: An absolute `--out` given through a symlinked repo path is not excluded
**Where:** `src/analyse/scan.ts:88-95`. `root` is git's real path; `resolve(d)` is not run through realpath.

**Repro (run):** `ln -s $S/linkedroot $S/linkedroot-link`, then twice `gv scan --include-untracked --out $S/linkedroot-link/reports/r2`. Result: inventory `["a.ts","reports/r2/snapshot.json"]`, `dirty=true`. This is common on macOS, where `/tmp` and `/var` are symlinks.

**Fix:** realpath the closest existing ancestor of each output dir before taking `relative`.

### 18. P2: A wrong `--scope` gives an empty snapshot with no warning; `compare` has no `--scope`
**Where:** `src/analyse/scan.ts:80-85`.

**Repro (run):** `--scope srcc`, `--scope ./a.ts` and `--scope x/./y` each give `Files: 0 ()` and exit 0.

Comparing a scoped snapshot against a commit always gives amber with "different scopes", because the commit side is scanned unscoped (`src/cli.ts:96-99`).

**Fix:** fail if the scope is not a directory in the scanned tree. Reject `.` segments. Add `--scope` to `compare` for commit sides.

### 19. P2: git errors show only the first stderr line, which can be a warning
**Where:** `src/git.ts:35`.

**Repro (run, in the finding 2 setup with the fix applied):** the message was `git ls-tree failed: warning: lazy fetching disabled; some objects may not be available`, and the actual `fatal:` line was hidden.

**Fix:** show the first `fatal:`/`error:` line, or the last non-empty line.

### 20. P2: `GIT_*` variables other than GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE leak into git
**Where:** `src/git.ts:13-21`.

**Repro (run):** `GIT_COMMON_DIR=$S/envB/.git gv scan` inside repo A gives "This repository has no commits yet". `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_SHALLOW_FILE`, `GIT_NAMESPACE` and similar also get through, for example when gitviz runs from inside a git hook. `GIT_CONFIG_COUNT` cannot override `-c core.fsmonitor=false` (checked).

**Fix:** remove every variable listed by `git rev-parse --local-env-vars`, plus `GIT_CONFIG_PARAMETERS`/`GIT_CONFIG_COUNT`.

### 21. P2: The `gitviz` binary can't work, and the docs promise it
**Where:** `package.json` (`"bin": {"gitviz": "dist/cli.js"}`), which has no build script, while `tsconfig` has `noEmit: true` and there is no `dist/`. Spec §2 and the CLI usage text present the command as `gitviz …`.

**Fix:** point `bin` at `src/cli.ts`, which runs under type stripping, or add a build step. Otherwise document `npm run gitviz --` as the only entry point.

### 22. P2: Test and fixture gaps against AGENTS.md
- Fixture 08 has no `expected.json` (only a README), against the AGENTS.md rule.
- No test covers `commits` against hostile config (finding 1), partial clones (2), output-path symlinks (3), or dirty with typechange, directory or eol (5, 6).
- The determinism test (`test/fixture-07-compare.test.ts:45-48`) uses `toEqual`, so key order is not checked; AGENTS.md asks for byte-identical output. A byte comparison via the CLI passed when I ran it.
- Fixture 08's `.gitattributes` `filter=evil` part can never fire, because no command gitviz runs applies filters, so it proves nothing. Its `core.fsmonitor` part does matter: removing SAFE_CONFIG on a scratch copy made that test fail.

---

## Suspected (not reproduced here)
- **S1 (would be P0 on Windows):** libuv on Windows searches the child's `cwd` before PATH. If so, a `git.exe` at the root of the scanned repo would run by default (finding 4). I could not test Windows here.
- **S2:** Working-tree mode keeps every file's content in memory (`files.ts:105-118`), with no total cap. Same scaling as finding 12; I did not measure it above 2 GB.
- **S3:** There is a gap between `lstat` and `readFileSync` (`files.ts:90` vs `:113`). A file swapped for a symlink or FIFO in between would be read or would block. Not reproduced.
- **S4:** `import.meta.main` (`cli.ts:170`) works on node 22.23; not checked at the `engines` floor of 22.18. If it were undefined there, the CLI would silently do nothing.

## Checked and OK
- `npx vitest run`: 53/53 pass. `npx tsc --noEmit -p tsconfig.json`: clean. The checkout was left unmodified.
- `core.fsmonitor`, untracked cache and hooks are neutralised for scan's git commands. `cat-file --batch` applies no filters or textconv. A `GIT_CONFIG_COUNT` env override of fsmonitor is beaten by `-c`.
- `core.worktree` pointing outside the repo fails closed: an error, nothing read.
- Symlinked files, symlinked parent directories and untracked symlinks are not read in working-tree mode, and a repo root reached through a symlink works. Commit mode skips mode 120000 and submodules, and records both as limitations.
- Filenames with newline, quotes, unicode and leading `--` round-trip correctly (`-z`, `core.quotePath=false`). A `--commit` value starting with `-` is refused.
- `--scope ../x` and `/etc` are refused.
- Determinism: byte-identical apart from `scannedAt` in both working-tree and commit modes, and the same when run from a subdirectory. A clean working-tree inventory equals the commit inventory.
- `countLines` and `blobId` match the spec and `git hash-object` (for unconverted content). The fixture 01 conversion numbers are right: `.d.ts`, `database.types.ts`, vendored, test and config files are excluded.
- Compare: empty files are never paired as renames; duplicate renames pair deterministically; `.d.ts` is not treated as a conversion; findings that are gone count as "resolved" only when every file they rest on has status `ok` in B, and are otherwise "no longer detected" (including findings that rest on no file). Fact diffs ignore evidence that only moved.
- Compatibility levels match spec §5, except the schema-mismatch case (finding 15).
- `readSnapshot` rejects unknown keys, a wrong `schemaVersion`, unsafe integers and invalid JSON, and handles 200k-deep nesting without crashing.
- A staged change reverted in the working tree, and a mode-only change, give `dirty=false`. That matches the inventory content but not `git status`, which is a judgement call worth stating in the spec.

---

## Fixes (recorded by Claude after the audit)

Every finding has a regression test in `test/audit-phase-1.test.ts`, named after it (F1–F22). All of them failed
before their fix, except F22's byte-identity test, which adds coverage for behaviour that already held. Phase 2 had
been built on top of phase 1 before this report arrived; phase 2's own audit and fixes came first (`6f7a93e`), and
these fixes were applied on top of both.

| Finding | Fix |
|---|---|
| 1 (P0) | `-c log.showSignature=false` in SAFE_CONFIG, and `--no-show-signature` on `git log`. |
| 2 (P0) | `GIT_NO_LAZY_FETCH=1` and `-c protocol.allow=never`. `ls-tree` runs without `--long`. Sizes come from `cat-file --batch-check`; in a partial clone, where that refuses, missing blobs are found with `rev-list --missing=print --no-walk <commit>`. Missing blobs are a new `missing-object` limitation, never `ok`/empty. |
| 3 (P0) | `prepareOutputDir` (in `io.ts`) refuses a path that goes through a symlink living inside the repository, or whose target file is a symlink. It creates folders one level at a time and checks each again. `writeJson` writes to a temporary file opened with `O_CREAT\|O_EXCL\|O_NOFOLLOW` and renames it into place. The CLI checks the output folder before scanning. |
| 4 | git is found once, from the absolute PATH entries only, and always run by its absolute path. |
| 5 | A tracked file now a symlink, reached through one, or replaced by a folder makes the scan dirty. A non-file is an `excluded` limitation, and so is an untracked nested repository. |
| 6 | Working-tree content is compared after git's own CRLF→LF normalisation (from `check-attr` text/eol and `core.autocrlf`; no filter is ever run). Files under a filter attribute have no hash, are a new `filtered` limitation, and don't count as changes. Sparse-checkout entries are read from the index. A file too big to hash is compared by size with the committed blob. |
| 7 | Paths stay as bytes until decoded with a strict UTF-8 decoder. Non-UTF-8 names are `excluded` limitations, shown with `%XX` escapes. |
| 8 | Paths over 4,096 characters, or with a backslash, are `excluded` limitations; one entry can no longer fail the scan. |
| 9 | `repoId` is the root reached by `rev-list --first-parent --max-parents=0`. It is `null` in a shallow clone, which compare treats as amber. Schema and spec updated. |
| 10 | A commit scan leaves out only `.gitviz/`. A working-tree `--out` that holds tracked files is refused. |
| 11 | The generated-code markers are matched only in the comments at the very top of a file. |
| 12 | Blobs are read in batches of at most 64 MB. A total-read cap (`maxTotalBytes`, default 512 MB, included in `configHash`) lists later files as `too-large` instead of reading them, in both modes. The 2 GiB run from the report was not repeated here. |
| 13 | `git log -z` with NUL-separated fields. Every CLI line passes through `say()`, which replaces control characters. |
| 14 | Conversions use `isConversionEligible` and the language of each entry. Renames are paired first, and `.jsx` prefers `.tsx`. |
| 15 | Spec §5 now says a different schema version is refused outright. |
| 16 | The schema validates repo-relative paths (`isRepoPath`), unique inventory paths and ids, `lines === 0` unless ok/unparsed, 40/64-hex object ids, ISO `scannedAt`, and bounded `repoName`, title and example lengths. |
| 17 | Output folders are resolved through symlinks (nearest existing ancestor) before being made repo-relative. |
| 18 | A scope that is not a folder of the scanned tree is refused, as are `.` segments. `compare` takes `--scope`. |
| 19 | `gitErrorLine` shows the first `fatal:`/`error:` line, or else the last line. |
| 20 | Every `GIT_*` variable is removed from git's environment. |
| 21 | `bin` is now `src/cli.ts`, which is executable and has a shebang. Spec §2 explains `npm run gitviz --` and `npm link`. |
| 22 | Fixture 08 has an `expected.json` (exact inventory, limitations, must-not strings), and its filter part now proves something (the `filtered` limitation). A byte-identity test was added, and tests cover findings 1–21. |
| S1 | Covered by the fix for 4 (absolute path); not tested on Windows. |
| S2 | Covered by the total-read cap. |
| S3 | Files are opened with `O_NOFOLLOW\|O_NONBLOCK` and checked with `fstat` on the descriptor before reading. |
| S4 | `cli.ts` falls back to comparing `process.argv[1]` with its own path when `import.meta.main` is missing. |
