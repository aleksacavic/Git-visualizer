// Regression tests for the phase 2 audit (docs/audits/phase-2.md). Each test names the finding it covers, and each
// failed before its fix.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import { RULESET_VERSION } from "../src/version.ts";
import type { Snapshot } from "../src/schema.ts";
import { makeRepo } from "./helpers/repo.ts";

/** Builds a one-commit repo, scans that commit, cleans up. */
function scanFiles(files: Record<string, string | Buffer>, opts: { scope?: string; largeFileLines?: number } = {}): Snapshot {
  const repo = makeRepo(files);
  try {
    return scan({ dir: repo.dir, commit: repo.commit("t"), ...opts });
  } finally {
    repo.cleanup();
  }
}
const relIds = (s: Snapshot) => s.relationships.map((r) => `${r.id} ${r.certainty}`);
const fileOf = (s: Snapshot, path: string) => s.inventory.find((f) => f.path === path);
const cycle2 = (a: string, b: string) => ({ [a]: `import { y } from "./${b.split("/").pop()!.replace(/\.[jt]s$/, "")}";\nexport const x = y;\n` });

describe("phase 2 audit", () => {
  it("P2-1: credentials in dependency URLs are never stored", () => {
    const s = scanFiles({
      "package.json": JSON.stringify({
        dependencies: {
          "private-lib": "git+https://ghp_FAKE0000000000000000000000000000001234:x-oauth-basic@github.com/acme/private-lib.git",
          other: "https://user:s3cretPass@npm.example.com/other-1.0.0.tgz?token=abc123",
          plain: "^1.0.0",
        },
      }),
    });
    const json = JSON.stringify(s);
    for (const secret of ["ghp_FAKE", "x-oauth-basic", "s3cretPass", "user:", "abc123"]) expect(json).not.toContain(secret);
    const v = (id: string) => (s.facts.find((f) => f.id === id)?.data as { version: string }).version;
    expect(v("dependency:.:other")).toBe("https://***@npm.example.com/other-1.0.0.tgz?***");
    expect(v("dependency:.:private-lib")).toBe("git+https://***@github.com/acme/private-lib.git");
    expect(v("dependency:.:plain")).toBe("^1.0.0");
  });

  it("P2-2: deeply nested or very long code is unparsed or read, never a crash", () => {
    const s = scanFiles({
      "nested.ts": "export const x = " + "[".repeat(3000) + "]".repeat(3000) + ";\n",
      "chain.ts": `import "./ok";\nexport const s = ` + Array(5000).fill('"a"').join(" + ") + ";\n",
      "then.ts": "export const p = Promise.resolve()" + ".then(() => 1)".repeat(5000) + ";\n",
      "ok.ts": "export {};\n",
    });
    expect(fileOf(s, "nested.ts")?.status).toBe("unparsed");
    expect(s.limitations.find((l) => l.kind === "unparsed")?.examples).toContain("nested.ts");
    expect(fileOf(s, "chain.ts")?.status).toBe("ok");
    expect(fileOf(s, "then.ts")?.status).toBe("ok");
    expect(relIds(s)).toContain("imports:chain.ts:ok.ts resolved");
  });

  it("P2-3: a package.json with a byte-order mark is read", () => {
    const s = scanFiles({ "package.json": '﻿{"dependencies":{"next":"15.0.0"}}', "app/page.tsx": "export default 1;\n" });
    expect(fileOf(s, "package.json")?.status).toBe("ok");
    expect(s.facts.map((f) => f.id)).toContain("dependency:.:next");
    expect(fileOf(s, "app/page.tsx")?.context).toBe("server");
  });

  it("P2-4: an unreadable tsconfig is unparsed, and a cycle lost with it is 'no longer detected', not resolved", () => {
    const repo = makeRepo({
      "tsconfig.json": '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}',
      "src/a.ts": 'import { b } from "@/b"; export const a = b;\n',
      "src/b.ts": 'import { a } from "@/a"; export const b = a;\n',
    });
    try {
      const A = scan({ dir: repo.dir, commit: repo.commit("v1") });
      expect(A.findings.map((f) => f.id)).toEqual(["CYCLE:src/a.ts,src/b.ts"]);
      repo.write({ "tsconfig.json": '{"compilerOptions":{"baseUrl":".","paths":{"@/*":[src/*]}}}' });
      const B = scan({ dir: repo.dir, commit: repo.commit("v2") });
      expect(fileOf(B, "tsconfig.json")?.status).toBe("unparsed");
      expect(B.limitations.find((l) => l.kind === "unparsed")?.examples).toEqual(["tsconfig.json"]);
      const c = compareSnapshots(A, B);
      expect(c.findings.resolved.map((f) => f.id)).toEqual([]);
      expect(c.findings.noLongerDetected.map((f) => f.id)).toEqual(["CYCLE:src/a.ts,src/b.ts"]);
    } finally {
      repo.cleanup();
    }
  });

  it("P2-4: a config whose extends target can't be read is unparsed too", () => {
    const s = scanFiles({
      "base.json": "{ not json",
      "tsconfig.json": '{"extends":"./base.json"}',
      "src/a.ts": "export {};\n",
    });
    expect(fileOf(s, "tsconfig.json")?.status).toBe("unparsed");
  });

  it("P2-5: a scoped scan still uses configs and workspace manifests above the scope", () => {
    const files = {
      "tsconfig.json": '{"compilerOptions":{"baseUrl":".","paths":{"@web/*":["apps/web/src/*"]}}}',
      "apps/web/package.json": '{"devDependencies":{"vite":"7"}}',
      "apps/web/src/lib/a.ts": 'import { b } from "./b"; export const a = b;\n',
      "apps/web/src/lib/b.ts": 'import { a } from "@web/lib/a"; export const b = a;\n',
      "apps/other/x.ts": "export {};\n",
    };
    const full = scanFiles(files);
    expect(full.findings.map((f) => f.id)).toEqual(["CYCLE:apps/web/src/lib/a.ts,apps/web/src/lib/b.ts"]);
    for (const scope of ["apps/web", "apps/web/src"]) {
      const s = scanFiles(files, { scope });
      expect(s.findings.map((f) => f.id)).toEqual(["CYCLE:apps/web/src/lib/a.ts,apps/web/src/lib/b.ts"]);
      expect(fileOf(s, "apps/web/src/lib/a.ts")?.context).toBe("browser");
      // Files outside the scope are read for context only: they are not listed and give no facts.
      expect(s.inventory.every((f) => f.path.startsWith(scope + "/"))).toBe(true);
    }
    expect(scanFiles(files, { scope: "apps/web/src" }).facts.map((f) => f.id)).toEqual([]);
  });

  it("P2-6: *.e2e.* and *.cy.* files are tests, not application source", () => {
    const s = scanFiles({
      "package.json": '{"devDependencies":{"vite":"7"}}',
      "src/login.cy.ts": 'cy.visit("/");\n',
      "src/checkout.e2e.ts": 'import { test } from "@playwright/test";\n',
    });
    for (const p of ["src/login.cy.ts", "src/checkout.e2e.ts"]) {
      expect(fileOf(s, p)).toMatchObject({ category: "test", context: "unknown" });
      expect(s.facts.find((f) => f.id === `test-file:${p}`)?.data).toMatchObject({ type: "e2e" });
    }
  });

  it("P2-7: inherited paths resolve against the child's baseUrl", () => {
    const s = scanFiles({
      "configs/base.json": '{"compilerOptions":{"paths":{"@lib/*":["src/lib/*"]}}}',
      "tsconfig.json": '{"extends":"./configs/base.json","compilerOptions":{"baseUrl":"."}}',
      "src/lib/x.ts": "export const x = 1;\n",
      "src/main.ts": 'import { x } from "@lib/x"; export const y = x;\n',
    });
    expect(relIds(s)).toEqual(["imports:src/main.ts:src/lib/x.ts resolved"]);
  });

  it("P2-7: without a baseUrl, paths resolve against the config that declares them", () => {
    const s = scanFiles({
      "configs/base.json": '{"compilerOptions":{"paths":{"@lib/*":["../src/lib/*"]}}}',
      "tsconfig.json": '{"extends":"./configs/base.json"}',
      "src/lib/x.ts": "export const x = 1;\n",
      "src/main.ts": 'import { x } from "@lib/x"; export const y = x;\n',
    });
    expect(relIds(s)).toEqual(["imports:src/main.ts:src/lib/x.ts resolved"]);
  });

  it("P2-8: an exact paths key wins over a wildcard", () => {
    const s = scanFiles({
      "tsconfig.json": '{"compilerOptions":{"paths":{"@app/*":["src/app/*"],"@app/config":["src/special/config.ts"]}}}',
      "src/special/config.ts": "export {};\n",
      "src/main.ts": 'import "@app/config";\n',
    });
    expect(relIds(s)).toEqual(["imports:src/main.ts:src/special/config.ts resolved"]);
  });

  it("P2-9: a config in a one-character folder governs that folder, not the root config", () => {
    const s = scanFiles({
      "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
      "w/tsconfig.json": '{"compilerOptions":{"paths":{"~/*":["src/*"]}}}',
      "w/src/util.ts": "export {};\n",
      "w/src/main.ts": 'import "~/util";\n',
    });
    expect(relIds(s)).toEqual(["imports:w/src/main.ts:w/src/util.ts resolved"]);
  });

  it("P2-10: an extends array and ${configDir} are followed", () => {
    const s = scanFiles({
      "tsconfig.base.json": '{"compilerOptions":{"paths":{"@/*":["${configDir}/src/*"]}}}',
      "tsconfig.other.json": '{"compilerOptions":{"strict":true}}',
      "apps/web/tsconfig.json": '{"extends":["../../tsconfig.other.json","../../tsconfig.base.json"]}',
      "apps/web/src/u.ts": "export {};\n",
      "apps/web/src/m.ts": 'import "@/u";\n',
    });
    expect(relIds(s)).toEqual(["imports:apps/web/src/m.ts:apps/web/src/u.ts resolved"]);
  });

  it("P2-11: a too-large or binary package.json keeps its status and is not 'unparsed'", () => {
    const s = scanFiles(
      { "package.json": '{"name":"x"}' + " ".repeat(300), "apps/web/package.json": '{"a":"\u0000"}' },
      {},
    );
    const big = scanFiles({ "package.json": '{"name":"x"}' + " ".repeat(2_000_000) });
    expect(fileOf(big, "package.json")?.status).toBe("too-large");
    expect(big.limitations.find((l) => l.kind === "unparsed")).toBeUndefined();
    expect(fileOf(s, "apps/web/package.json")?.status).toBe("binary");
    expect(s.limitations.find((l) => l.kind === "unparsed")).toBeUndefined();
  });

  it("P2-12: thousands of dependencies or repeated imports take linear time", () => {
    const deps: Record<string, string> = {};
    for (let i = 0; i < 30_000; i++) deps[`dep-${i}`] = "1.0.0";
    const t0 = Date.now();
    const s = scanFiles({
      "package.json": JSON.stringify({ dependencies: deps }, null, 1),
      "a.ts": 'import "./b";\n'.repeat(50_000),
      "b.ts": "export {};\n",
    });
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(s.facts.find((f) => f.id === "dependency:.:dep-29999")?.evidence).toEqual([{ file: "package.json", line: 30002 }]);
    expect(s.relationships.find((r) => r.id === "imports:a.ts:b.ts")?.evidence.length).toBe(50_000);
  }, 20_000);

  it("P2-13: stylesheets and other assets are never in the graph, found or not, with or without a query", () => {
    const s = scanFiles({
      "src/x.ts": "export {};\n",
      "src/logo.svg": "<svg/>",
      "src/a.ts": 'import "./gone.css";\nimport Logo from "./logo.svg?react";\nimport raw from "./x.ts?raw";\nimport data from "./missing.json";\nexport default [Logo, raw, data];\n',
    });
    expect(relIds(s)).toEqual([]);
  });

  it("P2-14: a specifier with a trailing slash resolves to the folder's index", () => {
    const s = scanFiles({ "src/lib/index.ts": "export {};\n", "src/a.ts": 'import "./lib/";\n' });
    expect(relIds(s)).toEqual(["imports:src/a.ts:src/lib/index.ts resolved"]);
  });

  it("P2-15: the runtime file wins over a .d.ts sibling, and .d.ts files get no context", () => {
    const s = scanFiles({
      "package.json": '{"devDependencies":{"vite":"7"}}',
      "src/a.js": 'import { b } from "./b";\nexport const a = b;\n',
      "src/b.js": 'import { a } from "./a";\nexport const b = a;\n',
      "src/b.d.ts": "export declare const b: number;\n",
      "src/c.ts": 'import type { T } from "./types.js";\nimport "./types.js";\n',
      "src/types.d.ts": "export type T = 1;\n",
    });
    expect(s.findings.map((f) => f.id)).toEqual(["CYCLE:src/a.js,src/b.js"]);
    expect(relIds(s)).toContain("imports:src/c.ts:src/types.d.ts resolved");
    expect(fileOf(s, "src/types.d.ts")?.context).toBe("unknown");
    expect(fileOf(s, "src/b.d.ts")?.context).toBe("unknown");
  });

  it("P2-16: imports whose names are all inline `type` are type-only, unless verbatimModuleSyntax keeps them", () => {
    const files = {
      "src/a.ts": 'import { type T } from "./t";\nexport { type U } from "./u";\nimport { type V, v } from "./v";\nexport const a: T | null = v;\n',
      "src/t.ts": 'import { a } from "./a";\nexport type T = typeof a;\n',
      "src/u.ts": 'import { a } from "./a";\nexport type U = typeof a;\n',
      "src/v.ts": "export type V = 1;\nexport const v = null;\n",
    };
    const s = scanFiles(files);
    expect(relIds(s).filter((r) => r.startsWith("imports:src/a.ts"))).toEqual(["imports:src/a.ts:src/v.ts resolved"]);
    expect(s.findings).toEqual([]);
    const kept = scanFiles({ ...files, "tsconfig.json": '{"compilerOptions":{"verbatimModuleSyntax":true}}' });
    expect(kept.findings.map((f) => f.id)).toEqual(["CYCLE:src/a.ts,src/t.ts,src/u.ts"]);
  });

  it("P2-17: alias-looking and undeclared package imports are unresolved; declared packages and builtins are not", () => {
    const s = scanFiles({
      "package.json": '{"dependencies":{"react":"19.0.0","@scope/ui":"1.0.0"},"peerDependencies":{"vue":"3"}}',
      "src/a.ts": [
        'import "@/x";', 'import "~/y";', 'import "#internal";', 'import "lodash";', 'import "react";',
        'import "react-dom/client";', 'import "@scope/ui/button";', 'import "vue";', 'import "fs";', 'import "node:path";',
        'import "react/jsx-runtime";',
      ].join("\n") + "\n",
      "supabase/functions/hi/index.ts": 'import "std/http/server.ts";\nimport "jsr:@supabase/functions-js";\n',
    });
    expect(relIds(s)).toEqual([
      "imports:src/a.ts:#internal unresolved",
      "imports:src/a.ts:@/x unresolved",
      "imports:src/a.ts:lodash unresolved",
      "imports:src/a.ts:react-dom/client unresolved",
      "imports:src/a.ts:~/y unresolved",
    ]);
  });

  it("P2-18: CYCLE evidence lists only the eager imports of the loop", () => {
    const s = scanFiles({
      "a.ts": 'import "./b";\n',
      "b.ts": 'import "./c";\n',
      "c.ts": 'import "./a";\nconst lazy = () => import("./b");\nexport { lazy };\n',
    });
    const f = s.findings.find((x) => x.ruleId === "CYCLE")!;
    expect(f.relationshipIds).toEqual(["imports:a.ts:b.ts", "imports:b.ts:c.ts", "imports:c.ts:a.ts"]);
    expect(f.evidence).not.toContainEqual({ file: "c.ts", line: 2 });
  });

  it("P2-19: dependency names like constructor are not frameworks", () => {
    const s = scanFiles({ "package.json": '{"dependencies":{"constructor":"1","toString":"1","__proto__":"1","hasOwnProperty":"1"}}' });
    expect(s.facts.filter((f) => f.kind === "framework")).toEqual([]);
    expect(s.facts.filter((f) => f.kind === "dependency").map((f) => f.id)).toEqual([
      "dependency:.:__proto__", "dependency:.:constructor", "dependency:.:hasOwnProperty", "dependency:.:toString",
    ]);
  });

  it("P2-20: a dependency's evidence line is its own entry", () => {
    const pkg = ['{', '  "name": "name",', '  "peerDependencies": {', '    "react": "*"', '  },', '  "dependencies": {',
      '    "react": "19.0.0",', '    "name": "1.0.0"', '  }', '}'].join("\n");
    const s = scanFiles({ "package.json": pkg });
    const line = (id: string) => s.facts.find((f) => f.id === id)?.evidence[0]?.line;
    expect(line("dependency:.:react")).toBe(7);
    expect(line("dependency:.:name")).toBe(8);
  });

  it("P2-21: test fixture data takes no part in the graph, findings, limitations or test-file facts", () => {
    const s = scanFiles({
      "src/a.ts": "export {};\n",
      ...cycle2("test/fixtures/one/a.ts", "test/fixtures/one/b.ts"),
      ...cycle2("test/fixtures/one/b.ts", "test/fixtures/one/a.ts"),
      "test/fixtures/one/broken.ts": "export const = ;\n",
      "test/fixtures/one/dyn.ts": "import(globalThis.x);\n",
      "test/fixtures/one/app.test.ts": "export {};\n",
      "src/__fixtures__/c.test.ts": "export {};\n",
      "test/real.test.ts": 'import "../src/a";\n',
    });
    expect(s.findings).toEqual([]);
    expect(s.limitations).toEqual([]);
    expect(relIds(s)).toEqual(["imports:test/real.test.ts:src/a.ts resolved"]);
    expect(s.facts.map((f) => f.id)).toEqual(["test-file:test/real.test.ts"]);
    expect(fileOf(s, "test/fixtures/one/broken.ts")?.status).toBe("ok");
  });

  it("P2-22: the ruleset version records that phase 2 (and later phases) changed what is worked out", () => {
    expect(Number(RULESET_VERSION)).toBeGreaterThanOrEqual(2);
  });

  it("P2-23: the README no longer says phase 1 is in progress", () => {
    expect(readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8")).not.toMatch(/phase 1 of 5 in progress/i);
  });

  it("P2-24: LARGE-FILE fires above the threshold, not at it", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    const s = scanFiles({ "at.ts": lines(400), "over.ts": lines(401) });
    expect(s.findings.map((f) => f.id)).toEqual(["LARGE-FILE:over.ts"]);
  });

  it("P2-24: import = require, export *, jsconfig baseUrl-only and .mjs → .mts resolve", () => {
    const s = scanFiles({
      "jsconfig.json": '{"compilerOptions":{"baseUrl":"src"}}',
      "src/a.ts": 'import x = require("./b");\nexport * from "./c";\nimport "lib/d";\nimport "./e.mjs";\nexport { x };\n',
      "src/b.ts": "export {};\n", "src/c.ts": "export {};\n", "src/lib/d.js": "export {};\n", "src/e.mts": "export {};\n",
    });
    expect(relIds(s)).toEqual([
      "imports:src/a.ts:src/b.ts resolved", "imports:src/a.ts:src/c.ts resolved",
      "imports:src/a.ts:src/e.mts resolved", "imports:src/a.ts:src/lib/d.js resolved",
    ]);
  });

  it("P2-24: client-only marks browser, and server plus edge counts as server", () => {
    const s = scanFiles({
      "lib/ui.ts": 'import "client-only";\nexport {};\n',
      "lib/both.ts": "export {};\n",
      "lib/srv.server.ts": 'import "./both";\n',
      "supabase/functions/f/index.ts": 'import "../../../lib/both.ts";\n',
    });
    expect(fileOf(s, "lib/ui.ts")?.context).toBe("browser");
    expect(fileOf(s, "lib/both.ts")?.context).toBe("server");
  });
});
