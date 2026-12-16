// Execution context (spec §4): seeds from markers, frameworks and folders, spread along runtime imports.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scan } from "../src/analyse/scan.ts";
import type { Snapshot } from "../src/schema.ts";
import { makeRepo, type Repo } from "./helpers/repo.ts";

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ private: true, workspaces: ["apps/*"] }),
  "apps/web/package.json": JSON.stringify({ dependencies: { next: "16.0.0", react: "19.0.0" } }),
  "apps/web/app/page.tsx": `import Button from "../components/Button";\nimport Client from "./Client";\nimport { db } from "../lib/db";\nexport default function Page() { return [Button, Client, db]; }\n`,
  "apps/web/app/Client.tsx": `"use client";\nimport Button from "../components/Button";\nimport { save } from "./actions";\nexport default function Client() { return [Button, save]; }\n`,
  "apps/web/app/actions.ts": `"use server";\nimport { db } from "../lib/db";\nexport async function save() { return db; }\n`,
  "apps/web/app/api/hello/route.ts": `export function GET() { return new Response("hi"); }\n`,
  "apps/web/components/Button.tsx": `import { cn } from "./cn";\nexport default function Button() { return cn; }\n`,
  "apps/web/components/cn.ts": `export const cn = 1;\n`,
  "apps/web/components/Unused.tsx": `export const unused = 1;\n`,
  "apps/web/lib/db.ts": `import "server-only";\nexport const db = 1;\n`,
  "apps/web/lib/session.server.ts": `export const session = 1;\n`,
  "apps/web/pages/about.tsx": `import { types } from "../lib/types";\nexport default function About() { return types; }\n`,
  "apps/web/lib/types.ts": `export const types = 1;\n`,
  "apps/site/package.json": JSON.stringify({ devDependencies: { vite: "7.0.0" } }),
  "apps/site/src/main.ts": `import { shared } from "../../../packages/shared/index";\nexport const main = shared;\n`,
  "apps/site/src/main.test.ts": `import { main } from "./main";\nimport { cn } from "../../web/components/cn";\nexport const t = [main, cn];\n`,
  "packages/shared/index.ts": `export const shared = 1;\n`,
  "supabase/functions/hello/index.ts": `import { cors } from "../_shared/cors.ts";\nimport { shared } from "../../../packages/shared/index.ts";\nexport default [cors, shared];\n`,
  "supabase/functions/_shared/cors.ts": `export const cors = 1;\n`,
  "README.md": "# hi\n",
};

const WANT: Record<string, string | null> = {
  "apps/web/app/page.tsx": "server",            // a server component: under app/, no 'use client'
  "apps/web/app/Client.tsx": "browser",          // 'use client' wins, even though page.tsx (server) imports it
  "apps/web/app/actions.ts": "server",           // 'use server' wins, even though Client.tsx (browser) imports it
  "apps/web/app/api/hello/route.ts": "server",
  "apps/web/components/Button.tsx": "shared",    // imported from both sides
  "apps/web/components/cn.ts": "shared",         // reached from both sides through Button; the test importing it is ignored
  "apps/web/components/Unused.tsx": "unknown",   // nothing reaches it
  "apps/web/lib/db.ts": "server",                // server-only marker
  "apps/web/lib/session.server.ts": "server",
  "apps/web/pages/about.tsx": "browser",
  "apps/web/lib/types.ts": "browser",
  "apps/site/src/main.ts": "browser",            // Vite src/**
  "apps/site/src/main.test.ts": "unknown",       // tests are not seeds
  "packages/shared/index.ts": "shared",          // browser (site) + edge (function)
  "supabase/functions/hello/index.ts": "edge",
  "supabase/functions/_shared/cors.ts": "edge",
  "README.md": null,
};

describe("execution context", () => {
  let repo: Repo;
  let snap: Snapshot;
  beforeAll(() => {
    repo = makeRepo(FILES);
    snap = scan({ dir: repo.dir, commit: repo.commit("contexts") });
  });
  afterAll(() => repo.cleanup());

  it("assigns each file the expected context", () => {
    const got = Object.fromEntries(snap.inventory.filter((f) => f.path in WANT).map((f) => [f.path, f.context]));
    expect(got).toEqual(WANT);
  });

  it("reads each workspace's own frameworks", () => {
    const ids = snap.facts.filter((f) => f.kind === "framework").map((f) => f.id);
    expect(ids).toEqual(["framework:apps/site:vite", "framework:apps/web:next", "framework:apps/web:react"]);
  });

  it("a package.json that isn't JSON is unparsed, not a crash", () => {
    const r = makeRepo({ ...FILES, "apps/web/package.json": "{ not json" });
    try {
      const s = scan({ dir: r.dir, commit: r.commit("bad manifest") });
      expect(s.inventory.find((f) => f.path === "apps/web/package.json")?.status).toBe("unparsed");
      expect(s.limitations.find((l) => l.kind === "unparsed")?.examples).toContain("apps/web/package.json");
      // Without the manifest, Next isn't known, so page.tsx loses its server seed.
      expect(s.inventory.find((f) => f.path === "apps/web/app/page.tsx")?.context).toBe("unknown");
    } finally {
      r.cleanup();
    }
  });
});
