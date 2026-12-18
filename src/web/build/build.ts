// `npm run build`: the website's static files into dist/ (docs/architecture.md §4): the viewer (step C) and the app
// (step D), the public site (step E), the owner portal (step F), dist/_headers with every area's response headers, and the same text for the
// middleware in src/server/headers.generated.js.
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAdmin } from "./admin.ts";
import { buildApp } from "./app.ts";
import { buildPublicSite } from "./site.ts";
import { buildViewer } from "./viewer.ts";

const GENERATED = resolve(import.meta.dirname, "..", "..", "server", "headers.generated.js");

export async function buildSite(out: string): Promise<{ viewerBytes: number; workerBytes: number; headers: string }> {
  const v = await buildViewer(out);
  const a = await buildApp(out);
  const s = await buildPublicSite(out);
  const p = await buildAdmin(out);
  const headers = v.headers + a.headers + s.headers + p.headers;
  writeFileSync(join(out, "_headers"), headers);
  return { viewerBytes: v.html.length, workerBytes: a.workerBytes, headers };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await buildSite(resolve(import.meta.dirname, "..", "..", "..", "dist"));
  // The middleware applies the same rules (functions/_middleware.ts imports this module; Wrangler bundles it).
  writeFileSync(GENERATED, `// Written by npm run build from dist/_headers. Not in the repository.\nexport const HEADERS = ${JSON.stringify(r.headers)};\n`);
  console.log(`dist/viewer/index.html: ${Math.round(r.viewerBytes / 1024)} KB; dist/app/worker.js: ${Math.round(r.workerBytes / 1024)} KB; dist/_headers and src/server/headers.generated.js written.`);
}
