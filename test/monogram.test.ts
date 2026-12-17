// UnderGit's mark (D-15, then D-26): the owner chose Hollow, "Use Hollow" (2026-12-17). Every page that showed the
// old "ug" monogram draws the Hollow mark instead (src/report/mark.ts, the one copy), and the "ug" (and the older
// "gv") monogram is nowhere. The brand kit's files (branding/kit/) and the product's mark agree, and every page of the
// site, the app, the portal and the server carries the icons in its head (the landing page also its social card).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MARK, MARK_FOUND, MARK_LINES, MARK_WEIGHT } from "../src/report/mark.ts";
import { buildAssets, favicon } from "../src/node/assets.ts";
import { ICON_LINKS } from "../src/server/links.ts";
import { NOT_APPROVED_PAGE, REQUEST_RECORDED_PAGE } from "../src/server/pages.ts";
import { TOP_BAR } from "../src/web/build/site.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/** The six places the mark is drawn (branding/README.md, "Swapping it in"). */
const CODE = ["src/report/parts.ts", "src/web/viewer/view.ts", "src/web/build/site.ts", "src/server/pages.ts"];
const STATIC = ["src/web/app/index.html", "src/web/admin/index.html"];

describe("the mark: Hollow everywhere, the 'ug' monogram nowhere", () => {
  it.each(CODE)("%s draws the mark from src/report/mark.ts", (f) => {
    const text = read(f);
    expect(text).toMatch(/import \{[^}]*\bMARK\b[^}]*\} from "(?:\.\/|(?:\.\.\/)+report\/)mark\.ts"/);
    expect(text).toMatch(/\$\{(?:trusted\()?MARK\)?\}/);
  });

  it.each(STATIC)("%s carries the mark word for word", (f) => {
    expect(read(f)).toContain(MARK);
  });

  it.each([...CODE, ...STATIC, "src/report/report.css", "src/web/viewer/viewer.css", "site/site.css", "design-system/component.css", "design-system/meaning.css", "design-system/web.css"])(
    "%s has no 'ug' or 'gv' monogram left",
    (f) => {
      const text = read(f);
      expect(text).not.toMatch(/class="monogram"|\.monogram\b|--[a-z-]*monogram/);
      expect(text).not.toMatch(/>(?:ug|gv)</);
    },
  );

  it("is the small weight, hidden from assistive technology, with no colour and no inline style", () => {
    expect(MARK).toMatch(/^<svg class="mark" viewBox="0 0 32 32"[^>]* aria-hidden="true">/);
    expect(MARK).toContain(`stroke-width="${MARK_WEIGHT}"`);
    expect(MARK_WEIGHT).toBe(4);
    expect(MARK).not.toMatch(/style|#[0-9a-f]{3,8}\b|currentColor|<title/i);
    expect(MARK.match(/class="mark-line"/g)).toHaveLength(2);
    expect(MARK.match(/class="mark-found"/g)).toHaveLength(1);
  });

  it("keeps the accessible name beside the mark: 'UnderGit'", () => {
    for (const bar of [TOP_BAR, NOT_APPROVED_PAGE, read("src/web/app/index.html"), read("src/web/admin/index.html")])
      expect(bar).toMatch(new RegExp(`${MARK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<span class="top-title">UnderGit`));
  });

  it("has the shapes of the brand kit's Hollow (branding/kit/mark-small-mono.svg) and its favicon, byte for byte", () => {
    const kit = read("branding/kit/mark-small-mono.svg");
    for (const d of MARK_LINES) expect(kit).toContain(`d="${d}"`);
    expect(kit).toContain(`<circle cx="${MARK_FOUND.cx}" cy="${MARK_FOUND.cy}" r="${MARK_FOUND.r}"`);
    expect(kit).toContain(`stroke-width="${MARK_WEIGHT}"`);
    expect(favicon()).toBe(read("branding/kit/favicon.svg").trimEnd());
  });
});

describe("the icons (D-26)", () => {
  it("are in the head of the app's and the portal's pages, word for word, and of the server's own pages", () => {
    for (const f of STATIC) {
      const head = read(f).split("</head>")[0]!;
      expect(head, f).toContain(ICON_LINKS);
      expect(head, f).not.toContain("og:image");
    }
    for (const page of [NOT_APPROVED_PAGE, REQUEST_RECORDED_PAGE]) {
      expect(page.split("</head>")[0]).toContain(ICON_LINKS);
      expect(page).not.toContain("og:image");
    }
  });

  it("name the SVG favicon, the 32 px PNG and the touch icon, from the site's own origin", () => {
    expect(ICON_LINKS).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
    expect(ICON_LINKS).toContain('<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">');
    expect(ICON_LINKS).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    expect(ICON_LINKS).not.toMatch(/https?:|data:/);
  });

  it("give the offline report a data: favicon, which its CSP allows, and nothing it would have to fetch", () => {
    const a = buildAssets();
    expect(a.icon).toBe(`data:image/svg+xml,${encodeURIComponent(favicon())}`);
    expect(a.csp).toContain("img-src data:");
    expect(a.csp).toContain("default-src 'none'");
  });

  it("switch the favicon's ink for a dark tab, in the tokens' colours", () => {
    const svg = favicon();
    expect(svg).toContain("@media (prefers-color-scheme:dark)");
    const primitives = read("design-system/primitives.css");
    for (const c of svg.match(/#[0-9A-Fa-f]{6}/g)!) expect(primitives).toContain(c);
  });
});
