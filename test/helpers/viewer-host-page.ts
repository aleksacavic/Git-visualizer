// A stand-in for the app page (step D builds the real one): it shows the viewer through the app's own frame code
// (src/web/app/viewer-frame.ts) and exposes what happened to the tests on `window.host`. Options in its query:
// `timeout` (ms), `inactive=1` (the page never sees a user action), and `defer=1`, which holds every window message until after the frame's first load, to force a hello
// to arrive after the load (architecture §10). Bundled by Vite and served as /app/host.js under the app's CSP.
import { ViewerFrame } from "../../src/web/app/viewer-frame.ts";
import type { ShowData, Tab } from "../../src/web/viewer/protocol.ts";

const q = new URLSearchParams(location.search);
const events: string[] = [];
const copies: string[] = [];
const tabs: string[] = [];
const violations: string[] = [];
const container = document.getElementById("report")!;
document.addEventListener("securitypolicyviolation", (e) => violations.push(`${e.effectiveDirective} ${e.blockedURI}`));

if (q.get("defer") === "1") {
  const held: MessageEvent[] = [];
  let loaded = false;
  window.addEventListener("message", (e) => {
    if (loaded || !e.isTrusted) return;
    e.stopImmediatePropagation();
    held.push(e);
    events.push("held");
  }, true);
  container.addEventListener("load", () => {
    loaded = true;
    setTimeout(() => {
      for (const e of held.splice(0)) window.dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: e.source, ports: [...e.ports] }));
    }, 0);
  }, true);
}

const frame = new ViewerFrame({
  container,
  viewerUrl: new URL("/viewer/", location.origin).href,
  timeoutMs: Number(q.get("timeout") ?? 5000),
  writeClipboard: (text) => (copies.push(text), true),
  onTab: (t) => tabs.push(t),
  onEvent: (e) => events.push(e),
  ...(q.get("inactive") === "1" ? { userActive: () => false } : {}),
});

/** Frames any address, outside the handshake: for the check that only the viewer can be framed. */
function frameOther(src: string): void {
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", "allow-scripts");
  f.className = "other-frame";
  f.src = src;
  document.body.append(f);
}

(window as unknown as { host: unknown }).host = {
  show: (d: ShowData) => frame.show(d),
  setTab: (t: Tab) => frame.setTab(t),
  frameOther,
  events,
  copies,
  tabs,
  violations,
};
