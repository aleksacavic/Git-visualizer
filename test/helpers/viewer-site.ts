// The built site for the viewer's browser tests: `npm run build`'s viewer (src/web/build/viewer.ts) in a temporary
// dist/, served by StaticSite at the production origin with dist/_headers applied, plus test-only files: a stand-in
// app page (/app/) under the app's planned CSP (§9, with frame-src naming only the viewer), and an untrusted page
// (/evil.html) that tries to pass for the viewer. Local files only: nothing is fetched.
import { join, resolve } from "node:path";
import { build } from "vite";
import { buildViewer, type ViewerBuild } from "../../src/web/build/viewer.ts";
import { StaticSite, SITE } from "./static-site.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");

export const APP_CSP = `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.github.com; img-src 'self' data:; frame-src ${SITE}/viewer/; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`;

const HOST_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>UnderGit app (test)</title><link rel="stylesheet" href="/app/host.css"></head><body><div id="report"></div><script src="/app/host.js"></script></body></html>`;
// Test-only layout for the stand-in page: the frame fills the window, as the app's report area will.
const HOST_CSS = `html, body { margin: 0; height: 100%; } #report, .viewer-frame { display: block; width: 100%; height: 100%; border: 0; }`;
// An untrusted document that would answer the handshake if it could be framed.
const EVIL_JS = `window.parent.postMessage({ kind: "hello", challenge: "x".repeat(43) }, "*", [new MessageChannel().port2]);`;

export type ViewerSite = { site: StaticSite; viewer: ViewerBuild };

async function bundleHost(): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: "error",
    build: { write: false, minify: false, target: "es2022", reportCompressedSize: false,
      lib: { entry: join(ROOT, "test", "helpers", "viewer-host-page.ts"), formats: ["iife"], name: "host", fileName: () => "host.js" } },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
  return outputs.flatMap((o) => o.output).find((o) => o.type === "chunk")!.code!;
}

export async function buildViewerSite(dist: string): Promise<ViewerSite> {
  const viewer = await buildViewer(dist);
  const app = { "content-security-policy": APP_CSP, "x-content-type-options": "nosniff" };
  const site = new StaticSite(dist, {
    "/app/": { type: "text/html; charset=utf-8", headers: app, body: HOST_HTML },
    "/app/host.js": { type: "text/javascript", headers: app, body: await bundleHost() },
    "/app/host.css": { type: "text/css", headers: app, body: HOST_CSS },
    "/evil.html": { type: "text/html; charset=utf-8", headers: {}, body: `<!DOCTYPE html><script src="/evil.js"></script>` },
    "/evil.js": { type: "text/javascript", headers: {}, body: EVIL_JS },
  });
  return { site, viewer };
}
