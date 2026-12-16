// Facts about a file's bytes: its git blob id, whether it is binary, how many lines it has (spec §3.1, §4).
import { sha1Hex } from "../hash.ts";
import { encodeText } from "../text.ts";

/** git's blob id: sha1 of "blob <size>\0" followed by the content. Matches `git hash-object`. */
export function blobId(content: Uint8Array): string {
  return sha1Hex(encodeText(`blob ${content.length}\0`), content);
}

/** A file is binary when its first 8000 bytes contain a NUL (git's own test). */
export function isBinary(content: Uint8Array): boolean {
  return content.subarray(0, 8000).includes(0);
}

/** Physical lines: an empty file has 0; a last line without a newline still counts; no phantom line after a final newline. */
export function countLines(content: Uint8Array): number {
  if (content.length === 0) return 0;
  let n = 0;
  let pos = content.indexOf(10);
  while (pos !== -1) {
    n++;
    pos = content.indexOf(10, pos + 1);
  }
  return content[content.length - 1] === 10 ? n : n + 1;
}
