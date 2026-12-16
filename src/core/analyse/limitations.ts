// Gathers "what the analyser could not see" into the snapshot's limitations (spec §3.4): one entry per kind,
// counted, with up to ten example paths, in a fixed order.
import type { Limitation } from "../schema.ts";

type Kind = Limitation["kind"];
const ORDER: Kind[] = ["excluded", "symlink-skipped", "missing-object", "too-large", "filtered", "unparsed", "dynamic-import", "unresolved-call"];

export function collectLimitations(items: { kind: Kind; example: string }[]): Limitation[] {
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
    examples: [...(byKind.get(kind) ?? [])].sort().slice(0, 10),
  }));
}
