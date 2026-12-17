// The lower-memory analysis (D-32, docs/architecture.md §24.4.1): each file's syntax tree is dropped once its facts
// are taken, and the Supabase pass parses again, one file at a time, only the files it needs. Nothing in the result
// changes. These tests count the parses, break the second parse on purpose, follow a key constant into a file the
// first passes skip, and check that the prefilter and pass 2 read the same calls.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { analyse, type SourceInputs } from "../src/core/analyse/analyse.ts";
import { blobId } from "../src/core/analyse/content.ts";
import { NO_OUTSIDE, type Gathered } from "../src/core/analyse/gather.ts";
import { factsOf } from "../src/core/analyse/file-facts.ts";
import { SUPABASE_CALLS } from "../src/core/analyse/supabase-clients.ts";
import { ts as realTs } from "ts-morph";
import { FIXTURES, readTree } from "./helpers/repo.ts";

// Every parse goes through src/core/ts.ts: count them by path, and make a chosen one fail.
const h = vi.hoisted(() => ({
  parses: new Map<string, number>(),
  /** For the nth parse of a path: throw a RangeError, give a tree with errors, or parse as usual. */
  fail: null as null | ((path: string, n: number) => "throw" | "broken" | null),
  /** false: every source file looks as if pass 2 might find something in it (the prefilter off). */
  prefilter: true,
}));
vi.mock("../src/core/ts.ts", async (orig) => {
  const m = await orig<typeof import("../src/core/ts.ts")>();
  const create = m.ts.createSourceFile;
  const counted = (fileName: string, text: string, ...rest: unknown[]) => {
    const n = (h.parses.get(fileName) ?? 0) + 1;
    h.parses.set(fileName, n);
    const f = h.fail?.(fileName, n);
    if (f === "throw") throw new RangeError("Maximum call stack size exceeded");
    return (create as (...a: unknown[]) => unknown)(fileName, f === "broken" ? text + "\n)(" : text, ...rest);
  };
  return { ts: new Proxy(m.ts, { get: (t, k) => (k === "createSourceFile" ? counted : Reflect.get(t, k)) }) };
});
vi.mock("../src/core/analyse/file-facts.ts", async (orig) => {
  const m = await orig<typeof import("../src/core/analyse/file-facts.ts")>();
  return {
    ...m,
    factsOf: (...a: Parameters<typeof m.factsOf>) => {
      const r = m.factsOf(...a);
      return h.prefilter || !r.supabase ? r : { ...r, supabase: { creates: true, calls: true } };
    },
  };
});

beforeEach(() => {
  h.parses.clear();
  h.fail = null;
  h.prefilter = true;
});

const enc = new TextEncoder();
function gathered(files: Record<string, string | Uint8Array>): Gathered {
  const list = Object.entries(files).map(([path, s]) => {
    const bytes = typeof s === "string" ? enc.encode(s) : s;
    return { path, size: bytes.length, bytes, blobId: blobId(bytes) };
  });
  return { files: list.sort((a, b) => (a.path < b.path ? -1 : 1)), skipped: [], dirty: false, outside: NO_OUTSIDE };
}
const SOURCE: SourceInputs = {
  repoId: null, repoName: "lean/test", mode: "commit", commitSha: "0".repeat(40), baseCommitSha: null, includesUntracked: false,
  scope: ".", scannedAt: "2026-12-17T00:00:00.000Z", config: { maxFileBytes: 1 << 20, maxFiles: 10_000, maxTotalBytes: 1 << 28, largeFileLines: 1000 },
};
const json = (files: Record<string, string | Uint8Array>) => JSON.stringify(analyse(gathered(files), SOURCE), null, 2);

const PKG = JSON.stringify({ name: "app", dependencies: { "@supabase/supabase-js": "2.0.0" } });
/** One file for each role a file can have in the Supabase pass. */
const ROLES: Record<string, string> = {
  "package.json": PKG,
  "src/plain.ts": `import { tool } from "../scripts/tool";\nexport const x = tool();\n`,
  "scripts/tool.ts": `export function tool() { return 1; }\n`, // tooling, reached from the app: parsed in the second round
  "src/arrays.ts": `export const a = Array.from([1, 2]);\n`, // a .from call: pass 2 must look
  "src/keys.ts": `export const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;\n`, // no calls; its constant is followed
  "src/unused-keys.ts": `export const OTHER = process.env.SOMETHING;\n`,
  "src/client.ts": `import { createClient } from "@supabase/supabase-js";\nimport { KEY } from "./keys";\nexport const sb = createClient("https://x.supabase.co", KEY);\n`,
  "src/both.ts": `export const ANON = process.env.SUPABASE_ANON_KEY!;\nexport const ping = (c: any) => c.rpc("ping");\n`,
  "src/client2.ts": `import { createClient } from "@supabase/supabase-js";\nimport { ANON } from "./both";\nexport const sb2 = createClient("https://x.supabase.co", ANON);\n`,
  "src/queries.ts": `import { sb } from "./client";\nexport const q = () => sb.from("todos").select("*");\n`,
  "src/edge.ts": `import { sb2 } from "./client2";\nexport const go = () => sb2.functions.invoke("hello");\n`,
  "test/q.test.ts": `import { sb } from "../src/client";\nsb.from("todos").select();\n`, // a test: not the app's code
};

