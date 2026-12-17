// Run by test/lean-strings.test.ts in its own Node process, with --expose-gc: analyses a small Supabase repository
// whose files each carry a tag made at run time, keeps what the analysis keeps (the snapshot, the Supabase pass's
// result, each file's facts), collects garbage and takes a heap snapshot. A string in the heap that holds a tag and more
// is a file's text still alive: a name taken from a syntax tree (a V8 substring keeps its whole parent) and not copied.
// Prints {"hits": [...]}, the first characters of each such string. Nothing is written anywhere.
import { getHeapSnapshot } from "node:v8";
import { analyse } from "../../src/core/analyse/analyse.ts";
import { blobId } from "../../src/core/analyse/content.ts";
import { NO_OUTSIDE } from "../../src/core/analyse/gather.ts";
import { buildInventory } from "../../src/core/analyse/inventory.ts";
import { parseCodeFiles, parseTree } from "../../src/core/analyse/parse.ts";
import { analyseSupabase } from "../../src/core/analyse/supabase.ts";

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error("run with --expose-gc");

const tag = ["QZX", "VJ"].join("") + process.pid; // built at run time: this script's own text never holds it

function files(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: "x", dependencies: { "@supabase/supabase-js": "2.0.0" } }),
    "src/keys.ts": `// ${tag}-keys\nexport const SUPABASE_KEY_CONSTANT = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY_FOR_THE_APP!;\n`,
    "src/client.ts":
      `// ${tag}-client\nimport { createClient } from "@supabase/supabase-js";\nimport { SUPABASE_KEY_CONSTANT } from "./keys";\n` +
      `export function makeTheSupabaseClientNow() { return createClient("u", SUPABASE_KEY_CONSTANT); }\n` +
      `export const supabaseClientInstance = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY_FOR_THE_JOBS!);\n`,
    "src/queries.ts":
      `// ${tag}-queries\nimport { supabaseClientInstance as sb } from "./client";\nimport { somethingWithALongName } from "./other-module-with-a-long-name";\n` +
      `export async function loadEverythingForTheDashboard() {\n` +
      `  await sb.schema("a_long_schema_name").from("a_table_with_a_long_name").select("*");\n` +
      `  await sb.from("another_table_with_a_long_name").upsert({});\n` +
      `  await sb.storage.from("a_bucket_with_a_long_name").createSignedUrl("p", 60);\n` +
      `  await sb.rpc("a_remote_procedure_with_a_long_name");\n  await sb.schema("another_long_schema").rpc("a_schema_procedure_long");\n` +
      `  await sb.functions.invoke("an-edge-function-with-a-long-name");\n  await sb.from(somethingWithALongName).select();\n}\n`,
    "src/other-module-with-a-long-name.ts": `// ${tag}-other\n"use client";\nexport const somethingWithALongName = "x";\n`,
  };
}

const enc = new TextEncoder();
const gathered = () => {
  const list = Object.entries(files()).map(([path, s]) => {
    const bytes = enc.encode(s);
    return { path, size: bytes.length, bytes, blobId: blobId(bytes) };
  });
  return { files: list.sort((a, b) => (a.path < b.path ? -1 : 1)), skipped: [], dirty: false, outside: NO_OUTSIDE };
};
const source = {
  repoId: null, repoName: "x/y", mode: "commit" as const, commitSha: "0".repeat(40), baseCommitSha: null, includesUntracked: false,
  scope: ".", scannedAt: "2026-12-17T00:00:00.000Z", config: { maxFileBytes: 1 << 20, maxFiles: 1000, maxTotalBytes: 1 << 28, largeFileLines: 1000 },
};

// What the whole analysis returns.
const snapshot = analyse(gathered(), source);
// What the steps keep while the analysis runs: each file's facts, and the Supabase pass's result.
const g = gathered();
const inventory = buildInventory(g.files);
const bytes = new Map(g.files.map((f) => [f.path, f.bytes]));
const opts = { isSupabaseWorkspacePackage: () => false };
const parsed = parseCodeFiles(inventory, (p) => bytes.get(p) ?? null, opts);
const code = analyseSupabase({
  inventory,
  parsed,
  load: (path) => {
    const f = inventory.find((x) => x.path === path)!;
    const t = parseTree(f, bytes.get(path)!);
    return t && !t.unparsed ? t.sf : null;
  },
  resolveLocal: (_from, spec) => (spec.startsWith("./") ? `src/${spec.slice(2)}.ts` : null),
  declaresSupabase: () => true,
  ...opts,
});
const kept = [snapshot, parsed, code];

gc();
const chunks: string[] = [];
for await (const c of getHeapSnapshot()) chunks.push(String(c));
const heap = JSON.parse(chunks.join("")) as { strings: string[] };
const hits = heap.strings.filter((s) => s.includes(tag) && s.length > tag.length + 16).map((s) => s.slice(0, 60));
console.log(JSON.stringify({ kept: kept.length, clients: code.clients.length, accesses: code.accesses.length, hits }));
