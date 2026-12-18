// The app's frame for the viewer (docs/architecture.md §7): builds the sandboxed frame with a fresh challenge in its
// fragment, runs the handshake through FrameGuard, sends the data over the accepted port only, rebuilds the frame
// when it becomes invalid or doesn't open in time (at most twice, then a "couldn't open" message with a retry
// button), and handles the viewer's messages: the tab to mirror, the theme chosen in the viewer, and "copy" only right
// after a user action. It hands the app's theme to each frame it opens. Nothing the frame sends is ever put into the
// page as HTML. Runs in the app page (DOM).
import { FromViewer, type ShowData, type Tab, type Theme, type ToViewer } from "../viewer/protocol.ts";
import { FrameGuard, newChallenge, type Step } from "./viewer-guard.ts";

export type { ShowData };

export type ViewerFrameOptions = {
  container: HTMLElement;
  /** The viewer's one address on this site, such as https://undergit.pages.dev/viewer/. */
  viewerUrl: string;
  /** Writes the text to the clipboard; called only after a user action in the last few seconds. */
  writeClipboard: (text: string) => Promise<boolean> | boolean;
  onTab?: (tab: Tab) => void;
  /** The app's theme, handed to each frame once it has the data. */
  theme?: () => Theme;
  /** The visitor chose a theme in the viewer's own switch. */
  onTheme?: (theme: Theme) => void;
  /** A log of what happened (never repository text): for diagnostics and tests. */
  onEvent?: (event: string) => void;
  timeoutMs?: number;
  maxRebuilds?: number;
  /** Whether a user action happened in the last few seconds (the browser's transient activation). */
  userActive?: () => boolean;
};

export class ViewerFrame {
  private readonly o: Required<Omit<ViewerFrameOptions, "onTab" | "theme" | "onTheme">> & Pick<ViewerFrameOptions, "onTab" | "theme" | "onTheme">;
  private frame: HTMLIFrameElement | null = null;
  private guard: FrameGuard | null = null;
  private port: MessagePort | null = null;
  private data: ShowData | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rebuilds = 0;
  private readonly listener = (e: MessageEvent) => this.onWindowMessage(e);

  constructor(o: ViewerFrameOptions) {
    this.o = {
      onEvent: () => {}, timeoutMs: 5000, maxRebuilds: 2,
      userActive: () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? false,
      ...o,
    };
    window.addEventListener("message", this.listener);
  }

  /** Shows a report or a comparison in a new frame. */
  show(data: ShowData): void {
    this.data = data;
    this.rebuilds = 0;
    this.build();
  }

  setTab(tab: Tab): void {
    if (this.data) this.data = { ...this.data, tab };
    this.port?.postMessage({ kind: "tab", tab } satisfies ToViewer);
  }

  setTheme(theme: Theme): void {
    this.port?.postMessage({ kind: "theme", theme } satisfies ToViewer);
  }

  destroy(): void {
    this.teardown();
    window.removeEventListener("message", this.listener);
  }

  private build(): void {
    this.teardown();
    const challenge = newChallenge((b) => crypto.getRandomValues(b));
    const guard = new FrameGuard(challenge);
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.className = "viewer-frame";
    f.title = "Report";
    // The address is set before the frame joins the page, so it has no blank first document (one load only).
    f.src = `${this.o.viewerUrl}#c=${challenge}`;
    f.addEventListener("load", () => {
      if (this.guard !== guard) return;
      this.o.onEvent("load");
      this.act(guard.load());
    });
    this.frame = f;
    this.guard = guard;
    this.o.container.replaceChildren(f);
    this.o.onEvent("frame");
    this.timer = setTimeout(() => {
      if (this.guard === guard && !guard.sent) this.rebuild("timeout");
    }, this.o.timeoutMs);
  }

  private onWindowMessage(e: MessageEvent): void {
    const guard = this.guard;
    if (!guard || !this.frame) return;
    const fromFrame = e.source !== null && e.source === this.frame.contentWindow;
    const step = guard.message({ fromFrame, origin: e.origin, data: e.data, ports: e.ports.length });
    if (step === "ignore") return;
    if (step === "rebuild") {
      for (const p of e.ports) p.close();
      this.o.onEvent("refused-hello");
    } else {
      this.o.onEvent("hello");
      this.port = e.ports[0]!;
      this.port.onmessage = (m) => this.onPortMessage(m.data);
    }
    this.act(step);
  }

  private act(step: Step): void {
    if (step === "send" && this.port && this.data) {
      clearTimeout(this.timer);
      this.rebuilds = 0; // the limit is on frames that fail to open in a row; this one opened
      this.port.postMessage(this.data);
      if (this.o.theme) this.port.postMessage({ kind: "theme", theme: this.o.theme() } satisfies ToViewer);
      this.o.onEvent("sent");
    } else if (step === "rebuild") this.rebuild("invalid");
  }

  private rebuild(reason: string): void {
    this.o.onEvent(`rebuild:${reason}`);
    if (this.rebuilds >= this.o.maxRebuilds) return this.failed();
    this.rebuilds++;
    this.build();
  }

  private failed(): void {
    this.teardown();
    this.o.onEvent("failed");
    const box = document.createElement("div");
    box.className = "viewer-failed";
    const p = document.createElement("p");
    p.textContent = "Couldn't open the report.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => this.data && this.show(this.data));
    box.append(p, retry);
    this.o.container.replaceChildren(box);
  }

  private async onPortMessage(raw: unknown): Promise<void> {
    const m = FromViewer.safeParse(raw);
    if (!m.success) return this.o.onEvent("refused-message");
    const msg = m.data;
    if (msg.kind === "tab") this.o.onTab?.(msg.tab);
    else if (msg.kind === "theme") this.o.onTheme?.(msg.theme);
    else if (msg.kind === "shown" || msg.kind === "refused") this.o.onEvent(msg.kind === "shown" ? "shown" : `refused:${msg.reason}`);
    else if (msg.kind === "copy") {
      const port = this.port;
      if (!this.o.userActive()) {
        this.o.onEvent("copy-refused");
        port?.postMessage({ kind: "copied", ok: false } satisfies ToViewer);
        return;
      }
      const ok = await this.o.writeClipboard(msg.text);
      this.o.onEvent(ok ? "copied" : "copy-failed");
      port?.postMessage({ kind: "copied", ok } satisfies ToViewer);
    }
  }

  private teardown(): void {
    clearTimeout(this.timer);
    this.port?.close();
    this.port = null;
    this.frame?.remove();
    this.frame = null;
    this.guard = null;
  }
}
