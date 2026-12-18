// Phase 5 audit (docs/audits/phase-5.md): one test per finding, written to fail before its fix.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { readMigrations } from "../src/analyse/sql.ts";
import { scan } from "../src/analyse/scan.ts";
import { categoryOf } from "../src/analyse/classify.ts";
import { buildMap, renderMap, TIERS, type MapModel } from "../src/report/map.ts";
import { renderReport } from "../src/report/report.ts";
import { RULESET_VERSION } from "../src/version.ts";
import { makeRepo } from "./helpers/repo.ts";
import { mapProblems } from "./helpers/map-geometry.ts";

const scanOf = (files: Record<string, string | Buffer>, extra: Record<string, unknown> = {}) => {
  const repo = makeRepo(files);
  return scan({ dir: repo.dir, commit: repo.commit("x"), ...extra });
};
const entry = (s: ReturnType<typeof scan>, p: string) => s.inventory.find((f) => f.path === p);
const importsOf = (s: ReturnType<typeof scan>, from: string) =>
  s.relationships.filter((r) => r.kind === "imports" && r.from.type === "file" && r.from.path === from).map((r) => (r.to?.type === "file" ? r.to.path : null)).sort();
const VITE_SB = JSON.stringify({ name: "w", dependencies: { vite: "7.0.0", "@supabase/supabase-js": "2.50.0" } });

