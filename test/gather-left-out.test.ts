// Leaving out folders (docs/architecture.md §24.6, D-24): the visitor's unticked folders become `leftOut`. Their files
// are not in the inventory, not read and not outside files; they are counted under the existing `excluded`
// limitation with the folders named first, while each keeps its real path, so a left-out migration makes RLS unknown
// (Codex SR-2); `configHash` changes only when the list isn't empty, so every golden and saved scan keeps its hash; the
// comparison's reason, from the snapshots alone, says folders were left out when either side did (Codex SR-6).
// Through the browser's GitHub source against the offline fake GitHub; no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scan } from "../src/node/scan.ts";
import { collectLimitations, leftOutShown } from "../src/core/analyse/limitations.ts";
import { LEFT_OUT_MAX, leftOutFolder, normaliseLeftOut, type GatherOptions } from "../src/core/analyse/gather.ts";
import { compareSnapshots, compatibilityOf } from "../src/core/compare/compare.ts";
import { scanGitHub, type GitHubError } from "../src/web/app/github.ts";
import { FakeGitHub } from "./helpers/fake-github.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const NOW = new Date("2026-12-17T12:00:00.000Z");
let repo: Repo;
let sha: string;

beforeAll(() => {
  repo = makeRepo({
    "package.json": '{"name":"small","devDependencies":{"vite":"7.0.0"}}\n',
    "src/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
    "src/b.ts": "export const b = 1;\n",
    "docs/readme.md": "# small\n",
    "docs/arch/one.md": "# one\n",
    "docs/arch/two.md": "# two\n",
    "assets/logo.svg": "<svg/>\n",
    "supabase/migrations/0001_init.sql": "create table t (id int);\n",
  });
  sha = repo.commit("init");
});
afterAll(() => repo.cleanup());

const scanned = (leftOut: string[] = [], scope?: string, config?: { maxFiles: number }) => {
  const gh = new FakeGitHub(repo.dir, { name: "repo" });
  return scanGitHub({ owner: "owner", repo: "repo", ref: sha, token: "t", fetch: gh.fetch, now: () => NOW, leftOut, scope, config }).then((r) => ({ ...r, gh }));
};

describe("the rule (gather.ts)", () => {
  const opts = (leftOut: string[]): GatherOptions => ({ scope: ".", excludePrefixes: [".undergit/"], leftOut, maxFileBytes: 1, maxFiles: 1, maxTotalBytes: 1 });

  it("names the left-out folder a path is under, or null", () => {
    expect(leftOutFolder("docs/arch/one.md", opts(["docs/"]))).toBe("docs/");
    expect(leftOutFolder("docs/arch/one.md", opts(["docs/arch/"]))).toBe("docs/arch/");
    expect(leftOutFolder("docsx/a.md", opts(["docs/"]))).toBeNull();
    expect(leftOutFolder("src/a.ts", opts([]))).toBeNull();
  });

  it("takes at most 10 folders, each a folder path ending in /, sorted and without repeats", () => {
    expect(normaliseLeftOut(["docs/", "assets/", "docs/"])).toEqual(["assets/", "docs/"]);
    expect(LEFT_OUT_MAX).toBe(10);
    expect(() => normaliseLeftOut(Array.from({ length: 11 }, (_, i) => `f${i}/`))).toThrow();
    for (const bad of ["docs", "/docs/", "../docs/", "a/../b/", "./", "a//b/", "", "a\\b/"]) expect(() => normaliseLeftOut([bad]), bad).toThrow();
  });

  it("lists the left-out folders first among the excluded examples, then the rest sorted", () => {
    const items = [
      ...Array.from({ length: 12 }, (_, i) => ({ kind: "excluded" as const, example: `a${String(i).padStart(2, "0")}` })),
      { kind: "excluded" as const, example: "zz/" },
      { kind: "excluded" as const, example: "zz/" },
    ];
    const [ex] = collectLimitations(items, ["zz/"]);
    expect(ex).toEqual({ kind: "excluded", count: 14, examples: ["zz/", "a00", "a01", "a02", "a03", "a04", "a05", "a06", "a07", "a08"] });
    // Without left-out folders, exactly as before: sorted.
    expect(collectLimitations(items)[0]!.examples[0]).toBe("a00");
  });
});

