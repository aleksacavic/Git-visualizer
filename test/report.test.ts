// Phase 4: report.html and compare.html (spec §7). The P0 here is escaping: repository text must never become markup,
// script or a URL (AGENTS.md). Also: self-contained (nothing fetched), deterministic, within its size budget.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../src/analyse/scan.ts";
import { compareSnapshots } from "../src/compare/compare.ts";
import { renderReport } from "../src/report/report.ts";
import { renderCompare } from "../src/report/compare-page.ts";
import { escapeText, html } from "../src/report/html.ts";
import { buildMap, folderOf, renderMap } from "../src/report/map.ts";
import { rlsLabel } from "../src/report/labels.ts";
import { main } from "../src/cli.ts";
import type { Snapshot } from "../src/schema.ts";
import { FIXTURES, makeRepo, readTree, tempDir, type Repo } from "./helpers/repo.ts";

const P = `"><img src=x onerror=alert(1)><script>alert(2)</script>'\``;

// Every element the two pages are built from. Anything else in the output came from somewhere it shouldn't.
const TAGS = new Set(["html", "head", "meta", "title", "script", "style", "body", "header", "div", "span", "nav", "a", "button", "main",
  "p", "h1", "h2", "h3", "h4", "section", "details", "summary", "ul", "li", "code", "strong", "table", "thead", "tbody", "tr", "th",
  "td", "svg", "rect", "text", "g", "path", "defs", "marker", "br", "dl", "dt", "dd", "footer"]);

function markupOf(page: string) {
  const inline = [...page.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)];
  const rest = page.replace(/<(script|style)>[\s\S]*?<\/\1>/g, "<$1></$1>");
  const tags = new Set([...rest.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9-]*)/g)].map((m) => m[1]!.toLowerCase()));
  return { inline, rest, tags };
}

