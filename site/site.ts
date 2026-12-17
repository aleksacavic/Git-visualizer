// The public site's one script (docs/architecture.md §9, "The public site"), on every page from /site/site.js:
// - the theme button in the top bar (src/web/app/ui/theme-cycle.ts; theme.js keeps the choice, under the app's key);
// - on the landing page: "Request access" opens the request form in a dialog (the same form, moved, still a plain
//   POST to /request-access), the report tour's tabs and the counters. Every part of the page is shown as it is
//   written: nothing waits to be scrolled to (D-34; D-33's reveals left blank gaps in a page read without scrolling).
// Everything shown is fixed text from the page or this file, set as text, never as HTML. Nothing is fetched. All the
// site's motion is here (the Web Animations API): the design system has no timing token, and its stylesheets carry
// none; its sizes are the website's tokens (design-system/web.css, `--site-motion-*`, Codex BR-31), read when it runs.
// A reader who asks for reduced motion sees every part at once, finished, with nothing moving, and one who asks while
// the page is open sees what moves stop, the counters at their own numbers, and nothing new start (BR-27, BR-39).

import { markThemeButtons, themeButtons } from "../src/web/app/ui/theme-cycle.ts";

const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
const still = () => reduced?.matches ?? false;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

// The site's motion: four durations (ms) and one easing, used only here.
const MS = { quick: 160, medium: 320, reveal: 640, pulse: 2400 } as const;
const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
const RISE = (px: number): Keyframe[] => [{ opacity: 0, transform: `translateY(${px}px)` }, { opacity: 1, transform: "none" }];
/** A size of the site's motion, from its token. */
const size = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

/** Plays an animation, unless the reader asks for reduced motion now (read each time: BR-39) or the browser can't. */
function play(el: Element, frames: Keyframe[], duration: number, more: KeyframeAnimationOptions = {}): Animation | null {
  if (still() || typeof el.animate !== "function") return null;
  return el.animate(frames, { duration, easing: EASE, ...more });
}

// ---------- Request access: the form in a dialog ----------

function requestDialog(): void {
  const dialog = byId<HTMLDialogElement>("request-dialog");
  const home = byId("request-home");
  const slot = byId("request-dialog-body");
  const form = home?.querySelector("form");
  if (!dialog || !home || !slot || !form || typeof dialog.showModal !== "function") return;
  let opener: HTMLElement | null = null;
  const open = (from: HTMLElement) => {
    opener = from;
    slot.append(form);
    dialog.showModal();
    play(dialog, [{ opacity: 0, transform: `translateY(${-size("--site-motion-dialog")}px) scale(0.98)` }, { opacity: 1, transform: "none" }], MS.medium);
    form.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
  };
  dialog.addEventListener("close", () => {
    home.append(form);
    if (opener?.isConnected && opener.offsetParent !== null) opener.focus();
    else document.querySelector<HTMLElement>(".top-bar a[data-rq]")?.focus();
  });
  dialog.querySelector("[data-close]")?.addEventListener("click", () => dialog.close());
  // A click on the backdrop (the dialog itself, outside its content) closes it.
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.addEventListener("click", (e) => {
    const link = (e.target as Element).closest?.<HTMLElement>("[data-rq]");
    if (!link) return;
    e.preventDefault();
    open(link);
  });
}

// ---------- The report tour's tabs ----------

function tour(): void {
  const list = document.querySelector<HTMLElement>("#tour .site-tabs");
  if (!list) return;
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const panel = (t: HTMLElement) => byId(t.getAttribute("aria-controls") ?? "");
  const select = (tab: HTMLButtonElement, focus: boolean, animate = true) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      const p = panel(t);
      if (!p) continue;
      const was = p.hidden;
      p.hidden = !on;
      if (on && was && animate) play(p, RISE(size("--site-motion-rise")), MS.medium);
    }
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : step ? (i + step + tabs.length) % tabs.length : -1;
      if (to < 0) return;
      e.preventDefault();
      select(tabs[to]!, true);
    });
  });
  for (const p of document.querySelectorAll<HTMLElement>("#tour .site-panel")) p.setAttribute("tabindex", "0");
  list.hidden = false;
  select(tabs[0]!, false, false);
}

// ---------- The small things that keep moving: the "live" dots, and the code travelling to your browser ----------

function pulses(): void {
  for (const dot of document.querySelectorAll(".site-dot"))
    play(dot, [{ transform: "scale(1)", opacity: 0.6 }, { transform: "scale(2.8)", opacity: 0 }], MS.pulse, { pseudoElement: "::after", iterations: Infinity });
  const link = document.querySelector<HTMLElement>(".site-flow-link-live");
  if (link)
    play(link, [{ transform: "translateY(0)", opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { transform: `translateY(${link.offsetHeight}px)`, opacity: 0 }], MS.pulse, { pseudoElement: "::after", iterations: Infinity });
}

// ---------- Counters ----------

/** Each counter still counting, by its next frame. */
const counting = new Map<HTMLElement, number>();

function counters(): void {
  if (still()) return;
  for (const dt of document.querySelectorAll<HTMLElement>("[data-count]")) {
    const end = Number(dt.getAttribute("data-count"));
    if (!(end > 0)) continue;
    const t0 = performance.now();
    const frame = (now: number) => {
      const k = Math.min(1, (now - t0) / (MS.reveal + MS.medium));
      dt.textContent = String(Math.round(end * (1 - (1 - k) ** 3)));
      if (k < 1) counting.set(dt, requestAnimationFrame(frame));
      else counting.delete(dt);
    };
    counting.set(dt, requestAnimationFrame(frame));
  }
}

/** Reduced motion asked for mid-count: each counter's next frame is cancelled, and it shows its own number (BR-39). */
function stopCounters(): void {
  for (const [dt, id] of counting) {
    cancelAnimationFrame(id);
    dt.textContent = dt.getAttribute("data-count") ?? dt.textContent;
  }
  counting.clear();
}

themeButtons();
// A phone's page follows its device and a wide one takes the kept choice back (theme-narrow.js): the button's name follows.
new MutationObserver(markThemeButtons).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
requestDialog();
tour();
counters();
pulses();
// Reduced motion asked for while the page is open: the dots, the flow and the counters stop (the graph stops itself,
// hero.ts), and `play` starts nothing more, since it reads the preference each time.
reduced?.addEventListener("change", (e) => {
  if (!e.matches) return;
  for (const a of document.getAnimations()) if (!(a.effect as KeyframeEffect | null)?.target?.closest("#hero-map")) a.cancel();
  stopCounters();
});