describe("each step parses only the files it should (D-32)", () => {
  it("every code file once; again only a client file, a file with a call pass 2 reads, or a key constant's file", () => {
    json(ROLES);
    expect(Object.fromEntries([...h.parses].sort())).toEqual({
      "scripts/tool.ts": 1,
      "src/arrays.ts": 2,
      "src/both.ts": 2, // a key constant's file with a call: parsed again once, for both
      "src/client.ts": 2,
      "src/client2.ts": 2,
      "src/edge.ts": 2,
      "src/keys.ts": 2,
      "src/plain.ts": 1,
      "src/queries.ts": 2,
      "src/unused-keys.ts": 1,
      "test/q.test.ts": 1,
    });
  });

  it("a repository without Supabase parses each file once", () => {
    json({ "package.json": JSON.stringify({ name: "x" }), "a.ts": `import { b } from "./b";\nexport const a = b + 1;\n`, "b.ts": `export const b = 1;\n` });
    expect(Object.fromEntries(h.parses)).toEqual({ "a.ts": 1, "b.ts": 1 });
  });
});

describe("following a key constant into a file that has no calls (D-32)", () => {
  it("reads the constant's environment variable, as when every tree was kept", () => {
    const snap = JSON.parse(json(ROLES));
    const clients = snap.facts.filter((f: { kind: string }) => f.kind === "supabase.client").map((f: { data: unknown }) => f.data);
    expect(clients).toEqual([
      { file: "src/client.ts", keyKind: "service_role", keyEvidence: "env-name" },
      { file: "src/client2.ts", keyKind: "anon", keyEvidence: "env-name" },
    ]);
    expect(h.parses.get("src/keys.ts")).toBe(2);
    // The service-role key is read from a server-only variable: no browser finding without a browser file.
    expect(snap.findings.filter((f: { ruleId: string }) => f.ruleId === "SB-KEY-BROWSER")).toEqual([]);
  });

  it("a constant in a file outside the app's code (a test) is not followed, as before", () => {
    const snap = JSON.parse(json({
      "package.json": PKG,
      "src/client.ts": `import { createClient } from "@supabase/supabase-js";\nimport { KEY } from "../test/keys";\nexport const sb = createClient("u", KEY);\n`,
      "test/keys.ts": `export const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;\n`,
    }));
    expect(snap.facts.find((f: { kind: string }) => f.kind === "supabase.client").data).toEqual({ file: "src/client.ts", keyKind: "unknown", keyEvidence: "unknown" });
    expect(h.parses.get("test/keys.ts")).toBe(1);
  });
});

describe("a second parse that fails (D-32): the file is reported unparsed, never a crash or a silent gap", () => {
  const cases: [string, string][] = [
    ["a file that creates a client", "src/client.ts"],
    ["a file with a call pass 2 reads", "src/queries.ts"],
    ["a key constant's file", "src/keys.ts"],
  ];
  for (const [what, path] of cases) {
    for (const how of ["throw", "broken"] as const) {
      it(`${what}: ${how === "throw" ? "a RangeError" : "a tree with errors"}`, () => {
        h.fail = (p, n) => (p === path && n === 2 ? how : null);
        const snap = JSON.parse(json(ROLES));
        expect(h.parses.get(path)).toBe(2);
        expect(snap.inventory.find((f: { path: string }) => f.path === path).status).toBe("unparsed");
        const unparsed = snap.limitations.find((l: { kind: string }) => l.kind === "unparsed");
        expect(unparsed?.examples).toContain(path);
      });
    }
  }

  it("a first parse that fails is unchanged: unparsed, and never parsed again", () => {
    h.fail = (p) => (p === "src/queries.ts" ? "throw" : null);
    const snap = JSON.parse(json(ROLES));
    expect(h.parses.get("src/queries.ts")).toBe(1);
    expect(snap.inventory.find((f: { path: string }) => f.path === "src/queries.ts").status).toBe("unparsed");
  });

  it("any other error from the parser is not swallowed", () => {
    h.fail = (p, n) => {
      if (p === "src/client.ts" && n === 2) throw new TypeError("not a stack overflow");
      return null;
    };
    expect(() => json(ROLES)).toThrow(TypeError);
  });
});

describe("one list of the Supabase calls pass 2 reads (D-32)", () => {
  const facts = (code: string) => factsOf({ path: "src/a.ts", category: "source" }, realTs.createSourceFile("src/a.ts", code, realTs.ScriptTarget.Latest, true), { isSupabaseWorkspacePackage: () => false });

  it("the prefilter sees a call of each method pass 2 reads, and nothing else", () => {
    for (const m of SUPABASE_CALLS) expect(facts(`x.${m}("a");`).supabase, m).toEqual({ creates: false, calls: true });
    expect(facts(`x.select("a"); from("a"); x.fromAsync("a");`).supabase).toEqual({ creates: false, calls: false });
  });

  it("each method's call, alone in a file, is reported", () => {
    const snap = JSON.parse(json(ROLES));
    const kinds = new Set(snap.relationships.filter((r: { from: { path: string } }) => r.from.path !== "test/q.test.ts").map((r: { kind: string }) => r.kind));
    expect([...kinds].sort()).toEqual(["accesses-table", "calls-rpc", "imports", "invokes-function"]);
  });

  // The prefilter only saves work: with it off, every source file goes through pass 2, and nothing may change.
  const fixtureTrees = (): [string, Record<string, Uint8Array>][] => {
    const out: [string, Record<string, Uint8Array>][] = [];
    for (const name of readdirSync(FIXTURES).sort()) {
      for (const sub of ["files", "v1", "v2"]) {
        try {
          out.push([`${name}/${sub}`, readTree(join(FIXTURES, name, sub))]);
        } catch {
          // no such folder in this fixture
        }
      }
    }
    return out;
  };
  it("the snapshot is the same with the prefilter off, on every fixture and on the roles above", () => {
    const trees = [...fixtureTrees(), ["roles", ROLES] as [string, Record<string, string | Uint8Array>]];
    expect(trees.length).toBeGreaterThan(7);
    for (const [name, files] of trees) {
      h.prefilter = true;
      const on = json(files);
      h.prefilter = false;
      expect(json(files), name).toBe(on);
    }
  });
});
