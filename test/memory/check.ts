// The memory-bound check (D-32, docs/architecture.md §24.4.1): the owner-like synthetic case must be analysed within a
// 96 MB JavaScript heap, in both variants of test/memory/owner-like.ts. Before D-32 it needed 645 MB. Not part of
// `npm test` (it takes about half a minute); run it after any change to the analysis:
//
//   npm run check:memory
//
// Each variant runs in its own Node process with `--max-old-space-size=96`. A heap too small ends that process with
// "JavaScript heap out of memory" and a non-zero exit, and this check fails, naming the variant. Exit 0: both completed.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const HEAP_MB = 96;
const CASE = join(import.meta.dirname, "owner-like.ts");

let failed = 0;
for (const variant of ["plain", "supabase"]) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, CASE, variant], { encoding: "utf8", maxBuffer: 1 << 24 });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (r.status === 0) {
    console.log(`ok    owner-like (${variant}) within a ${HEAP_MB} MB heap, ${seconds} s: ${r.stdout.trim()}`);
    continue;
  }
  failed++;
  const why = /heap out of memory/i.test(r.stderr) ? "ran out of memory" : `exited with ${r.status ?? r.signal}`;
  console.error(`FAIL  owner-like (${variant}) ${why} within a ${HEAP_MB} MB heap, after ${seconds} s`);
  console.error(r.stderr.split("\n").slice(-12).join("\n"));
}
process.exit(failed ? 1 : 0);
