// Dependencies and frameworks, read from each workspace's package.json (spec §3.3). Only direct dependencies.
import type { Fact } from "../schema.ts";
import type { Workspace } from "./workspaces.ts";

/** Packages that say what kind of project a workspace is. Shown as frameworks; they also drive contexts (§4). */
export const FRAMEWORKS: Record<string, string> = {
  next: "Next.js", vite: "Vite", react: "React", "react-native": "React Native", expo: "Expo", vue: "Vue",
  nuxt: "Nuxt", svelte: "Svelte", "@sveltejs/kit": "SvelteKit", astro: "Astro", "@remix-run/react": "Remix",
  express: "Express", hono: "Hono", fastify: "Fastify", "@supabase/supabase-js": "Supabase JS",
  "@supabase/ssr": "Supabase SSR", tailwindcss: "Tailwind CSS", typescript: "TypeScript", vitest: "Vitest",
  jest: "Jest", "@playwright/test": "Playwright", cypress: "Cypress", wrangler: "Cloudflare Workers",
};

export type PackageResult = { facts: Fact[]; unparsed: string[]; frameworksByWorkspace: Map<string, Set<string>> };

export function packageFacts(workspaces: Workspace[], contentOf: (path: string) => Buffer | null): PackageResult {
  const facts: Fact[] = [];
  const unparsed: string[] = [];
  const frameworksByWorkspace = new Map<string, Set<string>>();
  for (const w of workspaces) {
    if (!w.manifest) continue;
    const text = contentOf(w.manifest)?.toString("utf8");
    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(text ?? "");
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("not an object");
    } catch {
      unparsed.push(w.manifest);
      continue;
    }
    const lines = (text ?? "").split("\n");
    const lineOfKey = (name: string) => {
      const i = lines.findIndex((l) => l.includes(JSON.stringify(name) + ":") || l.includes(JSON.stringify(name) + " :"));
      return i === -1 ? undefined : i + 1;
    };
    const seen = new Set<string>();
    const fw = new Set<string>();
    for (const [field, dev] of [["dependencies", false], ["devDependencies", true]] as const) {
      const deps = pkg[field];
      if (!deps || typeof deps !== "object" || Array.isArray(deps)) continue;
      for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
        if (seen.has(name) || typeof version !== "string") continue; // a runtime dependency wins over a dev one
        seen.add(name);
        const line = lineOfKey(name);
        const evidence = [{ file: w.manifest, ...(line ? { line } : {}) }];
        facts.push({ id: `dependency:${w.dir}:${name}`, kind: "dependency", data: { workspace: w.dir, name, version, dev }, evidence });
        if (FRAMEWORKS[name]) {
          fw.add(name);
          facts.push({ id: `framework:${w.dir}:${name}`, kind: "framework", data: { workspace: w.dir, name, version }, evidence });
        }
      }
    }
    frameworksByWorkspace.set(w.dir, fw);
  }
  return { facts, unparsed, frameworksByWorkspace };
}
