// The brand kit's tools remake it from the repository alone (branding/README.md, Codex review 6 round 3, BR-32): the
// face the wordmark was outlined in (Bricolage Grotesque Bold, the display face until D-34) is kept, with its licence
// and its own @font-face, under branding/fonts/; every font file the tools read is there; the comparison sheet's
// family is declared in what it loads; and nothing of the product (src/, site/, design-system/) uses that folder.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const TOOLS = join(ROOT, "branding", "tools");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** outline.py's lines: each key, the folder it reads the font from (FONTS unless the line names another), and the file. */
function outlined(): { key: string; dir: string; file: string }[] {
  const py = readFileSync(join(TOOLS, "outline.py"), "utf8");
  const dirs = new Map([...py.matchAll(/^(\w+) = os\.path\.join\(ROOT, ((?:"[^"]+", ?)*"[^"]+")\)/gm)].map((m) => [m[1]!, join(...JSON.parse(`[${m[2]}]`) as string[])]));
  return [...py.matchAll(/"(\w+)": \((?:(\w+), )?"([^"]+\.woff2)"/g)].map((m) => ({ key: m[1]!, dir: dirs.get(m[2] ?? "FONTS") ?? `(no folder ${m[2]})`, file: m[3]! }));
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("the brand kit's fonts (BR-32)", () => {
  it("has every font file the outline tool reads, from the folder it reads it", () => {
    const lines = outlined();
    expect(lines.map((l) => l.key).sort()).toEqual(["line", "name", "title1", "title2", "url"]);
    for (const l of lines) expect(existsSync(join(ROOT, l.dir, l.file)), `${l.key}: ${l.dir}/${l.file}`).toBe(true);
    for (const l of lines.filter((x) => x.file.startsWith("BricolageGrotesque"))) expect(l.dir).toBe(join("branding", "fonts"));
  });

  it("keeps Bricolage Grotesque with its licence and its own @font-face, which the comparison sheet loads", () => {
    expect(existsSync(join(ROOT, "branding", "fonts", "OFL-BricolageGrotesque.txt"))).toBe(true);
    expect(read("branding/fonts/OFL-BricolageGrotesque.txt")).toMatch(/SIL OPEN FONT LICENSE/i);
    const css = read("branding/fonts/bricolage.css");
    expect(css).toMatch(/@font-face\s*\{[^}]*font-family:\s*'Bricolage Grotesque'[^}]*font-weight:\s*700[^}]*url\('BricolageGrotesque-Bold\.woff2'\)/);
    expect(css).toMatch(/--family-bricolage-grotesque:\s*'Bricolage Grotesque'/);
    const sheet = readFileSync(join(TOOLS, "sheet.mjs"), "utf8");
    expect(sheet).toContain("var(--family-bricolage-grotesque)");
    expect(sheet).toMatch(/"branding", "fonts", "bricolage\.css"/);
  });

  it("is used by nothing of the product", () => {
    const product = ["src", "site", "design-system"].flatMap((d) => walk(join(ROOT, d))).filter((p) => /\.(ts|js|mjs|css|html|json)$/.test(p));
    const using = product.filter((p) => /branding\/fonts|Bricolage/i.test(readFileSync(p, "utf8"))).map((p) => relative(ROOT, p));
    expect(using).toEqual([]);
  });
});

describe("the kit's summary names where its text is outlined from (BR-45)", () => {
  it("names each folder the outline tool reads, beside the kit's file list", () => {
    const readme = read("branding/README.md");
    const summary = /^Every text in the SVGs is outlined[^\n]*(?:\n(?!\n)[^\n]*)*/m.exec(readme)?.[0] ?? "";
    expect(summary).not.toBe("");
    for (const dir of new Set(outlined().map((l) => relative(ROOT, l.dir).split("\\").join("/")))) {
      const named = dir === "branding/fonts" ? /`fonts\/`|`branding\/fonts\/?`/ : new RegExp(`\`${dir}\/?\``);
      expect(summary, dir).toMatch(named);
    }
  });
});

