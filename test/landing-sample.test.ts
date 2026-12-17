// The landing page's sample scan and what the page says about it, in Node (D-34; Codex review 6 round 3): the scan
// reads only the sample's own regular files (BR-17), every count says what it counts (BR-21, BR-22), the table under
// the graph holds every line's evidence and the finding (BR-24), repository text survives the page's assembly
// exactly (BR-26), a table's RLS tone is the report's own (BR-29), and the landing page's words are true (BR-30).
// Round 4: calls that share a source line go to their own tables and are each counted (BR-38).
import { afterAll, describe, expect, it } from "vitest";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { join } from "node:path";
import { SAMPLE_REPO, sampleSnapshot, scanSample, showcase, type Showcase } from "../src/web/build/landing-sample.ts";
import { heroGraph } from "../src/web/build/landing-graph.ts";
import { reportOf } from "../src/web/viewer/map-lines.ts";
import { tourArt } from "../src/web/build/landing-art.ts";
import { fillLanding } from "../src/web/build/site.ts";
import { compareSnapshots, filesChanged } from "../src/core/compare/compare.ts";
import { rlsLabel } from "../src/report/labels.ts";
import type { Snapshot } from "../src/core/schema.ts";
import { tempDir } from "./helpers/repo.ts";

const ROOT = join(import.meta.dirname, "..");
const LANDING = readFileSync(join(ROOT, "site", "pages", "landing.html"), "utf8");
const g = showcase();
const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A copy of the sample, with an external folder beside it holding a migration the scan must never read. */
function copySample() {
  const dir = tempDir("undergit-sample-");
  temps.push(dir);
  const repo = join(dir, "repo"), outside = join(dir, "outside");
  cpSync(SAMPLE_REPO, repo, { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "leak.sql"), "create table public.outside_sentinel (id int);\nalter table public.outside_sentinel enable row level security;\n");
  return { dir, repo, outside };
}
const leaked = (s: Snapshot) => JSON.stringify(s).includes("outside_sentinel");
const decode = (t: string) => t.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));

describe("the sample scan reads only the sample's own files (BR-17)", () => {
  it("refuses a file symlink to a migration outside the sample", () => {
    const { repo, outside } = copySample();
    symlinkSync(join(outside, "leak.sql"), join(repo, "supabase", "migrations", "20260399000000_leak.sql"));
    let s: Snapshot | null = null;
    expect(() => (s = scanSample(repo))).toThrow(/symlink.*supabase\/migrations\/20260399000000_leak\.sql/);
    expect(s === null || !leaked(s)).toBe(true);
  });

  it("refuses a folder symlink to a folder outside the sample", () => {
    const { repo, outside } = copySample();
    symlinkSync(outside, join(repo, "supabase", "migrations", "more"));
    expect(() => scanSample(repo)).toThrow(/symlink.*supabase\/migrations\/more/);
  });

  it("refuses a sample folder that is itself a symlink", () => {
    const { dir, repo } = copySample();
    symlinkSync(repo, join(dir, "linked"));
    expect(() => scanSample(join(dir, "linked"))).toThrow(/symlink/);
  });

  it("refuses what is neither a file nor a folder, without waiting on it", () => {
    const { repo } = copySample();
    execFileSync("mkfifo", [join(repo, "supabase", "migrations", "pipe.sql")]);
    // In a child process: reading a FIFO with no writer would wait for ever.
    const code = `import { scanSample } from ${JSON.stringify(join(ROOT, "src/web/build/landing-sample.ts"))};\ntry { scanSample(${JSON.stringify(repo)}); console.log("read"); } catch (e) { console.log(String(e.message)); }`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 20_000 });
    expect(r.signal, "the scan waited on the FIFO").toBeNull();
    expect(r.stdout).toMatch(/neither a file nor a folder.*pipe\.sql/);
  });

  it("still reads the sample as it is, and a copy of it the same way", () => {
    const a = scanSample(), b = scanSample();
    expect(a).not.toBe(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(scanSample(copySample().repo))).toBe(JSON.stringify(a));
    expect(heroGraph(showcase(a)).figure.text).toBe(heroGraph(showcase(b)).figure.text);
  });
});

