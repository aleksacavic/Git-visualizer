// Phase 2 findings (spec §4): CYCLE and LARGE-FILE. Both are warnings: worth a look, not proof of a fault.
import type { Finding, FileEntry, Relationship } from "../schema.ts";

export const DEFAULT_LARGE_FILE_LINES = 400;

/** The snapshot's order for facts, relationships and findings: by id, compared as UTF-16 code units. */
export function byId<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * One finding per group of files caught in import loops. Its id is the sorted member list, so it is stable. Only the
 * eager imports between members are the loop's evidence: a lazy import() between them is not part of it.
 */
export function cycleFindings(cycles: string[][], relationships: Relationship[], eager: Map<string, string[]>): Finding[] {
  return cycles.map((members) => {
    const inside = new Set(members);
    const rels = relationships.filter(
      (r) => r.from.type === "file" && inside.has(r.from.path) && r.to?.type === "file" && inside.has(r.to.path) && (eager.get(r.from.path) ?? []).includes(r.to.path),
    );
    return {
      id: `CYCLE:${members.join(",")}`,
      ruleId: "CYCLE",
      status: "warn",
      confidence: "high",
      title: members.length === 1 ? `${members[0]} imports itself` : `Circular imports between ${members.length} files`,
      refs: members.map((path) => ({ type: "file" as const, path })),
      relationshipIds: rels.map((r) => r.id),
      evidence: rels.flatMap((r) => r.evidence),
      unknowns: [],
    };
  });
}

export function largeFileFindings(inventory: FileEntry[], threshold: number): Finding[] {
  return inventory
    .filter((f) => f.category === "source" && ["ts", "tsx", "js", "jsx"].includes(f.language) && f.lines > threshold)
    .map((f) => ({
      id: `LARGE-FILE:${f.path}`,
      ruleId: "LARGE-FILE",
      status: "warn" as const,
      confidence: "high" as const,
      title: `${f.path} has ${f.lines} lines (over ${threshold})`,
      refs: [{ type: "file" as const, path: f.path }],
      relationshipIds: [],
      evidence: [{ file: f.path }],
      unknowns: [],
    }));
}

/** A snapshot's findings with LARGE-FILE made again at `threshold` from its inventory, in the snapshot's order. */
export function withLargeFileThreshold(findings: readonly Finding[], inventory: FileEntry[], threshold: number): Finding[] {
  return byId([...findings.filter((f) => f.ruleId !== "LARGE-FILE"), ...largeFileFindings(inventory, threshold)]);
}