describe("phase 5 audit", () => {
  it("P5-1: a file under scripts/ that application code imports is application code", () => {
    const s = scanOf({
      "package.json": VITE_SB,
      "scripts/admin.ts": `import { createClient } from "@supabase/supabase-js";\nexport const admin = createClient("https://x.supabase.co", import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY);\n`,
      "scripts/helper.ts": `export const h = 1;\n`,
      "scripts/admin-dep.ts": `import { h } from "./helper";\nexport const d = h;\n`,
      "scripts/seed.ts": `import { d } from "./admin-dep";\nconsole.log(d);\n`,
      "src/main.ts": `import { admin } from "../scripts/admin";\nimport { d } from "../scripts/admin-dep";\nexport const rows = () => admin.from("notes").select();\nexport const x = d;\n`,
    });
    expect(entry(s, "scripts/admin.ts")?.category).toBe("source");
    expect(entry(s, "scripts/admin-dep.ts")?.category).toBe("source");
    expect(entry(s, "scripts/helper.ts")?.category).toBe("source"); // reached through another one
    expect(s.findings.find((f) => f.ruleId === "SB-KEY-BROWSER")).toMatchObject({ status: "fail" });
    // Nothing in the application imports seed.ts: it stays tooling, outside the graph and contexts.
    expect(entry(s, "scripts/seed.ts")).toMatchObject({ category: "tooling", context: "unknown" });
    expect(importsOf(s, "scripts/seed.ts")).toEqual([]);
  });

  it("P5-2: the RPC box counts calls, not files", () => {
    const s = scanOf({
      "package.json": VITE_SB,
      "src/db.ts": [
        `import { createClient } from "@supabase/supabase-js";`,
        `const RPC = { a: "a", b: "b", c: "c" } as const;`,
        `const db = createClient("https://x.supabase.co", import.meta.env.VITE_SUPABASE_ANON_KEY);`,
        `export const f1 = () => db.rpc(RPC.a);`,
        `export const f2 = () => db.rpc(RPC.b);`,
        `export const f3 = () => db.rpc(RPC.c);`,
        `export const f4 = () => db.rpc("lit");`,
        `export const f5 = () => db.rpc("lit");`,
      ].join("\n") + "\n",
    });
    expect(buildMap(s).nodes.find((n) => n.id === "supabase:rpc")?.detail).toBe("5 calls, 3 unnamed");
  });

  it("P5-3: a materialized view runs its query when it is created", () => {
    const sql = (tail: string) => `
CREATE TABLE public.t (id int);
ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.open_up() RETURNS int LANGUAGE plpgsql AS $$ BEGIN ALTER TABLE public.t DISABLE ROW LEVEL SECURITY; RETURN 1; END $$;
${tail}`;
    const t = (text: string) => readMigrations([{ path: "supabase/migrations/1.sql", text }]).tables.get("public.t")!;
    expect(t(sql("CREATE MATERIALIZED VIEW public.mv AS SELECT public.open_up() AS x;")).enabled).toBe("unknown");
    expect(t(sql("CREATE MATERIALIZED VIEW public.mv AS SELECT public.open_up() AS x WITH NO DATA;")).enabled).toBe("yes");
    expect(t(sql("CREATE VIEW public.v AS SELECT public.open_up() AS x;")).enabled).toBe("yes");
  });

  describe("P5-4: workspace package exports, as Node and bundlers read them", () => {
    const s = () => scanOf({
      "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["apps/*", "packages/*"] }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0", "@acme/ui": "workspace:*" } }),
      "apps/web/src/main.ts": [`import "@acme/ui";`, `import "@acme/ui/icons/a";`, `import "@acme/ui/internal/z";`, `import "@acme/ui/b";`].join("\n") + "\n",
      "packages/ui/package.json": JSON.stringify({
        name: "@acme/ui",
        exports: { ".": { import: "./dist/index.js", types: "./src/index.ts" }, "./*": "./src/*.ts", "./icons/*": "./src/icons/*.tsx", "./internal/*": null },
      }),
      "packages/ui/src/index.ts": "export {};\n",
      "packages/ui/src/b.ts": "export {};\n",
      "packages/ui/src/icons/a.tsx": "export {};\n",
      "packages/ui/src/internal/z.ts": "export {};\n",
    });
    it("tries each condition until one names a file in the repository, uses the most specific pattern, and treats null as not exported", () => {
      const r = s();
      expect(importsOf(r, "apps/web/src/main.ts").filter((x) => x !== null)).toEqual(["packages/ui/src/b.ts", "packages/ui/src/icons/a.tsx", "packages/ui/src/index.ts"]);
      expect(entry(r, "packages/ui/src/internal/z.ts")?.context).toBe("unknown");
    });
  });

  describe("P5-5: arrows never overlap, and every line has its count", () => {
    const model = (links: [string, string][]): MapModel => {
      const ids = new Set(links.flat());
      return {
        nodes: [...ids].map((id) => ({ id, tier: id.split(":")[0] as (typeof TIERS)[number]["key"], label: id, detail: "", title: id, weight: 1 })),
        edges: links.map(([from, to]) => ({ from, to, kind: to.startsWith("supabase") ? "data" : "imports", count: 3 })),
        offMap: 0,
      };
    };
    const check = (m: MapModel) => {
      const svg = renderMap(m).text;
      expect(mapProblems(svg)).toEqual([]);
      expect([...svg.matchAll(/class="map-count-bg"/g)]).toHaveLength([...svg.matchAll(/class="map-line"/g)].length);
    };
    it("one box fanning out to 14 and to 30 others", () => {
      const fan = (n: number) => model(Array.from({ length: n }, (_, i): [string, string] => ["browser:0", i % 2 ? `supabase:${i}` : `shared:${i}`]));
      check(fan(14));
      check(fan(30));
    });
    it("every box of one tier to every box of another, twice over", () => {
      const links: [string, string][] = [];
      for (let a = 0; a < 9; a++) for (let b = 0; b < 9; b++) links.push([`browser:${a}`, `supabase:${b}`], [`browser:${a}`, `shared:${b}`]);
      check(model(links));
    });
  });

  it("P5-6: box labels in a monorepo never collide, and only real workspaces go one folder deeper", () => {
    const s = scanOf({
      "package.json": JSON.stringify({ name: "root", dependencies: { vite: "7.0.0" } }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0" } }),
      "apps/web/src/main.ts": `import { a } from "./lib/a";\nimport { b } from "../lib/b";\nexport const x = [a, b];\n`,
      "apps/web/src/lib/a.ts": "export const a = 1;\n",
      "apps/web/lib/b.ts": "export const b = 1;\n",
      // not a workspace: no package.json under services/payments
      "src/main.ts": `import { p } from "../services/payments/stripe/x";\nexport const y = p;\n`,
      "services/payments/stripe/x.ts": "export const p = 1;\n",
    });
    const labels = buildMap(s).nodes.filter((n) => n.tier === "browser").map((n) => n.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain("services/payments");
  });

  it("P5-7: the read budget goes to the application's code and migrations before build output", () => {
    const s = scanOf({
      "package.json": JSON.stringify({ name: "w", dependencies: { vite: "7.0.0" } }),
      "dist/assets/index-abc.js": "x".repeat(99_930),
      "src/app.ts": "export const a = 1;\n",
      "supabase/migrations/1.sql": "CREATE TABLE public.t (id int);\n",
    }, { maxTotalBytes: 100_000 });
    expect(entry(s, "src/app.ts")?.status).toBe("ok");
    expect(entry(s, "supabase/migrations/1.sql")?.status).toBe("ok");
    expect(entry(s, "dist/assets/index-abc.js")?.status).toBe("too-large");
  });

  it("P5-8: a package with thousands of export patterns doesn't make every import slow", () => {
    const exportsMap: Record<string, string> = {};
    for (let i = 0; i < 30_000; i++) exportsMap[`./k${i}/*`] = `./src/k${i}/*.ts`;
    const lines = Array.from({ length: 500 }, (_, i) => `import "@acme/big/k${i}/x";`);
    const started = Date.now();
    scanOf({
      "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*", "apps/*"] }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0", "@acme/big": "workspace:*" } }),
      "apps/web/src/main.ts": lines.join("\n") + "\n",
      "packages/big/package.json": JSON.stringify({ name: "@acme/big", exports: exportsMap }),
    });
    expect(Date.now() - started).toBeLessThan(4_000); // about 10 s before the fix
  });

  it("P5-9: Expo Router middleware is server code, and a Next.js workspace keeps its own rules", () => {
    const s = scanOf({
      "package.json": JSON.stringify({ name: "m", dependencies: { expo: "54.0.0", "react-native": "0.81.0" } }),
      "app/+middleware.ts": "export default function m() {}\n",
      "app/index.tsx": "export default function I() { return null; }\n",
      "web/package.json": JSON.stringify({ name: "web", dependencies: { next: "15.0.0", "react-native": "0.81.0" } }),
      "web/lib/server-helper.ts": "export const h = 1;\n",
    });
    expect(entry(s, "app/+middleware.ts")?.context).toBe("server");
    expect(entry(s, "app/index.tsx")?.context).toBe("browser");
    expect(entry(s, "web/lib/server-helper.ts")?.context).toBe("unknown");
  });

  it("P5-10: a function body with an escaped quote or a nested dollar quote still shows its RLS change", () => {
    const t = (body: string) => readMigrations([{ path: "supabase/migrations/1.sql", text: `
CREATE TABLE public.t (id int);
ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.open_up() RETURNS int LANGUAGE plpgsql AS $fn$ BEGIN ${body} END $fn$;
SELECT public.open_up();` }]).tables.get("public.t")!.enabled;
    expect(t(`x := E'\\'--'; ALTER TABLE public.t DISABLE ROW LEVEL SECURITY; RETURN 1;`)).toBe("unknown");
    expect(t(`x := $q$ ' $q$; ALTER TABLE public.t DISABLE ROW LEVEL SECURITY; RETURN 1;`)).toBe("unknown");
    expect(t(`-- ALTER TABLE public.t DISABLE ROW LEVEL SECURITY\nRETURN 1;`)).toBe("yes"); // a comment still isn't code
  });

  it("P5-11: tooling is the scripts/tools/docs folder of any workspace, and tests and config keep their own category", () => {
    const s = scanOf({
      "package.json": JSON.stringify({ name: "root" }),
      "mobile/package.json": JSON.stringify({ name: "mobile" }),
      "mobile/scripts/build.ts": "export {};\n",
      "scripts/__tests__/x.test.ts": "export {};\n",
      "docs/vite.config.ts": "export default {};\n",
    });
    expect(entry(s, "mobile/scripts/build.ts")?.category).toBe("tooling");
    expect(entry(s, "scripts/__tests__/x.test.ts")?.category).toBe("test");
    expect(entry(s, "docs/vite.config.ts")?.category).toBe("config");
    expect(categoryOf("scripts/__tests__/x.test.ts", null)).toBe("test");
  });

  it("P5-12: the report, the version note and the map's label describe what the code does", () => {
    const s = scanOf({ "package.json": JSON.stringify({ name: "w", dependencies: { vite: "7.0.0" } }), "src/a.ts": "export const a = 1;\n", "src/b.ts": `import { a } from "./a";\nexport const b = a;\n` });
    const page = renderReport(s);
    expect(page).toMatch(/generated, vendored, test, config and tooling \(/);
    expect(page).not.toContain("from browser to Supabase");
    const note = readFileSync(new URL("../src/version.ts", import.meta.url), "utf8");
    expect(RULESET_VERSION).toBe("4");
    for (const words of ["read budget", "workspace packages"]) expect(note).toContain(words);
  });

  it("P5-13: a workspace package name used twice resolves to neither; an unreadable manifest is not used", () => {
    const s = scanOf({
      "package.json": JSON.stringify({ name: "root", workspaces: ["apps/*", "packages/*"] }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0", "@acme/ui": "workspace:*" } }),
      "apps/web/src/main.ts": `import "@acme/ui";\n`,
      "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", main: "src/index.ts" }),
      "packages/ui/src/index.ts": "export {};\n",
      "examples/ui-copy/package.json": JSON.stringify({ name: "@acme/ui", main: "src/index.ts" }),
      "examples/ui-copy/src/index.ts": "export {};\n",
    });
    expect(importsOf(s, "apps/web/src/main.ts").filter((x) => x !== null)).toEqual([]);
    const big = scanOf({
      "package.json": JSON.stringify({ name: "root" }),
      "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0" } }),
      "apps/web/src/main.ts": `import "@acme/ui";\n`,
      "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", main: "src/index.ts", pad: "x".repeat(2_000) }),
      "packages/ui/src/index.ts": "export {};\n",
    }, { maxFileBytes: 1_000 });
    expect(importsOf(big, "apps/web/src/main.ts").filter((x) => x !== null)).toEqual([]);
  });
});
