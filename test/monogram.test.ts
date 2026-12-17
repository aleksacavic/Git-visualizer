// The monogram is UnderGit's, not the old working name's (D-15).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const files = ["src/report/parts.ts", "src/web/viewer/view.ts", "src/web/app/index.html"];

describe("monogram", () => {
  it.each(files)("%s shows ug", (f) => {
    const text = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    expect(text).toContain('aria-hidden="true">ug</span>');
    expect(text).not.toContain(">gv<");
  });
});
