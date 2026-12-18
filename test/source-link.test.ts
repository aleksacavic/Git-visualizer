// AGPL-3.0 section 13: people using the app over the network are offered its source, and the third-party notices
// (audit P6-7) sit beside it. The app's and the portal's pages are static files, so they carry the line word for word.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LICENCE_LINKS } from "../src/server/links.ts";

describe("source link", () => {
  it.each(["src/web/app/index.html", "src/web/admin/index.html"])("%s links to the source, the licence and the notices", (f) => {
    const html = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    expect(html).toContain(LICENCE_LINKS);
  });
});
