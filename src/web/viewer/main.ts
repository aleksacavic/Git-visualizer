// The viewer's entry (docs/architecture.md §7). It runs in an opaque origin (the response's `sandbox allow-scripts`),
// with a hash-only CSP and no network. Before anything else it opens a MessageChannel and sends one end to its parent
// window with the challenge from its fragment, addressed to the app's exact origin (a fixed list built in). After that
// it takes data only from its own end of that channel: messages to the window are never read.
import { Tab, ToViewer, tabOf, type FromViewer } from "./protocol.ts";
import { View, notice } from "./view.ts";

declare const __VIEWER_ORIGINS__: string[];

function bootstrap(): void {
  const m = /^#c=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  const framed = window.parent !== window;
  // The parent's origin, where the browser tells it (Chromium, Safari): the hello goes only there, and only if it is
  // one of the app's. Elsewhere every app origin is tried; the browser delivers to none but the parent's own.
  const ancestors = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  const parent = ancestors && ancestors.length ? ancestors[0]! : null;
  const targets = parent === null ? __VIEWER_ORIGINS__ : __VIEWER_ORIGINS__.filter((o) => o === parent);
  if (!framed || !m || targets.length === 0) return notice("This page shows an UnderGit report inside UnderGit only.");
  const challenge = m[1]!;
  history.replaceState(null, "", "#"); // the challenge leaves the address; from now on the fragment holds a tab only
  let port: MessagePort | null = null;
  const view = new View((msg: FromViewer) => port?.postMessage(msg));
  for (const origin of targets) {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      if (port === null) port = channel.port1; // the first channel the app answers on is the only one used
      if (port !== channel.port1) return channel.port1.close();
      receive(view, e.data);
    };
    window.parent.postMessage({ kind: "hello", challenge }, origin, [channel.port2]);
  }
  window.addEventListener("hashchange", () => {
    const tab = tabOf(location.hash, view.tabs());
    if (tab) view.select(tab, false);
  });
  notice("Opening the report…");
}

function receive(view: View, raw: unknown): void {
  const parsed = ToViewer.safeParse(raw);
  if (!parsed.success) return; // only the shapes the protocol knows
  const msg = parsed.data;
  if (msg.kind === "tab") return view.select(Tab.parse(msg.tab), false);
  if (msg.kind === "copied") return view.copied(msg.ok);
  if (msg.kind === "theme") return view.theme(msg.theme, false);
  view.show(msg);
}

bootstrap();
