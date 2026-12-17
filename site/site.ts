// The public site's one script (docs/architecture.md §9, "The public site"), on every page from /site/site.js:
// - the theme switch in the top bar (theme.js keeps the choice, under the same key as the app);
// - the Sign in menu (a <details>, which opens without this script): closed by Escape or a click elsewhere;
// - on the landing page: "Request access" opens the request form in a dialog (the same form, moved, still a plain
//   POST to /request-access), the report tour's tabs, the example scan, the counters and the reveals on scroll.
// Everything shown is fixed text from the page or this file, set as text, never as HTML. Nothing is fetched. All the
// site's motion is here (the Web Animations API): the design system has no timing token, and its stylesheets carry
// none. A reader who asks for reduced motion sees every part at once, finished, with nothing moving.

type ThemeApi = { set(choice: string): void };

const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

// The site's motion: four durations (ms) and one easing, used only here.
const MS = { quick: 160, medium: 320, reveal: 640, pulse: 2400 } as const;
const EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
const RISE = (px: number): Keyframe[] => [{ opacity: 0, transform: `translateY(${px}px)` }, { opacity: 1, transform: "none" }];

/** Plays an animation, unless the reader asked for reduced motion or the browser can't. */
function play(el: Element, frames: Keyframe[], duration: number, more: KeyframeAnimationOptions = {}): Animation | null {
  if (still || typeof el.animate !== "function") return null;
  return el.animate(frames, { duration, easing: EASE, ...more });
}

// ---------- The theme switch ----------

function themeSwitch(): void {
  const group = document.querySelector<HTMLElement>(".top-bar .site-theme");
  const api = (window as Window & { gvTheme?: ThemeApi }).gvTheme;
  if (!group || !api) return;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>("[data-theme-choice]")];
  const mark = () => {
    const t = document.documentElement.getAttribute("data-theme") ?? "system";
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-choice") === t));
  };
  for (const b of buttons)
    b.addEventListener("click", () => {
      api.set(b.getAttribute("data-theme-choice") ?? "system");
      mark();
    });
  mark();
  group.hidden = false;
}

// ---------- The Sign in menu ----------

