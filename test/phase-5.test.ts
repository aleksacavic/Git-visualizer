// Phase 5: what scanning the owner's real repositories showed UnderGit getting wrong (D-10). The repositories are
// private, so each case is rebuilt here from generic code with the same shape.
import { describe, expect, it } from "vitest";
import { readMigrations } from "../src/analyse/sql.ts";
import { scan } from "../src/analyse/scan.ts";
import { makeRepo } from "./helpers/repo.ts";
import { TIERS, buildMap, folderOf, shortName } from "../src/report/map.ts";
import { computeMetrics } from "../src/analyse/metrics.ts";

const table = (sql: string, name = "public.t") => readMigrations([{ path: "supabase/migrations/1_base.sql", text: sql }]).tables.get(name);

describe("phase 5: RLS in a pg_dump baseline", () => {
  const base = `
CREATE TABLE public.t (id uuid);
ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read" ON public.t FOR SELECT USING (true);
`;

  it("a function whose comment or message mentions a policy doesn't change RLS", () => {
    const sql = `${base}
CREATE FUNCTION public.can_edit(p uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  -- mirrors the policy "Owner edits": the owner, or the creator
  IF p IS NULL THEN RAISE EXCEPTION 'blocked by the sharing policy'; END IF;
  RETURN true;
END $$;
SELECT public.can_edit(NULL);
`;
    expect(table(sql)).toMatchObject({ enabled: "yes", unknowns: [] });
  });

  it("ALTER, COMMENT ON, GRANT, REVOKE and DROP of a function don't call it", () => {
    const sql = `${base}
CREATE FUNCTION public.reset_rls() RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE 'ALTER TABLE public.t DISABLE ROW LEVEL SECURITY'; END $$;
ALTER FUNCTION public.reset_rls() OWNER TO postgres;
COMMENT ON FUNCTION public.reset_rls() IS 'resets';
GRANT ALL ON FUNCTION public.reset_rls() TO service_role;
REVOKE ALL ON FUNCTION public.reset_rls() FROM anon;
DROP FUNCTION IF EXISTS public.reset_rls();
`;
    expect(table(sql)).toMatchObject({ enabled: "yes", unknowns: [] });
  });

  it("a policy or view that refers to such a function doesn't call it during the migration", () => {
    const sql = `${base}
CREATE FUNCTION public.reset_rls() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE 'ALTER TABLE public.t DISABLE ROW LEVEL SECURITY'; RETURN true; END $$;
CREATE POLICY "odd" ON public.t FOR UPDATE USING (public.reset_rls());
CREATE VIEW public.v AS SELECT public.reset_rls() AS x;
`;
    expect(table(sql)).toMatchObject({ enabled: "yes", unknowns: [] });
    expect(table(sql)?.policies.size).toBe(2);
  });

  it("a function that really changes RLS still makes tables unknown once it is called", () => {
    const sql = `${base}
CREATE FUNCTION public.reset_rls() RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE 'ALTER TABLE public.t DISABLE ROW LEVEL SECURITY'; END $$;
SELECT public.reset_rls();
`;
    expect(table(sql)?.enabled).toBe("unknown");
    const policy = `${base}
CREATE FUNCTION public.open_up() RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE format('CREATE POLICY %I ON public.t USING (true)', 'all'); END $$;
SELECT public.open_up();
`;
    expect(table(policy)?.enabled).toBe("unknown");
  });
});

describe("phase 5: the total read cap is spent on what UnderGit analyses first", () => {
  const files = {
    // Sorted first by path, and big enough to use up the whole budget on their own.
    "docs/shots/a.png": Buffer.alloc(49_990, 1),
    "docs/shots/b.png": Buffer.alloc(49_990, 2),
    "package.json": `{"name":"x"}`,
    "src/app.ts": `export const a = 1;\n`,
    "supabase/migrations/1_init.sql": `CREATE TABLE public.t (id int);\nALTER TABLE public.t ENABLE ROW LEVEL SECURITY;\n`,
  };
  for (const mode of ["commit", "working tree"] as const)
    it(`code, SQL and config are read before pictures (${mode})`, () => {
      const repo = makeRepo(files);
      const sha = repo.commit("x");
      const s = scan({ dir: repo.dir, ...(mode === "commit" ? { commit: sha } : {}), maxTotalBytes: 100_000 });
      const status = (p: string) => s.inventory.find((f) => f.path === p)?.status;
      expect(status("src/app.ts")).toBe("ok");
      expect(status("supabase/migrations/1_init.sql")).toBe("ok");
      expect(status("package.json")).toBe("ok");
      expect([status("docs/shots/a.png"), status("docs/shots/b.png")]).toContain("too-large");
      expect(s.facts.find((f) => f.kind === "supabase.table")?.data).toMatchObject({ rls: { enabled: "yes" } });
    });
});