describe("every count says what it counts (BR-21, BR-22)", () => {
  it("counts fixture 07's conversion among its changed files, as the report and the viewer do", () => {
    const read = (p: string) => JSON.parse(readFileSync(join(ROOT, "test/golden/recorded/fixture-07-two-versions/compare-commits", p), "utf8")) as Snapshot;
    const c = compareSnapshots(read("a.snapshot.json"), read("b.snapshot.json"));
    expect(c.files.converted.length).toBe(1);
    expect(filesChanged(c.files)).toBe(11);
    expect(tourArt(sampleSnapshot(), g).compare.text).toContain("11 files changed");
  });

  it("names the legend's counts as lines, and counts a line's calls by their call sites", () => {
    const fig = heroGraph(g).figure.text;
    for (const [kind, n] of [["imports", 5], ["data", 11], ["invokes", 3]] as const)
      expect(fig).toMatch(new RegExp(`data-kind="${kind}"[^>]*>(?:(?!</button>).)*<b>${n} lines</b></button>`));
    const i = g.edges.findIndex((e) => g.nodes[e.from]!.label === "api/routes" && g.nodes[e.to]!.label === "invoices");
    const said = g.data.lines[i]!;
    expect(said).toMatch(/^api\/routes → invoices · 3 Supabase calls · /);
    for (const at of ["invoices.server.ts:12", "invoices.server.ts:18", "payments.server.ts:10"]) expect(said).toContain(at);
    // Every line: the number it says is the number of places it lists.
    g.data.lines.forEach((line, k) => {
      const n = Number(/ · (\d+) /.exec(line)![1]);
      const places = (line.split(" · ").slice(2).join(" · ").match(/[\w.-]+\.\w+:\d+/g) ?? []).length;
      expect(places, line).toBe(n);
      expect(n, line).toBeGreaterThanOrEqual(g.edges[k]!.count);
    });
  });
});

describe("a shared source line's calls go to their own tables, each counted (BR-38)", () => {
  /** The sample, with one line that inserts into and selects from invoices and updates payments. */
  const shared = () => {
    const { repo } = copySample();
    writeFileSync(join(repo, "apps", "api", "src", "routes", "refunds.server.ts"), 'import { db } from "../lib/db.server";\nexport const refund = (id: string) => Promise.all([db.from("invoices").insert({ id }), db.from("invoices").select("id"), db.from("payments").update({ id })]);\n');
    return scanSample(repo);
  };
  const lineOf = (x: Showcase, to: string) => x.data.lines[x.edges.findIndex((e) => x.nodes[e.from]!.label === "api/routes" && x.nodes[e.to]!.label === to)]!;

  it("gives each table only its own operations, and counts both invoice calls", () => {
    const x = showcase(shared());
    const invoices = lineOf(x, "invoices"), payments = lineOf(x, "payments");
    expect(invoices).toMatch(/^api\/routes → invoices · 5 Supabase calls · /);
    expect(invoices).toMatch(/insert in [^;]*refunds\.server\.ts:2/);
    expect(invoices).toMatch(/select in [^;]*refunds\.server\.ts:2/);
    expect(invoices).not.toMatch(/update in [^;]*refunds\.server\.ts:2/);
    expect(payments).toMatch(/update in [^;]*refunds\.server\.ts:2/);
    expect(payments).not.toMatch(/(insert|select) in [^;]*refunds\.server\.ts:2/);
  });

  it("gives the viewer's panel the same: each place's operations and calls for that link's own table", () => {
    const s = shared();
    const rows = reportOf(s, s.relationships.filter((r) => r.from.type === "file" && r.from.path.endsWith("refunds.server.ts")).map((r) => r.id)).groups.flatMap((gr) => gr.rows);
    const row = (t: string) => rows.find((r) => r.target === `table ${t}`)!;
    expect(row("invoices")).toMatchObject({ where: ["apps/api/src/routes/refunds.server.ts:2"], opsAt: [["insert", "select"]], callsAt: [["insert", "select"]] });
    expect(row("payments")).toMatchObject({ where: ["apps/api/src/routes/refunds.server.ts:2"], opsAt: [["update"]], callsAt: [["update"]] });
  });

  it("counts imports and edge function calls as places, since the snapshot gives only their distinct places", () => {
    g.edges.forEach((e, k) => {
      const said = g.data.lines[k]!;
      if (e.kind === "data") expect(said, said).toMatch(/ · \d+ Supabase calls? · /);
      else expect(said, said).toMatch(/ · \d+ places? · /);
    });
  });
});

describe("the table under the graph holds what the drawing shows (BR-24)", () => {
  it("lists each line's evidence, with what it does at each place, and the finding", () => {
    const fig = heroGraph(g).figure.text;
    const table = /<table[\s\S]*?<\/table>/.exec(fig)![0];
    expect(table).toContain('<th scope="col">Evidence</th>');
    const i = g.edges.findIndex((e) => g.nodes[e.from]!.label === "api/routes" && g.nodes[e.to]!.label === "invoices");
    const row = table.split("<tr>").filter((r) => r.startsWith("<td>"))[i]!;
    for (const at of ["apps/api/src/routes/invoices.server.ts:12", "apps/api/src/routes/invoices.server.ts:18", "apps/api/src/routes/payments.server.ts:10"]) expect(row).toContain(at);
    expect(row).toMatch(/insert[^<]*<code>apps\/api\/src\/routes\/invoices\.server\.ts:12<\/code>/);
    expect(decode(table)).toContain(g.finding!.title);
    // The box the finding is on names it too, for whoever reaches the box from the keyboard.
    const box = new RegExp(`<g class="g-node[^"]*" data-node="${g.finding!.node}"[^>]*aria-label="([^"]*)"`).exec(fig)![1]!;
    expect(decode(box)).toContain(g.finding!.title);
  });
});