function signInMenu(): void {
  const menu = document.querySelector<HTMLDetailsElement>(".top-bar .site-menu");
  if (!menu) return;
  const summary = menu.querySelector("summary")!;
  const panel = menu.querySelector(".site-menu-panel");
  menu.addEventListener("toggle", () => {
    if (menu.open && panel) play(panel, [{ opacity: 0, transform: "translateY(-4px) scale(0.98)" }, { opacity: 1, transform: "none" }], MS.quick);
  });
  document.addEventListener("click", (e) => {
    if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu.open) {
      menu.open = false;
      summary.focus();
    }
  });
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
    const menu = document.querySelector<HTMLDetailsElement>(".top-bar .site-menu");
    if (menu) menu.open = false;
    slot.append(form);
    dialog.showModal();
    play(dialog, [{ opacity: 0, transform: "translateY(-4px) scale(0.98)" }, { opacity: 1, transform: "none" }], MS.medium);
    form.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
  };
  dialog.addEventListener("close", () => {
    home.append(form);
    if (opener?.isConnected && opener.offsetParent !== null) opener.focus();
    else document.querySelector<HTMLElement>(".top-bar .site-menu summary")?.focus();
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
      if (on && was && animate) play(p, RISE(8), MS.medium);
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

// ---------- The example scan (illustrative: a made-up repository) ----------

type Row = { path: string; lang: string; note: string };
const ROWS: Row[] = [
  { path: "package.json", lang: "json", note: "Vite · React · Supabase JS" },
  { path: "src/main.tsx", lang: "tsx", note: "browser" },
  { path: "src/lib/supabase.ts", lang: "ts", note: "client · publishable key" },
  { path: "src/hooks/useOrders.ts", lang: "ts", note: ".from('orders') · select" },
  { path: "src/hooks/useInvoices.ts", lang: "ts", note: ".from('invoices') · insert" },
  { path: "src/lib/cart.js", lang: "js", note: "JavaScript left" },
  { path: "src/lib/prices.ts", lang: "ts", note: "imports cart.js" },
  { path: "src/components/Checkout.tsx", lang: "tsx", note: "612 lines" },
  { path: "supabase/functions/checkout/index.ts", lang: "ts", note: "edge function" },
  { path: "supabase/migrations/0001_orders.sql", lang: "sql", note: "RLS on · 2 policies" },
  { path: "supabase/migrations/0002_invoices.sql", lang: "sql", note: "no RLS" },
  { path: "src/hooks/useOrders.test.ts", lang: "test", note: "Vitest" },
];

function exampleScan(): void {
  const figure = byId("scan");
  const feed = byId("scan-feed");
  const bar = byId("scan-bar");
  if (!figure || !feed || !bar) return;
  if (still) return; // the finished report, as the page is written
  let timer = 0;
  let step = 0;
  const later = (fn: () => void, ms: number) => {
    timer = window.setTimeout(fn, ms);
  };
  const row = (r: Row) => {
    const li = document.createElement("li");
    const path = document.createElement("code");
    path.textContent = r.path;
    const lang = document.createElement("span");
    lang.className = `site-lang site-lang-${r.lang}`;
    lang.textContent = r.lang;
    const note = document.createElement("span");
    note.className = "site-feed-note";
    note.textContent = r.note;
    li.append(lang, path, note);
    return li;
  };
  const report = byId("scan-report");
  const showReport = () => {
    figure.setAttribute("data-state", "report");
    if (report) play(report, [{ opacity: 0 }, { opacity: 1 }], MS.medium);
    for (const f of figure.querySelectorAll(".site-share-fill"))
      play(f, [{ width: "0" }, { width: `${Number(f.getAttribute("data-share") ?? 0)}%` }], MS.reveal, { delay: MS.quick, fill: "backwards" });
    figure.querySelectorAll(".site-findings li").forEach((li, i) => play(li, RISE(8), MS.medium, { delay: MS.quick * (i + 1), fill: "backwards" }));
  };
  const start = () => {
    step = 0;
    feed.replaceChildren();
    bar.style.width = "0";
    figure.setAttribute("data-state", "scan");
    later(tick, 500);
  };
  const tick = () => {
    if (step < ROWS.length) {
      const li = row(ROWS[step]!);
      feed.append(li);
      play(li, RISE(8), MS.medium);
      while (feed.children.length > 6) feed.firstElementChild!.remove();
      step++;
      bar.style.width = `${Math.round((step / ROWS.length) * 100)}%`;
      later(tick, Math.max(140, 520 * 0.86 ** step));
      return;
    }
    showReport();
    later(start, 9000);
  };
  // Runs only while the figure is on screen, so a reader scrolling past isn't spending a laptop's battery on it.
  let running = false;
  const run = (on: boolean) => {
    if (on === running) return;
    running = on;
    window.clearTimeout(timer);
    if (on) start();
  };
  if ("IntersectionObserver" in window) new IntersectionObserver((es) => run(es.some((e) => e.isIntersecting))).observe(figure);
  else run(true);
  figure.setAttribute("data-state", "scan");
}

// ---------- The small things that keep moving: the "live" dots, and the code travelling to your browser ----------

function pulses(): void {
  for (const dot of document.querySelectorAll(".site-dot"))
    play(dot, [{ transform: "scale(1)", opacity: 0.6 }, { transform: "scale(2.8)", opacity: 0 }], MS.pulse, { pseudoElement: "::after", iterations: Infinity });
  const link = document.querySelector<HTMLElement>(".site-flow-link-live");
  if (link)
    play(link, [{ transform: "translateY(0)", opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { transform: `translateY(${link.offsetHeight}px)`, opacity: 0 }], MS.pulse, { pseudoElement: "::after", iterations: Infinity });
}

// ---------- Counters and reveals ----------

function counters(): void {
  if (still) return;
  for (const dt of document.querySelectorAll<HTMLElement>("[data-count]")) {
    const end = Number(dt.getAttribute("data-count"));
    if (!(end > 0)) continue;
    const t0 = performance.now();
    const frame = (now: number) => {
      const k = Math.min(1, (now - t0) / (MS.reveal + MS.medium));
      dt.textContent = String(Math.round(end * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

/** Parts below the first screen slide in as they come into view; what is already on screen is never hidden. */
function reveals(): void {
  if (still || !("IntersectionObserver" in window)) return;
  const parts = [...document.querySelectorAll<HTMLElement>(".site-section-head, .site-cover, .site-coming li, .site-steps li, .site-flow, .site-cta")];
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const p = e.target as HTMLElement;
        play(p, RISE(24), MS.reveal, { delay: Number(p.dataset.reveal ?? 0) * 60, fill: "backwards" });
        p.classList.remove("site-hidden");
        delete p.dataset.reveal;
        io.unobserve(p);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  const fold = window.innerHeight;
  const groups = new Map<Element | null, number>();
  for (const p of parts) {
    if (p.getBoundingClientRect().top < fold) continue;
    // Siblings in one grid come in one after another.
    const n = groups.get(p.parentElement) ?? 0;
    groups.set(p.parentElement, n + 1);
    p.dataset.reveal = String(Math.min(n, 6));
    p.classList.add("site-hidden");
    io.observe(p);
  }
}

themeSwitch();
signInMenu();
requestDialog();
tour();
exampleScan();
counters();
pulses();
reveals();