function expectSafe(page: string) {
  const { inline, rest, tags } = markupOf(page);
  for (const t of tags) expect(TAGS.has(t), `unexpected element <${t}>`).toBe(true);
  expect(inline.map((m) => m[1])).toEqual(["script", "style", "script"]);
  // Attribute names of every tag (quoted values, which hold escaped text, set aside): no event handler, no URL.
  for (const tag of rest.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const names = [...tag[0].replace(/"[^"]*"/g, '""').matchAll(/\s([^\s=>]+)=/g)].map((m) => m[1]!.toLowerCase());
    for (const n of names) expect(n, `attribute ${n} in ${tag[0].slice(0, 80)}`).toMatch(/^(lang|charset|http-equiv|content|name|class|id|href|role|aria-[a-z]+|type|data-theme-choice|viewbox|preserveaspectratio|x|y|width|height|rx|d|marker-end|text-anchor|refx|refy|markerwidth|markerheight|orient)$/);
  }
  for (const m of rest.matchAll(/\shref="([^"]*)"/g)) expect(m[1]).toMatch(/^#[a-z]+$/);
  for (const m of rest.matchAll(/url\(([^)]*)\)/g)) expect(m[1]).toMatch(/^#gv-arrow-[a-z]+$/);
  expect(page).not.toMatch(/https?:\/\//);
  // The CSP allows nothing to load, and only our own inline script and style, by hash.
  const csp = (/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)?.[1] ?? "").replace(/&#39;/g, "'");
  const hash = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain(`script-src ${hash(inline[0]![2]!)} ${hash(inline[2]![2]!)}`);
  expect(csp).toContain(`style-src ${hash(inline[1]![2]!)}`);
  expect(csp).not.toContain("unsafe");
}

describe("html", () => {
  it("escapes every interpolated value, and only those", () => {
    expect(escapeText(P)).not.toMatch(/[<>"'`]/);
    expect(html`<p title="${P}">${P}</p>`.text).toBe(`<p title="${escapeText(P)}">${escapeText(P)}</p>`);
    expect(html`<ul>${["<a>", html`<li>x</li>`]}</ul>`.text).toBe("<ul>&#60;a&#62;<li>x</li></ul>");
    // Something parsed from JSON can't pass for markup: only `html` and `trusted` make it.
    expect(html`${JSON.parse(`{"text":"<b>x</b>"}`)}`.text).toBe("[object Object]");
  });
});

describe("report.html and compare.html", () => {
  let repo: Repo;
  let a: Snapshot, b: Snapshot;
  beforeAll(() => {
    repo = makeRepo({
      "package.json": JSON.stringify({ name: "x", dependencies: { "@supabase/supabase-js": "2.50.0", react: "19.2.0", [P]: P } }),
      "src/main.ts": `import "./<script>alert(1).ts";\nexport {};\n`,
      "src/<script>alert(1).ts": `import { createClient } from "@supabase/supabase-js";\nconst sb = createClient("u", "k");\nexport const go = () => sb.from(${JSON.stringify(P)}).select();\n`,
      [`src/${P.replace(/\//g, "_")}.ts`]: "export {};\n",
      "supabase/migrations/1_init.sql": `create table "a<img src=x>" (id int);\n`,
      "test/<b>.test.ts": "export {};\n",
      "vite.config.ts": "export default {};\n",
    });
    const first = repo.commit("a");
    repo.write({ "src/new<i>.ts": "export {};\n" });
    const second = repo.commit("b");
    a = scan({ dir: repo.dir, commit: first });
    b = scan({ dir: repo.dir, commit: second });
    // Text fields the scan above doesn't fill with markup, filled by hand (rendering doesn't validate).
    b.source.repoName = P;
    b.findings.push({ id: `X:${P}`, ruleId: P, status: "fail", confidence: "high", title: P, refs: [{ type: "file", path: P }, { type: "fact", id: P }], relationshipIds: [], evidence: [{ file: P, line: 1 }], unknowns: [P] });
    b.limitations.push({ kind: "excluded", count: 1, examples: [P] });
    b.facts.push({ id: `f:${P}`, kind: "supabase.edge-function", data: { name: P, path: `supabase/functions/${P.replace(/\//g, "_")}` }, evidence: [] });
    b.facts.push({ id: `g:${P}`, kind: "deploy.ci", data: { provider: P, path: P }, evidence: [] });
  });
  afterAll(() => repo.cleanup());

  it("escapes repository text everywhere in the report", () => {
    const page = renderReport(b);
    expectSafe(page);
    expect(page).toContain(escapeText(P));
    expect(page).toContain("src/&#60;script&#62;alert(1).ts");
  });

  it("escapes repository text everywhere in the comparison", () => {
    const page = renderCompare(compareSnapshots(a, b));
    expectSafe(page);
    expect(page).toContain(escapeText(P));
  });

  it("is the same for the same snapshot, and within the size budget", () => {
    expect(renderReport(a)).toBe(renderReport(structuredClone(a)));
    expect(Buffer.byteLength(renderReport(a))).toBeLessThan(500_000);
  });

  it("the hostile fixture renders safely", () => {
    // Fixture 08's markup file name (as a .js file, so the report lists it), in a repository of its own (the full fixture is tested in fixture-08-hostile).
    const r = makeRepo({ [`src/"><img src=x onerror=alert(1)>.js`]: "export {};\n", "package.json": "{}" });
    try {
      const page = renderReport(scan({ dir: r.dir, commit: r.commit("x") }));
      expectSafe(page);
      expect(page).toContain("src/&#34;&#62;&#60;img src=x onerror=alert(1)&#62;.js"); // in "JS files left"
    } finally {
      r.cleanup();
    }
  });
});

describe("the layered map", () => {
  it("draws folders two levels deep, and each edge function as its own folder", () => {
    expect(folderOf("src/components/ui/Button.tsx")).toBe("src/components");
    expect(folderOf("main.ts")).toBe("(top level)");
    expect(folderOf("apps/web/supabase/functions/pay/lib/x.ts")).toBe("apps/web/supabase/functions/pay");
  });

  it("counts imports and calls between tiers, and draws nothing inside one", () => {
    const repo = makeRepo(readTree(join(FIXTURES, "03-next-boundaries", "files")));
    try {
      const s = scan({ dir: repo.dir, commit: repo.commit("x") });
      const m = buildMap(s);
      const edge = (from: string, to: string, kind: string) => m.edges.find((e) => e.from === from && e.to === to && e.kind === kind)?.count;
      expect(edge("server:app", "supabase:supabase.table:public.invoices", "data")).toBe(2);
      expect(edge("browser:app", "supabase:supabase.table:public.profiles", "data")).toBe(1);
      expect(m.edges.every((e) => m.nodes.find((n) => n.id === e.from)!.tier !== m.nodes.find((n) => n.id === e.to)!.tier || e.kind !== "imports")).toBe(true);
      expect(renderMap(m).text).toContain("No RLS in migrations");
    } finally {
      repo.cleanup();
    }
  });

  it("folds the quieter folders of a busy tier into one box", () => {
    const files: Record<string, string> = { "package.json": JSON.stringify({ dependencies: { vite: "7.0.0" } }) };
    for (let i = 0; i < 14; i++) files[`src/f${String(i).padStart(2, "0")}/x.ts`] = "export {};\n";
    const repo = makeRepo(files);
    try {
      const m = buildMap(scan({ dir: repo.dir, commit: repo.commit("x") }));
      const browser = m.nodes.filter((n) => n.tier === "browser");
      expect(browser).toHaveLength(9);
      expect(browser.at(-1)!.label).toBe("6 more folders");
    } finally {
      repo.cleanup();
    }
  });
});

describe("labels", () => {
  it("gives the five RLS display states of spec §3.3", () => {
    const l = (enabled: "yes" | "no" | "undeclared" | "unknown", policyCount: number | null) => rlsLabel({ enabled, policyCount, source: "migrations" }).text;
    expect([l("yes", 2), l("yes", 0), l("no", 0), l("undeclared", null), l("unknown", null)]).toEqual([
      "Protected by policies", "Enabled, no policies (deny all)", "RLS off", "No RLS in migrations", "Unknown",
    ]);
  });
});

describe("the CLI writes the pages", () => {
  it("scan writes report.html beside the snapshot, compare writes compare.html", () => {
    const repo = makeRepo(readTree(join(FIXTURES, "07-two-versions", "v1")));
    const out = tempDir("gitviz-out-");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const v1 = repo.commit("v1");
      const v2 = repo.replaceAndCommit(readTree(join(FIXTURES, "07-two-versions", "v2")), "v2");
      expect(main(["scan", repo.dir, "--out", join(out, "s")])).toBe(0);
      expect(readFileSync(join(out, "s", "report.html"), "utf8")).toMatch(/^<!DOCTYPE html>/);
      expect(main(["compare", v1, v2, "--repo", repo.dir, "--out", join(out, "c")])).toBe(0);
      expect(existsSync(join(out, "c", "compare.html"))).toBe(true);
      expect(log.mock.calls.join("\n")).toContain("report.html");
    } finally {
      log.mockRestore();
      repo.cleanup();
    }
  });
});

describe("gitviz open", () => {
  const run = (...args: string[]) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return { code: main(args), out: log.mock.calls.join("\n"), err: err.mock.calls.join("\n") };
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  };

  it("finds the newest page under .gitviz, or the one in a folder", () => {
    const repo = makeRepo({ "a.ts": "export {};\n" });
    try {
      repo.commit("x");
      expect(run("scan", repo.dir, "--out", join(repo.dir, ".gitviz", "one")).code).toBe(0);
      const r = run("open", repo.dir, "--print");
      expect(r.code).toBe(0);
      expect(r.out).toBe(join(repo.dir, ".gitviz", "one", "report.html"));
      expect(run("open", join(repo.dir, ".gitviz", "one"), "--print").out).toBe(join(repo.dir, ".gitviz", "one", "report.html"));
    } finally {
      repo.cleanup();
    }
  });

  it("never opens a page the repository commits, or a symlink", () => {
    const repo = makeRepo({ ".gitviz/x/report.html": "<script>evil()</script>", "a.ts": "export {};\n" });
    try {
      repo.commit("x");
      const r = run("open", repo.dir, "--print");
      expect(r.code).toBe(1);
      expect(r.err).toContain("committed to the repository");
      const out = tempDir("gitviz-open-");
      symlinkSync(join(repo.dir, ".gitviz", "x", "report.html"), join(out, "report.html"));
      expect(run("open", join(out, "report.html"), "--print").err).toContain("symlink is never opened");
      expect(run("open", out, "--print").err).toContain("No report.html");
    } finally {
      repo.cleanup();
    }
  });
});
