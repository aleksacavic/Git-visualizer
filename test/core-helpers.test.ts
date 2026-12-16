// The core's own helpers against what the command line used before the core split (docs/architecture.md §4, §10):
// the text decoders against Node's Buffer, the hashes against node:crypto and git, the path helpers against
// node:path, and the built-in module list against node:module. Random inputs come from a fixed seed, so a failure
// can be reproduced.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { posix } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeBase64Url, decodeLatin1, decodeText, encodeText } from "../src/core/text.ts";
import { sha1Hex, sha256Hex } from "../src/core/hash.ts";
import { dirname, extname, join as joinPath, normalize } from "../src/core/path.ts";
import { NODE_BUILTINS } from "../src/core/builtins.ts";
import { blobId } from "../src/core/analyse/content.ts";

/** mulberry32: a small seeded generator, so the random cases are the same on every run. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = random(20261216);
const int = (n: number) => Math.floor(rnd() * n);
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;

/** Bytes that are mostly UTF-8-shaped, with the sequences decoders disagree on: BOMs, overlongs, surrogates, cuts. */
function utf8ish(): Uint8Array {
  const pieces: number[][] = [[0xef, 0xbb, 0xbf], [0x41], [0x0a], [0xc3, 0xa9], [0xe2, 0x82, 0xac], [0xf0, 0x9f, 0x98, 0x80],
    [0xc3], [0xe2, 0x82], [0xf0, 0x9f, 0x98], [0x80], [0xbf], [0xc0, 0xaf], [0xe0, 0x80, 0xaf], [0xed, 0xa0, 0x80], [0xed, 0xbf, 0xbf],
    [0xf4, 0x90, 0x80, 0x80], [0xf5], [0xff], [0xfe], [0x00], [0xc2, 0x80], [0xf8, 0x88, 0x80, 0x80, 0x80]];
  const out: number[] = [];
  const n = int(24);
  for (let i = 0; i < n; i++) out.push(...(rnd() < 0.2 ? [int(256)] : pick(pieces)));
  return Uint8Array.from(out);
}

describe("text decoding: the same text as Buffer gave before the core split", () => {
  it("keeps a byte-order mark and replaces invalid UTF-8 as Buffer#toString does", () => {
    expect(decodeText(Uint8Array.of(0xef, 0xbb, 0xbf, 0x61))).toBe("\ufeffa");
    expect(decodeText(Uint8Array.of(0x61, 0xc3, 0x28, 0x62))).toBe("a\ufffd(b");
    expect(decodeText(Uint8Array.of(0xed, 0xa0, 0x80))).toBe("\ufffd\ufffd\ufffd");
    expect(decodeText(new Uint8Array(0))).toBe("");
    for (let i = 0; i < 5000; i++) {
      const bytes = utf8ish();
      expect(decodeText(bytes), Buffer.from(bytes).toString("hex")).toBe(Buffer.from(bytes).toString("utf8"));
    }
  });

  it("reads Latin-1 one character per byte, as Buffer#toString(\"latin1\") does", () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(decodeLatin1(all)).toBe(Buffer.from(all).toString("latin1"));
    const long = Uint8Array.from({ length: 70_000 }, () => int(256));
    expect(decodeLatin1(long)).toBe(Buffer.from(long).toString("latin1"));
  });

  it("decodes base64url leniently, byte for byte as Buffer.from(text, \"base64url\") does", () => {
    const chars = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/-_", "=", "=", " ", "\n", "$", ".", "\u0141", "\u0100", "\u{1f600}", "é"];
    const cases = ["", "Q", "QQ", "QUJD", "QU=JD", "Q$UJD", "QUJ\u0141D", "QUJDRA==QUJD", "=QUJD", "Q===", "QQ==a", "eyJyb2xlIjoiYW5vbiJ9"];
    for (let i = 0; i < 5000; i++) cases.push(Array.from({ length: int(14) }, () => pick(chars)).join(""));
    for (const c of cases) expect(Buffer.from(decodeBase64Url(c)).toString("hex"), JSON.stringify(c)).toBe(Buffer.from(c, "base64url").toString("hex"));
  });

  it("encodes text as UTF-8 as Buffer.from(text) does, lone surrogates included", () => {
    for (const s of ["", "blob 12\u0000", "Café", "\ud800", "a\udc00b", "\u{1f600}"]) expect(Buffer.from(encodeText(s)).equals(Buffer.from(s))).toBe(true);
  });
});

