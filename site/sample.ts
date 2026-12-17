// The landing page's sample (docs/architecture.md §7, "The landing page's sample"): the same sandboxed viewer the app
// uses, in a frame on /sample/, fed a snapshot the command line made of a small public example repository (UnderGit's
// own test fixture 02, recorded in test/golden/). The build puts the snapshot in as __SAMPLE__. Nothing is fetched.
import { ViewerFrame } from "../src/web/app/viewer-frame.ts";
import type { Theme } from "../src/web/viewer/protocol.ts";

declare const __SAMPLE__: unknown;

const container = document.getElementById("frame");
if (container) {
  const frame = new ViewerFrame({
    container,
    viewerUrl: new URL("/viewer/", location.origin).href,
    writeClipboard: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    // The page follows the visitor's stored or device theme (theme.js) and hands it to the viewer.
    theme: (): Theme => {
      const t = document.documentElement.getAttribute("data-theme");
      return t === "light" || t === "dark" ? t : "system";
    },
  });
  frame.show({ kind: "report", snapshot: __SAMPLE__, previous: null, tab: null });
}
