// The design system's layers (design-system/README.md; ported from Costing-model's test/ui-tokens.test.ts, after
// Agorium ARCHITECTURE §19.6): primitives hold every raw colour, meaning tokens say what a value is for, component
// tokens point only at meaning tokens, the report's stylesheet uses tokens only, and every token defined is used.
// Plus WCAG contrast for every pair the report draws, light and dark.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const PRIMITIVES = noComments(read("design-system/primitives.css"));
const MEANING = noComments(read("design-system/meaning.css"));
const COMPONENT = noComments(read("design-system/component.css"));
const SCREEN = noComments(read("src/report/report.css"));
const VIEWER = noComments(read("src/web/viewer/viewer.css")); // the viewer's own parts, on top of report.css
const APP = noComments(read("src/web/app/app.css")); // the app page's own parts, on top of report.css
const SITE_CSS = noComments(["site/site.css", "site/site-landing.css", "site/site-hero.css"].map(read).join("\n")); // the public site's own parts, on top of report.css
const ADMIN = noComments(read("src/web/admin/admin.css")); // the owner portal's own parts, on top of report.css and app.css
// The website's layer (design-system/README.md, "The website's tokens"): its tokens, and the parts every page shares.
const WEB_FILE = "design-system/web.css";
const WEB = existsSync(new URL(`../${WEB_FILE}`, import.meta.url)) ? noComments(read(WEB_FILE)) : "";
const CONTROLS = existsSync(new URL("../src/web/controls.css", import.meta.url)) ? noComments(read("src/web/controls.css")) : "";
/** A primitive: the three layers' (--bb-, --swatch-, --viz-) or the website's own (--web-). No stylesheet reads one. */
const PRIMITIVE = /^--(bb|swatch|viz|web)-/;
/** Every token a website stylesheet may read: the three layers and the website's. */
const WEB_DEFINED = () => new Set([...declared(PRIMITIVES), ...declared(MEANING), ...declared(COMPONENT), ...declared(WEB)]);
const CODE = readdirSync(new URL("../src/report/", import.meta.url)).filter((f) => f.endsWith(".ts") || f.endsWith(".js"))
  .map((f) => read(`src/report/${f}`)).join("\n");

/** The custom properties declared in each rule whose selector is exactly `selector`. */
function block(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1]!.trim() !== selector) continue;
    for (const d of m[2]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(d[1]!, d[2]!.trim());
  }
  return out;
}
const declared = (css: string) => new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!));
// A token is read by var(--x), with or without a fallback (as Costing-model's test reads it).
const used = (text: string) => new Set([...text.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!));
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/;
// Keywords allowed where a colour could go: everything else that is a word there is a named colour (red, white…).
const COLOUR_WORDS = new Set(["transparent", "none", "inherit", "currentcolor", "solid", "dashed", "inset", "initial", "unset"]);

