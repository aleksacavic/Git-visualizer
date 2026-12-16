// One FileEntry per gathered file (spec §3.1): category, language, status, physical lines, bytes, content hash.
import type { FileEntry } from "../schema.ts";
import type { RawFile } from "./files.ts";
import { categoryOf, CODE_LANGS, languageOf, workspaceDirsOf } from "./classify.ts";
import { countLines, isBinary } from "./content.ts";

export function buildInventory(files: RawFile[]): FileEntry[] {
  const workspaces = workspaceDirsOf(files.map((f) => f.path));
  return files.map((f) => {
    const language = languageOf(f.path);
    const binary = f.content !== null && isBinary(f.content);
    return {
      path: f.path,
      category: categoryOf(f.path, f.content, workspaces),
      language,
      // Phase 2 works out where code runs; until then every code file is "unknown".
      context: CODE_LANGS.has(language) ? "unknown" : null,
      status: f.content === null ? "too-large" : binary ? "binary" : "ok",
      lines: f.content === null || binary ? 0 : countLines(f.content),
      bytes: f.bytes,
      contentHash: f.contentHash,
    };
  });
}
