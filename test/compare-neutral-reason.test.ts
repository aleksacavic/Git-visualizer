// AR-4 (architecture §4, point 4): a null repoId can mean a shallow clone or, on the website, a history too long to
// check. The comparison's reason says so neutrally.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("compare: unknown first commit", () => {
  it("names both causes of an unknown repository identity", () => {
    const json = readFileSync(new URL("./golden/recorded/synthetic-shallow/compare/compare.json", import.meta.url), "utf8");
    expect(json).toContain(
      "The first commit of one side couldn't be established (a shallow clone, or a history too long to check), so UnderGit can't confirm both sides are the same repository.",
    );
  });
});
