// The owner (2026-12-17): "change this repository link. Should not be in this like ugly box. Make it like fancy,
// modern, like just a line where you type it in, and same for token ... some other items will be not buttons but will
// be just like text that is less prominent". Every field of the website's pages is a line field (src/web/controls.css),
// every secondary action of the app is a quiet text action, and one primary button stays per step.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const APP = read("src/web/app/index.html");
const ADMIN = read("src/web/admin/index.html");
const LANDING = read("site/pages/landing.html");

/** Every <input>, <select> and <textarea> tag of a page, but checkboxes, files and the honeypot. */
const fields = (html: string) => [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map((m) => m[0])
  .filter((t) => !/type="(checkbox|file)"/.test(t) && !/name="website"/.test(t));
/** The tag of the element with this id. */
const tag = (html: string, id: string) => new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? "";
const classes = (t: string) => (/class="([^"]*)"/.exec(t)?.[1] ?? "").split(/\s+/).filter(Boolean);

describe("the website's fields are lines, not boxes", () => {
  it("draws every field of the app, the portal and the request form as a line input with its label above", () => {
    for (const [name, html, min] of [["app", APP, 4], ["portal", ADMIN, 1], ["landing", LANDING, 2]] as const) {
      const all = fields(html);
      expect(all.length, name).toBeGreaterThanOrEqual(min);
      for (const t of all) expect(classes(t), `${name}: ${t}`).toContain("line-input");
      expect(html, `${name} still has a boxed field`).not.toMatch(/\b(app|site)-input\b/);
      // Each line input sits in a label that names it (a .line-field, or the compare bar's own label).
      for (const m of html.matchAll(/<label class="([^"]*)"[^>]*>([\s\S]*?)<\/label>/g))
        if (/class="[^"]*line-input/.test(m[2]!)) expect(m[1], `${name}: a line input in ${m[1]}`).toMatch(/\b(line-field|app-compare-with)\b/);
    }
  });

  it("marks the repository link and the token with an icon, hidden from screen readers", () => {
    for (const id of ["link", "token"]) {
      const field = new RegExp(`<label class="line-field[^"]*">(?:(?!</label>)[\\s\\S])*id="${id}"`).exec(APP)?.[0] ?? "";
      expect(field, id).toMatch(/<svg class="line-icon"[^>]*aria-hidden="true"/);
    }
  });

  it("gives the compare menu the calm select's look", () => {
    expect(APP).toMatch(/<span class="line-select"><select class="line-input[^"]*" id="compare-with">/);
  });
});

describe("the app's actions: one primary button a step, the rest quiet text", () => {
  const QUIET = ["forget", "show-commits", "compare", "folders-back", "stop", "saved-compare", "back", "compare-with-go", "download", "question-skip"];

  it("shows Find commits, Scan and (on the folder screen, D-24) Start as the primary buttons, and nothing else", () => {
    for (const id of ["find", "scan", "go"]) expect(classes(tag(APP, id)), id).toContain("app-button-primary");
    expect(APP.match(/app-button-primary/g)).toHaveLength(3);
  });

  it("draws every secondary action as a quiet text action, not a button", () => {
    for (const id of QUIET) {
      expect(classes(tag(APP, id)), id).toContain("quiet-action");
      expect(classes(tag(APP, id)), id).not.toContain("app-button");
    }
    expect(APP).toMatch(/<label class="quiet-action app-file">Load a snapshot\.json/);
    expect(APP).toMatch(/<summary class="quiet-action">How to make a read-only token<\/summary>/);
  });

  it("makes the buttons the page's script adds quiet too (saved scans: Open, Download, Delete)", () => {
    expect(read("src/web/app/ui/dom.ts")).toMatch(/el\("button", \{ type: "button", class: "quiet-action", \.\.\.attrs \}/);
  });
});

describe("the app uses the screen", () => {
  it("lays the scan form out in two columns, the fields and the token's help, on a wide page", () => {
    expect(APP).toMatch(/<body class="app-page">/);
    expect(APP).toMatch(/<div class="card app-form app-connect" id="connect-form">\s*<div class="app-connect-main">/);
    expect(APP).toMatch(/<aside class="app-connect-aside"/);
  });
});
