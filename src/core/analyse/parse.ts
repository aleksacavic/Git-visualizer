// Parses code files, as text, with the TypeScript parser bundled in ts-morph (reached through ../ts.ts), one at a time.
// Nothing is type-checked, resolved through node_modules or executed (AGENTS.md P0).
import { ts } from "../ts.ts";
import type { FileEntry } from "../schema.ts";
import { CODE_LANGS, isTestData } from "./classify.ts";
import { decodeText } from "../text.ts";
import { factsOf, type FactOptions, type FileFacts } from "./file-facts.ts";

/**
 * What the analysis keeps of a parsed file: the facts it needs, never the syntax tree. A tree takes 25 to 50 bytes of
 * memory per byte of code (docs/architecture.md §24.4.1), so each is dropped as soon as its facts are out; the Supabase
 * pass parses again, one file at a time, the few files it needs a tree for (`supabase`). `facts` is null when the
 * parser gave up altogether (for example, nesting deeper than the call stack).
 */
export type Parsed = { path: string; unparsed: boolean; facts: FileFacts | null };

const KIND: Record<string, ts.ScriptKind> = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JS, jsx: ts.ScriptKind.JSX, dts: ts.ScriptKind.TS };

/** Categories whose code is part of the application, and so takes part in the import graph and contexts. */
export const GRAPH_CATEGORIES = new Set<FileEntry["category"]>(["source", "generated", "test"]);

/** Parses one file. null when the parser gave up (a RangeError: the call stack ran out). */
export function parseTree(f: Pick<FileEntry, "path" | "language">, content: Uint8Array): { sf: ts.SourceFile; unparsed: boolean } | null {
  // .js files may hold JSX in React projects: parse them as JSX so a component doesn't read as broken.
  const kind = f.language === "js" ? ts.ScriptKind.JSX : (KIND[f.language] ?? ts.ScriptKind.TS);
  let sf: ts.SourceFile;
  try {
    sf = ts.createSourceFile(f.path, decodeText(content), ts.ScriptTarget.Latest, true, kind);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e; // stack overflow on pathological nesting: the file can't be read
    return null;
  }
  const diags = (sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  return { sf, unparsed: diags.length > 0 };
}

export function parseCodeFiles(inventory: FileEntry[], contentOf: (path: string) => Uint8Array | null, opts: FactOptions): Map<string, Parsed> {
  const out = new Map<string, Parsed>();
  for (const f of inventory) {
    if (!CODE_LANGS.has(f.language) || !GRAPH_CATEGORIES.has(f.category) || f.status !== "ok") continue;
    if (f.category === "test" && isTestData(f.path)) continue; // sample code for tests, not the project's own code
    const content = contentOf(f.path);
    if (!content) continue;
    const t = parseTree(f, content);
    if (!t) {
      out.set(f.path, { path: f.path, unparsed: true, facts: null });
      continue;
    }
    // The tree goes out of reach here: only its facts are kept.
    out.set(f.path, { path: f.path, unparsed: t.unparsed, facts: factsOf(f, t.sf, opts) });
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