describe("repository text survives the landing page's assembly exactly (BR-26)", () => {
  it("keeps $ patterns in a label as they are, in the drawing, its names and the table", () => {
    const hostile: Showcase = structuredClone(g);
    const label = "a$$b$&c$`d$'e<i>&amp;\"";
    hostile.nodes[0]!.label = label;
    hostile.nodes[0]!.detail = "$& detail $1";
    hostile.left = [...hostile.left, "x$&y"];
    const out = fillLanding(LANDING, hostile);
    expect(out).not.toContain("<!--hero-map-->");
    expect(out.match(/<!--/g) ?? []).toEqual([]);
    const text = [...out.matchAll(/<text class="g-label"[^>]*>([^<]*)<\/text>/g)].map((m) => decode(m[1]!));
    expect(text.filter((t) => t === label)).toHaveLength(2); // the wide and the phone drawing
    const names = [...out.matchAll(/data-node="0"[^>]*aria-label="([^"]*)"/g)].map((m) => decode(m[1]!));
    expect(names).toHaveLength(2);
    for (const n of names) expect(n.startsWith(`${label}, App UI: `)).toBe(true);
    expect(decode(out)).toContain("$& detail $1");
    expect(decode(out)).toContain("<code>x$&y</code>".replace(/<\/?code>/g, ""));
  });
});

describe("a table's RLS tone is the report's own (BR-29)", () => {
  const STATES = [
    { enabled: "yes", policyCount: 2 }, { enabled: "yes", policyCount: 0 }, { enabled: "yes", policyCount: null },
    { enabled: "no", policyCount: null }, { enabled: "undeclared", policyCount: null }, { enabled: "unknown", policyCount: null },
  ] as const;
  it.each(STATES)("carries rlsLabel's tone for %o", (rls) => {
    const s: Snapshot = structuredClone(sampleSnapshot());
    for (const f of s.facts) if (f.kind === "supabase.table" && f.data.name === "invoices") f.data.rls = { ...rls, source: "migrations" };
    const shown = showcase(s);
    const box = shown.nodes.find((n) => n.id === "supabase:supabase.table:public.invoices")!;
    expect(box.tone).toBe(rlsLabel({ ...rls, source: "migrations" }).tone);
    expect(heroGraph(shown).figure.text).toContain(`g-state g-state-${box.tone}`);
  });

  it("marks a table whose migration turns RLS off as failing, as the scan does", () => {
    const { repo } = copySample();
    writeFileSync(join(repo, "supabase", "migrations", "20260305000000_off.sql"), "alter table public.invoices disable row level security;\n");
    const s = scanSample(repo);
    const table = s.facts.find((f) => f.kind === "supabase.table" && f.data.name === "invoices")!;
    expect(table.kind === "supabase.table" && table.data.rls.enabled).toBe("no");
    expect(showcase(s).nodes.find((n) => n.id === "supabase:supabase.table:public.invoices")!.tone).toBe("fail");
  });
});

describe("the landing page claims only what the code does (BR-30)", () => {
  const text = LANDING.replace(/<[^>]+>/g, "");
  it("calls the tour selected views, qualifies line evidence, and says what Copy as a prompt and Download do", () => {
    expect(text).not.toMatch(/same tabs the report has|five ways in/i);
    expect(text).toMatch(/Four of the report's views/);
    expect(text).not.toMatch(/where: a file and a line\./);
    expect(text).toMatch(/its file, and its line when the rule can point to one/);
    expect(text).not.toMatch(/hands a finding to your AI agent/);
    expect(text).toMatch(/"Copy as a prompt" copies a finding to your clipboard/);
    expect(text).not.toMatch(/download each one as a file/);
    expect(text).toMatch(/You can download each scan as a file\./);
  });
});

describe("the Code panel describes the Code view, and sends the inventory to Files (BR-42)", () => {
  it("promises in Code only what the viewer's Code tab holds", () => {
    const panel = /<div class="site-panel" id="tour-code"[\s\S]*?<\/figure>/.exec(LANDING)![0];
    const copy = /<div class="site-panel-copy">([\s\S]*?)<\/div>/.exec(panel)![1]!.replace(/<[^>]+>/g, "");
    const lead = /<p>([\s\S]*?)<\/p>/.exec(panel)![1]!;
    // The Code tab: files and lines by kind, where application code runs, the TypeScript conversion and the JavaScript
    // files left, then frameworks and dependencies, tests, Docker and CI (src/web/viewer/view.ts, draw-report.ts).
    expect(lead).not.toMatch(/every file|its kind, language and size/i);
    expect(lead).toMatch(/by kind/);
    expect(lead).toMatch(/JavaScript to TypeScript/);
    // Each file's kind, language and size: the Files view, named as such.
    expect(copy).toMatch(/Files view[^.]*every file, its kind, language and size/i);
  });
});