describe("D-11: Expo / React Native app code is client code", () => {
  const expo = {
    "package.json": JSON.stringify({ name: "m", dependencies: { expo: "54.0.0", "react-native": "0.81.0", "@supabase/supabase-js": "2.50.0" } }),
    "app/index.tsx": `import { db } from "../src/db";\nexport default function Home() { return db; }\n`,
    "app/hello+api.ts": `export function GET() { return new Response("hi"); }\n`,
    "src/db.ts": `import { createClient } from "@supabase/supabase-js";\nexport const db = createClient("https://x.supabase.co", process.env.EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!);\nexport const rows = () => db.from("notes").select();\n`,
  };

  it("is placed as client code, an Expo Router +api file as server code, and the key rule applies", () => {
    const repo = makeRepo(expo);
    const s = scan({ dir: repo.dir, commit: repo.commit("x") });
    const ctx = (p: string) => s.inventory.find((f) => f.path === p)?.context;
    expect(ctx("app/index.tsx")).toBe("browser");
    expect(ctx("src/db.ts")).toBe("browser");
    expect(ctx("app/hello+api.ts")).toBe("server");
    expect(s.findings.find((f) => f.ruleId === "SB-KEY-BROWSER")).toMatchObject({ status: "fail" });
  });

  it("the map's first column is the app's UI, in a browser or on a phone", () => {
    expect(TIERS[0]).toMatchObject({ key: "browser", name: "App UI" });
    expect(TIERS[0].note).toMatch(/browser or on a phone/);
  });
});

describe("D-11: scripts, tools and docs are tooling, not application code", () => {
  const long = Array.from({ length: 450 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const files = {
    "package.json": JSON.stringify({ name: "w", workspaces: ["apps/*"], devDependencies: { vite: "7.0.0" } }),
    "scripts/build.mjs": long,
    "tools/gen.js": "export {};\n",
    "docs/reviews/shots.mjs": long,
    "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0" } }),
    "apps/web/scripts/seed.js": "export {};\n",
    "apps/web/src/tools/picker.js": "export const pick = 1;\n",
    "apps/web/src/main.ts": `import { pick } from "./tools/picker.js";\nexport const m = pick;\n`,
  };

  it("is listed as tooling, left out of the TypeScript share and of LARGE-FILE", () => {
    const repo = makeRepo(files);
    const s = scan({ dir: repo.dir, commit: repo.commit("x") });
    const cat = (p: string) => s.inventory.find((f) => f.path === p)?.category;
    for (const p of ["scripts/build.mjs", "tools/gen.js", "docs/reviews/shots.mjs", "apps/web/scripts/seed.js"]) expect(cat(p), p).toBe("tooling");
    expect(cat("apps/web/src/tools/picker.js")).toBe("source"); // a "tools" folder inside the app is the app's own code
    expect(computeMetrics(s.inventory).conversion.jsRemaining).toEqual(["apps/web/src/tools/picker.js"]);
    expect(s.findings.filter((f) => f.ruleId === "LARGE-FILE")).toEqual([]);
  });
});

