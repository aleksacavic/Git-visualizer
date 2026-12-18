// Dependencies and frameworks, read from each workspace's package.json (spec §3.3). Only direct dependencies.
import type { Fact, FileEntry } from "../schema.ts";
import type { Workspace } from "./workspaces.ts";
import { decodeText } from "../text.ts";

/** Packages that say what kind of project a workspace is. Shown as frameworks; they also drive contexts (§4). */
export const FRAMEWORKS: ReadonlyMap<string, string> = new Map([
  ["next", "Next.js"], ["vite", "Vite"], ["react", "React"], ["react-native", "React Native"], ["expo", "Expo"],
  ["vue", "Vue"], ["nuxt", "Nuxt"], ["svelte", "Svelte"], ["@sveltejs/kit", "SvelteKit"], ["astro", "Astro"],
  ["@remix-run/react", "Remix"], ["express", "Express"], ["hono", "Hono"], ["fastify", "Fastify"],
  ["@supabase/supabase-js", "Supabase JS"], ["@supabase/ssr", "Supabase SSR"], ["tailwindcss", "Tailwind CSS"],
  ["typescript", "TypeScript"], ["vitest", "Vitest"], ["jest", "Jest"], ["@playwright/test", "Playwright"],
  ["cypress", "Cypress"], ["wrangler", "Cloudflare Workers"],
]);

const FACT_FIELDS = [["dependencies", false], ["devDependencies", true]] as const;
// Fields that declare a package without making it a direct dependency of its own. They still count as "declared"
// when deciding whether a bare import is a known package (spec §4, import graph).
const DECLARING_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

export type PackageResult = {
  facts: Fact[];
  unparsed: string[];
  frameworksByWorkspace: Map<string, Set<string>>;
  /** Every package name each workspace declares, in any dependency field. */
  declaredByWorkspace: Map<string, Set<string>>;
  /** Each workspace's package.json, parsed, when it was read and is a JSON object. */
  manifests: Map<string, Record<string, unknown>>;
};

/**
 * `factsFor` says which workspaces give facts: a scoped scan reads the manifests above its scope for frameworks and
 * declared packages, but reports facts only for its own.
 */
export function packageFacts(
  workspaces: Workspace[],
  contentOf: (path: string) => Uint8Array | null,
  statusOf: (path: string) => FileEntry["status"] | undefined,
  factsFor: (w: Workspace) => boolean = () => true,
): PackageResult {
  const facts: Fact[] = [];
  const unparsed: string[] = [];
  const frameworksByWorkspace = new Map<string, Set<string>>();
  const declaredByWorkspace = new Map<string, Set<string>>();
  const manifests = new Map<string, Record<string, unknown>>();
  for (const w of workspaces) {
    if (!w.manifest) continue;
    const status = statusOf(w.manifest);
    if (status !== undefined && status !== "ok") continue; // too large or binary: not read, so nothing to say
    const raw = contentOf(w.manifest);
    if (!raw) continue;
    const text = decodeText(raw).replace(/^﻿/, ""); // npm and Node accept a byte-order mark
    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(text);
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("not an object");
    } catch {
      unparsed.push(w.manifest);
      continue;
    }
    manifests.set(w.dir, pkg);
    const lines = keyLines(text);
    const declared = new Set<string>();
    for (const field of DECLARING_FIELDS) for (const name of Object.keys(objectAt(pkg, field))) declared.add(name);
    declaredByWorkspace.set(w.dir, declared);

    const seen = new Set<string>();
    const fw = new Set<string>();
    for (const [field, dev] of FACT_FIELDS) {
      for (const [name, value] of Object.entries(objectAt(pkg, field))) {
        if (seen.has(name) || typeof value !== "string") continue; // a runtime dependency wins over a dev one
        seen.add(name);
        if (FRAMEWORKS.has(name)) fw.add(name);
        if (!factsFor(w)) continue;
        const line = lines.get(`${field}\u0000${name}`);
        const evidence = [{ file: w.manifest, ...(line ? { line } : {}) }];
        const version = redactVersion(value);
        facts.push({ id: `dependency:${w.dir}:${name}`, kind: "dependency", data: { workspace: w.dir, name, version, dev }, evidence });
        if (FRAMEWORKS.has(name)) facts.push({ id: `framework:${w.dir}:${name}`, kind: "framework", data: { workspace: w.dir, name, version }, evidence });
      }
    }
    frameworksByWorkspace.set(w.dir, fw);
  }
  return { facts, unparsed, frameworksByWorkspace, declaredByWorkspace, manifests };
}

function objectAt(pkg: Record<string, unknown>, field: string): Record<string, unknown> {
  const v = Object.hasOwn(pkg, field) ? pkg[field] : undefined;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/**
 * A version can be a URL with credentials in it (`https://user:token@host/…`, `git+https://token@github.com/…`).
 * The user part and any query string are replaced with `***`: a snapshot never holds a secret (AGENTS.md P0).
 */
export function redactVersion(v: string): string {
  return v.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1***@").replace(/\?.*$/s, "?***");
}

/**
 * The line of every key one level inside a top-level object ("dependencies" → "react" → line), found in one pass
 * over the JSON text. Keyed `<field>\0<name>`, first occurrence wins.
 */
function keyLines(text: string): Map<string, number> {
  const out = new Map<string, number>();
  let line = 1;
  let depth = 0;
  let field: string | null = null;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "\n") line++;
    if (c === '"') {
      const start = i + 1;
      const startLine = line;
      i++;
      let str = "";
      let chunk = start;
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\") {
          str += text.slice(chunk, i);
          str += JSON.parse(`"${text.slice(i, text[i + 1] === "u" ? i + 6 : i + 2)}"`) as string;
          i += text[i + 1] === "u" ? 6 : 2;
          chunk = i;
          continue;
        }
        if (text[i] === "\n") line++;
        i++;
      }
      str += text.slice(chunk, i);
      i++;
      let j = i;
      while (j < n && /\s/.test(text[j]!)) j++;
      if (text[j] === ":") {
        if (depth === 1) field = str;
        else if (depth === 2 && field !== null && !out.has(`${field}\u0000${str}`)) out.set(`${field}\u0000${str}`, startLine);
      }
      continue;
    }
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth <= 1) field = depth === 1 ? field : null;
    }
    i++;
  }
  return out;
}
