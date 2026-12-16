// SHA-1 and SHA-256 in TypeScript, so the core needs no node:crypto (docs/architecture.md §4). SHA-1 gives git's
// blob ids; SHA-256 the configuration hash. Tested against node:crypto and against git (test/core-helpers.test.ts).

type Block = (w: Int32Array, state: Int32Array) => void;

/** Runs `block` over the chunks as one message, with the padding both hashes share, and returns the state. */
function digest(chunks: readonly Uint8Array[], state: Int32Array, block: Block, w: Int32Array): Int32Array {
  const buf = new Uint8Array(64);
  const view = new DataView(buf.buffer);
  let used = 0;
  let total = 0;
  const words = () => {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(i * 4);
    block(w, state);
  };
  for (const chunk of chunks) {
    total += chunk.length;
    let off = 0;
    const direct = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    while (off < chunk.length) {
      if (used === 0 && chunk.length - off >= 64) {
        // Whole blocks straight from the input, without copying them.
        for (let i = 0; i < 16; i++) w[i] = direct.getInt32(off + i * 4);
        block(w, state);
        off += 64;
        continue;
      }
      const n = Math.min(64 - used, chunk.length - off);
      buf.set(chunk.subarray(off, off + n), used);
      used += n;
      off += n;
      if (used === 64) {
        words();
        used = 0;
      }
    }
  }
  buf[used++] = 0x80;
  if (used > 56) {
    buf.fill(0, used);
    words();
    used = 0;
  }
  buf.fill(0, used);
  const bits = total * 8;
  view.setUint32(56, Math.floor(bits / 0x100000000));
  view.setUint32(60, bits >>> 0);
  words();
  return state;
}

function hex(state: Int32Array): string {
  let out = "";
  for (const v of state) out += (v >>> 0).toString(16).padStart(8, "0");
  return out;
}

const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

const sha1Block: Block = (w, s) => {
  for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
  let a = s[0]!, b = s[1]!, c = s[2]!, d = s[3]!, e = s[4]!;
  for (let i = 0; i < 80; i++) {
    const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999
      : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1
      : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc
      : (b ^ c ^ d) + 0xca62c1d6;
    const t = (rotl(a, 5) + f + e + w[i]!) | 0;
    e = d;
    d = c;
    c = rotl(b, 30);
    b = a;
    a = t;
  }
  s[0] = (s[0]! + a) | 0;
  s[1] = (s[1]! + b) | 0;
  s[2] = (s[2]! + c) | 0;
  s[3] = (s[3]! + d) | 0;
  s[4] = (s[4]! + e) | 0;
};

/** SHA-1 of the chunks taken as one message, in hex. */
export function sha1Hex(...chunks: Uint8Array[]): string {
  const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);
  return hex(digest(chunks, state, sha1Block, new Int32Array(80)));
}

const K256 = Int32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

const sha256Block: Block = (w, s) => {
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!, y = w[i - 2]!;
    const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
    const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
  }
  let a = s[0]!, b = s[1]!, c = s[2]!, d = s[3]!, e = s[4]!, f = s[5]!, g = s[6]!, h = s[7]!;
  for (let i = 0; i < 64; i++) {
    const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i]! + w[i]!) | 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  s[0] = (s[0]! + a) | 0;
  s[1] = (s[1]! + b) | 0;
  s[2] = (s[2]! + c) | 0;
  s[3] = (s[3]! + d) | 0;
  s[4] = (s[4]! + e) | 0;
  s[5] = (s[5]! + f) | 0;
  s[6] = (s[6]! + g) | 0;
  s[7] = (s[7]! + h) | 0;
};

/** SHA-256 of the chunks taken as one message, in hex. */
export function sha256Hex(...chunks: Uint8Array[]): string {
  const state = Int32Array.of(0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19);
  return hex(digest(chunks, state, sha256Block, new Int32Array(64)));
}
