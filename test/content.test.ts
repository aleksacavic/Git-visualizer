import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { blobId, countLines, isBinary } from "../src/analyse/content.ts";
import { fixtureGit } from "./helpers/repo.ts";

describe("countLines (physical lines, spec §4)", () => {
  it.each([
    ["", 0],
    ["a", 1],
    ["a\n", 1],
    ["a\nb", 2],
    ["a\nb\n", 2],
    ["\n", 1],
    ["\n\n\n", 3],
    ["a\r\nb\r\n", 2],
  ])("%j has %i lines", (text, n) => expect(countLines(Buffer.from(text))).toBe(n));
});

describe("blobId", () => {
  it("matches git hash-object", () => {
    const content = Buffer.from("hello\nworld\n");
    const expected = fixtureGit(tmpdir(), ["hash-object", "--stdin"], { input: content });
    expect(blobId(content)).toBe(expected);
  });
});

describe("isBinary", () => {
  it("is true only with a NUL in the first 8000 bytes", () => {
    expect(isBinary(Buffer.from([0x89, 0x50, 0x00, 0x47]))).toBe(true);
    expect(isBinary(Buffer.from("plain text"))).toBe(false);
    expect(isBinary(Buffer.concat([Buffer.alloc(8000, 65), Buffer.from([0])]))).toBe(false);
  });
});
