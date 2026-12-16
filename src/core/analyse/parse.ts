// Parses code files once, as text, with the TypeScript parser bundled in ts-morph (reached through ../ts.ts).
// Nothing is type-checked, resolved through node_modules or executed (AGENTS.md P0).
import { ts } from "../ts.ts";
import type { FileEntry } from "../schema.ts";
import { CODE_LANGS, isTestData } from "./classify.ts";
import { decodeText } from "../text.ts";

/** `sf` is null when the parser gave up altogether (for example, nesting deeper than the call stack). */
export type Parsed = { path: string; sf: ts.SourceFile | null; unparsed: boolean };

const KIND: Record<string, ts.ScriptKind> = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JS, jsx: ts.ScriptKind.JSX, dts: ts.ScriptKind.TS };

/** Categories whose code is part of the application, and so takes part in the import graph and contexts. */
export const GRAPH_CATEGORIES = new Set<FileEntry["category"]>(["source", "generated", "test"]);

export function parseCodeFiles(inventory: FileEntry[], contentOf: (path: string) => Uint8Array | null): Map<string, Parsed> {
  const out = new Map<string, Parsed>();
  for (const f of inventory) {
    if (!CODE_LANGS.has(f.language) || !GRAPH_CATEGORIES.has(f.category) || f.status !== "ok") continue;
    if (f.category === "test" && isTestData(f.path)) continue; // sample code for tests, not the project's code
    const content = contentOf(f.path);
    if (!content) continue;
    // .js files may hold JSX in React projects: parse them as JSX so a component doesn't read as broken.
    const kind = f.language === "js" ? ts.ScriptKind.JSX : (KIND[f.language] ?? ts.ScriptKind.TS);
    let sf: ts.SourceFile;
    try {
      sf = ts.createSourceFile(f.path, decodeText(content), ts.ScriptTarget.Latest, true, kind);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e; // stack overflow on pathological nesting: the file can't be read
      out.set(f.path, { path: f.path, sf: null, unparsed: true });
      continue;
    }
    const diags = (sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
    out.set(f.path, { path: f.path, sf, unparsed: diags.length > 0 });
  }
  return out;
}

export function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** The directives at the top of a file ("use client", "use server"). */
export function directivesOf(sf: ts.SourceFile): Set<string> {
  const out = new Set<string>();
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) out.add(st.expression.text);
    else break;
  }
  return out;
}