describe("a scan that leaves out folders", () => {
  it("leaves nothing out, and keeps the command line's snapshot and hash, when the list is empty", async () => {
    const r = await scanned([]);
    const cli = scan({ dir: repo.dir, commit: sha, now: NOW });
    expect(JSON.stringify(r.snapshot)).toBe(JSON.stringify({ ...cli, source: { ...cli.source, repoName: "repo" } }));
  });

  it("drops their files from the inventory, fetches none of them, and counts them under excluded with the folders first", async () => {
    const full = await scanned([]);
    const r = await scanned(["docs/", "assets/"]);
    const paths = r.snapshot.inventory.map((f) => f.path);
    expect(paths).toEqual(["package.json", "src/a.ts", "src/b.ts", "supabase/migrations/0001_init.sql"]);
    expect(r.gh.count("blob")).toBe(full.gh.count("blob") - 4);
    expect(r.snapshot.limitations.find((l) => l.kind === "excluded")).toEqual({ kind: "excluded", count: 4, examples: ["assets/", "docs/"] });
    expect(r.snapshot.source.configHash).not.toBe(full.snapshot.source.configHash);
    // The same list in another order is the same scan.
    expect((await scanned(["assets/", "docs/"])).snapshot.source.configHash).toBe(r.snapshot.source.configHash);
  });

  it("doesn't read a left-out folder's files as outside files of a scoped scan", async () => {
    const all = await scanned([], "src");
    const r = await scanned(["supabase/"], "src");
    expect(all.gh.requests.some((q) => q.path.includes(repo.git("rev-parse", `${sha}:supabase/migrations/0001_init.sql`)))).toBe(true);
    expect(r.gh.requests.some((q) => q.path.includes(repo.git("rev-parse", `${sha}:supabase/migrations/0001_init.sql`)))).toBe(false);
    // Outside the scope, so not listed as excluded either: only the scope's own files are counted.
    expect(r.snapshot.limitations.find((l) => l.kind === "excluded")).toBeUndefined();
  });

  it("refuses more than 10 folders, or one that isn't a folder path, before any request", async () => {
    for (const bad of [Array.from({ length: 11 }, (_, i) => `f${i}/`), ["docs"], ["../x/"]]) {
      const gh = new FakeGitHub(repo.dir, { name: "repo" });
      const err = await scanGitHub({ owner: "owner", repo: "repo", ref: sha, token: "t", fetch: gh.fetch, leftOut: bad }).catch((e: GitHubError) => e);
      expect((err as GitHubError).kind).toBe("input");
      expect(gh.requests).toHaveLength(0);
    }
  });
});

describe("the comparison (Codex SR-6: from the snapshots alone, so a downloaded and reloaded one works too)", () => {
  it("names the left-out folders as the only excluded examples ending in /", async () => {
    expect(leftOutShown((await scanned(["docs/", "assets/"])).snapshot.limitations)).toEqual(["assets/", "docs/"]);
    expect(leftOutShown((await scanned([])).snapshot.limitations)).toEqual([]);
  });

  it("gives a generic reason that is always true when either side left out folders, and the old wording otherwise", async () => {
    const docs = (await scanned(["docs/"])).snapshot;
    const full = (await scanned([])).snapshot;
    const generic = "Different scan options (folders left out, size limits or untracked files).";
    const reloaded = JSON.parse(JSON.stringify(docs)) as typeof docs; // as a downloaded file loaded back
    expect(compatibilityOf(reloaded, full)).toEqual({ level: "amber", reasons: [generic] });
    expect(compareSnapshots(full, reloaded).compatibility).toEqual({ level: "amber", reasons: [generic] });
    expect(compatibilityOf(docs, (await scanned(["docs/"])).snapshot)).toEqual({ level: "green", reasons: [] });
    // The same folders, and another option changed as well.
    expect(compatibilityOf(docs, (await scanned(["docs/"], undefined, { maxFiles: 50 })).snapshot).reasons).toEqual([generic]);
    // Nothing in either snapshot says which option differs: the reason names none (Codex SR-6, round 2).
    expect(compatibilityOf(full, (await scanned([], undefined, { maxFiles: 50 })).snapshot).reasons).toEqual(["Different scan options."]);
  });

  it("names no option when the difference leaves no trace: a left-out folder absent from the commit, or outside the scope", async () => {
    const full = (await scanned([])).snapshot;
    const absent = JSON.parse(JSON.stringify((await scanned(["nowhere/"])).snapshot)) as typeof full; // reloaded
    expect(absent.limitations.find((l) => l.kind === "excluded")).toBeUndefined();
    expect(compatibilityOf(full, absent)).toEqual({ level: "amber", reasons: ["Different scan options."] });
    const scoped = (await scanned([], "src")).snapshot;
    const scopedOut = JSON.parse(JSON.stringify((await scanned(["docs/"], "src")).snapshot)) as typeof full;
    expect(compatibilityOf(scoped, scopedOut)).toEqual({ level: "amber", reasons: ["Different scan options."] });
  });
});

