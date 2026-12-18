// The owner (2026-12-17): "change the ... instructions to get a token, turn them into links wherever possible."
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync("src/web/app/index.html", "utf8");
const help = html.slice(html.indexOf("How to make a read-only token"), html.indexOf("</details>", html.indexOf("How to make a read-only token")));
const links = [...help.matchAll(/<a ([^>]*)>/g)].map((m) => m[1]!);
const href = (a: string) => /href="([^"]*)"/.exec(a)?.[1] ?? "";

describe("the token help in the app", () => {
  it("opens GitHub's new-token form already filled in: a name, 30 days, Contents read-only and nothing else", () => {
    const form = links.map(href).find((h) => h.startsWith("https://github.com/settings/personal-access-tokens/new?"));
    expect(form).toBeDefined();
    const q = new URL(form!.replace(/&amp;/g, "&")).searchParams;
    expect(q.get("name")).toBe("UnderGit read-only");
    expect(q.get("expires_in")).toBe("30");
    expect(q.get("contents")).toBe("read");
    expect([...q.keys()].sort()).toEqual(["contents", "description", "expires_in", "name"]);
  });

  it("links the token list (to revoke one) and GitHub's own guide", () => {
    expect(links.map(href)).toContain("https://github.com/settings/personal-access-tokens");
    expect(links.map(href).some((h) => h.startsWith("https://docs.github.com/"))).toBe(true);
  });

  it("opens every link in a new tab, without an opener or a referrer", () => {
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const a of links) expect(a).toMatch(/target="_blank" rel="noopener noreferrer"/);
  });
});
