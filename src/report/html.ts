// Building HTML safely (AGENTS.md P0: repository text never reaches the report unescaped). Every value put into an
// `html` template is escaped unless it is itself a Html built here, so a path like `<script>.ts` prints as text.
// Repository text goes only into element content and quoted attribute values, never into a URL, a style, a script
// or an element or attribute name.

const BRAND = Symbol("html");

export type Html = { readonly [BRAND]: true; readonly text: string };

const make = (text: string): Html => ({ [BRAND]: true, text });

export function isHtml(v: unknown): v is Html {
  return typeof v === "object" && v !== null && (v as { [BRAND]?: true })[BRAND] === true;
}

/**
 * Escapes text for element content and for double- or single-quoted attribute values. Direction controls (U+202E
 * and the like) are shown as their code, so a file name can't be displayed reversed (`a\u202Esj.ts` reading "ast.js").
 */
export function escapeText(s: string): string {
  return s
    .replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`)
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
}

export type Value = Html | string | number | boolean | null | undefined | readonly Value[];

function render(v: Value): string {
  if (v === null || v === undefined || v === false || v === true) return "";
  if (Array.isArray(v)) return (v as readonly Value[]).map(render).join("");
  if (isHtml(v)) return v.text;
  return escapeText(String(v));
}

/** The one way to make markup: literal parts are trusted, every interpolated value is escaped. */
export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  let out = parts[0] ?? "";
  for (let i = 0; i < values.length; i++) out += render(values[i]!) + (parts[i + 1] ?? "");
  return make(out);
}

/** Text UnderGit itself wrote and checked (the stylesheet, the page script). Never call it with repository text. */
export function trusted(text: string): Html {
  return make(text);
}

export const join = (items: readonly Value[], sep: Value = ""): Html =>
  make(items.map(render).join(render(sep)));
