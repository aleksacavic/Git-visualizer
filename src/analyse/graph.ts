// The local import graph (spec §4): one `imports` relationship per (file, target), with every line as evidence.
// Resolved targets are file refs; a local import that resolves to nothing is `unresolved` with `to: null`; an
// import() or require() whose argument isn't a string literal is one `unresolved` relationship per file, plus a
// `dynamic-import` limitation. Declared packages and builtins are external: they show up as dependency facts.
import type { Evidence, Relationship } from "../schema.ts";
import { extractImports, Resolver } from "./imports.ts";
import type { Parsed } from "./parse.ts";

export type Graph = {
  relationships: Relationship[];
  /** Resolved runtime imports between code files (static, require and literal import()), for contexts. */
  runtime: Map<string, string[]>;
  /** The same without lazy import() calls, for cycles: a lazy import doesn't run at load time. */
  eager: Map<string, string[]>;
  /** Files with a non-literal import() or require(). */
  dynamic: string[];
};

export function buildGraph(parsed: Map<string, Parsed>, resolver: Resolver): Graph {
  const rels = new Map<string, Relationship>();
  const runtime = new Map<string, Set<string>>();
  const eager = new Map<string, Set<string>>();
  const dynamic: string[] = [];
  const push = (m: Map<string, Set<string>>, a: string, b: string) => {
    let s = m.get(a);
    if (!s) m.set(a, (s = new Set()));
    s.add(b);
  };
  const lines = new Map<string, Set<number>>(); // per relationship, the lines already in its evidence
  const addRel = (id: string, base: Omit<Relationship, "id" | "evidence">, ev: Evidence) => {
    const r = rels.get(id);
    const seen = lines.get(id);
    if (r && seen) {
      if (!seen.has(ev.line ?? 0)) {
        seen.add(ev.line ?? 0);
        r.evidence.push(ev);
      }
    } else {
      rels.set(id, { id, ...base, evidence: [ev] });
      lines.set(id, new Set([ev.line ?? 0]));
    }
  };

  for (const [path, p] of [...parsed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (p.unparsed || !p.sf) continue; // what the parser could not read is a limitation, not a guess
    let hasDynamic = false;
    const keepInline = resolver.keepsInlineTypeImports(path);
    for (const imp of extractImports(p.sf)) {
      if (imp.inlineTypeOnly && !keepInline) continue; // erased at compile time, like `import type`
      const ev = { file: path, line: imp.line };
      if (imp.specifier === null) {
        hasDynamic = true;
        addRel(`imports:${path}:<dynamic>`, { kind: "imports", from: { type: "file", path }, to: null, certainty: "unresolved" }, ev);
        continue;
      }
      const res = resolver.resolve(path, imp.specifier);
      if (res.kind === "external" || res.kind === "outside") continue; // packages; files the scope leaves out
      if (res.kind === "missing") {
        addRel(`imports:${path}:${imp.specifier}`, { kind: "imports", from: { type: "file", path }, to: null, certainty: "unresolved" }, ev);
        continue;
      }
      if (res.kind === "asset") continue; // stylesheets, images and JSON are not part of the code graph
      addRel(`imports:${path}:${res.path}`, { kind: "imports", from: { type: "file", path }, to: { type: "file", path: res.path }, certainty: "resolved" }, ev);
      if (/\.d\.[cm]?ts$/.test(res.path)) continue; // declarations only: nothing of them runs
      push(runtime, path, res.path);
      if (!imp.lazy) push(eager, path, res.path);
    }
    if (hasDynamic) dynamic.push(path);
  }
  const relationships = [...rels.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const r of relationships) r.evidence.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  const toMap = (m: Map<string, Set<string>>) => new Map([...m].map(([k, v]) => [k, [...v].sort()]));
  return { relationships, runtime: toMap(runtime), eager: toMap(eager), dynamic };
}

/** Groups of files that import each other, directly or round a loop (strongly connected components, Tarjan). */
export function findCycles(edges: Map<string, string[]>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const nodes = [...new Set([...edges.keys(), ...[...edges.values()].flat()])].sort();

  // Iterative, so a long import chain can't overflow the call stack.
  for (const start of nodes) {
    if (idx.has(start)) continue;
    const work: [string, number][] = [[start, 0]];
    idx.set(start, index); low.set(start, index); index++;
    stack.push(start); onStack.add(start);
    while (work.length) {
      const top = work[work.length - 1] as [string, number];
      const [v, i] = top;
      const next = edges.get(v) ?? [];
      if (i < next.length) {
        top[1]++;
        const w = next[i] as string;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++;
          stack.push(w); onStack.add(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent[0], Math.min(low.get(parent[0])!, low.get(v)!));
      if (low.get(v) === idx.get(v)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop() as string; onStack.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1 || (edges.get(v) ?? []).includes(v)) out.push(comp.sort());
      }
    }
  }
  return out.sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
}
