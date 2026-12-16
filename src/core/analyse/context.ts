// Where each code file runs (spec §4, "Execution context"). Simple, stated rules, not complete detection:
//  1. Seeds. A file's own marker wins and is never overridden: `'use client'` or `import "client-only"` → browser;
//     `'use server'`, `import "server-only"` or a `*.server.*` name → server; `supabase/functions/**` → edge.
//     Otherwise, by framework and folder: in a Next.js workspace `app/api/**` and `pages/api/**` → server, other files
//     under `app/` → server (server components), `pages/**` → browser; in a Vite workspace `src/**` → browser.
//     Declaration files (.d.ts) get no context: nothing in them runs.
//  2. Spread. A context flows along runtime imports to the files imported, except into files with their own marker.
//     Tests are neither seeds nor carriers: a test importing a module says nothing about where the app runs it.
//  3. Result. Browser together with server or edge → shared; server with edge → server; nothing reached → unknown.
import type { Context, FileEntry } from "../schema.ts";
import { ts } from "../ts.ts";
import { directivesOf, type Parsed } from "./parse.ts";
import { type Workspace, withinWorkspace, workspaceOf } from "./workspaces.ts";

export type Side = "browser" | "server" | "edge";
/** For each file and side, the file it was reached from (null for a seed): the path a context took to get there. */
export type Via = Map<string, Map<Side, string | null>>;

export type ContextInput = {
  inventory: FileEntry[];
  parsed: Map<string, Parsed>;
  workspaces: Workspace[];
  frameworksByWorkspace: Map<string, Set<string>>;
  /** Resolved runtime imports between code files: from → to[]. */
  edges: Map<string, string[]>;
};

export function assignContexts(input: ContextInput, via: Via = new Map()): Map<string, Context> {
  const sides = new Map<string, Set<Side>>();
  const fixed = new Set<string>();
  const add = (path: string, s: Side, from: string | null = null) => {
    let set = sides.get(path);
    if (!set) sides.set(path, (set = new Set()));
    set.add(s);
    let v = via.get(path);
    if (!v) via.set(path, (v = new Map()));
    if (!v.has(s)) v.set(s, from);
  };

  for (const f of input.inventory) {
    if (f.category !== "source" && f.category !== "generated") continue;
    if (f.language === "dts") continue; // declarations don't run anywhere
    const p = input.parsed.get(f.path);
    if (!p) continue;
    const own = markerOf(f.path, p);
    if (own) {
      add(f.path, own);
      fixed.add(f.path);
      continue;
    }
    const seed = seedOf(f.path, input.workspaces, input.frameworksByWorkspace);
    if (seed) add(f.path, seed);
  }

  const isTest = new Set(input.inventory.filter((f) => f.category === "test").map((f) => f.path));
  // Breadth-first spread from every seeded file, one side at a time; each (file, side) is visited once.
  for (const side of ["browser", "server", "edge"] as const) {
    const queue = [...sides.entries()].filter(([, s]) => s.has(side)).map(([p]) => p).sort();
    const seen = new Set(queue);
    while (queue.length) {
      const from = queue.shift() as string;
      for (const to of input.edges.get(from) ?? []) {
        if (seen.has(to) || fixed.has(to) || isTest.has(to)) continue;
        seen.add(to);
        add(to, side, from);
        queue.push(to);
      }
    }
  }

  const out = new Map<string, Context>();
  for (const [path, s] of sides) {
    out.set(path, s.has("browser") && (s.has("server") || s.has("edge")) ? "shared" : s.has("browser") ? "browser" : s.has("server") ? "server" : "edge");
  }
  return out;
}

function markerOf(path: string, p: Parsed): Side | null {
  if (path.startsWith("supabase/functions/") || path.includes("/supabase/functions/")) return "edge";
  if (/\.server\.[cm]?[jt]sx?$/.test(path)) return "server";
  if (!p.sf) return null;
  const d = directivesOf(p.sf);
  if (d.has("use client")) return "browser";
  if (d.has("use server")) return "server";
  for (const st of p.sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (st.moduleSpecifier.text === "server-only") return "server";
    if (st.moduleSpecifier.text === "client-only") return "browser";
  }
  return null;
}

function seedOf(path: string, workspaces: Workspace[], fw: Map<string, Set<string>>): Side | null {
  const ws = workspaceOf(path, workspaces);
  const rel = withinWorkspace(path, ws);
  const has = fw.get(ws) ?? new Set<string>();
  const under = (dir: string) => rel.startsWith(dir + "/") || rel.startsWith("src/" + dir + "/");
  if (has.has("next")) {
    if (under("app/api") || under("pages/api")) return "server";
    if (under("app")) return "server";
    if (under("pages")) return "browser";
  }
  if (has.has("vite") && rel.startsWith("src/")) return "browser";
  // Expo / React Native (D-11): the app ships to phones as browser code ships to browsers, so it is client code.
  // Expo Router's API routes (name+api.ts) and server middleware (+middleware.ts) run on a server. A Next.js workspace
  // that also lists react-native (to share components) keeps the Next.js rules above.
  if ((has.has("expo") || has.has("react-native")) && !has.has("next"))
    return /(?:\+api|(?:^|\/)\+middleware)\.[cm]?[jt]sx?$/.test(rel) ? "server" : "browser";
  return null;
}

/** The files a context came through to reach `path`, from `path` back to its seed (at most 50). */
export function chainOf(via: Via, path: string, side: Side): string[] {
  const out: string[] = [];
  for (let p: string | null | undefined = path; p && out.length < 50 && !out.includes(p); p = via.get(p)?.get(side)) out.push(p);
  return out;
}
