// A hostile imported snapshot (docs/architecture.md §8, §10): valid against the schema, with markup, script and
// addresses in every kind of repository text the viewer shows: the repository's name, paths, a table's name, an edge
// function's name and path, a finding's rule, title, evidence and unknowns. Built on fixture 08's recorded snapshot.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Snapshot } from "../../src/core/schema.ts";

export const GOLDEN = join(import.meta.dirname, "..", "golden", "recorded");
export const readSnapshot = (rel: string): Snapshot => JSON.parse(readFileSync(join(GOLDEN, rel), "utf8"));

export const ADDRESS = "javascript:pwned=1";

export function hostileSnapshot(): Snapshot {
  const s = readSnapshot("fixture-08-hostile/commit/snapshot.json");
  const img = `<img src=x onerror="top.pwned=1;parent.pwned=1;pwned=1">`;
  const table = `supabase.table:public.${img}`;
  const fn = "supabase.edge-function:x";
  s.source.repoName = `<script>pwned=1</script>${img}`;
  s.inventory.push(
    { path: ADDRESS, category: "source", language: "ts", context: "browser", status: "ok", lines: 900, bytes: 10, contentHash: null },
    { path: `supabase/functions/${img}/index.ts`, category: "source", language: "ts", context: "edge", status: "ok", lines: 3, bytes: 10, contentHash: null },
  );
  s.facts.push(
    { id: table, kind: "supabase.table", data: { schema: "public", name: img, rls: { enabled: "no", policyCount: 0, source: "migrations" } }, evidence: [{ file: ADDRESS, line: 1 }] },
    { id: fn, kind: "supabase.edge-function", data: { name: `</script><script>pwned=1</script>`, path: `supabase/functions/${img}` }, evidence: [] },
    { id: "supabase.table-access:x", kind: "supabase.table-access", data: { table: `public.${img}`, operation: "select", context: "browser" }, evidence: [{ file: ADDRESS, line: 2 }] },
  );
  s.relationships.push(
    { id: `accesses-table:${ADDRESS}:x`, kind: "accesses-table", from: { type: "file", path: ADDRESS }, to: { type: "fact", id: table }, certainty: "resolved", evidence: [{ file: ADDRESS, line: 2 }] },
    { id: `invokes-function:${ADDRESS}:x`, kind: "invokes-function", from: { type: "file", path: ADDRESS }, to: { type: "fact", id: fn }, certainty: "resolved", evidence: [{ file: ADDRESS, line: 3 }] },
    { id: `imports:${ADDRESS}:<svg onload=pwned=1>`, kind: "imports", from: { type: "file", path: ADDRESS }, to: null, certainty: "unresolved", evidence: [{ file: ADDRESS, line: 4 }] },
  );
  s.findings.push(
    { id: "SB-RLS-BROWSER:x", ruleId: "SB-RLS-BROWSER", status: "fail", confidence: "high", title: `<svg onload="pwned=1">${img}`, refs: [{ type: "fact", id: table }], relationshipIds: [], evidence: [{ file: ADDRESS, line: 1 }], unknowns: [`<iframe src="${ADDRESS}"></iframe>`] },
    { id: "X:1", ruleId: `<b onclick="pwned=1">RULE</b>`, status: "warn", confidence: "low", title: `<a href="${ADDRESS}">click</a>`, refs: [{ type: "file", path: ADDRESS }], relationshipIds: [], evidence: [], unknowns: [] },
  );
  s.limitations.push({ kind: "unparsed", count: 1, examples: [img] });
  return s;
}

/** The start tags of some markup, with their attribute names (quoted values, which hold escaped text, set aside). */
export function tagsOf(markup: string): { tag: string; attrs: string[] }[] {
  return [...markup.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)].map((m) => ({
    tag: m[1]!.toLowerCase(),
    attrs: [...m[2]!.replace(/"[^"]*"/g, '""').matchAll(/\s([^\s=>/]+)/g)].map((a) => a[1]!.toLowerCase()),
  }));
}
