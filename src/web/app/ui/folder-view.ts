// Draws the folder screen (docs/architecture.md §6, §24.6, D-24): the commit's folders, all ticked to start, each
// with its files, size and note, and its folders one level down on request; the estimate for what is ticked; the
// warnings for what is left out; and the start button, off past LEFT_OUT_MAX. Folder names come from the visitor's
// repository and are set only as text (`el`). The data is `../folders.ts`.
import { durationText, estimate, leftOutOf, leftOutWarnings, sizeText, tooManyLeftOut, LEFT_OUT_MAX, type Folder, type FolderList, type Listing } from "../folders.ts";
import { LIMITS } from "../github/limits.ts";
import { $, button, el, say, when } from "./dom.ts";

/**
 * The folder screen: the repository it is for (GitHub's id and the owner and name it was found by; Codex BR-5), the
 * commits (oldest first), their listings, and the folders unticked so far.
 */
export type Choosing = { repo: ChosenRepo; refs: string[]; listings: Listing[]; list: FolderList; unticked: Set<string> };
export type ChosenRepo = { id: number; owner: string; name: string };

/** Whether a selection was made for this repository: the same GitHub id, owner and name. */
export const sameRepo = (a: ChosenRepo, b: ChosenRepo) => a.id === b.id && a.owner === b.owner && a.name === b.name;

/** Folders whose sub-folders are shown. */
const openFolders = new Set<string>();

export function drawFolders(c: Choosing, token: boolean): void {
  const redraw = () => drawFolders(c, token);
  const facts = (f: Folder) => (f.files === null ? "sizes unknown" : `${f.files.toLocaleString("en-US")} file${f.files === 1 ? "" : "s"} · ${sizeText(f.bytes ?? 0)}${f.note ? ` · ${f.note}` : ""}`);
  const row = (f: Folder, parentOff: boolean): HTMLElement => {
    const box = el("input", { type: "checkbox", value: f.path }) as HTMLInputElement;
    box.checked = !parentOff && !c.unticked.has(f.path);
    box.disabled = parentOff;
    box.addEventListener("change", () => {
      if (box.checked) c.unticked.delete(f.path);
      else c.unticked.add(f.path);
      redraw();
    });
    const main = el("span", { class: "app-item-main" }, el("strong", { class: "app-item-title" }, f.path), el("span", { class: "app-item-sub" }, facts(f)));
    if (f.children.length) {
      const open = openFolders.has(f.path);
      main.append(el("span", { class: "app-actions" }, button(open ? "Hide its folders" : `Show its ${f.children.length} folder${f.children.length === 1 ? "" : "s"}`, () => {
        if (open) openFolders.delete(f.path);
        else openFolders.add(f.path);
        redraw();
      })));
      if (open) main.append(el("ul", { class: "app-list" }, ...f.children.map((ch) => row(ch, parentOff || c.unticked.has(f.path)))));
    }
    return el("li", { class: "app-item", "data-folder": f.path }, el("label", { class: "app-tick" }, box), main);
  };
  const rootLine = c.list.rootFiles ? [el("li", { class: "app-item" }, el("span", { class: "app-item-main" }, el("strong", { class: "app-item-title" }, "Files at the top level"),
    el("span", { class: "app-item-sub" }, `${c.list.rootFiles.toLocaleString("en-US")} file${c.list.rootFiles === 1 ? "" : "s"} · ${sizeText(c.list.rootBytes ?? 0)} · always scanned`)))] : [];
  $("folder-list").replaceChildren(...c.list.folders.map((f) => row(f, false)), ...rootLine);
  const leftOut = leftOutOf(c.unticked);
  const est = estimate(c.listings, leftOut, token);
  const over = tooManyLeftOut(leftOut);
  let text: string;
  if (over) text = `At most ${LEFT_OUT_MAX} folders can be left out: untick a folder that holds several of them instead.`;
  else if (!est) text = "How much the scan will fetch is known only once it reads the full list of files.";
  else {
    text = `About ${est.files.toLocaleString("en-US")} file${est.files === 1 ? "" : "s"} (${sizeText(est.bytes)}) to fetch: about ${est.requests.toLocaleString("en-US")} requests to GitHub, about ${durationText(est.seconds)}.`;
    if (est.needsToken) text += ` Without a token GitHub allows only ${LIMITS.anonymousRequests} for a scan: add a token, or untick more folders.`;
    else if (est.remaining !== null) text += est.fits
      ? ` GitHub has ${est.remaining.toLocaleString("en-US")} requests left this hour.`
      : ` That is more than GitHub has left this hour (${est.remaining.toLocaleString("en-US")})${est.resetAt ? `, until ${when(new Date(est.resetAt * 1000).toISOString())}` : ""}: untick more folders, or wait.`;
  }
  say($("folders-estimate"), text);
  $("folders-warnings").replaceChildren(...leftOutWarnings(c.list, leftOut).map((w) => el("p", { class: "note" }, w)));
  $<HTMLButtonElement>("go").disabled = over;
}
