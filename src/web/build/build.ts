// `npm run build`: the website's static files into dist/ (docs/architecture.md §4): the viewer (step C) and the app
// (step D), and dist/_headers with both areas' response headers. The site's pages and the Functions join in step E.
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { buildViewer } from "./viewer.ts";

export async function buildSite(out: string): Promise<{ viewerBytes: number; workerBytes: number }> {
  const v = await buildViewer(out);
  const a = await buildApp(out);
  writeFileSync(join(out, "_headers"), v.headers + a.headers);
  return { viewerBytes: v.html.length, workerBytes: a.workerBytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await buildSite(resolve(import.meta.dirname, "..", "..", "..", "dist"));
  console.log(`dist/viewer/index.html: ${Math.round(r.viewerBytes / 1024)} KB; dist/app/worker.js: ${Math.round(r.workerBytes / 1024)} KB; dist/_headers written.`);
}
