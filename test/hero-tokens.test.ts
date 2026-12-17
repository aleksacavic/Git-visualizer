// The landing page graph's own tokens (design-system/web.css; Codex review 6 round 3): its lines reach 3:1 on both
// hero grounds, the page and the page under the densest of its coloured wash, light and dark, and so does its focus
// ring, which is drawn apart from a box's selection (BR-25); and the motion's sizes are tokens, read by the scripts at
// run time, not numbers written in them (BR-31).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { noComments, over, ratio, readCss, resolver, rgba } from "./helpers/tokens.ts";

const FILES = ["design-system/primitives.css", "design-system/meaning.css", "design-system/component.css", "design-system/web.css"].map((f) => noComments(readCss(f)));
const HERO = noComments(readCss("site/site-hero.css"));
const SCRIPTS = ["site/hero-motion.ts", "site/site.ts", "site/hero.ts"];
const source = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");

/** The token a rule of the hero's stylesheet sets for `prop`, as `var(--x)`. */
function tokenOf(selector: string, prop: string): string {
  const rule = [...HERO.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1]!.split(",").map((x) => x.trim()).includes(selector));
  const v = rule && new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*var\\((--[a-z0-9-]+)\\)`).exec(rule[2]!);
  if (!v) throw new Error(`${selector} sets no ${prop} from a token`);
  return v[1]!;
}

describe("the graph's lines and focus reach 3:1 on both hero grounds (BR-25)", () => {
  for (const scheme of ["light", "dark"] as const)
    it(`in ${scheme}: each kind of line, and the focus ring, on the page and under the wash`, () => {
      const t = resolver(FILES, scheme);
      const page = rgba(t(tokenOf(".g-fade", "stop-color")));
      const wash = Number(t(tokenOf(".g-wash", "opacity")));
      const grounds = [["the page", page], ...[1, 2, 3].map((n) => [`the wash ${n}`, over(rgba(t(tokenOf(`.g-wash-${n}`, "stop-color"))), page, wash)] as const)] as const;
      const fails: string[] = [];
      for (const kind of ["imports", "data", "invokes"]) {
        const line = rgba(t(tokenOf(`.g-k-${kind}`, "stroke")));
        for (const [name, ground] of grounds) if (ratio(line, ground) < 3) fails.push(`${kind} on ${name}: ${ratio(line, ground).toFixed(2)}`);
      }
      expect(fails).toEqual([]);
      // The legend's swatch is the line's own colour.
      for (const kind of ["imports", "data", "invokes"]) expect(tokenOf(`.site-legend .swatch-${kind}`, "background"), kind).toBe(tokenOf(`.g-k-${kind}`, "stroke"));
      const focus = rgba(t(tokenOf(".g-node:focus-visible .g-focus", "stroke")));
      const box = rgba(t(tokenOf(".g-box", "fill")));
      for (const [name, ground] of [...grounds, ["a box", box] as const]) if (ratio(focus, ground) < 3) fails.push(`focus on ${name}: ${ratio(focus, ground).toFixed(2)}`);
      expect(fails).toEqual([]);
    });

  it("draws the focus ring apart from a selected or lit box, and keeps a focused box at full strength while another is traced", () => {
    expect(tokenOf(".g-node:focus-visible .g-focus", "stroke")).not.toBe(tokenOf(".g-node.is-lit .g-box", "stroke"));
    expect(HERO).toMatch(/\.is-tracing \.g-node:focus-visible\s*\{[^}]*opacity:\s*1/);
  });
});

describe("the motion's sizes are tokens (BR-31)", () => {
  it("writes no size in the scripts: every distance, length and width is read from a token", () => {
    const raw: string[] = [];
    for (const p of SCRIPTS) {
      const js = source(p);
      // A media query's width is a breakpoint, not a size of the motion (site-hero.css has the same).
      for (const m of js.matchAll(/["'`][^"'`]*\d(?:px|em|rem)\b[^"'`]*["'`]/g)) if (!/^["'`]\((max|min)-width: \d+px\)["'`]$/.test(m[0])) raw.push(`${p}: ${m[0]}`);
      for (const m of js.matchAll(/\b(?:move|RISE|translate[XY]?)\((-?\d+(?:\.\d+)?)\)/g)) if (m[1] !== "0") raw.push(`${p}: ${m[0]}`);
      for (const m of js.matchAll(/\b[A-Z_]+ = \d+;/g)) raw.push(`${p}: ${m[0]}`);
    }
    expect(raw).toEqual([]);
  });

  it("reads tokens the website's layer defines, as component tokens", () => {
    const t = resolver(FILES, "light");
    const read = new Set(SCRIPTS.flatMap((p) => [...source(p).matchAll(/["'`](--(?:hero|site)-motion-[a-z0-9-]+)["'`]/g)].map((m) => m[1]!)));
    expect(read.size).toBeGreaterThanOrEqual(5);
    for (const name of read) expect(t(name), name).toMatch(/^\d+(\.\d+)?px$/);
  });
});