describe("phase 5: imports of the repository's own workspace packages are followed", () => {
  const files = {
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["apps/*", "packages/*"] }),
    "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { vite: "7.0.0", "@acme/ui": "workspace:*", "@acme/kit": "workspace:*", "@acme/built": "workspace:*" } }),
    "apps/web/src/main.ts": [
      `import { Button } from "@acme/ui";`,
      `import { Card } from "@acme/ui/card";`,
      `import { kit } from "@acme/kit";`,
      `import { built } from "@acme/built";`,
      `export const app = [Button, Card, kit, built];`,
    ].join("\n") + "\n",
    // exports with conditions, and a subpath
    "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", exports: { ".": { types: "./src/index.ts", import: "./src/index.ts" }, "./card": "./src/card.tsx" } }),
    "packages/ui/src/index.ts": `export const Button = 1;\n`,
    "packages/ui/src/card.tsx": `export const Card = 2;\n`,
    // main only
    "packages/kit/package.json": JSON.stringify({ name: "@acme/kit", main: "src/index.ts" }),
    "packages/kit/src/index.ts": `export const kit = 3;\n`,
    // points at build output that isn't in the repository: stays a package, not a broken import
    "packages/built/package.json": JSON.stringify({ name: "@acme/built", main: "dist/index.js" }),
    "packages/built/src/index.ts": `export const built = 4;\n`,
  };

  it("resolves a workspace package by its exports or main, so its code takes the importer's context", () => {
    const repo = makeRepo(files);
    const s = scan({ dir: repo.dir, commit: repo.commit("x") });
    const to = (from: string) => s.relationships.filter((r) => r.kind === "imports" && r.from.type === "file" && r.from.path === from).map((r) => (r.to?.type === "file" ? r.to.path : null));
    expect(to("apps/web/src/main.ts").sort()).toEqual(["packages/kit/src/index.ts", "packages/ui/src/card.tsx", "packages/ui/src/index.ts"]);
    const ctx = (p: string) => s.inventory.find((f) => f.path === p)?.context;
    expect(ctx("packages/ui/src/index.ts")).toBe("browser");
    expect(ctx("packages/ui/src/card.tsx")).toBe("browser");
    expect(ctx("packages/kit/src/index.ts")).toBe("browser");
    expect(ctx("packages/built/src/index.ts")).toBe("unknown");
    expect(s.relationships.filter((r) => r.kind === "imports" && r.certainty === "unresolved")).toEqual([]);
  });
});

describe("phase 5: a database function called by a name UnderGit can't read still reaches the map", () => {
  it("draws the call to the one RPC box, and says how many names weren't read", () => {
    const repo = makeRepo({
      "package.json": JSON.stringify({ name: "w", dependencies: { vite: "7.0.0", "@supabase/supabase-js": "2.50.0" } }),
      "src/rpc.ts": `export const RPC = { list: "list_posts" } as const;\n`,
      "src/db.ts": [
        `import { createClient } from "@supabase/supabase-js";`,
        `import { RPC } from "./rpc";`,
        `const db = createClient("https://x.supabase.co", import.meta.env.VITE_SUPABASE_ANON_KEY);`,
        `export const list = () => db.rpc(RPC.list);`,
      ].join("\n") + "\n",
    });
    const s = scan({ dir: repo.dir, commit: repo.commit("x") });
    const m = buildMap(s);
    const rpc = m.nodes.find((n) => n.id === "supabase:rpc");
    expect(rpc).toMatchObject({ label: "RPC functions", detail: "1 call, 1 unnamed" });
    expect(m.edges).toContainEqual(expect.objectContaining({ to: "supabase:rpc", kind: "data", count: 1 }));
  });
});

describe("phase 5: in a monorepo the map's boxes are folders inside each workspace", () => {
  it("groups apps/<name>/src/<folder> and packages/<name>/src/<folder>, shown as <name>/<folder>", () => {
    const ws = new Set(["apps/web", "packages/ui"]);
    expect(folderOf("apps/web/src/features/auth/login.tsx", ws)).toBe("apps/web/src/features");
    expect(folderOf("apps/web/app/(tabs)/index.tsx", ws)).toBe("apps/web/app");
    expect(folderOf("apps/web/index.ts", ws)).toBe("apps/web");
    expect(folderOf("packages/ui/src/button.tsx", ws)).toBe("packages/ui/src");
    expect(folderOf("src/components/x/y.tsx", ws)).toBe("src/components"); // the root: as before
    expect(folderOf("apps/web/supabase/functions/hello/index.ts", ws)).toBe("apps/web/supabase/functions/hello");
    expect(shortName("apps/web/src/features", ws)).toBe("web/features");
    expect(shortName("apps/web/app", ws)).toBe("web/app");
    expect(shortName("packages/ui/src", ws)).toBe("ui");
    expect(shortName("apps/web", ws)).toBe("web");
    expect(shortName("src/components", ws)).toBe("src/components");
  });
});
