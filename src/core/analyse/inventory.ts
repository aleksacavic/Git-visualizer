// One FileEntry per gathered file (spec §3.1): category, language, status, physical lines, bytes, content hash.
import type { FileEntry } from "../schema.ts";
import type { GatheredFile } from "./gather.ts";
import { categoryOf, CODE_LANGS, languageOf, workspaceDirsOf } from "./classify.ts";
import { countLines, isBinary } from "./content.ts";

export function buildInventory(files: GatheredFile[]): FileEntry[] {
  const workspaces = workspaceDirsOf(files.map((f) => f.path));
  return files.map((f) => {
    const language = languageOf(f.path);
    const binary = f.bytes !== null && isBinary(f.bytes);
    return {
      path: f.path,
      category: categoryOf(f.path, f.bytes, workspaces),
      language,
      // Phase 2 works out where code runs; until then every code file is "unknown".
      context: CODE_LANGS.has(language) ? "unknown" : null,
      status: f.bytes === null ? "too-large" : binary ? "binary" : "ok",
      lines: f.bytes === null || binary ? 0 : countLines(f.bytes),
      bytes: f.size,
      contentHash: f.blobId,
    };
  });
}
