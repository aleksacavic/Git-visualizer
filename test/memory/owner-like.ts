// The owner-like synthetic case of S0 (docs/architecture.md §24.4.1): 2,800 files, about 12 MB of TS/TSX and 40 MB in
// all, analysed once by the core. Run by test/memory/check.ts under a small heap (`--max-old-space-size`), not by
// `npm test`. Deterministic: the same variant gives the same bytes and the same snapshot. No repository content.
//
//   node test/memory/owner-like.ts [plain|supabase]
//
// `supabase`: every file reads a table, calls an RPC and an edge function through a client made in every 25th file
// from a key constant in another file (the Supabase pass's worst case for parsing again, D-32).
import { analyse, type SourceInputs } from "../../src/core/analyse/analyse.ts";
import { blobId } from "../../src/core/analyse/content.ts";
import { NO_OUTSIDE, type Gathered, type GatheredFile } from "../../src/core/analyse/gather.ts";
import { sha256Hex } from "../../src/core/hash.ts";
import { encodeText } from "../../src/core/text.ts";

const variant = process.argv[2] ?? "plain";
if (variant !== "plain" && variant !== "supabase") throw new Error(`unknown variant "${variant}": plain or supabase`);
const SB = variant === "supabase";

let seed = 1;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};

function tsFile(i: number, n: number, targetBytes: number, dir: (k: number) => string): string {
  const lines: string[] = [];
  for (let k = 1; k <= Math.min(6, n - 1); k++) {
    const j = (i + k * 7) % n;
    lines.push(`import { fn${j}, Thing${j} } from "../${dir(j)}/m${j}";`);
  }
  if (SB) {
    const home = i - (i % 25);
    if (i % 25 === 0) lines.push(`import { createClient } from "@supabase/supabase-js";`, `import { KEY } from "../config/keys";`, `export const sb = createClient(process.env.URL!, KEY);`);
    else lines.push(`import { sb } from "../${dir(home)}/m${home}";`);
    lines.push(`export async function q${i}(id: number) {`, `  const { data } = await sb.from("table_${i % 40}").select("*").eq("id", id);`,
      `  await sb.rpc("fn_${i % 7}", { id }); await sb.functions.invoke("job-${i % 3}");`, `  return Array.from(data ?? []);`, `}`);
  } else if (i % 25 === 0) lines.push(`import { createClient } from "@supabase/supabase-js";`, `const sb = createClient(process.env.URL!, process.env.KEY!);`);
  lines.push(`export interface Thing${i} { id: number; name: string; tags: string[]; nested: { a: number; b?: string } }`);
  let size = lines.join("\n").length;
  for (let f = 0; size < targetBytes; f++) {
    const block = [
      `export function fn${i}${f ? "_" + f : ""}(input: Thing${i}, flag = ${f % 2 === 0}): number {`,
      `  let total = 0;`,
      `  for (const t of input.tags) { if (t.length > ${f % 9}) total += t.length * ${f + 1}; else total -= 1; }`,
      `  const mapped = input.tags.map((x, k) => ({ x, k, w: x.charCodeAt(0) % ${(f % 13) + 2} })).filter((o) => o.w > 1);`,
      `  switch (input.id % 4) { case 0: total += mapped.length; break; case 1: total *= 2; break; default: total = flag ? total : -total; }`,
      `  return input.nested.b ? total + input.nested.a : total;`,
      `}`,
      `export class Svc${i}_${f} { private cache = new Map<string, number>(); get(k: string): number | undefined { return this.cache.get(k) ?? (k.length > ${f % 5} ? ${f} : undefined); } }`,
    ];
    lines.push(...block);
    size += block.join("\n").length + 1;
  }
  return lines.join("\n") + "\n";
}

function ownerLike(): Gathered {
  const files: GatheredFile[] = [];
  const add = (path: string, s: string | Uint8Array) => {
    const bytes = typeof s === "string" ? encodeText(s) : s;
    files.push({ path, size: bytes.length, bytes, blobId: blobId(bytes) });
  };
  add("package.json", JSON.stringify({ name: "synthetic", dependencies: { "@supabase/supabase-js": "2.0.0", react: "19.0.0" } }, null, 2));
  add("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx", module: "esnext" } }, null, 2));
  const n = 1_600;
  const dir = (k: number) => `src/d${k % 50}`;
  if (SB) add("src/config/keys.ts", `export const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;\n`);
  for (let i = 0; i < n; i++) add(`${dir(i)}/m${i}.${i % 5 === 0 ? "tsx" : "ts"}`, tsFile(i, n, 7_500, dir));
  for (let i = 0; i < 40; i++)
    add(`supabase/migrations/2026010100${String(i).padStart(4, "0")}_m.sql`,
      `create table t${i} (id bigint primary key, name text);\nalter table t${i} enable row level security;\ncreate policy p${i} on t${i} for select using (true);\n`);
  for (let i = 0; i < 600; i++) add(`docs/d${i % 20}/note${i}.md`, `# Note ${i}\n\n` + "Lorem ipsum dolor sit amet. ".repeat(150));
  for (let i = 0; i < 140; i++) add(`data/f${i}.json`, JSON.stringify(Array.from({ length: 900 }, (_, k) => ({ k, v: `value-${i}-${k}` }))));
  for (let i = 0; i < 418; i++) {
    const b = new Uint8Array(55_000);
    for (let k = 0; k < b.length; k++) b[k] = (rnd() * 256) | 0;
    b[10] = 0;
    add(`assets/a${i % 10}/img${i}.png`, b);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, skipped: [], dirty: false, outside: NO_OUTSIDE };
}

const SOURCE: SourceInputs = {
  repoId: null, repoName: "synthetic/owner-like", mode: "commit", commitSha: "0".repeat(40), baseCommitSha: null, includesUntracked: false,
  scope: ".", scannedAt: "2026-12-17T00:00:00.000Z",
  config: { maxFileBytes: 1024 * 1024, maxFiles: 100_000, maxTotalBytes: 512 * 1024 * 1024, largeFileLines: 1000 },
};

const g = ownerLike();
let all = 0;
let code = 0;
for (const f of g.files) {
  all += f.size;
  if (/\.tsx?$/.test(f.path)) code += f.size;
}
const cpu = process.cpuUsage();
const snapshot = analyse(g, SOURCE);
const used = process.cpuUsage(cpu);
const json = JSON.stringify(snapshot, null, 2) + "\n";
const mb = (x: number) => +(x / 1048576).toFixed(1);
console.log(JSON.stringify({
  variant, files: g.files.length, allMB: mb(all), tsMB: mb(code), analyseCpuMs: Math.round((used.user + used.system) / 1000),
  facts: snapshot.facts.length, relationships: snapshot.relationships.length, snapshotSha256: sha256Hex(encodeText(json)),
}));
