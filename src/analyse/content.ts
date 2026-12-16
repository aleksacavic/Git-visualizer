// Facts about a file's bytes: its git blob id, whether it is binary, how many lines it has (spec §3.1, §4).
import { createHash } from "node:crypto";

/** git's blob id: sha1 of "blob <size>\0" followed by the content. Matches `git hash-object`. */
export function blobId(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

/** A file is binary when its first 8000 bytes contain a NUL (git's own test). */
export function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

/** Physical lines: an empty file has 0; a last line without a newline still counts; no phantom line after a final newline. */
export function countLines(content: Buffer): number {
  if (content.length === 0) return 0;
  let n = 0;
  let pos = content.indexOf(10);
  while (pos !== -1) {
    n++;
    pos = content.indexOf(10, pos + 1);
  }
  return content[content.length - 1] === 10 ? n : n + 1;
}
