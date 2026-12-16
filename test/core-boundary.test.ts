// The core stays platform-free (docs/architecture.md §4): every module under src/core/, and every module they reach
// (the report renderers in src/report/, src/version.ts), imports nothing from node:* or a bare Node built-in, no
// package but the parser and the schema library, and touches no DOM or Node global. A file scan of the imports, as
// the token test scans the stylesheets. Also: the text decoder is the only place that uses the platform's decoder.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CORE = join(ROOT, "src", "core");
const PACKAGES = new Set(["ts-morph", "zod"]); // the parser (through src/core/ts.ts only) and the schema
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, m.replace(/^node:/, "")]));
// Globals of the DOM, of browsers' windows, and of Node: none belongs in code that runs in both places.
const GLOBALS = ["window", "document", "navigator", "location", "localStorage", "sessionStorage", "indexedDB", "fetch", "XMLHttpRequest",
  "WebSocket", "HTMLElement", "Element", "DOMParser", "customElements", "self", "globalThis", "Buffer", "process", "require", "module",
  "__dirname", "__filename", "setImmediate", "queueMicrotask", "setTimeout", "setInterval", "performance", "crypto", "Deno", "Bun"];

/**
 * The text with its comments dropped and its strings kept (`keepStrings`) or emptied, read a character at a time.
 * Regular expression literals are read as code, which is enough for these files.
 */
function scrub(text: string, keepStrings: boolean): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      out += " ";
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && (c === "`" || text[j] !== "\n")) j += text[j] === "\\" ? 2 : 1;
      out += keepStrings ? text.slice(i, j + 1) : c + c;
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The code without comments and string contents, so a word in either is not taken for code. */
export const codeOnly = (text: string) => scrub(text, false);

/** The module specifiers a file imports or re-exports, statically or dynamically, and its calls of require. */
export function specifiersOf(text: string): string[] {
  const code = scrub(text, true);
  const out: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of code.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of code.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g)) out.push(m[1]!);
  for (const m of codeOnly(text).matchAll(/(?<![\w$.])require\s*\(/g)) out.push(`require(${m.index})`);
  return out;
}

/** Every problem with one file: a forbidden import or a platform global. */
export function problemsOf(file: string, text: string): string[] {
  const problems: string[] = [];
  for (const s of specifiersOf(text)) {
    if (s.startsWith("require(")) problems.push(`${file} calls require`);
    else if (s.startsWith("node:")) problems.push(`${file} imports ${s}`);
    else if (s.startsWith(".")) continue;
    else if (BUILTINS.has(s) || BUILTINS.has(s.split("/")[0]!)) problems.push(`${file} imports the Node built-in ${s}`);
    else if (!PACKAGES.has(s)) problems.push(`${file} imports the package ${s}`);
  }
  const code = codeOnly(text);
  for (const g of GLOBALS) if (new RegExp(`(?<![\\w$.])${g}(?![\\w$])`).test(code)) problems.push(`${file} uses ${g}`);
  return problems;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : p.endsWith(".ts") ? [p] : [];
  });
}

/** src/core/ and everything it reaches through relative imports. */
function coreModules(): string[] {
  const seen = new Set<string>();
  const queue = filesUnder(CORE);
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const s of specifiersOf(readFileSync(file, "utf8"))) {
      if (!s.startsWith(".")) continue;
      const target = resolve(dirname(file), s);
      expect(existsSync(target), `${relative(ROOT, file)} imports ${s}, which doesn't exist`).toBe(true);
      queue.push(target);
    }
  }
  return [...seen].sort();
}

describe("the core is platform-free", () => {
  const modules = coreModules();

  it("reaches the analysis, the comparison and the report renderers, and nothing of the command line's", () => {
    const rel = modules.map((f) => relative(ROOT, f).split("\\").join("/"));
    for (const must of ["src/core/analyse/analyse.ts", "src/core/compare/compare.ts", "src/report/draw-report.ts", "src/report/draw-compare.ts", "src/report/draw-map.ts", "src/version.ts"])
      expect(rel).toContain(must);
    for (const f of rel) expect(f.startsWith("src/core/") || f.startsWith("src/report/") || f === "src/version.ts", f).toBe(true);
    for (const nodeSide of ["src/report/report.ts", "src/report/compare-page.ts", "src/report/map.ts", "src/report/page.ts"]) expect(rel).not.toContain(nodeSide);
  });

  it("imports no node:* module, no Node built-in, no other package, and uses no DOM or Node global", () => {
    const problems = modules.flatMap((f) => problemsOf(relative(ROOT, f), readFileSync(f, "utf8")));
    expect(problems).toEqual([]);
  });

  it("reaches the parser only through src/core/ts.ts", () => {
    for (const f of modules) {
      if (f === join(CORE, "ts.ts")) continue;
      expect(specifiersOf(readFileSync(f, "utf8")), relative(ROOT, f)).not.toContain("ts-morph");
    }
  });

  it("decodes text only in src/core/text.ts, never with the platform's decoder directly", () => {
    for (const f of modules) {
      if (f === join(CORE, "text.ts")) continue;
      expect(codeOnly(readFileSync(f, "utf8")), relative(ROOT, f)).not.toMatch(/\bTextDecoder\b|\.toString\(\s*""\s*\)/);
    }
  });

  it("the check catches what it should", () => {
    expect(problemsOf("x.ts", 'import { readFileSync } from "node:fs";\n')).toHaveLength(1);
    expect(problemsOf("x.ts", 'import { posix } from "path";\nexport * from "fs/promises";\n')).toHaveLength(2);
    expect(problemsOf("x.ts", 'const m = await import("node:module");\n')).toHaveLength(1);
    expect(problemsOf("x.ts", 'import x from "left-pad";\n')).toHaveLength(1);
    expect(problemsOf("x.ts", "export const b = Buffer.from(s);\nconst d = document.title;\nwindow.x = 1;\n")).toHaveLength(3);
    expect(problemsOf("x.ts", "const r = require('fs');\n")).toEqual(["x.ts calls require", "x.ts uses require"]);
    // Words in comments, strings and property names are not uses.
    expect(problemsOf("x.ts", '// Buffer#toString("utf8")\nconst s = "process.env";\nconst t = a.document;\nimport { ts } from "ts-morph";\n')).toEqual([]);
  });

  it("the map's renderer lays out in the geometry it is given, not numbers of its own", () => {
    const source = readFileSync(join(ROOT, "src", "report", "draw-map.ts"), "utf8");
    expect(source.match(/\b(?:rx|ry|width|height|x|y)="\d/g)).toBeNull();
    expect(source).not.toMatch(/px\("/); // the tokens are read by src/report/map.ts, on the platform's side
  });
});
