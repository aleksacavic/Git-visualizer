// AGPL-3.0 section 13: people using the app over the network are offered its source.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("source link", () => {
  it.each(["src/web/app/index.html", "src/web/admin/index.html"])("%s links to the source and licence", (f) => {
    const html = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    expect(html).toContain('<a href="https://github.com/aleksacavic/Git-visualizer">Source code</a> (AGPL-3.0)');
  });
});
