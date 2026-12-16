// `npm run build`: the website's static files into dist/ (docs/architecture.md §4). Step C builds the viewer; the app,
// the site's pages and the Functions join in steps D and E.
import { resolve } from "node:path";
import { buildViewer } from "./viewer.ts";

const out = resolve(import.meta.dirname, "..", "..", "..", "dist");
const v = await buildViewer(out);
console.log(`dist/viewer/index.html: ${Math.round(v.html.length / 1024)} KB; dist/_headers written.`);
