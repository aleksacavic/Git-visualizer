// Fixtures 02–05: Supabase clients and keys, table and bucket access, RPC, edge functions, RLS from migrations, and
// the two Supabase findings (spec §4, §6). Each expected.json says what must be reported and, by listing everything,
// what must not.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, type Repo } from "./helpers/repo.ts";

type Expected = {
  contexts: Record<string, string>;
  supabaseFacts: Record<string, unknown>;
  relationships: Record<string, { certainty: string; to: string | null; lines: number[] }>;
  findings: Record<string, { status: string; confidence: string; unknowns: string[]; relationshipIds: string[] }>;
  limitations: unknown[];
  mustNotContain: string[];
};

function fixture(name: string, extra: (get: () => Snapshot) => void) {
  describe(`fixture ${name}`, () => {
    const dir = join(FIXTURES, name);
    const expected: Expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
    let repo: Repo;
    let snap: Snapshot;
    beforeAll(() => {
      repo = makeRepo(readTree(join(dir, "files")));
      snap = scan({ dir: repo.dir, commit: repo.commit(name) });
    });
    afterAll(() => repo.cleanup());

    it("assigns the expected contexts", () => {
      expect(Object.fromEntries(snap.inventory.filter((f) => f.context !== null).map((f) => [f.path, f.context]))).toEqual(expected.contexts);
    });
    it("reports exactly the expected Supabase facts", () => {
      expect(Object.fromEntries(snap.facts.filter((f) => f.kind.startsWith("supabase")).map((f) => [f.id, f.data]))).toEqual(expected.supabaseFacts);
    });
    it("reports exactly the expected Supabase relationships", () => {
      const rels = snap.relationships.filter((r) => r.kind !== "imports");
      expect(Object.fromEntries(rels.map((r) => [r.id, { certainty: r.certainty, to: r.to?.type === "fact" ? r.to.id : null, lines: r.evidence.map((e) => e.line) }]))).toEqual(expected.relationships);
    });
    it("reports exactly the expected findings", () => {
      expect(Object.fromEntries(snap.findings.map((f) => [f.id, { status: f.status, confidence: f.confidence, unknowns: f.unknowns, relationshipIds: f.relationshipIds }]))).toEqual(expected.findings);
    });
    it("records the expected limitations", () => {
      expect(snap.limitations).toEqual(expected.limitations);
    });
    it("never stores what it must not (key values, bogus names)", () => {
      const text = JSON.stringify(snap);
      for (const s of expected.mustNotContain) expect(text).not.toContain(s);
    });
    it("is deterministic and sorted", () => {
      const again = scan({ dir: repo.dir, commit: repo.git("rev-parse", "HEAD") });
      expect({ ...again, source: null }).toEqual({ ...snap, source: null });
      for (const arr of [snap.facts, snap.relationships, snap.findings]) expect(arr.map((x) => x.id)).toEqual(arr.map((x) => x.id).sort());
    });
    extra(() => snap);
  });
}

fixture("02-vite-supabase", (get) => {
  it("an ordinary .from() in browser code on a table protected by policies is a fact with no finding", () => {
    const s = get();
    expect(s.findings).toEqual([]);
    expect(s.facts.find((f) => f.id === "supabase.table:public.orders")?.data).toMatchObject({ rls: { enabled: "yes", policyCount: 2 } });
    const clients = s.facts.filter((f) => f.kind === "supabase.client").map((f) => f.data);
    expect(clients).toEqual([
      { file: "src/lib/publishable.ts", keyKind: "publishable", keyEvidence: "literal-prefix" },
      { file: "src/lib/supabase.ts", keyKind: "anon", keyEvidence: "env-name" },
    ]);
  });
  it("Array.from and Buffer.from are not table access", () => {
    expect(get().facts.filter((f) => f.id.includes("src/uploads.ts") && f.kind === "supabase.table-access")).toEqual([]);
  });
});

fixture("03-next-boundaries", (get) => {
  it("flags the service_role client imported into a client component, and the secret one shared by both sides", () => {
    const key = get().findings.filter((f) => f.ruleId === "SB-KEY-BROWSER");
    expect(key.map((f) => [f.id, f.status, f.confidence])).toEqual([
      ["SB-KEY-BROWSER:lib/leaky-admin.ts:module:createClient#1", "fail", "high"],
      ["SB-KEY-BROWSER:lib/shared-secret.ts:module:createClient#1", "warn", "medium"],
    ]);
  });
  it("does not flag service_role in server-only code or in a server action", () => {
    const ids = get().findings.map((f) => f.id).join("\n");
    expect(ids).not.toContain("admin-server");
    expect(ids).not.toContain("actions.ts");
  });
});

fixture("04-supabase-migrations", (get) => {
  it("reads every RLS state from the migrations", () => {
    const rls = Object.fromEntries(get().facts.filter((f) => f.kind === "supabase.table").map((f) => [f.id.slice("supabase.table:".length), (f.data as { rls: unknown }).rls]));
    const st = (enabled: string, policyCount: number | null) => ({ enabled, policyCount, source: "migrations" });
    expect(rls).toEqual({
      "public.Mixed Case": st("yes", 0),
      "public.audit_log": st("yes", 0), // enabled, no policies: deny all
      "public.dynamic_t": st("unknown", null), // DO block with dynamic SQL
      "public.legacy": st("no", 0),
      "public.notes": st("undeclared", 0), // a comment and a string mentioning RLS don't count
      "public.order_totals": st("unknown", null), // a view
      "public.orders": st("yes", 2), // three policies created, one dropped
      "public.posts": st("no", 1), // policies while RLS is off
      "public.renamed": st("yes", 0), // follows ALTER TABLE … RENAME TO
    });
  });
});

fixture("05-edge-functions", (get) => {
  it("finds the functions, links the callers, and does not flag service_role inside an edge function", () => {
    const s = get();
    expect(s.facts.filter((f) => f.kind === "supabase.edge-function").map((f) => f.id)).toEqual(["supabase.edge-function:create-checkout", "supabase.edge-function:send-email"]);
    expect(s.findings).toEqual([]);
    expect(s.facts.find((f) => f.id === "supabase.client:supabase/functions/create-checkout/index.ts:module:createClient#1")?.data).toMatchObject({ keyKind: "service_role" });
  });
});
