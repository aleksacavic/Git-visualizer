// The lower-memory analysis (D-32): no name taken from a syntax tree may keep its file's text alive. In V8 a substring
// of 13 characters or more is a view of the whole string it came from, so a table name, a function name or an import
// specifier read from a tree, kept as it is, keeps the whole file in memory after its tree is dropped. Every such name
// is copied (`ownCopy`, src/core/text.ts). Checked on a real heap: test/helpers/retained-text.ts, in its own process.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const SCRIPT = join(import.meta.dirname, "helpers", "retained-text.ts");

describe("names read from syntax trees are copied, so the files' text can be freed (D-32)", () => {
  it("no file's text is left in the heap once the analysis and its steps' results are all that is kept", () => {
    const out = execFileSync(process.execPath, ["--expose-gc", SCRIPT], { encoding: "utf8", timeout: 60_000 });
    const r = JSON.parse(out.trim().split("\n").pop()!) as { clients: number; accesses: number; hits: string[] };
    expect([r.clients, r.accesses]).toEqual([2, 3]); // the case does reach every kind of name
    expect(r.hits).toEqual([]);
  });
});