describe("hashes: SHA-1 and SHA-256 in TypeScript", () => {
  const bytes = (n: number) => Uint8Array.from({ length: n }, () => int(256));

  it("match node:crypto on random inputs of every length around the block size, whole or in pieces", () => {
    for (let n = 0; n < 300; n++) {
      const b = bytes(n);
      expect(sha1Hex(b), `sha1 of ${n} bytes`).toBe(createHash("sha1").update(b).digest("hex"));
      expect(sha256Hex(b), `sha256 of ${n} bytes`).toBe(createHash("sha256").update(b).digest("hex"));
      const cut = int(n + 1);
      expect(sha1Hex(b.subarray(0, cut), b.subarray(cut))).toBe(sha1Hex(b));
      expect(sha256Hex(b.subarray(0, cut), b.subarray(cut))).toBe(sha256Hex(b));
    }
    const big = bytes(3 * 1024 * 1024 + 17);
    expect(sha1Hex(big)).toBe(createHash("sha1").update(big).digest("hex"));
    expect(sha256Hex(big)).toBe(createHash("sha256").update(big).digest("hex"));
    // A view into a larger buffer hashes only its own bytes.
    expect(sha1Hex(big.subarray(5, 200))).toBe(createHash("sha1").update(big.subarray(5, 200)).digest("hex"));
  });

  it("blob ids match git hash-object", () => {
    const dir = mkdtempSync(join(tmpdir(), "undergit-blob-"));
    try {
      const contents = [new Uint8Array(0), encodeText("hello\nworld\n"), bytes(55), bytes(64), bytes(1000), bytes(200_000), Uint8Array.of(0xef, 0xbb, 0xbf, 0, 0xff)];
      const files = contents.map((c, i) => {
        const f = join(dir, `f${i}`);
        writeFileSync(f, c);
        return f;
      });
      const ids = execFileSync("git", ["hash-object", "--no-filters", ...files], { encoding: "utf8" }).trim().split("\n");
      expect(contents.map(blobId)).toEqual(ids);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("posix path helpers: the same answers as node:path", () => {
  const segments = ["a", "b", "src", "..", ".", "", "...", ".a", "a.", "a.b", "index.d.ts", ".env", "x.ts", "c..d", "..e"];
  const paths = ["", "/", "//", "///a", ".", "..", "./", "../", "a/", "a//b", "/a/b/../../..", "a/../..", "a/./b/", "..a/..", ".../..", "a/b/..", "/..", "a.b/", ".", "..."];
  for (let i = 0; i < 4000; i++) {
    const n = 1 + int(6);
    const p = Array.from({ length: n }, () => pick(segments)).join(pick(["/", "/", "/", "//"]));
    paths.push(rnd() < 0.15 ? "/" + p : rnd() < 0.1 ? p + "/" : p);
  }

  it("normalize, dirname and extname", () => {
    for (const p of paths) {
      expect(normalize(p), `normalize ${JSON.stringify(p)}`).toBe(posix.normalize(p));
      expect(dirname(p), `dirname ${JSON.stringify(p)}`).toBe(posix.dirname(p));
      expect(extname(p), `extname ${JSON.stringify(p)}`).toBe(posix.extname(p));
    }
  });

  it("join", () => {
    for (let i = 0; i < paths.length - 2; i++) {
      const parts = paths.slice(i, i + 1 + (i % 3));
      expect(joinPath(...parts), JSON.stringify(parts)).toBe(posix.join(...parts));
    }
    expect(joinPath()).toBe(posix.join());
  });
});

describe("Node's built-in module names, fixed for Node 22.18", () => {
  it("are the running Node's list on Node 22; on another Node they differ only by names that need the node: prefix", () => {
    const running = new Set(builtinModules.map((m) => m.replace(/^node:/, "")));
    const fixed = new Set(NODE_BUILTINS);
    expect(fixed.size).toBe(NODE_BUILTINS.length);
    const major = Number(process.versions.node.split(".")[0]);
    if (major === 22) {
      expect([...fixed].sort()).toEqual([...running].sort());
      return;
    }
    // Node 23.5 and later list the modules that exist only as node:sqlite, node:test… too. Those can't be imported
    // without the prefix, which the resolver treats as external anyway, so they are rightly not in the fixed list.
    const prefixOnly = new Set(builtinModules.filter((m) => m.startsWith("node:")).map((m) => m.slice(5)));
    for (const m of running) if (!fixed.has(m)) expect(prefixOnly.has(m), `${m} is new in Node ${process.versions.node}`).toBe(true);
    for (const m of fixed) expect(running.has(m), `${m} was removed in Node ${process.versions.node}`).toBe(true);
  });
});
