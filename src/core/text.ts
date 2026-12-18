// Bytes to text, the one way the core does it (docs/architecture.md §4). Each function reproduces what the command
// line did with Node's Buffer before the core split, so the snapshots stay byte for byte the same:
//   - decodeText: Buffer#toString("utf8"). A byte-order mark is kept as U+FEFF (the platform's default decoder
//     drops it, so it is never used directly); each invalid UTF-8 sequence becomes U+FFFD, as WHATWG decoders do.
//   - decodeLatin1: Buffer#toString("latin1"). One character per byte, U+0000 to U+00FF (not windows-1252).
//   - decodeBase64Url: Buffer.from(text, "base64url"), Node's lenient decoder.

const UTF8 = new TextDecoder("utf-8", { ignoreBOM: true, fatal: false });

/** UTF-8 text, with a byte-order mark kept and invalid sequences replaced by U+FFFD. */
export function decodeText(bytes: Uint8Array): string {
  return UTF8.decode(bytes);
}

/** One character per byte (Latin-1, also called ISO-8859-1), as git and Node read "binary" strings. */
export function decodeLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

const B64 = (() => {
  const t = new Int8Array(256).fill(-1);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < alphabet.length; i++) t[alphabet.charCodeAt(i)] = i;
  t[43] = t[45] = 62; // "+" and "-"
  t[47] = t[95] = 63; // "/" and "_"
  return t;
})();

/**
 * Node's base64 and base64url decoding (both alphabets are accepted): each character is taken as its low byte;
 * characters outside the alphabet are skipped; decoding stops at the first "=" or at the end. The output is at most
 * the size Node reserves for the input's length, as Node's is.
 */
export function decodeBase64Url(text: string): Uint8Array {
  let size = text.length;
  if (size < 2) return new Uint8Array(0);
  if (text.charCodeAt(size - 1) === 61) {
    size--;
    if (text.charCodeAt(size - 1) === 61) size--;
  }
  const cap = size > 1 ? Math.floor(size / 4) * 3 + Math.floor(((size % 4) + 1) / 2) : 0;
  const out = new Uint8Array(cap);
  let n = 0;
  let i = 0;
  const next = (): number => {
    while (i < text.length) {
      const c = text.charCodeAt(i++) & 0xff;
      const v = B64[c]!;
      if (v >= 0) return v;
      if (c === 61) return -1;
    }
    return -1;
  };
  while (n < cap) {
    const a = next();
    if (a < 0) break;
    const b = next();
    if (b < 0) break;
    out[n++] = ((a & 0x3f) << 2) | ((b & 0x30) >> 4);
    if (n >= cap) break;
    const c = next();
    if (c < 0) break;
    out[n++] = ((b & 0x0f) << 4) | ((c & 0x3c) >> 2);
    if (n >= cap) break;
    const d = next();
    if (d < 0) break;
    out[n++] = ((c & 0x03) << 6) | (d & 0x3f);
  }
  return out.subarray(0, n);
}

/** UTF-8 bytes of a string (lone surrogates become U+FFFD, as Buffer.from(text) does). */
export function encodeText(text: string): Uint8Array {
  return ENCODER.encode(text);
}
const ENCODER = new TextEncoder();

/**
 * A copy of a string that shares no memory with the string it came from. In V8 a substring of 13 characters or more is
 * a view that keeps its whole parent alive: a name read from a syntax tree would keep the file's whole text in memory
 * after the tree is dropped (docs/architecture.md §24.4.1, D-32). Same characters; only where they live changes.
 */
export function ownCopy(s: string): string {
  return (" " + s).slice(1);
}
