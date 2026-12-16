// Phase 5: what scanning the owner's real repositories showed gitviz getting wrong (D-10). The repositories are
// private, so each case is rebuilt here from generic code with the same shape.
import { describe, expect, it } from "vitest";
import { readMigrations } from "../src/analyse/sql.ts";
import { scan } from "../src/analyse/scan.ts";
import { makeRepo } from "./helpers/repo.ts";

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

describe("phase 5: the total read cap is spent on what gitviz analyses first", () => {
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
