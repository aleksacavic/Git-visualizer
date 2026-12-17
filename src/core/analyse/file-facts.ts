// The facts of one parsed file that the rest of the analysis needs, taken while its syntax tree is in memory, so the
// tree can be dropped straight after (parse.ts). Each is what the later step used to compute from the tree itself.
import type { FileEntry } from "../schema.ts";
import { ts } from "../ts.ts";
import type { Side } from "./context.ts";
import { extractImports, type ImportRef } from "./imports.ts";
import { directivesOf } from "./parse.ts";
import { factoryCalls, importsOf, isSupabaseCall } from "./supabase-clients.ts";
import { ownCopy } from "../text.ts";

export type FactOptions = { isSupabaseWorkspacePackage: (specifier: string) => boolean };

export type FileFacts = {
  /** For the import graph (graph.ts). */
  imports: ImportRef[];
  /** The file's own context marker from its code: a directive or `import "server-only"` (context.ts). */
  marker: Side | null;
  /**
   * For the Supabase pass (supabase.ts), source files only: whether the file creates a client, and whether it has a
   * call of a method pass 2 reads (`SUPABASE_CALLS`: `x.from(…)`, `x.rpc(…)`, `x.functions.invoke(…)`). A file with
   * neither gives that pass nothing but, at most, a key constant another file's client reads: its tree is parsed again
   * only then.
   */
  supabase: { creates: boolean; calls: boolean } | null;
};

export function factsOf(f: Pick<FileEntry, "path" | "category">, sf: ts.SourceFile, opts: FactOptions): FileFacts {
  return {
    // A specifier read from the tree is a slice of the file's text, and keeps the whole text alive; a copy doesn't.
    imports: extractImports(sf).map((i) => (i.specifier === null ? i : { ...i, specifier: ownCopy(i.specifier) })),
    marker: markerInCode(sf),
    supabase: f.category === "source" ? { creates: factoryCalls(importsOf(f.path, sf, opts)).length > 0, calls: hasSupabaseCall(sf) } : null,
  };
}

function markerInCode(sf: ts.SourceFile): Side | null {
  const d = directivesOf(sf);
  if (d.has("use client")) return "browser";
  if (d.has("use server")) return "server";
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (st.moduleSpecifier.text === "server-only") return "server";
    if (st.moduleSpecifier.text === "client-only") return "browser";
  }
  return null;
}

function hasSupabaseCall(sf: ts.SourceFile): boolean {
  const stack: ts.Node[] = [sf];
  while (stack.length) {
    const node = stack.pop()!;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && isSupabaseCall(node.expression.name.text)) return true;
    ts.forEachChild(node, (k) => {
      stack.push(k);
    });
  }
  return false;
}