describe("left-out migrations never change a security finding (Codex SR-2): RLS becomes unknown", () => {
  const CLIENT = 'import { createClient } from "@supabase/supabase-js";\nconst s = createClient("u", "k");\n';
  const tables = (snap: { facts: { kind: string; data: unknown }[] }) =>
    Object.fromEntries(snap.facts.filter((f) => f.kind === "supabase.table").map((f) => {
      const d = f.data as { name: string; rls: { enabled: string } };
      return [d.name, d.rls.enabled];
    }));
  const scanOf = async (files: Record<string, string>, leftOut: string[], scope?: string) => {
    const r = makeRepo({ "package.json": '{"name":"app","dependencies":{"@supabase/supabase-js":"2.0.0"}}\n', ...files });
    try {
      const head = r.commit("x");
      const gh = new FakeGitHub(r.dir, { name: "repo" });
      return (await scanGitHub({ owner: "owner", repo: "repo", ref: head, token: "t", fetch: gh.fetch, now: () => NOW, leftOut, scope })).snapshot;
    } finally {
      r.cleanup();
    }
  };

  it("a migration that enables RLS, left out", async () => {
    const files = {
      "src/db.ts": `${CLIENT}export const q = () => s.from("invoices").select();\n`,
      "supabase/migrations/0001_init.sql": "create table public.invoices (id int);\n",
      "supabase/migrations/0002_rls.sql": "alter table public.invoices enable row level security;\n",
    };
    expect(tables(await scanOf(files, []))).toEqual({ invoices: "yes" });
    expect(tables(await scanOf(files, ["supabase/"]))).toEqual({ invoices: "unknown" });
    // Outside the scope of a scoped scan too, without fetching it.
    expect(tables(await scanOf(files, ["supabase/"], "src"))).toEqual({ invoices: "unknown" });
  });

  it("a migration that disables RLS, left out: unknown, and no finding says it is off", async () => {
    const files = {
      "src/db.ts": `${CLIENT}export const q = () => s.from("invoices").select();\n`,
      "supabase/migrations/0001_init.sql": "create table public.invoices (id int);\nalter table public.invoices enable row level security;\n",
      "supabase/migrations/0002_off.sql": "alter table public.invoices disable row level security;\n",
    };
    const full = await scanOf(files, []);
    expect(tables(full)).toEqual({ invoices: "no" });
    const left = await scanOf(files, ["supabase/"]);
    expect(tables(left)).toEqual({ invoices: "unknown" });
    for (const f of left.findings) expect(f.status, f.title).not.toBe("pass");
  });

  it("separate Supabase projects: only the left-out project's tables become unknown", async () => {
    const files = {
      "apps/a/src/db.ts": `${CLIENT}export const q = () => s.from("orders").select();\n`,
      "apps/a/supabase/migrations/0001_init.sql": "create table public.orders (id int);\nalter table public.orders enable row level security;\n",
      "apps/b/src/db.ts": `${CLIENT}export const q = () => s.from("events").select();\n`,
      "apps/b/supabase/migrations/0001_init.sql": "create table public.events (id int);\nalter table public.events disable row level security;\n",
    };
    const full = tables(await scanOf(files, []));
    expect(full).toEqual({ orders: "yes", events: "no" });
    expect(tables(await scanOf(files, ["apps/b/supabase/"]))).toEqual({ orders: "yes", events: "unknown" });
  });
});

describe("left-out files still exist (Codex SR-15): only their contents are unavailable", () => {
  it("an import of a left-out file, or a call to a left-out edge function, is never unresolved; a missing target still is", async () => {
    const r = makeRepo({
      "package.json": '{"name":"app","dependencies":{"@supabase/supabase-js":"2.0.0"}}\n',
      "app/main.ts": [
        'import { createClient } from "@supabase/supabase-js";',
        'import { c } from "../shared/client.ts";',
        'import { m } from "../shared/missing.ts";',
        'import { h } from "./local/helper.ts";',
        'const s = createClient("u", "k");',
        'export const go = () => [c, m, h, s.functions.invoke("invoice"), s.functions.invoke("nope")];',
        "",
      ].join("\n"),
      "app/local/helper.ts": "export const h = 1;\n",
      "shared/client.ts": "export const c = 1;\n",
      "supabase/functions/invoice/index.ts": "export default 1;\n",
    });
    try {
      const head = r.commit("x");
      const scanWith = async (leftOut: string[], scope: string) => {
        const gh = new FakeGitHub(r.dir, { name: "repo" });
        return (await scanGitHub({ owner: "owner", repo: "repo", ref: head, token: "t", fetch: gh.fetch, now: () => NOW, leftOut, scope })).snapshot;
      };
      const unresolved = (snap: Awaited<ReturnType<typeof scanWith>>) => snap.relationships.filter((x) => x.certainty === "unresolved").map((x) => x.id).sort();
      // Scoped to app/: the left-out files are outside the scope.
      const full = await scanWith([], "app");
      const left = await scanWith(["shared/", "supabase/functions/"], "app");
      expect(unresolved(full).length).toBe(2);
      expect(unresolved(full).some((id) => id.includes("missing"))).toBe(true);
      expect(unresolved(full).some((id) => id.includes("nope"))).toBe(true);
      expect(unresolved(left)).toEqual(unresolved(full));
      // Inside the scope too: app/local/ left out of a whole-repository scan.
      const whole = await scanWith([], ".");
      const inScope = await scanWith(["app/local/", "shared/", "supabase/"], ".");
      expect(unresolved(inScope)).toEqual(unresolved(whole));
      expect(inScope.inventory.map((f) => f.path)).toEqual(["app/main.ts", "package.json"]);
    } finally {
      r.cleanup();
    }
  });
});
