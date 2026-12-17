// The saved scans on the app page (docs/architecture.md §6): the list (open, download, delete, tick two to compare),
// and the question asked when a 51st scan would be saved: which one to delete, or not to save the new one. Nothing is
// deleted without the visitor's say. Names and dates are set as text only.
import { snapshotFileName, snapshotText } from "../snapshot-file.ts";
import type { Shown } from "./report.ts";
import { SAVED_MAX, type NewScan, type SavedMeta, type SavedScans } from "./saved.ts";
import { $, button, el, say, short, show, when } from "./dom.ts";

export type SavedActions = {
  open: (m: SavedMeta) => void;
  download: (m: SavedMeta) => void;
  remove: (m: SavedMeta) => void;
  compare: (a: SavedMeta, b: SavedMeta) => void;
};

function describe(m: SavedMeta): HTMLElement {
  const notes: string[] = [];
  if (m.scope !== ".") notes.push(`folder ${m.scope}`);
  if (m.from === "file") notes.push("loaded from a file");
  if (m.repoIdReason === "history-too-long") notes.push("first commit unknown: history too long to check");
  return el("span", { class: "app-item-main" },
    el("strong", { class: "app-item-title" }, m.fullName),
    el("span", { class: "app-item-sub" }, el("code", {}, short(m.commitSha)), ` · scanned ${when(m.scannedAt)}`, notes.length ? ` · ${notes.join(" · ")}` : ""));
}

export function renderSaved(list: SavedMeta[], act: SavedActions): void {
  const ul = $("saved-list");
  const compare = $<HTMLButtonElement>("saved-compare");
  const ticked: SavedMeta[] = [];
  const boxes = new Map<number, HTMLInputElement>();
  const update = () => {
    compare.disabled = ticked.length !== 2;
  };
  ul.replaceChildren(...list.map((m) => {
    const box = el("input", { type: "checkbox", "aria-label": "Tick to compare" }) as HTMLInputElement;
    boxes.set(m.id, box);
    box.addEventListener("change", () => {
      const i = ticked.indexOf(m);
      if (box.checked && i === -1) ticked.push(m);
      if (!box.checked && i !== -1) ticked.splice(i, 1);
      while (ticked.length > 2) boxes.get(ticked.shift()!.id)!.checked = false;
      update();
    });
    return el("li", { class: "app-item", "data-saved": String(m.id) },
      el("label", { class: "app-tick" }, box), describe(m),
      el("span", { class: "app-item-actions" }, button("Open", () => act.open(m)), button("Download", () => act.download(m)), button("Delete", () => act.remove(m))));
  }));
  if (!list.length) ul.append(el("li", { class: "app-empty" }, "No saved scans yet."));
  compare.onclick = () => ticked.length === 2 && act.compare(ticked[0]!, ticked[1]!);
  update();
}

/** Asks which saved scan to delete to make room: its id, or null for "don't save the new scan". */
export function askWhichToDelete(list: SavedMeta[]): Promise<number | null> {
  const box = $("question");
  return new Promise((resolve) => {
    const answer = (id: number | null) => {
      show(box, false);
      $("question-list").replaceChildren();
      resolve(id);
    };
    $("question-list").replaceChildren(...list.map((m) => el("li", { class: "app-item" }, describe(m),
      el("span", { class: "app-item-actions" }, button("Delete this one", () => answer(m.id))))));
    $("question-skip").onclick = () => answer(null);
    show(box, true);
    box.scrollIntoView({ block: "start" });
  });
}

/** Downloads a scan's snapshot as a file named from plain characters only. */
export function downloadSnapshot(s: Shown): void {
  const url = URL.createObjectURL(new Blob([snapshotText(s.snapshot)], { type: "application/json" }));
  const a = el("a", { href: url, download: snapshotFileName(s.snapshot.source.repoName, s.commitSha) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Saves a scan. The limit and the scan it replaces are decided where it is written (saved.ts, Codex CR-9); when a
 * saved scan must go first, the visitor is asked which (or not to save), and asked again if another tab filled the
 * place meanwhile. Nothing is deleted unasked. Whether the list should be drawn again: false when the visitor chose
 * not to save, or the page halted (`halted`).
 */
export async function saveScan(saved: SavedScans, s: NewScan, halted: () => boolean): Promise<boolean> {
  try {
    let drop: number | undefined;
    for (;;) {
      const r = await saved.add(s, drop);
      if (r !== "full") {
        (s as Shown).id = r.id;
        return true;
      }
      const list = await saved.list();
      if (halted()) return false;
      drop = undefined;
      if (list.length < SAVED_MAX) continue; // another tab made room meanwhile: try again, asking nothing
      const chosen = await askWhichToDelete(list);
      if (chosen === null || halted()) return false;
      drop = chosen;
    }
  } catch {
    if (halted()) return false;
    say($("saved-message"), "This browser wouldn't save the scan. Download it to keep it.");
    return true;
  }
}
