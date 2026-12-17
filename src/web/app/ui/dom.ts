// Small DOM helpers for the app page. Text from GitHub, a repository or a saved scan goes in only as text
// (`textContent`), never as HTML (docs/architecture.md §6, AR-11): `el` has no way to set markup.

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`The page has no #${id}.`);
  return e as T;
}

type Attrs = Record<string, string | boolean | undefined>;

/** An element with attributes and children; strings become text nodes. */
export function el(tag: string, attrs: Attrs = {}, ...children: (Node | string | null)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (/^on/i.test(k)) throw new Error("No handlers through attributes.");
    e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c !== null) e.append(c);
  return e;
}

export function button(label: string, onClick: () => void, attrs: Attrs = {}): HTMLButtonElement {
  const b = el("button", { type: "button", class: "quiet-action", ...attrs }, label) as HTMLButtonElement;
  b.addEventListener("click", onClick);
  return b;
}

export function show(e: HTMLElement, on: boolean): void {
  e.hidden = !on;
}

/** A message line: the text only, or nothing. */
export function say(e: HTMLElement, text: string): void {
  e.textContent = text;
}

/** A date as the visitor's browser shows it, from an ISO time; an unreadable one shows as given. */
export function when(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "no commit");
