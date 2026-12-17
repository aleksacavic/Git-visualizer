// Gathers "what the analyser could not see" into the snapshot's limitations (spec §3.4): one entry per kind,
// counted, with up to ten example paths, in a fixed order. The visitor's left-out folders (docs/architecture.md §24.6)
// come first among the `excluded` examples, so all of them (at most 10) are always named.
import type { Limitation } from "../schema.ts";

type Kind = Limitation["kind"];
const ORDER: Kind[] = ["excluded", "symlink-skipped", "missing-object", "too-large", "filtered", "unparsed", "dynamic-import", "unresolved-call"];

export function collectLimitations(items: { kind: Kind; example: string }[], leftOut: readonly string[] = []): Limitation[] {
  const byKind = new Map<Kind, Set<string>>();
  const counts = new Map<Kind, number>();
  for (const it of items) {
    counts.set(it.kind, (counts.get(it.kind) ?? 0) + 1);
    let set = byKind.get(it.kind);
    if (!set) byKind.set(it.kind, (set = new Set()));
    set.add(it.example);
  }
  return ORDER.filter((k) => counts.has(k)).map((kind) => ({
    kind,
    count: counts.get(kind) ?? 0,
    examples: ordered(kind, [...(byKind.get(kind) ?? [])], leftOut).slice(0, 10),
  }));
}

function ordered(kind: Kind, examples: string[], leftOut: readonly string[]): string[] {
  if (kind !== "excluded" || !leftOut.length) return examples.sort();
  const first = leftOut.filter((f) => examples.includes(f));
  return [...first, ...examples.filter((e) => !first.includes(e)).sort()];
}

/**
 * The left-out folders a snapshot names (docs/architecture.md §24.6): the `excluded` examples ending in "/". No other
 * example does (a path is a file's, or a nested repository's without the slash), and all left-out folders that held
 * files in the scope are named, first. So a snapshot says what it left out by itself, downloaded and loaded again
 * too (Codex SR-6), without a schema change. A left-out folder with no file in the scope isn't named: it changed
 * nothing in the inventory, only `configHash`.
 */
export function leftOutShown(limitations: readonly Limitation[]): string[] {
  return (limitations.find((l) => l.kind === "excluded")?.examples ?? []).filter((e) => e.endsWith("/"));
}