/** Every raw value in a stylesheet's declarations: colours (named too), sizes in any unit, timings, easings, fonts. */
export function rawValues(css: string): string[] {
  const hits: string[] = [];
  const body = css.replace(/@media[^{]*\{/g, "@media {");
  for (const m of body.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)) {
    const [, prop, value] = m as unknown as [string, string, string];
    const bare = value.replace(/var\(--[a-z0-9-]+/g, " ").replace(/"[^"]*"/g, " ");
    if (COLOUR.test(bare)) hits.push(`${prop}: ${value}`);
    if (/color|background|fill|stroke|border|outline|shadow/.test(prop) && !/^(stroke-width|stroke-dasharray|border-collapse|outline-offset)$/.test(prop))
      for (const w of bare.match(/[a-zA-Z][a-zA-Z-]*/g) ?? []) if (!COLOUR_WORDS.has(w.toLowerCase())) hits.push(`${prop}: ${w}`);
    if (/\b\d*\.?\d+(px|rem|em|pt|vw|vh|vmin|vmax|ch|ex|cm|mm|in)\b/.test(bare)) hits.push(`${prop}: ${value}`);
    if (/\b(?!0m?s\b)\d*\.?\d+m?s\b/.test(bare) || /cubic-bezier\(/.test(bare)) hits.push(`${prop}: ${value}`);
    if (/'[A-Z][^']*'/.test(value) || (/^font(-weight)?$/.test(prop) && /\b[1-9]00\b/.test(bare))) hits.push(`${prop}: ${value}`);
  }
  return hits;
}

describe("design tokens", () => {
  it("raw colours live only in primitives.css", () => {
    for (const [name, text] of [["meaning.css", MEANING], ["component.css", COMPONENT], ["report.css", SCREEN], ["src/report", CODE]] as const)
      expect(text.match(COLOUR)?.[0], `${name} has a raw colour`).toBeUndefined();
  });

  it("the report's stylesheet uses no raw colour, size, timing, easing or font: tokens only", () => {
    expect(rawValues(SCREEN)).toEqual([]);
  });

  it("the viewer's stylesheet follows the same rules: tokens only, every one defined, no primitive, the two widths", () => {
    expect(rawValues(VIEWER)).toEqual([]);
    expect(VIEWER.match(COLOUR)?.[0]).toBeUndefined();
    const all = new Set([...declared(PRIMITIVES), ...declared(MEANING), ...declared(COMPONENT)]);
    for (const v of used(VIEWER)) {
      expect(v, `viewer.css reads ${v}`).not.toMatch(/^--(bb|swatch|viz)-/);
      expect(all.has(v), `viewer.css reads ${v}, which no layer defines`).toBe(true);
    }
    const widths = new Set([...VIEWER.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1])));
    expect([...widths].sort((a, b) => a - b)).toEqual([760, 1100]);
  });

  it("the app's stylesheet follows the same rules: tokens only, every one defined, no primitive, the two widths", () => {
    expect(rawValues(APP)).toEqual([]);
    expect(APP.match(COLOUR)?.[0]).toBeUndefined();
    const all = WEB_DEFINED();
    for (const v of used(APP)) {
      expect(v, `app.css reads ${v}`).not.toMatch(PRIMITIVE);
      expect(all.has(v), `app.css reads ${v}, which no layer defines`).toBe(true);
    }
    const widths = new Set([...APP.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1])));
    expect([...widths].sort((a, b) => a - b)).toEqual([760, 1100]);
    expect(APP).not.toMatch(/url\(/); // the fonts come from the design system's own layer
  });

  it("the public site's stylesheet follows the same rules: tokens only, every one defined, no primitive, no other width", () => {
    expect(rawValues(SITE_CSS)).toEqual([]);
    expect(SITE_CSS.match(COLOUR)?.[0]).toBeUndefined();
    const all = WEB_DEFINED();
    for (const v of used(SITE_CSS)) {
      expect(v, `site.css reads ${v}`).not.toMatch(PRIMITIVE);
      expect(all.has(v), `site.css reads ${v}, which no layer defines`).toBe(true);
    }
    const widths = [...SITE_CSS.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
    for (const w of widths) expect([760, 1100]).toContain(w);
    expect(SITE_CSS).not.toMatch(/url\(/);
  });

  it("the owner portal's stylesheet follows the same rules: tokens only, every one defined, no primitive, no other width", () => {
    expect(rawValues(ADMIN)).toEqual([]);
    expect(ADMIN.match(COLOUR)?.[0]).toBeUndefined();
    const all = WEB_DEFINED();
    for (const v of used(ADMIN)) {
      expect(v, `admin.css reads ${v}`).not.toMatch(PRIMITIVE);
      expect(all.has(v), `admin.css reads ${v}, which no layer defines`).toBe(true);
    }
    const widths = [...ADMIN.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
    for (const w of widths) expect([760, 1100]).toContain(w);
    expect(ADMIN).not.toMatch(/url\(/);
  });

  it("the raw-value check catches what it should (audit P4-10)", () => {
    expect(rawValues(".a { color: red; background: white; }")).toHaveLength(2);
    expect(rawValues(".a { width: 50vw; max-width: 30ch; font-weight: 800; }")).toHaveLength(3);
    expect(rawValues(".a { margin: var(--x, 3px); transition: opacity 200ms ease; }")).toHaveLength(2);
    expect(rawValues(".a { color: var(--text); stroke: transparent; border: var(--line-width) solid var(--hairline); width: 100%; }")).toEqual([]);
    expect([...used(".a { margin: var(--no-such-token, 0); }")]).toEqual(["--no-such-token"]);
  });

  it("the report changes layout only at its two widths", () => {
    const widths = new Set([...SCREEN.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1])));
    expect([...widths].sort((a, b) => a - b)).toEqual([760, 1100]);
  });

  it("the report never reads a primitive", () => {
    for (const v of used(SCREEN)) expect(v, `report.css reads ${v}`).not.toMatch(/^--(bb|swatch|viz)-/);
    expect(CODE).not.toMatch(/--(bb|swatch|viz)-/);
  });

  it("component tokens are defined only by one meaning token each, and the report uses every one", () => {
    // The map's geometry is read by its renderer, which lays out the SVG itself (D-9).
    const mapSource = readFileSync(new URL("../src/report/map.ts", import.meta.url), "utf8");
    const geometry = new Set([...mapSource.matchAll(/px\("([a-z-]+)"\)/g)].map((m) => `--map-${m[1]}`));
    const meaning = declared(MEANING);
    const comps = block(COMPONENT, ":root");
    expect(comps.size).toBeGreaterThan(40);
    const screen = used(SCREEN);
    for (const [name, value] of comps) {
      const m = /^var\((--[a-z0-9-]+)\)$/.exec(value);
      expect(m, `${name} is not a single meaning token: ${value}`).not.toBeNull();
      expect(meaning.has(m![1]!), `${name} points at ${m![1]}, not a meaning token`).toBe(true);
      expect(screen.has(name) || geometry.has(name), `${name} is never used by report.css or the map`).toBe(true);
    }
  });

  it("meaning tokens read only primitives and meaning tokens, and every one is used (pruned, phase 4)", () => {
    const prim = declared(PRIMITIVES), meaning = declared(MEANING);
    for (const v of used(MEANING)) expect(prim.has(v) || meaning.has(v), `meaning.css reads ${v}, defined nowhere below it`).toBe(true);
    // The website's layer (design-system/web.css) builds on these, so a token its own tokens read is used (D-26: the
    // landing page's step numbers keep the old monogram's amber on night after the mark became Hollow).
    const users = new Set([...used(SCREEN), ...used(COMPONENT), ...used(MEANING), ...used(WEB)]);
    for (const name of meaning) expect(users.has(name), `${name} is never used`).toBe(true);
  });

  it("every primitive is read by meaning.css, by another primitive or by the website's layer of tokens", () => {
    const readers = new Set([...used(MEANING), ...used(PRIMITIVES), ...used(WEB)]);
    for (const name of declared(PRIMITIVES)) {
      if (/^--swatch-steel-(light|dark)$/.test(name)) continue; // read through --swatch-steel, per scheme
      expect(readers.has(name), `${name} is never read`).toBe(true);
    }
  });

  it("every token the report reads is defined (no typo falls back silently)", () => {
    const all = new Set([...declared(PRIMITIVES), ...declared(MEANING), ...declared(COMPONENT)]);
    for (const v of used(SCREEN)) expect(all.has(v), `report.css reads ${v}, which no layer defines`).toBe(true);
  });

  it("every class report.css styles is drawn by the renderer, so no rule is dead", () => {
    const built = ["badge", "finding", "map-node", "map-edge", "map-arrow", "ctx", "banner", "swatch"]; // `${prefix}-${value}`
    const classes = new Set([...SCREEN.replace(/\{[^{}]*\}/g, "{}").matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!));
    for (const c of classes) {
      const whole = new RegExp(`(?<![\\w-])${c}(?![\\w-])`).test(CODE);
      const prefix = built.some((p) => c.startsWith(`${p}-`) && CODE.includes(`${p}-\${`));
      expect(whole || prefix, `report.css styles .${c}, which nothing draws`).toBe(true);
    }
  });

  it("the light and dark palettes name the same roles", () => {
    const light = block(PRIMITIVES, ":root"), dark = block(PRIMITIVES, ':root[data-scheme="dark"]');
    expect([...dark.keys()].filter((k) => k.startsWith("--bb-")).sort()).toEqual([...light.keys()].filter((k) => k.startsWith("--bb-")).sort());
    for (const k of dark.keys()) expect(light.has(k), `${k} is set in dark only`).toBe(true);
  });

  it("every font the stylesheet names is a file in design-system/fonts", () => {
    const files = new Set(readdirSync(new URL("../design-system/fonts/", import.meta.url)));
    const named = [...PRIMITIVES.matchAll(/url\('fonts\/([^']+)'\)/g)].map((m) => m[1]!);
    expect(named.length).toBe(4);
    for (const f of named) expect(files.has(f), f).toBe(true);
    for (const f of files) if (f.endsWith(".woff2")) expect(named, `${f} is never used`).toContain(f);
  });
});

// The owner (2026-12-17), after the Ansam work: "add a few more tokens to the CSS ... search would be just a lower
// line and some other items will be not buttons but will be just like text that is less prominent ... tokenize them
// properly". The website's tokens live in their own file, which the command line's report never loads.
describe("the website's tokens (design-system/web.css)", () => {
  /** The bodies of a stylesheet's rules, in order, with their selectors. */
  const rulesOf = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
  /** Every declaration of a rule's body, the last one's semicolon or not: custom properties, and anything else. */
  const statements = (body: string) => body.split(";").map((d) => d.trim()).filter(Boolean);
  const CUSTOM = /^(--[a-z0-9-]+)\s*:\s*([\s\S]+)$/;
  const decls = (body: string) => new Map(statements(body).map((d) => CUSTOM.exec(d)).filter((m) => m !== null).map((m) => [m[1]!, m[2]!.trim()]));
  const layersOf = (css: string) => {
    const rules = rulesOf(css);
    const roots = rules.filter((r) => r.selector === ":root").map((r) => decls(r.body));
    const dark = rules.filter((r) => r.selector === ':root[data-scheme="dark"]').map((r) => decls(r.body));
    return { primitives: roots[0] ?? new Map<string, string>(), meaning: roots[1] ?? new Map<string, string>(), component: roots[2] ?? new Map<string, string>(), dark: dark[0] ?? new Map<string, string>(), roots: roots.length, rules: rules.length };
  };
  const layers = () => layersOf(WEB);
  /** A value made only of var() references and zeros: no raw size, colour, number, timing or font (D-9). */
  const onlyTokens = (value: string) => value.replace(/var\(--[a-z0-9-]+\)/g, " ").replace(/(?<![\w.-])0(?![\w.%-])/g, " ").trim() === "";

  /** What breaks the layers' rules in a version of web.css: empty when it keeps them. */
  function webProblems(css: string): string[] {
    const out: string[] = [];
    const l = layersOf(css);
    // Custom properties only, in every block: an ordinary declaration (color: red) is a raw value outside the layers.
    for (const r of rulesOf(css)) {
      if (r.selector !== ":root" && r.selector !== ':root[data-scheme="dark"]') out.push(`a rule for ${r.selector}`);
      for (const d of statements(r.body)) if (!CUSTOM.test(d)) out.push(`${r.selector}: ${d} is not a token`);
    }
    if (l.roots !== 3) out.push(`${l.roots} :root blocks, not 3`);
    if (l.rules !== 4) out.push(`${l.rules} rules, not 4`);
    if (!l.primitives.size || !l.meaning.size || !l.component.size) out.push("an empty layer");
    for (const name of l.primitives.keys()) if (!/^--web-/.test(name)) out.push(`${name}: a primitive of the website not named --web-*`);
    for (const name of l.dark.keys()) if (!l.primitives.has(name)) out.push(`${name} is set in dark only`);
    for (const [name, value] of [...l.meaning, ...l.component]) {
      if (PRIMITIVE.test(name)) out.push(`${name} looks like a primitive`);
      if (!onlyTokens(value)) out.push(`${name}: ${value} holds a raw value`);
    }
    const core = new Set([...declared(PRIMITIVES), ...declared(MEANING), ...declared(COMPONENT)]);
    for (const name of declared(css)) if (core.has(name)) out.push(`${name} is already a token of the three layers`);
    // Down the layers only: a primitive reads primitives of the website, meaning reads primitives and meaning tokens,
    // a component token is exactly one meaning token.
    const prims = new Set([...declared(PRIMITIVES), ...l.primitives.keys()]);
    const meaning = new Set([...declared(MEANING), ...l.meaning.keys()]);
    // A primitive, and its dark value, reads only primitives of the website.
    for (const [name, value] of [...l.primitives, ...l.dark])
      for (const v of used(value)) if (!l.primitives.has(v)) out.push(`${name} reads ${v}, not a primitive of the website`);
    for (const [name, value] of l.meaning)
      for (const v of used(value)) if (!prims.has(v) && !meaning.has(v)) out.push(`${name} reads ${v}, below meaning nowhere`);
    for (const [name, value] of l.component) {
      const m = /^var\((--[a-z0-9-]+)\)$/.exec(value);
      if (!m) out.push(`${name} is not a single meaning token: ${value}`);
      else if (!meaning.has(m[1]!)) out.push(`${name} points at ${m[1]}, not a meaning token`);
    }
    return out;
  }

  it("exists, in three blocks (primitives, meaning, component) and a dark block for the primitives, each keeping the layers' rules", () => {
    expect(WEB, `${WEB_FILE} is missing`).not.toBe("");
    expect(webProblems(WEB)).toEqual([]);
  });

  // Codex BR-11: the checks must see every declaration of every block, not only the custom properties.
  it("refuses an ordinary declaration in any block, with or without its last semicolon", () => {
    const firstRoot = WEB.indexOf(":root {") + ":root {".length;
    expect(webProblems(WEB.slice(0, firstRoot) + "\n  color: red;" + WEB.slice(firstRoot))).toEqual([":root: color: red is not a token"]);
    const dark = WEB.indexOf(':root[data-scheme="dark"] {') + ':root[data-scheme="dark"] {'.length;
    expect(webProblems(WEB.slice(0, dark) + "\n  background: var(--web-focus-soft-dark);" + WEB.slice(dark))).toEqual([':root[data-scheme="dark"]: background: var(--web-focus-soft-dark) is not a token']);
    const lastClose = WEB.lastIndexOf("}");
    expect(webProblems(WEB.slice(0, lastClose) + "  --feed-max-height-2: 360px\n" + WEB.slice(lastClose)), "a raw value with no semicolon").toContain("--feed-max-height-2: 360px holds a raw value");
  });

  it("applies the primitives' rules to the dark block: it reads only the website's primitives", () => {
    const set = (v: string) => WEB.replace(/(:root\[data-scheme="dark"\] \{\s*--web-focus-soft:)[^;]+;/, `$1 ${v};`);
    expect(set("var(--web-focus-soft-dark)")).toBe(WEB);
    expect(webProblems(set("var(--field-line)")), "a component token").toEqual(["--web-focus-soft reads --field-line, not a primitive of the website"]);
    expect(webProblems(set("var(--focus-ring)")), "a meaning token").toEqual(["--web-focus-soft reads --focus-ring, not a primitive of the website"]);
  });

  it("uses every one: each primitive is read by a meaning token, each meaning and component token by a website stylesheet", () => {
    const l = layers();
    const readers = new Set([...used(WEB)]);
    for (const name of l.primitives.keys()) {
      if (/-(light|dark)$/.test(name)) continue; // read through the scheme's own, as --swatch-steel-light and -dark are
      expect(readers.has(name), `${name} is never read`).toBe(true);
    }
    // The landing graph is laid out at build time in its tokens' sizes, read by name (D-34): px("graph-pad") reads --hero-graph-pad.
    const laidOut = [...read("src/web/build/landing-graph.ts").matchAll(/px\("([a-z0-9-]+)"\)/g)].map((m) => `--hero-${m[1]}`);
    const sheets = new Set([...used(CONTROLS), ...used(APP), ...used(SITE_CSS), ...used(ADMIN), ...laidOut]);
    const componentReads = new Set([...l.component.values(), ...l.meaning.values()].flatMap((v) => [...used(v)]));
    for (const name of l.meaning.keys()) expect(sheets.has(name) || componentReads.has(name), `${name} is never used`).toBe(true);
    for (const name of l.component.keys()) expect(sheets.has(name), `${name} is never used by a website stylesheet`).toBe(true);
  });

  it("the shared controls (src/web/controls.css) follow the app's rules: tokens only, every one defined, no primitive, the two widths", () => {
    expect(CONTROLS, "src/web/controls.css is missing").not.toBe("");
    expect(rawValues(CONTROLS)).toEqual([]);
    expect(CONTROLS.match(COLOUR)?.[0]).toBeUndefined();
    const all = WEB_DEFINED();
    for (const v of used(CONTROLS)) {
      expect(v, `controls.css reads ${v}`).not.toMatch(PRIMITIVE);
      expect(all.has(v), `controls.css reads ${v}, which no layer defines`).toBe(true);
    }
    const widths = [...CONTROLS.matchAll(/@media[^{]*?\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
    for (const w of widths) expect([760, 1100]).toContain(w);
    expect(CONTROLS).not.toMatch(/url\(/);
  });

  it("draws the parts the owner asked for: a line field, a calm select, a quiet text action, the soft focus ring", () => {
    for (const part of [".line-field", ".line-label", ".line-input", ".line-select", ".quiet-action"]) expect(CONTROLS, part).toContain(part);
    const rule = (selector: string) => [...CONTROLS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(",").map((s) => s.trim()).includes(selector)).map((m) => m[2]!).join(";");
    // A line: no box, a bottom line only.
    expect(rule(".line-input")).toMatch(/border:\s*0/);
    expect(rule(".line-input")).toMatch(/border-bottom:\s*var\(--field-line-width\) solid var\(--field-line\)/);
    expect(rule(".line-input")).toMatch(/background:\s*transparent/);
    // Text, not a button: no border, no background.
    expect(rule(".quiet-action")).toMatch(/border:\s*0/);
    expect(rule(".quiet-action")).toMatch(/background:\s*none/);
    expect(rule(".quiet-action")).toMatch(/color:\s*var\(--quiet-action-label\)/);
    // The soft ring for keyboard focus, and no motion for a reader who asks for none.
    expect(CONTROLS).toMatch(/:focus-visible\s*\{[^}]*outline-color:\s*var\(--control-focus-soft\)/);
    expect(CONTROLS).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});

// ---------- Contrast (WCAG 2.2 relative luminance; a translucent colour is composited over its background) ----------

type RGBA = [number, number, number, number];
function rgba(v: string): RGBA {
  if (/^#[0-9a-f]{6}$/i.test(v)) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1) as RGBA;
  const m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (!m) throw new Error(`not a colour: ${v}`);
  const p = m[1]!.split(",").map(Number);
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
}
const over = (fg: RGBA, bg: RGBA): RGBA => [0, 1, 2].map((i) => fg[i]! * fg[3] + bg[i]! * (1 - fg[3])).concat(1) as RGBA;
const lum = (c: RGBA) => {
  const [r, g, b] = c.slice(0, 3).map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (fg: RGBA, bg: RGBA) => { const a = lum(over(fg, bg)) + 0.05, b = lum(bg) + 0.05; return Math.max(a, b) / Math.min(a, b); };

function palette(scheme: "light" | "dark") {
  const vars = new Map([...block(PRIMITIVES, ":root"), ...(scheme === "dark" ? block(PRIMITIVES, ':root[data-scheme="dark"]') : [])]);
  for (const [k, v] of block(WEB, ":root")) vars.set(k, v); // the website's tokens (design-system/web.css)
  if (scheme === "dark") for (const [k, v] of block(WEB, ':root[data-scheme="dark"]')) vars.set(k, v);
  for (const [k, v] of block(MEANING, ":root")) vars.set(k, v);
  const resolve = (name: string, depth = 0): string => {
    const v = vars.get(name);
    if (v === undefined || depth > 8) throw new Error(`cannot resolve ${name}`);
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v);
    return ref ? resolve(ref[1]!, depth + 1) : v;
  };
  return (role: string) => rgba(resolve(`--${role}`));
}

// Each pair the report draws: 4.5:1 for text, 3:1 for marks and the focus ring (WCAG 2.2 SC 1.4.3 and 1.4.11).
// --data-series-3 (aqua) is under 3:1 on white by design of the validated palette: every arrow of its carries a
// visible count, and the map has a table view.
const PAIRS = [
  ["text", "page", 4.5, "body text"],
  ["text", "group", 4.5, "text in tiles, tables, findings, the map"],
  ["text", "quiet", 4.5, "a chip, the theme switch"],
  ["text", "warn-quiet", 4.5, "the amber banner"],
  ["text", "danger-quiet", 4.5, "the red banner"],
  ["text-quiet", "page", 4.5, "captions on the page"],
  ["text-quiet", "group", 4.5, "captions in tiles and tables"],
  ["text-quiet", "quiet", 4.5, "a neutral badge, a Supabase box's detail"],
  ["accent-text", "page", 4.5, "links, the eyebrow"],
  ["accent-text", "group", 4.5, "a link in a card"],
  ["focus-ring", "page", 3, "the focus ring"],
  ["focus-ring", "group", 3, "the focus ring in a card"],
  ["success", "success-quiet", 4.5, "a pass badge"],
  ["info", "info-quiet", 4.5, "an info badge"],
  ["warn", "warn-quiet", 4.5, "a warning badge"],
  ["danger", "danger-quiet", 4.5, "a fail badge"],
  ["danger", "group", 3, "a failing finding's rule"],
  ["warn", "group", 3, "a warning finding's rule"],
  ["text", "page", 3, "the mark's lines (Hollow, D-26) on the page"],
  ["text", "group", 3, "the mark's lines in the top bar"],
  ["brand-you", "brand-ground", 4.5, "a step's number on the landing page (amber on night, text)"],
  ["data-series-1", "group", 3, "an import arrow, the TypeScript bar"],
  ["data-series-2", "group", 3, "a Supabase-call arrow"],
  // The website's (design-system/web.css): a field's line, its focused line and label, a quiet action, the soft ring
  ["outline", "page", 3, "a field's line on the page"],
  ["outline", "group", 3, "a field's line in a card"],
  ["outline", "quiet", 3, "a field's line on the request section"],
  ["focus-ring", "quiet", 3, "a focused field's line on the request section"],
  ["accent-text", "quiet", 4.5, "a focused field's label on the request section"],
  ["focus-soft", "page", 3, "the soft focus ring"],
  ["focus-soft", "group", 3, "the soft focus ring in a card"],
  ["focus-soft", "quiet", 3, "the soft focus ring on the request section"],
] as const;

/**
 * Parts of a logo, which WCAG 2.2 exempts from contrast (SC 1.4.3 and 1.4.11: "text that is part of a logo or brand
 * name", "a particular presentation of graphics is essential"). Only the mark's found dot: amber (--brand-you) is 1.7:1
 * on light paper, so it is never drawn alone on the page but inside the u's ink (branding/README.md, "Colours"). It
 * is recorded here, not tested as a mark that carries meaning; every text pair above still holds 4.5:1.
 */
const LOGO_PARTS = [["brand-you", "the mark's found dot (Hollow, D-26)"]] as const;

describe("contrast", () => {
  it("exempts only the mark's found dot, as part of a logo, and sets it where it stands out from the ink or the ground", () => {
    expect(LOGO_PARTS.map(([role]) => role)).toEqual(["brand-you"]);
    // The component token the dot is drawn with is the one recorded here, and nothing else in report.css reads it.
    expect(block(COMPONENT, ":root").get("--mark-found")).toBe("var(--brand-you)");
    expect([...SCREEN.matchAll(/var\(--mark-found\)/g)]).toHaveLength(1);
    for (const scheme of ["light", "dark"] as const) {
      const c = palette(scheme);
      // Light: dark ink round it (about 10:1); dark: the night page round it (about 9.6:1), the ink being paper.
      for (const ground of ["page", "group"])
        expect(Math.max(ratio(c("brand-you"), c("text")), ratio(c("brand-you"), c(ground))), `${scheme} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("every pair the report draws meets its contrast, light and dark", () => {
    const fails: string[] = [];
    for (const scheme of ["light", "dark"] as const) {
      const c = palette(scheme);
      for (const [fg, bg, min, use] of PAIRS) {
        const r = ratio(c(fg), c(bg));
        if (r < min) fails.push(`${scheme}: ${fg} on ${bg} ${r.toFixed(2)} < ${min} (${use})`);
      }
    }
    expect(fails).toEqual([]);
  });
});
